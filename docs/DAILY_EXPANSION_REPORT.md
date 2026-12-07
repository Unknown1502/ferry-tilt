# Ferry Tilt: daily game experience and gameplay expansion

Written for the project owner. Status as of 2026-12-04. Nothing is committed
(there is no git history in this folder), nothing was deployed, and nothing
was run on Reddit. Everything below marked "tested" was tested locally in
Chromium against the production build, or by unit tests.

## 1. What was built

| Area | What the player gets |
|---|---|
| Daily Challenge | The first screen. Name, date and day number, the sea condition, the seven cargo items (special ones flagged), the mission, a "Play today's challenge" button, today's best, a status line (not played / in progress / completed), and yesterday's result when this device has it |
| Practice | Four fixed drills (calm, current, waves, wet deck) with their own best scores. Never mixed with a daily record |
| Daily generation | One challenge per UTC day from a versioned seed: id, date, seed, cargo order, sea modifier, difficulty, version |
| Cargo personalities | Oil Keg (rolls), Fragile Vase (breaks), Heavy Ballast, Tall Container |
| One sea modifier a day | Cross-current, waves, or wet deck |
| Drop Anchor | Once per run: steadies rocking for 6 s; never fixes a bad load |
| Flow | Home → briefing → run → result → Try again / Practice / Home / Share |
| HUD | Cargo aboard and to go, tilt with the run's peak on the dial, sea chip (with a current arrow), wave warning with a countdown, anchor button, warnings |
| Results | Date and name, delivered, worst tilt, near misses, stars, best, Try again, Practice, Home, Share. Scoring is unchanged |
| Saved bests | Per challenge id, on this device only; today, yesterday and practice kept apart |
| Share | Reddit's share sheet, then the clipboard, then text to copy by hand |
| Presentation | Waves and current streaks drawn by the same formulas the physics uses, splash, rain and a glossy wet deck, shattering vase, new procedural sounds, all procedural (no asset files) |
| Accessibility and mobile | Touch drag and cancel, no page scroll, portrait and landscape, live regions for warnings, reduced-motion respected |

Not touched: the physics balance values, the fixed-timestep simulation, drag
and drop, win and loss rules, scoring, `devvit.json`, `splash.html`.

## 2. Files

New: `src/shared/game/practice.ts`, `src/server/core/init.ts`,
`src/client/hud/briefing.ts`, `src/client/hud/menus.ts`,
`src/client/share/share.ts`, and tests `practice.test.ts`,
`personalities.test.ts`, `environment.test.ts`, `init.test.ts`,
`briefing.test.ts`, `menus.test.ts`, `share.test.ts`.

Changed (shared): `daily.ts` (generator), `cargo.ts` (four items, traits),
`environment.ts`, `ferrySim.ts` (current, waves, slippery, anchor, breakage),
`rules.ts` (near misses, broken, anchor record), `runDriver.ts` (sim options,
anchor, replay), `config.ts` (`ft-physics-2`), `api.ts` (adds `challengeId`),
`careful.testkit.ts` (test bot).

Changed (server): `routes/api.ts` (`/api/init` now through `core/init.ts`).

Changed (client): `app.ts`, `game.ts`, `game.html`, `game.css`, `hud.ts`,
`history.ts`, `dailyInit.ts`, `sound.ts`, `resultTip.ts`, `water.ts`, `fx.ts`,
`stage.ts`, `ferryMesh.ts`, `cargoMesh.ts`.

Docs and tools: `README.md`, `docs/PHYSICS.md`, this file,
`tools/tune.tune.ts` (new 120-day solvability section).

## 3. How the daily challenge is generated

`getDailyChallenge(dateKey)` in `src/shared/game/daily.ts` is a pure function
of the UTC date and two version constants.

1. Seed = FNV-1a hash of `ferry-tilt:<generator version>:<physics version>:<YYYY-MM-DD>`.
2. A seeded PRNG (mulberry32) picks one of nine curated templates (three per
   sea condition; each has a name, a mission, a difficulty level and the
   personality items it is built around).
3. It sets the sea strength from the template's level, with a seeded heading
   for current and waves.
4. It fills the manifest from the ten classic items under limits (at most two
   "massive" items, 600 kg in total), then shuffles the order.
5. The challenge carries `id` (`ft2-2026-12-04`), `dateKey`, `seed`,
   `cargoIds` (in order), `sea`, `difficulty`, `version`, plus the physics and
   scoring versions.

