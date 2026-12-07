import { offsetPoint, projectToRoute, routePoint, type VoyageSimConfig } from '../../shared/sim/voyage';

export type Pt = { x: number; y: number };
export type PreviewBox = { width: number; height: number; margin: number };
export type PreviewGeometry = {
  /** Pixels per metre. */
  scale: number;
  left: Pt[];
  right: Pt[];
  centre: Pt[];
  obstacles: Array<Pt & { r: number; kind: string }>;
  storms: Array<Pt & { r: number }>;
  /** A stretch of river with a current: where it starts and ends along the centre, and which bank it pushes toward. */
  currents: Array<{ from: Pt; to: Pt; side: 1 | -1; mode: string }>;
  start: Pt;
  end: Pt;
  /** The Captain's Contract buoy and how close counts, when the day has one. */
  marker: (Pt & { r: number }) | null;
};

const STEP = 4;

/**
 * Lay the river out inside a box for the briefing's route preview: x along the
 * page, the bends as they are, scaled to fit and never stretched. Pure, so the
 * same voyage always draws the same picture.
 */
export const previewGeometry = (
  world: VoyageSimConfig,
  box: PreviewBox,
  marker: { x: number; z: number; radius: number } | null = null
): PreviewGeometry => {
  const { route } = world;
  const n = Math.max(2, Math.ceil(route.length / STEP));
  const raw = (s: number) => {
    const c = routePoint(route, s);
    return {
      centre: { x: c.x, y: c.z },
      left: offsetPoint(route, s, -c.halfWidth),
      right: offsetPoint(route, s, c.halfWidth),
    };
  };
  const rows = Array.from({ length: n + 1 }, (_, i) => raw((i / n) * route.length));
  const pts: Pt[] = [];
  for (const r of rows) pts.push(r.centre, { x: r.left.x, y: r.left.z }, { x: r.right.x, y: r.right.z });
  for (const o of world.obstacles) pts.push({ x: o.x - o.radius, y: o.z - o.radius }, { x: o.x + o.radius, y: o.z + o.radius });
  for (const s of world.storms) pts.push({ x: s.x - s.radius, y: s.z - s.radius }, { x: s.x + s.radius, y: s.z + s.radius });
  const minX = Math.min(...pts.map((p) => p.x));
  const maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const bw = Math.max(1e-6, maxX - minX);
  const bh = Math.max(1e-6, maxY - minY);
  const availW = Math.max(1, box.width - 2 * box.margin);
  const availH = Math.max(1, box.height - 2 * box.margin);
  const scale = Math.min(availW / bw, availH / bh);
  const offX = box.margin + (availW - bw * scale) / 2;
  const offY = box.margin + (availH - bh * scale) / 2;
  const at = (x: number, y: number): Pt => ({ x: offX + (x - minX) * scale, y: offY + (y - minY) * scale });
  const centreAt = (s: number): Pt => {
    const p = routePoint(route, s);
    return at(p.x, p.z);
  };
  const zoneEnd = (s: number) => centreAt(Math.min(route.length, Math.max(0, s)));
  void projectToRoute;
  return {
    scale,
    left: rows.map((r) => at(r.left.x, r.left.z)),
    right: rows.map((r) => at(r.right.x, r.right.z)),
    centre: rows.map((r) => at(r.centre.x, r.centre.y)),
    obstacles: world.obstacles.map((o) => ({ ...at(o.x, o.z), r: o.radius * scale, kind: o.kind })),
    storms: world.storms.map((s) => ({ ...at(s.x, s.z), r: s.radius * scale })),
    currents: world.currents.map((c) => ({ from: zoneEnd(c.from), to: zoneEnd(c.to), side: c.side, mode: c.mode })),
    start: centreAt(0),
    end: centreAt(route.length),
    marker: marker ? { ...at(marker.x, marker.z), r: marker.radius * scale } : null,
  };
};

/** Draw the preview. Colours come from the page's own palette so it matches the briefing. */
export const drawPreview = (ctx: CanvasRenderingContext2D, g: PreviewGeometry, width: number, height: number): void => {
  ctx.clearRect(0, 0, width, height);
  const trace = (pts: readonly Pt[]) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  };
  // Water between the banks.
  ctx.beginPath();
  g.left.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  [...g.right].reverse().forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.closePath();
  ctx.fillStyle = '#7fc4cf';
  ctx.fill();
  for (const s of g.storms) {
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(40, 52, 70, 0.45)';
    ctx.fill();
  }
  for (const c of g.currents) {
    ctx.beginPath();
    ctx.moveTo(c.from.x, c.from.y);
    ctx.lineTo(c.to.x, c.to.y);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.setLineDash([2, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  trace(g.left);
  ctx.strokeStyle = '#2f5d4f';
  ctx.lineWidth = 2;
  ctx.stroke();
  trace(g.right);
  ctx.stroke();
  for (const o of g.obstacles) {
    ctx.beginPath();
    ctx.arc(o.x, o.y, Math.max(2, o.r), 0, Math.PI * 2);
    ctx.fillStyle = o.kind === 'pier' ? '#6b5b4a' : '#7a817f';
    ctx.fill();
  }
  if (g.marker) {
    ctx.beginPath();
    ctx.arc(g.marker.x, g.marker.y, Math.max(5, g.marker.r), 0, Math.PI * 2);
    ctx.strokeStyle = '#d99a1c';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(g.marker.x, g.marker.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#f2b441';
    ctx.fill();
  }
  ctx.fillStyle = '#d8443a';
  ctx.beginPath();
  ctx.arc(g.start.x, g.start.y, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#16324a';
  ctx.fillRect(g.end.x - 3, g.end.y - 6, 6, 12);
};
