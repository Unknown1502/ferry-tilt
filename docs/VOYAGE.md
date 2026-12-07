# Ferry Tilt: the Daily Voyage

The classic challenge (load a hold, hold it level) is unchanged. The voyage is
a second game on the same ferry, the same cargo and the same physics: load her
at Port A, cast off, steer her down a river and berth her at Port B without
losing the load.

```
LOAD → BALANCE → CAST OFF → NAVIGATE → SURVIVE → DOCK → DELIVER → RESULT / SHARE
```

The first screen is now the **voyage home**. The classic daily challenge is one
button away ("Classic challenge") and the classic home has a "Daily voyage"
button back.

## How it plays

- **Load.** Exactly as in the classic game (drag, rotate, drop). The hull is
  still a floating rigid body and the cargo is still rigid bodies on it, so a
  badly stowed load still leans her and can still slide off.
- **Cast off.** A button (or Enter) once everything is aboard and settled.
- **Sail.** Forward motion is automatic and has momentum (about 2.7 m/s on
  open water, 1 m/s in the last 18 m). The player only steers and brakes:
  - Desktop: A / D or the arrows steer, Space brakes.
  - Touch: large left, right and brake buttons, one finger each. A cancelled
    touch, a lost window or a hidden tab lets go of everything (nothing can
    stay stuck).
  - With the helm centred she keeps her heading (so a list or a current does
    not need constant correction). Steering heels her, a hard turn with a
    heavy load is how cargo goes over the side.
  - There is no reverse: the brake only stops her.
- **Hazards.** Rocks (damage), the banks (damage), a narrow bridge, a
  crosscurrent that pushes her sideways and a storm that rolls her. Each is
  announced on the warning strip before she reaches it ("Storm ahead: slow
  down"). A hit costs hull (`min(40, 8 + 10 × impact speed)`, hull 100,
  wrecked at 0). Water, banks, rocks, buoys and storm clouds are drawn so the
  danger can be read before it is reached.
- **Dock.** A green zone on the water at the quay. All of these must hold
  together for 1.5 s: speed ≤ 0.8 m/s, heading within 12°, within 1.2 m of
  the stop point and 1.0 m of the berth centre. The docking panel (from 22 m
  out) shows which of "Slow / Straight / On the mark" is still wrong and a
  ring fills as the berth is held. Touching the quay faster than 1 m/s is a
  collision. It is not an instant win.
- **Lose.** Any cargo overboard, a capsize, a wrecked hull or five minutes
  without berthing. Every loss says why and gives one tip.

## The daily voyage

- One voyage per UTC day, generated deterministically from the date, the
  generator version and the physics versions. Its id is
  `fv<version>-<date>-<fingerprint>` (for example `fv1-2026-12-04-cdf0776a`):
  the fingerprint is a hash of the generated river itself (layout, hazards,
  cargo, ports, objective, fallback or not, and the physics and scoring
  versions), so two builds that disagree about a day's river never share an id.
  It detects version skew; it is not a security boundary.
- The server's UTC clock is authoritative: `/api/init` returns `voyageId`
  beside the classic `challengeId`. The voyage is **official** only when that id
  is present and equals the id this client generates. If it is absent (an older
  server, a stale cache) or different (a stale client build), the voyage is
  played as an **offline voyage**: its own storage slot, no journal entry, a
  note on the home card. The classic challenge is unaffected and stays official.
- A run steered through the `?debug` hooks is never recorded, journaled or
  shared.
- The client never switches day under a running page: a page left open past
  midnight keeps playing, and recording, its own day.
- Generation picks a weekday theme, ports, a cargo manifest and a route made
  of catalogue segments. The route is **validated** (below) and, if the seeded
  layout fails, a deterministic curated layout of the same theme is used
  instead (`fallback: true`).

| Day | Theme | Archetype | Objective (worth 100 points) |
|---|---|---|---|
| Mon | Cargo Rush | cargo delivery | hull 80% or better |
| Tue | Narrow Passage | narrow passage | no collision |
| Wed | Crosswind | crosscurrent | tilt under 7° |
| Thu | Fragile Freight | cargo delivery (fragile) | no collision |
| Fri | Storm Voyage | storm crossing | tilt under 12° |
| Sat | Harbour Master | precision docking | docking quality 70% or better |
| Sun | Captain's Trial | precision docking (reef, bridge, narrow channel and storm on one river; no crosscurrent) | no collision |

The five archetypes (cargo delivery, narrow passage, crosscurrent, storm
crossing, precision docking) are all real and all validated.

**Not built, and not faked:** the Rescue day, multi-stage voyages (several
ports in one run) and a branching fork. A fork needs a second full route that
is proven solvable as often as the first, and rescue / multi-stage need a
second objective state in the rules and the replay record. None of them is in
the generator, the UI copy or the share text. (See "Known limits".)

