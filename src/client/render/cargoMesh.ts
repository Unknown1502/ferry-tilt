import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getCargoDef, type CargoId } from '../../shared/game/cargo';
import { ghostOf, mat, vertexColorMat } from './materials';

/**
 * Procedural low-poly cargo. Each model is authored in the item's geometric
 * frame (see shared/game/cargo.ts) so it lines up with its collision shapes,
 * then shifted by -centerOfMass to match the physics body origin.
 *
 * Parts that share a material are merged into one geometry, so an item costs
 * one draw call per material (2-4) instead of one per part.
 */

type Part = { geometry: THREE.BufferGeometry; material: THREE.Material };

class PartList {
  readonly parts: Part[] = [];

  add(geometry: THREE.BufferGeometry, material: THREE.Material, at: [number, number, number] = [0, 0, 0], rot?: THREE.Euler): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (rot) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rot));
    g.translate(at[0], at[1], at[2]);
    this.parts.push({ geometry: g, material });
    return this;
  }

  box(size: [number, number, number], material: THREE.Material, at?: [number, number, number], rot?: THREE.Euler): this {
    return this.add(new THREE.BoxGeometry(size[0], size[1], size[2]), material, at, rot);
  }
}

const rx = (a: number) => new THREE.Euler(a, 0, 0);
const rz = (a: number) => new THREE.Euler(0, 0, a);

const crate = (p: PartList, c: readonly string[]) => {
  const wood = mat(c[0] ?? '#c98b4f');
  const frame = mat(c[1] ?? '#8a5a2e');
  p.box([0.76, 0.76, 0.76], wood);
  const s = 0.4;
  const t = 0.08;
  // Twelve frame edges.
  for (const y of [-s + t / 2, s - t / 2])
    for (const z of [-s + t / 2, s - t / 2]) p.box([0.8, t, t], frame, [0, y, z]);
  for (const x of [-s + t / 2, s - t / 2])
    for (const z of [-s + t / 2, s - t / 2]) p.box([t, 0.8, t], frame, [x, 0, z]);
  for (const x of [-s + t / 2, s - t / 2])
    for (const y of [-s + t / 2, s - t / 2]) p.box([t, t, 0.8], frame, [x, y, 0]);
  // Diagonal braces on the front and back faces.
  for (const z of [s - 0.02, -s + 0.02]) p.box([0.98, 0.07, 0.04], frame, [0, 0, z], rz(Math.PI / 4));
};

