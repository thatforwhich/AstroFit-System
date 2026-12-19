# The System: spec

Version 2, 2026-12-14. Every number here is a starting value, tuned in M6 after real use. Rules live in code in `lib/system/rules.ts`; this file says what they mean.

Version 1 assumed you train from a Builder program on fixed weekdays. Version 2 judges free-form workouts instead (§4–§6), adds small XP sources (§10), a bodyweight target (§11) and milestones (§12), and turns the whole app into the System's frontend (§13–§14).

## 1. What it is
A Solo Leveling-style game layer on top of AstroFit: daily and weekly quests, XP, levels, ranks, penalty quests and RPG stats. It **reads** what you log in AstroFit and judges it. You never log anything twice. Since v2 the System is the point of the app: the app opens on it, and the rest of AstroFit is there to feed it.

Decided in v1 (2026-12-14):
| Question | Answer |
|---|---|
| Daily quests | **Both:** a fixed bodyweight daily every day, plus quests for training (v2: for every workout, §4) |
| Penalties | **Penalty quests + full anime mode:** a missed daily gives a penalty quest; failing that costs XP; long inactivity decays rank |
| Scope | **Lifting + body weight.** Cardio gives a little XP since v2 (§10b) |
| Stats | **Derived from training**, no stat points to spend |

Decided in v2 (2026-12-14):
| Question | Answer |
|---|---|
| Training style | **Free-form.** No fixed program. Workouts start empty or from a **loadout** (a saved routine with its own numbers) |
| Workout XP | **Estimated from effort** with a published formula (INOL, §4). Not judged by an LLM: it would break §2 |
| Consistency | **Momentum:** your 6th workout in 14 days is worth more than your first after a break |
| Attendance | A **weekly target** you set (number of workouts, any days) |
| Missing it | **Harsh mode:** −100 XP per workout short |
| Cardio | Small XP, never a workout |
| Fairness | Nothing may require a particular lift or a strength standard (joint injuries). STR only counts patterns you train |
| Rest, food, stretching | **Honour-system check-ins** on days their trigger fires, never every day |
| Look | **Dark fantasy** ("arcane forge"), the System speaking on parchment scrolls (§13) |
| Upstream | **Not tracked any more.** The frontend is ours; the database stays compatible (§15) |

Theme: original text and visuals. No names, art or quoted lines from the manhwa/anime, and no blue holographic "system window".

## 2. Core idea: the System is a pure function of your history
`state = engine(history, checkins, rules, config, today)`

- **history:** read-only snapshot of AstroFit tables (`sessions`, `blocks`, `sets`, `exercises`, `programs`, `program_days`, `routines`, `body_entries`, cardio) for one user.
- **checkins:** the only thing recorded inside the System itself: which honour-system check-ins you confirmed (§10a), stored in `system_checkins`.
- **rules:** the constants in `lib/system/rules.ts`, with a `RULES_VERSION`.
- **config:** per user: System start date, time zone, on/off, pause windows, exercise mapping, weekly target, bodyweight target.