Who decides the date: the **server's UTC clock**. `/api/init` returns the
date and the challenge id. The client generates the day locally from that date
(the generator is shared code), then checks that its id equals the server's.
If it does not (a different build), the client does not play it as the daily
challenge. A client therefore can never invent an official challenge: it
either reproduces the server's id or labels itself "Offline practice".

Tests: same date → same challenge, different date → different, a golden test
pinning the exact 2026-12-03 challenge, a version bump changes every day,
UTC rollover at 00:00:00Z exactly, the same instant in many time zones gives
one challenge, a year of days within the limits, and the server body
round-trips through the client parser.

## 4. How to play

1. Open the post; the home screen shows today's challenge. Press **Play
   today's challenge**, read the briefing, press **Start loading**.
2. Tap a cargo tag to choose the next item. Drag anywhere to aim, **Rotate**
   turns it a quarter, **Drop** lets go. Keyboard: arrows, R, Space/Enter.
3. Load all seven, then keep her level for five seconds.
4. **Anchor** (or A) once per run steadies the rocking for 6 s.
5. Watch for the wave banner (waves day), lean cargo against the arrow
   (current day), and keep clear of the vase (any later drop that hits it
   breaks it).
6. The result card offers Try again, Practice, Home and Share.

## 5. Next day's generation

Nothing is stored for a future day. At the first `/api/init` after 00:00:00
UTC the server returns the new date and id, and the client generates that
day from the same function. Tested with a mocked next-day response in the
browser: "Day 5 · 5 Dec 2026, Long Swell, Waves · Gentle". A page left open
across midnight keeps playing its own day; its results do not overwrite the
newer day's record.

## 6. What is saved, and where

Browser `localStorage` only, on the device. No Redis, no server-side scores,
no leaderboard, no login. Nothing syncs between devices.

| Key | Contents |
|---|---|
| `ferry-tilt:today` | The daily record: challenge id, date, attempts, wins, best score, best stars |
| `ferry-tilt:previous` | The previous day's record, kept when a new day's first run replaces it |
| `ferry-tilt:practice:<set id>` | One record per practice drill |
| `ferry-tilt:offline` | One record for an offline (unofficial) day |
| `ferry-tilt:muted` | The sound choice |

All stored text is treated as untrusted: wrong shapes, other days, other
generator versions and out-of-range numbers are ignored, never crash the game.
If storage is blocked or full, the game keeps the record in memory for the
session and carries on. Whether Reddit's iframe allows `localStorage` is not
verified (not run on Reddit).

## 7. Cargo and environment behaviour

Details and measurements are in [PHYSICS.md](PHYSICS.md). In short:

- **Oil Keg** rolls across its length on a tilt, with some rolling resistance.
- **Fragile Vase** breaks when something new hits it harder than 3.2 m/s along
  the contact. A resting vase cannot break by itself (tested: no false
  breaks). The briefing, the manifest tag and the selection panel all warn
  before it is dropped. A break loses the run (score 0, reason "broken").
- **Heavy Ballast** 120 kg, low: cancels a list from a short way off-centre.
- **Tall Container** tips early (about 21° on a still deck).
- **Cross-current** 250 / 350 / 450 N; shown with foam streaks, an arrow and
  the force; weight on the high side counters it.
- **Waves** 0.16 / 0.20 / 0.24 m crests every 13 / 12 / 11 s, a banner and a
  bell 2.5 s ahead of each.
- **Wet deck** slide starts at about 21 / 15 / 11° instead of 45°; rain and a
  glossy deck; always controllable.
- **Drop Anchor** extra roll damping for 6 s; measured peak roll falls 40–45 %
  with three items aboard and 20–25 % with one off-centre item holding a list.

Tests were checked by mutation: each feature (fragile break, anchor damping,
current force, waves, slippery friction, near-miss counting, broken-run rule,
barrel shape and rolling resistance) was switched off in turn and a test
failed each time. One mutation first survived (barrel damping), so a rolling
resistance test was added.

## 8. Test and build results

Run on 2026-12-04 in this folder (Windows, Node 22.17.1):

| Command | Result |
|---|---|
| `npm run type-check` | Passes |
| `npm run lint` | Passes |
| `npm run test` | 423 tests passed, 25 files (279 before this work) |
| `npm run build` | Passes (the existing three.js chunk-size warning remains) |
| `npm run tune`, daily templates | 120 days; see Known issues |