const watermelon = (p: PartList, c: readonly string[]) => {
  const g = new THREE.SphereGeometry(0.27, 14, 9).toNonIndexed();
  g.scale(1.32, 1, 1);
  const light = new THREE.Color(c[0] ?? '#3e8e41');
  const dark = new THREE.Color(c[1] ?? '#28602b');
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    // Colour whole triangles by stripe, measured around the long (x) axis.
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const band = Math.floor(((Math.atan2(cy, cz) + Math.PI) / (2 * Math.PI)) * 14) % 2;
    const col = band ? dark : light;
    for (let k = 0; k < 3; k++) colors.set([col.r, col.g, col.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  p.add(g, vertexColorMat());
  p.box([0.04, 0.03, 0.03], mat('#6b4f2a'), [0.36, 0.02, 0]);
};

const fridge = (p: PartList, c: readonly string[]) => {
  const body = mat(c[0] ?? '#eef2f4');
  const trim = mat(c[1] ?? '#a9b6bf', 'metal');
  const dark = mat(c[2] ?? '#5b6b75');
  p.box([0.76, 1.76, 0.72], body, [0, 0.01, 0]);
  p.box([0.7, 0.02, 0.02], dark, [0, 0.42, 0.365]);
  p.box([0.05, 0.34, 0.05], trim, [0.27, 0.68, 0.39]);
  p.box([0.05, 0.6, 0.05], trim, [0.27, 0.0, 0.39]);
  p.box([0.12, 0.09, 0.02], mat('#e2524a'), [-0.18, 0.66, 0.37]);
  p.box([0.08, 0.1, 0.02], mat('#3d9bd4'), [-0.05, -0.1, 0.37]);
  for (const x of [-0.3, 0.3]) for (const z of [-0.28, 0.28]) p.box([0.08, 0.04, 0.08], dark, [x, -0.88, z]);
};

const anvil = (p: PartList, c: readonly string[]) => {
  const iron = mat(c[0] ?? '#4a4f57', 'metal');
  const face = mat(c[1] ?? '#7d848d', 'metal');
  p.box([0.44, 0.18, 0.3], iron, [0, -0.14, 0]);
  p.box([0.24, 0.12, 0.2], iron, [0, 0.01, 0]);
  p.box([0.5, 0.16, 0.28], iron, [-0.04, 0.15, 0]);
  p.box([0.5, 0.012, 0.26], face, [-0.04, 0.236, 0]);
  const horn = new THREE.ConeGeometry(0.09, 0.26, 6);
  horn.rotateZ(-Math.PI / 2);
  p.add(horn, iron, [0.34, 0.17, 0]);
};

const piano = (p: PartList, c: readonly string[]) => {
  const black = mat(c[0] ?? '#1d1f24', 'gloss');
  const ivory = mat(c[1] ?? '#f4f1e8');
  const brass = mat(c[2] ?? '#c9a227', 'metal');
  // Case (matches the collision box) with a lid propped open.
  p.box([1.5, 0.3, 1.3], black, [0, 0.25, 0]);
  p.box([1.46, 0.025, 1.22], black, [0, 0.66, -0.12], rx(-0.42));
  p.box([0.025, 0.36, 0.025], brass, [0.5, 0.56, 0.22]);
  // Keyboard on the +Z side.
  p.box([1.3, 0.06, 0.18], ivory, [0, 0.36, 0.56]);
  for (let i = 0; i < 9; i++) p.box([0.05, 0.03, 0.1], black, [-0.56 + i * 0.14, 0.4, 0.52]);
  // Three legs + pedal lyre.
  for (const [x, z] of [
    [-0.6, 0.52],
    [0.6, 0.52],
    [0.25, -0.52],
  ] as const)
    p.box([0.12, 0.58, 0.12], black, [x, -0.21, z]);
  p.box([0.16, 0.36, 0.05], black, [0, -0.28, 0.3]);
  p.box([0.2, 0.02, 0.1], brass, [0, -0.46, 0.33]);
};

const barrel = (p: PartList, c: readonly string[]) => {
  const red = mat(c[0] ?? '#c0392b');
  const band = mat(c[1] ?? '#7f2318');
  p.add(new THREE.CylinderGeometry(0.3, 0.3, 0.88, 14), red);
  for (const y of [-0.24, 0.24]) p.add(new THREE.CylinderGeometry(0.31, 0.31, 0.045, 14), band, [0, y, 0]);
  p.add(new THREE.CylinderGeometry(0.27, 0.27, 0.02, 14), band, [0, 0.445, 0]);
  p.add(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 6), mat('#d9d9d9', 'metal'), [0.13, 0.46, 0.05]);
};

const safe = (p: PartList, c: readonly string[]) => {
  const steel = mat(c[0] ?? '#2f3a45', 'metal');
  const gold = mat(c[1] ?? '#c9a227', 'metal');
  const plate = mat(c[2] ?? '#55626e', 'metal');
  p.box([0.7, 0.75, 0.7], steel);
  p.box([0.56, 0.6, 0.03], plate, [0, 0, 0.36]);
  const dial = new THREE.CylinderGeometry(0.09, 0.09, 0.04, 12);
  dial.rotateX(Math.PI / 2);
  p.add(dial, gold, [-0.08, 0.06, 0.39]);
  p.box([0.04, 0.16, 0.04], gold, [0.16, -0.04, 0.39]);
  for (const y of [-0.2, 0.2]) p.box([0.04, 0.1, 0.05], gold, [-0.29, y, 0.37]);
};

const duck = (p: PartList, c: readonly string[]) => {
  const yellow = mat(c[0] ?? '#ffd23f', 'gloss');
  const orange = mat(c[1] ?? '#ff8c1a');
  const eye = mat(c[2] ?? '#1d1f24', 'gloss');
  const body = new THREE.SphereGeometry(0.3, 12, 8);
  body.scale(1.05, 0.62, 0.78);
  p.add(body, yellow, [0, -0.1, 0]);
  const tail = new THREE.ConeGeometry(0.12, 0.2, 6);
  tail.rotateZ(Math.PI / 2 + 0.6);
  p.add(tail, yellow, [-0.3, 0.0, 0]);
  p.add(new THREE.SphereGeometry(0.17, 10, 8), yellow, [0.17, 0.2, 0]);
  const beak = new THREE.ConeGeometry(0.06, 0.14, 6);
  beak.rotateZ(-Math.PI / 2);
  beak.scale(1, 0.7, 1.2);
  p.add(beak, orange, [0.37, 0.17, 0]);
  for (const z of [-0.09, 0.09]) p.add(new THREE.SphereGeometry(0.03, 6, 4), eye, [0.28, 0.27, z]);
};

const plank = (p: PartList, c: readonly string[]) => {
  const wood = mat(c[0] ?? '#d9a066');
  const grain = mat(c[1] ?? '#a8743f');
  p.box([2.4, 0.12, 0.32], wood);
  for (const z of [-0.08, 0.05]) p.box([2.1, 0.005, 0.015], grain, [0.1, 0.0625, z]);
  for (const x of [-1.17, 1.17]) p.box([0.02, 0.124, 0.324], grain, [x, 0, 0]);
};

const chest = (p: PartList, c: readonly string[]) => {
  const wood = mat(c[0] ?? '#7b4a26');
  const gold = mat(c[1] ?? '#c9a227', 'metal');
  const dark = mat(c[2] ?? '#4a2c16');
  p.box([0.9, 0.42, 0.6], wood, [0, -0.1, 0]);
  const lid = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10, 1, false, 0, Math.PI);
  lid.rotateZ(Math.PI / 2);
  lid.scale(1, 0.66, 1);
  p.add(lid, dark, [0, 0.11, 0]);
  for (const x of [-0.3, 0.3]) {
    p.box([0.07, 0.44, 0.62], gold, [x, -0.1, 0]);
    const strap = new THREE.CylinderGeometry(0.305, 0.305, 0.07, 10, 1, false, 0, Math.PI);
    strap.rotateZ(Math.PI / 2);
    strap.scale(1, 0.66, 1);
    p.add(strap, gold, [x, 0.11, 0]);
  }
  p.box([0.12, 0.14, 0.03], gold, [0, 0.06, 0.31]);
};

