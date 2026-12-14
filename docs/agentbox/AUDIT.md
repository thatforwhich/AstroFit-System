# AstroFit audit (agentbox, phase 1)

Audited commit: `d8d9412` (fork `main` = `RayderC/AstroFit` `main`), plus the one fix on this branch (`7c8eb4c`).
Date: 2026-12-14. Method: read the code; `npm audit --omit=dev`; ran the built image locally (see DEPLOY.md).

## Upstream health

| | |
|---|---|
| Last commit | 2026-12-07 (`d8d9412`) |
| Commits on `main` | 104 (40 since `v1.0.0`) |
| Open issues | 0. One open draft PR (#1, "repo consistency parity", from June) |
| Releases | `v1.0.0` (2026-05-22) only. v2 was merged on 2026-11-04 (`e4db702`) without a tag or release |
| Stars | 1 |
| Tests | None (`CLAUDE.md` says so). `next build` type-checks |

One active author, frequent commits, no release process. Docker Hub `rayderc/astrofit:latest` is the de-facto release.

## Architecture

The repo's `CLAUDE.md` is accurate for everything I checked (auth gate, `route()`, lazy DB open, migrations, units, backups). Additions and corrections only:

- **Folders:** `app/(app)/*` pages (all client components), `app/api/**/route.ts` (65 route files), `app/components/`, `lib/` (server logic; `lib/repo/*` per domain), `proxy.ts` (page auth gate), `instrumentation.ts` (background jobs), `public/sw.js` (service worker).
- **SQLite tables** (`lib/schema.ts`, `PRAGMA user_version` = 7): `users`, `exercises`, `exercise_prefs`, `activity_types`, `routines`, `routine_blocks`, `programs`, `program_days`, `sessions`, `blocks`, `sets`, `cardio`, `body_entries`, `imports` (V1); `settings`, `push_subscriptions` (V2); `foods`, `food_entries` (V3); user profile columns (V4); `sign_ins` (V5); `strava_links`, `strava_uploads` (V6); `import_keys` (V7).
- **`settings` table** holds secrets: VAPID key pair, and if configured on the Admin page, the Gemini key, Strava client secret and SSO secret. So every DB backup contains them (plus bcrypt hashes and import-key hashes). Treat backups as secret.
- `lib/csrf.ts` is dead code left from v1 (no imports).
- "Nightly" backup is not at night: it runs 60 s after start and then whenever the last nightly copy is ≥ 23 h old, checked hourly (`instrumentation.ts:12-13`, `lib/backupCore.ts:63-67`).

## Security

Overall: careful code for a hobby project. Every API route except 7 goes through `route()` (auth + same-origin check + body limits + error wrapper); all SQL uses bound parameters; secrets are never logged. **No high findings.**

| # | Rating | Finding | Where |
|---|---|---|---|
| 1 | medium (mitigated by procedure) | **Setup claim window.** `POST /api/setup` makes the first user admin; anyone reaching the app before an account exists becomes admin. The check-and-create runs in one `IMMEDIATE` transaction, so there's no race between two callers, and it's closed once any user exists. Mitigation here: the app listens on `127.0.0.1` only and the `andreas` admin is created before Tailscale Serve is turned on. | `app/api/setup/route.ts:13-34` |
| 2 | low (fixed on this branch) | **`CF-Connecting-IP` spoofing.** `clientIp()` trusted this header unconditionally. Without Cloudflare in front, a client could set any IP per request to dodge the per-IP limits (login 10/min, setup, health ingest) and write a fake IP into the sign-in log. The per-username login limit (30 / 10 min) still applied, and only tailnet devices can reach the app. Fix: header is ignored unless `TRUST_CF_CONNECTING_IP=true`. Behind Tailscale Serve the fallback (last `X-Forwarded-For` entry) is the real tailnet peer, because Serve strips client `X-Forwarded-*` and sets its own. | `lib/api.ts:51-56` |
| 3 | low | **Restoring an old backup revives old sessions.** Sessions are iron-session cookies (30-day TTL) checked against `users.token_version`. Restoring a DB from before a password change brings back the old hash *and* the old `token_version`, so cookies that the password change had killed become valid again. Advice: after any restore, use "sign out everywhere" and re-set the password if it changed since the backup. | `lib/api.ts:74`, `lib/backup.ts:27-33` |
| 4 | low | **Username lockout.** The per-username login limit lets anyone who can reach the app block a known username's logins for 10 minutes. Tailnet-only, so acceptable. | `app/api/login/route.ts:19` |
| 5 | low | **Restore upload has no size cap.** The raw upload is streamed to the container's `/tmp` with no limit. Admin-only and same-origin checked; worst case fills the container's disk. | `app/api/admin/backups/restore/route.ts:20` |
| 6 | low (feature off) | **Strava webhook is unauthenticated** (Strava doesn't sign webhooks). Anyone knowing the subscription id and an athlete id can trigger an import of that athlete's activity by id, rename a Strava-sourced session, or unlink the account. Only active when Strava is configured. | `app/api/strava/webhook/route.ts:16-22`, `lib/strava.ts:239-254` |
| 7 | low (feature off) | **SSO origin from `X-Forwarded-Host`.** `originFrom()` builds the redirect base and expected `aud` from client-controllable headers. A forged host only makes the pass fail to verify (it's HMAC-signed for the real origin), so impact is limited to odd redirects. Only active when SSO is configured. | `lib/ssoCore.ts:51-56` |
| 8 | low | **72-char password check counts UTF-16 units, not bytes.** bcrypt truncates at 72 bytes, so a long non-ASCII password is silently truncated. Cosmetic for real passwords. | `lib/repo/users.ts:19` |

Checked and fine:

- **Login** (`app/api/login/route.ts`): bcrypt cost 12 (`bcryptjs`), constant-time dummy compare for unknown users, per-IP and per-user rate limits, failed attempts logged per user.
- **Sessions** (`lib/session.ts`, `lib/api.ts:27-35`): iron-session sealed cookie, `httpOnly`, `SameSite=Lax`, `secure` decided per request (see below). Refuses to start with a missing/placeholder/short secret in production. Password change and "sign out everywhere" bump `token_version`; disabled users are rejected on every request.
- **CSRF** (`sameOrigin`, `lib/api.ts:37-44`): non-GET requests need `Sec-Fetch-Site: same-origin`, no `Origin`, or `Origin` host = `X-Forwarded-Host`/`Host`. A cross-site page can't set `X-Forwarded-Host` without a CORS preflight (which the app never answers), and `SameSite=Lax` keeps the cookie off cross-site POSTs anyway. The GET handlers I spot-checked only read; the OAuth-style callbacks (`strava/callback`, `sso/callback`) write but require a matching state cookie.
- **Rate limiting** (`lib/rateLimit.ts`): in-memory Map, capped at 5000 keys, resets on restart. Fine for one container.
- **Routes outside `route()`**: `login`, `logout`, `setup` (own origin checks), `sso`, `sso/callback` (state cookie + signed pass), `ingest/health` (personal key, SHA-256 hashed at rest, `lib/healthImport.ts:26`), `strava/webhook` (finding 6).
- **SQL**: all `${…}` in SQL are code constants (`WORKING` filters, placeholder lists, `Number(limit)`). No user text reaches SQL unbound.
- **Uploads**: Strong CSV goes through `route()` (60 MB cap). Activity files: 50 MB cap, gunzip capped at 200 MB (`lib/cardioImport.ts:205`). Restore: admin only; the file is validated (SQLite magic, `quick_check`, required tables, schema not newer, at least one enabled admin) before a `before-restore` copy is made and the file is swapped in synchronously (no request can interleave). Tar entries other than the DB are ignored for AstroFit (no `files` config).
- **Headers** (`next.config.ts`): CSP `default-src 'self'` (scripts allow `'unsafe-inline'`, needed by Next), `frame-ancestors 'none'`, `nosniff`, no `X-Powered-By`.
- **Web Push endpoints** are restricted to known push services (`lib/push.ts:24-30`), so stored subscriptions can't make the server call arbitrary hosts.
- **`npm audit --omit=dev`**: 0 vulnerabilities (next 16.4.5, better-sqlite3 12.10.0, iron-session 8.0.4, bcryptjs 3.0.3, web-push 3.6.7, fit-file-parser 6.2.10, fflate 0.8.3).

### Outbound calls

| Call | Trigger | Sends | How to keep it off |
|---|---|---|---|
| Docker Hub (`hub.docker.com/v2/namespaces/rayderc/repositories/astrofit/tags/latest`) | `instrumentation.ts:10`, 60 s after start then at most once a day; Admin page "check now" (`app/api/admin/update/route.ts`) | GET with `User-Agent: astrofit/self-hosted update check`; the box's public IP | No switch. Harmless (no user data). Turning it off would need a one-line env guard in `instrumentation.ts`; not done (no feature changes in this phase). |
| Open Food Facts (`world.openfoodfacts.org`, `search.openfoodfacts.org`) | A user searches foods online or scans a barcode (`app/api/food/search`, `app/api/food/barcode/[code]`), 30/min per user | The search text or barcode; UA naming upstream's repo (`lib/openFoodFacts.ts:7`) | Don't use online search / scanning. No server switch. |
| Strava (`www.strava.com`) | Only after an admin sets client id/secret (Admin page or `STRAVA_CLIENT_ID`/`STRAVA_CLIENT_SECRET`) and a user connects | OAuth tokens, activity uploads when a user presses Send, webhook subscription | Leave unconfigured (it is). |
| Gemini (`generativelanguage.googleapis.com`) | Only with `GEMINI_API_KEY` or a key saved on the Admin page, when a user asks for coach notes (6/h) | Age, sex, height, weight, body fat, training stats, plan | Leave unconfigured (it is). |
| Web Push (FCM / Mozilla / Apple / WNS) | A user enables notifications on their device; a rest timer ends | Encrypted payload ("rest over"), VAPID JWT with `PUSH_CONTACT` as subject | Don't enable notifications. `PUSH_CONTACT` is set to this fork's URL. |
| SSO / Amethyst | Only with `AMETHYST_URL` + `AMETHYST_SSO_SECRET` or Admin page config | Browser redirect only; the server makes no outbound request | Leave unconfigured (it is). |

## Behind Tailscale Serve (HTTPS proxy)

- **`X-Forwarded-Proto`:** Tailscale Serve (v1.106.4, `ipn/ipnlocal/serve.go`, `addProxyForwardedHeaders`) sets `X-Forwarded-Proto: https` when the incoming request is TLS, plus `X-Forwarded-Host` and `X-Forwarded-For` (the tailnet peer). It uses Go's `httputil.ReverseProxy` with `Rewrite`, which drops client-sent `X-Forwarded-*` first. So the cookie would be marked `secure` automatically. **We set `SESSION_COOKIE_SECURE=true` anyway**: the only intended path is HTTPS, and it removes the dependence on a header. Side effect: local curl over plain HTTP must pass the cookie by hand.
- **Redirects:** the signed-out redirect from `proxy.ts:11` is sent as a relative `Location: /login` (checked on the running image), so the browser stays on `https://agentbox.<tailnet>.ts.net`. The SSO/Strava redirects build absolute URLs from `X-Forwarded-Proto`/`X-Forwarded-Host`, which Serve sets correctly; both features are off anyway.
- **Client IP:** Next only adds `X-Forwarded-For` when it's missing (`??=` in `base-server.js`), so behind Serve the app sees the tailnet peer address. Checked: a login with `X-Forwarded-For: 100.64.0.5` and `CF-Connecting-IP: 6.6.6.6` was logged as `100.64.0.5`.
- **Service worker** (`public/sw.js`): network-first, never caches `/api`, skips redirects, only registered in production builds. It needs a secure context, which Serve provides. Cached HTML pages are client shells with no user data.
- **Web Push and camera barcode scanning** need HTTPS → work only through Serve, not via `http://127.0.0.1:7090`.

## Dockerfile and entrypoint

- Base `node:24-bookworm-slim`, three stages; build tools (`python3 make g++`) only in deps/builder. Runtime image contains the Next standalone output, `.next/static`, `public`, the entrypoint and `/app/.build-time`.
- No `USER` line; `docker-entrypoint.sh` runs as container root, `chown`s anything in `/config` not owned by `node`, then re-execs itself with `setpriv --reuid=node --regid=node --init-groups`. Under rootless podman, container root is the host user (`Mat`) and `node` (uid 1000) maps into Mat's subuid range, so the app runs as an unprivileged subuid on the host. Verified it starts and runs as `node` (DEPLOY.md).
- `/config` holds `astrofit.db` (+ `-wal`/`-shm`), `.session_secret` (mode 600, 48 random bytes base64, generated when `SESSION_SECRET` is unset), `backups/`, and transiently `astrofit.db.restoring` / `astrofit.v1.bak.db`.
- Env vars the app reads: `PORT`, `HOSTNAME`, `DATABASE_PATH`, `BACKUP_DIR`, `SESSION_SECRET`, `SESSION_COOKIE_SECURE`, `TRUST_CF_CONNECTING_IP` (new), `PUSH_CONTACT`, `TZ`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `AMETHYST_URL`, `AMETHYST_SSO_SECRET`, `V1_WEIGHT_UNIT`, `V1_DISTANCE_UNIT`.
- No `HEALTHCHECK` in the Dockerfile (the draft PR #1 adds one).

## Built-in backups

- `lib/backupCore.ts` (shared with the author's other apps) + `lib/backup.ts` (config). Snapshots use better-sqlite3's online backup API (`db.backup`), so they're consistent while the app runs. Written as `.tmp` then renamed, then pruned to 7 per kind (`nightly`, `manual`, `before-restore`) in `/config/backups`.
- **Download** (Admin page): no name → a `.tar` with a fresh DB snapshot; `?name=` → one saved copy as `.db`. Admin only. Names are matched against a strict regex, so no path traversal (`lib/backupCore.ts:70-74`).
- **Restore is reasonably safe**: validated before anything changes, a `before-restore` copy is made first (so it can be undone from the same list), the swap is synchronous, and older schemas are migrated on reopen. Caveats: finding 3 (old sessions/passwords come back) and that the backup copies live in the same volume as the DB (hence the off-volume timer in DEPLOY.md).

## Admin update notice with a locally built image

`checkForUpdate` compares `/app/.build-time` (our build time) with Docker Hub's `rayderc/astrofit:latest` push time; it says "Update available" only when Hub's image was pushed more than 12 h after our build (`lib/updateCore.ts:43-46`). For our image: right after a build it says nothing; once upstream publishes a new image (≥ 12 h later) it shows "Update available" with `docker compose pull && docker compose up -d`. **That command does not apply here**. Treat the notice only as "upstream has something new" and follow DEPLOY.md (fetch, audit diff, rebuild). It never reflects this fork's own changes.

## Mod readiness (observations only)

### How v1 gamification worked (tag `v1.0.0`, `fe9a14b`)

- **Data**: `users.xp`, `users.level`, `users.streak_days`, `users.last_activity_date`; `xp_events` (user, amount, reason, `ref_type`/`ref_id`, timestamp) as the ledger; `workouts.xp_earned`, `cardio_activities.xp_earned`; `challenges` (type `weekly_auto` or admin-made, category, `target_type` ∈ `workout_count`/`cardio_km`/`pr_count`/`volume_kg`, `target_value`, `xp_reward`, `starts_at`/`ends_at`); `user_challenges` (progress, completed, `xp_earned`, unique per user+challenge).
- **XP rules** (`lib/xp.ts`): workout 50 + 2/set, PR +25, cardio 30 + 5/km, streak bonus 50 at day 7, 200 at day 30 and every 30. Level n needs Σ(100 + 75(k−1)), k = 1..n−1 (L2 100, L3 275, L4 525…).
- **Where awarded**: `awardXp()` (`lib/db.ts` in v1) inserts into `xp_events` and recomputes `users.xp/level`. Called from `pages/api/workouts/[id]/complete.ts` (workout XP, streak via `updateStreak()`, then challenge progress) and `pages/api/cardio/index.ts` (cardio XP + challenge progress). Completing a challenge awards its `xp_reward`.
- **Weekly reset**: no scheduler. `GET /api/challenges` calls `ensureWeeklyChallenges()`, which inserts that week's three `weekly_auto` rows (3 strength sessions, 10 km cardio, one rotating "wildcard" by week number) if none exist for the current Monday. Old challenges simply fall outside `starts_at..ends_at`; progress rows are per challenge, so nothing is ever reset. Weeks and streak days used server time, not the user's zone.
- v2 drops all of this on migration (`lib/migrateV1.ts:10`).

### Where a System layer could hook in

- **Event sources** in v2: `finishSession()` (`lib/repo/sessions.ts:501`, returns summary + records: the natural "quest progress" moment), `lib/repo/body.ts` (weigh-ins), `lib/repo/food.ts` (food logging), cardio imports (`lib/cardioImport.ts` `saveIncoming`, `lib/healthImport.ts`, `lib/strava.ts`). Better than awarding inside handlers: **derive** XP/quest progress by reading `sessions`/`sets`/`cardio` (as `lib/stats.ts` and `lib/progress.ts` already do), so imports and edits count automatically and nothing is double-awarded. That needs no hooks in upstream files at all.
- **Day/week boundaries**: reuse `lib/tz.ts` with the viewer's `tz` (v1's server-time weeks would be wrong).
- **Schema collision risk**: upstream versions with `PRAGMA user_version` = `MIGRATIONS.length`. If the fork appends migration 8 and upstream later ships its own 8, merges conflict and a DB that ran the fork's 8 will **skip** upstream's 8. Also a backup from the fork's DB would be refused by an upstream build ("from a newer AstroFit"). Alternatives:
  1. A separate SQLite file (e.g. `/config/system.db`) with its own version counter, referencing `users.id`. Zero collision with upstream; not in upstream's backups unless added to `backupConfig`.
  2. Same DB, own tables created idempotently (`CREATE TABLE IF NOT EXISTS system_*`) on startup, outside `MIGRATIONS`, with a version row in `settings` (e.g. `system_schema_version`). Included in backups automatically; no `user_version` collision.
  3. Append to `MIGRATIONS` (simplest, but collides as above).
- **Name trap**: do **not** create a table named `xp_events`. `isV1Database()` (`lib/migrateV1.ts:55-59`) treats any DB containing it as a v1 database and runs the v1 conversion on the next boot.
- **UI**: pages are self-contained client components; a new `app/(app)/system/page.tsx` plus one sidebar/tab entry in `app/(app)/layout.tsx` is the smallest touch on upstream files. Styles go in the "additions" section of `app/globals.css`.
- The repo's `CLAUDE.md` says "No gamification"; the fork will need to change that line (and add its own section) to keep future agents from fighting it.
