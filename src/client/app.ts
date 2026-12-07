import * as THREE from 'three';
import type * as CANNON from 'cannon-es';
import { showShareSheet, showToast } from '@devvit/web/client';
import { RunDriver } from '../shared/sim/runDriver';
import { FixedStepper } from '../shared/sim/fixedStep';
import { FERRY, RULES, SIM, WATER } from '../shared/sim/config';
import { angleDiff, routePoint } from '../shared/sim/voyage';
import { ANCHOR, headingVector, waveStatus, type SeaCondition } from '../shared/sim/environment';
import { getDailyChallenge, previousDateKey, simOptionsFor, type PlayableChallenge } from '../shared/game/daily';
import { getPracticeSet, PRACTICE_SETS } from '../shared/game/practice';
import { bottomOffset, footprint, getCargoDef, topOffset, type CargoId } from '../shared/game/cargo';
import { placementRect } from '../shared/game/placement';
import { scoreRun, type ScoreBreakdown } from '../shared/game/scoring';
import { parseAnchorRecord, parseDropRecord, type DropRecord, type RunMeasurements } from '../shared/game/rules';
import type { SimEvent, SimFault } from '../shared/sim/ferrySim';
import type { DailyInit } from './init/dailyInit';
import { Stage } from './render/stage';
import { Fx } from './render/fx';
import { AimPreview } from './render/preview';
import { buildAnchorLine, buildFerryMesh, buildWetDeck } from './render/ferryMesh';
import { buildCargoMesh } from './render/cargoMesh';
import { Hud, type AnchorState, type ManifestEntry, type UiState } from './hud/hud';
import { bestText, formatDateKey, Menus } from './hud/menus';
import { initNote, seaBrief, statusText, voyageNote, type SeaBrief } from './hud/briefing';
import { PlacementController, type PointerSample } from './input/placementController';
import { browserAudio, Sound } from './audio/sound';
import { dangerFor, isSliding, slipVelocity, type DangerLevel, type DeckItem } from './feedback/danger';
import { browserStorage, RunHistory, type DayRecord, type StoragePort } from './progress/history';
import { shareResult, shareText } from './share/share';
import { PauseGate, type PauseReason } from './pauseGate';
import {
  evaluateObjective,
  getDailyVoyage,
  getPracticeVoyage,
  hazardLabels,
  hazardMarkers,
  PRACTICE_VOYAGES,
  voyageSimOptions,
  type DailyVoyage,
  type HazardMarker,
  type PlayableVoyage,
} from '../shared/game/voyageDaily';
import { scoreVoyage, type VoyageScore } from '../shared/game/voyageScoring';
import { RiverScene } from './render/river';
import { HelmInput, type Helm } from './voyage/helmInput';
import { VoyageJournal, journalEntryFor } from './voyage/voyageJournal';
import { VoyageUi, type ResultView } from './voyage/voyageUi';
import { GhostFerry, gapText, ghostBrief } from './voyage/ghostFerry';
import { GhostStore } from './progress/ghostStore';
import { makeGhost, type GhostPose } from '../shared/game/ghost';
import { ContractWatch, evaluateContract } from '../shared/game/contract';
import { dockView, hudWarning, resultView, sheetView } from './voyage/voyageView';
import { voyageShareText } from './share/voyageShare';

type Interp = { prevP: THREE.Vector3; prevQ: THREE.Quaternion; currP: THREE.Vector3; currQ: THREE.Quaternion };
/** A finished run, recorded the moment it ends and shown once the reveal pause is over. */
type Finished = {
  m: RunMeasurements;
  score: ScoreBreakdown;
  history: { record: DayRecord; newBest: boolean };
  shareText: string;
};

/** A finished voyage: what it measured, how it scored, and what the result sheet shows. */
type VoyageFinished = {
  m: RunMeasurements;
  score: VoyageScore;
  history: { record: DayRecord; newBest: boolean };
  shareText: string;
  view: ResultView;
};

/** The challenge shape a voyage plays on: calm water (the river has its own hazards) and the same ferry. */
const challengeOf = (v: PlayableVoyage): PlayableChallenge => ({
  id: v.id,
  name: v.name,
  mission: v.mission,
  cargoIds: v.cargoIds,
  sea: { kind: 'calm' },
  difficulty: v.difficulty,
  ferry: FERRY,
  water: WATER,
});

/** What kind of run this is: today's official challenge, a practice drill, or a day played without the server's date. */
type Mode = 'daily' | 'practice' | 'offline';

/** What is being played: the challenge, where its scores are kept and how it is labelled. */
type Play = {
  mode: Mode;
  challenge: PlayableChallenge;
  history: RunHistory;
  /** The HUD brand line, e.g. "Day 4". */
  day: string;
  /** Heads the briefing and the result sheet. */
  stamp: string;
  /** The UTC day of a daily or offline run, for the share text. */
  dateKey: string | null;
  /** Set when this is a voyage down a river rather than a classic hold. */
  voyage: PlayableVoyage | null;
};

type Screen = 'home' | 'practice' | 'briefing' | 'journal' | 'run';

/** A recorded action log being replayed (debug only). */
type Script = { drops: DropRecord[]; anchorStep: number | null };

/** Height of the horizontal plane pointer drags are projected onto (deck at rest). */
const AIM_PLANE_Y = 0.5;
/** Pause before the result sheet after a loss, so the capsize can play out. */
const LOSS_REVEAL_MS = 1600;
/** Pause before the result sheet after a delivery, so the confetti is seen. */
const WIN_REVEAL_MS = 1400;
const KEY_NUDGE = 0.08;
/** Mass x impact speed (kg·m/s) above which a landing pushes a visible wake out from the hull. */
const WAKE_MOMENTUM = 120;
/** Keep the "Cargo sliding!" banner up this long after the last sliding frame, so it does not flicker. */
const SLIDE_HOLD_MS = 700;

export type DebugSnapshot = {
  dateKey: string;
  challengeSource: DailyInit['source'];
  mode: Mode;
  screen: Screen;
  challengeId: string;
  sea: SeaCondition['kind'];
  fault: SimFault | null;
  phase: string;
  started: boolean;
  paused: boolean;
  step: number;
  simTime: number;
  tiltDeg: number;
  cargo: number;
  selected: CargoId | null;
  quarterTurns: number;
  target: { x: number; z: number };
  fps: number;
  drawCalls: number;
  triangles: number;
  canvas: { cssWidth: number; cssHeight: number; bufferWidth: number; bufferHeight: number; pixelRatio: number };
  resultVisible: boolean;
  danger: DangerLevel;
  sliding: boolean;
  anchor: { step: number | null; active: boolean; stepsLeft: number };
  sound: { state: string; muted: boolean; played: number };
  history: DayRecord;
  measurements: RunMeasurements;
  /** The river run, or null for a classic challenge. */
  voyage: { id: string; phase: string; progress: number; s: number; speed: number; hull: number; collisions: number; departed: boolean; dockHold: number; toGo: number; chasing: boolean; lateral: number; headingErrorRad: number } | null;
  /** The day's contract and how close the ferry has come to its buoy, or null with no contract. */
  contract: { id: string; reached: boolean; nearest: number | null } | null;
  errors: string[];
};

/**
 * Ferry Tilt client. Owns the frame loop: a fixed-timestep physics stepper
 * feeding interpolated transforms to the renderer, plus input, menus and HUD
 * wiring. Every run is built from a PlayableChallenge and its sim options, so
 * the daily challenge, practice drills and replays all simulate the same way.
 */
