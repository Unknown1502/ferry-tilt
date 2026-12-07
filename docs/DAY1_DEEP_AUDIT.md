# Ferry Tilt: Day 1 deep security and engineering audit

Date: 2026-12-03. Scope: the Day 1 codebase after remediation. That covers the
client (`src/client`), the shared physics, rules and replay (`src/shared`), the
Hono server (`src/server`), the Devvit configuration (`devvit.json`), the
dependencies, and CI. Two passes:

1. **In-session audit** (Phase F): code reading with `file:line` evidence,
   `npm audit`, dependency tracing with `npm ls`, source-map inspection of the
   built bundles, and Playwright measurements of the production build.
2. **External panel**, run `aud_a9faQ4kXLE` (deep mode, three models from
   different vendors; a fourth returned no output). It reviewed the remediated
   physics, rules, replay, start-up and aim-preview code. It reported 12
   findings, 3 marked blocking, verdict "has serious issues" (2 of 3). Each
   finding was checked against the code and accepted, rejected with evidence,
   or left for a decision (section 3).

Severity reflects impact in this project as deployed, not a scanner's label.
Each finding has a status: **Fixed** (code changed and covered by a test),
**Not fixed** (with the reason), **Decision needed**, or **Not a defect**
(claim disproved, with evidence).

## 1. Summary

| ID | Severity | Area | Finding | Status |
|---|---|---|---|---|
| P-1 | High | Physics | Non-finite physics state could reach overboard checks, measurements and score | Fixed |
| C-1 | High | Client | Daily challenge could start on, or switch to, a day the server did not choose | Fixed |
| R-1 | Medium | Replay | `replayRun` accepted extra, unused or out-of-order actions and could score bad logs | Fixed |
| PF-1 | Medium | Rendering | One new GPU buffer per aiming frame (aim-preview drop line) | Fixed |
| C-2 | Medium | Client | A body download failure was treated as malformed and never retried | Fixed |
| R-2 | Medium | Replay | A log that is not a list made replay throw instead of returning `invalid` | Fixed |
| R-4 | Medium | Replay | A log has no end step: truncated logs look like real losses; idle logs cost the full budget | **Decision needed** (Day 2) |
| D-1 | Medium | Dependencies | 7 advisories (4 high) in the `devvit` CLI's dependency tree | Not fixed: needs devvit 1.0.0 |
| B-1 | Medium | CI | CI installs with `npm install`, not `npm ci` | Not fixed: recommendation |
| P-2 | Low | Physics | Contact events from a step that went invalid were still published | Fixed |
| R-3 | Low | Rules | `RunRules` accepted a challenge with a repeated item, which replay would reject | Fixed |
| T-1 | Low | Tests | No test proved a finite overboard stays `overboard` | Fixed (tests) |
| D-2 | Low | Dependencies | 8 moderate advisories in lint tooling (`minimatch` via typescript-eslint, eslint) | Not fixed: dev-only, recommendation |
| B-2 | Low | Deploy | `npm run deploy` skips unit tests | Not fixed: recommendation |
| B-3 | Low | Build | Validated on Node 22.17.1; project pins 24.18.0 | Not tested |
| S-1 | Low | Server | Install trigger creates the post before reading its input; input is type-asserted, not validated | Not fixed: recommendation |
| S-2 | Low | Server | `/api/init` depends on a username lookup the client never uses | Not fixed: recommendation |
| C-3 | Low | Client | Feed splash teaser uses the device clock | Not fixed: documented |
| PF-2 | Low | Performance | `game.js` is 172 KB gzipped (build warns above 500 KB raw) | Not fixed: acceptable for Day 1 |
| X-1 | Info | Panel | Live driver keeps a result after a post-terminal fault | Not a defect |
| X-2 | Info | Panel | Faulted run might render NaN poses | Not a defect |
| X-3 | Info | Panel | Aim input might stay disabled after the tab returns | Not a defect |
| D-3 | Info | Dependencies | Deprecated transitive packages | Not fixed: none ship |
| S-3 | Info | Devvit | Route exposure and permissions | No issue found |
| C-4 | Info | Client | `?debug` automation hook | No issue for Day 1 |
| C-5 | Info | Client | DOM injection, external URLs, storage | No issue found |
| PF-3 | Info | Performance | Frame loop, hidden tab, restarts, disposal | Verified |
| G-1 | Info | Gameplay | Losses are mostly overboard, rarely capsize | Observation only, no change |

