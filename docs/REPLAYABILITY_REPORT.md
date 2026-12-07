# Daily replayability: consolidated report (2026-12-07)

One report for the replayability brief: what was built, what was checked and how, what was left, and what
still needs a real device or Reddit itself. It is a status report, not an audit. The long form is in
[REPLAYABILITY.md](REPLAYABILITY.md); the interface work is in [UI_REDESIGN.md](UI_REDESIGN.md). Nothing is
committed. The final release audit (findings, fixes, evidence, limits) is [FINAL_RELEASE_AUDIT.md](FINAL_RELEASE_AUDIT.md).

## 1. Implemented

| Item | What it is | Rules it does not touch |
|---|---|---|
| Personal Ghost Ferry | Your best delivered run of a voyage sails beside you as a translucent cyan ferry, with a "N m behind or ahead of your personal best" chip and a toggle. A picture only: no physics body. | physics, scoring, attempts, official/offline handling |
| Captain's Contracts | One optional extra goal a day (Clean Captain, Steady Hands, Precision Pilot, Explorer with a gold buoy). Judged "met" or "missed", kept in the journal and share text, never part of score, stars or attempts. | scoring, stars, attempts, whether a run counts |
| River fingerprint | Hashes rules (an objective's `{id, metric, min, max}`, a contract's `{id, goal, marker}`) and not wording. | the id format (`fv1-<date>-<fingerprint>`) |
| Difficulty calibration | 35 deterministic days (7 per archetype), three pilot-bot variants each; reachability of all 35 is in the default suite. | the limits (none changed) |
| Pause and resume | Header pause button, `Esc` or `P`, a pause sheet (Resume, Restart run, Leave to home) built on the existing `PauseGate`. | the simulation, its step, determinism |
| Contextual action bar | `body[data-ui]` state drives which controls show: loading, sailing, docking, paused, result. | input handling (keys and pointers unchanged) |
| Result sheet | Win and loss tone, "New personal best" badge, objective and contract cards with Met or Missed in words, score above the fold, pinned actions. | score, star, attempt and contract rules |
| Landscape layout | Two-column briefing and result at 640 px wide and up; compact voyage HUD at 520 px high and under; safe-area insets. | none |

Contract mix over 120 days: Steady Hands 36, Precision Pilot 34, Clean Captain 25, Explorer 25. Limits:
Steady Hands 6 to 12 degrees, Precision Pilot 75 to 85 percent.

## 2. Verified

**Automated.** `npx tsc --build` 0 errors. `npm run lint` 0. `npx vitest run` 738 of 738 in 42 files (736 before the final audit, 719
before this UI pass, 591 before the replayability work). `npm run build` succeeds. The default suite sails the
pilot bot through one fixture per archetype and proves reachability of all 35.

**Calibration (bot, 35 fixtures, 105 sails).** The main voyage was delivered on 35 of 35 fixtures by at least
one variant and 97 of 105 sails. Contracts were met by at least one variant on 33 of 35 fixtures (94.3%) and
in 79 of 105 sails (75.2%). Zero false successes. Zero unreachable objectives. A bot is a rough pilot and this
is not a substitute for human play.

**Browser, headless Chromium, built game, a stand-in for `/api/init`.**

- Ghost: the briefing sentence, the ghost drawn beside the ferry, the gap chip checked against an independent
  calculation, the toggle and its stored value, a lost run leaving the ghost alone, a real-key delivery
  replacing it, and "Vs personal best" on the result.
- Contracts: eight scenarios, one met and one missed for each contract kind, sailed with real key events, the
  result sheet, journal and share text each checked (table in REPLAYABILITY.md).
- Explorer buoy: the ring and chip turn green at 4 m, a near miss at 5.5 m does not count.
- A defect found and fixed on the way: docking of 84.7% read "85%" beside a missed 85% contract. It is floored
  now.
- **A genuine delivered run in the new UI** at 390x844 and 800x450 (Precision Pilot day, 2026-12-09), with the
  contract met and the objective missed, a new personal best, and runs that were not a new best. A failed
  (Capsized) run. Details in UI_REDESIGN.md.
- Pause and resume: frozen simulation, refused input, inert HUD, hidden-tab behaviour, no jump on resume.
- Ten viewports, seven states each: no page scroll, nothing outside the screen, no overlapping controls.

**Fingerprint stability.** Rewording an objective, a contract title or a label keeps the id; changing a limit,
a kind or the buoy changes it (tests in `voyageDaily.test.ts`).

## 3. Deferred (and why)