export class FerryTiltApp {
  readonly #canvas: HTMLCanvasElement;
  readonly #stage: Stage;
  readonly #fx: Fx;
  readonly #preview = new AimPreview();
  readonly #hud: Hud;
  readonly #menus: Menus;
  readonly #stepper = new FixedStepper(SIM);
  readonly #ferryMesh: THREE.Group;
  readonly #wetDeck: THREE.Mesh;
  readonly #anchorLine: THREE.Group;
  readonly #cargoMeshes = new Map<number, THREE.Group>();
  readonly #interp = new Map<CANNON.Body, Interp>();
  readonly #controller: PlacementController;
  readonly #reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly #tmpRight = new THREE.Vector3();
  readonly #tmpBow = new THREE.Vector3();
  readonly #tmpQuat = new THREE.Quaternion();
  readonly #errors: string[] = [];
  /** How today was settled. Fixed for the life of the page: the daily challenge can never switch days. */
  readonly #daily: DailyInit;
  readonly #storage: StoragePort | null;
  readonly #sound: Sound;
  /** Today's run: the official daily challenge, or offline practice of it. */
  readonly #dailyPlay: Play;
  readonly #voyageUi: VoyageUi;
  readonly #ghostStore: GhostStore;
  readonly #ghost: GhostFerry;
  /** Watches the ferry for the day's Explorer contract (never reads or writes the simulation). */
  #contractWatch = new ContractWatch(null);
  readonly #helm = new HelmInput();
  readonly #journal: VoyageJournal;
  readonly #dailyVoyage: DailyVoyage;
  readonly #dailyVoyagePlay: Play;
  #river: RiverScene | null = null;
  #markers: HazardMarker[] = [];
  /** Which home Home goes to: the voyage (first) or the classic challenge. */
  #homeKind: 'voyage' | 'classic' = 'voyage';
  #vFinished: VoyageFinished | null = null;
  #vPhase: 'off' | 'loading' | 'ready' | 'sailing' = 'off';
  #lastWake = 0;
  #stormWarned = false;
  #wasAligned = false;
  #gloom = 0;
  /** Debug only: a helm held by automation instead of the keys and buttons. */
  #debugHelm: Helm | null = null;
  /** True once a debug hook has steered the current voyage: such a run is never recorded or shared. */
  #helmInjected = false;
  readonly #voyageOfficial: boolean;
  #stormRain = false;
  #play: Play;
  #screen: Screen = 'home';
  #briefFrom: 'home' | 'practice' = 'home';
  #driver: RunDriver;
  #seaBrief: SeaBrief;
  #seaKey = '';
  #quarterTurns = 0;
  #started = false;
  #hasDropped = false;
  #resultShown = false;
  #overAt: number | null = null;
  #announcedOverboard = false;
  #celebrated = false;
  #lastTick: number | null = null;
  #slidingUntil = 0;
  #sliding = false;
  #dangerLevel: DangerLevel = 'calm';
  /** The first item to go overboard this run (the one that ended it, if any did). */
  #lostId: CargoId | null = null;
  /** Fragile items that broke this run: their meshes are replaced by shards. */
  readonly #broken = new Set<number>();
  #nearMissesSeen = 0;
  /** Arrival time of the next wave crest, to notice when one passes. */
  #waveArrival: number | null = null;
  #warnedArrival: number | null = null;
  #finished: Finished | null = null;
  /** Debug only: recorded actions to apply at their exact steps (see debugActions().play). */
  #script: Script | null = null;
  #running = false;
  readonly #pause = new PauseGate();
  #raf = 0;
  #last = 0;
  #fps = 60;

  /** Build the game for a resolved day. Callers must wait for initialization first. */
  constructor(canvas: HTMLCanvasElement, daily: DailyInit) {
    const today = daily.challenge;
    this.#canvas = canvas;
    this.#daily = daily;
    this.#storage = browserStorage();
    this.#sound = new Sound(browserAudio, this.#storage);
    const date = formatDateKey(today.dateKey);
    this.#dailyPlay =
      daily.source === 'server'
        ? {
            mode: 'daily',
            challenge: today,
            history: RunHistory.daily(today, this.#storage),
            day: `Classic · Day ${today.dayNumber}`,
            stamp: `Daily challenge · Day ${today.dayNumber} · ${date}`,
            dateKey: today.dateKey,
            voyage: null,
          }
        : {
            mode: 'offline',
            challenge: today,
            history: RunHistory.offline(today, this.#storage),
            day: 'Classic · offline',
            stamp: `Offline practice · ${date}`,
            dateKey: today.dateKey,
            voyage: null,
          };
    this.#journal = new VoyageJournal(this.#storage);
    const voyage = getDailyVoyage(today.dateKey);
    this.#dailyVoyage = voyage;
    // The voyage is official only when the server named exactly this river; otherwise it is an offline voyage.
    this.#voyageOfficial = daily.source === 'server' && daily.voyageOfficial;
    this.#dailyVoyagePlay = this.#voyageOfficial
        ? {
            mode: 'daily',
            challenge: challengeOf(voyage),
            history: RunHistory.voyageDaily(voyage, this.#storage),
            day: `Voyage · Day ${voyage.dayNumber}`,
            stamp: `Daily voyage · Day ${voyage.dayNumber} · ${date}`,
            dateKey: voyage.dateKey,
            voyage,
          }
        : {
            mode: 'offline',
            challenge: challengeOf(voyage),
            history: RunHistory.voyageOffline(voyage, this.#storage),
            day: 'Voyage · offline',
            stamp: `Offline voyage · ${date}`,
            dateKey: voyage.dateKey,
            voyage,
          };
    this.#play = this.#dailyPlay;
    this.#seaBrief = seaBrief(today.sea);

    this.#stage = new Stage(canvas, today.water);
    this.#fx = new Fx(this.#stage.scene);
    this.#stage.scene.add(this.#preview.group);
    // Every challenge sails the same ferry, so its mesh is built once.
    this.#ferryMesh = buildFerryMesh(today.ferry);
    this.#wetDeck = buildWetDeck(today.ferry);
    this.#anchorLine = buildAnchorLine(today.ferry);
    this.#ferryMesh.add(this.#wetDeck, this.#anchorLine);
    this.#stage.scene.add(this.#ferryMesh);
    this.#ghostStore = new GhostStore(this.#storage);
    this.#ghost = new GhostFerry(this.#stage.scene, today.ferry, this.#ghostStore);

    this.#driver = this.#newDriver();
    this.#controller = new PlacementController(
      (x, y) => this.#stage.projectToPlane(x, y, AIM_PLANE_Y),
      this.#currentRect()
    );

    this.#hud = new Hud({
      onSelect: (id) => this.#select(id),
      onDrop: () => this.#drop(),
      onRotate: () => this.#rotate(),
      onStart: () => this.#begin(),
      onAgain: () => this.#begin(),
      onRestart: () => this.#begin(),
      onMute: (muted) => {
        this.#sound.setMuted(muted);
        this.#hud.setMuted(muted);
      },
      onAnchor: () => this.#dropAnchor(),
      onBriefBack: () => (this.#briefFrom === 'practice' ? this.#openPractice() : this.#openHome()),
      onShare: () => {
        this.#share().catch((error: unknown) => this.recordError(`share: ${String(error)}`));
      },
      onPractice: () => this.#openPractice(),
      onHome: () => this.#openHome(),
      onPause: () => this.#userPause(),
      onResume: () => this.#userResume(),
      onPauseRestart: () => this.#begin(),
      onPauseHome: () => this.#openHome(),
    });
    this.#voyageUi = new VoyageUi({
      onPlay: () => this.#begin(),
      onPractice: () => this.#openVoyagePractice(),
      onClassic: () => this.#openClassicHome(),
      onJournal: () => this.#openJournal(),
      onPickPractice: (id) => void this.#pickVoyagePractice(id),
      onHome: () => (this.#screen === 'briefing' && this.#play.mode === 'practice' && this.#play.voyage ? this.#openVoyagePractice() : this.#openHome()),
      onCastOff: () => this.#castOff(),
      onAgain: () => this.#begin(),
      onShare: () => {
        this.#share().catch((error: unknown) => this.recordError(`share: ${String(error)}`));
      },
      onGhostToggle: () => {
        this.#ghost.setVisible(!this.#ghost.visible());
        this.#voyageUi.setGhost({ available: this.#ghost.has(), on: this.#ghost.visible(), gap: null });
      },
      onHelmPress: (button, id) => {
        if (!this.#pause.paused) this.#helm.press(button, id);
      },
      onHelmRelease: (id) => this.#helm.release(id),
    });
    this.#menus = new Menus({
      onVoyage: () => this.#openVoyageHome(),
      onPlayDaily: () => {
        this.#usePlay(this.#dailyPlay);
        this.#openBriefing('home');
      },
      onOpenPractice: () => this.#openPractice(),
      onPickPractice: (id) => this.#pickPractice(id),
      onHome: () => this.#openClassicHome(),
    });
    this.#hud.setMuted(this.#sound.muted);
    this.#bindInput();
    this.#bindLifecycle();
    this.#openHome();
  }

  start(): void {
    this.#running = true;
    this.#last = performance.now();
    this.#raf = requestAnimationFrame(this.#frame);
  }