No Critical findings. Nothing in this audit needs a credential rotation.

## 2. Findings fixed in this remediation

### P-1 (High): non-finite physics state reached gameplay decisions

- **Location:** `src/shared/sim/ferrySim.ts` (`step`, `#detectFault`, `#checkCargo`), `src/shared/game/rules.ts` (`observe`), `src/shared/sim/runDriver.ts` (`step`).
- **Explanation:** a `NaN` position failed every comparison. `Math.hypot(NaN, …) > overboardRadius` is false, so an item with `z = NaN` was neither aboard nor overboard, and tilt or score could be computed from it.
- **Evidence:** regression test "voids a run whose physics state turns non-finite" (`runDriver.test.ts`) and 79 field-level cases in `ferrySim.test.ts`. They failed before the fix and pass after.
- **Impact:** a run could be scored from a broken simulation, or never end.
- **Remediation:** every body's position, velocity, angular velocity and quaternion are checked before and after integration. The first non-finite value records `sim.fault` and the simulation becomes terminal. The rules lose with reason `invalid` before any measurement, the score is 0, and the sheet says "Run void." A finite position below y = −1.2 m is still an ordinary overboard.
- **Status:** Fixed. Tuning output is byte-identical before and after.

### C-1 (High): daily challenge start-up race

- **Location:** `src/client/game.ts`, `src/client/app.ts` (constructor), `src/client/init/dailyInit.ts`, `src/client/game.html` (`#start-btn`).
- **Explanation:** the game was built and playable before `/api/init` answered, on a placeholder day, and the challenge could then be swapped.
- **Impact:** a player could load a different day's puzzle from everyone else without being told.
- **Remediation:** the game object is built only after initialization settles; until then Start is disabled ("Loading today's cargo…"). The server's UTC date is authoritative. The response is validated: its shape, and a date key that must round-trip as a real calendar day. Network errors, timeouts and 5xx are retried once, and 4xx and malformed responses are not. The fallback is the device clock read as UTC, with a visible note. Initialization is single-flight, and the challenge is `readonly` for the page's life.
- **Evidence:** 21 tests in `dailyInit.test.ts`. Browser checks (DAY1_VALIDATION §6) covered start during init, start immediately after the response, slow, failing, malformed and silent APIs, and refresh.
- **Status:** Fixed.

### R-1 (Medium): replay accepted logs it should reject

- **Location:** `src/shared/sim/runDriver.ts` `replayRun`; `src/shared/game/rules.ts` `parseDropRecord`.
- **Impact:** latent on Day 1, because no server endpoint replays yet. It would have let a future leaderboard score malformed, extended or incomplete logs.
- **Remediation:** the whole log is parsed before simulation: known item from this challenge, used once, finite coordinates, rotation 0–3, whole non-negative step, steps strictly increasing. Each drop is applied on exactly its step and must reproduce its clamped position. Results are `won`, `lost`, `invalid`, `incomplete` or `step-budget-exhausted`, and only `won` and `lost` carry measurements, which the type system enforces.
- **Evidence:** 42 replay-validation tests in `runDriver.test.ts`.
- **Status:** Fixed.

### PF-1 (Medium): GPU buffer allocated every aiming frame

- **Location:** `src/client/render/preview.ts` `AimPreview.update`.
- **Explanation:** `Line.computeLineDistances()` in three.js 0.187 calls `geometry.setAttribute('lineDistance', new Float32BufferAttribute(…))` (`node_modules/three/src/objects/Line.js:162`). Every call therefore created a new attribute and a new WebGL buffer.
- **Evidence:** measured in the production build. Over 121 aiming frames there were 121 new buffers, and the count grew from 297 to 2336 over 20 restarts. After the fix: 0 new buffers in 121 frames, and a plateau at 94 from restart 10 to 20.
- **Impact:** steady GPU allocation and churn while aiming, freed only when the browser garbage-collects. On low-memory phones this risks stutter or a lost WebGL context.
- **Remediation:** a preallocated `lineDistance` attribute, updated in place.
- **Status:** Fixed. Test: `src/client/render/preview.test.ts`.

### C-2 (Medium): body download failure not retried (external panel, two models)

