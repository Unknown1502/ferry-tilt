import * as THREE from 'three';
import type { CargoId } from '../../shared/game/cargo';
import { buildCargoMesh } from './cargoMesh';

const isUnder = (object: THREE.Object3D, root: THREE.Object3D): boolean => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (o === root) return true;
  return false;
};

export type FootprintRect = { minX: number; maxX: number; minZ: number; maxZ: number };

/**
 * The aiming aid: a translucent copy of the selected item hanging from a crane
 * rope, a footprint outline projected onto whatever is below it, and a dashed
 * drop line. The footprint is what players aim with in 3D.
 *
 * The rope is a real part of the metaphor (the crane holds the item until Drop),
 * but it is only a hint: it fades out a few metres above the hook, so it never
 * runs the height of the screen behind the header. The footprint is green when
 * the item will land on the bare deck and amber when it will land on cargo
 * already aboard; both are read from the same rays that place the outline, so
 * nothing here is a rule of its own (an aimed item can always be dropped).
 */
const DECK = '#2f8a4f';
const STACK = '#d99a1c';
/** How far above the hook the rope reaches before it has faded away, m. */
const ROPE_LENGTH = 5;
export class AimPreview {
  readonly group = new THREE.Group();
  readonly #ghosts = new Map<CargoId, THREE.Group>();
  readonly #holder = new THREE.Group();
  readonly #rope: THREE.Mesh;
  readonly #hook: THREE.Mesh;
  readonly #outline: THREE.LineLoop;
  readonly #outlinePos: THREE.BufferAttribute;
  readonly #dropLine: THREE.Line;
  readonly #dropPos: THREE.BufferAttribute;
  readonly #dropDist: THREE.BufferAttribute;
  readonly #dot: THREE.Mesh;
  readonly #raycaster = new THREE.Raycaster();
  readonly #down = new THREE.Vector3(0, -1, 0);
  readonly #origin = new THREE.Vector3();
  readonly #outlineMat: THREE.LineBasicMaterial;
  readonly #dotMat: THREE.MeshBasicMaterial;
  #stacked: boolean | null = null;
  #current: CargoId | null = null;

