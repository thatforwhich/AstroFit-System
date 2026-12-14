# The System: spec

Version 1, 2026-12-14. Every number here is a starting value, tuned in M6 after real use. Rules live in code in `lib/system/rules.ts`; this file says what they mean.

## 1. What it is
A Solo Leveling-style game layer on top of AstroFit: daily and weekly quests, XP, levels, E→S ranks, penalty quests and RPG stats. It **reads** what you log in AstroFit and judges it. You never log anything twice.

Decided (2026-12-14):
| Question | Answer |
|---|---|
| Daily quests | **Both:** a fixed bodyweight daily every day, plus quests from the training plan on training days |
| Penalties | **Penalty quests + full anime mode:** a missed daily gives a penalty quest; failing that costs XP; long inactivity decays rank |
| Scope | **Lifting + body weight.** Cardio is out for now (easy to add later) |
| Stats | **Derived from training**, no stat points to spend |

Theme: original text and visuals in the spirit of a "System" window (dark, blue glow, terse system messages). No names, art or quoted lines from the manhwa/anime.

## 2. Core idea: the System is a pure function of your history
`state = engine(history, rules, config, today)`

- **history:** read-only snapshot of AstroFit tables (`sessions`, `blocks`, `sets`, `exercises`, `programs`, `program_days`, `routines`, `body_entries`) for one user.
- **rules:** the constants in `lib/system/rules.ts`, with a `RULES_VERSION`.
- **config:** per user: System start date, time zone, on/off, pause windows, exercise mapping.