- **Location:** `src/client/init/dailyInit.ts` `attemptOnce`.
- **Explanation:** every rejection of `response.json()` was classified as non-retryable `malformed`. That includes a connection dropped after the headers arrive, which is a network failure.
- **Remediation:** only a `SyntaxError` counts as malformed; anything else goes to the retryable network/timeout path.
- **Evidence:** a new test (body `TypeError`, then success, gives the server date with 2 requests) failed before the fix. In Chromium, a non-JSON body raises `SyntaxError` (1 request, fallback), and a reset connection followed by success gives the server date.
- **Status:** Fixed.

### R-2 (Medium): non-list log threw (external panel, two models)

- **Location:** `src/shared/sim/runDriver.ts` `replayRun`.
- **Remediation:** the parameter is now `unknown`. Anything that is not an array returns `invalid` before any of its properties is read. One panel claim was disproved: "sparse arrays skip holes" is wrong, because `entries()` yields `undefined` for a hole and parsing rejects it. A test now locks that.
- **Status:** Fixed. Four new tests failed before the fix with `TypeError: actions.entries is not a function`.

### P-2 (Low): events from an invalid step were published (external panel)

- **Location:** `src/shared/sim/ferrySim.ts` `step`.
- **Explanation:** a contact found inside `world.step()` queued a `landed` event, and then the post-integration check faulted. The client would still play the impact puff and camera shake from that event.
- **Remediation:** events queued during a step that faults are discarded.
- **Status:** Fixed. Test "discards the events of a step that ends in a fault" failed before the fix.

### R-3 (Low): repeated items accepted by the rules (external panel)

- **Location:** `src/shared/game/rules.ts` constructor.
- **Explanation:** replay assumes each item appears once, but `RunRules` did not enforce it. Daily challenges are already distinct (Fisher–Yates over 10 distinct ids, `src/shared/game/daily.ts`), so this only hardens an assumption.
- **Status:** Fixed. Test "refuses a challenge that lists the same item twice". Tuning output unchanged.

### T-1 (Low): finite overboard not locked by tests (external panel)

- **Remediation:** added tests showing that an item beyond the overboard radius with finite values is `overboard` with no fault, and that the reckless loss and its replay have reason `overboard`.
- **Status:** Fixed. The new assertions pass, confirming behaviour was already correct.

## 3. Decision needed

### R-4 (Medium, Day 2): replay logs have no end step

- **Source:** external panel. One model marked it blocking; another raised the cost side.
- **Location:** `src/shared/sim/runDriver.ts` `replayRun` loop and classification.
- **Explanation:** after the last drop, replay keeps simulating until the run ends or the step budget (36 000 steps) runs out. A truncated log that later loses is indistinguishable from a real loss, and an idle log always costs the full budget.
- **Evidence:** measured 0.15 s (empty log) and 1.0 s (one item) for 36 000 steps on a desktop CPU. With seven items it is roughly 10 s, estimated from the 0.27 ms per-step cost.
- **Impact on Day 1:** none. No endpoint replays logs, and a truncated log can never score: a win needs every item dropped (`rules.ts`, `remaining.length === 0` before `holding`), and unsuccessful runs score 0 (`scoring.ts:44`).
- **Impact on Day 2:** leaderboard and statistics integrity, plus server CPU per submission.
- **Options:**
  - (a) The client submits the step its run ended on, and replay simulates only to that step plus a small margin and requires the run to end exactly there.
  - (b) A smaller budget plus a per-user rate limit.
  - (c) Both.
- **Who decides:** the project owner, when designing the Day 2 score submission.
- **Blocked:** any server endpoint that calls `replayRun`.

## 4. Findings not fixed

### D-1 (Medium): advisories in the Devvit CLI dependency tree

<a id="dependencies"></a>

- **Evidence:** `npm audit --omit=dev` reports 7 advisories: 4 high, 1 moderate and 2 low. All come through `devvit@0.15.6` → `@devvit/cli`:

  | Package | Advisory | Path |
  |---|---|---|
  | `isomorphic-git` | path traversal via `..` tree entry; circular symlink non-termination | @devvit/cli |
  | `tmp` | arbitrary file write via symlink; path traversal via prefix/postfix | @devvit/cli → inquirer → external-editor |
  | `ws` | memory exhaustion via unbounded pong responses | @devvit/cli |
  | `inquirer`, `external-editor` | via `tmp` | @devvit/cli |

