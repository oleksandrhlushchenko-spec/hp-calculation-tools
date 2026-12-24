// The scheme (SVG), the field maps and the moving particles (canvas).
import { kOf, pipesOf, type Inputs } from '../core/geom';
import type { Result } from '../core/post';
import { num, t } from './i18n';
import { esc } from './plot';
import type { Meta, View } from './worker';

const f1 = (v: number) => v.toFixed(1);
/** the scheme to scale: top view, below it the pipe side (plenum) or the side view (duct) */
export function schemeSvg(i: Inputs, r: Result | null, phone: boolean): string {
  const W = phone ? 430 : 900, plen = i.kind === 'plenum', P = pipesOf(i);
  if (i.kind === 'check') return checkSvg(W);
  const Lx = plen ? i.len + i.pipeL : i.l1 + i.l2 + i.l3, By = plen ? Math.max(i.wIn, i.wOut) : Math.max(i.aW, i.bW + 2 * Math.abs(i.off)), Hz = plen ? i.h : i.sec === 'round' ? Math.max(i.aW, i.bW) : Math.max(i.aH, i.bH);
  const left = phone ? 62 : 96, right = phone ? 92 : 130, gap = 58;
  // top view with y downwards on the page = towards the viewer; both views share one scale
  const sBeside = Math.min((W - left - right - 40) / (Lx + By), 420 / By), beside = plen && !phone && sBeside * By > 200;
  const k = beside ? sBeside : Math.min((W - left - right) / Math.max(Lx, plen ? By * 0.9 : Lx), (phone ? 300 : 340) / By), x0 = beside ? left : left + ((W - left - right) - Lx * k) / 2, yc = 34 + By * k / 2;
  const X = (x: number) => f1(x0 + x * k), Y = (y: number) => f1(yc - y * k);
  let s = '';
  const arrow = (x: number, y: number, l: number, cls = 'fa') => `<path class="${cls}" d="M${f1(x)} ${f1(y)}h${f1(l)}m-6 -4l6 4l-6 4"/>`;
  const dimH = (x1: number, x2: number, y: number, txt: string) => `<path class="dim" d="M${f1(x1)} ${f1(y - 5)}v10M${f1(x2)} ${f1(y - 5)}v10M${f1(x1)} ${f1(y)}H${f1(x2)}"/><text class="lbl" x="${f1((x1 + x2) / 2)}" y="${f1(y + 16)}" text-anchor="middle">${txt}</text>`;
  const sheetL = (y1: number, y2: number) => (i.sheet === 'yes' ? `<line class="sheet" x1="${X(i.shX)}" x2="${X(i.shX)}" y1="${f1(y1)}" y2="${f1(y2)}"/><text class="lbl" x="${X(i.shX)}" y="${f1(y1 - 6)}" text-anchor="middle">${t('sc.sheet')}, K ${num(kOf(i), 1)}</text>` : '');
  let H: number;
  if (plen) {
    const tot = i.wins.reduce((a, w) => a + w.q, 0) || 1;
    s += `<path class="wall" d="M${X(0)} ${Y(i.wIn / 2)}L${X(i.taper)} ${Y(i.wOut / 2)}L${X(i.len)} ${Y(i.wOut / 2)}L${X(i.len)} ${Y(-i.wOut / 2)}L${X(i.taper)} ${Y(-i.wOut / 2)}L${X(0)} ${Y(-i.wIn / 2)}Z"/>`;
    P.forEach((p, n) => {
      s += `<rect class="wall" x="${X(i.len)}" y="${Y(p.y + p.d / 2)}" width="${f1(i.pipeL * k)}" height="${f1(p.d * k)}"/>`;
      const yy = yc - p.y * k, xe = x0 + Lx * k;
      if (!P.some((q, m) => m < n && Math.abs(q.y - p.y) < 1)) s += arrow(xe + 4, yy, 20) + `<text class="lbv" x="${f1(xe + 30)}" y="${f1(yy + 4)}">${r ? num(r.flows[n], 0) : `№ ${n + 1}`}</text>`;
      s += `<text class="lbl" x="${f1(x0 + (i.len + i.pipeL / 2) * k)}" y="${f1(yy + 4)}" text-anchor="middle">${n + 1}</text>`;
    });
    if (r) s += `<text class="lbl" x="${f1(x0 + Lx * k + 30)}" y="${f1(yc - By * k / 2 - 8)}">${t('u.m3h')}</text>`;
    i.wins.forEach(w => { const y1 = yc - (w.y + w.w / 2) * k, h = w.w * k; s += `<rect class="win" x="${f1(x0 - 5)}" y="${f1(y1)}" width="5" height="${f1(h)}"/>` + [0.25, 0.75].map(a => arrow(x0 - 34, y1 + a * h, 24)).join('') + `<text class="lbv" x="${f1(x0 - 38)}" y="${f1(y1 + h / 2 + 4)}" text-anchor="end">${num(w.q / tot * 100, 0)} %</text>`; });
    const hs = (i.wIn + (i.wOut - i.wIn) * (i.taper > 0 ? Math.min(1, i.shX / i.taper) : 1)) / 2 * k;
    s += sheetL(yc - hs, yc + hs);
    const yb = yc + By * k / 2 + 14;
    s += dimH(x0, x0 + i.len * k, yb, String(i.len)) + dimH(x0 + i.len * k, x0 + Lx * k, yb, String(i.pipeL));
    s += `<text class="cap" x="${f1(x0)}" y="16">${t('sc.plan')}</text>`;
    // pipe side: circles over the outline, the windows dashed
    const ex = beside ? W - right + 40 - By * k / 2 : W / 2, ey = beside ? yc : yb + gap + i.h * k / 2 + 6, U = (y: number) => f1(ex + y * k), V = (z: number) => f1(ey - z * k);
    s += `<rect class="wall" x="${U(-i.wOut / 2)}" y="${V(i.h / 2)}" width="${f1(i.wOut * k)}" height="${f1(i.h * k)}"/>`;
    i.wins.forEach(w => { s += `<rect class="dash" x="${U(w.y - w.w / 2)}" y="${V(w.z + w.h / 2)}" width="${f1(w.w * k)}" height="${f1(w.h * k)}"/>`; });
    P.forEach((p, n) => { s += `<circle class="hole" cx="${U(p.y)}" cy="${V(p.z)}" r="${f1(p.d / 2 * k)}"/><text class="lbv" x="${U(p.y)}" y="${f1(ey - p.z * k + 4)}" text-anchor="middle">${n + 1}</text>`; });
    s += `<text class="cap" x="${f1(ex)}" y="${f1(ey - i.h * k / 2 - 9)}" text-anchor="middle">${t('sc.end')}</text>` + dimH(ex - i.wOut * k / 2, ex + i.wOut * k / 2, ey + i.h * k / 2 + 14, `${i.wOut} × ${i.h}`);
    H = Math.max(yb + 24, ey + i.h * k / 2 + 40);
  } else {
    const body = (yy: number, a: number, b: number, o: number) => `<path class="wall" d="M${X(0)} ${f1(yy - a / 2 * k)}H${X(i.l1)}L${X(i.l1 + i.l2)} ${f1(yy - (o + b / 2) * k)}H${X(Lx)}V${f1(yy - (o - b / 2) * k)}H${X(i.l1 + i.l2)}L${X(i.l1)} ${f1(yy + a / 2 * k)}H${X(0)}Z"/>`;
    const rd = i.sec === 'round', aH = rd ? i.aW : i.aH, bH = rd ? i.bW : i.bH, xe = x0 + Lx * k, d = rd ? 'Ø ' : '', f = Math.min(1, Math.max(0, i.l2 > 0 ? (i.shX - i.l1) / i.l2 : +(i.shX > i.l1))), w1 = i.aW + (i.bW - i.aW) * f, o1 = i.off * f;
    s += body(yc, i.aW, i.bW, i.off) + arrow(x0 - 34, yc, 26) + arrow(xe + 6, yc - i.off * k, 26);
    s += `<text class="lbv" x="${f1(x0 - 40)}" y="${f1(yc + 4)}" text-anchor="end">${d}${i.aW}</text><text class="lbv" x="${f1(xe + 38)}" y="${f1(yc - i.off * k + 4)}">${d}${i.bW}</text>` + sheetL(yc - (o1 + w1 / 2) * k, yc - (o1 - w1 / 2) * k);
    s += `<text class="cap" x="${f1(x0)}" y="16">${t('sc.plan')}</text>`;
    const zc = yc + By * k / 2 + 40 + Hz * k / 2;
    s += body(zc, aH, bH, 0) + arrow(x0 - 34, zc, 26) + arrow(xe + 6, zc, 26) + `<text class="lbv" x="${f1(x0 - 40)}" y="${f1(zc + 4)}" text-anchor="end">${d}${aH}</text><text class="lbv" x="${f1(xe + 38)}" y="${f1(zc + 4)}">${d}${bH}</text>`;
    s += `<text class="cap" x="${f1(x0)}" y="${f1(zc - Hz * k / 2 - 9)}">${t('sc.side')}</text>`;
    const yb = zc + Hz * k / 2 + 14;
    s += dimH(x0, x0 + i.l1 * k, yb, String(i.l1)) + (i.l2 > 0 ? dimH(x0 + i.l1 * k, x0 + (i.l1 + i.l2) * k, yb, String(i.l2)) : '') + dimH(x0 + (i.l1 + i.l2) * k, xe, yb, String(i.l3));
    H = yb + 26;
  }
  return `<svg class="scheme cfd" viewBox="0 0 ${W} ${f1(H)}" role="img" aria-label="${esc(t('t.scheme'))}">${s}</svg>`;
}
function checkSvg(W: number): string {
  const x0 = 60, k = (W - 120) / 16, y0 = 40, h = Math.min(k, 44);
  return `<svg class="scheme cfd" viewBox="0 0 ${W} ${f1(y0 + 2 * h + 50)}" role="img"><path class="wall" d="M${x0} ${y0 + h / 2}h${f1(2 * k)}v${f1(-h / 2)}h${f1(14 * k)}v${f1(2 * h)}h${f1(-14 * k)}v${f1(-h / 2)}h${f1(-2 * k)}z"/>`
    + `<path class="fa" d="M${x0 - 34} ${y0 + h}h26m-6 -4l6 4l-6 4"/><text class="lbv" x="${f1(x0 + k)}" y="${f1(y0 + h + 4)}" text-anchor="middle">h</text><text class="lbv" x="${f1(x0 + 15 * k)}" y="${f1(y0 + h + 4)}" text-anchor="middle">2 h</text>`
    + `<text class="lbl" x="${f1(x0 + 9 * k)}" y="${f1(y0 + 2 * h + 22)}" text-anchor="middle">14 h</text></svg>`;
}

