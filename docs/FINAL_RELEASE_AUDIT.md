# Final consolidated release audit (2026-12-07)

One audit of the whole project, run against the files as they stand, not against earlier reports. Nothing is
committed. No gameplay, UI design, physics, scoring or balance value changed.

## How it was done

- **External deep audit** `aud_6dwnBXd2DJ` (four auditors: gpt-6.2-sol, kimi-k2.7-code, claude-opus-5-5,
  deepseek-v4.1-flash; all four completed). It reviewed trimmed excerpts of: `pauseGate.ts`, the pause sheet in
  `hud.ts`, `voyageUi.showResult`, `ghost.ts`, `contract.ts`, `ghostStore.ts`, `dailyInit.ts`, `api.ts`,
  `core/init.ts`, the pause, input, lifecycle and share parts of `app.ts`, and the fingerprint in `voyageDaily.ts`.
  It did **not** see the whole repository, so it is a second opinion on the highest-risk code, not proof of the rest.
  Earlier deep audits (`aud_8ttXey92xa` for the ghost and fingerprint, plus the Day 1 and Day 2 audits) covered
  the older code.
- **Independent checks** by reading the current source and running the gates (below).
- Every finding was checked against the current code before it was accepted or rejected.

## Findings

| # | Finding (source) | Severity | Decision | Evidence and action |
|---|---|---|---|---|
| 1 | A ghost store larger than 120,000 characters is treated as "not ours" and replaced, even when it was written by a **newer** version (all four auditors, in a wider form) | Medium | **Accepted, narrowed, fixed** | `ghostStore.ts` `parse()` checked size before version. Reproduced by a new failing test, then fixed: an oversized value that begins `{"v":N` with N above the current version is kept and the best run stays in memory. Corrupt JSON, wrong shape, an older version and an oversized value of the current version are still replaced, on purpose (see 2). Files: `src/client/progress/ghostStore.ts`, `ghostStore.test.ts`. |
| 2 | "A corrupt or unreadable store is overwritten" (all four) | Rejected (the wider claim) | **Rejected** | Self-healing is the documented, tested design (`ghostStore.test.ts` "treats %s as empty and lets the next save replace it", six cases). "Never written over" applies to a store that **cannot be read** (a failing `getItem`) and to a **newer version**, both tested. Refusing to replace corrupt data would leave a player with no saved ghost for good, over data that is only a personal best. The audit prompt's wording ("unreadable store") was looser than the code's contract. |
| 3 | Restart run and Leave to home could both be armed at once, and one's timer cleared the other's prompt (gpt f3, opus f3) | Low | **Accepted, fixed** | Reproduced by a new failing test (`hud.test.ts` "arms one confirmation at a time"). Arming one now disarms the other and its timer. Files: `src/client/hud/hud.ts`, `hud.test.ts`. |
| 4 | `/api/init` uses an unbound `context` (kimi f1, "blocking") | Rejected | **Rejected** | `src/server/routes/api.ts:2` imports `context` from `@devvit/web/server`. The audit excerpt left out the import line. `tsc` would fail on an undeclared name. |
| 5 | Resume never re-enables the aim controller (opus f2) | Rejected | **Rejected** | `#updateAim()` runs every frame (`app.ts:546`, called from `#frame`) and sets `controller.setEnabled(this.#canAim())` (`app.ts:672`). The frame loop is restarted on resume (`#setPaused`). The excerpt did not include `#frame`. Seen in a browser only as "the simulation resumes", not as a pointer drag after resume (see Known limitations). |
| 6 | A contract is shown as "Missed" on an undelivered run (opus f7) | Rejected | **Rejected** | `voyageView.ts:154` `contract: won && i.contract ? i.contract : null`. A lost run shows the objective card only. Covered by the existing view-model tests and seen in the failed-result screenshot. |
| 7 | A started classic run reports `data-ui="loading"` (opus f4) | Rejected | **Rejected** | By design and documented: "Loading: cargo tray, Rotate, Drop (and Anchor in classic only)". `#updateHud` calls `#syncUiState()` every frame (`app.ts:974`), so `#begin` leaving it at `idle` for one frame is not visible. |
| 8 | The client does not compare the server's voyage id with the voyage it plays (opus f5) | Low | **Rejected** | `today = daily.challenge` (`app.ts:248`) and for a server answer that challenge is `getDailyChallenge(ref.dateKey)` (`dailyInit.ts`), so the voyage's date is the server's date. `#voyageOfficial` also needs `source === 'server'`. A robustness note, not a path to a wrongly labelled run. |
| 9 | Resume while the tab or WebGL context still holds the gate closes the sheet and shows a running UI state (kimi f3) | Low | **Rejected (tradeoff)** | The only reachable case is a lost WebGL context, where the canvas is already dead. Input stays refused (`#pause.paused`). Keeping the sheet up would leave a Resume button that does nothing. Not adopted. |
| 10 | A stored ghost that passes `parseGhostTrack` but fails `makeGhost` (geometry) still blocks a lower-scoring replacement (gpt f2) | Low | **Accepted as a known limitation, not fixed** | A track the game saves is always checked with `makeGhost` first (`ghostFerry.ts:130`), so this needs a hand-edited store or a later change to the validation limits. The fix needs a route-aware store or a new `save` option on a trust boundary, which is more risk than the case justifies at release. Effect: that voyage has no ghost until a run scores higher than the stored number. Listed under Known limitations. |
| 11 | The 32-bit fingerprint could differ between engines (server Node, phone JavaScriptCore) if `Math.sin/cos/atan2` differ in the last digit (opus f6) | Low | **Accepted as unverified, not fixed** | `sim/voyage.ts` does use `Math.sin/cos/atan2`, and numbers are rounded to 1 mm before hashing. A mismatch fails safe: the voyage is labelled **offline**, never wrongly official. Cannot be tested here (no second engine). Listed as a Reddit and real-device check. |

