import * as THREE from 'three';

type Particle = { pos: THREE.Vector3; vel: THREE.Vector3; life: number; maxLife: number; size: number };
type Flake = { pos: THREE.Vector3; vel: THREE.Vector3; axis: THREE.Vector3; angle: number; spin: number; life: number };

const CONFETTI_COLORS = ['#f5c542', '#d8443a', '#2b7a8c', '#3fa46a', '#f7f4ea', '#e8a33d'];

/** Rain falls through this box around the ferry (m). */
const RAIN_BOX = { x: 6, y: 7, z: 5 };
const RAIN_SPEED = 9;

/**
 * Pooled visual effects: water splashes (expanding ring + droplets),
 * deck-impact dust puffs, a wake ring around the hull after heavy landings,
 * confetti for a delivery, porcelain shards when the vase breaks, and rain on
 * wet-deck days. Instanced meshes keep each effect to one draw call; nothing
 * is allocated after construction.
 */
export class Fx {
  readonly #droplets: THREE.InstancedMesh;
  readonly #dust: THREE.InstancedMesh;
  readonly #confetti: THREE.InstancedMesh;
  readonly #shards: THREE.InstancedMesh;
  readonly #shardParts: Flake[] = [];
  readonly #rain: THREE.InstancedMesh;
  readonly #rainDrops: THREE.Vector3[] = [];
  #raining = false;
  readonly #flakes: Flake[] = [];
  readonly #rings: THREE.Mesh[] = [];
  readonly #ringLife: number[] = [];
  /** Per ring: start and end radius (m) and peak opacity. */
  readonly #ringShape: Array<{ from: number; to: number; opacity: number; stretchX: number }> = [];
  readonly #drops: Particle[] = [];
  readonly #puffs: Particle[] = [];
  readonly #m = new THREE.Matrix4();
  readonly #q = new THREE.Quaternion();
  readonly #s = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const dropCount = 72;
    this.#droplets = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.07, 0),
      new THREE.MeshStandardMaterial({ color: '#e6f6f6', roughness: 0.2, flatShading: true }),
      dropCount
    );
    const dustCount = 36;
    this.#dust = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.11, 0),
      new THREE.MeshStandardMaterial({ color: '#f1e6cc', roughness: 1, flatShading: true }),
      dustCount
    );
    const flakeCount = 90;
    this.#confetti = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.1, 0.06),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
      flakeCount
    );
    const color = new THREE.Color();
    for (let i = 0; i < flakeCount; i++) {
      this.#confetti.setColorAt(i, color.set(CONFETTI_COLORS[i % CONFETTI_COLORS.length] ?? '#f5c542'));
      this.#flakes.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), axis: new THREE.Vector3(1, 0, 0), angle: 0, spin: 0, life: 0 });
    }
    const shardCount = 24;
    this.#shards = new THREE.InstancedMesh(
      new THREE.TetrahedronGeometry(0.07, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.25, flatShading: true }),
      shardCount
    );
    for (let i = 0; i < shardCount; i++) {
      this.#shards.setColorAt(i, color.set(i % 3 === 0 ? '#2f6fb0' : '#f4f1e8'));
      this.#shardParts.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), axis: new THREE.Vector3(1, 0, 0), angle: 0, spin: 0, life: 0 });
    }
    const rainCount = 110;
    this.#rain = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.012, 0.32, 0.012),
      new THREE.MeshBasicMaterial({ color: '#dbeef2', transparent: true, opacity: 0.55, depthWrite: false }),
      rainCount
    );
    for (let i = 0; i < rainCount; i++) {
      this.#rainDrops.push(
        new THREE.Vector3((Math.random() * 2 - 1) * RAIN_BOX.x, Math.random() * RAIN_BOX.y, (Math.random() * 2 - 1) * RAIN_BOX.z)
      );
    }
    this.#rain.visible = false;
    for (const mesh of [this.#droplets, this.#dust, this.#confetti, this.#shards, this.#rain]) {
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(mesh);
    }
    for (let i = 0; i < dropCount; i++) this.#drops.push(this.#newParticle());
    for (let i = 0; i < dustCount; i++) this.#puffs.push(this.#newParticle());

    const ringGeo = new THREE.RingGeometry(0.85, 1, 28);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: '#f4fbfb', transparent: true, opacity: 0, depthWrite: false })
      );
      ring.visible = false;
      scene.add(ring);
      this.#rings.push(ring);
      this.#ringLife.push(0);
      this.#ringShape.push({ from: 0.4, to: 3, opacity: 0.85, stretchX: 1 });
    }
    this.update(0);
  }

  splash(x: number, y: number, z: number, strength: number): void {
    const k = Math.min(1.5, Math.max(0.35, strength / 6));
    this.#ring(x, y, z, { from: 0.4, to: 3, opacity: 0.85, stretchX: 1 });
    this.#emit(this.#drops, Math.round(14 * k), (p) => {
      const a = Math.random() * Math.PI * 2;
      const r = 1.2 + Math.random() * 1.6;
      p.pos.set(x + Math.cos(a) * 0.25, y, z + Math.sin(a) * 0.25);
      p.vel.set(Math.cos(a) * r * k, (3 + Math.random() * 3.5) * k, Math.sin(a) * r * k);
      p.maxLife = p.life = 1.4;
      p.size = 0.6 + Math.random() * 0.8;
    });
  }

  /** Ripple pushed out around the hull when a heavy item lands. `strength` 0..1. */
  wake(x: number, y: number, z: number, strength: number): void {
    const k = Math.min(1, Math.max(0, strength));
    // The ring geometry is ~1 m in radius; the hull is 4.4 x 3 m, so stretch along x.
    this.#ring(x, y, z, { from: 1.7, to: 2.4 + 1.6 * k, opacity: 0.35 + 0.45 * k, stretchX: 1.45 });
  }

  /** Confetti burst above (x, y, z) for a delivery. */
  confetti(x: number, y: number, z: number): void {
    for (const f of this.#flakes) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 2.2;
      f.pos.set(x + (Math.random() - 0.5) * 1.2, y + Math.random() * 0.4, z + (Math.random() - 0.5) * 1.2);
      f.vel.set(Math.cos(a) * r, 4 + Math.random() * 3.5, Math.sin(a) * r);
      f.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      f.angle = Math.random() * Math.PI * 2;
      f.spin = 6 + Math.random() * 10;
      f.life = 2.6 + Math.random() * 1.2;
    }
  }

  /** The vase breaks at (x, y, z): blue-and-white shards burst out and fall. */
  shatter(x: number, y: number, z: number): void {
    for (const f of this.#shardParts) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 1.6;
      f.pos.set(x, y + Math.random() * 0.3, z);
      f.vel.set(Math.cos(a) * r, 1.5 + Math.random() * 2.5, Math.sin(a) * r);
      f.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      f.angle = Math.random() * Math.PI * 2;
      f.spin = 8 + Math.random() * 12;
      f.life = 1.1 + Math.random() * 0.5;
    }
  }

  /** Rain over the ferry, for a wet-deck day. */
  setRain(on: boolean): void {
    this.#raining = on;
    this.#rain.visible = on;
  }

  puff(x: number, y: number, z: number, strength: number): void {
    const k = Math.min(1.4, Math.max(0.3, strength / 5));
    this.#emit(this.#puffs, Math.round(9 * k), (p) => {
      const a = Math.random() * Math.PI * 2;
      p.pos.set(x + Math.cos(a) * 0.3, y + 0.05, z + Math.sin(a) * 0.3);
      p.vel.set(Math.cos(a) * 1.2 * k, 0.4 + Math.random() * 0.6, Math.sin(a) * 1.2 * k);
      p.maxLife = p.life = 0.55 + Math.random() * 0.25;
      p.size = 0.7 + Math.random() * 0.7;
    });
  }

  update(dt: number): void {
    for (const [i, p] of this.#drops.entries()) {
      if (p.life > 0) {
        p.life -= dt;
        p.vel.y -= 9.81 * dt;
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < -0.2) p.life = 0;
      }
      this.#write(this.#droplets, i, p, p.life > 0 ? p.size : 0);
    }
    for (const [i, p] of this.#puffs.entries()) {
      if (p.life > 0) {
        p.life -= dt;
        p.vel.multiplyScalar(Math.exp(-4 * dt));
        p.pos.addScaledVector(p.vel, dt);
      }
      const t = p.maxLife > 0 ? p.life / p.maxLife : 0;
      this.#write(this.#dust, i, p, p.life > 0 ? p.size * (0.6 + Math.sin(t * Math.PI)) : 0);
    }
    for (const [i, f] of this.#flakes.entries()) {
      if (f.life > 0) {
        f.life -= dt;
        f.vel.y -= 5.5 * dt;
        f.vel.multiplyScalar(Math.exp(-1.6 * dt));
        f.pos.addScaledVector(f.vel, dt);
        f.angle += f.spin * dt;
        if (f.pos.y < -0.3) f.life = 0;
      }
      this.#q.setFromAxisAngle(f.axis, f.angle);
      this.#s.setScalar(f.life > 0 ? 1 : 0);
      this.#m.compose(f.pos, this.#q, this.#s);
      this.#confetti.setMatrixAt(i, this.#m);
    }
    for (const [i, f] of this.#shardParts.entries()) {
      if (f.life > 0) {
        f.life -= dt;
        f.vel.y -= 9.81 * dt;
        f.pos.addScaledVector(f.vel, dt);
        f.angle += f.spin * dt;
        if (f.pos.y < -0.3) f.life = 0;
      }
      this.#q.setFromAxisAngle(f.axis, f.angle);
      this.#s.setScalar(f.life > 0 ? 1 : 0);
      this.#m.compose(f.pos, this.#q, this.#s);
      this.#shards.setMatrixAt(i, this.#m);
    }
    this.#q.identity();
    if (this.#raining) {
      this.#s.setScalar(1);
      for (const [i, p] of this.#rainDrops.entries()) {
        p.y -= RAIN_SPEED * dt;
        if (p.y < -0.2) p.y += RAIN_BOX.y;
        this.#m.compose(p, this.#q, this.#s);
        this.#rain.setMatrixAt(i, this.#m);
      }
      this.#rain.instanceMatrix.needsUpdate = true;
    }
    this.#droplets.instanceMatrix.needsUpdate = true;
    this.#dust.instanceMatrix.needsUpdate = true;
    this.#confetti.instanceMatrix.needsUpdate = true;
    this.#shards.instanceMatrix.needsUpdate = true;

    for (const [i, ring] of this.#rings.entries()) {
      const life = this.#ringLife[i] ?? 0;
      if (life <= 0) continue;
      const next = life - dt * 1.1;
      this.#ringLife[i] = next;
      const shape = this.#ringShape[i] ?? { from: 0.4, to: 3, opacity: 0.85, stretchX: 1 };
      const grow = shape.from + (1 - next) * (shape.to - shape.from);
      ring.scale.set(grow * shape.stretchX, 1, grow);
      const m = ring.material;
      if (m instanceof THREE.MeshBasicMaterial) m.opacity = Math.max(0, next) * shape.opacity;
      if (next <= 0) ring.visible = false;
    }
  }

  clear(): void {
    for (const p of [...this.#drops, ...this.#puffs]) p.life = 0;
    for (const f of this.#flakes) f.life = 0;
    for (const f of this.#shardParts) f.life = 0;
    this.#ringLife.fill(0);
    for (const r of this.#rings) r.visible = false;
    this.update(0);
  }

  #ring(x: number, y: number, z: number, shape: { from: number; to: number; opacity: number; stretchX: number }): void {
    const free = this.#ringLife.findIndex((l) => l <= 0);
    const ring = this.#rings[free];
    if (!ring) return;
    ring.position.set(x, y + 0.03, z);
    ring.scale.set(shape.from * shape.stretchX, 1, shape.from);
    ring.visible = true;
    this.#ringLife[free] = 1;
    this.#ringShape[free] = shape;
  }

  #newParticle(): Particle {
    return { pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, maxLife: 1, size: 1 };
  }

  #emit(pool: Particle[], count: number, init: (p: Particle) => void): void {
    let n = 0;
    for (const p of pool) {
      if (n >= count) break;
      if (p.life <= 0) {
        init(p);
        n++;
      }
    }
  }

  #write(mesh: THREE.InstancedMesh, i: number, p: Particle, scale: number): void {
    this.#s.setScalar(scale);
    this.#m.compose(p.pos, this.#q, this.#s);
    mesh.setMatrixAt(i, this.#m);
  }
}