| Item | Why it is not built |
|---|---|
| Multi-stop delivery | Nothing can remove cargo from the simulation today; a stop needs a change to `ferrySim.ts`, to the replay format (a trust boundary), the rules, the generator and the UI. Not an addition. The design is in REPLAYABILITY.md. |
| Floating-cargo rescue, Captain's Forecast and tide timeline | They depend on new simulation state or on stops. |
| Cosmetic fleet | Not started. |
| Community harbor | Research only was asked for. The game's rule is no Redis and no server-held player data, and a community feature needs both. |
| Safe Delivery contract | It would be free: a delivery already means every item aboard. It means something once cargo can be dropped off. |
| Efficient Navigator contract | Rivers are 244 to 408 m long; a fair target needs per-river calibration. |
| Cargo "cancel" while loading | No such mechanic exists. Restart run is in the pause sheet. |
| Journal on the classic result | The classic game has no journal. |
| Share text rounds peak tilt to a whole degree | A peak of 8.1 degrees reads "8" beside a missed "under 8 degrees" contract in the share text (the sheet shows one decimal). Display only. |

## 4. Storage limitations

- The ghost, the journal and the ghost toggle live in this browser profile's `localStorage`. They are not
  shared, not synchronised, never sent to the server, and not a leaderboard.
- Two Reddit accounts in one browser profile share them (the home screen says so).
- Ghost: at most 8 voyages, newest first, the value capped at 120,000 characters, one track per voyage and
  mode, kept only if its score beats the track already kept. A 5-minute run is at most 1,300 samples.
- Stored data is untrusted. A ghost is checked against the river it claims to have sailed (inside the banks,
  no jump faster than the ferry, never back upstream, start and end at the two ends) and dropped if it fails.
  A store written by a newer version, or one that cannot be read, is never written over. If storage is missing,
  full or refuses a write, the best ghost lives in memory for the page and is retried at the next save.
- A hand-edited ghost score is trusted: the store is the player's own and never leaves the device.
- Clearing site data, private browsing, or another device or browser starts again from nothing.
- A page left open past UTC midnight saves a late run under the voyage id it started on.

## 5. Browser-only limitations

Every browser check here was headless Chromium on a desktop, with software rendering, a device pixel ratio of
1 and no touch screen. Specifically not exercised: touch and multi-touch, pointer capture on a real finger,
haptics, a notch or home-indicator inset (`env(safe-area-inset-*)` reads zero), the on-screen keyboard,
browser chrome that resizes during play, orientation change on a device, throttling when a phone backgrounds
a tab, Safari, Firefox, and real GPU frame times. A headless run cannot say whether 60 steps a second holds on
a mid-range phone with the full scene.

The sailing runs used real `KeyboardEvent`s dispatched in the page by a pilot that reads the voyage snapshot,
so they exercise the keyboard path and not the on-screen helm buttons by finger. Cargo was loaded through the
`?debug=1` hooks (the drop and aim are real; the cargo choice and placement are scripted).

## 6. Still to verify on hardware, and inside Reddit

1. A real phone, portrait and landscape, with the on-screen helm: is a button reachable with one thumb, do the
   36 px cargo tags and the 32 to 36 px Personal-best toggle feel too small, does a notch cover the header.
2. A real `/api/init` on Devvit: the stand-in returns the ids this build generates, so the official path ran,
   but the real server, its Redis and the real daily rollover were not available.
3. The share sheet inside a Reddit post (`navigator.share`, the clipboard fallback) and `navigateTo`.
4. Reddit's webview: audio only after a gesture, `visibilitychange` when the app is backgrounded, and whether
   `localStorage` is available or partitioned there. The game tolerates it missing, but the ghost would not
   persist.
5. Frame time and the fixed 60 Hz step on a low-end device.
6. Human playtests of the contract limits. They rest on four sample days per weekday theme and a weak pilot
   bot. The Sunday 12-degree Steady Hands limit on a storm day was missed by two of three bot variants, and
   Precision Pilot at 85 percent was the hardest (two days delivered but never met). Whether that matches
   people is unknown.
7. The buoy in the 3D view at the distances a player sails. The chip and ring state were seen in an earlier
   pass; `RiverScene.setContractReached` has no unit test.

## 7. Screenshots

In the session scratchpad (not committed): `ui/fin/` for the ten requested views at 390x844 and 800x450
(prefix `fin390-` and `fin800-`), and `ui/sweep/` for the per-size sweep.

| # | View | File suffix |
|---|---|---|
| 1 | Classic loading | `01-classic-loading` |
| 2 | Daily Voyage briefing | `02-voyage-briefing` |
| 3 | Cargo loading | `03-cargo-loading` |
| 4 | Sailing with the Personal Best ghost (and the contract chip) | `05-sailing-ghost-contract` |
| 5 | Captain's Contract active | the same shot (the gold chip) |
| 6 | Captain's Contract completed | the delivered result's "Captain's contract - Met" card (`07-delivered-result`); the other three contracts have no earlier mid-run state, only Explorer does |
| 7 | Delivered result (a genuine run) | `07-delivered-result` |
| 8 | Failed result | `08-failed-result` |
| 9 | Paused | `09-paused-sailing`, `09a-paused-loading` |
| 10 | Landscape gameplay | the 800x450 set (`fin800-*`) |
