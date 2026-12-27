// Drawing of the network: axonometry, plan and elevations of the duct bodies as SVG, and the way back from the pointer
// to a direction and a length in space.
import type { Dims, Piece, Result, Section } from '../core/calc';
import { FAN, Tree, type Node, type Pt } from '../core/net';
import { linked, type Role } from '../core/pair';
import { sizeText } from '../core/spec';
import { PARTS } from '../core/parts';
import { L, num } from './i18n';
import { badge, effect, itemName } from './parts';
import { esc } from './plot';

export interface Cam { az: number; el: number; s: number; x: number; y: number }          // degrees, px per metre, px
export type Colour = 'side' | 'v' | 'R' | 'crit';
export type Label = 'size' | 'q' | 'v' | 'dp' | 'no';
export const VIEWS: Record<string, [number, number]> = { iso: [-35, 28], plan: [0, 90], front: [0, 0], side: [90, 0] };
const rad = Math.PI / 180;
export interface P2 { x: number; y: number }
export function project(c: Cam, p: Pt): P2 {
  const A = c.az * rad, E = c.el * rad, rx = p.x * Math.cos(A) - p.y * Math.sin(A), ry = p.x * Math.sin(A) + p.y * Math.cos(A);
  return { x: c.x + c.s * rx, y: c.y - c.s * (p.z * Math.cos(E) + ry * Math.sin(E)) };
}
const viewDir = (c: Cam): Pt => ({ x: -Math.sin(c.az * rad) * Math.cos(c.el * rad), y: -Math.cos(c.az * rad) * Math.cos(c.el * rad), z: Math.sin(c.el * rad) });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y + a.z * b.z;
const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const sum = (...v: Pt[]): Pt => v.reduce((a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }));
const cross = (a: Pt, b: Pt): Pt => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: Pt): Pt => mul(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));

/** camera that shows the whole network in a window */
export function fit(pts: Pt[], w: number, h: number, az: number, el: number): Cam {
  const c: Cam = { az, el, s: 1, x: 0, y: 0 }, P = [FAN, ...pts].map(p => project(c, p));
  const x0 = Math.min(...P.map(p => p.x)), x1 = Math.max(...P.map(p => p.x)), y0 = Math.min(...P.map(p => p.y)), y1 = Math.max(...P.map(p => p.y));
  const mx = Math.min(90, w * 0.14), my = Math.min(64, h * 0.16);
  c.s = Math.min(160, (w - 2 * mx) / Math.max(1, x1 - x0), (h - 2 * my) / Math.max(1, y1 - y0));
  c.x = w / 2 - c.s * (x0 + x1) / 2; c.y = h / 2 - c.s * (y0 + y1) / 2; return c;
}

// ---- bodies
/** part = number of the component in the piece, for the faces of its body */
export interface Face { p: Pt[]; n: Pt; id: number; part?: number; far?: boolean }
/** direction of the width of every duct: level for level ducts, carried on into risers */
function frames(T: Tree, list: Node[]): Map<number, Pt> {
  const m = new Map<number, Pt>();
  for (const n of list) { const u = T.dir(n), h = Math.hypot(u.x, u.y), up = m.get(n.up); m.set(n.id, h > 0.05 ? { x: u.y / h, y: -u.x / h, z: 0 } : up ?? { x: 0, y: 1, z: 0 }); }
  return m;
}
const ordered = (T: Tree) => T.ch(0).flatMap(r => T.sub(r));
/** faces of all ducts and components; k enlarges the cross-sections, cut = longest part of a body in metres (for the sorting),
 *  thin = least length of a component, m; o = place of the fan */