## Practice

Three fixed practice voyages (Calm River, Rocky Passage, Storm Crossing) with
their own ids (`pv1-*`) and their own storage slots. A practice run never
touches the daily best or the journal, and its share text is headed "PRACTICE
VOYAGE". Runs where the physics faulted ("void") are not counted anywhere.

## Scoring (`ft-voyage-score-1`, 0..1000)

The brief proposed 50 / 25 / 15 / 10. That is 500 for cargo and hull, 250 for
stability, 150 for docking and 100 for the objective. The implementation is
the same split with cargo and hull separated:

| Part | Points | How |
|---|---|---|
| Cargo | 400 | all aboard on arrival (all or nothing) |
| Hull | 100 | hull percentage |
| Stability | 250 | `250 × (1 − peakSailTilt / 20°)` |
| Docking | 150 | docking quality (position, heading and speed at the berth, averaged over the hold) |
| Objective | 100 | the day's objective |

Time is shown but is **not** scored, so a slow, careful voyage is never worse
than a fast one. Stars: 3 at 820+, 2 at 600+, otherwise 1 for any delivery.
A loss scores 0. The result lists every part and a tip aimed at the weakest
one. Personal bests only ever go up.

## Results, journal and sharing

- **Result:** cargo, hull, highest tilt, collisions, docking, time, the
  objective (met or missed), stars, score, "New best" and your best on this
  device.
- **Voyage journal:** your own history by UTC day (best score, stars, whether
  the objective was met, tries). Missing a day takes nothing away: there are
  no streaks to lose. Only official daily runs are recorded. About two months
  are kept.
- **Share:** Reddit's share sheet when it exists (Devvit's `showShareSheet`),
  else the clipboard, else the text in a box to copy by hand. Plain text, no
  links, **no rank** (there is no global leaderboard and the text never
  implies one).

All of it is stored on this device. Stored data is untrusted: bad entries are
dropped, a store that cannot be read is never written over, scores are
clamped to 0..1000, an older day is archived before its slot is replaced.

## Where things are

| Area | Files |
|---|---|
| Physics and helm | `src/shared/sim/voyage.ts`, `ferrySim.ts` (`VoyageState`, `#applyVoyage`), `runDriver.ts` (`depart`, `helm`, `replayRun`) |
| Rules and records | `src/shared/game/rules.ts` (voyage phases, `DepartRecord`, `HelmRecord`) |
| Generator, validator, solver | `src/shared/game/voyageDaily.ts` |
| Scoring | `src/shared/game/voyageScoring.ts` |
| Server contract | `src/shared/api.ts`, `src/server/core/init.ts`, `src/client/init/dailyInit.ts` |
| History / journal | `src/client/progress/history.ts`, `src/client/voyage/voyageJournal.ts` |
| View | `src/client/voyage/` (`voyageUi.ts`, `voyageView.ts`, `helmInput.ts`, `routePreview.ts`), `src/client/voyage.css` |
| 3D | `src/client/render/river.ts`, `water.ts`, `stage.ts` (chase camera) |
| Share | `src/client/share/voyageShare.ts` |
| Ghost ferry, Captain's Contracts | `src/shared/game/ghost.ts`, `contract.ts`, `src/client/progress/ghostStore.ts`, `src/client/voyage/ghostFerry.ts`, `src/client/render/ghostMesh.ts` (see [REPLAYABILITY.md](REPLAYABILITY.md)) |
| Wiring | `src/client/app.ts` |

## Determinism and validation

The simulation is the same fixed 1/60 s step as the classic game. A voyage
records its cast-off step and every helm change (`HelmRecord`: step, steer,
brake); `replayRun` re-simulates the record and returns the same measurements,
so a result can be re-checked and a bad or impossible log is `invalid` (void).

`validateVoyage` rejects a route unless:

- consecutive segments connect (banks match within 0.5 m) and nothing is
  below the minimum bend radius (18 m);
- the harbour and the berth have clear water (16 m and 22 m);
- every hazard zone lies inside the route and storms start well away from the
  ports;
- a **solvability** search finds a path of clearance 2.0 m (a DP over distance
  and lateral offset, 0.5 m steps, at most 0.75 m shift per 2 m).

The tests also sail one date per weekday theme and every practice voyage in the
real physics with a pilot bot (`voyageBot.testkit.ts`): at least one of three
variants must win each. The validator's solvability search covers all days;
the physical proof covers those samples and the 14-day sweep below.

## Tuning numbers (measured, not guessed)