An external deep audit (4 reviewers, `aud_EnztT8lADU`) of the storage, init, share and replay code found one defect all four agreed on: a stored record the reader rejects could still stop a save. That, a replay step-budget cap, a share fallback that could reject, and several smaller items were fixed test-first; six findings were rejected with evidence and one needs a Reddit playtest. See [DAILY_EXPANSION_AUDIT.md](DAILY_EXPANSION_AUDIT.md).

Existing tests were not deleted or weakened. The ones whose subject changed
were extended (for example the `/api/init` parser now also requires the
challenge id, and every old rejection case is still there).

Browser checks (Chromium, production build, `/api/init` mocked, local only):
home, briefing, a full winning run by replaying a recorded action log (the
browser reproduced the headless result exactly: score 880, worst tilt
5.98°, anchor at step 651), Share (clipboard route and copy-by-hand
fallback), Practice list and a wave drill and a current drill, wave warning
with countdown, a broken vase with shards and "Broken." result, offline
label, version-mismatch label, slow server, next-day generation, landscape,
touch drag and cancel, anchor tap, no page scroll.

## 9. Known issues and limits

- **Not tested on Reddit.** The real `/api/init`, `showShareSheet` inside a
  post, and `localStorage` inside Reddit's iframe have not been run. Off
  Reddit the share sheet rejects, so the tested path was the clipboard and
  the copy-by-hand fallback. `showToast` was seen posting its message to the
  parent frame.
- **Not tested on real phones, Safari, Firefox, or Node 24.** Touch was
  emulated in Chromium.
- **Sound was not listened to.** Unit tests check it never throws or starts
  without a user gesture; whether the new sounds sound good is unjudged.
- **Riptide is hard.** It is the strongest current (450 N) with the tall
  container and the ballast. Over the first 120 days it came up 8 times; the
  careful bot won 6, averaging 1.33 stars. On the other two (2027-01-17 and
  2027-02-04) four bot variants failed, but a 200-variant search wins about
  40 % of the time (81/200, 85/200), so they can be won; no run on them
  reached three stars. Whether Rough should be this rough is a design call
  and was left alone (no balance changes were made).
- **Share sheet after a cancel is unverified.** Whether Reddit's `showShareSheet` rejects when the player cancels, and whether the clipboard fallback then works on iOS Safari, can only be seen in a Reddit playtest (audit finding, recorded as a user decision).
- **Cross-device determinism is not claimed.** Different JavaScript engines
  can differ in the last bit, so a replay on another device may differ. This
  matters only when a server re-simulates runs, which is not built.
- **Scores are local and unverified.** A player can edit their own
  `localStorage`. There is no server check and no leaderboard, as specified.
- **One unexplained event.** During automation a run started once after I
  returned to Home without my script clicking anything. I could not reproduce
  it with event logging; that run showed only a stray pointer click on a list
  item. Every code path that starts a run is a click or key handler, so I
  believe it was stray input to the shared browser window, but I did not
  prove it.
- **Process notes.** Most new tests were written test-first and seen to fail.
  `practice.test.ts`, `briefing.test.ts` and `menus.test.ts` were not run red
  before their code existed (practice and briefing were written together with
  their implementation). The golden-day and `init` server tests describe
  existing behaviour rather than drive new behaviour.

## 10. Run it locally

```
npm ci
npm run type-check
npm run lint
npm test
npm run build
python -m http.server 4178 --bind 127.0.0.1 --directory dist/client
```

Open `http://127.0.0.1:4178/game.html`. Off Reddit `/api/init` is missing, so
you get "Offline practice" (the day comes from your device's UTC clock). To
see the official daily screen, answer `/api/init` with
`{"type":"init","postId":"t3_x","username":"u","dateKey":"<today UTC>","challengeId":"ft2-<today UTC>"}`
(for example with Playwright's `page.route`). Add `?debug` to expose
`window.__ferryTilt` for scripted checks.

On Reddit (needs the account owner to sign in): `npm run login`, then
`npm run dev -- <test subreddit>`, create a Ferry Tilt post from the moderator
menu, and check the items under "Not tested" above. Devvit stays at 0.15.6.

## 11. Deferred

- Server-side replay validation and any leaderboard (the action log, with the
  anchor, is already recorded and replayable).
- Tuning Riptide, and a wider solvability sweep after any template change.
- A real-device pass (iOS and Android), screen-reader pass and listening pass.
- Cross-device sync of bests, if ever wanted.
- A new feed card (`splash.html`) describing the daily challenge.
