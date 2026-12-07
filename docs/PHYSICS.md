# Ferry Tilt physics notes

How the simulation works, which numbers are game-scaled rather than real, and
what is and is not guaranteed about determinism. Values quoted here live in
`src/shared/sim/config.ts` and `src/shared/game/cargo.ts`; if they disagree,
the code wins and this file is stale.

Physics version: `ft-physics-2`. Scoring version: `ft-score-1`. Bump the
matching constant whenever a change would alter the outcome of a recorded run.

## Engine and stepping

- **cannon-es 0.20.0**, pure JavaScript (no WASM, no workers, no `eval`), so it
  runs under Devvit's webview CSP and in Node unchanged. The same simulation
  code (`src/shared/sim`) runs in the client, in the Vitest suite and in the
  tuning harness.
- World: gravity −9.81 m/s², `NaiveBroadphase` (≤ 11 bodies), `GSSolver` with
  20 iterations, sleeping disabled so a settled stack still reacts to the swell.
- **Fixed step 1/60 s** with an accumulator (`src/shared/sim/fixedStep.ts`):
  - frame deltas are clamped to 0.1 s; anything longer (tab switch, GC pause)
    is dropped, not replayed;
  - at most 5 sub-steps per frame; a whole-step backlog beyond that is dropped;
  - `NaN`/negative deltas are ignored, `Infinity` is treated as the clamp;
  - the leftover fraction `alpha` interpolates rendering between the previous
    and current snapshot (lerp positions, slerp rotations), so motion is smooth
    at 120 Hz or 45 Hz displays without changing the simulation.
- The page pauses on `visibilitychange` (hidden) and resets the accumulator on
  return, so a backgrounded run never fast-forwards.

## Buoyancy (point-sampled, not a fluid simulation)

The hull is a box 4.4 × 0.7 × 3.0 m. Its bottom face is split into a 5 × 3
grid of cells; each cell centre is a sample point (`makeHullSpec`).

Every step, for each point (`computeBuoyancy`):

```
depth  = clamp(surfaceHeight(x, z, t) − pointY, 0, hullHeight)
force  = ρ·g·A·depth − c·A·v_y          (only when depth > 0)
force  = clamp(force, 0, 2·ρ·g·A·hullHeight)
```

`A` is the cell area (0.88 m²), `v_y` the vertical velocity of the hull at that
point, `c` the heave damping (200). The force is applied upward at the point,
so uneven submersion produces the righting (or capsizing) torque directly.
There is no separate metacentric model: roll stiffness emerges from the
sampled columns.

What this ignores, on purpose: wave pressure on the hull sides, added mass,
flow around the hull and any water displaced by cargo. The column model treats
each point as a vertical column of the full box, so it slightly over-states
stiffness at large heel. That is acceptable because play happens below ~30°.

### Effective water density

`WATER.density = 160 kg/m³`, not 1000. With real water the 380 kg game ferry
would be about six times stiffer in roll, and a 150 kg piano at the rail would
tilt it by roughly a degree, which you cannot see. The lower density keeps the
ferry's draft and reserve buoyancy plausible while making placement visible:

| Load | Total mass | Draft | Freeboard |
|---|---:|---:|---:|
| Empty ferry | 380 kg | 0.18 m | 0.52 m |
| Lightest 7 items | 610 kg | 0.29 m | 0.41 m |
| Heaviest 7 items | 957 kg | 0.45 m | 0.25 m |

Fully submerged the hull supports 1,478 kg, so no daily load can sink it; it
can only tip.

### Swell, mooring and drag

- **Swell:** one travelling sine, `h = A·sin(k·(x·cos d + z·sin d) − ω·t)` with
  A = 0.025 m, wavelength 16 m, period 4.2 s, d = 0.6 rad. The water shader
  evaluates the same formula, plus a visual-only chop that grows with
  distance from the ferry. The chop never touches physics.
- **Mooring:** a horizontal spring–damper (1400 N/m, 900 N·s/m) and a yaw
  spring–damper (6000 N·m/rad, 3500 N·m·s/rad) hold the ferry in frame. Roll
  and pitch have no spring: only buoyancy rights the ferry.
- **Hull drag:** extra linear (900) and angular (300) damping, both scaled by
  the submerged fraction, so a ferry lifted out of the water stops being
  damped by it.
- **Cargo in water:** items below the surface lose 2.5 /s of their velocity, so
  splashes read as water rather than air.