  debugSnapshot(): DebugSnapshot {
    const r = this.#stage.renderer;
    const size = new THREE.Vector2();
    r.getDrawingBufferSize(size);
    const sim = this.#driver.sim;
    return {
      dateKey: this.#daily.challenge.dateKey,
      challengeSource: this.#daily.source,
      mode: this.#play.mode,
      screen: this.#screen,
      challengeId: this.#play.challenge.id,
      sea: this.#play.challenge.sea.kind,
      fault: sim.fault,
      phase: this.#driver.rules.phase,
      started: this.#started,
      paused: this.#pause.paused,
      step: sim.stepIndex,
      simTime: sim.time,
      tiltDeg: sim.tiltDeg(),
      cargo: sim.cargo.length,
      selected: this.#driver.rules.selected,
      quarterTurns: this.#quarterTurns,
      target: this.#controller.target,
      fps: this.#fps,
      drawCalls: r.info.render.calls,
      triangles: r.info.render.triangles,
      canvas: {
        cssWidth: this.#canvas.clientWidth,
        cssHeight: this.#canvas.clientHeight,
        bufferWidth: size.x,
        bufferHeight: size.y,
        pixelRatio: r.getPixelRatio(),
      },
      resultVisible: this.#resultShown,
      danger: this.#dangerLevel,
      sliding: this.#sliding,
      anchor: { step: this.#driver.rules.anchorStep, active: sim.anchorActive, stepsLeft: sim.anchorStepsLeft },
      sound: { state: this.#sound.state, muted: this.#sound.muted, played: this.#sound.played },
      history: this.#play.history.record,
      measurements: this.#driver.rules.measurements(),
      voyage: this.#voyageSnapshot(),
      contract: this.#contractSnapshot(),
      errors: [...this.#errors],
    };
  }

  /** Test/automation hooks (exposed only with ?debug=1). */
  debugActions() {
    return {
      start: () => this.#begin(),
      aim: (x: number, z: number) => this.#controller.setTarget(x, z),
      select: (id: CargoId) => this.#select(id),
      rotate: () => this.#rotate(),
      drop: () => this.#drop(),
      anchor: () => this.#dropAnchor(),
      home: () => this.#openHome(),
      /** The daily voyage's home sheet. */
      voyage: () => this.#openVoyageHome(),
      /** Open the briefing for a practice voyage. False for an unknown id. */
      voyagePractice: (id: string): boolean => this.#pickVoyagePractice(id),
      /** Cast off (voyage only, once everything is loaded). */
      castOff: () => this.#castOff(),
      /** Hold the helm as a player would; null lets go. */
      helm: (steer: -1 | 0 | 1 | null, brake = false) => {
        this.#debugHelm = steer === null ? null : { steer, brake };
      },
      /**
       * Step the simulation without drawing, as the frame loop would (headless
       * browsers draw too slowly to sail a whole river). `pilot` may set the
       * helm before every step from the voyage snapshot.
       */
      advance: (seconds: number, pilot?: (v: NonNullable<DebugSnapshot['voyage']>) => Helm): void => {
        const steps = Math.min(36000, Math.max(0, Math.floor(seconds / SIM.dt)));
        for (let i = 0; i < steps && this.#started && !this.#driver.rules.isOver; i++) {
          const v = pilot ? this.#voyageSnapshot() : null;
          if (pilot && v) this.#debugHelm = pilot(v);
          this.#applyHelm();
          this.#snapshotPrev();
          const wasOver = this.#driver.rules.isOver;
          this.#driver.step();
          this.#watchRun(wasOver);
          if (this.#driver.sim.fault === null) this.#snapshotCurr();
          this.#handleEvents(this.#driver.sim.drainEvents());
        }
      },
      practiceMenu: () => this.#openPractice(),
      /** Open the briefing for a practice set. False for an unknown id. */
      practice: (id: string): boolean => this.#pickPractice(id),
      /** Open today's briefing. */
      daily: () => {
        this.#usePlay(this.#dailyPlay);
        this.#openBriefing('home');
      },
      /**
       * Restart the current challenge and apply a recorded action log
       * (rules.actionLog(): drops, plus at most one anchor record) at its
       * exact simulation steps, so a headless run can be watched step for
       * step. Returns false, and changes nothing, unless every record is well
       * formed, the drops name different items from this challenge, and each
       * drop comes at a later step than the one before (as a recorded log
       * does). An action the run then refuses stops the replay and is listed
       * in snapshot().errors.
       */
      play: (log: unknown): boolean => {
        if (!Array.isArray(log)) return false;
        const entries: readonly unknown[] = log;
        const drops: DropRecord[] = [];
        let anchorStep: number | null = null;
        for (const raw of entries) {
          const anchor = parseAnchorRecord(raw);
          if (anchor) {
            if (anchorStep !== null) return false;
            anchorStep = anchor.step;
            continue;
          }
          const drop = parseDropRecord(raw);
          if (!drop) return false;
          drops.push(drop);
        }
        const ids = this.#play.challenge.cargoIds;
        if (!drops.every((r) => ids.includes(r.cargoId))) return false;
        if (new Set(drops.map((r) => r.cargoId)).size !== drops.length) return false;
        for (let i = 1; i < drops.length; i++) {
          const prev = drops[i - 1];
          const cur = drops[i];
          if (!prev || !cur || cur.step <= prev.step) return false;
        }
        this.#begin();
        this.#script = { drops, anchorStep };
        return true;
      },
    };
  }

  recordError(message: string): void {
    this.#errors.push(message);
  }

  // ---------------------------------------------------------------- loop

  #frame = (now: number): void => {
    if (!this.#running || this.#pause.paused) return;
    this.#raf = requestAnimationFrame(this.#frame);
    const frameSeconds = Math.min(0.25, Math.max(0, (now - this.#last) / 1000));
    this.#last = now;
    if (frameSeconds > 0) this.#fps += (1 / frameSeconds - this.#fps) * 0.05;

    const { alpha } = this.#stepper.advance(frameSeconds, () => {
      this.#applyScript();
      this.#applyHelm();
      this.#snapshotPrev();
      const wasOver = this.#driver.rules.isOver;
      this.#driver.step();
      this.#watchRun(wasOver);
      // A faulted simulation holds non-finite values: keep the last valid pose on screen.
      if (this.#driver.sim.fault === null) this.#snapshotCurr();
      this.#handleEvents(this.#driver.sim.drainEvents());
    });

    this.#syncMeshes(alpha);
    this.#syncVoyageView(frameSeconds, alpha);
    this.#updateAim();
    this.#updateHud(now);
    this.#fx.update(frameSeconds);
    this.#stage.render(frameSeconds, this.#driver.sim.time + alpha * SIM.dt);
  };

  /** Apply scripted actions due on this step, exactly as replayRun would: the anchor first, then a drop. */
  #applyScript(): void {
    const script = this.#script;
    if (!script) return;
    const step = this.#driver.sim.stepIndex;
    if (script.anchorStep === step) {
      script.anchorStep = null;
      if (!this.#dropAnchor()) {
        this.#errors.push(`play(): the anchor at step ${step} was refused; replay stopped`);
        this.#script = null;
        return;
      }
    }
    const next = script.drops[0];
    if (!next || next.step !== step) return;
    script.drops.shift();
    if (this.#driver.rules.select(next.cargoId)) {
      this.#quarterTurns = next.quarterTurns;
      this.#controller.setBounds(this.#currentRect());
      this.#controller.setTarget(next.x, next.z);
      if (this.#drop()) return;
    }
    // The log does not fit this run (an item still falling, or the run over):
    // stop rather than skip a drop silently and play a different run.
    this.#errors.push(`play(): the ${next.cargoId} drop at step ${next.step} was refused; replay stopped`);
    this.#script = null;
  }

  #snapshotPrev(): void {
    for (const s of this.#interp.values()) {
      s.prevP.copy(s.currP);
      s.prevQ.copy(s.currQ);
    }
  }

  #snapshotCurr(): void {
    for (const [body, s] of this.#interp) {
      s.currP.set(body.position.x, body.position.y, body.position.z);
      s.currQ.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    }
  }

  #track(body: CANNON.Body): void {
    const p = new THREE.Vector3(body.position.x, body.position.y, body.position.z);
    const q = new THREE.Quaternion(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    this.#interp.set(body, { prevP: p.clone(), prevQ: q.clone(), currP: p, currQ: q });
  }

  #syncMeshes(alpha: number): void {
    const apply = (body: CANNON.Body, obj: THREE.Object3D) => {
      const s = this.#interp.get(body);
      if (!s) return;
      obj.position.lerpVectors(s.prevP, s.currP, alpha);
      obj.quaternion.slerpQuaternions(s.prevQ, s.currQ, alpha);
    };
    apply(this.#driver.sim.ferry, this.#ferryMesh);
    for (const c of this.#driver.sim.cargo) {
      const mesh = this.#cargoMeshes.get(c.uid);
      if (!mesh) continue;
      apply(c.body, mesh);
      mesh.visible = !this.#broken.has(c.uid) && mesh.position.y > -3;
    }
    this.#anchorLine.visible = this.#driver.sim.anchorActive;
  }

  #handleEvents(events: SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'landed') {
        const def = getCargoDef(e.cargoId);
        const strength = (e.impactSpeed * Math.sqrt(def.mass)) / 6;
        this.#fx.puff(e.x, e.y - bottomOffset(def), e.z, strength);
        this.#sound.impact(def.mass, e.impactSpeed);
        const momentum = def.mass * e.impactSpeed;
        if (momentum > WAKE_MOMENTUM) {
          const f = this.#driver.sim.ferry.position;
          this.#fx.wake(f.x, this.#driver.sim.surfaceAt(f.x, f.z), f.z, momentum / 900);
        }
        if (!this.#reducedMotion) this.#stage.shake(Math.min(0.22, momentum / 3600));
      } else if (e.type === 'splash') {
        this.#fx.splash(e.x, this.#driver.sim.surfaceAt(e.x, e.z), e.z, e.speed);
        this.#sound.splash(e.speed);
        if (!this.#reducedMotion) this.#stage.shake(0.06);
      } else if (e.type === 'broken') {
        this.#broken.add(e.uid);
        this.#fx.shatter(e.x, e.y, e.z);
        this.#sound.shatter();
        this.#hud.toast(`${getCargoDef(e.cargoId).name} smashed!`, 1800, 'alert');
        if (!this.#reducedMotion) this.#stage.shake(0.08);
      } else if (e.type === 'collision') {
        this.#fx.splash(e.x, this.#driver.sim.surfaceAt(e.x, e.z), e.z, 3 + e.speed * 2);
        this.#sound.impact(380, Math.max(2, e.speed * 2));
        if (!this.#reducedMotion) this.#stage.shake(Math.min(0.3, 0.08 + e.speed * 0.05));
        this.#hud.toast(e.kind === 'quay' ? 'Bumped the quay!' : e.kind === 'bank' ? 'Hit the bank!' : 'Hit a rock!', 1200, 'alert');
      } else if (e.type === 'overboard') {
        this.#lostId ??= e.cargoId;
        // The first item lost ends the run as an overboard; say which one
        // straight away. Cargo falling off a capsizing ferry is not news.
        if (!this.#announcedOverboard && this.#driver.rules.measurements().reason === 'overboard') {
          this.#announcedOverboard = true;
          this.#hud.announceOverboard(e.cargoId);
          this.#sound.overboard();
        }
      }
    }
  }

  // ---------------------------------------------------------------- aim

  #canAim(): boolean {
    return this.#started && this.#driver.rules.phase === 'aiming';
  }

  #currentRect() {
    const id = this.#driver.rules.selected;
    if (!id) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
    return placementRect(getCargoDef(id), this.#quarterTurns, this.#driver.sim.ferryParams);
  }

  #updateAim(): void {
    const aiming = this.#canAim();
    this.#controller.setEnabled(aiming);
    const id = this.#driver.rules.selected;
    this.#preview.visible = aiming && id !== null;
    if (!aiming || !id) return;
    this.#preview.setItem(id);
    const def = getCargoDef(id);
    const { x, z } = this.#controller.target;
    const y = this.#driver.sim.dropSpawnY(id, x, z, this.#quarterTurns);
    const targets: THREE.Object3D[] = [this.#ferryMesh, ...this.#cargoMeshes.values()];
    this.#preview.update(x, y, z, this.#quarterTurns, topOffset(def), bottomOffset(def), footprint(def, this.#quarterTurns), targets);
  }

  #select(id: CargoId): void {
    if (this.#pause.paused || !this.#driver.rules.select(id)) return;
    this.#controller.setBounds(this.#currentRect());
    this.#sound.select();
  }

  #rotate(): void {
    if (!this.#canAim() || this.#pause.paused) return;
    this.#quarterTurns = (this.#quarterTurns + 1) % 4;
    this.#controller.setBounds(this.#currentRect());
    this.#sound.rotate();
  }

  /** Release the selected item. True if it was dropped. */
  #drop(): boolean {
    // A paused game takes no input: the sheet covers the buttons, and a key must not reach the simulation either.
    if (!this.#started || this.#driver.rules.isOver || this.#pause.paused) return false;
    if (this.#driver.rules.phase !== 'aiming') {
      this.#hud.toast('Wait for it to land');
      return false;
    }
    const { x, z } = this.#controller.target;
    const record = this.#driver.drop(x, z, this.#quarterTurns);
    if (!record) return false;
    const item = this.#driver.sim.cargo[this.#driver.sim.cargo.length - 1];
    if (!item) return false;
    const mesh = buildCargoMesh(item.id);
    this.#stage.scene.add(mesh);
    this.#cargoMeshes.set(item.uid, mesh);
    this.#track(item.body);
    this.#hasDropped = true;
    this.#sound.release();
    // Next item keeps the same aim; re-clamp for its footprint.
    this.#controller.setBounds(this.#currentRect());
    return true;
  }

  /** Drop Anchor: once per run, while the run is live. True if it was dropped. */
  #dropAnchor(): boolean {
    if (!this.#started || this.#pause.paused) return false;
    if (!this.#driver.anchor()) return false;
    this.#sound.anchor();
    const bow = this.#tmpBow
      .set(this.#driver.sim.ferryParams.halfExtents[0] + 0.9, 0, 0)
      .applyQuaternion(this.#ferryMesh.quaternion)
      .add(this.#ferryMesh.position);
    this.#fx.splash(bow.x, this.#driver.sim.surfaceAt(bow.x, bow.z), bow.z, 4);
    this.#hud.toast(`Anchor down: steadier for ${ANCHOR.seconds} s`, 1600);
    return true;
  }

  // ---------------------------------------------------------------- screens

  /** Switch to a challenge and leave it idle (floating, no run), ready to brief. */
  #usePlay(play: Play): void {
    this.#play = play;
    const sea = play.challenge.sea;
    this.#hud.setChallenge(play.challenge, { day: play.day, stamp: play.stamp });
    this.#applyVoyageScene(play.voyage);
    this.#stage.setSea(sea);
    this.#wetDeck.visible = sea.kind === 'slippery';
    // Rain is ambient motion: left out when the player asks for less motion.
    this.#fx.setRain(sea.kind === 'slippery' && !this.#reducedMotion);
    this.#seaBrief = seaBrief(sea);
    this.#seaKey = '';
    this.#idle();
  }

  /** Stop any run: a fresh, empty ferry floats behind the menus. */
  #idle(): void {
    this.#endUserPause();
    this.#voyageUi.hideSheets();
    this.#voyageUi.setPhase('off');
    this.#vPhase = 'off';
    this.#helm.reset();
    this.#vFinished = null;
    this.#helmInjected = false;
    this.#ghost.clear();
    this.#script = null;
    this.#started = false;
    this.#driver = this.#newDriver();
    this.#resetRunState();
    this.#resetRunVisuals();
    this.#hud.hideStart();
    this.#hud.hideResult();
    this.#hud.clearToast();
    this.#hud.showHint(false);
    this.#hud.setControlsEnabled(false);
  }

  #openHome(): void {
    if (this.#homeKind === 'voyage') this.#openVoyageHome();
    else this.#openClassicHome();
  }

  #openClassicHome(): void {
    this.#homeKind = 'classic';
    this.#usePlay(this.#dailyPlay);
    this.#screen = 'home';
    this.#menus.showHome({
      challenge: this.#daily.challenge,
      note: initNote(this.#daily),
      record: this.#dailyPlay.history.record,
      yesterday: this.#yesterday(),
    });
  }

  #openPractice(): void {
    this.#idle();
    this.#screen = 'practice';
    this.#menus.showPractice(PRACTICE_SETS.map((set) => ({ set, record: RunHistory.practice(set.id, this.#storage).record })));
  }

  #pickPractice(id: string): boolean {
    const set = getPracticeSet(id);
    if (!set) return false;
    this.#usePlay({
      mode: 'practice',
      challenge: set,
      history: RunHistory.practice(set.id, this.#storage),
      day: 'Classic practice',
      stamp: `Practice · ${set.difficulty.label}`,
      dateKey: null,
      voyage: null,
    });
    this.#openBriefing('practice');
    return true;
  }

  #openBriefing(from: 'home' | 'practice'): void {
    this.#briefFrom = from;
    this.#screen = 'briefing';
    this.#menus.hide();
    this.#hud.showBriefing(this.#play.mode === 'offline' ? initNote(this.#daily) : null);
  }

