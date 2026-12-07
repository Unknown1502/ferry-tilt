# Ferry Tilt: Day 1 gate

Date: 2026-12-03. Each item is PASS, FAIL, BLOCKED or NOT TESTED, with the
evidence behind it. PASS means a command or measurement on this date produced
the result; nothing was inferred. Full logs and methods are in
[DAY1_VALIDATION.md](DAY1_VALIDATION.md); findings are in
[DAY1_DEEP_AUDIT.md](DAY1_DEEP_AUDIT.md).

## Verdict

- **Local engineering gate: passed.** Every check that can run on this machine
  passes.
- **Reddit gate: blocked.** The app has not been uploaded, so nothing has run
  on Reddit, on desktop or in the mobile apps.
- **Day 1 is not ready for final approval** until a Devvit playtest succeeds.
- **Day 2 should not begin** until the owner approves this audit and decides
  R-4 (section 6).

## 1. Build and tooling

| # | Item | Result | Evidence |
|---|---|---|---|
| 1.1 | Clean install from the lockfile (`npm ci`) | PASS | Exit 0; 612 added, 613 audited (VALIDATION §2) |
| 1.2 | Lockfile untouched | PASS | SHA-256 `b959cb32…f6eb710d` before and after; never deleted or regenerated |
| 1.3 | No dependency added, removed or re-versioned | PASS | `package.json` last modified 14:37Z, before the remediation baseline (15:09Z); lockfile hash unchanged |
| 1.4 | Type-check (`npm run type-check`) | PASS | Exit 0, no errors |
| 1.5 | Lint (`npm run lint`) | PASS | Exit 0, no errors or warnings |
| 1.6 | Unit tests (`npm test`) | PASS | Exit 0; 12 files, 226 passed, 0 failed, 0 skipped |
| 1.7 | Production build (`npm run build`) | PASS | Exit 0; one size warning for `game.js` (172 KB gzipped), unchanged from before |
| 1.8 | No `any`, unsafe casts or suppressed compiler errors added | PASS | A search of `src` finds no `any`, `@ts-` directive, `eslint-disable` or `as Type` assertion. The only assertions are `as const` (literal narrowing, which cannot change a value to an unrelated type), including two in remediation code (`dailyInit.ts:31`, `preview.test.ts:39`). Where a type had to be narrowed, `instanceof` was used (`preview.test.ts`) |
| 1.9 | Runs on Node 24.18.0 (pinned in `.nvmrc` and CI) | NOT TESTED | Machine has 22.17.1. Fetching 24.18.0 with `npx` was refused by this session's permission policy and was not worked around (VALIDATION §1) |

## 2. Phase B: non-finite physics state

| # | Item | Result | Evidence |
|---|---|---|---|
| 2.1 | NaN or ±Infinity in any body's position, velocity, angular velocity or quaternion ends the run as void | PASS | 79 field cases (13 fields × NaN/+∞/−∞, cargo and ferry), plus a NaN force reaching the integrator (`ferrySim.test.ts`). Failed before the fix, pass after |
| 2.2 | A void run is never scored | PASS | "voids a run whose physics state turns non-finite": reason `invalid`, score 0 (`runDriver.test.ts`) |
| 2.3 | Values from a broken step never reach peaks or counts | PASS | `rules.test.ts`: `invalid` voids without polluting peaks, including on the winning step |
| 2.4 | Contact events from a step that faulted are not published | PASS | "discards the events of a step that ends in a fault" (failed before the audit fix) |
| 2.5 | A legitimate, finite overboard is still `overboard` | PASS | Below-water and beyond-radius tests (`ferrySim.test.ts`); the reckless loss and its replay have reason `overboard`; 20/20 browser losses were "Overboard." |

## 3. Phase C: daily start-up

| # | Item | Result | Evidence |
|---|---|---|---|
| 3.1 | No run can start before the day is settled | PASS | Browser: Start disabled and "Loading today's cargo…" while the API is held open, and no game object exists. Clicking or pressing Enter does nothing |
| 3.2 | The challenge cannot change after start | PASS | The game is built only once init settles; challenge is `readonly`; single-flight init (`dailyInit.test.ts`) |
| 3.3 | Server UTC date is authoritative | PASS | Browser: server day `2026-12-10` used over the device's `2026-12-03` |
| 3.4 | Retry rules | PASS | 21 unit tests. Browser: never-answering API falls back after 6.6 s (2 × 3 s + 0.5 s); a reset connection then success gives the server's day |
| 3.5 | Fallback is explicit | PASS | Browser: 404 and malformed bodies show the device-clock note, source `device-clock` |
| 3.6 | Refresh is stable | PASS | Same day and source after reload |

## 4. Phase D: replay hardening

