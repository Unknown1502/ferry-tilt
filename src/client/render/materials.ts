import * as THREE from 'three';

/**
 * Shared, cached materials. Everything is flat-shaded low-poly; colours are
 * the only per-item variation, so a small cache keeps material count (and
 * shader program switches) low.
 */
type Finish = 'matte' | 'gloss' | 'metal';

const solid = new Map<string, THREE.MeshStandardMaterial>();
const ghost = new Map<string, THREE.MeshStandardMaterial>();

const params = (finish: Finish) => {
  switch (finish) {
    case 'gloss':
      return { roughness: 0.28, metalness: 0.05 };
    case 'metal':
      return { roughness: 0.4, metalness: 0.55 };
    default:
      return { roughness: 0.78, metalness: 0 };
  }
};

export const mat = (color: string, finish: Finish = 'matte'): THREE.MeshStandardMaterial => {
  const key = `${color}|${finish}`;
  let m = solid.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, flatShading: true, ...params(finish) });
    solid.set(key, m);
  }
  return m;
};

/** Translucent stand-in used for the hanging placement preview. */
export const ghostOf = (source: THREE.Material): THREE.MeshStandardMaterial => {
  const color = source instanceof THREE.MeshStandardMaterial ? `#${source.color.getHexString()}` : '#ffffff';
  const vertexColors = source.vertexColors;
  const key = `${color}|${vertexColors}`;
  let m = ghost.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      vertexColors,
      flatShading: true,
      roughness: 0.6,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      emissive: new THREE.Color(color).multiplyScalar(vertexColors ? 0.05 : 0.25),
    });
    ghost.set(key, m);
  }
  return m;
};

/** Vertex-coloured variant for meshes that carry their own colours (melon stripes). */
export const vertexColorMat = (() => {
  let m: THREE.MeshStandardMaterial | null = null;
  return () => {
    m ??= new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.55 });
    return m;
  };
})();
