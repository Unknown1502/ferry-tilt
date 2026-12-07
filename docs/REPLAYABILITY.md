# Daily replayability: Ghost Ferry and Captain's Contracts

This extends the Daily Voyage ([VOYAGE.md](VOYAGE.md)). It adds two things that
give a player a reason to sail the same river again, and it changes nothing
about the physics, the scoring, the attempts or how the day is made official.

| Phase | Status |
|---|---|
| 1. Personal Ghost Ferry | **Done**, tested, checked in a browser |
| 2. Captain's Contracts | **Done**, tested, checked in a browser (delivered-run result sheet seen in the contract verification and the UI pass) |
| 3. Multi-stop delivery | **Not started.** Why, and the design, are below |
| 4. Floating-cargo rescue | Not started |
| 5. Captain's Forecast and tide timeline | Not started |
| 6. Cosmetic fleet | Not started |
| 7. Community harbor | Not started. Research only was asked for; none was done |

Nothing in the repository has been committed. Everything below is in the
working tree. The consolidated status (implemented, verified, deferred, storage
and browser limits, what still needs a device or Reddit) is in
[REPLAYABILITY_REPORT.md](REPLAYABILITY_REPORT.md).

## 1. Personal Ghost Ferry

Your best run of a voyage sails beside you as a translucent cyan copy of the
ferry, with a chip that says how far ahead or behind it is ("12 m behind your
best run"). It is a picture only: it has no physics body, so it cannot touch
the live ferry or its cargo, and nothing the simulation reads comes from it.

- **What is recorded:** the ferry's pose four times a second from cast-off to
  berth: x and z in centimetres, yaw in milliradians, roll in tenths of a
  degree, all whole numbers. A 5-minute run is at most 1,300 samples.
- **What is kept:** one track per voyage and mode, and only if it beats the
  score of the track already kept (best score, not fastest time; the result
  sheet says "higher score, new ghost" so a slower, better run is not a
  surprise).
- **Only a run that counts is kept:** a delivered, non-void run that was not
  steered through the `?debug` hooks. A loss, a void run and a debug-steered
  run never save and never replace a ghost.
- **Where:** this browser profile only (`localStorage`). It is not shared, not
  synchronised, not a leaderboard and never sent to the server. Two Reddit
  accounts in one browser profile share it, as the home screen already says.
- **Toggle:** a chip on the helm ("Ghost: on/off"). The choice is remembered.

### Storage format (`ferry-tilt:ghosts`, version 1)

```json
{ "v": 1, "entries": [ { "mode": "daily|offline|practice", "id": "<voyage id>",
  "track": { "v": 1, "id": "<voyage id>", "score": 1..1000, "steps": n,
             "pts": [x, z, yaw, roll, x, z, yaw, roll, ...] } } ] }
```

At most 8 voyages are kept (newest first) and the whole value is capped at
120,000 characters. `ferry-tilt:ghost-visible` holds `"1"` or `"0"`.

Stored data is untrusted, as everywhere in this game. A track is accepted only
if it has exactly the shape the recorder writes: integers in range, the right
number of samples for its length, the right voyage id. It is then checked
against the river it claims to have sailed (`makeGhost`): every sample inside
the banks, no jump faster than the ferry can move, never sailing back up the
river, starting and ending at the river's two ends. A track that fails is
dropped and never drawn. A store that cannot be read is never written over. If
storage is missing or full the best ghost of this page lives in memory.

### Daily compatibility

The ghost is keyed `mode:voyage id`. The id carries the river's fingerprint, so
a ghost can never be shown on a river it was not sailed on, and the official,
offline and practice ghosts of one river stay apart. A page left open past UTC
midnight saves a late run under the id it was started on. Nothing about
attempts, best scores, void handling or the journal changed.

## 2. Captain's Contracts

One optional extra goal a day, shown with the objective. It is **never** part
of the score: not points, not stars, not attempts, not whether a run counts.
It says "met" or "missed", is kept in the journal, and is in the share text.

| Contract | Met when | Judged from |
|---|---|---|
| Clean Captain | no collision | the run's measurements |
| Steady Hands | peak tilt under a limit | the run's measurements |
| Precision Pilot | docking quality at least a limit | the run's measurements |
| Explorer | the ferry passed within 4 m of a gold buoy | the ferry's position at every step |

**Not offered, and why.** *Safe Delivery* ("every item aboard") is already the
definition of a delivery here, so it would be free; it only means something once
cargo can be dropped off (phase 3) or rescued (phase 4). *Efficient Navigator*
(a time or distance target) was not built: rivers run from 244 m to 408 m
long, so a fair target has to be calibrated per river, and I did not do that.

### How a day's contract is chosen

`getDailyVoyage` picks one from the kinds its weekday allows, using the seed
alone (no clock, no unseeded random). No contract measures what the day's
objective already measures. The limits come from the pilot bot's best-of-three
results over 28 days (4 per weekday theme), and the tests have the bot meet
every kind a day may offer, on one date per weekday, in the physics simulation.
Limits: Steady Hands 6 to 12 degrees by day, Precision Pilot 75 to 85 percent.

The Explorer buoy is placed off the plain route, at least 5 m from the route
the straight-line guide takes, inside the banks, clear of every obstacle and of
a storm's edge, between 30 and 70 percent of the way down. It sits on a cell of
the route solver, and the solver is run with that cell forced: a path through
the river that passes the buoy exists, and the bot sails it. If a river is too
narrow to need a detour (some narrow-channel days), no buoy is offered and the
day gets another contract. Over 120 days the mix is Steady Hands 36, Precision Pilot 34, Clean Captain 25 and Explorer 25.

The contract is part of the river fingerprint, so a client and a server that
disagree about it do not share a voyage id. **Every voyage id changed when this
shipped** (the fingerprint has a new field). The game has never been released
or committed, so no player data exists under an old id.

### Journal

Entries may carry `contract: true|false`. Older entries have none and read as
before; a `contract` of the wrong type is ignored without losing the entry; a
met contract is never un-met by a later try; a lost run never counts. The
summary gained `contracts` (an existing test that asserted the summary's exact
shape was extended with `contracts: 0`).

## Physics changes

None. The sim, the helm, the collision rules, docking, scoring and replay are
untouched. The one change near them is an optional `via` argument to
`solveRoute` (a forced grid cell), which does nothing when omitted; the tests
that use the solver are unchanged and pass.

## Tests

128 new tests (591 before, 719 after, 41 files):

| File | What it proves |
|---|---|
| `shared/game/ghost.test.ts` | recording, strict parsing, validation against the river, interpolation, gap |
| `client/progress/ghostStore.test.ts` | untrusted storage, best-only, limits, missing and refusing storage |
| `client/voyage/ghostFerry.test.ts` | first run has none, saved only if counted, other voyage/mode never shown, hide persists, a tampered track is refused, translucent and shadowless |
| `shared/game/voyageContract.test.ts` | a contract every day of 120, none repeating the objective, determinism, variety, buoy placement and reachability, buoy not free, each contract's pass and fail, a lost run never meets one, the bot meets every kind in the physics simulation |
| `client/voyage/voyageView.test.ts`, `voyageJournal.test.ts`, `voyageShare.test.ts`, `routePreview.test.ts` | result and briefing lines, journal back-compatibility, share text, buoy in the route picture |

Gates at the end of the replayability work (738 passing after the UI pass and the final audit): `tsc` 0 errors, `eslint` 0, `vitest` 719 passing, `vite
build` succeeds.

## Audit

A deep audit (`aud_8ttXey92xa`, four voices, 20 findings merged to 15 rows) ran
before closeout; the adjudication is in [REPLAYABILITY_AUDIT.md](REPLAYABILITY_AUDIT.md)
(9 accepted, 6 rejected, none needing a decision). What changed because of it:
a ghost is saved only from a delivered run and only if `makeGhost` accepts it
against the river; the bank slack is 1 m (was 3 m) and two samples may not be
further apart along the river than the ferry can sail; a store written by a
newer version is never written over; a best held in memory after a failed write
is tried again at the next save; a track id must be 1 to 60 characters; a stored
value over the writer's size cap is not parsed. Limits that stay: a hand-edited
ghost score is trusted (the store is the player's own and never leaves the
device), and the contract's rules (not its wording; see "Fingerprint" below) are in the river fingerprint.

## Contract verification in a browser (2026-12-07)

Headless Chromium, 390x844, software rendering, the built game served from
`dist/client`, the device date fixed per scenario, `/api/init` answered by a
stand-in that returns the ids this build generates (so the client takes the
**official** path; the real Devvit server was not available). Cargo was loaded
by replaying a recorded drop log through the `?debug=1` `play()` hook (the same
mechanism the unit tests use); the voyage itself was **sailed in real time with
real key events** (`ArrowLeft`/`ArrowRight` through the browser's input
pipeline), so each run counts like a player's. A small controller outside the
page read the debug snapshot and pressed the keys. Eight scenarios:

| Contract | Scenario (date) | Result sheet | Journal | Share text |
|---|---|---|---|---|
| Clean Captain | no collision (12-07) | met | `contract:true` | `CONTRACT: met (Clean Captain)` |
| Clean Captain | two bank hits, delivered (12-07) | missed | `contract:false` | `missed` |
| Steady Hands | peak 3.0 deg vs 8 (12-12, offline) | met | n/a (offline) | `met` |
| Steady Hands | peak 8.1 deg vs 8 (12-14) | missed | `contract:false` | `missed` |
| Precision Pilot | 83% vs 75% (12-09) | met | `contract:true` | `met` |
| Precision Pilot | 84.7% vs 85% (12-08) | missed | `contract:false` | `missed` |
| Explorer | passed the buoy at 1.2 m (12-04) | met | n/a (offline run) | `met` |
| Explorer | passed at 5.5 m, delivered (12-04) | missed | `contract:false` | `missed` |

What the runs showed:

- The result sheet shows "Captain's contract met/missed: <title>. <what was asked>"
  in a green or red block under the objective, and the share text carries the
  matching `CONTRACT:` line. Score, stars and attempts have no contract line item
  and attempts stayed at 1 per run. Combinations occurred naturally: delivered
  with objective met and contract missed (12-04, 12-08, 12-14), objective missed
  and contract met (12-09, 12-03 in node), and both missed (12-07 with hits).
- A lost run never meets a contract (unit-tested; the browser runs here were all
  deliveries, so a lost run's sheet was not re-seen).
- **Explorer buoy.** At 14 m the gold buoy and a pale gold ring are in view and the
  chip reads "sail past the buoy". At 4.0 m the ring turns green and the chip turns
  green ("buoy passed"). Three seconds later the chip stays green and the ring is
  left behind, still green. Passing at 5.5 m left the ring gold and the chip open,
  so a near miss is not counted, and the closest approach is kept (it cannot be
  collected twice). Screenshots of these states were taken and read.
- **A defect found and fixed.** The sheet rounded docking to the nearest percent, so
  a docking of 84.7% read "85%" beside "Dock with a quality of 85% or better:
  missed". Docking is now shown floored (`dockPercent`), on the sheet and in the
  share text; the scoring still uses the exact value.
- **Not fixed (display only).** The share text rounds the peak tilt to a whole
  degree, so 8.1 deg reads "8" beside a missed "under 8 degrees" contract (the
  sheet shows one decimal).
- Cargo Rush days load special cargo (a piano, a vault); the recorded drops landed
  differently in the browser on 2026-12-03 and the run restarted, so that day was
  replaced by 12-09. This is the known gap, not new.

## Fingerprint: rules, not wording

The river fingerprint hashes what decides the voyage and no longer the words
around it. For the objective that is `{id, metric, min, max}`; for the contract
`{id, goal, marker}` (kind, measured quantity, limit, and the buoy's place and
radius). An objective's `label` and a contract's `title` and `label` are display
copy and are left out, so rewording or translating them keeps the id; changing
a limit, a kind or the buoy changes it. Segment labels were already outside the
hash. The ids of every day changed once more when this shipped (still never
released). Tests in `voyageDaily.test.ts` prove both directions.

## Difficulty calibration (pilot bot, 35 fixtures)

35 deterministic days, 7 for each of the five archetypes (`fixtureDates`), each
sailed with three bot variants (105 sails, about four minutes:
`npx vitest run --config tools/vitest.tune.config.ts -t calibration --disableConsoleIntercept`).
The default suite sails one fixture per archetype and checks reachability of all
35. A bot is a rough pilot and this is **not** a substitute for human playtests;
no limit was changed because of it.

| Contract | Fixtures | Met by at least one variant | Individual runs met |
|---|---|---|---|
| Clean Captain | 8 | 8 | 22 of 24 |
| Steady Hands | 9 | 9 | 20 of 27 |
| Precision Pilot | 10 | 8 | 14 of 30 |
| Explorer | 8 | 8 | 23 of 24 |
| All | 35 | 33 (94.3%) | 79 of 105 (75.2%) |

- Main voyage delivered: 35 of 35 fixtures by at least one variant, 97 of 105
  sails (92.4%).
- False successes (met although the run was lost, or the limit or the 4 m radius was
  not actually reached, recomputed independently): **0**.
- Unreachable objectives (no way through the river, or past the buoy): **0**.
- Inconsistencies, recorded and left alone: Precision Pilot is the hardest for the bot
  (two days, 12-03 at 80% and 2027-01-12 at 85%, were delivered but never met; the
  best docking was 78% and 82%); Steady Hands at 8 deg on the calm 12-12 and 12-15
  was cleared with half the limit to spare, while the Sunday 12 deg limit on a
  storm day was missed by two of three variants (peaks 11.2 to 13.8 deg). The
  limits therefore do not track a day's difficulty evenly. Whether that matches
  human play is unknown.

## Run it locally

`npm run build`, then serve `dist/client` (for example `python -m http.server
4178 --bind 127.0.0.1 --directory dist/client`) and open
`http://127.0.0.1:4178/game.html?debug=1`. There is no `/api/init` there, so
the game plays the offline voyage. The `?debug=1` hooks (`window.__ferryTilt`)
load cargo and step the simulation; **a run steered with `helm(...)` or a
`pilot` is deliberately never counted**, so to see a ghost saved or compared,
steer with real key events (`A`/`D`/`Space`) and wait one rendered frame after
`castOff()` before sending them (the keyboard handler only steers once the
screen has switched to "sailing").

## What was and was not tested

Checked in headless Chromium (software rendering, a 390x844 viewport):

- the ghost briefing sentence, the ghost drawn beside the ferry, the gap chip
  against an independent calculation (live 95.9 m, ghost 91.2 m, chip "5 m
  ahead"), the toggle and its stored value, a lost run leaving the ghost alone,
  and a real-key delivery replacing the ghost and writing "Vs your best run" on
  the result sheet;
- the contract block on the briefing, the buoy on the route picture and the
  helm chip.

**Known gaps.**

- (Closed later: the contract result of a delivered run was seen in a browser
  in the contract verification above, and again in the redesigned result sheet;
  see [UI_REDESIGN.md](UI_REDESIGN.md).) The buoy was not seen in the 3D view
  (the chase camera showed only water at the distances I sailed) and the
  ring turning green was not seen; `RiverScene.setContractReached` has no test.
- Real GPUs, real phones, Safari, Firefox, and Reddit's runtime (a real
  `/api/init`, the share sheet inside a post) were not available.
- The contract limits rest on 4 sample days per weekday theme with a bot that
  is a weak pilot; the 120-day sweep checks that a contract exists and a buoy is
  reachable, not that every limit is fair on every day.
- Ghost y and roll use the live ferry's surface height and the recorded roll;
  they look right in a still and in motion, but sea states beyond the storm
  day were not compared side by side.

## Phase 3: multi-stop delivery (not started)

I did not build it, because it cannot be done as an addition and I would not
fake it. Today nothing can remove cargo from the simulation: items leave only by
falling overboard. A real stop needs all of:

1. **Simulation:** remove a cargo body at a stop, recompute the ferry's mass,
   centre of mass and inertia from what is left, and keep the fixed-step
   determinism. A change to `ferrySim.ts` that the existing physics tests would
   have to be shown still pass.
2. **Replay and validation:** a new record (an unload at a step, at a stop),
   accepted by the replay parser, the run validator and the journal, which is a
   change to a trust-boundary format.
3. **Rules:** a phase for "docked at a stop", per-stop dock tolerances and hold,
   per-stop scoring, and which items belong to which stop.
4. **Generator and solver:** one or two intermediate berths on the river,
   validated for reachability like the final one (the solver already takes a
   forced cell, which is the starting point), and in the fingerprint.
5. **Interface:** a stop panel, a per-stop manifest, and the unloading itself on
   the deck.

Phases 4 (rescue) and 5 (a deterministic tide) depend on 1 and 3 or on new sim
state in the same way. Safe Delivery becomes a real contract the moment cargo
can be left at a stop.

Phase 7 is research only. The honest finding that does not need more research
is this: the game's own rule is no Redis and no server-held player data, and a
community feature needs both. Anything shown as "the harbor" would be invented.