// ---------------------------------------------------------------- colours
const VIR = [[68, 1, 84], [71, 44, 122], [59, 81, 139], [44, 113, 142], [33, 144, 141], [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37]];
const DIV = [[33, 82, 163], [92, 143, 208], [172, 199, 229], [236, 236, 236], [240, 184, 160], [219, 110, 82], [163, 32, 38]];
const pick = (m: number[][], a: number): [number, number, number] => { const v = Math.min(0.9999, Math.max(0, a)) * (m.length - 1), n = Math.floor(v), f = v - n; return [0, 1, 2].map(c => Math.round(m[n][c] + (m[n + 1][c] - m[n][c]) * f)) as [number, number, number]; };
export type Qty = 'speed' | 'ux' | 'p';
export interface Scale { lo: number; hi: number; q: Qty }
export const colour = (s: Scale, v: number) => pick(s.q === 'ux' ? DIV : VIR, (v - s.lo) / (s.hi - s.lo));
export function legendHtml(s: Scale, unit: string): string {
  const st = Array.from({ length: 13 }, (_, k) => `rgb(${colour(s, s.lo + (s.hi - s.lo) * k / 12).join(',')})`), d = Math.abs(s.hi - s.lo) < 3 ? 2 : Math.abs(s.hi - s.lo) < 30 ? 1 : 0;
  return `<div class="cbar"><span>${num(s.lo, d)}</span><i style="background:linear-gradient(90deg,${st.join(',')})"></i><span>${num(s.hi, d)} ${unit}</span></div>`;
}