export function bodies(nodes: Node[], dims: (id: number) => Dims | undefined, k: number, cut = Infinity, thin = 0.1, o: Pt = FAN): Face[] {
  const T = new Tree(nodes, o), list = ordered(T), S = frames(T, list), out: Face[] = [];
  const half = (id: number) => { const d = dims(id); return d ? k * (d.round ? d.d : Math.min(d.w, d.h)) / 2000 : 0; };
  for (const n of list) {
    const d = dims(n.id); if (!d) continue;
    const u = T.dir(n), s = S.get(n.id)!, t = unit(cross(s, u)), a = T.at(n.up), K = T.ch(n.up), C = T.ch(n.id), len = T.len(n);
    // a branch starts at the wall of the main duct, a bend is closed by lengthening both legs
    const turn = (x: Node) => dot(T.dir(x), u) < 0.99;
    let l0 = 0, l1 = len; const up = T.by.get(n.up);
    if (up) { if (dot(T.dir(up), u) < 0.99) { if (K.length === 1) l0 = -half(n.id) * 0.98; else { const e = dims(up.id)!; l0 = Math.min(len * 0.6, k * (e.round ? e.d : Math.abs(u.z) > 0.7 ? e.h : e.w) / 2000 * 0.96); } } }
    if (C.length === 1 && turn(C[0])) l1 += half(n.id) * 0.98; else if (C.length > 1) l1 += half(C.reduce((x, c) => (half(c.id) > half(x.id) ? c : x)).id);
    const ring: { o: Pt; n: Pt }[] = [];
    if (d.round) { const N = 14; for (let i = 0; i < N; i++) { const g = 2 * Math.PI * i / N, r = sum(mul(s, Math.cos(g)), mul(t, Math.sin(g))), g2 = g + Math.PI / N; ring.push({ o: mul(r, k * d.d / 2000), n: sum(mul(s, Math.cos(g2)), mul(t, Math.sin(g2))) }); } }
    else { const w = k * d.w / 2000, h = k * d.h / 2000; ring.push({ o: sum(mul(s, w), mul(t, h)), n: t }, { o: sum(mul(s, -w), mul(t, h)), n: mul(s, -1) }, { o: sum(mul(s, -w), mul(t, -h)), n: mul(t, -1) }, { o: sum(mul(s, w), mul(t, -h)), n: s }); }
    const at = (l: number) => sum(a, mul(u, l)), parts = Math.max(1, Math.ceil((l1 - l0) / cut));
    for (let q = 0; q < parts; q++) {
      const A = at(l0 + (l1 - l0) * q / parts), B = at(l0 + (l1 - l0) * (q + 1) / parts);
      ring.forEach((r, i) => { const e = ring[(i + 1) % ring.length]; out.push({ p: [sum(A, r.o), sum(A, e.o), sum(B, e.o), sum(B, r.o)], n: r.n, id: n.id }); });
    }
    out.push({ p: ring.map(r => sum(at(l0), r.o)), n: mul(u, -1), id: n.id }, { p: ring.map(r => sum(at(l1), r.o)), n: u, id: n.id });
    // components: a casing around the duct, wider for units than for dampers
    n.items.forEach((e, part) => {
      const lc = Math.min(len, Math.max(thin, e.len / 1000)), c0 = Math.max(0, Math.min(len - lc, e.at * len - lc / 2)), f = PARTS[e.k]?.g === 'valve' || e.k === 'flex' ? 1.12 : 1.3, A = at(c0), B = at(c0 + lc), O = ring.map(r => mul(r.o, f));
      ring.forEach((r, i) => { const j = (i + 1) % ring.length; out.push({ p: [sum(A, O[i]), sum(A, O[j]), sum(B, O[j]), sum(B, O[i])], n: r.n, id: n.id, part }); });
      out.push({ p: O.map(o => sum(A, o)), n: mul(u, -1), id: n.id, part }, { p: O.map(o => sum(B, o)), n: u, id: n.id, part });
    });
  }
  return out;
}

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t) as RGB;
const hex = (c: RGB) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
/** D, S = supply and outdoor air; X, E = exhaust and extract air (discharge and suction of the exhaust network) */
export interface Paint { ink: RGB; panel: RGB; D: RGB; S: RGB; X: RGB; E: RGB; hot: RGB; quiet: RGB }
/** the other network in the frame of the open one: nodes already moved, o = its fan */
export interface Far { nodes: Node[]; r: Result; o: Pt; role: Role }
export interface Look { colour: Colour; label: Label; sel: number; part: number; edit: boolean; vMax: number; rMax: number; role: Role; far: Far | null }

