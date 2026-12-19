# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # http://localhost:7090
npm run build
npm run typecheck
npm test           # System layer tests (Vitest), added in M1
```

Upstream's tests: none. The System layer (`lib/system/`) has its own Vitest suite. Set `DATABASE_PATH` to a scratch file when running locally so you don't touch real data.

Deployment: this fork runs on agentbox and is deployed by its ops agent following `docs/agentbox/DEPLOY.md` (rootless podman, locally built image). Don't deploy, and don't use upstream's `rayderc/astrofit` image or its `docker run` commands.

## Product rules

- Lifting and cardio are equal. One session holds both lift and cardio blocks.
- Game rules live **only** in the System layer (`lib/system/`, see "The System" below and `SPEC.md`). Since spec v2 the whole app is built around the System (it opens on it), but no other module computes XP, levels, quests or ranks.
- Logging follows the Strong app: Previous column, W/D/F set tags, per-exercise rest, supersets, sticky notes.
- Food tracking is hidden since spec v2 (routes stay, no entry points). It never feeds into workouts.

## Architecture

Next.js 16 App Router, one Docker container, SQLite. All UI is `"use client"` and fetches from `app/api/**/route.ts`.

- **Auth**: `proxy.ts` redirects signed-out page requests to `/login` server-side. API routes are excluded from it and check auth through `route()`. Sessions carry `token_version`, and bumping it (`setPassword`) signs out that user's other sessions.
- **Client IP**: use `clientIp()`. It prefers `CF-Connecting-IP`, but only when `TRUST_CF_CONNECTING_IP=true` (any client can send that header). Don't trust the leftmost `X-Forwarded-For`, which clients control.
- **API**: every handler except login and setup uses `route()` from `lib/api.ts`, which handles auth, the CSRF origin check, JSON parsing, errors and `{ admin: true }`. Throw `bad()`, `notFound()` or `HttpError` to return an error. Scope every query to `user.id`; the `own*` helpers in `lib/repo/sessions.ts` do this for sessions, blocks and sets.
- **Database**: `lib/db.ts` opens the DB on first use, never on import, because `next build` imports every route in parallel workers. Don't query it at module level. Schema changes go in as a new entry in its `MIGRATIONS` array (versioned with `PRAGMA user_version`), never by editing `SCHEMA_V1` in `lib/schema.ts`, which existing databases won't re-run. `seedLibrary` adds missing built-in exercises on every boot.
- **Client vs server code**: anything importing `lib/db.ts` is server-only. Pages can't import `lib/repo/*`. Shared shapes live in `lib/types.ts`, and `lib/exerciseSeed.ts` and `lib/units.ts` are safe on both sides.

## Units and time

This is the rule most likely to cause data bugs:

- **Stored**: always kg, meters and seconds, including tape measurements. Timestamps are ISO-8601 UTC with a `Z`.
- **Displayed**: convert only at display and input time with `lib/units.ts`. Units are per-user settings (`users.weight_unit`, `users.distance_unit`). Tape measurements show in inches or cm based on the distance unit.
- **Days and weeks**: "which day or week" depends on the viewer's zone, so pages pass an IANA `tz` and the server uses `lib/tz.ts`. `body_entries.date` is a bare `YYYY-MM-DD`; format it with `fmtDate` from `lib/client.ts`, which avoids showing the previous day west of UTC.

## Key modules

- `lib/repo/sessions.ts`: core logging, prefill from last time plus progression (`seedSets`), supersets, finish with summary and records. Finishing deletes unfinished sets and empty blocks, so history only holds `done = 1` rows.
- `lib/progression.ts`: `suggest()` compares the last session's sets at top weight to the rep range. `increase` needs every one of them at the top.
- `lib/builder.ts`: rule-based generator. The split options for each day count live in `lib/splits.ts` (shared with the page), and the user picks one plus their training weekdays. Exercises come from movement pattern + equipment, leaning toward what the user already does. `seed` rotates the variations, which is how one day gets regenerated.
- `lib/coach.ts`: "Base it on me". `trainingStats()` reads lifting sessions only (cardio is counted on its own, so a run isn't a lifting day), `recommend()` turns stats plus height, sex, birth year, weight and body fat into settings and a `why` list, and `buildProgram` applies `personalize()` when the request has `personalize: true`. The server always recomputes the recommendation from the user's own data rather than trusting the request. Height, sex and birth year live on `users` (migration 4); weight and body fat stay in `body_entries`.
- `lib/coachAi.ts`: optional Gemini notes, off without `GEMINI_API_KEY`. It only adds advice in words and never changes the plan. Rate limited to 6 an hour per user.
- `lib/geo.ts`: GPS math (distance, splits, best efforts inside a track), used by the tracker and by the server for Progress and records. `GpsTracker` saves the track to localStorage every few seconds, so a reload mid-run picks it back up.
- `lib/repo/food.ts`, `lib/openFoodFacts.ts`: food diary. Foods are stored per serving (kcal and grams of macros), with `serving_g` when the serving's weight is known. Entries copy the numbers, so editing or deleting a food never changes past days. Barcodes and online search go through the server to Open Food Facts (fixed host, identifying User-Agent, rate-limited per user); a scanned product is saved to the user's foods. The scanner uses the browser's `BarcodeDetector` when there is one and ZXing otherwise. Live camera scanning needs HTTPS; taking a photo works without it.
- `lib/stats.ts`, `lib/progress.ts`: exercise detail/records, muscle sets, Progress page data. Warm-ups don't count toward volume or records.
- `lib/strong.ts` is the pure CSV parser; `lib/repo/strongImport.ts` does matching and writes. Dedupe key is `sessions.source = 'strong'` + `source_key` (raw date + workout name). It deliberately excludes `Workout #`, which can renumber between exports.
- `lib/migrateV1.ts`: runs before the DB opens when a v1 database (has `xp_events`) is found. It builds into a temp file and swaps it in only when complete. v1 stored raw numbers in an unrecorded unit, hence `V1_WEIGHT_UNIT` / `V1_DISTANCE_UNIT`.
- `lib/export.ts`: Strong-layout CSV and full JSON backup.

## Design system

Dark fantasy "arcane forge" theme (`SPEC.md` §13) in `app/globals.css`. The §13 tokens in `:root` are canonical (`--arcane`, `--live`, `--ember`, `--blood`, `--parchment`, `--rank-*`, …); older names (`--primary`, `--accent-cyan`, `--xp-color`, `--danger`, …) are aliases of them, so new code uses the §13 names. **Light is earned, and loud:** the base (pages, lists, forms, plain cards) is flat, with no ambient animation, decorative glow, gradients or sci-fi details (scanlines, grids, HUD brackets). What was earned (`--ember`: full bars, cleared quests, ticked sets, records), what is live (`--live`: the active workout, the rest timer, the lit tab) and the System's own pieces (its windows, the level medallion, the rank shield, the streak flame, the XP bar, primary buttons) get the full treatment: strong glow, forged gradients, ornament and motion. System windows and popups wear forged frames (`.sys-window`, `.sys-popup`: outer rule, inner rule, engraved corner pieces masked from the `--orn-*` SVGs, a divider with a diamond under the title). Respect `prefers-reduced-motion`: the decorative loops are switched off in its block at the end of `globals.css`.

Type has three tiers: `var(--font-ui)` (system font) for all UI and numbers (with `tabular-nums`), `var(--font-serif)` (Cinzel) for page titles and section headings, `var(--font-gothic)` (Grenze Gotisch) for drama only (System popups, level, rank). Both display fonts load through `next/font/google` in `app/layout.tsx`. Buttons are sentence case; labels are at least 11px; touch targets at least 44px; text contrast at least 4.5:1. Branding is text-only, with no logo image.

Layout and navigation (`app/(app)/layout.tsx`, styles in `app/(app)/shell.css`, nav items and `isActive` in `lib/nav.ts`): one phone-width column at every width, no sidebar. A bottom bar (Home → `/system`, Quests, Train, Progress, More) is hidden during a live workout; Train and More open sheets that cover the bar (higher z-index, `dvh` heights, never `vh`). `/` redirects to `/system`; the old Today page lives at `/week`. Inputs get `font-size: 16px` at ≤640px to prevent zoom, and modals become bottom sheets. The app draws under the status bar, so anything at the top needs `env(safe-area-inset-top)`, and anything at the bottom needs `env(safe-area-inset-bottom)`. Sounds: `lib/sound.ts` (Web Audio, mute switch in More and Settings). The workout page keeps the screen on through `lib/wakeLock.ts` (switch in Settings).

## PWA

`public/sw.js` is network-first and never caches `/api`. It's only registered in production builds, so test it with `npm run build`. Bump `CACHE` when changing what it precaches. The icons in `public/icons/` are committed PNGs from `scripts/make-icons.mjs`.

## Rest timer notifications

A phone suspends the page while the screen is off, so `lib/push.ts` keeps a copy of the rest timer on the server and sends a Web Push when it ends. `useRestTimer` keeps that copy in sync and cancels it just before the end if the page is on screen, since the beep covers that case. Timers are in memory, so a restart mid-rest loses that one notification. `lib/push.ts` only stores endpoints on known browser push services, because the server sends requests to whatever is stored. It needs HTTPS, and on iPhone the app must be added to the Home Screen first.

## Docker

- `.dockerignore` must exclude `node_modules`, or Windows binaries overwrite the Linux SQLite build.
- `.gitattributes` forces LF on `*.sh` and `Dockerfile`. A CRLF `docker-entrypoint.sh` won't run in the container.
- Use named volumes (`-v astrofit_data:/config`). WAL locking breaks on Windows bind mounts.
- `docker-entrypoint.sh` starts as root only to chown `/config`, then re-runs itself as the `node` user with `setpriv`. Don't add a `USER` line to the Dockerfile, or bind mounts fail with "Permission denied".
- `docker-entrypoint.sh` generates `SESSION_SECRET` into `/config/.session_secret` when it isn't set.

## Backups, updates, sign-ins

`lib/backupCore.ts` and `lib/updateCore.ts` are shared, unchanged, with NitroLog, ComicOrbit, SkyBit and Amethyst. Fix them in all five. `lib/backup.ts` is AstroFit's config; `instrumentation.ts` runs the nightly copy and the daily update check. The restore route uses `route(..., { raw: true })` so the wrapper doesn't read the upload. `sign_ins` is schema V5. The Dockerfile writes `/app/.build-time` for the update check.

## The System (this fork only)

A Solo Leveling-style game layer (daily and weekly quests, XP, levels, E→S ranks shown as names, penalties, derived stats). `SPEC.md` (v2) is the source of truth for its rules, the look and the milestones; read it before working on it. v2 judges free-form workouts (no program needed), and the R-milestones in `SPEC.md` §16 restyle the whole app around the System. If the spec is ambiguous, take the simplest reading and list it under "Spec questions" in the PR. Never change a rule silently.

- **Derived, never awarded.** `lib/system/engine.ts` is a pure function: history snapshot + rules + config + today → ledger + state. No DB access, no clock, no randomness. Everything the System shows is recomputed from AstroFit's own data.
- **Engine modules.** `engine.ts` is the entry point and runs the day-by-day ledger. Pure helpers beside it: `lifts.ts` (working sets, top sets, beat last time), `workouts.ts` (§4: one workout per local day of finished sessions, counted at ≥ 4 loaded working sets; Show up, Effort by INOL with its caps, Loadout complete, Beat last time and records per day; momentum; §10b cardio XP), `weekly.ts` (weekly quests on the weekly target, ISO weeks, wildcard rotation; evaluated one week at a time inside the day loop), `trials.ts` (rank trials D→S), `stats.ts` (STR/VIT/END/INT/SEN over a rolling window). The day loop is sequential because level and rank set the daily targets (`dailyTargetsFor` in `rules.ts`, SPEC §3): each day uses the level and rank at its start. Workout events and momentum don't depend on rank, so they're worked out before the loop; the weekly shortfall (`week_short`) is booked on Sunday once that Sunday is over. The weekly target (1–7, default 4) lives in `system_config.overrides` JSON as `weeklyTarget` and is read through `weeklyTargetOf()`.
- **One coupling point.** `lib/system/snapshot.ts` is the only file that reads upstream tables (read-only). Other System code works on its plain objects. If upstream's schema changes, only this file and its tests should need to.
- **Own storage.** System tables are named `system_*` and created idempotently (`CREATE TABLE IF NOT EXISTS`) by `lib/system/store.ts`, versioned by a `settings` row `system_schema_version`. Never add System tables to upstream's `MIGRATIONS` array. **Never create a table named `xp_events`**: `lib/migrateV1.ts` treats a DB containing it as v1 and converts it on boot.
- **Storage, API and page (M4).** `lib/system/store.ts` owns the tables (`system_config`, `system_cache`, `system_seen`, all `ON DELETE CASCADE` from `users`); `ensureSystemTables` runs on every request because a restore can swap the DB file. `lib/system/service.ts` is the server glue: it reads the clock, runs the engine for today in the stored zone, caches by a hash of the snapshot + config + today + `RULES_VERSION`, picks unseen popups, and writes the quick-log "Daily Quest" session through `lib/repo/sessions.ts`. Routes: `GET /api/system`, `PUT /api/system/config`, `POST /api/system/seen`, `POST /api/system/quick-log`. Page: `app/(app)/system/page.tsx`, styles in the System block at the end of `app/globals.css`.
- **Pushes and app-wide popups (M5).** `lib/system/notify.ts` is pure: engine result + local day + local "HH:MM" + keys already sent or seen → the pushes due (20:00 daily reminder while the daily or penalty quest is open, penalty quest from 00:05, level-up and rank-up from today or yesterday that the app hasn't shown). Times live in `rules.ts` (`PUSH`). `lib/system/pushJob.ts` runs it every minute for enabled users with a device, sends through upstream's `sendToUser`, and records each push in `system_seen` as a `push:…` key (recorded before sending, so a failed push isn't retried every minute). `instrumentation.ts` starts it (one line). `app/(app)/system/Popups.tsx` holds the System window; the layout mounts `AppSystemPopups`, which reads `GET /api/system/popups` on navigation and on return to the foreground, everywhere except the System page and a live workout.
- **Loadouts (R5).** A loadout block's own per-set numbers live in `system_loadout_sets` (`store.ts`, keyed by `routine_blocks.id`, cascade-deleted with the block). `lib/system/loadouts.ts` is pure: seeding a workout from them (`seedPlan`, used by upstream's `startFromRoutine`), cleaning them, and matching a finished workout to its loadout for the "Save today's numbers?" prompt; `loadoutService.ts` is the server glue.
- **Workout screen (R4).** `lib/system/projection.ts` is pure: `projectSession` diffs two engine runs (the session unfinished, then finished), so the projected XP is exactly what the ledger will book, and right after a finish the same diff is the tally. Per-set XP is set XP after the workout's Effort cap, times momentum, so the sets add up to Effort. `GET /api/system/live?session=N` serves it (`sessionView` in `service.ts`); `lib/system/workoutView.ts` (client-safe) words the strip's chips and the tally's lines and steps the level bar. UI: `app/components/session/LiveStrip.tsx` (the sticky strip, refetched after each saved set change), the XP column in `LiftCard`, and `FinishTally.tsx` in the finish summary (a toll per quest, the bigger sound when the bar reaches a new level; the level-up scroll itself still shows on Home).
- **Progress (R6).** `lib/system/bodyweight.ts` is pure: weigh-ins, the 7-day average, the 4-week least-squares trend, the target lane (from the 7-day average on the day the target was set, at the weekly rate, stopping at the goal), ahead/in/behind, "at this pace", and the chart's view (`bodyweightView`: window, lane and projection points, y range). The target (`bodyweightTarget: { goalKg, ratePerWeek, setOn }`, kg, rate signed) lives in `system_config.overrides`; `updateConfig` restarts `setOn` when the numbers change and refuses a rate that heads away from the goal. `lib/system/history.ts` gives one row per local day of finished sessions with that day's workout-quest and cardio XP. `GET /api/system/progress?weeks=N` serves both (`progressView`); `lib/system/progressText.ts` (client-safe) words them and lays out the chart's axes. UI: `app/(app)/progress/Bodyweight.tsx` (card, SVG chart, target form) and the Progress page; Home's bodyweight card links to it with the lane status.
- **Milestones (R7).** `lib/system/milestones.ts` is pure: the §12 badge lines (attendance, dailies, clean sweeps, working sets, streaks, records, bulk) with each badge's earned day, counted from the start date. The engine calls it at the end of `runEngine` (`EngineResult.milestones`; the day loop records the first day each streak length was reached), and `GET /api/system` passes it through. A line's `value` is what counts toward its next badge (today's streak for streaks, the gain on the 7-day average for bulk); badges stay earned. Working sets and records count as the weekly wildcard counts them. Thresholds are `MILESTONES` in `rules.ts`. Badges give no XP and no popups until M6 decides. `lib/system/milestoneText.ts` (client-safe) words them, with kg thresholds in the user's unit; the window is `Milestones` on the Quests page.
- **Check-ins (R8).** `lib/system/checkins.ts` is pure: the §10a triggers (Rest: the 3 days before today all had a counted workout, or this week's Effort XP before today ≥ 1.5 × the weekly average of the 4 weeks before, all on or after the start date; Eat: a gain target set by then, the 7-day average under the goal and the 14-day trend below the rate; Stretch: a counted workout today), the first of Rest, Eat, Stretch offered, at most one a day and three a week, none on paused days. Confirmed check-ins (`system_checkins`: user_id, day, kind, at; one a day) are the engine's only recorded input: `compute()` reads them into `config.checkins`, so every run (the workout projection too) and the cache stamp see them. A confirmed one keeps its day's kind and its place in the week and books +10 XP (`checkin:<day>`), even if later edits change the trigger. Thresholds are `CHECKINS` in `rules.ts` (`RULES_VERSION` 7). `POST /api/system/checkin { kind }` confirms today's offer only (`confirmCheckin`). Words, including the spec's messages and the finish-screen advice, are in `lib/system/checkinText.ts`. UI: the `CheckIn` window at the end of Home (with the rest-day mobility advice, `EngineResult.mobility`), and the advice lines under the finish tally of a counted workout. Never pushed and never a popup.
- **Time.** Every day/week boundary goes through `lib/tz.ts` with the user's stored time zone. Weeks start Monday.
- **Rules.** All numbers live in `lib/system/rules.ts` with a `RULES_VERSION`. Changing a number means bumping it.
- **Upstream files (v2, `SPEC.md` §15):** upstream is not tracked any more. The frontend (`app/**`, styles, components) is ours to change freely. The data layer stays upstream-compatible: never change upstream's tables or its `MIGRATIONS`; new data goes in `system_*` tables. Server code outside `lib/system/` may change when a milestone needs it, with the reason in the PR.
- **Tests.** Engine behaviour is covered by Vitest with synthetic histories (no real data, no DB). Every rule in `SPEC.md` gets at least one test, including time-zone day boundaries and week rollover.
- **Theme.** Dark fantasy, "arcane forge" (`SPEC.md` §13): deep greenish-blue verdigris, ember gold for what you earned, forged frames for the System; the System speaks in short, blunt messages on parchment scrolls; glow and motion go to what you earned, what is live and the System's own pieces. All text and styling original. No names, art or quoted lines from Solo Leveling, and no blue holographic window.