// ---------------------------------------------------------------- field maps
export interface Plane { axis: 'x' | 'y' | 'z'; at: number; data: Float32Array; w: number; h: number }
/** cell of the plane for column a, row b of the picture (row 0 at the top = largest y or z) */
const cell = (p: Plane, a: number, b: number) => 4 * (a * p.h + (p.h - 1 - b));
/** wall cells come with a pressure that is not a number */
const solid = (d: Float32Array, i: number) => d[i + 3] !== d[i + 3];
/** real value of the quantity: velocity in m/s, pressure in Pa */
export function value(q: Qty, d: Float32Array, i: number, m: Meta): number {
  return q === 'p' ? d[i + 3] * m.cp : q === 'ux' ? d[i] * m.cu : Math.hypot(d[i], d[i + 1], d[i + 2]) * m.cu;
}
/** limits of the colours: 0.5…99.5 % of the values of the planes, so that single cells at sharp edges do not stretch them */
export function scaleOf(q: Qty, ps: Plane[], m: Meta): Scale {
  const v: number[] = [];
  for (const p of ps) { const st = Math.max(1, Math.floor(p.w * p.h / 6000)); for (let i = 0; i < p.w * p.h; i += st) if (!solid(p.data, 4 * i)) v.push(value(q, p.data, 4 * i, m)); }
  if (!v.length) return { q, lo: 0, hi: 1 };
  v.sort((a, b) => a - b);
  const lo = v[Math.floor(v.length * 0.005)], hi = v[Math.floor((v.length - 1) * 0.995)];
  if (q === 'speed') return { q, lo: 0, hi: hi || 1 };
  if (q === 'ux') { const a = Math.max(Math.abs(lo), Math.abs(hi)) || 1; return { q, lo: -a, hi: a }; }
  return { q, lo, hi: hi > lo ? hi : lo + 1 };
}
export function paint(cv: HTMLCanvasElement, p: Plane, s: Scale, m: Meta, wall: [number, number, number], sheet: string): void {
  const flow = new ImageData(p.w, p.h), sol = new ImageData(p.w, p.h);
  for (let b = 0; b < p.h; b++) for (let a = 0; a < p.w; a++) {
    const o = 4 * (b * p.w + a), i = cell(p, a, b), z = solid(p.data, i);
    // the colour of a wall cell is that of a neighbour, so that smoothing does not draw a dark seam along the walls
    let j = i;
    if (z) for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const x = a + da, y = b + db; if (x >= 0 && x < p.w && y >= 0 && y < p.h && !solid(p.data, cell(p, x, y))) { j = cell(p, x, y); break; } }
    const c = z && j === i ? wall : colour(s, value(s.q, p.data, j, m));
    flow.data.set([c[0], c[1], c[2], 255], o);
    if (z) sol.data.set([wall[0], wall[1], wall[2], 255], o);
  }
  const tmp = (im: ImageData) => { const c = document.createElement('canvas'); c.width = p.w; c.height = p.h; c.getContext('2d')!.putImageData(im, 0, 0); return c; };
  const g = cv.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(tmp(flow), 0, 0, cv.width, cv.height);
  g.imageSmoothingEnabled = false; g.drawImage(tmp(sol), 0, 0, cv.width, cv.height);
  if (p.axis !== 'x' && m.xSheet >= 0) {
    const x = (m.xSheet + 0.5) / p.w * cv.width; g.strokeStyle = sheet; g.lineWidth = Math.max(1.5, cv.width / 400); g.setLineDash([g.lineWidth * 3, g.lineWidth * 2]);
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, cv.height); g.stroke(); g.setLineDash([]);
  }
}

