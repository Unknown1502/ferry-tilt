# Ferry Tilt: Day 2 report

Goal: turn the Day 1 build into a complete, enjoyable game without
rebuilding it. Same architecture (Three.js, cannon-es, TypeScript, Hono,
Devvit Web 0.15.6). No dependency was added or upgraded, no balance value
changed, and there is no Redis or online leaderboard.

**Verdict.** The game is playable end to end in a desktop browser and in
Chromium's phone emulation: start, choose, aim, rotate, drop, win or lose,
see the result, play again. It has **not** been run on Reddit or on a real
phone. Both need the account owner (see [Still to verify](#still-to-verify)).

## What changed for the player

**A complete loop with nothing dead or missing**

- Start sheet adds one tip: heavy cargo first, near the middle.
- **Restart** during a run, with a second tap to confirm ("Tap again", red,
  also announced as "Tap again to restart"; disarms after 2.5 s). It is
  hidden when there is no run to restart.
- **Mute** button; the choice is remembered on this device.
- Result card:
  - stars on every result, empty ones on a loss;
  - the score, including "Score 0" on a loss;
  - "New best today" when earned;
  - one tip chosen from what went wrong;
  - "Attempt N today. Best so far: X (★★★)". A void run (invalid physics)
    says "Not counted." and is not counted.
- A win holds for 1.4 s on confetti and a "Delivered!" toast before the card
  appears. A loss holds for 1.6 s so the capsize can play out. The attempt is
  recorded the moment the run ends, so leaving during that pause keeps it.
- "Try again" puts keyboard focus on Drop, so keyboard players continue
  without reaching for the mouse.

**Feedback while you play**

- **Sound**, all generated with Web Audio (no audio files):
  - pick, rotate, rope release, a landing thud that is lower and louder for
    heavy items (with a wood knock for heavy ones), a splash with bubbles;
  - hull creak when cargo slides or the tilt gets dangerous, a two-tone
    alarm past 38°;
  - countdown ticks, an overboard sting, a win fanfare with one ping per
    star, and a loss sound.
  - Audio starts only from a tap, click or key. Returning to the tab resumes
    it but never starts it, and nothing is queued while it is suspended.
- **Danger warning**:
  - a red edge around the screen grows from 10° of tilt; the gauge turns
    amber at 4° and red at 10° (the star limits), and the hull creaks on
    reaching 15°;
  - "Cargo sliding!" appears while settled cargo moves across the deck
    (measured against the deck under it, so a rolling ferry alone does not
    trigger it);
  - "Capsizing!" appears past 38°, with a pulsing edge.
  - The thresholds come from measured play, not a formula (see
    [PHYSICS.md](PHYSICS.md#day-2-balance-review)).
- **Overboard is named the moment it happens**: "Fridge overboard!" in red.
  Cargo falling off a ferry that is capsizing is not announced as overboard.
- **Heavy landings push a wake** out from the hull. Splashes, dust, wake rings
  and confetti all use fixed pools: no allocation after start-up.
- Reduced-motion users get no confetti or camera shake, and a softer
  vignette.

**Mobile**

- Drag is relative to where the finger lands, so the finger never covers the
  item.
- No page scroll or bounce while dragging (`overscroll-behavior: none`,
  pointer capture).
- Cancelled touches put the aim back.
- Every button is at least 44 × 44 px.
- Portrait and landscape both lay out and resize.
- A hidden tab or a lost graphics context pauses the game; it resumes only
  when both have recovered.

**Rules fix: capsize reported as capsize**

Before Day 2, if the ferry rolled over and cargo fell off on the way, the
result said "Overboard." while the gauge read 179° (screenshot `day2-09`).
The rules checked for lost cargo before the tilt. Now cargo lost while the
ferry is going over (past 38° on this step and the one before, or at 75°+)
ends the run as **Capsized**; a one-step lurch past 38° still reads
overboard.
- Scores are unchanged, because every loss scores 0.
- Checked against what the ferry actually did in the 4 s after each of 149
  tuning losses: 8 labels disagree with that outcome (4 each way). The
  pre-Day-2 rule got 15 wrong.
- `npm run tune` shows wins, tilts, scores and stars identical before and
  after. Only the capsized/overboard split moved: random policy 1/37 → 4/34;
  centre 1/52 → 4/49; edge 0/60 → 9/51.

## Balance

**No balance value changed.** The investigation is reproducible with `npm
run tune` and the full tables are in
[PHYSICS.md](PHYSICS.md#day-2-balance-review). In short:

| Question | Finding |
|---|---|
| Does choosing matter? | Yes. Same placement, heaviest first: 52/60 wins, 52 × 3★. Lightest first: 42/60, no 3★ |
| Is the rail fair? | One item alone at a rail settles at ≤ 7°. A second item at the same rail was lost in 2 of 6 tested pairs (both the 130 kg safe) |
| Do three stars need skill? | Balancing bot 47/60 × 3★; random play 5/60; all at the centre 3/60 |
| Overboard or capsize? | Overboard stays the usual ending: after 134 of 149 losses the ferry stayed upright. Half of all losses happen under 12° of tilt, although almost every item holds past 33° on a still deck: cargo is knocked loose, not slid off. Kept on purpose, with earlier warnings instead of a value change |

An earlier Day 2 draft explained overboards with a slide angle of
`atan(friction)` (23–37°). The deep audit questioned it and a measurement
showed it was wrong: cannon-es friction does not follow that rule. The
documents, the danger thresholds' justification and one result tip were
corrected; the measured tables replace it.

## Deep audit

External deep audit `aud_r4EQsnb9KS` (3 of 4 auditor voices returned; the
fourth produced no output). 31 findings, merged to 23 distinct ones; 2 were
marked blocking. **20 accepted and fixed with tests, 3 rejected with
evidence, none left open for a decision.** The full table is in
[`.aqg/audit-adjudication-day2.md`](../.aqg/audit-adjudication-day2.md).

Fixed (each with a regression test written before or with the fix):

- audio could be created without a user gesture when the tab came back
  (blocking); suspended audio queued sounds; iOS "interrupted" audio was
  never resumed;
- stored history accepted contradictory records and unbounded counters
  (blocking); two tabs overwrote each other; a page left open past midnight
  UTC could overwrite the next day's record; a void run counted as an
  attempt; the attempt was recorded only when the card appeared;
- the graphics-context and tab-visibility pauses could release each other;
- the capsize label came from a single tilt sample;
- "Cargo sliding!" ignored the ferry's roll and counted infinite speeds;
- the capsizing pulse could miss or stick; the mute button's label and
  state both changed; the alert region was hidden from screen readers
  between alerts; restart arming was not announced;
- a toast from the last run could carry into the next; focus was lost after
  "Try again"; the result could name the wrong lost item, and an overboard
  toast could precede "Capsized.";
- the debug replay hook accepted same-step and repeated-item logs and could
  stop silently;
- the slide-angle formula (above) and the "Worst tilt while loading" label.

Rejected: the restart hint (it is the first-time aiming instruction and is
meant to stay hidden once you have dropped something), the audio noise
buffer length (the longest noise fits exactly), and mesh disposal on restart
(meshes share cached geometry and materials).

## Files

New:

| File | Purpose |
|---|---|
| `src/client/audio/sound.ts` (+ test) | Procedural Web Audio effects, mute, gesture unlock, resume without creating |
| `src/client/feedback/danger.ts` (+ test) | Danger levels from tilt; cargo-sliding detection relative to the deck |
| `src/client/progress/history.ts` (+ test) | Today's attempts and best score, on this device; tolerant of blocked, corrupt or concurrent storage |
| `src/client/pauseGate.ts` (+ test) | Pause while the tab is hidden or the graphics context is lost; resume only when both have recovered |
| `src/client/hud/resultTip.ts` (+ test) | One tip on the result card |
| `src/client/hud/hud.test.ts` | Result card, restart, mute, danger banner, toasts and focus against the real `game.html` |
| `src/client/raw.d.ts` | Type for Vite `?raw` imports (used by the HUD test) |
| `docs/DAY2_REPORT.md`, `docs/screenshots/day2-*.png` | This report and its screenshots |
| `.aqg/audit-adjudication-day2.md` | The audit findings and what was done with each |

Changed:

| File | Change |
|---|---|
| `src/client/app.ts` | Wires sound, danger, history, reveal delays, restart, overboard announcement, pause gate, focus; `?debug` `play(log)` replays a recorded run at its exact steps |
| `src/client/hud/hud.ts` | Mute, two-tap restart, danger banner and vignette, alert toasts, richer result card, focus hand-off |
| `src/client/game.html`, `src/client/game.css` | New controls, vignette, alert banner (always rendered, drawn only with text), result badge/tip/best line, win animation, reduced-motion rules |
| `src/client/render/fx.ts` | Wake rings, per-ring shapes, confetti |
| `src/shared/game/rules.ts` (+ test) | Capsize classification (above) |
| `src/shared/sim/runDriver.test.ts` | Regression: a real roll-over that sheds cargo reports `capsized`, and its replay agrees |
| `tools/tune.tune.ts` | Loading-order, same-rail, static slide/tip and loss analyses; balancer split into choice + placement (existing output unchanged). Rewrapped by the project's Prettier config |
| `README.md`, `docs/PHYSICS.md` | How to play, run locally, playtest on Reddit; rules and balance review with measured tables |

## Test results

Run on Node 22.17.1, Windows, 2026-12-04 (local time), after the audit fixes:

| Command | Result |
|---|---|
| `npm run type-check` | exit 0 |
| `npm run lint` | exit 0, no warnings |
| `npm test` | exit 0: **279 passed** in 18 files (Day 1: 226) |
| `npm run build` | exit 0. Vite warns that `game.js` is over 500 kB minified (695 kB; 180 kB gzipped), as on Day 1, because of three.js and cannon-es |
| `npm run tune` | exit 0; 7 analyses in 73 s. The sections that existed before Day 2 print the same numbers as before, except the capsized/overboard split described above; the new rule gives exactly the same counts as the first Day 2 rule |

New tests (53): HUD 13, danger 10, run history 10, sound 8, result tip 5,
rules 4, pause gate 2, plus 1 replay regression. Most audit regressions
were seen failing before the fix (for example "s.resume is not a function",
"expected 'Unmute sound' to be 'Mute sound'", a stored 2026-12-04 record
replaced by 2026-12-03); the one-step-lurch and infinite-speed tests were
written together with their fixes. The capsize replay regression was
confirmed failing with the pre-Day-2 rule.

## Browser playtest (local production build)

Served from `dist/client` with Python's static server and driven with
Playwright in Chromium. "Phone" means Chromium's mobile viewport with touch
emulation, not a real device. Rows marked † were re-run after the audit
fixes on the final build.

| Scenario | Setup | Result |
|---|---|---|
| Complete win | Phone 390×844, UI-driven | Delivered, 897, ★★★, "New best today" |
| Complete win † | Phone, replayed action log | Delivered, 894, ★★★; attempt counted on the frame the run ended, before the card; card shows "Worst tilt 5.1°"; 60 fps, 63 draw calls |
| Overboard loss † | Phone, UI-driven (all cargo at one rail) | "Fridge overboard!" at the moment of loss, then "Overboard." card with Score 0 and "Heavy cargo near a rail tips the whole ferry…" |
| Capsize, cargo lost on the way † | Phone, day 2026-12-01 served through a test `/api/init` | "Cargo sliding!", pulsing edge, "Capsizing!", then "Capsized." (worst tilt 71.7°); the chest that fell was not announced as overboard (`day2-18`) |
| Capsize, tilt only | Phone, replayed log (day 2027-01-15) | Danger edge, "Capsizing!" at 39.3°, then "Capsized." at 72.5° worst tilt |
| Restart † | Phone | First tap arms ("Tap again" plus the announcement), second restarts and clears it; hidden after the run ends (`day2-19`) |
| Mute † | Phone | Toggles with a fixed "Mute sound" name and pressed state; remembered after reload |
| Audio start † | Phone | No audio context after the tab is hidden and shown again without a tap; the first tap starts it ("running") |
| Pause † | Phone | Graphics context lost, then tab hidden and shown: stays paused; context restored: resumes |
| Keyboard † | Phone | Enter on "Try again" moves focus to Drop; Enter again drops |
| Debug replay † | Phone | Repeated item, out-of-order and same-step logs refused; a valid log accepted |
| Fast input | Phone | 5 Drop taps in one burst drop one item; 5 more while it falls add nothing; a burst of manifest taps selects the last one; 6 Rotate taps = 2 quarter turns |
| Slow input | Phone | 20 s idle while aiming: still aiming at 60 fps, then Drop works |
| Touch drag | Phone | Drag moves the aim relative to the finger; no page scroll |
| Landscape | 844×390 | Lays out, resizes, playable |
| Reduced motion | Phone, emulated | Runs without errors. The ferry never reached danger tilt in this run, so the capped vignette and the missing confetti and shake were checked in code only, not observed |
| Performance | Desktop 1280×800 | 56.6–60 fps over a full run, at most 65 draw calls, no console errors |
| Cargo types | Days played | All 10 types seen in the browser (the grand piano on 2026-12-01) |

The only console error in every session is the expected 404 for
`/api/init` off Reddit.

## Screenshots

All in [`docs/screenshots/`](screenshots/), from the production build:

| File | Shows |
|---|---|
| `day2-01-start-mobile.png` | Start sheet with the day's manifest |
| `day2-02-aiming-mobile.png` | Aiming: hanging item, landing outline |
| `day2-03-hold-countdown-mobile.png` | Final 5-second hold |
| `day2-04-win-confetti-mobile.png` | Confetti and "Delivered!" before the card |
| `day2-05-win-result-mobile.png` | Win card: 897, ★★★, new best, tip, attempts (before the "Worst tilt" rename) |
| `day2-06-danger-mobile.png` | 15.4°: red gauge, wake ring from a heavy landing |
| `day2-07-capsizing-mobile.png` | "Capsizing!" at 39.3° |
| `day2-08-capsized-result-mobile.png` | Capsized card after the first fix |
| `day2-09-before-fix-capsize-labelled-overboard.png` | The bug before the fix: "Overboard." at 74.9° |
| `day2-10-overboard-toast-mobile.png` | "Fridge overboard!" |
| `day2-11-restart-armed-mobile.png` | Restart armed: "Tap again" |
| `day2-12-touch-aim-mobile.png` | Touch aiming |
| `day2-13-landscape-phone.png` | Phone landscape |
| `day2-14-desktop-start.png` … `day2-17-desktop-result.png` | Desktop: start, play, confetti, result |
| `day2-18-capsized-with-loss.png` | Final build: capsize that shed the chest, no overboard toast |
| `day2-19-restart-armed-announced.png` | Final build: restart armed with its announcement |

## Known issues

- **Not verified on Reddit or real phones** (see below). iOS Safari audio
  rules, the iPhone silent switch, and Reddit's webview are the likeliest
  places for surprises.
- **No automated test drives the whole app.** The game loop needs WebGL,
  which the unit-test environment lacks. Its logic was moved into
  unit-tested parts and the wiring was checked in Chromium (table above),
  by hand-run Playwright scripts that are not part of `npm test`.
- **Tilt warnings cannot foresee every loss.** A quarter of losses happen
  under 7.4° of tilt, below every tilt warning; only "Cargo sliding!" can
  flag those, and how often it does has not been measured.
- **The first sound after the first tap may be skipped** on browsers that
  start audio suspended (sounds are only scheduled once it is running). In
  Chromium the context is running at once; iOS is untested.
- **History is per device and per browser.** If Reddit's frame blocks
  storage, attempts and best score last only until the page closes.
  Abandoned runs (restart mid-run) are not counted as attempts. Two tabs
  merge their counts when each finishes a run, but they do not lock storage,
  so two runs ending in the same instant could still lose one.
- **Restart arming lasts a fixed 2.5 s**, which may be short for some
  screen-reader users.
- **Step cost varies** between 0.21 and 0.34 ms per physics step across runs
  on the same desktop; never measured on a phone.
- **Open from Day 1:**
  - R-4, a decision on truncated replay logs and replay cost, is still
    needed before any server endpoint calls `replayRun`. Day 2 adds none.
  - The Devvit CLI advisories still need Devvit 1.0.0, which was not
    installed automatically.

## Still to verify

| Check | Status | Needs |
|---|---|---|
| Devvit upload and playtest | **BLOCKED** | The account owner signs in (`npm run login`) and registers the app; steps in the [README](../README.md#playtest-on-reddit) |
| Reddit desktop web | **BLOCKED** | The playtest |
| Reddit iOS and Android apps | **BLOCKED** | The playtest and real devices |
| Real phone browsers (Safari, Chrome) | **NOT TESTED** | A phone on the same network as a local build |
| Safari and Firefox on desktop | **NOT TESTED** | |
| Node 24.18.0 (`.nvmrc`) | **NOT TESTED** | |