const N1 = (v: number) => v.toFixed(1);
/** picture of the network, coordinates in px of a w × h window */
export function draw(nodes: Node[], r: Result, c: Cam, w: number, h: number, look: Look, pal: Paint): string {
  const T = new Tree(nodes), V = viewDir(c), ok = !r.err, dims = (id: number): Dims | undefined => r.by.get(id)?.dims ?? { round: true, d: 160, w: 160, h: 160 };
  const far = look.far, farT = far ? new Tree(far.nodes, far.o) : null, farDims = (id: number): Dims | undefined => far?.r.by.get(id)?.dims ?? { round: true, d: 160, w: 160, h: 160 };
  const sizes = nodes.map(n => { const d = dims(n.id)!; return d.round ? d.d : Math.min(d.w, d.h); }).sort((a, b) => a - b), mid = (sizes[Math.floor(sizes.length / 2)] ?? 200) / 1000;
  // small ducts on a large scheme are drawn thicker than true scale
  const k = Math.max(1, 7 / (c.s * mid)), total = nodes.reduce((a, n) => a + T.len(n), 0) + (far ? far.nodes.reduce((a, n) => a + farT!.len(n), 0) : 0), cut = Math.max(0.6, total / 260);
  const air = (role: Role, side: 'D' | 'S') => (role === 'sup' ? (side === 'D' ? pal.D : pal.S) : side === 'D' ? pal.X : pal.E);
  const tone = (p: Piece | undefined): RGB => {
    if (!p) return pal.quiet; const base = air(look.role, p.side);
    if (look.colour === 'side') return base;
    if (look.colour === 'crit') return r.crit.has(p.n.id) ? pal.hot : pal.quiet;
    const f = look.colour === 'v' ? p.v / look.vMax : p.R / look.rMax; return f > 1.02 ? pal.hot : mix(mix(pal.panel, pal.D, 0.18), pal.D, Math.min(1, f));
  };
  const light = unit(sum(V, { x: 0, y: 0, z: 0.9 }, { x: -Math.cos(c.az * rad) * 0.5, y: Math.sin(c.az * rad) * 0.5, z: 0 }));
  const farSide = (id: number) => farT!.by.get(id)!.side;
  const F = [...bodies(nodes, dims, k, cut, 14 / c.s), ...(far ? bodies(far.nodes, farDims, k, cut, 14 / c.s, far.o).map(f => ({ ...f, far: true })) : [])].filter(f => dot(f.n, V) > 0.001).map(f => ({ f, z: f.p.reduce((a, p) => a + dot(p, V), 0) / f.p.length })).sort((a, b) => a.z - b.z);
  let s = '';
  // floor grid in the plan view
  if (look.edit && c.el > 89) { const g = c.s >= 24 ? 1 : 5, st = g * c.s; s += `<g class="floor">`; for (let x = ((c.x % st) + st) % st; x < w; x += st) s += `<path d="M${N1(x)} 0V${h}"/>`; for (let y = ((c.y % st) + st) % st; y < h; y += st) s += `<path d="M0 ${N1(y)}H${w}"/>`; s += '</g>'; }
  s += '<g>';
  for (const { f } of F) {
    const b = f.far ? mix(pal.panel, f.part === undefined ? air(far!.role, farSide(f.id)) : pal.ink, f.part === undefined ? 0.45 : 0.25) : f.part === undefined ? tone(r.by.get(f.id)) : mix(pal.panel, pal.ink, 0.42), i = dot(f.n, light), col = hex(i > 0.75 ? mix(b, [255, 255, 255], (i - 0.75) * 0.7) : mix(b, [0, 0, 0], (0.75 - i) * 0.42));
    s += `<path d="M${f.p.map(p => { const q = project(c, p); return N1(q.x) + ' ' + N1(q.y); }).join('L')}Z" fill="${col}" stroke="${col}" stroke-width=".7"/>`;
  }
  s += '</g>';
  // arrows of the flow at the ends, elements, dampers, the fan
  const list = ordered(T), airCls = (role: Role, side: 'D' | 'S') => (role === 'exh' ? 'x' : '') + side;
  const marks = (T: Tree, list: Node[], r: Result, dims: (id: number) => Dims | undefined, role: Role, live: boolean) => { let s = ''; for (const n of list) {
    const u = T.dir(n), a = project(c, T.at(n.up)), b = project(c, n), d = Math.hypot(b.x - a.x, b.y - a.y), ux = d > 4 ? (b.x - a.x) / d : 0, uy = d > 4 ? (b.y - a.y) / d : 0, half = Math.max(5, k * (dims(n.id)!.round ? dims(n.id)!.d : dims(n.id)!.h) / 2000 * c.s);
    if (!T.ch(n.id).length) {
      if (d > 4) { const o = n.side === 'D' ? 1 : -1, x = b.x + ux * (o > 0 ? 5 : 19), y = b.y + uy * (o > 0 ? 5 : 19), e = { x: x + ux * 14 * o, y: y + uy * 14 * o }; s += `<path class="flow ${airCls(role, n.side)}" d="M${N1(x)} ${N1(y)}L${N1(e.x)} ${N1(e.y)}M${N1(e.x - ux * 6 * o - uy * 4)} ${N1(e.y - uy * 6 * o + ux * 4)}L${N1(e.x)} ${N1(e.y)}L${N1(e.x - ux * 6 * o + uy * 4)} ${N1(e.y - uy * 6 * o - ux * 4)}"/>`; }
      else s += `<circle class="flow ${airCls(role, n.side)}" cx="${N1(b.x)}" cy="${N1(b.y)}" r="${N1(half * 0.6)}"/>`;
    }
    const D = r.dampers.some(x => x.n.id === n.id && !x.own);
    if (d > 14) {
      if (D) { const q = T.ch(n.up).length > 1 ? Math.min(0.5, (half + 16) / d) : 0.3, x = a.x + (b.x - a.x) * q, y = a.y + (b.y - a.y) * q, g = half + 4; s += `<path class="blade" d="M${N1(x + uy * g - ux * 5)} ${N1(y - ux * g - uy * 5)}L${N1(x - uy * g + ux * 5)} ${N1(y + ux * g + uy * 5)}"><title>${L('Регулювальний елемент', 'Balancing device')}</title></path>`; }
      const turn = Math.atan2(uy, ux) * 180 / Math.PI + (n.side === 'D' ? 0 : 180);
      n.items.forEach((e, i) => { s += `<g class="cmp g-${PARTS[e.k]?.g ?? 'mute'}${live && look.sel === n.id && look.part === i ? ' on' : ''}" transform="translate(${N1(a.x + (b.x - a.x) * e.at)} ${N1(a.y + (b.y - a.y) * e.at)})">${badge(e.k, turn)}</g>`; });
    }
  } return s; };
  const f0 = project(c, FAN), f1 = far ? project(c, far.o) : null, fan = (f: P2, cls: string) => `<g class="fan${cls}" transform="translate(${N1(f.x)} ${N1(f.y)})"><circle r="15"/><path d="M-9 -9L13 0L-9 9"/></g>`, farList = farT ? ordered(farT) : [];
  if (far && f1) s += `<g class="far">${marks(farT!, farList, far.r, farDims, far.role, false)}${fan(f1, '')}</g>`;
  // the two sides of the common heat recovery unit
  const spot = (T: Tree, l: ReturnType<typeof linked>) => { if (!l) return null; const a = project(c, T.at(l.n.up)), b = project(c, l.n); return { x: a.x + (b.x - a.x) * l.e.at, y: a.y + (b.y - a.y) * l.e.at }; };
  const p0 = far ? spot(T, linked(nodes)) : null, p1 = far ? spot(farT!, linked(far.nodes)) : null; if (p0 && p1) s += `<path class="pairl" d="M${N1(p0.x)} ${N1(p0.y)}L${N1(p1.x)} ${N1(p1.y)}"/>`;
  s += marks(T, list, r, dims, look.role, true) + fan(f0, look.sel === 0 ? ' on' : '');
  // labels of the sections: a free place beside the longest piece
  if (look.label !== 'no' && ok) {
    const taken: number[][] = [[f0.x - 16, f0.y - 16, f0.x + 16, f0.y + 16], ...(f1 ? [[f1.x - 16, f1.y - 16, f1.x + 16, f1.y + 16]] : []), ...list.flatMap(n => { const a = project(c, T.at(n.up)), b = project(c, n); return n.items.map(e => { const x = a.x + (b.x - a.x) * e.at, y = a.y + (b.y - a.y) * e.at; return [x - 12, y - 12, x + 12, y + 12]; }); })], hit = (q: number[]) => taken.some(p => q[0] < p[2] && q[2] > p[0] && q[1] < p[3] && q[3] > p[1]);
    const lines = list.map(n => [project(c, T.at(n.up)), project(c, n)] as const);
    const crosses = (q: number[]) => { let m = 0; for (const [a, b] of lines) for (let i = 0; i <= 12; i++) { const x = a.x + (b.x - a.x) * i / 12, y = a.y + (b.y - a.y) * i / 12; if (x > q[0] - 3 && x < q[2] + 3 && y > q[1] - 3 && y < q[3] + 3) m++; } return m; };
    const lead: string[] = [], text: string[] = [];
    for (const x of [...r.secs].sort((a, b) => Number(b.crit) - Number(a.crit) || b.pieces[0].q - a.pieces[0].q)) {
      const t1 = w < 480 ? [] : labelText(x, look.label), W = t1.length ? Math.max(...t1.map(v => v.length)) * 6.9 + 34 : 24, H = Math.max(1, t1.length) * 14 + 4; // a narrow screen has room for the numbers only
      const P = x.pieces.map(p => { const a = project(c, T.at(p.n.up)), b = project(c, p.n); return { a, b, l: Math.hypot(b.x - a.x, b.y - a.y) }; }).reduce((a, b) => (b.l > a.l ? b : a));
      let best: number[] | null = null, cost = Infinity, foot = { x: 0, y: 0 };
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const g of [0, 1, 2]) for (const [sx, sy] of [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1]]) {
        const mx = P.a.x + (P.b.x - P.a.x) * f, my = P.a.y + (P.b.y - P.a.y) * f, o = 14 + g * 16, cx = mx + sx * (W / 2 + o), cy = my + sy * (H / 2 + o), q = [cx - W / 2, cy - H / 2, cx + W / 2, cy + H / 2];
        if (hit(q) || q[0] < 2 || q[1] < 2 || q[2] > w - 2 || q[3] > h - 2) continue;
        const v = crosses(q) * 10 + g * 4 + Math.abs(f - 0.5) * 6 + (sx && sy ? 2 : 0); if (v < cost) { cost = v; best = q; foot = { x: mx, y: my }; }
      }
      if (!best) continue; taken.push(best);
      const ex = Math.max(best[0], Math.min(best[2], foot.x)), ey = Math.max(best[1], Math.min(best[3], foot.y)), id = x.head.id;
      lead.push(`<path class="lead" d="M${N1(foot.x)} ${N1(foot.y)}L${N1(ex)} ${N1(ey)}"/>`);
      text.push(`<g class="lab${x.crit ? ' crit' : ''}" data-id="${id}"><rect x="${N1(best[0])}" y="${N1(best[1])}" width="${N1(W)}" height="${H}" rx="4"/><text class="no" x="${N1(best[0] + 5)}" y="${N1(best[1] + 13.5)}">${x.no}</text>${t1.map((v, i) => `<text x="${N1(best![0] + 27)}" y="${N1(best![1] + 13.5 + i * 14)}">${esc(v)}</text>`).join('')}</g>`);
    }
    s += lead.join('') + text.join('');
  }
  // selection and handles
  const sel = T.by.get(look.sel), seg = (n: Node) => { const a = project(c, T.at(n.up)), b = project(c, n); return `M${N1(a.x)} ${N1(a.y)}L${N1(b.x)} ${N1(b.y)}`; };
  if (sel) { const b = project(c, sel); s += `<path class="selr" d="${T.run(T.first(sel)).map(seg).join('')}"/><path class="sel" d="${seg(sel)}"/><circle class="seln" cx="${N1(b.x)}" cy="${N1(b.y)}" r="6"/>`; }
  s += '<g class="hits">' + farList.map(n => { const a = project(c, farT!.at(n.up)), b = project(c, n); return `<path data-net="1" data-id="${n.id}" d="M${N1(a.x)} ${N1(a.y)}L${N1(b.x)} ${N1(b.y)}" stroke-width="${N1(Math.max(14, k * farDims(n.id)!.h / 1000 * c.s))}"><title>${far!.role === 'sup' ? L('Припливна мережа', 'Supply network') : L('Витяжна мережа', 'Exhaust network')}</title></path>`; }).join('') + (f1 ? `<circle data-net="1" data-id="0" cx="${N1(f1.x)}" cy="${N1(f1.y)}" r="17"/>` : '') + list.map(n => `<path data-id="${n.id}" d="${seg(n)}" stroke-width="${N1(Math.max(16, k * dims(n.id)!.h / 1000 * c.s))}"><title>${esc(tip(r.by.get(n.id), r))}</title></path>`).join('') + list.map(n => { const a = project(c, T.at(n.up)), b = project(c, n); return Math.hypot(b.x - a.x, b.y - a.y) > 14 ? n.items.map((e, i) => { const x = r.parts.find(q => q.n.id === n.id && q.i === i); return `<circle class="ch" data-id="${n.id}" data-part="${i}" cx="${N1(a.x + (b.x - a.x) * e.at)}" cy="${N1(a.y + (b.y - a.y) * e.at)}" r="13"><title>${esc(itemName(e))}${x ? `: ${num(x.dp, 1)} ${L('Па', 'Pa')}${effect(x) ? ', ' + effect(x) : ''}` : ''}</title></circle>`; }).join('') : ''; }).join('') + `<circle data-id="0" cx="${N1(f0.x)}" cy="${N1(f0.y)}" r="17"><title>${L('Вентилятор', 'Fan')}</title></circle></g>`;
  if (look.edit) s += '<g class="knots">' + list.map(n => { const b = project(c, n); return `<circle cx="${N1(b.x)}" cy="${N1(b.y)}" r="4"/>`; }).join('') + '</g>';
  return s + '<g id="ghost"></g>';
}
function labelText(x: Section, k: Label): string[] {
  const p = x.pieces[0], a = sizeText(p.dims);
  if (k === 'size') return [a]; if (k === 'q') return [a, `${num(p.q, 0)} ${L('м³/год', 'm³/h')}`];
  if (k === 'v') return [a, `${num(p.v, 1)} ${L('м/с', 'm/s')}`];
  return [a, `${num(x.pieces.reduce((s, q) => s + q.dp, 0), 1)} ${L('Па', 'Pa')}`];
}
const tip = (p: Piece | undefined, r: Result) => (p ? `№ ${r.secOf.get(p.n.id)?.no}: ${sizeText(p.dims)}, ${num(p.q, 0)} ${L('м³/год', 'm³/h')}, ${num(p.v, 1)} ${L('м/с', 'm/s')}, ${num(p.dp, 1)} ${L('Па', 'Pa')}${p.n.term?.name ? ' · ' + p.n.term.name : ''}` : '');