/** A turned profile (x = radius, y = height) spun around +Y. */
const lathe = (profile: ReadonlyArray<readonly [number, number]>, segments: number) =>
  new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );

/** Lies on its side along +X, like its row of collision spheres (radius 0.27, ends at +/-0.49). */
const keg = (p: PartList, c: readonly string[]) => {
  const wood = mat(c[0] ?? '#a0612f');
  const dark = mat(c[1] ?? '#5b3a1d');
  const hoop = mat(c[2] ?? '#b9bec4', 'metal');
  const along = rz(-Math.PI / 2);
  const bulge = (y: number) => 0.225 + 0.045 * Math.cos((y / 0.47) * (Math.PI / 2));
  const profile: Array<[number, number]> = [[0, -0.47]];
  for (let i = 0; i <= 8; i++) {
    const y = -0.47 + (0.94 * i) / 8;
    profile.push([bulge(y), y]);
  }
  profile.push([0, 0.47]);
  p.add(lathe(profile, 14), wood, [0, 0, 0], along);
  // Iron hoops, and dark staves so a rolling barrel visibly turns.
  for (const y of [-0.36, -0.12, 0.12, 0.36]) {
    const r = bulge(y) + 0.008;
    p.add(new THREE.CylinderGeometry(r, r, 0.04, 14), hoop, [y, 0, 0], along);
  }
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    // The strip's thin (Y) side faces outward: rotate +Y onto (0, sin a, cos a).
    p.box([0.5, 0.016, 0.035], dark, [0, Math.sin(a) * 0.262, Math.cos(a) * 0.262], rx(Math.PI / 2 - a));
  }
  p.add(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 6), dark, [0, 0.27, 0]);
};

/** Blue-and-white porcelain inside its collision cylinder (radius 0.2, height 0.66). */
const vase = (p: PartList, c: readonly string[]) => {
  const blue = mat(c[0] ?? '#2f6fb0', 'gloss');
  const white = mat(c[1] ?? '#f4f1e8', 'gloss');
  const gold = mat(c[2] ?? '#c9a227', 'metal');
  p.add(
    lathe(
      [
        [0, -0.33],
        [0.14, -0.33],
        [0.19, -0.2],
        [0.198, -0.08],
        [0.17, 0.06],
        [0.1, 0.18],
        [0.085, 0.26],
        [0.125, 0.33],
        [0.11, 0.33],
        [0, 0.3],
      ],
      14,
    ),
    white,
  );
  p.add(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 14), blue, [0, -0.12, 0]);
  p.add(new THREE.CylinderGeometry(0.096, 0.1, 0.05, 12), blue, [0, 0.2, 0]);
  const rim = new THREE.TorusGeometry(0.12, 0.012, 5, 14);
  rim.rotateX(Math.PI / 2);
  p.add(rim, gold, [0, 0.325, 0]);
};

