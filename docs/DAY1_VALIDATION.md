# Ferry Tilt: Day 1 validation record

Date: 2026-12-03. Machine: Windows 11, local checkout. Every result below was
produced by a command that ran on that date. Nothing marked PASS was
inferred. Results that could not be produced are marked NOT TESTED or BLOCKED,
with the reason.

## 1. Environment

| Item | Version | Source |
|---|---|---|
| Node.js (used for every run below) | 22.17.1 | `node -v` |
| npm | 11.5.2 | `npm -v` |
| Node.js pinned by the project | 24.18.0 | `.nvmrc`, `.github/workflows/ci.yaml` |
| `engines.node` | `>=22.12.0` | `package.json` |
| devvit, @devvit/web, @devvit/start | 0.15.6 | `node_modules/*/package.json` |
| vite | 8.3.7 | 〃 |
| rolldown (Vite's bundler) | 1.2.19 | 〃 |
| vitest | 5.1.2 | 〃 |
| typescript | 6.0.3 | 〃 |
| eslint / typescript-eslint | 10.14.0 / 8.72.2 | 〃 |
| three | 0.187.0 | 〃 |
| cannon-es | 0.20.0 | 〃 |
| hono / @hono/node-server | 4.13.17 / 2.1.6 | 〃 |
| `package-lock.json` | lockfileVersion 3, 613 entries, SHA-256 `B959CB32…F6EB710D` | unchanged by this work |

No dependency was added, removed or re-versioned during the remediation. The
lockfile was not deleted or regenerated. It includes the Windows, macOS and
Linux (x64 glibc) native bindings for rolldown and esbuild, so `npm ci` can
work on the Ubuntu CI runner. That was not run here.

**Node 24.18.0: NOT TESTED.** The project pins 24.18.0, but this machine has
22.17.1. An attempt to fetch 24.18.0 for a one-off run (`npx -y node@24.18.0`)
was refused by this session's permission policy and was not retried another
way. Everything below therefore ran on Node 22.17.1, which satisfies
`engines` (`>=22.12.0`) but is not the pinned version. To close this, run
section 3 again under Node 24.18.0 (for example `nvm use` with the `.nvmrc`).

## 2. Clean install

```
npm ci
```

| Result | Value |
|---|---|
| Exit code | 0 |
| Packages | added 612, audited 613, about 2 minutes |
| Deprecation warnings | `inflight@1.0.6`, `whatwg-encoding@3.1.1`, `glob@7.2.3`, `http-call@5.3.0` (all transitive; see the audit, D-3) |
| npm audit summary at install | 15 vulnerabilities (2 low, 9 moderate, 4 high); analysis in [DAY1_DEEP_AUDIT.md](DAY1_DEEP_AUDIT.md#dependencies) |

## 3. Static checks, tests and build

Run from PowerShell in the project root. Each command's exit code is
recorded.

| Command | Exit code | Result |
|---|---|---|
| `npm run type-check` (`tsc --build`) | 0 | no errors |
| `npm run lint` (`eslint "src/**/*.{ts,tsx}"`) | 0 | no errors, no warnings |
| `npm test` (`vitest run`) | 0 | **12 files, 226 tests, 226 passed, 0 failed, 0 skipped** |
| `npm run build` (`vite build`) | 0 | build complete; one warning (below) |

Runs, in order:

1. **Before any remediation edit.** type-check 0, lint 0, test 0 (76/76, 10
   files), build 0.
2. **After the clean install, with Phases B–D in place.** type-check 0,
   lint 0, test 0 (214/214, 11 files), build 0.
3. **After the aim-preview GPU buffer fix.** type-check 0, lint 0, test 0
   (216/216, 12 files), build 0.
4. **After the fixes accepted from the external audit (final).** type-check 0,
   lint 0, test 0 (226/226, 12 files), build 0. This is the table above.

The only build warning, present before and after:

```
(!) Some chunks are larger than 500 kB after minification.
```

It refers to `game.js`, which holds three.js and cannon-es. It loads only in
the expanded view; the feed splash does not load it.

| Built file | Raw | Gzip |
|---|---:|---:|
| `dist/client/game.js` | 663.7 KB | 171.8 KB |
| `dist/client/default.js` (Devvit client shared chunk) | 8.6 KB | 3.1 KB |
| `dist/client/daily.js` (daily challenge, shared) | 6.8 KB | 3.0 KB |
| `dist/client/game.css` | 7.9 KB | 2.4 KB |
| `dist/client/splash.html` + `default.css` | 3.4 KB | 1.6 KB |
| `dist/server/index.cjs` | 1486.2 KB | 222.7 KB |

The splash loads `default.js`, `daily.js` and `default.css` only: about 7 KB
gzipped.

**Shell caveat (environment, not code).** Running Vitest from Git Bash, where
the working directory resolves as `C:/…`, failed every test file with
`TypeError: Cannot read properties of undefined (reading 'config')`. The same
command from PowerShell (`c:\…`) passes. It is the known Windows drive-letter
casing problem that loads Vitest twice. CI on Linux is not affected. All
results above come from PowerShell. (The tuning harness, which has its own
Vitest config, did run from Git Bash; section 5 used it there.)

## 4. Tests per file (final run)

| File | Tests | Covers |
|---|---:|---|
| `src/shared/sim/ferrySim.test.ts` | 92 | physics; **invalid state**: 13 fields × {NaN, +∞, −∞} for cargo and for the ferry, a NaN force reaching the integrator, events of a faulting step discarded; **finite overboard** below the water and beyond the radius stays `overboard` |
| `src/shared/sim/runDriver.test.ts` | 48 | run coupling, NaN run voided and scored 0, ordinary loss reason `overboard`, **replay validation** (42 cases, including a log that is not a list and a sparse log) |
| `src/client/init/dailyInit.test.ts` | 21 | **start-up**: immediate, slow, timeout, network error, body download failure, body that never finishes, 5xx retry, 4xx, malformed bodies, UTC fallback, refresh, single flight |
| `src/shared/game/rules.test.ts` | 16 | rules; `invalid` voids without polluting peaks, including on the winning step; a challenge that repeats an item is refused |
| `src/client/input/placementController.test.ts` | 13 | pointer and touch placement |
| `src/shared/game/daily.test.ts` | 8 | daily seed |
| `src/shared/sim/buoyancy.test.ts` | 8 | buoyancy |
| `src/shared/game/scoring.test.ts` | 7 | scoring |
| `src/shared/sim/fixedStep.test.ts` | 7 | fixed stepper: huge deltas clamped, at most `maxSubSteps` per frame, non-finite deltas ignored |
| `src/shared/api.test.ts` | 2 | `/api/init` body parsing |
| `src/shared/game/placement.test.ts` | 2 | deck clamp |
| `src/client/render/preview.test.ts` | 2 | **aim preview** reuses its dash attribute; matches three.js |

Bold entries are new or extended in this remediation. The invalid-state,
replay-validation and aim-preview tests were run against the unfixed code
first and failed there (84, 38 and 1 failing respectively), then passed after
the fix. The start-up tests cover a new module (`src/client/init/dailyInit.ts`),
so there was no earlier version to fail against. Of the 10 tests added for
the external audit's accepted findings, 7 failed against the code before
those fixes (non-list logs ×4, body download failure, faulting-step events,
repeated item) and 3 passed at once. Those 3 lock behaviour the audit
questioned: a sparse log, a finite overboard beyond the radius, and a body
that never finishes.

## 5. Physics unchanged

The tuning harness (`npm run tune`: 8 single-item rows and 4 bot policies × 60
days) was captured before any edit. It was run again after Phases B–D and after
the audit fixes, with the same command
(`npx vitest run --config tools/vitest.tune.config.ts --silent=false`). Each
time the output was **byte-identical** to the baseline (`diff` exit 0), so the
fault checks do not change any normal run.

The same harness timed physics at 0.271 ms per step with seven items, against
0.21 ms in the Day 1 notes. That is a single wall-clock sample on a shared
desktop, not a controlled benchmark. The added work per step is two finiteness
passes over 8 bodies × 13 numbers.

## 6. Browser verification (production build)

Method: `dist/client` served by a local static server on 127.0.0.1,
Chromium through Playwright, `game.html?debug=1`. `/api/init` was intercepted
to simulate each server behaviour. Two probes were injected before page load:
a counter around `requestAnimationFrame`, and create/delete counters around
WebGL buffers, textures and programs. JS heap was read after forced garbage
collection (Chrome DevTools Protocol). The game code was not modified to
measure any of this.

| Scenario | Observed | Result |
|---|---|---|
| Slow API (held open) | Start disabled, "Loading today's cargo…", no game object exists | PASS |
| Click and Enter on Start during init | No effect; still disabled | PASS |
| Start immediately after the response | Run starts on the server's day (`2026-12-10`, source `server`) | PASS |
| Refresh with the same server answer | Same day, source `server` | PASS |
| API missing (404) | Fallback note shown; device UTC date `2026-12-03`; source `device-clock` | PASS |
| Malformed body (`2026-13-45`) | Source `device-clock` | PASS |
| API never answers | Start still disabled after 1 s; fallback after 6.6 s (2 × 3 s timeout + 0.5 s retry) | PASS |
| Full win through the UI (balancer bot's plan) | 7/7 loaded, 5 s hold, "Delivered.", no fault | PASS |
| Overboard loss through the UI, × 20 | 20/20 "Overboard."; every restart resets to 0 cargo, aiming | PASS |
| Frame loop | 60.2 rAF calls/s and 60.2 sim steps/s idle; 60 fps during play: one loop, no duplicates | PASS |
| GPU resources across 20 restarts (before fix) | WebGL buffers 297 → 2336: **leak**, one buffer per aiming frame | FAIL, fixed |
| GPU resources across 20 restarts (after fix) | Buffers plateau at 94 from restart 10 to 20; textures 8; programs 12; 0 new buffers over 121 aiming frames | PASS |
| JS heap after GC across restarts | 7.33 → 7.86 MB over 20 restarts, flat from restart 10 | PASS |
| Draw calls on a fresh run after restarts | 31 (empty deck) | PASS |
| Hidden tab | Paused; 0 steps and 0 frames in 1.5 s hidden | PASS |
| Visible again | Resumes at 59 steps/s, no catch-up burst | PASS |
| Touch (390×844, touch emulation) | Tap Start, drag moves the aim, tap Drop drops at the aimed point | PASS |
| Touch target sizes (390×844) | Start 314×56, Drop 300×64, Rotate 60×60, manifest tags 48×52 (all ≥ 44 px) | PASS |
| Console | No errors; three expected warnings, one per fallback scenario | PASS |

The table above ran on the build before the external-audit fixes. Those fixes
changed start-up error handling, so the rebuilt bundle got a second, shorter
check:

| Scenario (final build) | Observed | Result |
|---|---|---|
| `/api/init` returns 200 with a non-JSON body | Chromium's `Response.json()` raises `SyntaxError`; 1 request, no retry; source `device-clock` | PASS |
| First request reset mid-transfer, second succeeds | 2 requests; source `server`, day `2026-12-10` | PASS |
| Drop, overboard loss, restart | "Overboard.", reason `overboard`, no fault; restart to 0 cargo, aiming; 60 fps; no game errors | PASS |

The only console error in that run was the connection reset the test injected
on purpose.

Browsers other than Chromium (Safari/WebKit, Firefox) were **not tested**.

## 7. Deployment status

| Stage | Status | Evidence |
|---|---|---|
| Upload (`devvit upload`) | **BLOCKED BY AUTHENTICATION** | Earlier attempt: the app must first be registered by the account owner in a signed-in browser at developers.reddit.com. Not bypassed. |
| Playtest on Reddit | NOT ATTEMPTED | Needs the upload |
| Desktop on Reddit | NOT ATTEMPTED | Needs the playtest |
| Mobile on Reddit (iOS, Android apps) | NOT ATTEMPTED | Needs the playtest and real devices |

Reddit compatibility is **not claimed**. Everything in section 6 ran off-Reddit.

## 8. How to reproduce

```powershell
npm ci
npm run type-check
npm run lint
npm test
npm run build
npm run tune        # compare with docs/PHYSICS.md "Tuning data"
```