- Tuned roll response: damping ratio ≈ 0.5. A disturbed ferry rocks visibly
  two or three times, then settles.

## Cargo

Fourteen items in `src/shared/game/cargo.ts`: ten classics and four
personality items (below); each day carries seven. Every item
declares mass, friction, restitution, damping, a list of primitive shapes
(box, sphere, cylinder) with offsets, and a centre of mass.

- **Masses are compressed** (a real grand piano is 300–500 kg, here 150 kg;
  a duck is 3 kg so it still registers). The spread from 3 to 150 kg is what
  makes ordering and placement matter.
- **Centre-of-mass offsets** (fridge low, piano high and toward its keyboard)
  are implemented by offsetting the shapes by −COM, so the body origin is the
  COM.
- **Inertia** comes from cannon-es's bounding-box approximation of the
  compound shape. Shapes are added at identity orientation and the body is
  then yawed, so the box is not inflated by rotation.
- **Contact:** friction and restitution are the product of the two materials
  (deck 0.85 / 0.3). The rubber duck bounces (0.85); the anvil does not.

## Rules (per fixed step, `src/shared/game/rules.ts`)

Checked in this order each step:

0. The physics state is invalid (see below): **lost, invalid**. Nothing else
   is measured on that step.
1. Any item overboard (centre below y = −1.2 m, or more than 7 m from the
   ferry horizontally): **lost, overboard**, unless the ferry is going over:
   past 38° on this step and the one before, or at 75° or more. Then it is
   **lost, capsized**: the item fell because she was capsizing, and that is
   what the player saw. A one-step lurch past 38° still reads overboard.
   (Day 2 change; before it, such runs read "Overboard." while the ferry
   rolled to 70°+. Scores are unaffected: every loss scores 0.) Checked
   against what the ferry did in the 4 s after each loss in 149 tuning runs,
   8 labels disagree with that outcome; calling every loss overboard got 15
   wrong (see "Cargo losses" below).
2. Tilt ≥ 75°: **lost, capsized** immediately.
3. Tilt > 38° for 0.8 s (48 consecutive steps): **lost, capsized**.
4. While an item is falling, it **lands** on its first contact with anything.
   After the seventh lands, the 5 s **hold** starts.
5. Surviving 300 hold steps: **won**.

Tilt is the angle between the deck normal and world up, in degrees.

**Invalid physics state.** Before and after every integration step,
`FerrySim` checks the position, velocity, angular velocity and quaternion of
the ferry and of every cargo item. The first `NaN` or `±Infinity` it finds is
recorded in `sim.fault` (step, body, field) and the simulation stops for good:
later `step()` calls do nothing, so no collision, overboard check, tilt or
score is computed from a broken value, and contact events raised during the
step that went invalid are dropped. The rules end the run with reason
`invalid` before updating any measurement, it scores 0, and the result sheet
says "Run void." On screen the last valid pose stays. Ordinary sinking is not
invalid: a finite position below y = −1.2 m is still an overboard loss.

Placement input is untrusted. `RunDriver.drop` rejects non-finite
coordinates and non-integer rotations, then clamps the drop point so the
item's rotated footprint is inside the deck rim.

## Scoring (`src/shared/game/scoring.ts`)

The run keeps raw measurements (`RunMeasurements`): peak tilt over the run,
peak and RMS tilt during the hold, final tilt, loaded/lost counts, step count
and every drop with its step, position and rotation. The score is derived
from them and can be recomputed later under a new formula.

```
valid      = won AND 7/7 loaded AND 0 lost
holdPoints = round(700 × (1 − min(peakHoldTilt, 30) / 30))
loadPoints = round(300 × (1 − min(peakTilt,     30) / 30))
score      = holdPoints + loadPoints      (0–1000; invalid runs score 0)
stars      = 3 if peakHoldTilt ≤ 4°, 2 if ≤ 10°, else 1
```

Stars use 4° and 10°, not the 6° and 14° from the brief. The balancing bot's
90th-percentile hold tilt is 5.3° (table below), so with a 6° threshold more
than 90% of its runs would earn 3 stars and the top rating would mean little.
At 4° it takes real care.

## Tuning data

`npm run tune` runs `tools/tune.tune.ts`. Last run:

**One item alone at the deck edge** (rest = settled tilt, peak = worst tilt
during the landing):