/** particles carried by the velocity in the plane of a map */
export class Tracers {
  private x: Float32Array; private y: Float32Array; private age: Float32Array; private trail: Float32Array; private free: number[] = [];
  private static LEN = 9;
  constructor(private p: Plane, private uMax: number, private n = 420) {
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.age = new Float32Array(n); this.trail = new Float32Array(n * 2 * Tracers.LEN);
    for (let i = 0; i < p.w * p.h; i++) if (!solid(p.data, 4 * i)) this.free.push(i);
    for (let k = 0; k < n; k++) { this.place(k); this.age[k] = Math.random() * 120; }
  }
  private place(k: number): void {
    const i = this.free[Math.floor(Math.random() * this.free.length)] ?? 0;
    this.x[k] = Math.floor(i / this.p.h) + Math.random(); this.y[k] = this.p.h - 1 - i % this.p.h + Math.random(); this.age[k] = 0;
    for (let q = 0; q < Tracers.LEN; q++) { this.trail[2 * (k * Tracers.LEN + q)] = this.x[k]; this.trail[2 * (k * Tracers.LEN + q) + 1] = this.y[k]; }
  }
  frame(cv: HTMLCanvasElement): void {
    const { p, x, y } = this, g = cv.getContext('2d')!, sx = cv.width / p.w, sy = cv.height / p.h, N = Tracers.LEN, up = p.axis === 'z' ? 1 : 2, step = Math.max(0.35, p.w / 330) / this.uMax;
    g.clearRect(0, 0, cv.width, cv.height); g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = Math.max(1, cv.width / 900); g.lineCap = 'round'; g.beginPath();
    for (let k = 0; k < this.n; k++) {
      const a = Math.floor(x[k]), b = Math.floor(y[k]);
      if (a < 0 || a >= p.w || b < 0 || b >= p.h || this.age[k] > 160) { this.place(k); continue; }
      const i = cell(p, a, b); if (solid(p.data, i)) { this.place(k); continue; }
      x[k] += p.data[i] * step; y[k] -= p.data[i + up] * step; this.age[k]++;
      const o = 2 * k * N; this.trail.copyWithin(o + 2, o, o + 2 * N - 2); this.trail[o] = x[k]; this.trail[o + 1] = y[k];
      g.moveTo(this.trail[o] * sx, this.trail[o + 1] * sy);
      for (let q = 1; q < N; q++) g.lineTo(this.trail[o + 2 * q] * sx, this.trail[o + 2 * q + 1] * sy);
    }
    g.stroke();
  }
}

