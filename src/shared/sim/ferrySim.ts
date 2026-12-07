import * as CANNON from 'cannon-es';
import {
  FERRY,
  RULES,
  SIM,
  WATER,
  type FerryParams,
  type RulesParams,
  type SimConstants,
  type WaterParams,
} from './config';
import { applyBuoyancy, makeHullSpec, makeSwell, type BuoyancyResult, type HullSpec, type WaterSurface } from './buoyancy';
import { ANCHOR, CALM, CURRENT_LEVER, withSea, type SeaCondition } from './environment';
import {
  CAPSULE_HALF,
  DOCK,
  FERRY_RADIUS,
  HELM,
  angleDiff,
  currentAt,
  dockFor,
  dockFrame,
  projectToRoute,
  stormWarning,
  withStorms,
  type Dock,
  type StormWarning,
  type VoyageSimConfig,
} from './voyage';
import { bottomOffset, footprint, getCargoDef, type CargoDef, type CargoId, type CollisionShape } from '../game/cargo';

/** Gap between the highest thing under a hanging item and the item's bottom, m. */
export const DROP_CLEARANCE = 1.1;
/** Minimum hang height of an item's bottom above the deck, m. */
export const MIN_DROP_HEIGHT = 1.4;
/** Velocity lost per second by cargo whose centre is under water (sinking drag). */
const CARGO_WATER_DRAG = 2.5;

export type SimOptions = {
  sim?: SimConstants;
  water?: WaterParams;
  ferry?: FerryParams;
  rules?: RulesParams;
  surface?: WaterSurface;
  /** The day's sea condition. Default: calm (the plain swell). */
  sea?: SeaCondition;
  /**
   * A river to sail. Without it the ferry stays moored at the origin (the
   * classic game). With it she is moored at Port A until `depart()`.
   */
  voyage?: VoyageSimConfig;
};

export type CargoBody = {
  /** Unique within one simulation, in spawn order (1-based). */
  uid: number;
  id: CargoId;
  def: CargoDef;
  body: CANNON.Body;
  quarterTurns: number;
  spawnStep: number;
  landedStep: number | null;
  lostStep: number | null;
  /** Step at which fragile cargo broke, or null. */
  brokenStep: number | null;
  splashed: boolean;
};

export type SimEvent =
  | { type: 'landed'; uid: number; cargoId: CargoId; step: number; impactSpeed: number; x: number; y: number; z: number }
  | { type: 'splash'; uid: number; cargoId: CargoId; step: number; speed: number; x: number; z: number }
  | { type: 'overboard'; uid: number; cargoId: CargoId; step: number }
  | { type: 'broken'; uid: number; cargoId: CargoId; step: number; impactSpeed: number; x: number; y: number; z: number }
  | { type: 'collision'; step: number; kind: HitKind; speed: number; damage: number; x: number; z: number };

/** What the ferry can run into. */
export type HitKind = 'rock' | 'pier' | 'island' | 'bank' | 'quay';

/** Where a voyage stands, for the rules, the HUD and the tests. */
export type VoyageStatus = {
  departed: boolean;
  departStep: number | null;
  /** Distance along the route, m, and as a share of its length (0..1). */
  s: number;
  progress: number;
  /** Offset from the centre line, m (positive to the right). */
  lateral: number;
  speed: number;
  steer: -1 | 0 | 1;
  brake: boolean;
  collisions: number;
  /** Hull integrity, 0..100. */
  hull: number;
  /** Metres sailed since departure. */
  distance: number;
  current: { fx: number; fz: number; strength: number };
  storm: StormWarning | null;
  dock: {
    /** Metres still to go to the stop point (negative once past it). */
    toGo: number;
    /** Sideways offset from the berth centre, m (positive to the right). */
    v: number;
    headingErrorDeg: number;
    speed: number;
    /** Berth held so far, 0..1. */
    hold: number;
    /** Everything is within the limits right now. */
    aligned: boolean;
    docked: boolean;
    /** How well she berthed, 0..1 (0 until docked). */
    quality: number;
  };
};

type VoyageState = {
  departStep: number | null;
  steer: -1 | 0 | 1;
  brake: boolean;
  rudder: number;
  /** Heading she holds while the helm is centred, radians. */
  holdHeading: number;
  collisions: number;
  hull: number;
  cooldown: number;
  distance: number;
  lastX: number;
  lastZ: number;
  holdSteps: number;
  qualitySum: number;
  qualityCount: number;
  docked: boolean;
  current: { fx: number; fz: number; strength: number };
};