| Item | Beam edge rest / peak | Bow edge rest / peak |
|---|---|---|
| Rubber duck | 0.4° / 0.7° | 0.4° / 0.6° |
| Crate | 1.0° / 1.9° | 0.7° / 1.4° |
| Oil barrel | 2.3° / 4.7° | 1.5° / 3.3° |
| Treasure chest | 3.1° / 6.5° | 1.8° / 4.1° |
| Fridge | 3.7° / 7.6° | 2.4° / 5.2° |
| Anvil | 4.1° / 11.8° | 3.0° / 7.0° |
| Bank safe | 6.8° / 14.0° | 4.3° / 9.6° |
| Grand piano | 6.3° / 13.5° | 4.0° / 9.1° |

**Bot policies over 60 consecutive daily challenges:**

| Policy | Wins | Capsized | Overboard | Hold tilt p50 | Score p50 | 3★ / 2★ / 1★ / 0★ |
|---|---:|---:|---:|---:|---:|---|
| Balancer (big items first, best-balance search) | 58 | 0 | 2 | 2.2° | 901 | 47 / 11 / 0 / 2 |
| Random point on deck | 22 | 4 | 34 | 7.2° | 736 | 5 / 12 / 5 / 38 |
| Everything at the centre | 7 | 4 | 49 | 8.0° | 733 | 3 / 2 / 2 / 53 |
| Everything at one edge | 0 | 9 | 51 | – | – | 0 / 0 / 0 / 60 |

The capsized/overboard split moved on Day 2 (random 1/37 → 4/34, centre
1/52 → 4/49, edge 0/60 → 9/51) because of the rule-1 change above. Wins,
tilts, scores and stars are identical before and after.

Reading it: careful play nearly always wins, so the day is about the score and
stars, not survival. Careless play mostly loses. Most losses are **overboard**
rather than capsize, and most happen at modest tilt: cargo is knocked loose
by landings and the swell, not slid off by a steep deck (see "Cargo losses"
and "Static slide and tip angles" below).

**Loading order** (same best-balance placement for every order, 60 days):

| Order | Wins | Overboard | Capsized | 3★ | Hold tilt p50 |
|---|---:|---:|---:|---:|---:|
| Heaviest first | 52 | 8 | 0 | 52 | 1.1° |
| Lightest first | 42 | 17 | 1 | 0 | 9.4° |
| Manifest order | 45 | 13 | 2 | 22 | 4.4° |

**Two items against the same beam rail** (A lands, then B is dropped against
the same rail):

| A then B | Outcome | Peak tilt |
|---|---|---:|
| Plank then anvil | kept | 13.3° |
| Crate then fridge | kept | 9.0° |
| Oil barrel then bank safe | lost (safe overboard) | 16.2° |
| Treasure chest then grand piano | kept | 18.5° |
| Anvil then bank safe | lost (safe overboard) | 17.8° |
| Rubber duck then grand piano | kept | 14.5° |

**Static slide and tip angles.** The ferry is held still (no swell, no
buoyancy) and rolled at 3°/s; the item starts at the deck centre in each
rotation. *Slide* = moved 5 cm across the deck, *tip* = turned 10° relative
to it, both read as the deck angle at that moment:

| Item | Mass | As loaded (q0) slide / tip | Turned 90° (q1) slide / tip |
|---|---:|---|---|
| Watermelon | 9 kg | 3.7° / 3.6° | 22.3° / 22.3° |
| Fridge | 75 kg | 33.7° / 34.3° | 35.1° / 35.7° |
| Anvil | 95 kg | 37.8° / 37.7° | 48.9° / 48.8° |
| Grand piano | 150 kg | 41.0° / 41.8° | 27.6° / 28.3° |
| Bank safe | 130 kg | 45.6° / 45.8° | 45.6° / 45.8° |
| Oil barrel | 45 kg | 45.7° / 45.8° | 45.5° / 45.6° |
| Crate | 22 kg | 47.6° / 47.9° | 47.6° / 47.9° |
| Rubber duck | 3 kg | 51.8° / 51.6° | 60.4° / 60.2° |
| Treasure chest | 60 kg | 57.6° / 57.5° | 67.8° / 67.8° |
| Plank | 16 kg | over 70° | over 70° |

Slide and tip come at nearly the same angle: most items roll or topple
rather than slide. These angles are far above `atan(friction)`. cannon-es
caps each contact's friction force at friction × g × (the pair's reduced
mass), independent of the normal force, and an item has several contacts,
so its friction is not Coulomb friction and the textbook slide angle does
not apply. Day 2's first draft used that formula and was wrong; this table
replaces it.

**Cargo losses** (random, centre and edge bots, 60 days each; the 149 runs
that lost an item):

