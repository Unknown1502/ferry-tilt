import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FerryParams } from '../../shared/sim/config';
import { mat } from './materials';

const PLANK_TONES = ['#c88a4b', '#bd7f41', '#d29658', '#c4874a'];

/**
 * The ferry: navy hull with a cream sheer stripe, a planked deck and the low
 * rim that the physics also has. Visual dimensions match the collision boxes
 * exactly; the group origin is the hull's centre of mass, like the body.
 */
export const buildFerryMesh = (ferry: FerryParams): THREE.Group => {
  const [hx, hy, hz] = ferry.halfExtents;
  const group = new THREE.Group();
  group.name = 'ferry';

  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.deleteAttribute('uv');
    ng.translate(x, y, z);
    const list = byMat.get(m) ?? [];
    list.push(ng);
    byMat.set(m, list);
  };
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) =>
    add(new THREE.BoxGeometry(w, h, d), m, x, y, z);

  const navy = mat('#1f4a63');
  const cream = mat('#f3ecd9');
  const darkWood = mat('#7a4f2a');
  const stripeTop = hy - 0.02;

  // Hull: navy below, cream sheer stripe above, dark sub-deck showing in plank gaps.
  box(2 * hx, 2 * hy - 0.22, 2 * hz, navy, 0, -0.11, 0);
  box(2 * hx + 0.02, 0.2, 2 * hz + 0.02, cream, 0, stripeTop - 0.1, 0);
  box(2 * hx - 0.04, 0.02, 2 * hz - 0.04, darkWood, 0, hy - 0.02, 0);

  // Deck planks run along the length, top flush with the physics deck (y = hy).
  const planks = 10;
  const pitch = (2 * hz - 2 * ferry.rimThickness) / planks;
  for (let i = 0; i < planks; i++) {
    const z = -hz + ferry.rimThickness + pitch * (i + 0.5);
    box(2 * hx - 2 * ferry.rimThickness, 0.02, pitch - 0.025, mat(PLANK_TONES[i % PLANK_TONES.length] ?? '#c88a4b'), 0, hy - 0.01, z);
  }

  // Rim, matching the physics rim boxes.
  if (ferry.rimHeight > 0) {
    const rh = ferry.rimHeight;
    const rt = ferry.rimThickness;
    const y = hy + rh / 2;
    for (const z of [hz - rt / 2, -hz + rt / 2]) box(2 * hx, rh, rt, darkWood, 0, y, z);
    for (const x of [hx - rt / 2, -hx + rt / 2]) box(rt, rh, 2 * hz - 2 * rt, darkWood, x, y, 0);
  }

  // Tyre fenders and life rings on the hull sides (decorative, outside the deck).
  const tyre = new THREE.TorusGeometry(0.13, 0.055, 6, 10);
  for (const x of [-1.5, 0.2, 1.6]) {
    for (const side of [1, -1]) add(tyre.clone(), mat('#2a2c30'), x, -0.02, side * (hz + 0.06));
  }
  const ring = new THREE.TorusGeometry(0.17, 0.05, 6, 14);
  for (const side of [1, -1]) add(ring.clone(), mat('#f2672e'), -0.75, 0.0, side * (hz + 0.05));

  // Bow and stern bumpers.
  for (const side of [1, -1]) box(0.06, 0.16, 2 * hz - 0.3, darkWood, side * (hx + 0.03), 0.05, 0);

  const [cx, cy, cz] = ferry.centerOfMass;
  for (const [material, geometries] of byMat) {
    const merged = mergeGeometries(geometries, false);
    if (!merged) throw new Error('Could not merge ferry geometry');
    merged.translate(-cx, -cy, -cz);
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
};

/**
 * A thin, glossy sheet of rainwater over the planks for wet-deck days. A child
 * of the ferry mesh (whose origin is the hull's centre of mass), so it tilts
 * with her.
 */
export const buildWetDeck = (ferry: FerryParams): THREE.Mesh => {
  const [hx, hy, hz] = ferry.halfExtents;
  const rt = ferry.rimThickness;
  const geometry = new THREE.PlaneGeometry(2 * hx - 2 * rt, 2 * hz - 2 * rt);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: '#4d7f93',
    transparent: true,
    opacity: 0.32,
    roughness: 0.06,
    metalness: 0.15,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  const [cx, cy, cz] = ferry.centerOfMass;
  mesh.position.set(-cx, hy + 0.004 - cy, -cz);
  mesh.receiveShadow = true;
  mesh.name = 'wet-deck';
  return mesh;
};

/** The anchor line from the bow down into the water, shown while the anchor holds. */
export const buildAnchorLine = (ferry: FerryParams): THREE.Group => {
  const [hx, hy] = ferry.halfExtents;
  const [cx, cy, cz] = ferry.centerOfMass;
  const group = new THREE.Group();
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 5), mat('#2a2c30', 'metal'));
  // Slanting forward and down from the bow rail into the water.
  chain.position.set(hx + 0.45, hy - 1.05, 0);
  chain.rotation.z = 0.45;
  const fairlead = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.025, 5, 10), mat('#b8913a', 'metal'));
  fairlead.position.set(hx + 0.02, hy + 0.05, 0);
  fairlead.rotation.y = Math.PI / 2;
  group.add(chain, fairlead);
  group.position.set(-cx, -cy, -cz);
  group.visible = false;
  group.name = 'anchor-line';
  return group;
};