/** First non-finite state value found. Once set, the simulation never steps again. */
export type SimFault = {
  /** Step index at which the invalid value was found. */
  step: number;
  /** 'ferry', or the uid of the cargo item that holds the invalid value. */
  body: 'ferry' | number;
  /** e.g. 'position.x', 'quaternion.w'. */
  field: string;
};

const UP = new CANNON.Vec3(0, 1, 0);
const FORWARD = new CANNON.Vec3(1, 0, 0);
const tmpA = new CANNON.Vec3();
const tmpB = new CANNON.Vec3();
const tmpF = new CANNON.Vec3();

const toVec = (t: readonly [number, number, number]) => new CANNON.Vec3(t[0], t[1], t[2]);

const xyzFault = (v: { x: number; y: number; z: number }, name: string): string | null =>
  !Number.isFinite(v.x) ? `${name}.x` : !Number.isFinite(v.y) ? `${name}.y` : !Number.isFinite(v.z) ? `${name}.z` : null;

/** Name of the first non-finite kinematic value of a body, or null if all are finite. */
const bodyFault = (b: CANNON.Body): string | null =>
  xyzFault(b.position, 'position') ??
  xyzFault(b.velocity, 'velocity') ??
  xyzFault(b.angularVelocity, 'angularVelocity') ??
  xyzFault(b.quaternion, 'quaternion') ??
  (Number.isFinite(b.quaternion.w) ? null : 'quaternion.w');

const makeShape = (shape: CollisionShape): CANNON.Shape => {
  switch (shape.kind) {
    case 'box':
      return new CANNON.Box(toVec(shape.halfExtents));
    case 'sphere':
      return new CANNON.Sphere(shape.radius);
    case 'cylinder':
      return new CANNON.Cylinder(shape.radius, shape.radius, shape.height, shape.segments);
  }
};

/**
 * The physical toy: one floating ferry plus the cargo dropped onto it.
 *
 * Pure simulation (no rendering, no DOM) so it runs identically in the
 * browser, in Node tests and, later, in a server-side replay.
 *
 * Call `step()` exactly once per fixed timestep. All time inside the
 * simulation is derived from the step counter, never from a wall clock.
 */
export class FerrySim {
  readonly world: CANNON.World;
  readonly ferry: CANNON.Body;
  readonly cargo: CargoBody[] = [];
  readonly hull: HullSpec;
  readonly simParams: SimConstants;
  readonly waterParams: WaterParams;
  readonly ferryParams: FerryParams;
  readonly rulesParams: RulesParams;
  readonly sea: SeaCondition;
  lastBuoyancy: BuoyancyResult | null = null;

  readonly #surface: WaterSurface;
  readonly #deckMaterial: CANNON.Material;
  #step = 0;
  #nextUid = 1;
  #events: SimEvent[] = [];
  #fault: SimFault | null = null;
  #anchorFrom: number | null = null;
  readonly voyage: VoyageSimConfig | null;
  readonly dock: Dock | null;
  readonly #voy: VoyageState;