| Worst tilt in the 2 s before the loss | p10 | p25 | p50 | p75 | p90 |
|---|---:|---:|---:|---:|---:|
| | 4.7° | 7.4° | 11.9° | 19.2° | 40.9° |

Half of all losses come with the ferry under 12°, far below any item's
static angle: cargo is knocked loose (landings, the swell, other cargo),
not slid off a steep deck.

Each run's label against what the ferry did next (simulated 4 s past the
loss, capsize rules applied):

| Label | Ferry then capsized | Ferry stayed up |
|---|---:|---:|
| Capsized | 11 | 4 |
| Overboard | 4 | 130 |

**Step cost:** 0.21–0.34 ms per fixed step with seven items aboard (Node 22,
desktop CPU; it varies between runs on the same machine), at most about 2% of
a 60 Hz frame. A mid-range phone at 4–8× slower would still spend under 3 ms
per frame on physics.

## Day 2 balance review

Question: is the day challenging but fair, and do three stars need skill? All
numbers come from `npm run tune` (fixed days, fixed seeds, fixed-step
physics), so anyone can reproduce them.

- **Choosing matters, not only placing.** With identical placement, loading
  heaviest-first wins 52/60 days and earns 3★ on all 52; lightest-first wins
  42 and never earns 3★. Light items loaded early get shaken loose when the
  heavy ones land. The manifest's own order sits between (45 wins, 22 × 3★).
- **The rail is fair.** Any single item alone at a rail, even the 150 kg
  piano, settles at 7° or less and peaks at 14° on landing. A second item
  against the same rail was lost in 2 of the 6 tested pairs, both times the
  130 kg safe (peak tilt 16.2° and 17.8°); the piano after the chest stayed
  aboard at 18.5°. One mistake is recoverable; repeating it can cost the run.
- **Three stars take skill.** The balancing bot earns 3★ on 47/60 days;
  random play on 5/60, everything-at-the-centre on 3/60.
- **Overboard vs capsize.** Overboard remains the common ending: after 134
  of the 149 losses the ferry stayed upright. On a still deck almost
  every item holds past 33° (only the watermelon, which rolls at 4°, and a
  turned piano, which tips at 28°, go earlier), yet half of all losses
  happen under 12° of tilt. Cargo is lost to knocks while loading, not to a
  steep deck, so the 38° capsize line is rarely what ends a run.

  Day 1 left open whether to raise the rim or friction so capsizes happen
  more often. **Decision: no balance value changed on Day 2.** The data shows
  the day is already fair and skill-driven, and changing a value would mean
  re-tuning stars and scores against new data. A higher rim or a grippier
  deck was not tested; with losses happening mostly below 12°, neither is
  expected to turn overboards into capsizes, but that is a judgement, not a
  measurement. Instead the player now gets warnings and a clearer result.
- **Danger feedback thresholds** (`src/client/feedback/danger.ts`, chosen
  from the measurements above): *uneasy* from 10° (the 2★ line), *danger*
  from 15° (between the median 11.9° and upper quartile 19.2° of the worst
  tilt before a loss, and below the 16–18° peak tilt of the two rail pairs
  that lost an item), *capsizing* past 38°. The red vignette grows linearly
  from 10° to 38°. Tilt alone cannot warn of every loss: a quarter of them
  come under 7.4°, so the sliding banner covers the rest. "Cargo sliding!"
  appears while any item that landed at least 0.5 s ago moves across the
  deck faster than 0.45 m/s, measured against the deck point under it
  (ferry velocity plus its rotation at that point, so a fast roll does not
  count as sliding), and stays up for 0.7 s after the movement stops so it
  does not flicker.

## Cargo personalities

Four items declare a `trait` (`cargo.ts`). Every trait is physics, not a
label; each one has a test in `src/shared/sim/personalities.test.ts`, and each
test was checked by disabling the feature and watching it fail.

| Item | Trait | What it does | Numbers |
|---|---|---|---|
| Oil Keg | rolls | Lies on its side and rolls across its length on a tilt. Built as a row of spheres, so it rolls cleanly and cannot roll along its length. Rolling resistance: on a level deck it loses about a third of its speed every 2 s instead of coasting to the rail | 40 kg, angular damping 0.35. Measured speed 2 s after a push: 0.40 m/s with the damping, 0.56 m/s without |
| Fragile Vase | fragile | Breaks on any *new* contact harder than its limit (an item landing on it, or it landing hard). Resting contact never breaks it, so a still vase cannot break by itself. A break ends the run as a loss with reason `broken` (score 0, like any loss); the HUD, result and share text report it | 12 kg, `breakSpeed` 3.2 m/s along the contact normal |
| Heavy Ballast | ballast | Very heavy and low. A short way off-centre it cancels a big list; at a rail it sinks that side | 120 kg |
| Tall Container | tall | Centre of mass above the middle, so it tips early | 50 kg; tips at about 21° on a still deck (the fridge holds past 30°) |

