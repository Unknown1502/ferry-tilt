# Premium UI pass: final completion (2026-12-07)

A rebuild of the in-game controls, pause, result sheets and landscape layout on the existing vanilla-DOM UI.
No physics, scoring, cargo, daily-generator, Ghost, Contract or storage rule changed, classic mechanics are
untouched, and no dependency was added. Nothing is committed.

## What the player gets

| Area | What changed |
|---|---|
| Bottom action bar, per state | `document.body.dataset.ui` (`idle`, `loading`, `ready`, `sailing`, `paused`, `result`) is set by `Hud.setUiState`, and the bar shows only what that state can use. **Loading:** cargo tray, Rotate, Drop (and Anchor in classic only). **Sailing:** Left, Brake, Right (the loading dock is hidden). **Docking:** the same steering and brake plus the docking panel. **Paused:** the pause sheet, the bar is dimmed and inert. **Result:** Try again / Sail again, Share, Journal, Home. |
| Pause | A pause button in the header, beside mute. `Esc` or `P` also toggles it. The pause sheet says "Holding still", with Resume, Restart run and Leave to home. Restart and Leave ask for a second tap within 2.5 s (the existing restart pattern) so a thumb slip cannot throw away a run. Focus goes to Resume and returns to the pause button. |
| Result sheet | A delivered run is gold-haloed with the stars, an optional "New personal best" badge, and the score repeated above the fold. A failed run is muted with a red title. The objective and the Captain's Contract are two separate cards, each with a mark (a tick or cross, a filled or open diamond) and the state **in words** (Met / Missed), never colour alone. Buttons are pinned to the bottom of the sheet. |
| Briefing | The "Play today's voyage" button is pinned to the bottom of the sheet, so a short screen never puts it a scroll away. |
| Landscape | Intentional, not a scaled portrait. At 640 px and wider (landscape) the briefing and result use two columns: the river and outcome on the left, the numbers and actions on the right. At 520 px high and under the voyage HUD sits between the header cluster and the dial, the chips are compact, the helm hugs the lower corners, and safe-area insets apply on every side. |
| Tray | The cargo tags are 47-48 px wide where there is room (they had collapsed to 36 px at every width), shrinking to 37 px at 320 px so seven always fit. In the compact landscape layouts the tray sits between the header and the dial and stays 36 px wide. |

Earlier in this brief (kept): the tilt gauge state word, the explicit mode label, accessible cargo labels, the
placement preview, the "Personal best" ghost wording, and the 320 px helm and 768 px HUD offset fixes.

## Pause and resume: how it is built, and what was checked

It reuses `PauseGate` (`hidden | contextLost | user`) and the existing visibility handling; nothing new listens
on `window` or `document`.

- On pause: the helm is released, the animation frame is cancelled, the placement controller is disabled and
  sound is suspended. On resume: sound resumes, the fixed-step accumulator is reset, the frame clock restarts
  and the frame loop restarts, so there is no catch-up step and no physics jump.
- While paused every game action is refused in `app.ts` (rotate, drop, anchor, select, cast off, helm
  buttons, keys), and the HUD behind the sheet is `inert`.
- A tab that is hidden while the user has paused does not resume the game on return; a tab hidden without a
  user pause resumes by itself. Both are unit-tested in `pauseGate.test.ts`.

Browser checks (headless Chromium, built game, a stand-in for `/api/init`) at 390x844 and 800x450, both from
the final build:

| Check | Result |
|---|---|
| Paused while loading cargo, then `Space`, `Enter`, `r`, `a`, `ArrowLeft` pressed for 1.5 s | the simulation step and time are frozen; cargo, rotation and anchor are unchanged |
| Hidden then visible again while user-paused | still paused, sheet still shown, step frozen |
| Resume | `paused` false, the sheet closes, focus returns to the pause button, 60 to 61 steps in the next second (the normal rate) |
| Hidden tab with no user pause | paused while hidden, frozen, resumed on return, no sheet |
| Paused mid-sail | sim step, route position and speed all frozen for 1.5 s; the keys do not steer |
| Resume mid-sail | 5 to 6 steps in the first 100 ms, 60 to 61 in the next second; the ferry moved 0.22 to 0.27 m (about 0.1 s of sailing at 2.65 m/s) and the speed changed by under 0.01 m/s, so no jump |

## Result checks