  constructor(options: SimOptions = {}) {
    this.simParams = options.sim ?? SIM;
    this.waterParams = options.water ?? WATER;
    this.ferryParams = options.ferry ?? FERRY;
    this.rulesParams = options.rules ?? RULES;
    this.sea = options.sea ?? CALM;
    this.voyage = options.voyage ?? null;
    this.dock = this.voyage ? dockFor(this.voyage.route) : null;
    this.#voy = {
      departStep: null,
      steer: 0,
      brake: false,
      rudder: 0,
      holdHeading: 0,
      collisions: 0,
      hull: 100,
      cooldown: 0,
      distance: 0,
      lastX: 0,
      lastZ: 0,
      holdSteps: 0,
      qualitySum: 0,
      qualityCount: 0,
      docked: false,
      current: { fx: 0, fz: 0, strength: 0 },
    };
    this.#surface = withStorms(withSea(options.surface ?? makeSwell(this.waterParams), this.sea), this.voyage?.storms ?? []);
    this.hull = makeHullSpec(this.ferryParams);

    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, this.simParams.gravity, 0) });
    this.world.allowSleep = false;
    this.world.broadphase = new CANNON.NaiveBroadphase();
    const solver = this.world.solver;
    if (solver instanceof CANNON.GSSolver) solver.iterations = this.simParams.solverIterations;

    this.#deckMaterial = new CANNON.Material({
      friction: this.sea.kind === 'slippery' ? this.sea.deckFriction : this.ferryParams.friction,
      restitution: this.ferryParams.restitution,
    });
    this.ferry = this.#buildFerry();
    this.world.addBody(this.ferry);
  }

  get stepIndex(): number {
    return this.#step;
  }

  /** Simulation time in seconds, derived from the step counter. */
  get time(): number {
    return this.#step * this.simParams.dt;
  }

  surfaceAt(x: number, z: number): number {
    return this.#surface(x, z, this.time);
  }

  /** Steps the anchor holds once dropped. */
  get anchorSteps(): number {
    return Math.round(ANCHOR.seconds / this.simParams.dt);
  }

  /** Step at which the anchor was dropped, or null. */
  get anchorStep(): number | null {
    return this.#anchorFrom;
  }

  /** True while the anchor is damping the ferry's motion. */
  get anchorActive(): boolean {
    return this.#anchorFrom !== null && this.#step < this.#anchorFrom + this.anchorSteps;
  }

  /** Steps of anchor hold left (0 when not holding). */
  get anchorStepsLeft(): number {
    return this.anchorActive && this.#anchorFrom !== null ? this.#anchorFrom + this.anchorSteps - this.#step : 0;
  }

  /**
   * Drop the anchor from the next step on. Once per simulation; returns false
   * if it was already dropped. The rules decide when a player may do this.
   */
  dropAnchor(): boolean {
    if (this.#anchorFrom !== null) return false;
    this.#anchorFrom = this.#step;
    return true;
  }

  /** Set once any body's state becomes non-finite. The run built on this simulation is void. */
  get fault(): SimFault | null {
    return this.#fault;
  }

  /**
   * Advance the simulation by exactly one fixed step.
   *
   * Every body is checked before and after integration. A non-finite value is
   * terminal: it is recorded in `fault` and nothing is integrated, collided or
   * checked for overboard from then on, so NaN can never reach a measurement.
   */
  step(): void {
    if (this.#fault !== null || this.#detectFault()) return;
    const t = this.time;
    this.lastBuoyancy = applyBuoyancy(
      this.ferry,
      this.hull,
      this.waterParams,
      this.#surface,
      t,
      this.simParams.gravity
    );
    if (this.voyage) this.#applyVoyage(this.lastBuoyancy.submergedFraction);
    else this.#applyMooringAndDrag(this.lastBuoyancy.submergedFraction);
    this.#applySea(this.lastBuoyancy.submergedFraction);
    this.#applyCargoWaterDrag(t);
    const queued = this.#events.length;
    this.world.step(this.simParams.dt);
    this.#step++;
    if (this.#detectFault()) {
      // Contacts raised during a step that ended invalid are not published.
      this.#events.length = queued;
      return;
    }
    this.#checkCargo();
    if (this.voyage && this.#voy.departStep !== null) this.#afterVoyageStep();
  }

  /**
   * Cast off from Port A: from the next step the ferry sails. Once, and only on
   * a voyage; returns false otherwise.
   */
  depart(): boolean {
    if (!this.voyage || this.#voy.departStep !== null) return false;
    this.#voy.departStep = this.#step;
    this.#voy.holdHeading = this.#heading();
    this.#voy.lastX = this.ferry.position.x;
    this.#voy.lastZ = this.ferry.position.z;
    return true;
  }

  /** Set the helm for the following steps: steer -1 left, 0 straight, +1 right; brake slows her to a stop. */
  setHelm(steer: -1 | 0 | 1, brake: boolean): void {
    this.#voy.steer = steer;
    this.#voy.brake = brake;
  }

  /** Where the voyage stands, or null if this simulation has no river. */
  get voyageStatus(): VoyageStatus | null {
    const cfg = this.voyage;
    const dock = this.dock;
    if (!cfg || !dock) return null;
    const v = this.#voy;
    const p = this.ferry.position;
    const proj = projectToRoute(cfg.route, p.x, p.z);
    const fr = dockFrame(dock, p.x, p.z);
    const speed = Math.hypot(this.ferry.velocity.x, this.ferry.velocity.z);
    const headingErrorDeg = (Math.abs(angleDiff(this.#heading(), dock.heading)) * 180) / Math.PI;
    return {
      departed: v.departStep !== null,
      departStep: v.departStep,
      s: proj.s,
      progress: cfg.route.length > 0 ? Math.min(1, proj.s / cfg.route.length) : 0,
      lateral: proj.lateral,
      speed,
      steer: v.steer,
      brake: v.brake,
      collisions: v.collisions,
      hull: v.hull,
      distance: v.distance,
      current: { ...v.current },
      storm: stormWarning(cfg.storms, p.x, p.z),
      dock: {
        toGo: -DOCK.stopDistance - fr.u,
        v: fr.v,
        headingErrorDeg,
        speed,
        hold: Math.min(1, v.holdSteps / this.#holdNeeded()),
        aligned: this.#alignedNow(fr.u, fr.v, headingErrorDeg, speed),
        docked: v.docked,
        quality: v.docked && v.qualityCount > 0 ? v.qualitySum / v.qualityCount : 0,
      },
    };
  }

  /** Spawn an item at its standard hang height above (x, z). */
  spawnCargo(id: CargoId, x: number, z: number, quarterTurns: number): CargoBody {
    return this.spawnCargoAt(id, x, this.dropSpawnY(id, x, z, quarterTurns), z, quarterTurns);
  }

  /** Spawn an item with its centre of mass at an explicit position, at rest. */
  spawnCargoAt(id: CargoId, x: number, y: number, z: number, quarterTurns: number): CargoBody {
    const def = getCargoDef(id);
    const material = new CANNON.Material({ friction: def.friction, restitution: def.restitution });
    const body = new CANNON.Body({
      mass: def.mass,
      material,
      linearDamping: def.linearDamping,
      angularDamping: def.angularDamping,
      allowSleep: false,
    });
    const com = toVec(def.centerOfMass);
    // Shapes are added at identity orientation so cannon's AABB-based inertia
    // estimate is computed in the item's own frame.
    for (const shape of def.shapes) {
      body.addShape(makeShape(shape), toVec(shape.offset).vsub(com));
    }
    body.position.set(x, y, z);
    body.quaternion.setFromAxisAngle(UP, (quarterTurns * Math.PI) / 2);

    const item: CargoBody = {
      uid: this.#nextUid++,
      id,
      def,
      body,
      quarterTurns,
      spawnStep: this.#step,
      landedStep: null,
      lostStep: null,
      brokenStep: null,
      splashed: false,
    };
    // cannon-es raises 'collide' once per new contact between two bodies (not
    // every step they stay in contact), with the approach speed at that moment.
    body.addEventListener('collide', (e: { body: CANNON.Body; contact: CANNON.ContactEquation }) => {
      if (item.lostStep !== null) return;
      const impactSpeed = Math.abs(e.contact.getImpactVelocityAlongNormal());
      // The step being integrated right now completes as step #step + 1.
      const step = this.#step + 1;
      if (item.landedStep === null) {
        item.landedStep = step;
        this.#events.push({
          type: 'landed',
          uid: item.uid,
          cargoId: id,
          step,
          impactSpeed,
          x: body.position.x,
          y: body.position.y,
          z: body.position.z,
        });
      }
      // Fragile cargo breaks on any new contact harder than its limit. Resting
      // contacts raise no new event, so solver jitter cannot break it.
      if (def.breakSpeed !== undefined && item.brokenStep === null && impactSpeed > def.breakSpeed) {
        item.brokenStep = step;
        this.#events.push({
          type: 'broken',
          uid: item.uid,
          cargoId: id,
          step,
          impactSpeed,
          x: body.position.x,
          y: body.position.y,
          z: body.position.z,
        });
      }
    });

    this.world.addBody(body);
    this.cargo.push(item);
    return item;
  }

  /**
   * Centre-of-mass height at which an item hangs before release: a fixed
   * clearance above whatever is highest beneath its footprint (deck or cargo).
   * Derived from simulation state only, so replays reproduce it exactly.
   */
  dropSpawnY(id: CargoId, x: number, z: number, quarterTurns: number): number {
    const def = getCargoDef(id);
    const f = footprint(def, quarterTurns);
    const minX = x + f.minX;
    const maxX = x + f.maxX;
    const minZ = z + f.minZ;
    const maxZ = z + f.maxZ;

    let deckTop = -Infinity;
    for (const [px, pz] of [
      [minX, minZ],
      [minX, maxZ],
      [maxX, minZ],
      [maxX, maxZ],
    ] as const) {
      deckTop = Math.max(deckTop, this.#deckHeightAt(px, pz));
    }

    let top = deckTop;
    for (const c of this.cargo) {
      if (c.lostStep !== null) continue;
      c.body.updateAABB();
      const bb = c.body.aabb;
      const overlaps = bb.lowerBound.x < maxX && bb.upperBound.x > minX && bb.lowerBound.z < maxZ && bb.upperBound.z > minZ;
      if (overlaps) top = Math.max(top, bb.upperBound.y);
    }
    // Fragile cargo is lowered close before release; everything else hangs high.
    const bottom =
      def.hangClearance === undefined
        ? Math.max(top + DROP_CLEARANCE, deckTop + MIN_DROP_HEIGHT)
        : Math.max(top, deckTop) + def.hangClearance;
    return bottom + bottomOffset(def);
  }

  /** World height of the deck surface at the ferry's centre. */
  deckTopY(): number {
    return this.#deckHeightAt(this.ferry.position.x, this.ferry.position.z);
  }

  /** Unit normal of the deck (the ferry's local +Y) in world space. */
  deckNormal(): CANNON.Vec3 {
    return this.ferry.quaternion.vmult(UP);
  }

  /** Angle between the deck normal and world up, degrees. */
  tiltDeg(): number {
    const up = this.deckNormal();
    return (Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI;
  }

  /** Landed / lost / broken flags per spawned item, in spawn order. */
  cargoStatus(): Array<{ landed: boolean; lost: boolean; broken: boolean }> {
    return this.cargo.map((c) => ({ landed: c.landedStep !== null, lost: c.lostStep !== null, broken: c.brokenStep !== null }));
  }

  drainEvents(): SimEvent[] {
    const out = this.#events;
    this.#events = [];
    return out;
  }

  /** Full kinematic state, for determinism checks and replay comparison. */
  snapshot(): { step: number; bodies: number[][] } {
    const bodies = [this.ferry, ...this.cargo.map((c) => c.body)].map((b) => [
      b.position.x,
      b.position.y,
      b.position.z,
      b.quaternion.x,
      b.quaternion.y,
      b.quaternion.z,
      b.quaternion.w,
      b.velocity.x,
      b.velocity.y,
      b.velocity.z,
    ]);
    return { step: this.#step, bodies };
  }

  #buildFerry(): CANNON.Body {
    const p = this.ferryParams;
    const [hx, hy, hz] = p.halfExtents;
    const com = toVec(p.centerOfMass);
    const body = new CANNON.Body({
      mass: p.mass,
      material: this.#deckMaterial,
      linearDamping: p.linearDamping,
      angularDamping: p.angularDamping,
      allowSleep: false,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)), new CANNON.Vec3(0, 0, 0).vsub(com));
    if (p.rimHeight > 0) {
      const rh = p.rimHeight / 2;
      const rt = p.rimThickness / 2;
      const y = hy + rh;
      const longRim = new CANNON.Box(new CANNON.Vec3(hx, rh, rt));
      const shortRim = new CANNON.Box(new CANNON.Vec3(rt, rh, hz - p.rimThickness));
      body.addShape(longRim, new CANNON.Vec3(0, y, hz - rt).vsub(com));
      body.addShape(longRim, new CANNON.Vec3(0, y, -hz + rt).vsub(com));
      body.addShape(shortRim, new CANNON.Vec3(hx - rt, y, 0).vsub(com));
      body.addShape(shortRim, new CANNON.Vec3(-hx + rt, y, 0).vsub(com));
    }
    // Start at the unloaded equilibrium draft so the first frame is calm.
    const area = 4 * hx * hz;
    const draft = p.mass / (this.waterParams.density * area);
    body.position.set(0, -draft + hy + p.centerOfMass[1], 0);
    return body;
  }

  /** World y of the deck surface directly above/below world (x, z), ignoring curvature. */
  #deckHeightAt(x: number, z: number): number {
    const [, hy] = this.ferryParams.halfExtents;
    const [cx, cy, cz] = this.ferryParams.centerOfMass;
    // Deck plane: passes through the deck-top centre with normal n.
    this.ferry.pointToWorldFrame(new CANNON.Vec3(-cx, hy - cy, -cz), tmpA);
    const n = this.deckNormal();
    if (Math.abs(n.y) < 1e-3) return tmpA.y;
    return tmpA.y - (n.x * (x - tmpA.x) + n.z * (z - tmpA.z)) / n.y;
  }

  #detectFault(): boolean {
    const ferryField = bodyFault(this.ferry);
    if (ferryField !== null) {
      this.#fault = { step: this.#step, body: 'ferry', field: ferryField };
      return true;
    }
    for (const c of this.cargo) {
      const field = bodyFault(c.body);
      if (field !== null) {
        this.#fault = { step: this.#step, body: c.uid, field };
        return true;
      }
    }
    return false;
  }

  #applyMooringAndDrag(submergedFraction: number): void {
    const p = this.ferryParams;
    const w = this.waterParams;
    const b = this.ferry;
    const drag = w.hullDrag * submergedFraction;
    tmpF.set(
      -p.mooringStiffness * b.position.x - (p.mooringDamping + drag) * b.velocity.x,
      0,
      -p.mooringStiffness * b.position.z - (p.mooringDamping + drag) * b.velocity.z
    );
    b.applyForce(tmpF);

    // Yaw mooring: keep the ferry pointing along +X.
    b.quaternion.vmult(FORWARD, tmpB);
    const yaw = Math.atan2(-tmpB.z, tmpB.x);
    const angDrag = w.hullAngularDrag * submergedFraction;
    b.torque.x += -angDrag * b.angularVelocity.x;
    b.torque.y += -p.yawStiffness * yaw - (p.yawDamping + angDrag) * b.angularVelocity.y;
    b.torque.z += -angDrag * b.angularVelocity.z;
  }

  /** Current push and anchor damping. Calm seas with no anchor add nothing. */
  #applySea(submergedFraction: number): void {
    const b = this.ferry;
    if (this.sea.kind === 'current') {
      // The water pushes the submerged keel, below the centre of mass: a drift
      // (held by the mooring) plus a heeling torque. The keel is pushed
      // downstream and the deck heels down toward the side the water comes from.
      const f = this.sea.force * submergedFraction;
      tmpF.set(f * Math.cos(this.sea.heading), 0, f * Math.sin(this.sea.heading));
      tmpA.set(0, -CURRENT_LEVER, 0);
      b.quaternion.vmult(tmpA, tmpB);
      b.applyForce(tmpF, tmpB);
    }
    if (this.anchorActive) {
      b.torque.x -= ANCHOR.rollDamping * b.angularVelocity.x;
      b.torque.z -= ANCHOR.rollDamping * b.angularVelocity.z;
    }
  }

  /** Direction the bow points, radians in the water plane (right-handed toward +Z). */
  #heading(): number {
    this.ferry.quaternion.vmult(FORWARD, tmpB);
    return Math.atan2(tmpB.z, tmpB.x);
  }

  #holdNeeded(): number {
    return Math.round(DOCK.holdSeconds / this.simParams.dt);
  }

  #alignedNow(u: number, v: number, headingErrorDeg: number, speed: number): boolean {
    return (
      Math.abs(u + DOCK.stopDistance) <= DOCK.tolU &&
      Math.abs(v) <= DOCK.tolV &&
      headingErrorDeg <= DOCK.tolHeadingDeg &&
      speed <= DOCK.maxSpeed
    );
  }

  /** Throttle, rudder, keel and current while under way. Moored at Port A until she departs. */
  #applyVoyage(submergedFraction: number): void {
    const v = this.#voy;
    const cfg = this.voyage;
    const dock = this.dock;
    if (v.departStep === null || !cfg || !dock) {
      this.#applyMooringAndDrag(submergedFraction);
      return;
    }
    const b = this.ferry;
    const w = this.waterParams;
    const dt = this.simParams.dt;
    b.quaternion.vmult(FORWARD, tmpB);
    const n = Math.hypot(tmpB.x, tmpB.z);
    // Bow pointing straight up or down: she is past recovery and the rules end the run.
    if (n < 1e-6) return;
    const hx = tmpB.x / n;
    const hz = tmpB.z / n;
    const vf = b.velocity.x * hx + b.velocity.z * hz;
    const vl = b.velocity.x * -hz + b.velocity.z * hx;
    const wet = Math.min(1, submergedFraction * 2);

    // Rudder eases toward the helm, so steering never snaps.
    const swing = HELM.rudderRate * dt;
    v.rudder += Math.max(-swing, Math.min(swing, v.steer - v.rudder));
    const authority = HELM.authorityMin + (1 - HELM.authorityMin) * Math.min(1, Math.abs(vf) / HELM.cruiseSpeed);
    const yawRate = -b.angularVelocity.y;
    let yawTarget = v.rudder * HELM.yawRateMax * authority;
    const psi = Math.atan2(hz, hx);
    if (v.steer !== 0 || Math.abs(v.rudder) > 0.1) {
      v.holdHeading = psi;
    } else {
      const back = HELM.holdGain * angleDiff(v.holdHeading, psi);
      yawTarget += Math.max(-HELM.holdRateMax, Math.min(HELM.holdRateMax, back));
    }
    const yawTorque = Math.max(-HELM.yawTorqueMax, Math.min(HELM.yawTorqueMax, HELM.yawGain * (yawTarget - yawRate)));
    // World +Y torque swings the bow toward -Z (left), so a rightward torque is negative.
    b.torque.y += -yawTorque * wet;
    const angDrag = w.hullAngularDrag * submergedFraction;
    b.torque.x += -angDrag * b.angularVelocity.x;
    b.torque.z += -angDrag * b.angularVelocity.z;

    // Automatic throttle: cruise on open water, a slow approach in the harbour; the brake overrides it.
    const fr = dockFrame(dock, b.position.x, b.position.z);
    const toGo = -DOCK.stopDistance - fr.u;
    let target: number = HELM.cruiseSpeed;
    if (toGo < HELM.harborDistance) target = HELM.harborSpeed;
    if (v.brake) target = 0;
    const thrust = Math.max(-HELM.thrustBackMax, Math.min(HELM.thrustMax, HELM.thrustGain * (target - vf))) * wet;
    tmpF.set(hx * thrust, 0, hz * thrust);
    tmpA.set(HELM.thrustPoint[0], HELM.thrustPoint[1], HELM.thrustPoint[2]);
    b.quaternion.vmult(tmpA, tmpB);
    b.applyForce(tmpF, tmpB);
    // Hull resistance along the ferry, at the centre of mass.
    const along = -HELM.forwardDrag * submergedFraction * vf;
    tmpF.set(hx * along, 0, hz * along);
    b.applyForce(tmpF);
    // The keel resists sideways motion below the centre of mass: it turns her, and heels her.
    const side = -HELM.lateralDrag * wet * vl;
    tmpF.set(-hz * side, 0, hx * side);
    tmpA.set(0, -HELM.keelDepth, 0);
    b.quaternion.vmult(tmpA, tmpB);
    b.applyForce(tmpF, tmpB);

    // The river's current pushes the keel the same way.
    const proj = projectToRoute(cfg.route, b.position.x, b.position.z);
    const push = currentAt(cfg.currents, { s: proj.s, heading: proj.heading });
    v.current = push;
    if (push.strength > 0) {
      tmpF.set(push.fx * submergedFraction, 0, push.fz * submergedFraction);
      tmpA.set(0, -CURRENT_LEVER, 0);
      b.quaternion.vmult(tmpA, tmpB);
      b.applyForce(tmpF, tmpB);
    }
  }

  /** Banks, rocks and the quay, then the berth check. Runs after the step has moved the bodies. */
  #afterVoyageStep(): void {
    const cfg = this.voyage;
    const dock = this.dock;
    if (!cfg || !dock) return;
    const v = this.#voy;
    const b = this.ferry;
    if (v.cooldown > 0) v.cooldown--;

    const h = this.#heading();
    const hx = Math.cos(h);
    const hz = Math.sin(h);
    for (let pass = 0; pass < 2; pass++) {
      const ax = b.position.x + hx * CAPSULE_HALF;
      const az = b.position.z + hz * CAPSULE_HALF;
      const bx = b.position.x - hx * CAPSULE_HALF;
      const bz = b.position.z - hz * CAPSULE_HALF;
      let worst: { kind: HitKind; nx: number; nz: number; pen: number; px: number; pz: number } | null = null;
      const consider = (kind: HitKind, nx: number, nz: number, pen: number, px: number, pz: number) => {
        if (pen > 1e-4 && (worst === null || pen > worst.pen)) worst = { kind, nx, nz, pen, px, pz };
      };
      for (const o of cfg.obstacles) {
        // Nearest point of the ferry's spine to the obstacle's centre.
        const t = Math.max(0, Math.min(1, ((o.x - bx) * (ax - bx) + (o.z - bz) * (az - bz)) / (4 * CAPSULE_HALF * CAPSULE_HALF)));
        const cx = bx + (ax - bx) * t;
        const cz = bz + (az - bz) * t;
        const d = Math.hypot(cx - o.x, cz - o.z);
        if (d >= o.radius + FERRY_RADIUS) continue;
        const nx = d > 1e-9 ? (cx - o.x) / d : -hx;
        const nz = d > 1e-9 ? (cz - o.z) / d : -hz;
        consider(o.kind, nx, nz, o.radius + FERRY_RADIUS - d, cx - nx * FERRY_RADIUS, cz - nz * FERRY_RADIUS);
      }
      for (const [px, pz] of [
        [ax, az],
        [bx, bz],
      ] as const) {
        const proj = projectToRoute(cfg.route, px, pz);
        const over = Math.abs(proj.lateral) + FERRY_RADIUS - proj.halfWidth;
        if (over <= 0) continue;
        const side = proj.lateral >= 0 ? 1 : -1;
        consider('bank', Math.sin(proj.heading) * side, -Math.cos(proj.heading) * side, over, px - -Math.sin(proj.heading) * side * FERRY_RADIUS, pz - Math.cos(proj.heading) * side * FERRY_RADIUS);
      }
      const bow = dockFrame(dock, ax, az);
      if (Math.abs(bow.v) <= dock.halfWidth) {
        consider('quay', -Math.cos(dock.heading), -Math.sin(dock.heading), bow.u + FERRY_RADIUS, ax, az);
      }
      if (worst === null) break;
      this.#hit(worst);
    }

    // Distance sailed.
    v.distance += Math.hypot(b.position.x - v.lastX, b.position.z - v.lastZ);
    v.lastX = b.position.x;
    v.lastZ = b.position.z;

    // The berth: all of speed, line, heading and place, held together for a moment.
    if (!v.docked && v.hull > 0) {
      const fr = dockFrame(dock, b.position.x, b.position.z);
      const speed = Math.hypot(b.velocity.x, b.velocity.z);
      const headingErrorDeg = (Math.abs(angleDiff(h, dock.heading)) * 180) / Math.PI;
      if (this.#alignedNow(fr.u, fr.v, headingErrorDeg, speed)) {
        v.holdSteps++;
        v.qualitySum +=
          0.4 * (1 - Math.abs(fr.v) / DOCK.tolV) +
          0.3 * (1 - headingErrorDeg / DOCK.tolHeadingDeg) +
          0.2 * (1 - Math.abs(fr.u + DOCK.stopDistance) / DOCK.tolU) +
          0.1 * (1 - speed / DOCK.maxSpeed);
        v.qualityCount++;
        if (v.holdSteps >= this.#holdNeeded()) v.docked = true;
      } else {
        v.holdSteps = Math.max(0, v.holdSteps - 2);
      }
    }
  }

  /** Push the ferry out of what she hit, bounce her, and count a hard hit. */
  #hit(c: { kind: HitKind; nx: number; nz: number; pen: number; px: number; pz: number }): void {
    const v = this.#voy;
    const b = this.ferry;
    b.position.x += c.nx * c.pen;
    b.position.z += c.nz * c.pen;
    const vn = b.velocity.x * c.nx + b.velocity.z * c.nz;
    if (vn >= 0) return;
    const impact = -vn;
    const J = b.mass * (1 + HELM.restitution) * impact;
    tmpF.set(c.nx * J, 0, c.nz * J);
    tmpA.set(c.px - b.position.x, -HELM.hitDepth, c.pz - b.position.z);
    b.applyImpulse(tmpF, tmpA);
    const limit = c.kind === 'quay' ? DOCK.gentleSpeed : HELM.minImpact;
    if (impact < limit || v.cooldown > 0) return;
    const damage = Math.min(HELM.damageMax, Math.round(HELM.damageBase + HELM.damagePerMetre * impact));
    v.cooldown = Math.round(HELM.hitCooldown / this.simParams.dt);
    v.collisions++;
    v.hull = Math.max(0, v.hull - damage);
    this.#events.push({ type: 'collision', step: this.#step, kind: c.kind, speed: impact, damage, x: c.px, z: c.pz });
  }

  #applyCargoWaterDrag(t: number): void {
    const keep = Math.max(0, 1 - CARGO_WATER_DRAG * this.simParams.dt);
    for (const c of this.cargo) {
      const pos = c.body.position;
      if (pos.y < this.#surface(pos.x, pos.z, t)) {
        c.body.velocity.scale(keep, c.body.velocity);
        c.body.angularVelocity.scale(keep, c.body.angularVelocity);
      }
    }
  }

  #checkCargo(): void {
    const r = this.rulesParams;
    const fx = this.ferry.position.x;
    const fz = this.ferry.position.z;
    for (const c of this.cargo) {
      const pos = c.body.position;
      if (!c.splashed && pos.y < this.surfaceAt(pos.x, pos.z)) {
        c.splashed = true;
        this.#events.push({
          type: 'splash',
          uid: c.uid,
          cargoId: c.id,
          step: this.#step,
          speed: c.body.velocity.length(),
          x: pos.x,
          z: pos.z,
        });
      }
      if (c.lostStep !== null) continue;
      // Positions are finite here: step() faults before calling this otherwise.
      const far = Math.hypot(pos.x - fx, pos.z - fz) > r.overboardRadius;
      if (pos.y < r.overboardY || far) {
        c.lostStep = this.#step;
        this.#events.push({ type: 'overboard', uid: c.uid, cargoId: c.id, step: this.#step });
      }
    }
  }
}
