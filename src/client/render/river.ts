import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ContractMarker } from '../../shared/game/contract';
import { DOCK, dockFor, offsetPoint, routePoint, type VoyageSimConfig } from '../../shared/sim/voyage';
import { mat } from './materials';

/** A small deterministic hash in [0, 1): scenery is the same for every player, never `Math.random()`. */
const hash = (i: number, salt: number): number => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const SHORE = 1.7;
const LAND = 34;

/** The docking zone as drawn: where the ferry's hull must come to rest. */
export type DockZoneState = { aligned: boolean; fraction: number };

/**
 * The river as scenery: banks, trees, rocks, a bridge, buoys, both quays and a
 * marked docking zone. Built once from the voyage's world and never touched by
 * the physics; everything is deterministic so every player sees the same river.
 */
export class RiverScene {
  readonly group = new THREE.Group();
  readonly #zoneMat: THREE.MeshBasicMaterial;
  readonly #fill: THREE.Mesh;
  readonly #storms: THREE.Group[] = [];
  /** The contract buoy's ring, when the day has an Explorer contract. */
  #contractRing: THREE.MeshBasicMaterial | null = null;

  constructor(world: VoyageSimConfig, contractMarker: ContractMarker | null = null) {
    this.group.name = 'river';
    if (contractMarker) this.#addContractBuoy(contractMarker);
    this.#addBanks(world);
    this.#addTrees(world);
    this.#addObstacles(world);
    this.#addBuoys(world);
    this.#addPorts(world);
    this.#addStorms(world);

    // The docking zone: the hull's footprint at the stop point, outlined, with a fill that grows while the berth is held.
    const dock = dockFor(world.route);
    const w = 4.5;
    const d = 3.1;
    this.#zoneMat = new THREE.MeshBasicMaterial({ color: '#f2b441', transparent: true, opacity: 0.55, depthWrite: false });
    const outline = new THREE.Shape();
    outline.moveTo(-w / 2, -d / 2);
    outline.lineTo(w / 2, -d / 2);
    outline.lineTo(w / 2, d / 2);
    outline.lineTo(-w / 2, d / 2);
    outline.closePath();
    const hole = new THREE.Path();
    const t = 0.16;
    hole.moveTo(-w / 2 + t, -d / 2 + t);
    hole.lineTo(-w / 2 + t, d / 2 - t);
    hole.lineTo(w / 2 - t, d / 2 - t);
    hole.lineTo(w / 2 - t, -d / 2 + t);
    hole.closePath();
    outline.holes.push(hole);
    const zone = new THREE.Mesh(new THREE.ShapeGeometry(outline), this.#zoneMat);
    const place = (m: THREE.Object3D): void => {
      m.rotation.order = 'YXZ';
      m.rotation.x = -Math.PI / 2;
      m.rotation.y = -dock.heading;
      m.position.set(dock.x - Math.cos(dock.heading) * DOCK.stopDistance, 0.09, dock.z - Math.sin(dock.heading) * DOCK.stopDistance);
    };
    place(zone);
    this.#fill = new THREE.Mesh(
      new THREE.PlaneGeometry(w - 0.5, d - 0.5),
      new THREE.MeshBasicMaterial({ color: '#59c27a', transparent: true, opacity: 0.45, depthWrite: false })
    );
    place(this.#fill);
    this.#fill.position.y = 0.1;
    this.#fill.scale.set(0.001, 1, 1);
    this.group.add(zone, this.#fill);
  }

  /** Colour the docking zone: amber while off the mark, green when aligned, filling as the berth is held. */
  setDock(state: DockZoneState): void {
    this.#zoneMat.color.set(state.aligned ? '#59c27a' : '#f2b441');
    this.#zoneMat.opacity = state.aligned ? 0.85 : 0.55;
    this.#fill.scale.x = Math.max(0.001, Math.min(1, state.fraction));
  }

  /** The contract buoy's ring: gold until the ferry has passed it, then green. */
  setContractReached(reached: boolean): void {
    this.#contractRing?.color.set(reached ? '#59c27a' : '#f2b441');
  }

  /** A tall gold buoy with a flag and a flat ring on the water that shows how close counts. */
  #addContractBuoy(m: ContractMarker): void {
    const g = new THREE.Group();
    g.name = 'contract-buoy';
    g.position.set(m.x, 0, m.z);
    const gold = mat('#f2b441');
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 0.8, 10), gold);
    body.position.y = 0.2;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), mat('#6b4b2a'));
    mast.position.y = 1.6;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55), new THREE.MeshBasicMaterial({ color: '#f2b441', side: THREE.DoubleSide }));
    flag.position.set(0.45, 2.45, 0);
    this.#contractRing = new THREE.MeshBasicMaterial({ color: '#f2b441', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(m.radius - 0.14, m.radius, 56), this.#contractRing);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.07;
    g.add(body, mast, flag, ring);
    this.group.add(g);
  }

  /** Storm clouds drift slowly so a storm looks alive; presentation only. */
  update(seconds: number): void {
    for (const [i, cloud] of this.#storms.entries()) cloud.rotation.y = seconds * 0.04 * (i % 2 === 0 ? 1 : -1);
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.InstancedMesh) o.geometry.dispose();
    });
  }

  #addBanks(world: VoyageSimConfig): void {
    const { nodes } = world.route;
    const rows = [
      { to: SHORE, y: 0.28, color: '#e9d6a6' },
      { to: 12, y: 0.55, color: '#8bb872' },
      { to: LAND, y: 2.4, color: '#6fa05f' },
    ];
    const offsets = [0, ...rows.map((r) => r.to)];
    for (const side of [-1, 1] as const) {
      const positions: number[] = [];
      const colors: number[] = [];
      const index: number[] = [];
      const col = new THREE.Color();
      nodes.forEach((n, i) => {
        offsets.forEach((off, k) => {
          const lateral = side * (n.halfWidth + off);
          const y = k === 0 ? -0.12 : (rows[k - 1]?.y ?? 0) + (k >= 2 ? (hash(i, k * 7 + side) - 0.5) * 0.5 * k : 0);
          positions.push(n.x - Math.sin(n.heading) * lateral, y, n.z + Math.cos(n.heading) * lateral);
          col.set(rows[Math.max(0, k - 1)]?.color ?? '#8bb872').offsetHSL(0, 0, (hash(i, k) - 0.5) * 0.04);
          colors.push(col.r, col.g, col.b);
        });
      });
      const stride = offsets.length;
      for (let i = 0; i < nodes.length - 1; i++) {
        for (let k = 0; k < stride - 1; k++) {
          const a = i * stride + k;
          index.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide }));
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  #addTrees(world: VoyageSimConfig): void {
    const { route } = world;
    const spots: Array<{ x: number; z: number; k: number }> = [];
    for (let i = 0; i < route.length / 7; i++) {
      for (const side of [-1, 1]) {
        const s = i * 7 + hash(i, side) * 5;
        const hw = routePoint(route, s).halfWidth;
        const p = offsetPoint(route, s, side * (hw + 3.2 + hash(i, side + 5) * 9));
        spots.push({ x: p.x, z: p.z, k: hash(i, side + 11) });
      }
    }
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.18, 1.1, 5), mat('#7a4f2a'), spots.length);
    const crown = new THREE.InstancedMesh(new THREE.ConeGeometry(0.85, 2.2, 6), mat('#3f7d4a'), spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (const [i, t] of spots.entries()) {
      const size = 0.8 + t.k * 0.9;
      const scale = new THREE.Vector3(size, size, size);
      trunk.setMatrixAt(i, m.compose(new THREE.Vector3(t.x, 0.7 + size * 0.1, t.z), q, scale));
      crown.setMatrixAt(i, m.compose(new THREE.Vector3(t.x, 0.7 + 1.9 * size, t.z), q, scale));
    }
    trunk.castShadow = true;
    crown.castShadow = true;
    this.group.add(trunk, crown);
  }

  #addObstacles(world: VoyageSimConfig): void {
    const rock = mat('#8d9693');
    const rockDark = mat('#6e7774');
    const foam = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false });
    const stone = mat('#a57c5b');
    const piers = world.obstacles.filter((o) => o.kind === 'pier');
    for (const [i, o] of world.obstacles.entries()) {
      if (o.kind === 'pier') {
        const column = new THREE.Mesh(new THREE.CylinderGeometry(o.radius * 0.9, o.radius, 7.5, 10), stone);
        column.position.set(o.x, 3.2, o.z);
        column.castShadow = true;
        this.group.add(column);
      } else {
        const g = new THREE.Mesh(new THREE.IcosahedronGeometry(o.radius, 0), i % 2 === 0 ? rock : rockDark);
        g.scale.set(1, 0.85, 0.9);
        g.rotation.y = hash(i, 3) * 6;
        g.position.set(o.x, o.radius * 0.35, o.z);
        g.castShadow = true;
        this.group.add(g);
      }
      const ring = new THREE.Mesh(new THREE.RingGeometry(o.radius * 1.02, o.radius * 1.5, 18), foam);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(o.x, 0.06, o.z);
      this.group.add(ring);
    }
    // A deck joins every pair of piers that stand side by side, and runs bank to bank.
    const used = new Set<number>();
    piers.forEach((a, i) => {
      if (used.has(i)) return;
      const j = piers.findIndex((b, k) => k > i && !used.has(k) && Math.hypot(a.x - b.x, a.z - b.z) < 14);
      const b = piers[j];
      if (!b) return;
      used.add(i);
      used.add(j);
      const span = Math.hypot(a.x - b.x, a.z - b.z) + 2 * 9;
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(span, 0.6, 4.4),
        new THREE.MeshStandardMaterial({ color: '#c9b79b', flatShading: true, roughness: 0.8, transparent: true, opacity: 0.6 })
      );
      deck.position.set((a.x + b.x) / 2, 4.7, (a.z + b.z) / 2);
      deck.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
      deck.castShadow = true;
      this.group.add(deck);
    });
  }

  #addBuoys(world: VoyageSimConfig): void {
    const { route } = world;
    const geos: Record<'red' | 'green', THREE.BufferGeometry[]> = { red: [], green: [] };
    for (let s = 20; s < route.length - 24; s += 22) {
      const hw = routePoint(route, s).halfWidth;
      for (const [side, key] of [
        [-1, 'red'],
        [1, 'green'],
      ] as const) {
        const p = offsetPoint(route, s, side * (hw - 0.45));
        const body = new THREE.CylinderGeometry(0.22, 0.32, 0.6, 8).toNonIndexed();
        body.translate(p.x, 0.12, p.z);
        const cap = new THREE.ConeGeometry(0.18, 0.5, 8).toNonIndexed();
        cap.translate(p.x, 0.62, p.z);
        geos[key].push(body, cap);
      }
    }
    for (const [key, material] of [
      ['red', mat('#d8443a')],
      ['green', mat('#3fa46a')],
    ] as const) {
      const list = geos[key];
      for (const g of list) g.deleteAttribute('uv');
      const merged = list.length > 0 ? mergeGeometries(list) : null;
      if (merged) this.group.add(new THREE.Mesh(merged, material));
    }
  }

  #addPorts(world: VoyageSimConfig): void {
    const { route } = world;
    const stone = mat('#b9b2a2');
    const wood = mat('#9a6b3d');
    const build = (x: number, z: number, heading: number, hw: number, label: 'start' | 'end'): void => {
      const g = new THREE.Group();
      const quay = new THREE.Mesh(new THREE.BoxGeometry(8, 1.1, 2 * (hw + SHORE + 6)), stone);
      quay.position.set(4, -0.05, 0);
      quay.castShadow = true;
      quay.receiveShadow = true;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.08, 2 * (hw + SHORE + 5.6)), wood);
      deck.position.set(4, 0.53, 0);
      g.add(quay, deck);
      for (const lat of [-3.2, 3.2]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.7, 8), mat('#2b2b2b'));
        post.position.set(0.7, 0.9, lat);
        g.add(post);
      }
      const shed = new THREE.Mesh(new THREE.BoxGeometry(4, 2.4, 6), mat('#f1e8d2'));
      shed.position.set(5.5, 1.75, hw * 0.55);
      const top = new THREE.Mesh(new THREE.ConeGeometry(4.6, 1.4, 4), mat('#b4473c'));
      top.position.set(5.5, 3.65, hw * 0.55);
      top.rotation.y = Math.PI / 4;
      g.add(shed, top);
      // A tall mast with a flag marks the quay from far away: red at Port A, navy at the destination.
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 6, 6), mat('#e8e4d8'));
      mast.position.set(3, 3.5, -hw * 0.5);
      const flag = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 1.6), mat(label === 'start' ? '#d8443a' : '#16324a'));
      flag.position.set(3, 6.0, -hw * 0.5 + 0.8);
      g.add(mast, flag);
      g.position.set(x, 0, z);
      g.rotation.y = -heading;
      this.group.add(g);
    };
    const end = dockFor(route);
    build(end.x, end.z, end.heading, end.halfWidth, 'end');
    const first = routePoint(route, 0);
    // The start quay is behind the stern, facing the river: turned half a turn.
    build(first.x - Math.cos(first.heading) * 4.2, first.z - Math.sin(first.heading) * 4.2, first.heading + Math.PI, first.halfWidth, 'start');
  }

  #addStorms(world: VoyageSimConfig): void {
    const cloud = mat('#59606b');
    for (const [i, s] of world.storms.entries()) {
      const g = new THREE.Group();
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2 + hash(i, k) * 0.6;
        const r = s.radius * (0.15 + hash(k, 5 + i) * 0.75);
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(5 + hash(k, 9) * 4, 1), cloud);
        puff.scale.set(1.5, 0.5, 1.2);
        puff.position.set(Math.cos(a) * r, 15 + hash(k, 2) * 3, Math.sin(a) * r);
        g.add(puff);
      }
      g.position.set(s.x, 0, s.z);
      this.#storms.push(g);
      this.group.add(g);
    }
  }
}
