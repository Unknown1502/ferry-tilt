# Ferry Tilt

A daily physics puzzle for Reddit, built on Devvit Web. Every day everyone
gets the same seven pieces of cargo, from a rubber duck to a grand piano.
Lower them one at a time onto a small ferry bobbing on the swell. Keep it
level. If anything goes overboard or the ferry heels past 38° for 0.8 s, the
run is over. Once the last item lands, the ferry has to stay afloat for 5
seconds. The flatter it stays, the higher the score.

## The Daily Voyage (the first screen)

A second game on the same ferry. Load her at Port A, cast off, steer her down
a river (A / D or the arrows, Space to brake; large buttons on a phone) past
rocks, a narrow bridge, a crosscurrent or a storm, and berth her at Port B
without losing the load. Forward motion is automatic; cargo is still physical,
so a hard turn with a heavy load can send it over the side. Docking needs
speed, heading and position to hold together for 1.5 s. Everyone gets the
same river each UTC day, validated so it can be sailed. Score (0 to 1000)
rewards cargo, hull, stability, docking and the day's objective, never speed.
Practice voyages, a personal voyage journal (no streaks to lose) and sharing
(no rank) are included. Design, scoring, tuning numbers, the bot sweep and the
local debug hooks are in [docs/VOYAGE.md](docs/VOYAGE.md). Not built:
Rescue, multi-stage and branching-fork voyages.

The classic challenge below is unchanged; it is the "Classic challenge" button
on the voyage home, and the classic home has a "Daily voyage" button back.

## Two ways to play

- **Daily challenge** (the first screen). Everyone gets the same day: a
  name, a mission, seven cargo items, and one sea condition (a cross-current,
  waves, or a wet deck). The home screen shows the date, the condition, the
  cargo, your best today and whether you have not played, are still trying or
  have delivered. Play as many times as you like; the best result is kept.
  The date comes from the server's UTC clock.
- **Practice** (second button). Four fixed drills (calm, current, waves,
  wet deck) with their own best scores, kept apart from the daily one.
- **Drop Anchor** (the anchor button, or the A key): once per run, it steadies
  her rocking for 6 seconds. It does not fix a badly placed load.
- **Share** (on the result card) shares the result through Reddit's share
  sheet; if that is unavailable it copies the text, and if that fails it shows
  the text to copy by hand.

Results and best scores are saved on this device only (browser storage).
There is no leaderboard and nothing syncs between devices.

## How to play

- Tap a tag in the cargo manifest to pick the next item. The dots on each
  tag show its weight.
- Drag anywhere to move the hanging item. It moves with your finger from
  where you touched, so your finger never hides it. The outline and the dot
  on deck show where it will land.
- **Rotate** turns it 90°. **Drop** lets go.
- Wait for it to land before choosing the next one.
- Keyboard: arrow keys aim, R rotates, Space or Enter drops.
- **Restart** (top left, during a run) needs two taps, so a stray tap cannot
  wipe a run. The speaker button mutes sound; the choice is remembered.

While you load, the game warns you before things go wrong. The clinometer
(top right) turns amber, then red, and a red edge around the screen grows
from 10° of tilt. "Cargo sliding!" appears when something is moving across
the deck. "Capsizing!" appears past 38°. Every item that goes into the sea
is named ("Fridge overboard!").

Tips: load the heaviest cargo first, close to the middle. Put heavy items on
opposite sides so they cancel out. Two heavy items against the same rail
can cost you the second one.