Counts: 11 rows. Accepted and fixed 2 (rows 1 and 3). Accepted, unfixed, documented 2 (rows 10 and 11).
Rejected 7 (rows 2, 4 to 9). Critical 0. High 0. Medium 1 (fixed). Low 3 (1 fixed, 2 documented).
The four auditors marked four findings "blocking" (the store overwrite in three forms, and the `context` claim).
None survived verification as written; the narrowed store finding is fixed.

## Evidence by audit area

| Area | What was checked | Result |
|---|---|---|
| Classic game | Menu, daily, practice, drop, rotate, anchor, results kept by `app.ts` paths the voyage work did not touch; physics tests | 736 tests green before the fixes. No physics or scoring file changed. Seen in a browser (classic loading, briefing, loading) |
| Daily voyage and fingerprint | Fingerprint hashes rules, not wording; id format `fv1-<date>-<fingerprint>` | Tests in `voyageDaily.test.ts`; 35 fixtures reachable |
| Official vs offline | `voyageAgrees` needs the server's exact id; any other answer leaves the classic daily official and the voyage offline; separate history keys | Unit tests (`dailyInit.test.ts`, `history.test.ts`); stand-in `/api/init` only, not the real server |
| Ghost | Shape check, route check, version and size guards, memory fallback | Tests plus the fix above |
| Contracts | Judged only on a delivered run, never affects score, stars or attempts | `voyageContract.test.ts`, `voyageView.test.ts`, eight browser scenarios |
| Pause, visibility, resume | `PauseGate` reasons, frozen sim, refused input, inert HUD, no jump on resume | Unit tests and the browser checks in UI_REDESIGN.md |
| Cargo loading and navigation | Drop, rotate, helm buttons, keys, docking | Tests, a genuine delivered run in a browser |
| Results | Win and loss tone, Met or Missed in words, pinned buttons | `voyageUi.test.ts` (8), sweep at ten sizes |
| Attempts, best, journal | `RunHistory` and `VoyageJournal` read storage as untrusted | Tests; storage limits below |
| Share and Devvit | `showShareSheet`, clipboard, then text; `navigateTo` not needed (no outbound link); menu `/internal/menu/post-create` and trigger `/internal/triggers/on-app-install` both exist in `src/server/routes` and in `devvit.json` | Unit tests; **not run inside Reddit** |
| Responsive and a11y | Zero page scroll, zero outside, no overlap at ten sizes; state in words; focus moves to Resume and back; `inert` behind the sheet | Headless Chromium only. Smallest targets: cargo tags 36 to 48 px, Personal best toggle 32 to 36 px |
| Performance and resources | `dist/client/game.js` is 810 KB (three.js and cannon-es), the splash entry (`default.js`) is under 1 KB beside a small shared `daily.js`; frame loop cancelled on pause; listeners in `app.ts` are registered once at boot | Not measured on a GPU or phone. Vite warns about a chunk over 500 kB |
| Docs | Test counts, screenshot freshness, deferred items checked against the files | Corrected in this pass (see below) |

Hygiene scan of `src` (excluding tests): no `window.location` navigation (one read of `location.search` for
the `?debug` hook), no `alert`, no `any`, no `as unknown as`, no `@ts-ignore`, no `console.log`.

## Fixes

1. `src/client/progress/ghostStore.ts`: an oversized store that names a newer version is kept as it is.
2. `src/client/hud/hud.ts`: arming Restart or Leave disarms the other.
3. Tests: `ghostStore.test.ts` (+1), `hud.test.ts` (+1). Both were seen to fail before the fix.
4. Docs: test counts and this file.

## Known limitations (carried into the report)

- **Not verified on a touch device.** Desktop headless Chromium only, software rendering, pixel ratio 1.
- **Not verified inside Reddit.** The real `/api/init`, the real rollover, the share sheet, `localStorage` in
  Reddit's webview, audio, and backgrounding are untested. A stand-in server was used.
- **No GPU or phone frame-rate measurement.**
- **Pointer aiming after a resume** was not driven by a real pointer in a browser; it follows from `#updateAim()`
  running every frame (row 5).
- **Screenshots.** The ten requested views (`ui/fin`, taken 15:09 to 15:15) predate the last CSS edit
  (`game.css` 15:21:55, the pinned-bar padding, a change of at most 18 px at the bottom edge). Five sizes of the
  sweep were re-run after it (to 15:24:58). Screenshots are in the session scratchpad, not committed.
- **Storage.** The ghost, the journal, attempts and the ghost toggle live in this browser profile's
  `localStorage`: per profile, not synchronised, never sent to the server, cleared with site data, shared by two
  Reddit accounts in one profile, untrusted when read, size-capped. A hand-edited ghost score is trusted. A
  stored ghost that fails the river check blocks a lower score from replacing it (row 10). A page left open past
  UTC midnight saves under the voyage id it started on.
- **Cross-engine fingerprint** (row 11) is unverified.
- Deferred features are listed in REPLAYABILITY_REPORT.md section 3.