  constructor() {
    this.group.name = 'aim-preview';
    this.group.add(this.#holder);

    const ink = '#16324a';
    const ropeGeometry = new THREE.CylinderGeometry(0.018, 0.018, 1, 5, 8).translate(0, 0.5, 0);
    // Alpha runs from solid at the hook to nothing at the top (a 4-channel vertex colour).
    const ropePos = ropeGeometry.getAttribute('position');
    const ropeColor = new THREE.BufferAttribute(new Float32Array(ropePos.count * 4), 4);
    for (let i = 0; i < ropePos.count; i++) ropeColor.setXYZW(i, 1, 1, 1, Math.max(0, 1 - ropePos.getY(i)) ** 1.5);
    ropeGeometry.setAttribute('color', ropeColor);
    this.#rope = new THREE.Mesh(
      ropeGeometry,
      new THREE.MeshStandardMaterial({ color: '#6b5a44', roughness: 0.9, vertexColors: true, transparent: true, depthWrite: false })
    );
    this.#hook = new THREE.Mesh(
      new THREE.TorusGeometry(0.07, 0.022, 5, 10),
      new THREE.MeshStandardMaterial({ color: '#4a4f57', metalness: 0.6, roughness: 0.4 })
    );
    this.group.add(this.#rope, this.#hook);

    this.#outlinePos = new THREE.BufferAttribute(new Float32Array(4 * 3), 3);
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', this.#outlinePos);
    this.#outlineMat = new THREE.LineBasicMaterial({ color: DECK, transparent: true, opacity: 0.95 });
    this.#outline = new THREE.LineLoop(og, this.#outlineMat);
    this.#outline.frustumCulled = false;

    this.#dropPos = new THREE.BufferAttribute(new Float32Array(2 * 3), 3);
    // Dash distances, updated in place. Line.computeLineDistances() would
    // replace this attribute, and so allocate a GPU buffer, on every frame.
    this.#dropDist = new THREE.BufferAttribute(new Float32Array(2), 1);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', this.#dropPos);
    dg.setAttribute('lineDistance', this.#dropDist);
    this.#dropLine = new THREE.Line(
      dg,
      new THREE.LineDashedMaterial({ color: ink, dashSize: 0.12, gapSize: 0.09, transparent: true, opacity: 0.7 })
    );
    this.#dropLine.frustumCulled = false;

    this.#dotMat = new THREE.MeshBasicMaterial({ color: DECK, transparent: true, opacity: 0.9, depthWrite: false });
    this.#dot = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.13, 20).rotateX(-Math.PI / 2), this.#dotMat);
    this.group.add(this.#outline, this.#dropLine, this.#dot);
  }

  setItem(id: CargoId | null): void {
    if (id === this.#current) return;
    this.#current = id;
    this.#holder.clear();
    if (!id) return;
    let ghost = this.#ghosts.get(id);
    if (!ghost) {
      ghost = buildCargoMesh(id, { ghost: true });
      this.#ghosts.set(id, ghost);
    }
    this.#holder.add(ghost);
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  /**
   * Place the hanging item (centre of mass at x, y, z) and project its
   * footprint down onto `targets` (ferry and cargo meshes).
   */
  update(
    x: number,
    y: number,
    z: number,
    quarterTurns: number,
    topOffset: number,
    bottomOffset: number,
    rect: FootprintRect,
    targets: THREE.Object3D[]
  ): void {
    this.#holder.position.set(x, y, z);
    this.#holder.rotation.set(0, (quarterTurns * Math.PI) / 2, 0);

    const top = y + topOffset;
    this.#hook.position.set(x, top + 0.07, z);
    this.#rope.position.set(x, top + 0.14, z);
    this.#rope.scale.set(1, ROPE_LENGTH, 1);

    // Highest surface under the centre and the four footprint corners.
    const bottom = y - bottomOffset;
    let landing = -Infinity;
    let landsOnCargo = false;
    const deck = targets[0];
    const probe = (px: number, pz: number) => {
      this.#origin.set(px, bottom - 0.01, pz);
      this.#raycaster.set(this.#origin, this.#down);
      this.#raycaster.far = 12;
      const hit = this.#raycaster.intersectObjects(targets, true)[0];
      if (!hit) return;
      if (hit.point.y > landing) landing = hit.point.y;
      if (deck && !isUnder(hit.object, deck)) landsOnCargo = true;
    };
    probe(x, z);
    const x0 = x + rect.minX;
    const x1 = x + rect.maxX;
    const z0 = z + rect.minZ;
    const z1 = z + rect.maxZ;
    probe(x0 + 0.02, z0 + 0.02);
    probe(x1 - 0.02, z0 + 0.02);
    probe(x0 + 0.02, z1 - 0.02);
    probe(x1 - 0.02, z1 - 0.02);
    if (!Number.isFinite(landing)) landing = 0;
    if (landsOnCargo !== this.#stacked) {
      this.#stacked = landsOnCargo;
      this.#outlineMat.color.set(landsOnCargo ? STACK : DECK);
      this.#dotMat.color.set(landsOnCargo ? STACK : DECK);
    }

    const ly = landing + 0.012;
    const o = this.#outlinePos;
    o.setXYZ(0, x0, ly, z0);
    o.setXYZ(1, x1, ly, z0);
    o.setXYZ(2, x1, ly, z1);
    o.setXYZ(3, x0, ly, z1);
    o.needsUpdate = true;

    this.#dot.position.set(x, ly, z);
    this.#dropPos.setXYZ(0, x, bottom, z);
    this.#dropPos.setXYZ(1, x, ly, z);
    this.#dropPos.needsUpdate = true;
    this.#dropDist.setX(1, Math.abs(bottom - ly));
    this.#dropDist.needsUpdate = true;
  }
}