| # | Item | Result | Evidence |
|---|---|---|---|
| 4.1 | Malformed, illegal or out-of-order logs are `invalid` | PASS | 42 replay-validation tests, including a non-list log and a sparse log |
| 4.2 | Incomplete and over-budget logs are never scored | PASS | `incomplete` and `step-budget-exhausted` carry no measurements; the type system enforces it |
| 4.3 | Valid win and loss replay to the same result | PASS | Fixture replay tests in `runDriver.test.ts` |
| 4.4 | Truncated logs and replay cost | **Open: decision needed** | R-4. No impact on Day 1, which has no replay endpoint. Must be decided before any Day 2 endpoint calls `replayRun` |

## 5. Gameplay, performance and browser (local, Chromium only)

| # | Item | Result | Evidence |
|---|---|---|---|
| 5.1 | Balance unchanged: star thresholds, cargo masses, buoyancy, water density, deck, cargo selection, seed, capsize/overboard thresholds | PASS | `npm run tune` output byte-identical to the pre-change baseline after Phases B–D and after the audit fixes (`diff` exit 0). The files that hold these values (`config.ts`, `cargo.ts`, `scoring.ts`, `daily.ts`, `buoyancy.ts`, `placement.ts`) were last modified before the remediation baseline |
| 5.2 | Full win through the UI | PASS | 7/7 loaded, 5 s hold, "Delivered." |
| 5.3 | Loss and restart, × 20 | PASS | 20/20 "Overboard."; each restart back to 0 cargo, aiming |
| 5.4 | No GPU resource growth across restarts | PASS (after fix) | Before: buffers 297 → 2336 (one per aiming frame). After: plateau at 94; 0 new buffers in 121 aiming frames (`preview.test.ts`) |
| 5.5 | No JS heap growth across restarts | PASS | 7.33 → 7.86 MB after GC over 20 restarts, flat from restart 10 |
| 5.6 | One frame loop, 60 fps | PASS | 60.2 rAF calls/s and 60.2 steps/s |
| 5.7 | Pauses when hidden, no burst on return | PASS | 0 steps in 1.5 s hidden; 59 steps/s after |
| 5.8 | Touch input (emulated, 390×844) | PASS | Tap Start, drag aims, tap Drop drops at the aimed point; all targets ≥ 44 px |
| 5.9 | No console errors | PASS | Only the expected fallback warnings, and the connection reset the test injected |
| 5.10 | Safari/WebKit and Firefox | NOT TESTED | Only Chromium was run |
| 5.11 | Real phones | NOT TESTED | Touch was emulated in desktop Chromium, not run on a device |

## 6. Audit

| # | Item | Result | Evidence |
|---|---|---|---|
| 6.1 | Deep security and engineering audit performed | PASS | DAY1_DEEP_AUDIT.md: in-session review plus external panel `aud_a9faQ4kXLE` (3 of 4 models answered) |
| 6.2 | No Critical findings open | PASS | None found |
| 6.3 | High findings fixed | PASS | P-1 and C-1 fixed with tests |
| 6.4 | Accepted panel findings fixed | PASS | 5 fixed; 7 of the 10 new tests failed first. 3 claims disproved with `file:line` evidence |
| 6.5 | Vulnerable dependencies checked for shipping | PASS | Source maps of all bundles: none of the advisory packages is compiled in (D-1, D-2) |
| 6.6 | Medium findings open | **Open** | R-4: decision needed. D-1: devvit CLI advisories, fix needs devvit 1.0.0, not auto-upgraded. B-1: CI uses `npm install` |
| 6.7 | Gameplay observation recorded, no change | PASS | G-1: losses are mostly overboard (reckless 60/60, centre 52 vs 1 capsize) |

## 7. Reddit

| # | Item | Result | Evidence |
|---|---|---|---|
| 7.1 | Upload (`devvit upload`) | BLOCKED (authentication) | The app must first be registered by the account owner, signed in at developers.reddit.com. Not bypassed |
| 7.2 | Playtest on Reddit | BLOCKED | Needs 7.1. Deployment status: NOT ATTEMPTED |
| 7.3 | Desktop on Reddit | BLOCKED | Needs 7.2. Deployment status: NOT ATTEMPTED |
| 7.4 | Reddit iOS and Android apps | BLOCKED | Needs 7.2 and real devices. Deployment status: NOT ATTEMPTED |

Reddit compatibility is not claimed.

## 8. Change control

| # | Item | Result | Evidence |
|---|---|---|---|
| 8.1 | No commit before the audit is approved | PASS | `git log` reports no commits on `main`, and `git ls-files` lists nothing tracked or staged |
| 8.2 | No new gameplay features, Redis, leaderboard, React, Express, or engine swap | PASS | Edits are limited to the files listed in the handoff |