The briefing warns about each one before play, and the manifest tag and the
selection panel show the warning again just before it is dropped.

## Sea conditions (`src/shared/sim/environment.ts`)

One modifier per day, chosen by the day's template. All three are functions of
simulation time only, so a recorded run replays exactly, and the water shader
draws the *same* formulas the physics uses.

| Sea | Physics | Strength (Gentle / Choppy / Rough) | What the player sees |
|---|---|---|---|
| Cross-current | A steady push on the hull one metre below the centre of mass (`CURRENT_LEVER`). The keel is pushed downstream and the deck heels down toward the side the water comes from, so cargo goes on the high (downstream) side | 250 / 350 / 450 N: a steady list of about 1.2 / 1.6 / 2° empty and about twice that loaded | Foam streaks along the heading, an arrow on the sea chip turned to the on-screen direction, the force and the weight-to-the-near-side/far-side advice in the briefing |
| Waves | Single crests (sech² profile, 1.4 m half-width, 3.5 m/s) reach the ferry at `firstAt` + n·`period` | 0.16 / 0.20 / 0.24 m every 13 / 12 / 11 s, first at 9 s: rolls a loaded ferry to about 6 / 8 / 9° | A "Wave incoming" banner with a count from 2.5 s before each crest (`WAVE_WARNING_SECONDS`) and a bell, then a thump, spray at the hull and a small camera shake |
| Slippery deck | Deck friction is replaced by a small value | 0.0018 / 0.0012 / 0.0008 | Rain, a glossy sheet on the deck, the slide angle in the briefing: a crate starts to slide at about 21 / 15 / 11° instead of 45° |

**Why the slippery friction values look tiny.** cannon-es's solver clamps each
friction *impulse* (N·s) to μ·m·g, which is a *force*. At a 1/60 s step that
makes the effective friction about 60 times what μ says. The dry deck's 0.85
therefore holds a crate past 45°, and the wet values above are what give
slide angles of 10–21°. They were found by measurement (`tools/tune.tune.ts`),
not by reading the coefficient.

Slippery decks stay controllable: the careful bot wins every slippery day it
was given (table below).

## Drop Anchor

Once per run, at any moment while the run is live, the player can drop the
anchor: an extra roll and pitch damping of 3000 N·m·s/rad (`ANCHOR.rollDamping`)
for 6 s. The damping opposes motion only, so it calms rocking but never rights
a ferry that is listing from a badly placed load: it holds no moment. Measured
on a 0.16–0.24 m crest, peak roll falls 40–45 % with three items aboard and
about 20–25 % when one off-centre item holds a list. It is deterministic: the
step it was dropped on is part of the action log (`{ action: 'anchor', step }`)
and replay applies it before that step's drop. The button shows ready, a
6-second meter, then used; the A key does the same.

## Daily challenges and practice sets

`src/shared/game/daily.ts`: nine curated templates (three per sea condition,
three difficulty levels), each with a name, a mission text, the personality
items it is built around and a sea. The seed picks the template and then the
rest of the manifest from the ten classic items, within the manifest limits (at
most two items over the "massive" weight class, 600 kg in total). A year of
days is checked for those limits, the featured items and the sea strengths in
`daily.test.ts`, and a sample week is checked as winnable by the careful bot
(`src/shared/game/careful.testkit.ts`).

**Solvability, measured** (`npm run tune`, "Daily templates": 120 days from
2026-12-01; the bot tries four variants of order, timing and anchor use):

| Template | Sea, level | Days | Won by the bot | Average stars of those wins |
|---|---|---|---|---|
| Crosscurrent Crossing | current, Choppy | 15 | 15 | 1.80 |
| Barrel Run | current, Gentle | 12 | 12 | 2.17 |
| Rogue Rollers | waves, Rough | 19 | 19 | 2.47 |
| Wet Deck | slippery, Choppy | 16 | 16 | 2.94 |
| Long Swell | waves, Gentle | 12 | 12 | 2.67 |
| Black Ice | slippery, Rough | 9 | 9 | 2.89 |
| Glass and Rain | slippery, Gentle | 17 | 17 | 3.00 |
| Swell Warning | waves, Choppy | 12 | 12 | 3.00 |
| **Riptide** | current, Rough | 8 | **6** | 1.33 |

