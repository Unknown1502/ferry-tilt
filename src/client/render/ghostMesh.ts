import * as THREE from 'three';
import type { FerryParams } from '../../shared/sim/config';
import { buildFerryMesh } from './ferryMesh';

const TINT = new THREE.Color('#7fe3f0');
const cache = new Map<string, THREE.MeshStandardMaterial>();

/** A see-through, cyan-tinted stand-in for a solid material, so the ghost cannot be mistaken for the live ferry. */
const ghostMaterial = (source: THREE.Material): THREE.MeshStandardMaterial => {
  const base = source instanceof THREE.MeshStandardMaterial ? source.color : new THREE.Color('#ffffff');
  const key = base.getHexString();
  let m = cache.get(key);
  if (!m) {
    const color = base.clone().lerp(TINT, 0.65);
    m = new THREE.MeshStandardMaterial({
      color,
      emissive: color.clone().multiplyScalar(0.35),
      flatShading: true,
      roughness: 0.6,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    cache.set(key, m);
  }
  return m;
};

/**
 * The personal-best ghost: the ferry's own hull, translucent and tinted. It is
 * only a picture: it has no physics body, casts no shadow and is never read by
 * the simulation, so it cannot touch the live ferry or her cargo.
 */
export const buildGhostFerry = (ferry: FerryParams): THREE.Group => {
  const group = buildFerryMesh(ferry);
  group.name = 'ghost-ferry';
  group.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.material = ghostMaterial(node.material instanceof THREE.Material ? node.material : new THREE.MeshStandardMaterial());
      node.castShadow = false;
      node.receiveShadow = false;
      node.renderOrder = 2;
    }
  });
  group.visible = false;
  return group;
};