- **Does it ship?** No, verified rather than assumed. The source maps of every built bundle list the packages compiled in:
  - `dist/server/index.cjs` contains only `@devvit/*` runtime packages, `hono`, `@hono/node-server`, `protobufjs`, `long` and `jwt-decode`.
  - `dist/client/game.js` contains only `three` and `cannon-es`.
  - `dist/client/default.js` contains `@devvit/client`, `@devvit/protos`, `@devvit/shared-types` and `jwt-decode`.
  - None of the advisory packages appears, and a string search of the bundles for them found nothing.
- **Real exposure:** the developer machine and CI, whenever the `devvit` CLI runs (`login`, `upload`, `playtest`). `isomorphic-git` and `tmp` matter if the CLI handles untrusted repositories or a shared temp directory.
- **Remediation:** npm's fix is `devvit@1.0.0`, a major upgrade. Per instructions it was **not** applied automatically. `tmp`, `inquirer` and `external-editor` report non-major fixes via `npm audit fix`, but that would change the lockfile, so it was left for a separate, reviewed change. Recommendation: evaluate devvit 1.0.0 as its own task, with the playtest, before Day 2.
- **Status:** Not fixed.

### B-1 (Medium): CI uses `npm install`

- **Location:** `.github/workflows/ci.yaml`, step "Install Dependencies" (`npm install --no-fund`).
- **Impact:** CI may resolve different versions than the lockfile and the validated install, so a green CI run does not prove the locked tree.
- **Remediation:** use `npm ci`. The lockfile already carries the Linux x64 bindings for rolldown and esbuild.
- **Status:** Not fixed. CI is a deploy-integrity surface and cannot be run from here (no remote), so the change is left to the owner. The rest of the workflow is sound:
  - Actions are pinned by SHA.
  - `permissions: contents: read`.
  - `persist-credentials: false`.
  - `parallel:` steps are valid syntax (GitHub changelog, 2026-06-25).

### D-2 (Low): moderate advisories in lint tooling

- **Evidence:** 8 moderate advisories via `minimatch` in `typescript-eslint` and `eslint`. These are dev-only: they run on developer machines and CI against this repository's own files, and they are absent from every bundle. Fix available: `typescript-eslint@8.74.0` and `eslint@10.16.0`.
- **Status:** Not fixed (no dependency changes in this remediation). Recommend the next Dependabot `eslint` group update.

### B-2 (Low): deploy skips unit tests

- **Location:** `package.json` `"deploy": "npm run test:types && npm run lint && devvit upload"`.
- **Remediation:** add `npm run test:unit` before `devvit upload`.
- **Status:** Not fixed. It changes the release procedure, so it is left to the owner.

### B-3 (Low): Node 24.18.0 not validated

All local results are from Node 22.17.1, which satisfies `engines` (`>=22.12.0`). The pinned 24.18.0 could not be fetched in this session (permission policy). See DAY1_VALIDATION §1.

### S-1 (Low): install trigger order and unchecked input

- **Location:** `src/server/routes/triggers.ts:10-11`.
- **Explanation:** `createPost()` runs before `c.req.json<OnAppInstallRequest>()`. The generic argument is a compile-time assertion, not validation. A malformed body therefore yields "Failed to create post" (400) even though the post was created.
- **Exposure:** the route is called by the Devvit platform, not by players. Per Devvit's docs, client fetches must target `/api/` paths. This was not verified on Reddit.
- **Remediation:** read and validate the input first, or drop the unused `input.type` from the message.
- **Status:** Not fixed. This is template code with minimal impact.

### S-2 (Low): unneeded username lookup in `/api/init`

- **Location:** `src/server/routes/api.ts:15`.
- **Explanation:** a failure of `reddit.getCurrentUsername()` turns the whole response into a 500, so the client falls back to the device clock even though the server knew the date. The client never reads `username`.
- **Remediation:** make the lookup best-effort, or remove it until Day 2 needs it.
- **Status:** Not fixed. It changes the `InitResponse` contract, and Day 2 may use the username. The fallback path handles the failure visibly.

### C-3 (Low): splash teaser uses the device clock

- **Location:** `src/client/splash.ts:9`.
- **Explanation:** the feed card's "Day N" teaser does not ask the server, to stay light (about 7 KB gzipped).
- **Status:** Not fixed. Documented in the README.

### PF-2 (Low): game bundle size

`game.js` is 663.7 KB raw and 171.8 KB gzipped (three.js and cannon-es), which triggers Vite's 500 KB warning. It loads only in the expanded view. Code-splitting is not needed for Day 1.