Riptide (450 N, with the tall container and the ballast) is the one hard
template. On 2027-01-17 and 2027-02-04 four bot variants all failed, but a
200-variant search wins about 40 % of the time on each (81/200 and 85/200), so
those days can be won and are simply hard; no run on them reached three
stars. Three very heavy items against the strongest current is what makes
them hard. This is a difficulty decision for the owner (see the report), not
something changed here: the physics balance was left as it was.

`src/shared/game/practice.ts`: four fixed practice drills (calm, current,
waves, slippery) with their own ids (`p1-…`) so their best scores never mix
with a daily one.

## Determinism

What is guaranteed and tested:

- The daily challenge is a pure function of the UTC date and the generator
  version: FNV-1a hash of `ferry-tilt:<version>:<physics version>:<YYYY-MM-DD>`
  → mulberry32 → a template pick, the sea strength and a Fisher–Yates shuffle
  (`src/shared/game/daily.ts`). The id is `ft<version>-<date>` (today's:
  `ft2-2026-12-04`). A golden test pins the exact challenge for a fixed day, so
  a change to the generator, the cargo or `PHYSICS_VERSION` that would silently
  change what a day contains fails until the version is bumped.
- Every drop is recorded with the fixed step it happened on.
  `replayRun(cargoIds, actions, options, maxSteps)` treats the action log as
  untrusted. It first checks every entry (known item from this challenge, used
  once, finite coordinates, rotation 0–3, whole non-negative step, steps
  strictly increasing), then re-simulates, applying each drop on exactly its
  recorded step. It returns one of:

  | Status | Meaning | Carries measurements |
  |---|---|---|
  | `won` / `lost` | Every action applied and the run ended | yes |
  | `invalid` | The log is not a list; a malformed or illegal action; a drop outside the area a player could choose; actions left after the run ended; or the physics state became invalid | no |
  | `incomplete` | Every action applied, but the run is still waiting for a drop | no |
  | `step-budget-exhausted` | `maxSteps` (default 36 000, ten minutes) reached first | no |

  Only `won` and `lost` carry measurements, so code that scores a replay
  cannot be handed one of the others. A challenge never lists an item twice
  (`RunRules` refuses one that does), so a valid log has at most seven
  actions.
- In **one JavaScript engine**, the same drops give bit-identical body
  positions, rotations and measurements (`ferrySim.test.ts`,
  `runDriver.test.ts`). No wall-clock time, `Math.random` or frame rate
  enters the simulation.

What is **not** claimed:

- **Cross-device or cross-engine determinism.** iOS Safari (JavaScriptCore),
  Android Chrome and the Devvit server (V8 on Node) can return different
  last-bit results for `Math.sin`, `Math.atan2`, `Math.sqrt`-based
  normalisation and similar calls. The contact solver is chaotic, so a
  one-ulp difference can grow into a visibly different stack within seconds.
  A replay from an iPhone is not expected to match a server re-simulation
  exactly.

Plan for trustworthy scores (Day 2+, not built yet):

1. The client submits the raw drop list, not a score.
2. The server re-runs `replayRun` in Node and computes the score from its own
   measurements. That result is authoritative, so the leaderboard is
   consistent with itself even when it differs slightly from what the player
   saw.
3. If server and client outcomes differ (win vs loss), show the server result
   and log the pair for investigation. Measure how often this happens in the
   playtest before deciding whether a tolerance band or a deterministic math
   layer is needed.
4. **Open decision before building this:** the drop list has no end marker.
   After the last drop, replay keeps simulating until the run ends or the step
   budget runs out. So a truncated list that later loses looks the same as a
   real loss, and an idle list costs the full budget: measured 0.15 s (empty
   list) and 1.0 s (one item) for 36 000 steps on a desktop CPU; with seven
   items aboard it would be roughly 10 s (estimated from the measured
   per-step cost, not measured directly). A truncated list can never score, since a win
   needs every item dropped. Options: have the client submit the step its run
   ended on and require the replay to end exactly there, and/or cut the
   budget and rate-limit submissions. See
   [DAY1_DEEP_AUDIT.md](DAY1_DEEP_AUDIT.md).