// ---- drawing with the pointer
const AXES: Pt[] = [{ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }];
const DIAG: Pt[] = [{ x: 1, y: 1, z: 0 }, { x: 1, y: -1, z: 0 }, { x: -1, y: 1, z: 0 }, { x: -1, y: -1, z: 0 }].map(unit);
/** direction in space (along an axis; in the plan also at 45°) and the length that the pointer shows from the point `from` */
export function aim(c: Cam, from: Pt, m: P2, step: number): { dir: Pt; len: number } | null {
  const a = project(c, from), dx = m.x - a.x, dy = m.y - a.y, d = Math.hypot(dx, dy); if (d < 8) return null;
  let best: Pt | null = null, val = 0.5, len = 0;
  for (const u of c.el > 89 ? [...AXES, ...DIAG] : AXES) {
    const b = project(c, sum(from, u)), ex = b.x - a.x, ey = b.y - a.y, e = Math.hypot(ex, ey); if (e < 0.12 * c.s) continue;
    const g = (dx * ex + dy * ey) / d / e; if (g > val) { val = g; best = u; len = (dx * ex + dy * ey) / (e * e); }
  }
  return best ? { dir: best, len: Math.max(step, Math.round(len / step) * step) } : null;
}
/** nearest place on a piece to the pointer: distance from its fan end, rounded to the step */
export function along(c: Cam, T: Tree, n: Node, m: P2, step: number): number {
  const a = project(c, T.at(n.up)), b = project(c, n), l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1, L0 = T.len(n);
  return Math.max(0, Math.min(L0, Math.round(((m.x - a.x) * (b.x - a.x) + (m.y - a.y) * (b.y - a.y)) / l2 * L0 / step) * step));
}
export function ghost(c: Cam, from: Pt, g: { dir: Pt; len: number } | null, len: number): string {
  const a = project(c, from); let s = `<circle cx="${N1(a.x)}" cy="${N1(a.y)}" r="7"/>`;
  if (g) { const b = project(c, sum(from, mul(g.dir, len))); s += `<path d="M${N1(a.x)} ${N1(a.y)}L${N1(b.x)} ${N1(b.y)}"/><circle class="e" cx="${N1(b.x)}" cy="${N1(b.y)}" r="4"/><text x="${N1((a.x + b.x) / 2 + 10)}" y="${N1((a.y + b.y) / 2 - 8)}">${num(len, 2).replace(/[.,]?0+$/, '')} ${L('м', 'm')}${g.dir.z > 0.5 ? ' ↑' : g.dir.z < -0.5 ? ' ↓' : ''}</text>`; }
  return s;
}