### D-3 (Info): deprecated transitive packages

- `inflight@1.0.6` and `glob@7.2.3` come via `@devvit/cli` → `twirp-ts` → `dot-object`.
- `http-call@5.3.0` comes via `@devvit/cli` → `@oclif/plugin-warn-if-update-available`.
- `whatwg-encoding@3.1.1` comes via `vitest` → `jsdom`.

None ships.

## 5. Panel claims checked and found not to be defects

| ID | Claim | Evidence it is not a defect |
|---|---|---|
| X-1 | `RunDriver.step()` keeps stepping after the run ends, so a later fault leaves an earlier result standing (marked blocking) | The result and every measurement freeze at the terminal step. `observe()` returns at once when `isOver` (`rules.ts:180`), `RunDriver.step()` skips it once over (`runDriver.ts:36`), and drops are refused. Later steps only animate the capsize or the bobbing behind the result sheet. Replay stops at `isOver`. |
| X-2 | After a fault, `#snapshotPrev` may copy NaN into the render interpolation | `#snapshotPrev` copies the stored pose (`s.prevP.copy(s.currP)`, `app.ts:196-201`), never body state. `#snapshotCurr` is skipped once faulted (`app.ts:185`), so both hold the last valid pose. P-2 removed the only other non-finite input (events). |
| X-3 | `#resume` never re-enables the aim controller | `#updateAim` calls `controller.setEnabled(aiming)` every frame (`app.ts:259-260`). |

## 6. Checks with no issue found

- **S-3 Devvit routes and permissions.**
  - The menu item is moderator-only (`devvit.json:26`).
  - `/internal/*` routes are for platform callbacks, and players use only `GET /api/init`.
  - No route takes a request body from players, there is no Redis yet, and nothing is persisted.
  - No secrets or tokens in the repository (pattern scan of `src`, `devvit.json`, `package.json`, `.github`); no `.env` or `.npmrc` files.
- **C-4 Debug hook.** `window.__ferryTilt` exists only with `?debug` (`game.ts:36`). It lets a player script their own drops. Day 1 scores are client-side and unranked, so there is no integrity impact. Day 2 must score only from a server-side replay, which is already the plan.
- **C-5 Client surface.**
  - No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function`.
  - No storage APIs and no `postMessage` of our own.
  - The only URL in client code is the SVG namespace.
  - `isCargoId` compares by strict equality against a fixed list (`cargo.ts:219-220`), so names like `toString` or `__proto__` cannot pass.
  - Server date keys must match `YYYY-MM-DD` and round-trip through `Date.UTC`.
- **PF-3 Runtime behaviour**, measured in the production build:
  - one `requestAnimationFrame` per frame (60.2/s) and 60.2 physics steps/s;
  - fixed 1/60 s steps with a capped catch-up (`fixedStep.test.ts`);
  - zero steps and zero frames while the tab is hidden, and no burst on return;
  - cargo meshes removed from the scene on restart, with geometry and materials cached per item type, so GPU resources are bounded;
  - FX pooled; input listeners bound once in the constructor;
  - 60 fps; touch targets of 44 px or more at 390×844;
  - aiming feedback proportional to drag (pointer projected onto the deck plane).
- **Dates before the epoch.** `dayNumber` can be 0 or negative for dates before 2026-12-01. The server always sends today, so this only matters for hand-made requests.

## 7. Gameplay balance observation (no change made)

G-1: losses are overwhelmingly **overboard**, not capsize:

- Tuning, 60 days each: the one-edge (reckless) policy lost 60/60 by overboard and 0 by capsize; random 37 vs 1; centre 52 vs 1.
- Browser: 20 of 20 reckless losses were overboard.

Cargo slides off a heeled deck before the ferry stays past 38° for 0.8 s, so capsize is a real but rare ending. Changing this would mean touching rim height, deck friction or the capsize thresholds. Those balance values are frozen for this remediation, so this is recorded for the Day 2 design discussion only.

## 8. What this audit did not cover

- Behaviour on Reddit itself (upload blocked by authentication), the iOS and Android Reddit apps, and real phones.
- Safari/WebKit and Firefox.
- Node 24.18.0.
- Cross-engine determinism, a known, documented limitation (`docs/PHYSICS.md#determinism`).
- Any Day 2 server code (none exists).