/** Pig-iron ingots strapped into one low block (collision box 1.0 x 0.22 x 0.72). */
const ballast = (p: PartList, c: readonly string[]) => {
  const iron = mat(c[0] ?? '#5d6168', 'metal');
  const dark = mat(c[1] ?? '#3c3f44', 'metal');
  const yellow = mat(c[2] ?? '#e0b43a');
  p.box([1.0, 0.22, 0.72], iron);
  for (const z of [-0.12, 0.12]) p.box([1.0, 0.01, 0.025], dark, [0, 0.111, z]);
  for (const x of [-0.43, 0.43]) p.box([0.07, 0.226, 0.726], yellow, [x, 0, 0]);
  for (const x of [-0.25, 0.25]) p.box([0.08, 0.05, 0.08], dark, [x, 0.13, 0]);
};

/** A ribbed, top-heavy shipping container (collision box 0.64 x 1.5 x 0.64). */
const tall = (p: PartList, c: readonly string[]) => {
  const green = mat(c[0] ?? '#2e8a6e');
  const rib = mat(c[1] ?? '#1f5f4c');
  const label = mat(c[2] ?? '#f0e6c8');
  p.box([0.62, 1.48, 0.62], green);
  p.box([0.64, 0.08, 0.64], rib, [0, 0.71, 0]);
  p.box([0.64, 0.06, 0.64], rib, [0, -0.72, 0]);
  for (const t of [-0.16, 0, 0.16]) {
    p.box([0.04, 1.3, 0.016], rib, [t, 0, 0.316]);
    p.box([0.04, 1.3, 0.016], rib, [t, 0, -0.316]);
    p.box([0.016, 1.3, 0.04], rib, [0.316, 0, t]);
    p.box([0.016, 1.3, 0.04], rib, [-0.316, 0, t]);
  }
  // "This side up" plate near the top, where its weight sits.
  p.box([0.3, 0.16, 0.02], label, [0, 0.46, 0.33]);
  p.box([0.04, 0.1, 0.024], rib, [0, 0.45, 0.332]);
  p.add(new THREE.ConeGeometry(0.05, 0.05, 4), rib, [0, 0.52, 0.335]);
};

const BUILDERS: Record<CargoId, (p: PartList, c: readonly string[]) => void> = {
  crate,
  watermelon,
  fridge,
  anvil,
  piano,
  barrel,
  safe,
  duck,
  plank,
  chest,
  keg,
  vase,
  ballast,
  tall,
};

/** Merged geometry per material, cached per cargo id. */
const cache = new Map<CargoId, Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }>>();

const buildMerged = (id: CargoId) => {
  let merged = cache.get(id);
  if (merged) return merged;
  const def = getCargoDef(id);
  const parts = new PartList();
  BUILDERS[id](parts, def.palette);
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const part of parts.parts) {
    // Keep only the attributes every part shares so geometries can merge.
    for (const name of Object.keys(part.geometry.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color') part.geometry.deleteAttribute(name);
    }
    const list = byMaterial.get(part.material) ?? [];
    list.push(part.geometry);
    byMaterial.set(part.material, list);
  }
  const [cx, cy, cz] = def.centerOfMass;
  merged = [];
  for (const [material, geometries] of byMaterial) {
    const geometry = mergeGeometries(geometries, false);
    if (!geometry) throw new Error(`Could not merge geometry for ${id}`);
    geometry.translate(-cx, -cy, -cz);
    geometry.computeBoundingSphere();
    merged.push({ geometry, material });
  }
  cache.set(id, merged);
  return merged;
};

/** A renderable model of a cargo item, origin at its centre of mass. */
export const buildCargoMesh = (id: CargoId, options: { ghost?: boolean } = {}): THREE.Group => {
  const group = new THREE.Group();
  group.name = `cargo:${id}`;
  for (const { geometry, material } of buildMerged(id)) {
    const mesh = new THREE.Mesh(geometry, options.ghost ? ghostOf(material) : material);
    mesh.castShadow = !options.ghost;
    mesh.receiveShadow = !options.ghost;
    group.add(mesh);
  }
  return group;
};