| Constant | Value | Why |
|---|---|---|
| `HELM.cruiseSpeed` | 3.0 m/s (measures about 2.66) | a 4-minute river, enough time to read hazards |
| `HELM.harborSpeed` | 1.0 m/s within 18 m | she arrives slowly, the berth still needs the brake |
| `HELM.yawRateMax` | 0.55 rad/s | a 40 m bend never needs the brake |
| `HELM.holdGain / holdRateMax` | 1.2 / 0.25 | heading hold; without it a heavy load drifts her off line |
| `DOCK` | 2.6 m stop, ±1.2 m, ±1.0 m, 12°, 0.8 m/s, 1.5 s | measured against the pilot bot |
| Capsule radius | 1.5 m | hull collisions against banks and rocks |
| Timeout | 300 s | no run can hang |

## Pilot-bot sweep (14 days, 4 variants each, real physics)

`npm run tune` (`tools/voyage-sweep.tune.ts`, `SWEEP_DAYS=14`) sails each daily
voyage from 2026-12-01 to 2026-12-14 with four pilot variants (different load
orders and steering gains). The bot is a deliberately simple pilot, not a good
player.

| Result | Count |
|---|---|
| Runs | 56 |
| Delivered | 51 (91%) |
| Lost | 5: three fragile items broken while loading (the vase), one capsize in the storm, one cargo overboard while loading |
| Days won by at least one variant | 14 of 14 |
| Winning scores | 653 to 941, median 884 |
| Objective met among the 51 wins | 40 |

Objective met, by theme (wins in brackets): Cargo Rush 8 of 8 (8), Narrow
Passage 8 of 8 (8), Crosswind 5 of 8 (8), Fragile Freight 6 of 8 (6), Harbour
Master 6 of 8 (7), Captain's Trial 6 of 8 (7), Storm Voyage 1 of 8 (7).

The Friday storm objective was "tilt under 8 degrees" when this was run and
only 1 of its 7 wins met it (peaks 7.6 to 18.0 degrees), so it was loosened to
12 degrees afterwards. That change was made from these recorded peaks and the
sweep was **not** re-run: of the same 7 wins, 4 peaked under 12 degrees.

One date per weekday theme and every practice voyage are also sailed by the same
bot in the unit tests (`voyageSolvable.test.ts`). Every other day is covered by
the validator's solvability search (120 consecutive days pass it with no
fallback layout), not by a physical run, so "always winnable" is proved in
physics for the sampled days only.


## Known limits

- The storage design is shared with the classic game: a valid record dated
  later than this page is kept (a stale tab never overwrites a newer day), a
  new river id on the same date starts a fresh record, and two tabs finishing
  in the same instant could lose one counted attempt (a synchronous
  read-merge-write, no locking). All of it is on one device and nothing leaves it.
  History is kept per browser profile, not per Reddit account (two accounts in
  one profile share it, as the home screen says: "saved on this device only").
  Whether Reddit isolates storage per post was not checked.

- No Rescue day, multi-stage voyage or branching fork (above). Why multi-stop was not built, and what it needs, is in [REPLAYABILITY.md](REPLAYABILITY.md).
- The objectives are deliberately hard: with the pilot bot some days lose
  (a fragile vase breaks while loading, a storm rolls her). The bot is a
  weak player; the point is that a win is possible, and that is proven.
- Real GPUs were not available: the 3D scene was checked in headless Chromium
  with software rendering (about 5 frames per second there), so the real frame
  rate on a phone is unmeasured. The simulation is independent of frame rate.
- Not tested: Reddit's runtime (real `/api/init`, the share sheet inside a
  post), real phones, Safari, Firefox, Node 24.

## Run it locally

```sh
npm ci
npm run build
python -m http.server 4178 --bind 127.0.0.1 --directory dist/client
```

Open `http://127.0.0.1:4178/game.html?debug=1`. Without Reddit `/api/init` is
missing, so the voyage is labelled "Offline voyage" and is unofficial.

`window.__ferryTilt` (only with `?debug`) adds, for the voyage: `voyage()`
(open the voyage home), `voyagePractice('pv1-calm-river')`, `castOff()`,
`helm(steer, brake)` (`null` lets go), `advance(seconds, pilot?)` (steps the
simulation without drawing, optionally calling `pilot(snapshot.voyage)` before
every step, since headless browsers cannot sail a river in real time) and a
`voyage` block in `snapshot()` (progress, speed, hull, collisions, lateral
offset, heading error, metres to go).

A pilot that wins Calm River: load with `aim` / `drop` and `advance(0.5)` until
the phase is `ready`, `castOff()`, then `advance(0.5, v => ...)` steering
`want = clamp(-0.1 × v.lateral, ±0.25)` against `v.headingErrorRad`, and brake
only when `v.toGo < 1.0` (the brake is strong: braking at 5 m stops her short).
