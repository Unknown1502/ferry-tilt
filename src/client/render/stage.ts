import * as THREE from 'three';
import type { WaterParams } from '../../shared/sim/config';
import { makeSwell } from '../../shared/sim/buoyancy';
import { withSea, type SeaCondition } from '../../shared/sim/environment';
import { angleDiff } from '../../shared/sim/voyage';
import { Water } from './water';
import { mat } from './materials';

/** Device pixel ratio cap: sharp enough on phones without paying for 3x. */
export const MAX_PIXEL_RATIO = 2;

/** Region that must stay on screen: the ferry plus a loaded stack and the hanging item. */
const FRAME_MIN = new THREE.Vector3(-2.6, -0.2, -1.75);
const FRAME_MAX = new THREE.Vector3(2.6, 1.9, 1.75);

const skyTexture = (): THREE.Texture => {
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#bfe0e4');
    g.addColorStop(0.55, '#e8efe6');
    g.addColorStop(1, '#f7f4ea');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/**
 * Renderer, scene, camera and lighting. Owns framing (a fixed three-quarter
 * view fitted to the viewport) and a decaying camera shake for heavy landings.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  readonly water: Water;
  readonly #target = new THREE.Vector3(0, 0.7, 0);
  readonly #basePosition = new THREE.Vector3();
  readonly #raycaster = new THREE.Raycaster();
  readonly #ndc = new THREE.Vector2();
  readonly #plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  readonly #hit = new THREE.Vector3();
  readonly #buoys: THREE.Object3D[] = [];
  readonly #scenery = new THREE.Group();
  readonly #sun: THREE.DirectionalLight;
  readonly #hemi: THREE.HemisphereLight;
  readonly #swell: (x: number, z: number, t: number) => number;
  /** The swell plus the day's waves: what the buoys ride. */
  #surface: (x: number, z: number, t: number) => number;
  #shake = 0;
  #shakeTime = 0;
  /** Chase camera for a voyage. While off, the fixed three-quarter view above is used. */
  #chase: { on: boolean; heading: number; focus: THREE.Vector3; pos: THREE.Vector3; look: THREE.Vector3; ready: boolean } = {
    on: false,
    heading: 0,
    focus: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    look: new THREE.Vector3(),
    ready: false,
  };
  #gloom = 0;

  constructor(canvas: HTMLCanvasElement, water: WaterParams) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog('#f2efe4', 32, 95);

    const hemi = new THREE.HemisphereLight('#fff7e8', '#3f8a96', 1.5);
    this.#hemi = hemi;
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff0d4', 2.6);
    sun.position.set(5, 11, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -5;
    sc.right = 5;
    sc.top = 5;
    sc.bottom = -5;
    sc.near = 2;
    sc.far = 30;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.#sun = sun;
    this.scene.add(this.#scenery);

    this.water = new Water(water);
    this.scene.add(this.water.mesh);
    this.#swell = makeSwell(water);
    this.#surface = this.#swell;
    this.#addScenery();
  }

  /** Match the drawing buffer to the canvas' CSS size and refit the camera. */
  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.#fit();
  }

  /** Kick the camera; strength ~0.05 for a thud, ~0.2 for a piano. */
  shake(strength: number): void {
    this.#shake = Math.min(0.35, Math.max(this.#shake, strength));
  }

  /** Screen point -> point on the horizontal plane y = planeY, or null if the ray misses it. */
  projectToPlane(clientX: number, clientY: number, planeY: number): { x: number; z: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.#ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.#raycaster.setFromCamera(this.#ndc, this.camera);
    this.#plane.constant = -planeY;
    const hit = this.#raycaster.ray.intersectPlane(this.#plane, this.#hit);
    return hit ? { x: hit.x, z: hit.z } : null;
  }

  /** Camera-right direction projected onto the water plane (for the gauge's lean sign). */
  screenRight(out: THREE.Vector3): THREE.Vector3 {
    return out.setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
  }

  /** Show a sea condition on the water and the buoys. */
  setSea(sea: SeaCondition): void {
    this.water.setSea(sea);
    this.#surface = withSea(this.#swell, sea);
  }

  /** Show or hide the open-sea scenery of the classic view (a voyage has its own river). */
  setSceneryVisible(visible: boolean): void {
    this.#scenery.visible = visible;
  }

  /**
   * Chase the ferry from behind and above. `heading` is the ferry's direction
   * of travel; the camera swings after it smoothly, so a bend never snaps the
   * view. Switching on glides from wherever the camera is now.
   */
  setChase(on: boolean): void {
    const c = this.#chase;
    if (on && !c.on) {
      c.pos.copy(this.camera.position);
      c.look.copy(this.#target);
      c.ready = false;
    }
    c.on = on;
    if (!on) {
      this.#gloom = 0;
      this.#hemi.intensity = 1.5;
    }
  }

  get chasing(): boolean {
    return this.#chase.on;
  }

  /** Where the ferry is (interpolated) and which way it points; call once a frame while chasing. */
  chase(x: number, y: number, z: number, heading: number, frameSeconds: number): void {
    const c = this.#chase;
    if (!c.ready) {
      c.heading = heading;
      c.focus.set(x, y, z);
      c.ready = true;
    }
    const k = 1 - Math.exp(-2.4 * frameSeconds);
    c.heading += angleDiff(heading, c.heading) * k;
    c.focus.set(x, y, z);
    const portrait = this.camera.aspect < 0.85;
    const back = portrait ? 13 : 12;
    const up = portrait ? 11.5 : 8.5;
    const ahead = portrait ? 5 : 6;
    // Swung a little to one side so the deck reads in three dimensions.
    const swing = 0.32;
    const fx = Math.cos(c.heading);
    const fz = Math.sin(c.heading);
    const rx = -fz;
    const rz = fx;
    const wantPos = new THREE.Vector3(x - fx * back + rx * back * swing, y + up, z - fz * back + rz * back * swing);
    const wantLook = new THREE.Vector3(x + fx * ahead, y + 0.6, z + fz * ahead);
    const follow = 1 - Math.exp(-4.2 * frameSeconds);
    c.pos.lerp(wantPos, follow);
    c.look.lerp(wantLook, follow);
    // Sun and shadow follow the ferry so its shadow stays sharp.
    this.#sun.position.set(x + 5, 11, z + 7);
    this.#sun.target.position.set(x, 0, z);
    this.#sun.target.updateMatrixWorld();
  }

  /** Darken the sky for a storm: 0 clear, 1 full gloom. */
  setGloom(gloom: number): void {
    this.#gloom = Math.min(1, Math.max(0, gloom));
    this.#hemi.intensity = 1.5 - 0.7 * this.#gloom;
  }

  render(frameSeconds: number, waterTime: number): void {
    this.water.setTime(waterTime);
    for (const [i, buoy] of this.#buoys.entries()) {
      const h = this.#surface(buoy.position.x, buoy.position.z, waterTime);
      buoy.position.y = h - 0.15 + 0.03 * Math.sin(waterTime * 1.3 + i);
      buoy.rotation.z = 0.12 * Math.sin(waterTime * 1.1 + i * 2);
    }

    this.#shakeTime += frameSeconds;
    this.#shake *= Math.exp(-7 * frameSeconds);
    const s = this.#shake < 0.002 ? 0 : this.#shake;
    const chase = this.#chase;
    this.camera.position.copy(chase.on && chase.ready ? chase.pos : this.#basePosition);
    if (s > 0) {
      const t = this.#shakeTime * 60;
      this.camera.position.x += s * Math.sin(t * 1.7) * 0.6;
      this.camera.position.y += s * Math.sin(t * 2.3 + 1.3) * 0.8;
    }
    this.camera.lookAt(chase.on && chase.ready ? chase.look : this.#target);
    this.renderer.render(this.scene, this.camera);
  }

  #fit(): void {
    const portrait = this.camera.aspect < 0.85;
    const azimuth = THREE.MathUtils.degToRad(portrait ? 40 : 30);
    const elevation = THREE.MathUtils.degToRad(portrait ? 46 : 34);
    const dir = new THREE.Vector3(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation)
    );
    // NDC limits leave room for the HUD: manifest on top, thumb controls below.
    const top = portrait ? 0.6 : 0.62;
    const bottom = portrait ? -0.52 : -0.6;
    const side = portrait ? 1.0 : 0.8;
    const corners: THREE.Vector3[] = [];
    for (const x of [FRAME_MIN.x, FRAME_MAX.x])
      for (const y of [FRAME_MIN.y, FRAME_MAX.y])
        for (const z of [FRAME_MIN.z, FRAME_MAX.z]) corners.push(new THREE.Vector3(x, y, z));

    const p = new THREE.Vector3();
    const fits = (d: number): boolean => {
      this.camera.position.copy(this.#target).addScaledVector(dir, d);
      this.camera.lookAt(this.#target);
      this.camera.updateMatrixWorld();
      this.camera.updateProjectionMatrix();
      return corners.every((c) => {
        p.copy(c).project(this.camera);
        return Math.abs(p.x) <= side && p.y <= top && p.y >= bottom;
      });
    };
    let lo = 3;
    let hi = 80;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    fits(hi);
    this.#basePosition.copy(this.camera.position);
  }

  #addScenery(): void {
    const sand = mat('#e9d6a6');
    const grass = mat('#7fae6a');
    const rock = mat('#9aa3a0');
    const island = (x: number, z: number, r: number) => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), sand);
      base.scale.set(1, 0.22, 0.8);
      const hill = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 0.6, 0), grass);
      hill.scale.set(1, 0.55, 0.8);
      hill.position.set(r * 0.1, r * 0.12, 0);
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(r * 0.25, 0), rock);
      stone.position.set(-r * 0.55, r * 0.05, r * 0.3);
      g.add(base, hill, stone);
      g.position.set(x, -0.3, z);
      this.#scenery.add(g);
      return g;
    };
    island(-30, -42, 7);
    const big = island(38, -58, 10);
    // Lighthouse on the far island.
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.0, 6, 8), mat('#f3ecd9'));
    tower.position.set(-2, 4.5, -1);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.9, 1.2, 8), mat('#d8443a'));
    band.position.set(-2, 4.2, -1);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.6, 8), mat('#16324a'));
    lamp.position.set(-2, 7.8, -1);
    big.add(tower, band, lamp);
    island(-60, -20, 5);

    // Two channel buoys that bob on the swell.
    for (const [x, z, color] of [
      [7.5, -5, '#d8443a'],
      [-8, -7, '#3fa46a'],
    ] as const) {
      const buoy = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 0.7, 8), mat(color));
      body.position.y = 0.2;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 8), mat(color));
      cap.position.y = 0.8;
      buoy.add(body, cap);
      buoy.position.set(x, 0, z);
      this.#scenery.add(buoy);
      this.#buoys.push(buoy);
    }
  }
}