The engine walks day by day from the start date to today (in the user's time zone) and produces a **ledger**: every quest outcome, XP gain or loss, level-up, rank change and stat change, each with a reason.

Why: imports and edited sessions count automatically, nothing is ever double-awarded, there are no hooks inside upstream code, and changing a rule means bumping `RULES_VERSION` and recomputing. Trade-off (accepted): editing an old session can change past XP. The ledger shows why.

Days before the start date never give XP or penalties. They only feed stats (rolling windows), reference e1RMs and "beat last time" comparisons, so importing old Strong history doesn't hand out free levels.

## 3. Daily quest (every day)
Fixed bodyweight quest. Counted from **done, non-warm-up sets** of these exercises in **any** session that local day.

Targets grow with **level**, and **rank** decides how far they may go. Each rank has a row at the level that unlocks it (§8); between two rows every target climbs in a straight line with level, rounded to the nearest 5 reps and 15 s of plank:

| Rank (level) | Push Up | Crunch (or a custom "Sit Up") | Squat (bodyweight) | Plank |
|---|---|---|---|---|
| E Ash (1) | 10 | 10 | 15 | 30 s |
| D Iron (10) | 15 | 15 | 25 | 60 s |
| C Steel (25) | 25 | 25 | 35 | 75 s |
| B Silver (45) | 40 | 40 | 55 | 90 s |
| A Gold (70) | 55 | 55 | 75 | 120 s |
| S Obsidian (100) | 75 | 75 | 100 | 150 s, plus one weighted variant of your choice |

- **Rank holds it back:** the targets never pass the next rank's row. Past level 10 without the Iron trial, the daily stays at Iron's row until the trial is cleared, so a rank-up never makes the daily jump. After a decay tier (§6.4) the lower rank's limit applies, so the daily drops with it. At S it stops at S's row.
- Each day uses the level and rank it starts with. Example: level 5 at E is 10 / 10 / 20 / 45 s; level 35 at C is 35 / 35 / 45 / 90 s.
- Changed 2026-12-19 (`RULES_VERSION` 8): before, the targets were fixed per rank, from 20 / 20 / 30 / 60 s at E to 100 / 100 / 100 / 180 s at A and S.
- Cleared when all four totals are met by 23:59 local time. Reward **100 XP**.
- Optional bonus: a weigh-in that day (`body_entries` row) gives **+10 XP**.
- The exercise mapping is config (by exercise id), so a renamed or custom exercise still counts. It is also the answer to joint trouble: map a part to a gentler variant (for example incline push-ups) and it counts in full.
- **Quick log:** a "Log daily quest" button creates or extends a session named "Daily Quest" through AstroFit's own repo functions.

## 4. Workout quests (every workout)
Replaces v1's plan quests. A **workout** is all of one local day's finished sessions taken together. It **counts** when it holds at least **4 working sets with a load** (weight > 0, warm-ups excluded). So the bodyweight "Daily Quest" session alone never counts, and two sessions on one day are one workout.

| Quest | Cleared when | XP |
|---|---|---|
| Show up | The day's workout counts | 40 × momentum |
| Effort | The day's workout counts | sum of set XP (below), at most 150, × momentum |
| Loadout complete | A session that day was started from a loadout, and its done working sets ≥ the loadout's working sets | 25 × momentum |
| Beat last time | Per exercise: top working set beats the last workout with that exercise (more weight at the same reps, or more reps at the same weight) | +25 each, max +100 |
| New record | An e1RM record, same definition as AstroFit's Records (`lib/stats.ts`; warm-ups never count) | +50 each, max +150 |

**Effort (INOL).** For each working set with a load:
- intensity = 100 × weight ÷ reference e1RM, capped at 95. The reference e1RM is that exercise's best e1RM before this day (history before the start date counts), or, for an exercise with no history, its best e1RM in this workout.
- INOL = reps ÷ (100 − intensity).
- set XP = 25 × INOL.

Caps per workout: once one exercise reaches 2.0 INOL, or one primary muscle (the exercise's first primary muscle) reaches 3.0, its further sets earn nothing. Effort XP is rounded once, at the end. A typical hard set is 0.25–0.4 INOL (6–10 XP), so 15 hard sets earn about 125 XP before momentum.

**Momentum.** m = 1 + 0.5 × min(1, W ÷ (2 × weekly target)), where W = counted workouts in the 14 local days before this one. A first workout after two weeks off gets ×1.0; training at your target pace gets ×1.5. It multiplies Show up, Effort and Loadout complete, not Beat last time or New record.

Calibration: a solid workout (15 hard sets from a loadout, full momentum) is about 1.5 × (40 + 125 + 25) ≈ 285 XP before beats and records, roughly v1's planned session, so the pace in §7 holds. A first workout back is about two thirds of that.

**Live view.** The workout screen shows each set's XP when it's ticked and the projected total (§14). XP is banked only when the workout is finished; the ledger is still derived from finished sessions.

## 5. Weekly quests (Monday 00:00 → Sunday 23:59, local)
| Quest | Cleared when | XP |
|---|---|---|
| Full attendance | Counted workouts this week ≥ your **weekly target** (config, 1–7, default 4) | 300 |
| Seven for seven | Daily quest cleared all 7 days | 300 |
| Know your body | ≥ 3 weigh-ins | 150 |
| Wildcard (rotates by ISO week number) | One of: a new record · +10% weekly working sets vs the last 4-week average · every session with all sets logged with RPE · one workout more than your weekly target | 200 |
| Clean sweep | All of the above | +200 |

Streak bonus (daily quest streak): +200 at 7 days, +1000 at 30 days, then +1000 every 30 days.

## 6. Penalties ("penalty quest + full anime mode")
1. **Missed daily** (day D): on D+1 a **Penalty Quest** appears: that day's daily plus 50% of each target on top.
   - Cleared on D+1: no loss, and the streak survives (counted as a save, at most once a week).
   - Not cleared: **−150 XP**, and the streak breaks.
2. **Short of the weekly target:** at the end of Sunday (local), **−100 XP** for each counted workout short of the target. No shortfall penalty for a week that contains a paused day or the start date.
3. **XP floor:** XP can't drop below the start of your current level. Levels never go down. Rank can.
4. **Rank decay:** a day counts as **active** if a daily, a penalty quest or a counted workout was cleared. After 7 inactive days you get a warning. At 14 inactive days your rank drops one tier, and every further 14 days drops another, down to E. Decay tiers are removed by a **Comeback**: 5 dailies plus 2 counted workouts within 7 days.
5. **Pause:** declared ahead of time (exams, illness, travel), at most 14 days per quarter. Paused days give no XP, penalties or decay.

## 7. Levels
- Total XP needed for level n: **T(n) = 50·(n² − 1)**. Level 10 ≈ 5k, 30 ≈ 45k, 50 ≈ 125k, 100 ≈ 500k.
- Rough pace: a consistent week (7 dailies, 4 workouts, most weeklies) ≈ 2,500–3,000 XP, so level 10 in ~2 weeks, level 30 in ~4 months, level 50 in ~1 year. Tune in M6.

## 8. Ranks
Rank = the lower of (rank allowed by level, highest trial cleared), minus decay tiers. The letters stay in code and rules; the screen shows only the **name** in its colour (§13).

| Rank | Name | Level | Trial to unlock it (any time after reaching the level) |
|---|---|---|---|
| E | Ash | 1 | — |
| D | Iron | 10 | 14-day daily-quest streak |
| C | Steel | 25 | 4 consecutive weeks of Full attendance (weekly target hit) |
| B | Silver | 45 | e1RM +10% on 3 different movement patterns vs. when you reached Steel |
| A | Gold | 70 | 12 weeks with Full attendance in ≥ 10 of them, and stats sum ≥ a threshold set in M6 |
| S | Obsidian | 100 | 6 consecutive months without a decay tier, and every stat ≥ 70 |

Trials show up on the Quests screen once their level is reached. Rank-ups get a big System scroll.

## 9. Stats (derived, rolling 8 weeks, 0–100)
| Stat | Measures | From |
|---|---|---|
| STR | Relative strength | Best e1RM per movement pattern (squat, hinge, h_push, v_push, h_pull, v_pull; from `exerciseSeed` patterns) ÷ latest body weight, mapped to 0–100 against fixed standards, **averaged over the patterns you trained in the window**. A pattern you don't train never counts against you. None trained: 0 |
| VIT | Consistency | Share of the weekly target met (each week: min(1, counted workouts ÷ target)) + % of dailies cleared |
| END | Work capacity | Weekly working sets + daily-quest reps vs. targets |
| INT | Training smarts | % of exercises where "Beat last time" or the coach's suggested increase was hit; deloads taken when suggested count positively |
| SEN | Self-awareness | Weigh-in regularity + share of working sets logged with RPE |

Stats are display, plus inputs to the A and S trials. The exact mapping curves live in `rules.ts` and are tuned in M6.

## 10. Small XP sources
### 10a. Check-ins (honour system)
Advice the System gives only when your data calls for it. A check-in appears on Home on the day its trigger fires, with a button to confirm it. Confirming it **that day** gives **+10 XP**.

| Check-in | Trigger | Message |
|---|---|---|
| Rest | 3 days in a row with a counted workout, or this week's Effort XP ≥ 1.5× the weekly average of the previous 4 weeks | "Recovery is part of the work. Rest today." |
| Eat | A bodyweight target is set (§11) and the 14-day trend is behind its weekly rate | "Weight is behind target. Eat more." |
| Stretch | A day with a counted workout | "Five minutes of stretching before you leave." |

- At most **one** check-in is offered per local day and **three** per week (Monday–Sunday). When several trigger, the first in the order Rest, Eat, Stretch wins.
- Advice without XP: the finish screen of every counted workout says "Eat a real meal with protein in the next few hours." and "Five minutes of stretching before you leave."; a rest day after a workout suggests light mobility work.
- In the app only. Check-ins and advice are never pushed.

### 10b. Cardio
Finished cardio blocks of at least 10 minutes give **1 XP per minute**, at most **45 XP per local day**. Cardio never counts as a workout: not for Show up, momentum, the weekly target or decay.

## 11. Bodyweight target (display only)
Config: a goal weight and a weekly rate (kg per week; positive to gain, negative to lose). Progress shows the weigh-ins, the 7-day average, a **target lane** that starts at the 7-day average on the day the target was set and moves at the weekly rate, and "at this pace: <goal> by <date>", extrapolated from the last 4 weeks' trend. No XP of its own; it feeds the Eat check-in (§10a). Body fat and tape measurements are not shown.

## 12. Milestones (badges)
Derived from history like everything else, counted from the start date, shown on the Quests screen. Whether they give XP is decided in M6; until then they give none.

| Family | Badges |
|---|---|
| Attendance | 10, 25, 50, 100, 250 counted workouts |
| Quests | 10, 50, 100, 365 dailies cleared; 1, 10, 25 clean sweeps |
| Volume | 100, 500, 1,000, 5,000 working sets |
| Streaks | 7, 30, 100-day daily-quest streaks |
| Records | 10, 50, 100 new e1RM records |
| Bulk | +2, +5, +10 kg (7-day average vs. the 7-day average at the start date) |

No badge may depend on a particular lift or a strength standard.

## 13. The look
Dark fantasy, "arcane forge". All text and visuals are original.

- **Light is earned, and loud.** The base (pages, lists, forms, plain cards) is flat: no ambient animation, particles, decorative glow or gradients, and nothing sci-fi (scanlines, grids, HUD brackets). What you earned (a full bar, a cleared quest, a ticked set, a record, a level-up: ember gold), what is live (the active workout, the rest timer, the lit tab: lit aqua) and the System's own pieces (its windows, the level medallion, the rank shield, the streak flame, the XP bar, primary buttons) get the full treatment: strong glow, forged-metal gradients, ornament and motion. Sparks burst briefly (under 1 s) from the thing you just earned. `prefers-reduced-motion` turns motion off.
- **Fantasy ornament** marks the System. Its windows and announcements wear forged frames: an outer rule, an inner rule with engraved corner pieces, and a divider with a diamond under the title. Page titles sit over an engraved rule that starts with a diamond. Home in the bar is a keep. The Train button is a medallion in a gold rim. Level-up, rank-up and trial windows break out in rays of light.
- **Palette** (tokens in `app/globals.css`):

| Token | Use | Value |
|---|---|---|
| `--bg` | page (dark stone, a breath of green-blue) | `#070b0d` |
| `--surface`, `--surface-2` | cards, sheets | `#0d1417`, `#121b1f` |
| `--border`, `--border-bright` | lines | `#1e2b31`, `#2b3c44` |
| `--text`, `--text-muted`, `--text-subtle` | text (all ≥ 4.5:1 on `--surface`) | `#e7efee`, `#a2b3b4`, `#7d9194` |
| `--arcane`, `--arcane-strong`, `--arcane-deep` | XP, levels, primary actions: verdigris on dark, a deep greenish blue for fills, and the dark end of forged fills | `#4cc6c0`, `#0a6870`, `#053a40` |
| `--live` | anything live (active workout, rest timer, the lit tab): the arcane light, lit | `#5cf0e0` |
| `--ember` | rewards: XP gains, records, cleared quests, level-ups | `#f2b544` |
| `--spark` | spark particles | `#ff8a3d` |
| `--blood` | penalties, warnings, destructive actions | `#ef5a5f` |
| `--parchment`, `--parchment-edge`, `--ink` | scrolls | `#a48b63`, `#7a6547`, `#1f140b` |
| `--rank-ash` … `--rank-obsidian` | rank names | Ash `#a39a8f`, Iron `#8f9aa6`, Steel `#8fb6cc`, Silver `#dfe3e8`, Gold `#e9b949`, Obsidian `#c9a4ff` |

- **Type**, three tiers. Gothic (Grenze Gotisch) for drama only: scroll headlines (Level up, Rank up, Quest cleared, Penalty), rank names, and the level, rank and streak on Home. Carved serif (Cinzel) for page titles and section headings. The phone's own font (`system-ui`) for everything else: buttons, inputs, lists and every number you read mid-set, with tabular figures. JetBrains Mono is gone. Fonts load through `next/font/google`, as JetBrains Mono did, so no new package.
- **The System speaks on scrolls.** System announcements (quest cleared, level up, rank up, trial cleared, penalties, warnings) and today's daily-quest notice on Home are dim, aged parchment with brown ink, never bright cream. A wax seal shows the kind: ember gold for rewards, blood red for penalties and warnings, arcane verdigris for rank changes. A scroll unrolls in under 400 ms. Everything else is a plain dark card. Messages stay short and blunt: "Daily quest cleared. +100 XP."
- **Ranks** show as a heraldic shield in the rank's metal, with the name in its colour (R3 puts the name in; until then the shield carries the letter). Changed after the R1 review, which asked for more fantasy; the first draft said name and colour only, no crest.
- **Words:** Quests (not missions), Loadouts (not routines).
- **Sound:** short original sounds synthesized in code (Web Audio): a deep toll for a cleared quest, a bigger one for a level-up or rank-up. Sets are silent. One mute switch (in More and in Settings), sound on by default. No vibration: Firefox for Android has none.
- **Screen stays on** during a workout (Screen Wake Lock), with a setting to turn it off.
- Touch targets ≥ 44 px, text contrast ≥ 4.5:1, labels ≥ 11 px.

## 14. Navigation and screens
- One layout at every width: a phone-width column, centred on a computer. No sidebar, no drawer.
- Bottom bar: **Home** (the System), **Quests**, **Train** (big centre button), **Progress**, **More**. More and Train open sheets that slide up above the bar.
- **Home:** level (gothic numeral), rank name in its colour, XP bar, streak and momentum, today's daily-quest scroll, Train, this week's quests, the bodyweight card, today's check-in.
- **Quests:** daily (with the penalty quest when there is one), weekly, trials, milestones, and the log (the latest entries, then "View all").
- **Train sheet:** resume the active workout, start empty, start a loadout, log cardio, log the daily quest.
- **Workout:** per-set XP as you tick sets, the projected total, the momentum meter, quest progress (loadout sets, beat last time, records), and a finish tally that counts each quest into the level bar, followed by the advice lines (§10a).
- **Progress:** bodyweight graph with target lane and projection (§11), stats, records, history.
- **More:** Exercises, Loadouts, Builder, Settings, Admin, the sound switch, sign out.
- **Hidden** (routes stay, no way in from the UI): Food, run import and Strava, tape measurements, body fat.
- **Loadouts:** per-set numbers (weight × reps for each set, with a "same for every set" shortcut). Starting a loadout fills the workout with the loadout's own numbers, every time. When a finished workout's numbers differ from its loadout, the app asks "Save today's numbers to the loadout?". Adding an exercise to an empty workout still pre-fills from last time.

## 15. Architecture
Based on the phase-1 audit (`docs/agentbox/AUDIT.md`).

- Everything that judges lives in `lib/system/`:
  - `rules.ts`: constants + `RULES_VERSION`.
  - `snapshot.ts`: read-only queries into upstream tables → plain objects. The **only** file that knows upstream's schema.
  - `engine.ts`: pure; snapshot + check-ins + rules + config + today → ledger + state. No DB, no clock.
  - `store.ts`: own tables.
- **Upstream is not tracked any more (v2).** The frontend (`app/**`, styles, components) is this fork's to change freely. The data layer stays compatible with upstream: no changes to upstream's tables or its `MIGRATIONS`. Server code outside `lib/system/` (for example `lib/repo/sessions.ts` for loadout seeding) may change when a milestone needs it, with the reason in the PR.
- **Storage:** same DB, own tables created idempotently on first use (`CREATE TABLE IF NOT EXISTS system_*`), with a version row in `settings` (`system_schema_version`). **Not** in upstream's `MIGRATIONS`. **Never name any table `xp_events`**: upstream treats a DB containing it as v1 and converts it on boot.
  - `system_config` (user_id PK, enabled, start_date, tz, pauses JSON, overrides JSON): v2 adds the weekly target and the bodyweight target
  - `system_cache` (user_id PK, rules_version, history_stamp, state JSON, ledger JSON)
  - `system_seen` (user_id, event_key, seen_at): which messages the UI has already shown
  - `system_checkins` (user_id, day, kind, at): confirmed check-ins (v2)
  - `system_loadout_sets` (routine block id, position, kind, weight_kg, reps): a loadout's per-set numbers (v2)
- **Recompute:** on `GET /api/system`. Skip it if the history stamp (max `done_at` / `ended_at` / body entry id / check-in / config change) and `RULES_VERSION` match the cache.
- **Time:** all day and week boundaries through `lib/tz.ts` with the stored tz.
- **API:** `app/api/system/**` through `route()`.
- **Tests:** Vitest with synthetic histories, no real data and no DB. Every rule in this spec gets at least one test, including time-zone day boundaries and week rollover.

## 16. Milestones (one PR each)
| # | Contents | Done when |
|---|---|---|
| M0 | This spec (v1); `CLAUDE.md` System section | Committed to `main` |
| M1 | `rules.ts`, `snapshot.ts`, pure `engine.ts` for the **daily quest, XP and levels**; Vitest + fixtures | Done |
| M2 | Plan quests, weekly quests, streaks, records/beat-last-time detection, weigh-ins | Done |
| M3 | Penalties, XP floor, ranks + trials, decay + Comeback, pause, stats | Done |
| M4 | `store.ts` + own tables, API, System page, quick-log daily, nav entry | Done |
| M5 | Push: daily reminder 20:00 if not cleared, penalty quest at 00:05, level/rank-up; in-app System popups | Done |
| R0 | Spec v2 (this file) and `CLAUDE.md` | Committed to `main` |
| R1 | Base look and navigation: tokens, fonts and effects (§13), one layout with the bottom bar and the Train and More sheets (§14), hidden features, wake lock, sound module and mute switch | **The user reviews the PR before it merges** |
| R2 | Engine v2: workout quests, effort and momentum (§4), weekly target and its penalty (§5, §6), trials, STR and VIT (§8, §9), cardio XP (§10b), weekly target in config; `RULES_VERSION` bump | Tests for every rule |
| R3 | Home and Quests screens, scrolls with seals, rank names and colours | Screens match §13–§14 |
| R4 | Workout screen: live per-set XP, projected total, momentum meter, finish tally, sounds wired | Tests for the projection |
| R5 | Loadouts: per-set numbers in `system_loadout_sets`, seeding from the loadout, the save prompt | Tests for seeding |
| R6 | Progress: bodyweight target and graph (§11), stats, records, history; compact Exercises list | Tests for the trend and projection |
| R7 | Milestones (§12) | Tests per family |
| R8 | Check-ins and advice (§10a): engine, `system_checkins`, API, Home card, finish-screen lines | Tests for every trigger and limit |
| M6 | Tuning after real use: XP pace, targets, stat curves, trial thresholds, milestone XP (`RULES_VERSION` bump) | The pace feels right |

Order: R0 → R1 and R2 in parallel → R3 and R5 in parallel → R4 → R6 → R7 → R8 → M6. R1 waits for the user's review; the others merge once tests, typecheck and build pass.

## 17. Known risks
- **Daily friction:** logging push-ups every day in a lifting app is annoying. The quick-log button is a must.
- **Harsh mode backfiring:** XP loss plus decay can make a bad week feel like quitting is easier. Pause and Comeback exist for that. Revisit in M6.
- **Retroactive recompute:** editing old sessions changes the ledger. Intended, but surprising the first time.
- **Effort farming:** many light sets could farm XP. Light sets have a low INOL, and the caps per exercise, per muscle and per workout limit the rest.
- **New exercises:** with no history, a workout's top set is its own reference, so the first session of an exercise reads as hard. Accepted.
- **Honour system:** check-ins can be confirmed without doing them. That's why they're worth only 10 XP.