/** particles in the whole volume, seen from a side that the user turns */
export class Cloud {
  az = -0.62; el = 0.55; zoom = 1; on = true;
  private p: Float32Array; private age: Float32Array; private trail: Float32Array; private life: number;
  private static N = 2600; private static LEN = 10;
  constructor(private v: View, private m: Meta, private i: Inputs, private uMax: number) {
    const N = Cloud.N; this.p = new Float32Array(3 * N); this.age = new Float32Array(N); this.trail = new Float32Array(3 * N * Cloud.LEN);
    this.life = 3.2 * m.nx / (uMax * this.dt);
    for (let k = 0; k < N; k++) { this.place(k); this.age[k] = Math.random() * this.life; }
    // the cloud starts filled: carry the particles through the volume first
    for (let q = 0; q < 260; q++) this.move();
  }
  private get dt(): number { return this.m.nx / 170 / this.uMax; }
  private place(k: number): void {
    const s = this.v.seeds, n = s.length / 3, a = 3 * Math.floor(Math.random() * n), o = 3 * k;
    this.p[o] = Math.random() * 2; this.p[o + 1] = s[a] + Math.random(); this.p[o + 2] = s[a + 1] + Math.random(); this.age[k] = 0;
    for (let q = 0; q < Cloud.LEN; q++) this.trail.set(this.p.subarray(o, o + 3), 3 * (k * Cloud.LEN + q));
  }
  private at(o: number): number {
    const { v } = this, a = Math.floor(this.p[o] / v.s), b = Math.floor(this.p[o + 1] / v.s), c = Math.floor(this.p[o + 2] / v.s);
    return a < 0 || a >= v.na || b < 0 || b >= v.nb || c < 0 || c >= v.nc ? -1 : 4 * ((a * v.nb + b) * v.nc + c);
  }
  private speed = new Float32Array(Cloud.N);
  move(): void {
    const d = this.v.data, L = Cloud.LEN, dt = this.dt;
    for (let k = 0; k < Cloud.N; k++) {
      const o = 3 * k, i = this.at(o);
      if (i < 0 || solid(d, i) || this.age[k] > this.life || this.p[o] > this.m.nx - 11) { this.place(k); continue; }
      for (let c = 0; c < 3; c++) this.p[o + c] += d[i + c] * dt;
      this.speed[k] = Math.hypot(d[i], d[i + 1], d[i + 2]); this.age[k]++;
      const t0 = 3 * k * L; this.trail.copyWithin(t0 + 3, t0, t0 + 3 * L - 3); this.trail.set(this.p.subarray(o, o + 3), t0);
    }
  }
  draw(cv: HTMLCanvasElement, ink: string, faint: string): void {
    const g = cv.getContext('2d')!, { m, i } = this, ca = Math.cos(this.az), sa = Math.sin(this.az), ce = Math.cos(this.el), se = Math.sin(this.el);
    const S = 0.92 * this.zoom * Math.min(cv.width / (m.nx * Math.abs(ca) + m.ny * Math.abs(sa)), cv.height / ((m.nx * Math.abs(sa) + m.ny * Math.abs(ca)) * Math.abs(se) + m.nz * ce)), X0 = cv.width / 2, Y0 = cv.height / 2;
    const P = (x: number, y: number, z: number): [number, number] => { const a = x - m.nx / 2, b = y - m.ny / 2, c = z - m.nz / 2; return [X0 + S * (a * ca - b * sa), Y0 - S * ((a * sa + b * ca) * se + c * ce)]; };
    g.clearRect(0, 0, cv.width, cv.height);
    const px = cv.width / (cv.clientWidth || cv.width), line = (pts: [number, number, number][], close = false) => { g.beginPath(); pts.forEach((q, n) => { const [a, b] = P(...q); if (n) g.lineTo(a, b); else g.moveTo(a, b); }); if (close) g.closePath(); g.stroke(); };
    // outline of the walls, in cells
    const cy = (mm: number) => (mm - m.y0) / m.dx + 0.5, cz = (mm: number) => (mm - m.z0) / m.dx + 0.5, rect = (x: number, y: number, z: number, w: number, h: number): [number, number, number][] => [[x, cy(y - w / 2), cz(z - h / 2)], [x, cy(y + w / 2), cz(z - h / 2)], [x, cy(y + w / 2), cz(z + h / 2)], [x, cy(y - w / 2), cz(z + h / 2)]];
    const ring = (x: number, y: number, z: number, d: number): [number, number, number][] => Array.from({ length: 28 }, (_, k) => [x, cy(y + d / 2 * Math.cos(k * Math.PI / 14)), cz(z + d / 2 * Math.sin(k * Math.PI / 14))]);
    const join = (a: [number, number, number][], b: [number, number, number][], every = 1) => a.forEach((q, n) => { if (n % every === 0) line([q, b[n]]); });
    g.strokeStyle = faint; g.lineWidth = 1.1 * px;
    if (i.kind === 'plenum') {
      const n1 = i.len / m.dx, a = rect(0, 0, 0, i.wIn, i.h), b = rect(i.taper / m.dx, 0, 0, i.wOut, i.h), c = rect(n1, 0, 0, i.wOut, i.h);
      for (const q of [a, b, c]) line(q, true); join(a, b); join(b, c);
      for (const q of pipesOf(i)) { const r1 = ring(n1, q.y, q.z, q.d), r2 = ring(m.nx, q.y, q.z, q.d); line(r1, true); line(r2, true); join(r1, r2, 7); }
      g.strokeStyle = ink; for (const w of i.wins) line(rect(0, w.y, w.z, w.w, w.h), true);
      if (i.sheet === 'yes') { g.setLineDash([5 * px, 4 * px]); line(rect(i.shX / m.dx, 0, 0, i.wIn + (i.wOut - i.wIn) * Math.min(1, i.taper > 0 ? i.shX / i.taper : 1), i.h), true); g.setLineDash([]); }
    } else if (i.kind === 'duct') {
      const sec = (x: number, w: number, h: number, o: number) => (i.sec === 'round' ? ring(x / m.dx, o, 0, w) : rect(x / m.dx, o, 0, w, h)), s = [sec(0, i.aW, i.aH, 0), sec(i.l1, i.aW, i.aH, 0), sec(i.l1 + i.l2, i.bW, i.bH, i.off), sec(i.l1 + i.l2 + i.l3, i.bW, i.bH, i.off)];
      s.forEach(q => line(q, true)); for (let k = 0; k < 3; k++) join(s[k], s[k + 1], i.sec === 'round' ? 7 : 1);
    } else {
      const h = m.nz / 2, box = (x: number, z1: number, z2: number): [number, number, number][] => [[x, 0, z1], [x, m.ny, z1], [x, m.ny, z2], [x, 0, z2]], a = box(0, h / 2, 1.5 * h), b = box(2 * h, h / 2, 1.5 * h), c = box(2 * h, 0, 2 * h), d = box(m.nx, 0, 2 * h);
      for (const q of [a, b, c, d]) line(q, true); join(a, b); join(c, d);
    }
    // the tracks, in 12 classes of speed
    const L = Cloud.LEN, B = 12, paths = Array.from({ length: B }, () => new Path2D()), sc: Scale = { q: 'speed', lo: 0, hi: 1 };
    for (let k = 0; k < Cloud.N; k++) {
      const b = Math.min(B - 1, Math.floor(this.speed[k] / this.uMax * B)), t0 = 3 * k * L, path = paths[b];
      let [x, y] = P(this.trail[t0], this.trail[t0 + 1], this.trail[t0 + 2]); path.moveTo(x, y);
      for (let q = 1; q < L; q++) { [x, y] = P(this.trail[t0 + 3 * q], this.trail[t0 + 3 * q + 1], this.trail[t0 + 3 * q + 2]); path.lineTo(x, y); }
    }
    g.lineWidth = 1.5 * px; g.lineCap = 'round';
    paths.forEach((q, b) => { g.strokeStyle = `rgb(${colour(sc, (b + 0.5) / B).join(',')})`; g.stroke(q); });
  }
}
