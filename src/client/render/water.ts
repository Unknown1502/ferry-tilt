import * as THREE from 'three';
import type { WaterParams } from '../../shared/sim/config';
import { WAVE_SPEED, WAVE_WIDTH, type SeaCondition } from '../../shared/sim/environment';
import type { StormZone } from '../../shared/sim/voyage';

/** Storms the water can draw at once (a voyage has at most this many). */
export const MAX_STORMS = 2;

/**
 * Faceted low-poly water. Vertices are displaced in the vertex shader by the
 * *same* swell the physics uses (so the ferry visibly rides the waves it
 * feels), plus the day's wave crests (the same formula as
 * shared/sim/environment.ts waveHeight) and a small visual-only chop.
 * flatShading derives normals from screen-space derivatives, so the facets
 * light correctly after displacement. A cross-current shows as foam streaks
 * drifting along its heading.
 */
export class Water {
  readonly mesh: THREE.Mesh;
  readonly #uniforms = {
    uTime: { value: 0 },
    uSwell: { value: new THREE.Vector4() },
    uDir: { value: new THREE.Vector2() },
    uCrest: { value: new THREE.Color('#7fc4cf') },
    /** Wave crests: height (m), heading x, heading z, on (1) / off (0). */
    uWave: { value: new THREE.Vector4() },
    /** Wave timing: first arrival (s), period (s), speed (m/s), half-width (m). */
    uWaveTime: { value: new THREE.Vector4(0, 1, WAVE_SPEED, WAVE_WIDTH) },
    /** Current: heading x, heading z, strength 0..1 (0 = none). */
    uCurrent: { value: new THREE.Vector3() },
    /** Where this patch of water sits in the world (it follows the ferry): x, z. */
    uOrigin: { value: new THREE.Vector2() },
    /** The ferry's place: the water is calmest around it. */
    uFocus: { value: new THREE.Vector2() },
    /** Storms: centre x, z, radius, height; then crest direction x, z, wavelength, period. */
    uStormA: { value: Array.from({ length: MAX_STORMS }, () => new THREE.Vector4()) },
    uStormB: { value: Array.from({ length: MAX_STORMS }, () => new THREE.Vector4()) },
    uStormN: { value: 0 },
  };

  // 1 m grid: fine enough to draw a crest about 3 m wide without aliasing.
  constructor(water: WaterParams, size = 140, segments = 140) {
    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    geometry.rotateX(-Math.PI / 2);
    geometry.deleteAttribute('uv');

    const k = (2 * Math.PI) / water.swellWavelength;
    const w = (2 * Math.PI) / water.swellPeriod;
    this.#uniforms.uSwell.value.set(water.swellAmplitude, k, w, 0);
    this.#uniforms.uDir.value.set(Math.cos(water.swellDirection), Math.sin(water.swellDirection));

    const material = new THREE.MeshStandardMaterial({
      color: '#2b7a8c',
      roughness: 0.32,
      metalness: 0.0,
      flatShading: true,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.#uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uTime;
uniform vec4 uSwell;
uniform vec2 uDir;
uniform vec4 uWave;
uniform vec4 uWaveTime;
uniform vec2 uOrigin;
uniform vec2 uFocus;
uniform vec4 uStormA[${MAX_STORMS}];
uniform vec4 uStormB[${MAX_STORMS}];
uniform float uStormN;
varying float vWaveH;
varying vec2 vXZ;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec2 wxz = transformed.xz + uOrigin;
float ph = uSwell.y * (wxz.x * uDir.x + wxz.y * uDir.y) - uSwell.z * uTime;
float h = uSwell.x * sin(ph);
if (uWave.w > 0.5) {
  // Nearest crest in time, as waveHeight() picks it: round, never before the first.
  float n = max(0.0, floor((uTime - uWaveTime.x) / uWaveTime.y + 0.5));
  float arrival = uWaveTime.x + n * uWaveTime.y;
  float along = wxz.x * uWave.y + wxz.y * uWave.z;
  float u = (along - uWaveTime.z * (uTime - arrival)) / uWaveTime.w;
  if (abs(u) < 12.0) {
    float c = cosh(u);
    h += uWave.x / (c * c);
  }
}
// Visual-only chop (not felt by the physics): gentle next to the ferry so the
// hull sits on the physics surface, livelier further out.
float far = smoothstep(5.0, 16.0, length(wxz - uFocus));
float chop = mix(0.03, 0.16, far);
h += chop * sin(0.9 * wxz.x + 1.7 * uTime) * cos(0.7 * wxz.y - 1.1 * uTime);
h += mix(0.012, 0.06, far) * sin(2.3 * (wxz.x + wxz.y) - 2.9 * uTime);
// A voyage's storms: the same formula as shared/sim/voyage.ts stormHeight.
for (int i = 0; i < ${MAX_STORMS}; i++) {
  if (float(i) < uStormN) {
    float dd = length(wxz - uStormA[i].xy);
    float rr = uStormA[i].z;
    if (dd < rr) {
      float q = 1.0 - (dd * dd) / (rr * rr);
      float al = dot(wxz, uStormB[i].xy);
      float phs = 6.2831853 / uStormB[i].z * al - 6.2831853 / uStormB[i].w * uTime;
      h += uStormA[i].w * q * q * sin(phs);
    }
  }
}
transformed.y += h;
vWaveH = h;
vXZ = wxz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uCrest;
uniform vec3 uCurrent;
uniform float uTime;
varying float vWaveH;
varying vec2 vXZ;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, uCrest, smoothstep(0.02, 0.16, vWaveH) * 0.55);
if (uCurrent.z > 0.0) {
  // Foam streaks in lanes along the current, dashes drifting downstream.
  vec2 d = uCurrent.xy;
  float along = dot(vXZ, d);
  float across = dot(vXZ, vec2(-d.y, d.x));
  float lane = smoothstep(0.82, 1.0, sin(across * 2.1 + sin(along * 0.35) * 1.4));
  float dash = smoothstep(0.35, 1.0, sin(along * 0.8 - uTime * 2.6));
  diffuseColor.rgb = mix(diffuseColor.rgb, uCrest * 1.15, lane * dash * 0.6 * uCurrent.z);
}`
        );
    };

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;
    this.mesh.name = 'water';
  }

  /** Keep the shader clock locked to simulation time. */
  setTime(seconds: number): void {
    this.#uniforms.uTime.value = seconds;
  }

  /**
   * Keep this patch of water around the view: centred on (x, z), in whole
   * metres so the facets never swim, and calmest around the ferry at (fx, fz).
   */
  follow(x: number, z: number, fx: number, fz: number): void {
    const ox = Math.round(x);
    const oz = Math.round(z);
    this.mesh.position.set(ox, 0, oz);
    this.#uniforms.uOrigin.value.set(ox, oz);
    this.#uniforms.uFocus.value.set(fx, fz);
  }

  /** The voyage's storms (none for a classic challenge). */
  setStorms(storms: readonly StormZone[]): void {
    const a = this.#uniforms.uStormA.value;
    const b = this.#uniforms.uStormB.value;
    const n = Math.min(MAX_STORMS, storms.length);
    for (let i = 0; i < MAX_STORMS; i++) {
      const s = storms[i];
      if (s && i < n) {
        a[i]?.set(s.x, s.z, s.radius, s.height);
        b[i]?.set(Math.cos(s.heading), Math.sin(s.heading), s.wavelength, s.period);
      } else {
        a[i]?.set(0, 0, 1, 0);
        b[i]?.set(1, 0, 1, 1);
      }
    }
    this.#uniforms.uStormN.value = n;
  }

  /** A river's current under the ferry: foam streaks along its push (strength 0 = none). */
  setFlow(fx: number, fz: number, strength: number): void {
    const m = Math.hypot(fx, fz);
    this.#uniforms.uCurrent.value.set(m > 0 ? fx / m : 1, m > 0 ? fz / m : 0, strength > 0 ? Math.min(1, Math.max(0.35, strength)) : 0);
  }

  /** Show the day's sea condition: crests for waves, streaks for a current. */
  setSea(sea: SeaCondition): void {
    const wave = this.#uniforms.uWave.value;
    const current = this.#uniforms.uCurrent.value;
    wave.set(0, 1, 0, 0);
    current.set(1, 0, 0);
    if (sea.kind === 'waves') {
      wave.set(sea.height, Math.cos(sea.heading), Math.sin(sea.heading), 1);
      this.#uniforms.uWaveTime.value.set(sea.firstAt, sea.period, WAVE_SPEED, WAVE_WIDTH);
    } else if (sea.kind === 'current') {
      // 250-450 N reads as a light-to-strong flow.
      current.set(Math.cos(sea.heading), Math.sin(sea.heading), Math.min(1, Math.max(0.35, sea.force / 450)));
    }
  }
}