The engine walks day by day from the start date to today (in the user's time zone) and produces a **ledger**: every quest outcome, XP gain or loss, level-up, rank change and stat change, each with a reason.

Why: imports and edited sessions count automatically, nothing is ever double-awarded, there are no hooks inside upstream code, and changing a rule means bumping `RULES_VERSION` and recomputing. Trade-off (accepted): editing an old session can change past XP. The ledger shows why.

Days before the start date never give XP or penalties. They only feed stats (rolling windows) and "beat last time" comparisons, so importing old Strong history doesn't hand out free levels.

## 3. Daily quest (every day)
Fixed bodyweight quest. Counted from **done, non-warm-up sets** of these exercises in **any** session that local day:

| Rank | Push Up | Crunch (or a custom "Sit Up") | Squat (bodyweight) | Plank |
|---|---|---|---|---|
| E | 20 | 20 | 30 | 60 s |
| D | 40 | 40 | 50 | 90 s |
| C | 60 | 60 | 70 | 120 s |
| B | 80 | 80 | 90 | 150 s |
| A | 100 | 100 | 100 | 180 s |
| S | 100 | 100 | 100 | 180 s, plus one weighted variant of your choice |

- Cleared when all four totals are met by 23:59 local time. Reward **100 XP**.
- Optional bonus: a weigh-in that day (`body_entries` row) gives **+10 XP**.
- The exercise mapping is config (by exercise id), so a renamed or custom exercise still counts.
- **Quick log:** the System page has a "Log daily quest" button that creates or extends a session named "Daily Quest" through AstroFit's own repo functions. Otherwise the daily is too much friction.

## 4. Plan quests (training days only)
A training day is a weekday that has a `program_days` row in the user's **active** program. (Check the weekday convention, 0 = Sunday or Monday, against `lib/builder.ts`.)

| Quest | Cleared when | XP |
|---|---|---|
| Show up | A finished session that day whose `routine_id` is that day's routine | 150 |
| Full volume | That session's done working sets ≥ the routine's prescribed working sets | +50 |
| Beat last time | Per exercise: top working set beats the last session of the same exercise (more weight at the same reps, or more reps at the same weight) | +25 each, max +100 |
| New record | An e1RM record, same definition as AstroFit's Records (`lib/stats.ts`; warm-ups never count) | +50 each, max +150 |

A planned session done the next day instead still clears "Show up" (a 48 h make-up window) but gives no XP for the other three quests.

## 5. Weekly quests (Monday 00:00 → Sunday 23:59, local)
| Quest | Cleared when | XP |
|---|---|---|
| Full attendance | Every planned session of the week done (make-ups count) | 300 |
| Seven for seven | Daily quest cleared all 7 days | 300 |
| Know your body | ≥ 3 weigh-ins | 150 |
| Wildcard (rotates by ISO week number) | One of: a new record · +10% weekly working sets vs the last 4-week average · every session with all sets logged with RPE · one extra unplanned session | 200 |
| Clean sweep | All of the above | +200 |

Streak bonus (daily quest streak): +200 at 7 days, +1000 at 30 days, then +1000 every 30 days.

## 6. Penalties ("penalty quest + full anime mode")
1. **Missed daily** (day D): on D+1 a **Penalty Quest** appears: that day's daily plus 50% of each target on top.
   - Cleared on D+1: no loss, and the streak survives (counted as a save, at most once a week).
   - Not cleared: **−150 XP**, and the streak breaks.
2. **Missed planned session:** the make-up window (§4) passes with no session → **−100 XP**.
3. **XP floor:** XP can't drop below the start of your current level. Levels never go down. Rank can.
4. **Rank decay:** a day counts as **active** if any daily, penalty quest or planned session was cleared. After 7 inactive days you get a warning. At 14 inactive days your rank drops one tier, and every further 14 days drops another, down to E. Decay tiers are removed by a **Comeback**: 5 dailies plus 2 planned sessions within 7 days.
5. **Pause:** declared ahead of time (exams, illness, travel), at most 14 days per quarter. Paused days give no XP, penalties or decay.

## 7. Levels
- Total XP needed for level n: **T(n) = 50·(n² − 1)**. Level 10 ≈ 5k, 30 ≈ 45k, 50 ≈ 125k, 100 ≈ 500k.
- Rough pace: a consistent week (7 dailies, 4 sessions, most weeklies) ≈ 2,500–3,000 XP, so level 10 in ~2 weeks, level 30 in ~4 months, level 50 in ~1 year. Tune in M6.

## 8. Ranks
Rank = the lower of (rank allowed by level, highest trial cleared), minus decay tiers.

| Rank | Level | Trial to unlock it (any time after reaching the level) |
|---|---|---|
| E | 1 | — |
| D | 10 | 14-day daily-quest streak |
| C | 25 | 4 consecutive weeks of Full attendance |
| B | 45 | e1RM +10% on 3 different movement patterns vs. when you reached C |
| A | 70 | 12 weeks with Full attendance in ≥ 10 of them, and stats sum ≥ a threshold set in M6 |
| S | 100 | 6 consecutive months without a decay tier, and every stat ≥ 70 |

Trials show up in the quest log once their level is reached. Rank-ups get a big System message.

## 9. Stats (derived, rolling 8 weeks, 0–100)
| Stat | Measures | From |
|---|---|---|
| STR | Relative strength | Best e1RM per movement pattern (squat, hinge, h_push, v_push, h_pull, v_pull; from `exerciseSeed` patterns) ÷ latest body weight, mapped to 0–100 against fixed standards |
| VIT | Consistency | % of planned sessions done + % of dailies cleared |
| END | Work capacity | Weekly working sets + daily-quest reps vs. targets |
| INT | Training smarts | % of exercises where "Beat last time" or the coach's suggested increase was hit; deloads taken when suggested count positively |
| SEN | Self-awareness | Weigh-in regularity + share of working sets logged with RPE |

Stats are display, plus inputs to the A and S trials. The exact mapping curves live in `rules.ts` and are tuned in M6.

## 10. Architecture
Based on the phase-1 audit (`docs/agentbox/AUDIT.md`).

- Everything in `lib/system/`:
  - `rules.ts`: constants + `RULES_VERSION`.
  - `snapshot.ts`: read-only queries into upstream tables → plain objects. The **only** file that knows upstream's schema.
  - `engine.ts`: pure; snapshot + rules + config + today → ledger + state. No DB, no clock.
  - `store.ts`: own tables.
- **Storage:** same DB, own tables created idempotently on first use (`CREATE TABLE IF NOT EXISTS system_*`), with a version row in `settings` (`system_schema_version`). **Not** in upstream's `MIGRATIONS`, which would collide with upstream's future migrations and make backups unreadable to upstream builds. **Never name any table `xp_events`**: upstream treats a DB containing it as v1 and converts it on boot.
  - `system_config` (user_id PK, enabled, start_date, tz, pauses JSON, overrides JSON)
  - `system_cache` (user_id PK, rules_version, history_stamp, state JSON, ledger JSON)
  - `system_seen` (user_id, event_key, seen_at): which messages the UI has already shown
- **Recompute:** on `GET /api/system`. Skip it if the history stamp (max `done_at` / `ended_at` / body entry id / config change) and `RULES_VERSION` match the cache. Single user, so a full recompute is milliseconds.
- **Time:** all day and week boundaries through `lib/tz.ts` with the stored tz.
- **API:** `app/api/system/route.ts` (state, today's quests, weekly, trials, ledger page) and `app/api/system/config/route.ts` (enable, start date, tz, pause, exercise mapping), both through `route()`.
- **UI:** new `app/(app)/system/page.tsx` (status window: level, XP bar, rank, stats; today's quests; weekly; trials; ledger) + one nav entry in `app/(app)/layout.tsx`. Styles in the "additions" section of `app/globals.css`. Unseen events (level-up, rank-up, penalty) pop up as System windows when the page opens.
- **Upstream files touched:** `layout.tsx` (one nav entry), `globals.css` (additions section), `instrumentation.ts` (one line for M5 scheduling), `CLAUDE.md`, `package.json` (test runner). Nothing else.
- **Tests:** Vitest (dev dependency). The engine is pure, so test it with synthetic histories: clear/miss/penalty/streak/decay/pause, time-zone day boundaries (late-night sets around 00:00), week boundaries, make-up window, imports before the start date, XP floor.

## 11. Milestones (one PR each)
| # | Contents | Done when |
|---|---|---|
| M0 | This spec; `CLAUDE.md` System section | Committed to `main` |
| M1 | `rules.ts`, `snapshot.ts`, pure `engine.ts` for the **daily quest, XP and levels**; Vitest + fixtures | Tests green; no runtime effect (nothing wired yet) |
| M2 | Plan quests, weekly quests, streaks, records/beat-last-time detection, weigh-ins | Tests for each quest incl. make-up window and week rollover |
| M3 | Penalties, XP floor, ranks + trials, decay + Comeback, pause, stats | Tests for every penalty path and decay timing |
| M4 | `store.ts` + own tables, API, System page, quick-log daily, nav entry | Works on the deployed app; first schema change (backup + restore test before deploying) |
| M5 | Push: daily reminder 20:00 if not cleared, penalty quest at 00:05, level/rank-up; in-app System popups | Pushes arrive on the phone (installed PWA) |
| M6 | Tuning after ~2 weeks of real use: XP pace, targets, stat curves, trial thresholds (`RULES_VERSION` bump) | The pace feels right |

M1–M3 change nothing at runtime.

## 12. Known risks
- **Daily friction:** logging push-ups every day in a lifting app is annoying. The quick-log button (M4) is a must.
- **Harsh mode backfiring:** XP loss plus decay can make a bad week feel like quitting is easier. Pause and Comeback exist for that. Revisit in M6.
- **Upstream drift:** `snapshot.ts` is the only coupling point. Upstream syncs check `lib/schema.ts` diffs against it.
- **Retroactive recompute:** editing old sessions changes the ledger. Intended, but surprising the first time.