  /** Yesterday's daily result on this device. Only for the official day: an offline date may be wrong. */
  #yesterday(): { name: string; record: DayRecord } | null {
    if (this.#daily.source !== 'server') return null;
    const previous = getDailyChallenge(previousDateKey(this.#daily.challenge.dateKey));
    const record = RunHistory.previous(this.#storage, previous);
    return record && record.attempts > 0 ? { name: previous.name, record } : null;
  }

  /** Share the finished run: Reddit's share sheet, else the clipboard, else text on screen. */
  async #share(): Promise<void> {
    const vf = this.#vFinished;
    if (vf && this.#play.voyage) {
      if (!this.#resultShown) return;
      if (vf.m.reason === 'invalid') {
        this.#hud.toast('A void run has no result to share.');
        return;
      }
      const board: Clipboard | undefined = 'clipboard' in navigator ? navigator.clipboard : undefined;
      const sent = await shareResult(vf.shareText, {
        shareSheet: (opts) => showShareSheet(opts),
        clipboard: board ? (text) => board.writeText(text) : null,
        toast: (text) => showToast(text),
      });
      if (this.#vFinished === vf && this.#resultShown) this.#voyageUi.setShareOutcome(sent);
      return;
    }
    const f = this.#finished;
    if (!f || !this.#resultShown) return;
    if (f.m.reason === 'invalid') {
      this.#hud.toast('A void run has no result to share.');
      return;
    }
    const clipboard: Clipboard | undefined = 'clipboard' in navigator ? navigator.clipboard : undefined;
    const outcome = await shareResult(f.shareText, {
      shareSheet: (opts) => showShareSheet(opts),
      clipboard: clipboard ? (text) => clipboard.writeText(text) : null,
      toast: (text) => showToast(text),
    });
    // The player may have moved on while the share sheet was open.
    if (this.#finished === f && this.#resultShown) this.#hud.setShareOutcome(outcome);
  }

  // ---------------------------------------------------------------- run lifecycle

  #newDriver(): RunDriver {
    const voyage = this.#play.voyage;
    return new RunDriver(this.#play.challenge.cargoIds, voyage ? voyageSimOptions(voyage) : simOptionsFor(this.#play.challenge));
  }

  #begin(): void {
    // Play / Play again live in a sheet that is about to hide; keep keyboard
    // focus on the game instead of letting it fall back to the page.
    const focusInSheet = this.#hud.sheetHasFocus() || this.#menus.hasFocus() || this.#voyageUi.hasFocus();
    this.#endUserPause();
    this.#voyageUi.hideSheets();
    this.#helm.reset();
    this.#vFinished = null;
    this.#helmInjected = false;
    this.#stage.setChase(false);
    this.#script = null;
    this.#driver = this.#newDriver();
    this.#started = true;
    this.#screen = 'run';
    this.#resetRunState();
    this.#resetRunVisuals();
    this.#controller.setTarget(0, 0);
    this.#menus.hide();
    this.#hud.hideStart();
    this.#hud.hideResult();
    this.#hud.clearToast();
    this.#hud.showHint(!this.#hasDropped);
    this.#vPhase = this.#play.voyage ? 'loading' : 'off';
    this.#voyageUi.setPhase(this.#vPhase);
    this.#armGhost();
    this.#armContract();
    // A new run always starts aiming.
    this.#hud.setControlsEnabled(true);
    if (focusInSheet) this.#hud.focusDrop();
  }

  #resetRunState(): void {
    this.#resultShown = false;
    this.#overAt = null;
    this.#finished = null;
    this.#lostId = null;
    this.#broken.clear();
    this.#nearMissesSeen = 0;
    this.#waveArrival = null;
    this.#warnedArrival = null;
    this.#announcedOverboard = false;
    this.#celebrated = false;
    this.#lastTick = null;
    this.#slidingUntil = 0;
    this.#sliding = false;
    this.#dangerLevel = 'calm';
    this.#hud.setDanger({ level: 'calm', vignette: 0 }, false);
    this.#hud.setWave(null);
    this.#quarterTurns = 0;
    this.#stormWarned = false;
    this.#wasAligned = false;
    this.#lastWake = 0;
    this.#gloom = 0;
    this.#stage.setGloom(0);
  }

  #resetRunVisuals(): void {
    for (const mesh of this.#cargoMeshes.values()) this.#stage.scene.remove(mesh);
    this.#cargoMeshes.clear();
    this.#interp.clear();
    this.#track(this.#driver.sim.ferry);
    this.#stepper.reset();
    this.#fx.clear();
    this.#controller.setBounds(this.#currentRect());
    this.#anchorLine.visible = false;
    this.#hud.hideCountdown();
  }

  #manifest(): ManifestEntry[] {
    const rules = this.#driver.rules;
    const sim = this.#driver.sim;
    return rules.cargoIds.map((id) => {
      const item = sim.cargo.find((c) => c.id === id);
      if (item) {
        const gone = item.lostStep !== null || item.brokenStep !== null;
        return { id, state: gone ? 'lost' : item.landedStep !== null ? 'loaded' : 'falling' };
      }
      return { id, state: rules.selected === id && rules.phase === 'aiming' ? 'selected' : 'waiting' };
    });
  }

  #anchorState(): AnchorState {
    const sim = this.#driver.sim;
    const rules = this.#driver.rules;
    if (sim.anchorActive) {
      return { kind: 'active', secondsLeft: sim.anchorStepsLeft * SIM.dt, fraction: 1 - sim.anchorStepsLeft / sim.anchorSteps };
    }
    if (rules.anchorStep !== null) return { kind: 'used' };
    return this.#started && rules.canAnchor() ? { kind: 'ready' } : { kind: 'off' };
  }

  #updateHud(now: number): void {
    const rules = this.#driver.rules;
    const sim = this.#driver.sim;
    if (sim.fault === null) {
      const n = sim.deckNormal();
      const right = this.#stage.screenRight(this.#tmpRight);
      this.#hud.setTilt(sim.tiltDeg(), n.x * right.x + n.z * right.z);
    }
    this.#hud.setManifest(this.#manifest());
    this.#hud.setSelected(this.#started && rules.phase === 'aiming' ? rules.selected : null);
    this.#hud.setControlsEnabled(this.#canAim());
    this.#hud.setRestartVisible(this.#started && !rules.isOver);
    this.#hud.setPauseVisible(this.#started && !rules.isOver);
    this.#hud.setAnchorAvailable(!this.#play.voyage);
    this.#syncUiState();
    if (this.#hasDropped) this.#hud.showHint(false);
    const aboard = sim.cargo.filter((c) => c.landedStep !== null && c.lostStep === null && c.brokenStep === null).length;
    this.#hud.setTally(aboard, rules.cargoIds.length);
    this.#hud.setPeakTilt(this.#started ? rules.peakTiltDeg : 0);
    this.#hud.setAnchor(this.#anchorState());
    this.#updateSeaChip();
    this.#updateWaves();
    this.#updateDanger(now);

    if (this.#started && rules.nearMisses > this.#nearMissesSeen) {
      this.#nearMissesSeen = rules.nearMisses;
      if (!rules.isOver) {
        this.#hud.toast('Close call!', 1100);
        this.#sound.nearMiss();
      }
    }

    if (rules.phase === 'holding' && rules.holdStartStep !== null) {
      const elapsed = (sim.stepIndex - rules.holdStartStep) * SIM.dt;
      const left = RULES.holdSeconds - elapsed;
      this.#hud.showCountdown(left, elapsed / RULES.holdSeconds);
      const second = Math.max(1, Math.ceil(left));
      if (second !== this.#lastTick) {
        this.#lastTick = second;
        this.#sound.tick(second === 1);
      }
    } else {
      this.#hud.hideCountdown();
    }

    if (this.#started && rules.phase === 'won' && !this.#celebrated) {
      this.#celebrated = true;
      const f = sim.ferry.position;
      if (!this.#reducedMotion) this.#fx.confetti(f.x, f.y + 2.2, f.z);
      const m = rules.measurements();
      const stars = this.#play.voyage ? scoreVoyage(m, this.#play.voyage.objective ? evaluateObjective(this.#play.voyage.objective, m) : false).stars : scoreRun(m).stars;
      this.#sound.win(stars);
      this.#hud.toast('Delivered!', WIN_REVEAL_MS);
    }

    this.#updateVoyage();

    if (this.#started && rules.isOver && !this.#resultShown) {
      const play = this.#play;
      if (play.voyage) {
        this.#updateVoyageResult(now, play, play.voyage);
        return;
      }
      if (this.#finished === null) {
        // Count the attempt the moment the run ends, not when the sheet
        // appears: closing the page during the reveal must not lose it. A void
        // run (invalid physics) is not an attempt.
        this.#overAt = now;
        const m = rules.measurements();
        const score = scoreRun(m);
        const history = m.reason === 'invalid' ? { record: play.history.record, newBest: false } : play.history.finish(score);
        const text = shareText({
          mode: play.mode,
          dateKey: play.dateKey,
          name: play.challenge.name,
          success: m.success,
          delivered: m.loadedCount,
          total: m.totalCount,
          stars: score.stars,
          peakTiltDeg: m.peakTiltDeg,
          nearMisses: m.nearMisses,
        });
        this.#finished = { m, score, history, shareText: text };
      }
      const f = this.#finished;
      if (now - (this.#overAt ?? now) >= (f.m.success ? WIN_REVEAL_MS : LOSS_REVEAL_MS)) {
        this.#resultShown = true;
        if (!f.m.success) this.#sound.lose();
        this.#hud.showResult(f.m, f.score, this.#lostId, f.history, { mode: play.mode, stamp: play.stamp, shareText: f.shareText });
      }
    }
  }

  /** The sea chip; for a current, an arrow showing which way it flows on screen. */
  #updateSeaChip(): void {
    const sea = this.#play.challenge.sea;
    let deg: number | null = null;
    if (sea.kind === 'current') {
      const right = this.#stage.screenRight(this.#tmpRight);
      const d = headingVector(sea.heading);
      const across = d.x * right.x + d.z * right.z;
      // Screen "up" on the water plane is away from the camera: (right.z, -right.x).
      const away = d.x * right.z - d.z * right.x;
      // CSS rotation is clockwise with y pointing down the screen.
      deg = Math.round((Math.atan2(-away, across) * 180) / Math.PI);
    }
    const key = `${this.#seaBrief.chip}:${deg ?? ''}`;
    if (key === this.#seaKey) return;
    this.#seaKey = key;
    this.#hud.setSea(this.#seaBrief, deg);
  }

  /** Wave warning banner and bell before each crest; a thump and spray as it hits. Presentation only. */
  #updateWaves(): void {
    const sea = this.#play.challenge.sea;
    const sim = this.#driver.sim;
    if (sea.kind !== 'waves' || !this.#started || this.#driver.rules.isOver || sim.fault !== null) {
      this.#hud.setWave(null);
      this.#waveArrival = null;
      return;
    }
    const status = waveStatus(sea, sim.time);
    if (this.#waveArrival !== null && status.arrival > this.#waveArrival) {
      this.#sound.waveHit(sea.height);
      // The crest meets the hull on the side it comes from.
      const d = headingVector(sea.heading);
      const [hx, , hz] = sim.ferryParams.halfExtents;
      const reach = Math.abs(d.x) * hx + Math.abs(d.z) * hz + 0.2;
      const f = sim.ferry.position;
      for (const along of [-1.3, 0, 1.3]) {
        const x = f.x - d.x * reach - d.z * along;
        const z = f.z - d.z * reach + d.x * along;
        this.#fx.splash(x, sim.surfaceAt(x, z), z, along === 0 ? 5 + sea.height * 20 : 3.5);
      }
      if (!this.#reducedMotion) this.#stage.shake(Math.min(0.14, sea.height * 0.5));
    }
    if (status.warning && this.#warnedArrival !== status.arrival) {
      this.#warnedArrival = status.arrival;
      this.#sound.waveWarning();
    }
    this.#waveArrival = status.arrival;
    this.#hud.setWave(status);
  }

  /** Vignette, banner and hull sounds that warn of trouble. Presentation only: the rules decide losses. */
  #updateDanger(now: number): void {
    const rules = this.#driver.rules;
    const sim = this.#driver.sim;
    if (!this.#started || rules.isOver || sim.fault !== null) {
      this.#dangerLevel = 'calm';
      this.#sliding = false;
      this.#hud.setDanger({ level: 'calm', vignette: 0 }, false);
      return;
    }
    const danger = dangerFor(sim.tiltDeg());
    const items: DeckItem[] = sim.cargo.map((c) => ({
      landedSteps: c.landedStep === null ? null : sim.stepIndex - c.landedStep,
      lost: c.lostStep !== null,
      ...slipVelocity(c.body, sim.ferry),
    }));
    if (isSliding(items)) {
      if (!this.#sliding) this.#sound.creak();
      this.#slidingUntil = now + SLIDE_HOLD_MS;
    }
    this.#sliding = now < this.#slidingUntil;
    if (danger.level === 'capsizing') this.#sound.alarm();
    else if (danger.level === 'danger' && this.#dangerLevel !== 'danger') this.#sound.creak();
    this.#dangerLevel = danger.level;
    this.#hud.setDanger(this.#reducedMotion ? { ...danger, vignette: Math.min(danger.vignette, 0.6) } : danger, this.#sliding);
  }

  // ---------------------------------------------------------------- voyage

  /** Put the river (or, for a classic challenge, the open sea) on the stage. */
  #applyVoyageScene(voyage: PlayableVoyage | null): void {
    const old = this.#river;
    if (old) {
      this.#stage.scene.remove(old.group);
      old.dispose();
      this.#river = null;
    }
    this.#stage.setChase(false);
    this.#stage.setGloom(0);
    this.#stage.water.setStorms(voyage?.world.storms ?? []);
    this.#stage.water.setFlow(0, 0, 0);
    this.#stage.water.follow(0, 0, 0, 0);
    this.#stage.setSceneryVisible(voyage === null);
    this.#stormRain = false;
    if (voyage) {
      const river = new RiverScene(voyage.world, voyage.contract?.marker ?? null);
      this.#stage.scene.add(river.group);
      this.#river = river;
      this.#markers = hazardMarkers(voyage.world);
    } else {
      this.#markers = [];
    }
  }

  #voyageSnapshot(): DebugSnapshot['voyage'] {
    const voyage = this.#play.voyage;
    const status = this.#driver.sim.voyageStatus;
    if (!voyage || !status) return null;
    return {
      id: voyage.id,
      phase: this.#vPhase,
      progress: status.progress,
      s: status.s,
      speed: status.speed,
      hull: status.hull,
      collisions: status.collisions,
      departed: status.departed,
      dockHold: status.dock.hold,
      toGo: status.dock.toGo,
      chasing: this.#stage.chasing,
      lateral: status.lateral,
      headingErrorRad: this.#headingErrorRad(voyage, status.s),
    };
  }

  /** The day's contract and what the watch has seen so far (debug only; the game never reads it). */
  #contractSnapshot(): DebugSnapshot['contract'] {
    const contract = this.#play.voyage?.contract ?? null;
    if (!contract) return null;
    const nearest = this.#contractWatch.nearest;
    return { id: contract.id, reached: this.#contractWatch.reached, nearest: Number.isFinite(nearest) ? nearest : null };
  }

  /** Which way she points against the river's direction here, rad (positive: pointing right of it). Debug only. */
  #headingErrorRad(voyage: PlayableVoyage, s: number): number {
    const q = this.#driver.sim.ferry.quaternion;
    const dir = this.#tmpBow.set(1, 0, 0).applyQuaternion(this.#tmpQuat.set(q.x, q.y, q.z, q.w));
    return angleDiff(Math.atan2(dir.z, dir.x), routePoint(voyage.world.route, s).heading);
  }

  /** The daily voyage's home: ports, route, cargo, objective and what the player did so far. */
  #openVoyageHome(): void {
    this.#homeKind = 'voyage';
    this.#usePlay(this.#dailyVoyagePlay);
    this.#screen = 'home';
    this.#menus.hide();
    const play = this.#dailyVoyagePlay;
    const voyage = this.#dailyVoyage;
    const days = this.#journal.summary();
    const previous = this.#voyageOfficial ? getDailyVoyage(previousDateKey(voyage.dateKey)) : null;
    const before = previous ? RunHistory.voyagePrevious(this.#storage, previous) : null;
    this.#voyageUi.showSheet(
      sheetView({
        voyage,
        kind: play.mode === 'daily' ? 'daily' : 'offline',
        date: formatDateKey(voyage.dateKey),
        best: play.mode === 'offline' ? `Offline: ${bestText(play.history.record)}.` : statusText(play.history.record),
        yesterday: previous && before && before.attempts > 0 ? `Yesterday: ${previous.name}, ${bestText(before)}` : null,
        journal: days.days > 0 ? `${days.days} ${days.days === 1 ? 'day' : 'days'} in your journal · best ${days.bestScore}` : null,
        note: voyageNote(this.#daily),
        ghost: this.#voyageOfficial || play.mode === 'offline' ? this.#ghostLine(play.mode, voyage) : null,
      })
    );
  }

  #openVoyagePractice(): void {
    this.#idle();
    this.#screen = 'practice';
    this.#voyageUi.showPractice(
      PRACTICE_VOYAGES.map((v) => ({
        id: v.id,
        name: v.name,
        meta: `${v.difficulty.label} · ${hazardLabels(v.world).join(', ')}`,
        best: bestText(RunHistory.voyagePractice(v.id, this.#storage).record),
      }))
    );
  }

  #pickVoyagePractice(id: string): boolean {
    const voyage = getPracticeVoyage(id);
    if (!voyage) return false;
    const history = RunHistory.voyagePractice(voyage.id, this.#storage);
    this.#usePlay({
      mode: 'practice',
      challenge: challengeOf(voyage),
      history,
      day: 'Voyage practice',
      stamp: `Practice voyage · ${voyage.name}`,
      dateKey: null,
      voyage,
    });
    this.#screen = 'briefing';
    this.#menus.hide();
    this.#voyageUi.showSheet(
      sheetView({
        voyage,
        kind: 'practice',
        date: null,
        best: bestText(history.record),
        yesterday: null,
        journal: null,
        note: null,
        ghost: this.#ghostLine('practice', voyage),
      })
    );
    return true;
  }

  #openJournal(): void {
    this.#idle();
    this.#screen = 'journal';
    this.#voyageUi.showJournal(this.#journal.entries(), this.#journal.summary());
  }

  /** Leave Port A. Only once everything is loaded and she is still. */
  #castOff(): void {
    if (!this.#started || !this.#play.voyage || this.#driver.rules.phase !== 'ready' || this.#pause.paused) return;
    this.#helm.reset();
    if (!this.#driver.depart()) {
      this.#errors.push('castOff: the driver refused to depart');
      return;
    }
    this.#ghost.begin(this.#ferryPose());
    this.#sound.release();
    this.#hud.toast('Cast off!', 1000);
  }

  /** Load the ghost for the voyage about to be sailed (none for a classic run). */
  #armGhost(): void {
    const voyage = this.#play.voyage;
    if (voyage) this.#ghost.arm(this.#play.mode, voyage);
    else this.#ghost.clear();
    this.#voyageUi.setGhost({ available: this.#ghost.has(), on: this.#ghost.visible(), gap: null });
  }

  /** A fresh watch for the voyage about to be sailed, and the contract chip that goes with it. */
  #armContract(): void {
    const contract = this.#play.voyage?.contract ?? null;
    this.#contractWatch = new ContractWatch(contract?.marker ?? null);
    this.#river?.setContractReached(false);
    this.#voyageUi.setContract(contract ? { text: `Contract: ${contract.title}`, state: 'open' } : null);
  }

  /** The contract chip while sailing: what is asked, and whether it is done or already out of reach. */
  #contractHud(): void {
    const contract = this.#play.voyage?.contract ?? null;
    if (!contract) {
      this.#voyageUi.setContract(null);
      return;
    }
    if (contract.marker) {
      const reached = this.#contractWatch.reached;
      this.#voyageUi.setContract({ text: reached ? 'Contract: buoy passed' : 'Contract: sail past the buoy', state: reached ? 'done' : 'open' });
      this.#river?.setContractReached(reached);
      return;
    }
    const hits = this.#driver.sim.voyageStatus?.collisions ?? 0;
    const failed = contract.id === 'clean-captain' && hits > 0;
    this.#voyageUi.setContract({ text: failed ? 'Contract: missed' : `Contract: ${contract.title}`, state: failed ? 'failed' : 'open' });
  }

  /** What the briefing says about the ghost for this voyage on this device. */
  #ghostLine(mode: Mode, voyage: PlayableVoyage): string {
    const track = this.#ghostStore.load(mode, voyage.id);
    return ghostBrief(track !== null && makeGhost(track, voyage.world.route) !== null, this.#ghostStore.visible());
  }

  /** The ferry's pose as the ghost records it. */
  #ferryPose(): GhostPose {
    const f = this.#driver.sim.ferry;
    const q = this.#tmpQuat.set(f.quaternion.x, f.quaternion.y, f.quaternion.z, f.quaternion.w);
    const bow = this.#tmpBow.set(1, 0, 0).applyQuaternion(q);
    const right = this.#tmpRight.set(0, 0, 1).applyQuaternion(q);
    return { x: f.position.x, z: f.position.z, yaw: Math.atan2(bow.z, bow.x), roll: -Math.asin(Math.max(-1, Math.min(1, right.y))) };
  }

  /** One simulation step of a voyage: remember where the ferry is (for the ghost and the contract), unless the run had already ended. */
  #watchRun(wasOver: boolean): void {
    const sim = this.#driver.sim;
    const departed = this.#driver.rules.departStep;
    if (wasOver || !this.#play.voyage || departed === null || sim.fault !== null) return;
    const pose = this.#ferryPose();
    this.#ghost.sample(sim.stepIndex - departed, pose);
    this.#contractWatch.observe(pose.x, pose.z);
  }

  /** Draw the ghost where the best run was by now, and tell the HUD how far ahead it is. */
  #placeGhost(alpha: number, liveS: number): void {
    const rules = this.#driver.rules;
    const departed = rules.departStep;
    if (!this.#started || departed === null || rules.phase !== 'sailing') {
      this.#ghost.hide();
      return;
    }
    const sim = this.#driver.sim;
    const gap = this.#ghost.place(sim.stepIndex - departed + alpha, liveS, this.#ferryMesh.position, (x, z) => sim.surfaceAt(x, z));
    this.#voyageUi.setGhost({ available: this.#ghost.has(), on: this.#ghost.visible(), gap: gap === null ? null : gapText(gap) });
  }

  /** The helm as held right now, applied before each simulation step (it is recorded when it changes). */
  #applyHelm(): void {
    if (!this.#play.voyage || !this.#started || this.#driver.rules.phase !== 'sailing') return;
    if (this.#debugHelm) this.#helmInjected = true;
    const h = this.#debugHelm ?? this.#helm.read();
    this.#driver.helm(h.steer, h.brake);
  }

  /** Camera, water and river scenery follow the ferry. Presentation only. */
  #syncVoyageView(frameSeconds: number, alpha: number): void {
    if (!this.#play.voyage) return;
    const sim = this.#driver.sim;
    const status = sim.voyageStatus;
    const pos = this.#ferryMesh.position;
    const dir = this.#tmpBow.set(1, 0, 0).applyQuaternion(this.#ferryMesh.quaternion);
    const heading = Math.atan2(dir.z, dir.x);
    const water = this.#stage.water;
    water.follow(pos.x + Math.cos(heading) * 24, pos.z + Math.sin(heading) * 24, pos.x, pos.z);
    if (status) water.setFlow(status.current.fx, status.current.fz, status.current.strength);
    this.#river?.update(sim.time);
    if (status?.departed) {
      if (!this.#stage.chasing) this.#stage.setChase(true);
      this.#stage.chase(pos.x, pos.y, pos.z, heading, frameSeconds);
    } else if (this.#stage.chasing) {
      this.#stage.setChase(false);
    }
    this.#placeGhost(alpha, status?.s ?? 0);
    this.#contractHud();
    // Storm light and rain ease in and out.
    const storm = status?.storm ?? null;
    const target = storm ? (storm.inside ? 1 : Math.max(0, 0.4 * (1 - storm.distance / 60))) : 0;
    this.#gloom += (target - this.#gloom) * (1 - Math.exp(-1.5 * frameSeconds));
    this.#stage.setGloom(this.#gloom);
    const rain = !this.#reducedMotion && this.#gloom > 0.55;
    if (rain !== this.#stormRain) {
      this.#stormRain = rain;
      this.#fx.setRain(rain);
    }
  }

  /** The voyage overlay and its sounds, once a frame. */
  #updateVoyage(): void {
    const voyage = this.#play.voyage;
    if (!voyage) return;
    const rules = this.#driver.rules;
    const sim = this.#driver.sim;
    let phase: 'off' | 'loading' | 'ready' | 'sailing' = 'off';
    if (this.#started && !rules.isOver) phase = rules.phase === 'sailing' ? 'sailing' : rules.phase === 'ready' ? 'ready' : 'loading';
    if (phase !== this.#vPhase) {
      this.#vPhase = phase;
      this.#voyageUi.setPhase(phase);
      if (phase !== 'sailing') this.#helm.reset();
    }
    const status = sim.voyageStatus;
    if (phase === 'loading' || phase === 'off' || !status || sim.fault !== null) return;
    this.#voyageUi.updateHud({
      progress: status.progress,
      toGoMetres: status.dock.toGo,
      speed: status.speed,
      hullPercent: status.hull,
      warning: hudWarning(this.#markers, status.s, status.dock),
      dock: dockView(status.dock),
      brakeOn: status.brake,
      steer: status.steer,
    });
    if (phase !== 'sailing') return;
    this.#river?.setDock({ aligned: status.dock.aligned, fraction: status.dock.hold });
    if (status.dock.aligned && !this.#wasAligned) this.#sound.select();
    this.#wasAligned = status.dock.aligned;
    if (status.storm && !this.#stormWarned) {
      this.#stormWarned = true;
      this.#sound.waveWarning();
    } else if (!status.storm) {
      this.#stormWarned = false;
    }
    if (status.speed > 0.6 && sim.time - this.#lastWake > 0.3) {
      this.#lastWake = sim.time;
      const f = sim.ferry.position;
      this.#fx.wake(f.x, sim.surfaceAt(f.x, f.z), f.z, 0.3 + status.speed * 0.1);
    }
  }

  /** Score a finished voyage once, keep it, and show the result after the reveal pause. */
  #updateVoyageResult(now: number, play: Play, voyage: PlayableVoyage): void {
    if (this.#vFinished === null) {
      this.#overAt = now;
      const m = this.#driver.rules.measurements();
      const met = evaluateObjective(voyage.objective, m);
      const score = scoreVoyage(m, met);
      // The contract is judged apart from the score: it never changes the points, the stars or whether the run counts.
      const contract = voyage.contract;
      const contractMet = contract ? evaluateContract(contract, m, this.#contractWatch.reached) : false;
      const isVoid = m.reason === 'invalid';
      // Count the attempt the moment the run ends; a void run is not an attempt.
      // A run steered through the debug hooks is not a player's: it is never recorded or shared.
      const counted = !isVoid && !this.#helmInjected;
      const history = counted ? play.history.finish(score) : { record: play.history.record, newBest: false };
      // Only a delivered run that counts can become the ghost.
      const ghost = this.#ghost.finish(counted && m.success, score.score, m.voyage?.sailSteps ?? 0);
      const theme = play.mode === 'practice' ? voyage.name : this.#dailyVoyage.theme;
      if (counted && play.mode === 'daily' && play.dateKey !== null) {
        this.#journal.record(
          journalEntryFor({
            dateKey: play.dateKey,
            id: voyage.id,
            theme,
            score: score.score,
            stars: score.stars,
            objectiveMet: met,
            ...(contract ? { contractMet } : {}),
          })
        );
      }
      const v = m.voyage;
      const text = voyageShareText({
        mode: play.mode,
        dateKey: play.dateKey,
        theme,
        from: voyage.ports.from,
        to: voyage.ports.to,
        success: m.success,
        delivered: m.success ? m.totalCount : Math.max(0, m.loadedCount - m.lostCount),
        total: m.totalCount,
        stars: score.stars,
        score: score.score,
        peakTiltDeg: v?.peakSailTiltDeg ?? m.peakTiltDeg,
        collisions: v?.collisions ?? 0,
        seconds: Math.floor((v?.sailSteps ?? 0) * SIM.dt),
        dockQuality: v?.dockQuality ?? 0,
        objective: voyage.objective.label,
        objectiveMet: met,
        contract: contract ? { title: contract.title, met: contractMet } : null,
      });
      const view = resultView({
        m,
        score,
        objective: { label: voyage.objective.label, met },
        stamp: play.stamp,
        newBest: history.newBest,
        best: bestText(history.record),
        lostItem: this.#lostId,
        shareText: text,
        canShare: counted,
        contract: contract ? { title: contract.title, label: contract.label, met: contractMet } : null,
        ghost: counted && m.success ? { againstSteps: ghost.against, saved: ghost.saved, steps: m.voyage?.sailSteps ?? 0 } : null,
      });
      this.#vFinished = { m, score, history, shareText: text, view };
    }
    const f = this.#vFinished;
    if (this.#resultShown || now - (this.#overAt ?? now) < (f.m.success ? WIN_REVEAL_MS : LOSS_REVEAL_MS)) return;
    this.#resultShown = true;
    if (!f.m.success) this.#sound.lose();
    this.#voyageUi.showResult(f.view);
  }

  // ---------------------------------------------------------------- input + lifecycle

  #bindInput(): void {
    // Browsers start audio only from a user activation: pointerup (touch, pen),
    // click or a key. unlock() is idempotent.
    const unlock = () => this.#sound.unlock();
    for (const type of ['pointerup', 'click', 'keydown']) window.addEventListener(type, unlock, { capture: true });
    const c = this.#canvas;
    const sample = (e: PointerEvent): PointerSample => ({
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      isPrimary: e.isPrimary,
      button: e.button,
      clientX: e.clientX,
      clientY: e.clientY,
    });
    c.addEventListener('pointerdown', (e) => {
      if (!this.#canAim()) return;
      if (this.#controller.pointerDown(sample(e))) {
        c.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (this.#controller.pointerMove(sample(e))) e.preventDefault();
    });
    c.addEventListener('pointerup', (e) => {
      if (this.#controller.pointerUp(sample(e)) && c.hasPointerCapture(e.pointerId)) {
        c.releasePointerCapture(e.pointerId);
      }
    });
    c.addEventListener('pointercancel', (e) => this.#controller.pointerCancel(sample(e)));
    c.addEventListener('lostpointercapture', (e) => this.#controller.pointerCancel(sample(e)));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keys and fingers never stay stuck: a key up lets go, and a lost window lets go of everything.
    window.addEventListener('keyup', (e) => {
      if (this.#helm.key(e.key, false) && this.#vPhase === 'sailing') e.preventDefault();
    });
    window.addEventListener('blur', () => this.#helm.reset());

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      // Escape or P pauses a live run and resumes a paused one. While paused nothing else reaches the game.
      if ((e.key === 'Escape' || e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        if (this.#pause.has('user') ? this.#userResume() : this.#userPause()) e.preventDefault();
        return;
      }
      if (this.#pause.paused) return;
      if (this.#play.voyage && this.#started) {
        if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
        // Under way: A / D and the arrows steer, Space brakes. Nothing else is bound (there is no anchor on a voyage).
        if (this.#vPhase === 'sailing') {
          if (!e.ctrlKey && !e.metaKey && !e.altKey && this.#helm.key(e.key, true)) e.preventDefault();
          return;
        }
        if (this.#vPhase === 'ready' && e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          this.#castOff();
          e.preventDefault();
          return;
        }
      }
      // A: drop the anchor, at any point of a live run (not while typing, and
      // never stealing a shortcut such as Ctrl+A).
      if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
        if (this.#dropAnchor()) e.preventDefault();
        return;
      }
      if (!this.#canAim()) return;
      const onButton = e.target instanceof HTMLButtonElement;
      const right = this.#stage.screenRight(this.#tmpRight);
      // Screen "up" on the water plane is away from the camera: right x up.
      const upX = right.z;
      const upZ = -right.x;
      switch (e.key) {
        case 'ArrowLeft':
          this.#controller.nudge(-right.x * KEY_NUDGE, -right.z * KEY_NUDGE);
          break;
        case 'ArrowRight':
          this.#controller.nudge(right.x * KEY_NUDGE, right.z * KEY_NUDGE);
          break;
        case 'ArrowUp':
          this.#controller.nudge(upX * KEY_NUDGE, upZ * KEY_NUDGE);
          break;
        case 'ArrowDown':
          this.#controller.nudge(-upX * KEY_NUDGE, -upZ * KEY_NUDGE);
          break;
        case 'r':
        case 'R':
          this.#rotate();
          break;
        case ' ':
        case 'Enter':
          if (onButton) return;
          this.#drop();
          break;
        default:
          return;
      }
      e.preventDefault();
    });
  }

  #bindLifecycle(): void {
    const resize = () => {
      this.#stage.resize(this.#canvas.clientWidth, this.#canvas.clientHeight);
      // Resizing clears the canvas and no frame is coming while paused: draw the held scene once.
      if (this.#running && this.#pause.paused) this.#stage.render(0, this.#driver.sim.time);
    };
    new ResizeObserver(resize).observe(this.#canvas);
    resize();

    // Hidden tab: stop simulating entirely (timers run on simulation steps, so
    // the survival countdown cannot tick while the player is away).
    // A lost WebGL context pauses too; the game resumes only when neither holds.
    document.addEventListener('visibilitychange', () => this.#setPaused('hidden', document.hidden));
    this.#canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.#setPaused('contextLost', true);
    });
    this.#canvas.addEventListener('webglcontextrestored', () => this.#setPaused('contextLost', false));
  }

  /** Tell the page what the bottom of the screen is for (see Hud.setUiState). */
  #syncUiState(): void {
    const rules = this.#driver.rules;
    let state: UiState = 'idle';
    if (this.#pause.has('user')) state = 'paused';
    else if (this.#started && rules.isOver) state = 'result';
    else if (this.#started) state = !this.#play.voyage ? 'loading' : rules.phase === 'sailing' ? 'sailing' : rules.phase === 'ready' ? 'ready' : 'loading';
    this.#hud.setUiState(state);
  }

  /** The player's own Pause: a live run only. True if it paused. */
  #userPause(): boolean {
    if (!this.#started || this.#driver.rules.isOver || this.#pause.has('user') || this.#screen !== 'run') return false;
    this.#setPaused('user', true);
    this.#hud.showPause();
    this.#syncUiState();
    return true;
  }

  /** Resume from the pause sheet. True if it was paused by the player. */
  #userResume(): boolean {
    if (!this.#pause.has('user')) return false;
    this.#hud.hidePause(true);
    this.#setPaused('user', false);
    this.#syncUiState();
    return true;
  }

  /** A new run or a trip home ends the player's pause without a resume click. */
  #endUserPause(): void {
    this.#hud.hidePause();
    if (this.#pause.has('user')) this.#setPaused('user', false);
    this.#hud.setUiState('idle');
  }

  #setPaused(reason: PauseReason, active: boolean): void {
    const change = this.#pause.set(reason, active);
    if (change === 'pause') {
      this.#helm.reset();
      cancelAnimationFrame(this.#raf);
      this.#controller.setEnabled(false);
      this.#sound.suspend();
    } else if (change === 'resume') {
      // Not a user gesture: resume an existing audio context, never create one.
      this.#sound.resume();
      this.#stepper.reset();
      this.#last = performance.now();
      if (this.#running) this.#raf = requestAnimationFrame(this.#frame);
    }
  }
}