- **A genuine delivered run** was sailed with real `KeyboardEvent`s from a pilot reading the voyage snapshot,
  at both viewports, on 2026-12-09 (a Precision Pilot day). It delivered 7 of 7 with hull 100%, no
  collisions, docking 77-82%: the objective ("tilt under 7 degrees") was **missed** at 9.6-12.1 degrees
  and the contract was **met**, so the sheet showed an unlike pair, which is the case that needs words and
  not colour. Scores seen: 752 (a new personal best, so the "★ New personal best" badge and "higher score,
  new ghost" showed), then 736, 739 and 714 (not better, so no badge; "Vs personal best: the same time").
- **A failed run** was captured (Capsized, 2 of 7 cargo, score 0). A tipped, overboard run is a loss in the
  rules; it was reached by dropping cargo off the deck.
- Seen in a browser this pass: a met contract beside a missed objective, a lost run, a new best, and a
  delivered run that was not a new best. A lost run shows the objective card only; the contract card is
  offered for a delivered run (`voyageView.ts`: `won && contract`), so a lost run never reports a contract met.
  A **missed contract on a delivered run** was seen in the earlier browser pass (12-04, 12-08, 12-14) and
  in unit tests, but not re-shot with the new card design.

## Viewport sweep

A script measured, in each state, whether the page scrolls, whether any visible element is outside the
viewport, whether any two visible controls, chips, the dial or the progress bar overlap by more than 2 px, and
how small each button is. **Zero page scroll, zero outside, zero overlap** at every size and state below.

| Viewport | States checked |
|---|---|
| 320x568, 360x800, 390x844, 430x932, 768x1024 | briefing, loading, paused, failed result, ready, sailing, paused while sailing |
| 568x320, 667x375, 800x450, 1024x768, 1280x800 | the same seven states |

The full ten-size sweep ran on the build before the last CSS change (the pinned-bar padding); 568x320, 320x568,
800x450, 390x844 and 1280x800 were re-run on the final build, and the ten requested screenshots at 390x844 and
800x450 were taken on the build just before it (that change moved the pinned bars by at most 18 px at the
bottom edge, with nothing else). The test suite does not load CSS, so the test run is unaffected by it.

One detector hit remains and is not a visual overlap: at 568x320 the briefing reports six "cargo chip x Play button" pairs
of 38x10 px, because the cargo chips sit under the pinned Play bar until the sheet is scrolled (the bar covers them
fully; checked in the screenshot). Result buttons are fully in view at all ten sizes after the last fix. The smallest touch targets are the cargo
tags (36-48 by 52 px) and the Personal-best toggle (32 px high in the compact landscape layouts, 36 px
elsewhere). Every other button is at least 40 px on its short side. These meet the 24 px WCAG 2.2 minimum; the
36 px tags and 32 px toggle are short of the 44 px that Apple and Google suggest.

## Defects found and fixed in this pass (not only polish)

- The briefing's main button and the result's actions fell below the fold on short screens. Both are pinned.
- On a 568x320 screen the pinned result buttons did not pin: their half-column began below the fold, so they
  had nothing to stick to. The wrappers now dissolve into one column and stick to the whole sheet.
- Content showed in the gap under the pinned bars (the sheet's own bottom padding). The bars now reach down
  through it (`--ticket-pad-b`).
- The cargo tags had collapsed to 36 px at every width. They now take the width they were drawn at.
- The result's score row was at the bottom of the list, behind the pinned buttons on a phone. It is repeated
  under the title.
- A long line label ("Vs personal best") clipped in the two-column result. The label no longer shrinks.
- The voyage HUD overlapped the header at 320 px and 768 px and the helm was cut off at 320 px (earlier fixes,
  re-checked).

## Not done, and why

- **"Cancel" while loading cargo.** There is no such mechanic (a dropped item stays on deck), so no control
  was added for it. Restart run, in the pause sheet, is the way to start over.
- **A Journal button on the classic result.** The classic game has no journal; it keeps Practice instead.
- **A mid-run "contract completed" state for every contract.** Only Explorer has one (the buoy turns green).
  The other three contracts are judged at the berth, so their "completed" state is the result card.
- Not tested on a real phone or in Reddit's runtime (see [REPLAYABILITY_REPORT.md](REPLAYABILITY_REPORT.md)).
  Browser tests use software rendering at a desktop's pixel ratio of 1, so haptics, notches and the
  on-screen keyboard are unverified. `env(safe-area-inset-*)` is applied everywhere it should be but reads
  as zero in headless Chromium.

## Tests and gates

17 new tests (719 before, 736 after, 42 files): 2 in `pauseGate.test.ts`, 7 in `hud.test.ts` (the pause sheet
and the bottom bar state), 8 in the new `voyageUi.test.ts` (result cards, badge, button wiring, win and loss
tone, score above the fold, Share disabled, ghost button naming).

Final gates: `npx tsc --build` 0, `npm run lint` 0, `npx vitest run` 738/738 in 42 files (736 at the end of this pass, +2 regression tests from [FINAL_RELEASE_AUDIT.md](FINAL_RELEASE_AUDIT.md)), `npm run build` 0.

## Files changed in this pass

`src/client/pauseGate.ts` (+ test), `src/client/app.ts`, `src/client/game.html`, `src/client/game.css`,
`src/client/voyage.css`, `src/client/hud/hud.ts` (+ test), `src/client/voyage/voyageUi.ts` (+ new test),
`README.md`, `docs/UI_REDESIGN.md`, `docs/REPLAYABILITY_REPORT.md` (new), `docs/REPLAYABILITY.md`.
Earlier in this brief: `voyageView.ts`, `ghostFerry.ts`, `render/preview.ts` and their tests.

Screenshots are in the session scratchpad (`ui/final/`, `ui/sweep/`), not committed. The ten requested views at
390x844 and 800x450 are listed in [REPLAYABILITY_REPORT.md](REPLAYABILITY_REPORT.md).