Score (0–1000) and stars come from the tilt during the final 5-second hold
and the worst tilt over the whole run. Three stars needs the hold under 4°.
The result card shows the score, a tip for the next try, and your attempts
and best score today on this device. The formula is in
[docs/PHYSICS.md](docs/PHYSICS.md#scoring-srcsharedgamescoringts).

## Status

| Check | Result |
|---|---|
| Unit tests (classic physics, rules, scoring, replay, daily generation, `/api/init` contract, history, share, menus, HUD, input, sound; voyage physics, helm, collisions, docking, generator, validator, solver, scoring, journal, view models, share) | 738 passing, 42 files |
| Type check, lint, production build | Passing (Node 22.17.1) |
| Pilot-bot sweep, 14 daily voyages x 4 variants, real physics | 51 of 56 delivered; every day won by at least one variant ([docs/VOYAGE.md](docs/VOYAGE.md)) |
| Local browser, production build (headless Chromium 1280x760 and 390x780) | Voyage home, practice list, load, cast off, steering by keys and touch buttons (press, cancel, blur, brake), storm warning, docking panel, a win (917, 3 stars), a loss, retry, share (clipboard route), offline label, classic reachable both ways. Software rendering ran about 5 frames per second, so a whole river was sailed with the debug-only `advance()` hook, not in real time. Console: only the 404s of a static server |
| Real phones (iOS Safari, Android Chrome), Safari, Firefox | **Not tested** |
| Node 24.18.0 (the version in `.nvmrc` and CI) | **Not tested locally** |
| Devvit playtest on Reddit (the real `/api/init`, the share sheet inside a post) | **Not run.** Needs the account owner to sign in (see below) |

Full report, with what is saved where and the known issues:
[docs/DAILY_EXPANSION_REPORT.md](docs/DAILY_EXPANSION_REPORT.md). Final release audit: [docs/FINAL_RELEASE_AUDIT.md](docs/FINAL_RELEASE_AUDIT.md). Earlier
records: [docs/DAY2_REPORT.md](docs/DAY2_REPORT.md),
[docs/DAY1_VALIDATION.md](docs/DAY1_VALIDATION.md),
[docs/DAY1_DEEP_AUDIT.md](docs/DAY1_DEEP_AUDIT.md) and
[docs/DAY1_GATE.md](docs/DAY1_GATE.md).

Until the playtest runs, Devvit compatibility is expected but unproven.
cannon-es is plain JavaScript and the sound is generated with Web Audio (no
files to fetch), so CSP should not be an issue, but this has not been
observed on Reddit itself.

## Run locally

Requires Node 22.12 or newer.

```sh
npm ci
npm run build
python -m http.server 4178 --bind 127.0.0.1 --directory dist/client
```

Any static file server works. Open `http://127.0.0.1:4178/game.html`.
Without Reddit, `/api/init` is missing, so the home screen labels the run
"Offline practice" (the day comes from this device's clock); everything else
works. To see the official daily screen locally, answer `/api/init` yourself
(for example with Playwright's `page.route`) with
`{"type":"init","postId":"t3_x","username":"u","dateKey":"2026-12-04","challengeId":"ft2-2026-12-04","voyageId":"fv1-2026-12-04-cdf0776a"}`
(the voyage id is the fingerprinted id the generator makes; read it with
`getDailyVoyage('2026-12-04').id` if the generator has changed. Leave it out and
the classic challenge is official but the voyage is labelled an offline
voyage). Add `?debug` to
the URL to expose `window.__ferryTilt` for automated checks:
`snapshot()` (screen, mode, challenge id, phase, tilt, anchor, fps, draw
calls, danger, sound, history) and scripted actions (`daily()`,
`practice(id)`, `home()`, `anchor()`, and `play(log)`, which restarts the
current challenge and replays a recorded action log, including the anchor, at
its exact physics steps).

To try it on a phone on the same network (not done so far), bind to
`0.0.0.0` instead and open `http://<this machine's LAN address>:4178/game.html`.
Sound starts after the first tap.

## Playtest on Reddit

This needs the Reddit account that will own the app. Nothing here can be
done for you without signing in.

1. `npm ci`, then `npm run login` and sign in to Reddit in the browser
   window it opens.
2. Sign in at [developers.reddit.com](https://developers.reddit.com) and
   register the app `ferry-tilt` (the name in `devvit.json`) if the CLI asks
   you to.
3. `npm run dev -- <a test subreddit you moderate>` runs `devvit playtest`.
   It builds with `vite build --watch` and installs the app on that
   subreddit; edits re-upload automatically.
4. In the subreddit, open the moderator menu and choose **Create a Ferry
   Tilt post**. Open the post: the feed card is `splash.html`, and tapping
   it opens the game.
5. Check on desktop web and in the Reddit iOS and Android apps: start, aim by
   dragging, rotate, drop, a win, an overboard loss, restart, mute, sound
   after the first tap, portrait and landscape, no page scroll while
   dragging.
6. When it works: `npm run deploy` (type-check, lint, `devvit upload`), then
   `npm run launch` to publish for review.

## Commands

Requires Node 22.12 or newer.

| Command | What it does |
|---|---|
| `npm run dev` | Playtest live on Reddit (`devvit playtest`) |
| `npm run build` | Build the client to `dist/client` and the server to `dist/server` |
| `npm test` | Run all unit tests once |
| `npm test -- ferrySim` | Run one test file |
| `npm run type-check` | Type-check (`tsc --build`) |
| `npm run lint` | ESLint |
| `npm run tune` | Run the tuning harness: bot policies and loading orders over 60 days, single items and pairs at a rail, static slide and tip angles, tilt before each cargo loss, step cost, and whether each daily template can be won over 120 days. Takes about three minutes. If the tables do not show, add `-- --disableConsoleIntercept` |
| `npm run deploy` | Type-check, lint, then upload a new version |
| `npm run launch` | Deploy and publish for review |
| `npm run login` | Log the Devvit CLI into Reddit |

The day's puzzle comes from the server's UTC date. Until `/api/init` answers,
the home screen's Play button reads "Loading today's challenge…" and is
disabled; the game is only built once the day is settled, so a run can never
start on, or switch to, another day. The server also sends the challenge id
(`ft2-YYYY-MM-DD`); a client whose own generator makes a different id for that
day (a different build) does not play it as the daily challenge. Network errors, timeouts (3 s per attempt) and 5xx responses get one
retry; 4xx and malformed responses get none. If the server cannot be used,
the game takes the date from this device's clock read as UTC and labels the
run "Offline practice": it is kept apart from the daily record and is not
shared as a daily result. Off-Reddit `/api/init` returns 404, so a local build always
shows that note.

## Layout

```
src/shared/sim/      Physics: fixed stepper, buoyancy, FerrySim, RunDriver + replay
src/shared/game/     Rules: cargo registry, daily generation, practice sets,
                     placement, rules, scoring
src/shared/api.ts    The /api/init contract, parsed on both sides
src/client/          game.html (expanded view, Three.js) and splash.html (feed card)
  app.ts             Game loop: input → fixed steps → interpolated render
  render/            Stage, water shader, ferry and cargo meshes, aim preview,
                     splashes, wake rings, confetti
  hud/               Home and practice menus, briefing, manifest, clinometer
                     (with the run's peak), wave warning, anchor button,
                     result sheet, result tips
  share/             Share text and the share sheet / clipboard / copy fallback
  init/              /api/init loading with retry and the offline fallback
  input/             Pointer placement controller (mouse + touch)
  audio/             Procedural Web Audio sound effects (no audio files)
  feedback/          Danger levels and cargo-sliding detection
  progress/          Attempts and best score per challenge id, on this device
src/server/          Hono server: /api/init, post creation menu, install trigger
tools/               Tuning harness (not part of the build)
docs/                PHYSICS.md, screenshots
```

The simulation in `src/shared` has no DOM or Three.js imports. The same
code runs in the browser, in tests and on the server.

## Known limitations

- **No cross-device determinism.** Replays match bit for bit within one
  JavaScript engine. iOS, Android and the server may diverge. See
  [docs/PHYSICS.md](docs/PHYSICS.md#determinism).
- **Most losses are overboard, not capsize.** Cargo is mostly knocked loose
  while loading: half of all losses in the tuning runs came with the ferry
  under 12° of tilt, although almost every item holds past 33° on a still
  deck. This was reviewed on Day 2 and kept on purpose; see
  [docs/PHYSICS.md](docs/PHYSICS.md#day-2-balance-review).
- **Tilt warnings cannot foresee every loss.** A quarter of losses come
  under 7.4° of tilt, below every tilt warning. Only the "Cargo sliding!"
  banner can flag those; how often it does has not been measured.
- **Buoyancy is a 15-point approximation** with game-scaled water density
  (160 kg/m³), not a fluid simulation. Cargo that falls in sinks and is lost;
  it does not float.
- **A run whose physics produces `NaN` or `Infinity` is void.** It ends as
  "Run void." with score 0 rather than being counted as a win or loss. No
  ordinary play has triggered this; it is a guard. See
  [docs/PHYSICS.md](docs/PHYSICS.md#rules-per-fixed-step-srcsharedgamerulests).
- **Scores are client-side only.** No server validation, persistence or
  leaderboard yet. `replayRun` is ready for server-side validation and
  rejects malformed, illegal, incomplete or over-long action logs. Today's
  attempts and best score live in this browser's storage only; where
  Reddit's frame blocks storage they last until the page closes.
- **Sound is untested on iPhone.** It is Web Audio, started on the first
  tap. The iPhone silent switch mutes Web Audio, and iOS can suspend it when
  the app is backgrounded; the game resumes it on the next tap.
- **The feed splash reads the device clock.** Its teaser ("Day N: seven
  items…") uses the device's UTC date without asking the server, to stay
  fast. If the device clock is wrong, the teaser can name a different day
  from the game.
- **Deliberately out of scope so far:** online leaderboard, Redis, flair,
  comments, sharing, scheduled posts, profiles, modes, cosmetics, haptics.

## Performance risks

- The game bundle is 180 KB gzipped (three.js and cannon-es; Day 2 added
  about 8 KB). The feed splash stays under 8 KB gzipped and loads neither.
- Physics costs 0.21–0.34 ms per step on a desktop CPU (it varies between
  runs). Expect roughly 1–2 ms
  per frame on a mid-range phone; this has not been measured on one.
- Rendering uses 24–65 draw calls and about 16k triangles, a 1024² shadow map
  and a pixel ratio capped at 2. Confetti is one instanced mesh (one draw
  call); splashes and wake rings reuse fixed pools. On low-end Android GPUs the shadow map and
  the 70×70 water mesh are the first things to cut if frame rate drops.
- The loop runs at most 5 physics steps per frame and drops stalls longer
  than 0.1 s. Below about 12 fps the simulation runs in slow motion instead of
  jumping ahead.
