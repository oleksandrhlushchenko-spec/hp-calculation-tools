// Calculation of a duct network: flows, sizing, pressure losses, balancing, leakage, temperatures, fan.
import { bendMitre, bendSmooth, bendVanes, bladeAngle, conBranch, conRun, conSplit, contraction, dewPoint, divBranch, divRun, expansion, lambda, LEAK, muAir, orificeFor, pAtm, rhoAir, ROUGH } from './loss';
import { angle, Tree, type Node, type Pt, type Side } from './net';

export interface Sys {
  tD: number; rhD: number; tS: number; rhS: number; alt: number;
  shape: 'r' | 'q'; mat: string; dias: string; sides: string; hmax: number; ar: number;
  method: 'v' | 'pm'; vT: number; vB: number; vE: number; pm: number;
  theta: number; tol: number; bal: 'damper' | 'orifice'; fit: 'no' | 'yes'; vFit: number;
  ahu: number; mar: number; eta: number; leak: string;
  ins: number; lamI: number; hO: number; tA: number; rhA: number; tB: number; rhB: number;
  curve: 'typ' | 'own'; pts: { q: number; p: number }[];
}
export const SYS: Sys = {
  tD: 20, rhD: 50, tS: 20, rhS: 50, alt: 0,
  shape: 'r', mat: 'steel', dias: '100 125 160 200 250 315 355 400 450 500 560 630 710 800 900 1000 1120 1250', sides: '100 150 200 250 300 400 500 600 800 1000 1200 1400 1600 1800 2000', hmax: 500, ar: 4,
  method: 'v', vT: 6, vB: 5, vE: 3, pm: 1,
  theta: 30, tol: 10, bal: 'damper', fit: 'no', vFit: 8,
  ahu: 0, mar: 10, eta: 60, leak: 'B',
  ins: 0, lamI: 0.04, hO: 8, tA: 20, rhA: 50, tB: -10, rhB: 85,
  curve: 'typ', pts: [{ q: 0, p: 400 }, { q: 1000, p: 380 }, { q: 2000, p: 300 }, { q: 3000, p: 130 }],
};
export interface Dims { round: boolean; d: number; w: number; h: number }          // mm
export type FitKind = '' | 'bend' | 'tran' | 'run' | 'branch' | 'split';
export interface Piece {
  n: Node; side: Side; L: number; head: number; dims: Dims; A: number; P: number; dh: number;
  q: number; qv: number; v: number; pd: number; Re: number; lam: number; R: number; dpF: number;
  fit: FitKind; deg: number; trans: boolean; zE: number; dpE: number; dpI: number; dpT: number; dpD: number; dp: number;
  /** loss from the fan to the far end of the piece; loss needed from the piece to the worst end beyond it */
  cum: number; need: number; excess: number; ps: number; leak: number;
  t1: number; t2: number; ts: number; ti: number; cond: '' | 'out' | 'in'; insNeed: number; ins: number;
}
export interface EndRes { n: Node; side: Side; q: number; loss: number; spare: number; pct: number }
export interface Section { no: number; head: Node; pieces: Piece[]; L: number; crit: boolean }
export interface Damper { n: Node; no: number; dp: number; zeta: number; deg: number; open: number; v: number }
export interface Warn { k: string; id?: number; v?: Record<string, string | number> }
export interface Result {
  pieces: Piece[]; by: Map<number, Piece>; secs: Section[]; secOf: Map<number, Section>; ends: EndRes[]; dampers: Damper[];
  qD: number; qS: number; qFan: number; pD: number; pS: number; pNet: number; pFan: number; power: number; sfp: number; sfpClass: number;
  leakD: number; leakS: number; area: number; vMax: number; rhoD: number; rhoS: number; crit: Set<number>; imbalance: number; warns: Warn[]; err: string;
}

export const numbers = (s: string) => [...new Set(s.split(/[\s,;]+/).map(Number).filter(v => v >= 20 && v <= 5000))].sort((a, b) => a - b);
export const areaOf = (d: Dims) => (d.round ? Math.PI * d.d * d.d / 4 : d.w * d.h) / 1e6;
export const perOf = (d: Dims) => (d.round ? Math.PI * d.d : 2 * (d.w + d.h)) / 1e3;
export const dhOf = (d: Dims) => 4 * areaOf(d) / perOf(d);
export const sameDims = (a: Dims, b: Dims) => a.round === b.round && (a.round ? a.d === b.d : a.w === b.w && a.h === b.h);
export const dimsOf = (n: Node, s: Sys): Dims => ({ round: (n.sh === 'auto' ? s.shape : n.sh) === 'r', d: n.d, w: n.w, h: n.h });
export const matOf = (n: Node, s: Sys) => (n.mat === 'sys' ? s.mat : n.mat);

/** the network with its geometry, sizes and constant data, ready for evaluation at any flows */
export class Model {
  T: Tree; list: Node[] = []; ix = new Map<number, number>(); kids: number[][] = []; up: number[] = []; ends: number[] = [];
  L: number[] = []; dir: Pt[] = []; dims: Dims[] = []; A: number[] = []; dh: number[] = []; eD: number[] = [];
  /** design flows of the ends and pieces (for losses given in Pa), damper losses at them, leakage of each piece: m³/h, Pa */
  q0: number[] = []; damp: number[] = []; leak: number[] = [];
  rho = { D: 1.2, S: 1.2 }; mu = { D: 1.8e-5, S: 1.8e-5 }; exp = { D: 1, S: 1 }; p: number;
  constructor(public s: Sys, nodes: Node[]) {
    this.T = new Tree(nodes); this.p = pAtm(s.alt);
    for (const r of this.T.ch(0)) this.list.push(...this.T.sub(r));
    this.list.forEach((n, i) => this.ix.set(n.id, i));
    this.list.forEach((n, i) => {
      this.up.push(n.up ? this.ix.get(n.up)! : -1); this.kids.push(this.T.ch(n.id).map(c => this.ix.get(c.id)!));
      this.L.push(this.T.len(n)); this.dir.push(this.T.dir(n)); if (!this.kids[i].length) this.ends.push(i);
      this.q0.push(0); this.damp.push(0); this.leak.push(0); this.dims.push(dimsOf(n, s)); this.A.push(0); this.dh.push(0); this.eD.push(0);
    });
    for (const k of ['D', 'S'] as const) { const t = k === 'D' ? s.tD : s.tS; this.rho[k] = rhoAir(t, this.p); this.mu[k] = muAir(t); this.exp[k] = (t + 273.15) / 293.15; }
    this.resize();
  }
  resize(): void { this.list.forEach((n, i) => { const d = this.dims[i]; this.A[i] = areaOf(d); this.dh[i] = dhOf(d); this.eD[i] = ROUGH[matOf(n, this.s)] / 1000 / this.dh[i]; }); }
  setDims(i: number, d: Dims): void { this.dims[i] = d; this.A[i] = areaOf(d); this.dh[i] = dhOf(d); this.eD[i] = ROUGH[matOf(this.list[i], this.s)] / 1000 / this.dh[i]; }
  /** flows of all pieces from the flows of the ends, leakage included */
  flows(qe: number[]): number[] {
    const q = this.list.map(() => 0);
    this.ends.forEach((i, k) => { q[i] = qe[k]; });
    for (let i = this.list.length - 1; i >= 0; i--) { q[i] += this.leak[i]; if (this.up[i] >= 0) q[this.up[i]] += q[i]; }
    return q;
  }
  vel(i: number, q: number): number { return q / 3600 * this.exp[this.list[i].side] / this.A[i]; }
  /** loss of the transition between two ducts at one flow, Pa; `a` is upstream in the flow */
  private tran(a: number, b: number, q: number, lam: number): number {
    const da = this.dims[a], db = this.dims[b]; if (sameDims(da, db)) return 0;
    const f = this.A[b] / this.A[a], sd = this.list[b].side, th = this.s.theta, rho = this.rho[sd], pd = (i: number) => rho * this.vel(i, q) ** 2 / 2;
    const shape = da.round !== db.round || Math.abs(f - 1) < 0.02 ? 0.1 : 0;
    return f < 1 ? (contraction(f, th, lam) + shape) * pd(b) : (expansion(1 / f, th, lam) + shape) * pd(a);
  }
  /** losses of the piece i at the flows q: friction, entry fitting, elements inside, end */
  piece(i: number, q: number[]) {
    const n = this.list[i], sd = n.side, rho = this.rho[sd], v = this.vel(i, q[i]), pd = rho * v * v / 2, Re = rho * v * this.dh[i] / this.mu[sd];
    const lam = lambda(Re, this.eD[i]), R = lam / this.dh[i] * pd, dpF = R * this.L[i], r = this.q0[i] > 0 ? (q[i] / this.q0[i]) ** 2 : 0;
    let fit: FitKind = '', deg = 0, dpE = 0, trans = false;
    const p = this.up[i];
    if (p >= 0) {
      const K = this.kids[p]; deg = angle(this.dir[p], this.dir[i]);
      trans = !sameDims(this.dims[p], this.dims[i]);
      const passage = () => (sd === 'D' ? this.tran(p, i, q[i], lam) : this.tran(i, p, q[i], lam));
      if (K.length === 1) {
        if (deg > 3) { fit = 'bend'; dpE = this.bend(i, p, deg, Re) * pd; } else if (trans) fit = 'tran';
        if (trans) dpE += passage();
      } else {
        const Q = K.reduce((a, k) => a + q[k], 0) || 1e-9, vc = this.vel(p, Q), pc = rho * vc * vc / 2, f = this.A[i] / this.A[p], x = q[i] / Q;
        const run = this.runOf(p);
        if (i === run) {
          fit = 'run'; const o = K.filter(k => k !== i), big = o.reduce((a, k) => (this.A[k] > this.A[a] ? k : a), o[0]), y = 1 - x, fb = this.A[big] / this.A[p];
          dpE = (sd === 'D' ? divRun(y, fb) : conRun(y, fb, angle(this.dir[p], this.dir[big]))) * pc + passage();
        } else if (sd === 'D') { fit = run >= 0 ? 'branch' : 'split'; dpE = divBranch(x, f, deg) * pc; }
        else if (run >= 0) { fit = 'branch'; dpE = conBranch(x, f, deg) * pc; }
        else { fit = 'split'; dpE = conSplit(x, f, deg, K.filter(k => k !== i).reduce((a, k) => a + (q[k] / Q) ** 2 * this.A[p] / this.A[k] * Math.cos(angle(this.dir[p], this.dir[k]) * Math.PI / 180), 0)) * pc; }
      }
    }
    if (n.zo !== null && fit) dpE = n.zo * pd;
    let dpI = 0; for (const e of n.items) dpI += e.mode === 'z' ? e.v * pd : e.v * r;
    let dpT = 0; if (n.term && !this.kids[i].length) dpT = n.term.kind === 'open' ? pd : n.term.kind === 'z' ? n.term.v * pd : n.term.v * r;
    const dpD = this.damp[i] * r;
    return { v, pd, Re, lam, R, dpF, fit, deg, trans, dpE, zE: pd > 0 ? dpE / pd : 0, dpI, dpT, dpD, dp: dpF + dpE + dpI + dpT + dpD };
  }
  /** the child that goes straight on after the junction, -1 if none */
  runOf(p: number): number {
    let b = -1, a = 15.01;
    for (const k of this.kids[p]) { const g = angle(this.dir[p], this.dir[k]); if (g < a) { a = g; b = k; } }
    return b;
  }
  /** side of a rectangular duct in the plane of the bend and across it, mm */
  sidesAt(i: number, p: number): [number, number] {
    const d = this.dims[i], vert = Math.abs(this.dir[i].z) > 0.3 || Math.abs(this.dir[p].z) > 0.3;
    return d.round ? [d.d, d.d] : vert ? [d.h, d.w] : [d.w, d.h];
  }
  private bend(i: number, p: number, deg: number, Re: number): number {
    const n = this.list[i], [b, a] = this.sidesAt(i, p), ab = this.dims[i].round ? 1 : a / b;
    return n.bend === 'm' ? bendMitre(deg, ab) : n.bend === 'v' ? bendVanes(deg) : bendSmooth(deg, n.rd, ab, Re);
  }
  losses(q: number[]): number[] { return this.list.map((_, i) => this.piece(i, q).dp); }
}

/** design flows of the ends: given ones, and the rest of the balance for the ends without a flow */
function endFlows(m: Model, leakD: number, leakS: number): { qe: number[]; err: string; diff: number } {
  const E = m.ends.map(i => m.list[i]), of = (sd: Side) => E.filter(n => n.side === sd), fix = (sd: Side) => of(sd).reduce((a, n) => a + n.term!.q, 0), free = (sd: Side) => of(sd).filter(n => !(n.term!.q > 0)).length;
  const D = of('D').length, S = of('S').length, fD = free('D'), fS = free('S');
  let aD = 0, aS = 0, diff = 0;
  if (D && S) {
    if (fD && fS) return { qe: [], err: 'noflow', diff };
    if (fS) aS = (fix('D') + leakD - leakS - fix('S')) / fS; else if (fD) aD = (fix('S') + leakS - leakD - fix('D')) / fD;
    else diff = fix('D') + leakD - fix('S') - leakS;
  } else if (fD || fS) return { qe: [], err: 'noflow', diff };
  if (aD < 0 || aS < 0) return { qe: [], err: 'negflow', diff };
  return { qe: E.map(n => (n.term!.q > 0 ? n.term!.q : n.side === 'D' ? aD : aS)), err: '', diff };
}

/** smallest standard size that keeps the criterion */
function pick(m: Model, i: number, qv: number, role: 'T' | 'B' | 'E', cap: number): Dims {
  const s = m.s, n = m.list[i], round = (n.sh === 'auto' ? s.shape : n.sh) === 'r', vm = role === 'T' ? s.vT : role === 'B' ? s.vB : s.vE, rho = m.rho[n.side], mu = m.mu[n.side], e = ROUGH[matOf(n, s)] / 1000;
  const ok = (d: Dims) => { const v = qv / areaOf(d); if (v > vm * 1.0001) return false; if (s.method === 'v') return true; const D = dhOf(d); return lambda(rho * v * D / mu, e / D) / D * rho * v * v / 2 <= s.pm * 1.0001; };
  const all = sizes(s, round).filter(d => areaOf(d) <= cap * 1.0001), fine = all.filter(ok);
  const by = round ? (d: Dims) => d.d : (d: Dims) => d.w + d.h + 1e-4 * areaOf(d);
  return fine.length ? fine.reduce((a, d) => (by(d) < by(a) ? d : a)) : (all.length ? all : sizes(s, round)).reduce((a, d) => (areaOf(d) > areaOf(a) ? d : a));
}
export function sizes(s: Sys, round: boolean): Dims[] {
  if (round) return numbers(s.dias).map(d => ({ round, d, w: d, h: d }));
  const v = numbers(s.sides), o: Dims[] = [];
  for (const h of v) for (const w of v) if (h <= w && h <= s.hmax && w / h <= s.ar) o.push({ round, d: w, w, h });
  return o;
}

export function solve(s: Sys, nodes: Node[]): Result {
  const m = new Model(s, nodes), T = m.T, N = m.list.length;
  const res: Result = { pieces: [], by: new Map(), secs: [], secOf: new Map(), ends: [], dampers: [], qD: 0, qS: 0, qFan: 0, pD: 0, pS: 0, pNet: 0, pFan: 0, power: 0, sfp: 0, sfpClass: 0, leakD: 0, leakS: 0, area: 0, vMax: 0, rhoD: m.rho.D, rhoS: m.rho.S, crit: new Set(), imbalance: 0, warns: [], err: '' };
  if (!N) { res.err = 'empty'; return res; }
  if (!numbers(s.dias).length || !sizes(s, false).length) { res.err = 'series'; return res; }
  let F = endFlows(m, 0, 0); if (F.err) { res.err = F.err; return res; }
  let q = m.flows(F.qe);
  if (q.some(v => !(v > 0))) { res.err = 'noflow'; return res; }

  // ---- sections and sizes, from the fan outwards
  const heads = m.list.map((n, i) => (T.head(n) ? i : -1)).filter(i => i >= 0), runs = new Map(heads.map(i => [i, T.run(m.list[i]).map(n => m.ix.get(n.id)!)]));
  const main = new Set<number>();
  for (const r of T.ch(0)) for (let i = m.ix.get(r.id)!; ;) { main.add(i); if (!m.kids[i].length) break; i = m.kids[i].reduce((a, k) => (q[k] > q[a] ? k : a)); }
  const put = (i: number, d: Dims) => { for (const k of runs.get(i)!) m.setDims(k, d); };
  for (const i of heads) {
    const n = m.list[i], end = T.sub(n).every(k => T.ch(k.id).length < 2);   // no junction beyond: the way to one end, also when the type changes along it
    if (n.lock) { put(i, dimsOf(n, s)); continue; }
    const role = end && n.up !== 0 ? 'E' : main.has(i) ? 'T' : 'B', u = n.up ? m.up[i] : -1, round = dimsOf(n, s).round;
    // a duct does not widen away from the fan; after a change of shape the sizes do not match, so the criterion decides alone
    put(i, pick(m, i, q[i] / 3600 * m.exp[n.side], role, u >= 0 && m.dims[u].round === round ? m.A[u] : Infinity));
  }
  /** losses, and the loss needed from every piece to the worst end beyond it */
  const evaluate = () => {
    m.q0 = q.slice(); const P = m.list.map((_, i) => m.piece(i, q)), need = P.map(p => p.dp);
    for (let i = N - 1; i >= 0; i--) if (m.kids[i].length) need[i] += Math.max(...m.kids[i].map(k => need[k]));
    return { P, need };
  };
  let E = evaluate();

  // ---- balancing with smaller sizes
  if (s.fit === 'yes') {
    const tried = new Set<string>();
    for (let g = 0; g < 400; g++) {
      let best = -1, most = 0.5, next: Dims | null = null;
      for (const i of heads) {
        const p = m.up[i]; if (p < 0 || m.kids[p].length < 2) continue;
        const room = Math.max(...m.kids[p].map(k => E.need[k])) - E.need[i]; if (room <= most) continue;
        // sections of this branch, nearest to the junction first
        for (const j of heads) {
          if (m.list[j].lock || !under(m, j, i)) continue;
          const cur = m.dims[j], v0 = q[j] / 3600 * m.exp[m.list[j].side];
          const c = sizes(s, cur.round).filter(d => areaOf(d) < areaOf(cur) * 0.999 && v0 / areaOf(d) <= s.vFit && !tried.has(j + ':' + d.w + 'x' + d.h) && runs.get(j)!.slice(-1).every(e => m.kids[e].every(k => m.A[k] <= areaOf(d) * 1.0001)));
          if (!c.length) continue;
          const d = c.reduce((a, b) => (areaOf(b) > areaOf(a) + 1e-9 || (Math.abs(areaOf(b) - areaOf(a)) < 1e-9 && b.w + b.h < a.w + a.h) ? b : a));
          best = j; most = room; next = d; break;
        }
      }
      if (best < 0 || !next) break;
      const old = m.dims[best], before = Math.max(...m.list.map((n, i) => (n.up === 0 ? E.need[i] : 0)));
      const worst = (x: typeof E) => (['D', 'S'] as const).map(sd => Math.max(0, ...m.list.map((n, i) => (n.up === 0 && n.side === sd ? x.need[i] : 0)))).reduce((a, b) => a + b, 0), w0 = worst(E);
      put(best, next); tried.add(best + ':' + next.w + 'x' + next.h);
      const E2 = evaluate();
      if (worst(E2) > w0 + 0.05 || before < 0) { put(best, old); E = evaluate(); } else E = E2;
    }
  }

  // ---- leakage: depends on the static pressure, which depends on the flows
  const kL = LEAK[s.leak] ?? 0, leakNow = () => {
    let D = 0, S = 0; const root: Record<Side, number> = { D: 0, S: 0 }; m.list.forEach((n, i) => { if (n.up === 0) root[n.side] = E.need[i]; });
    const cum: number[] = [];
    m.list.forEach((n, i) => {
      const a = m.up[i] >= 0 ? cum[m.up[i]] : 0; cum[i] = a + E.P[i].dp - E.P[i].dpT;
      const g = root[n.side] - (a + cum[i]) / 2, ps = n.side === 'D' ? g - E.P[i].pd : -g - E.P[i].pd;
      m.leak[i] = kL * Math.abs(ps) ** 0.65 * perOf(m.dims[i]) * m.L[i] * 3600; if (n.side === 'D') D += m.leak[i]; else S += m.leak[i];
    });
    return [D, S];
  };
  if (kL) for (let k = 0; k < 4; k++) { [res.leakD, res.leakS] = leakNow(); F = endFlows(m, res.leakD, res.leakS); if (F.err) { res.err = F.err; return res; } q = m.flows(F.qe); E = evaluate(); }

  // ---- dampers where a branch needs less than its neighbour
  const cumOf = () => { const c: number[] = []; m.list.forEach((_, i) => { c[i] = (m.up[i] >= 0 ? c[m.up[i]] : 0) + E.P[i].dp; }); return c; };
  const rootNeed: Record<Side, number> = { D: 0, S: 0 }; m.list.forEach((n, i) => { if (n.up === 0) rootNeed[n.side] = E.need[i]; });
  const c0 = cumOf(), excess = m.list.map(() => 0);
  m.ends.forEach((i, k) => {
    const n = m.list[i], all = rootNeed[n.side], spare = all - c0[i];
    res.ends.push({ n, side: n.side, q: F.qe[k], loss: c0[i], spare, pct: all > 0 ? spare / all * 100 : 0 });
  });
  res.imbalance = Math.max(0, ...res.ends.map(e => e.pct));
  for (let i = 0; i < N; i++) {
    const p = m.up[i]; if (p < 0 || m.kids[p].length < 2) continue;
    const top = Math.max(...m.kids[p].map(k => E.need[k])); excess[i] = top - E.need[i];
    if (excess[i] > Math.max(0.5, top * s.tol / 100)) { if (m.list[i].nodamp) res.warns.push({ k: 'nodamp', id: m.list[i].id, v: { p: Math.round(excess[i]) } }); else m.damp[i] = excess[i]; }
  }
  E = evaluate();

  // ---- numbering of the sections and the critical path
  const crit = (sd: Side) => { const r = T.root(sd); if (!r) return; for (let i = m.ix.get(r.id)!; ;) { res.crit.add(m.list[i].id); if (!m.kids[i].length) break; i = m.kids[i].reduce((a, k) => (E.need[k] > E.need[a] + 1e-9 ? k : a)); } };
  const flat = m.damp.slice(); m.damp = m.damp.map(() => 0); E = evaluate(); crit('D'); crit('S'); m.damp = flat; E = evaluate();
  const cum = cumOf(), therm = heat(m, q);
  m.list.forEach((n, i) => {
    const P = E.P[i], sd = n.side, g = rootNeed[sd] - cum[i] + P.dpT, ps = sd === 'D' ? g - P.pd : -g - P.pd, d = m.dims[i];
    const k = { n, side: sd, L: m.L[i], head: T.first(n).id, dims: d, A: m.A[i], P: perOf(d), dh: m.dh[i], q: q[i], qv: q[i] / 3600 * m.exp[sd], ...P, cum: cum[i], need: E.need[i], excess: excess[i], ps, leak: m.leak[i], ...therm[i] };
    res.pieces.push(k); res.by.set(n.id, k); res.area += k.P * k.L; res.vMax = Math.max(res.vMax, P.v);
  });
  let no = 0;
  for (const sd of ['D', 'S'] as const) {
    const walk = (n: Node) => {
      const r = T.run(n), sec: Section = { no: ++no, head: n, pieces: r.map(x => res.by.get(x.id)!), L: 0, crit: res.crit.has(n.id) };
      sec.L = sec.pieces.reduce((a, p) => a + p.L, 0); res.secs.push(sec); for (const x of r) res.secOf.set(x.id, sec);
      const K = T.ch(r[r.length - 1].id).slice().sort((a, b) => Number(res.crit.has(b.id)) - Number(res.crit.has(a.id)) || res.by.get(b.id)!.q - res.by.get(a.id)!.q);
      for (const c of K) walk(c);
    };
    const r = T.root(sd); if (r) walk(r);
  }
  m.list.forEach((n, i) => { if (m.damp[i] > 0) { const pd = E.P[i].pd, z = m.damp[i] / pd; res.dampers.push({ n, no: res.secOf.get(n.id)!.no, dp: m.damp[i], zeta: z, deg: bladeAngle(z, m.dims[i].round), open: orificeFor(z), v: E.P[i].v }); } });

  // ---- fan
  const rt = (sd: Side) => { const r = T.root(sd); return r ? q[m.ix.get(r.id)!] : 0; };
  res.qD = rt('D'); res.qS = rt('S'); res.qFan = Math.max(res.qD, res.qS); res.pD = rootNeed.D; res.pS = rootNeed.S; res.pNet = res.pD + res.pS + s.ahu;
  res.pFan = res.pNet * (1 + s.mar / 100); const Qv = res.qFan / 3600 * (T.root('D') ? m.exp.D : m.exp.S);
  res.power = Qv * res.pFan / (s.eta / 100); res.sfp = Qv > 0 ? res.power / Qv : 0; res.sfpClass = [500, 750, 1250, 2000, 3000, 4500].findIndex(v => res.sfp <= v) + 1 || 7;

  // ---- remarks
  if (Math.abs(F.diff) > res.qFan * 0.01) res.warns.push({ k: 'diff', v: { a: Math.round(res.qD), b: Math.round(res.qS) } });
  for (const x of res.secs) {
    const p = x.pieces[0], lim = Math.max(s.vT, s.vB, s.vE, s.fit === 'yes' ? s.vFit : 0);
    if (p.v > lim * 1.02) res.warns.push({ k: 'fast', id: x.head.id, v: { n: x.no, v: p.v.toFixed(1) } });
    if (!p.dims.round && Math.max(p.dims.w, p.dims.h) / Math.min(p.dims.w, p.dims.h) > s.ar) res.warns.push({ k: 'flat', id: x.head.id, v: { n: x.no } });
    const c = x.pieces.find(y => y.cond); if (c) res.warns.push({ k: c.cond === 'out' ? 'condO' : 'condI', id: c.n.id, v: { n: x.no } });
  }
  for (const d of res.dampers) if (d.deg > 60) res.warns.push({ k: 'shut', id: d.n.id, v: { n: d.no, a: Math.round(d.deg) } });
  return res;
}
function under(m: Model, j: number, i: number): boolean { for (let k = j; k >= 0; k = m.up[k]) if (k === i) return true; return false; }

/** air temperature along the ducts and the temperatures of the duct wall inside and outside */
function heat(m: Model, q: number[]) {
  const s = m.s, o = m.list.map(() => ({ t1: 0, t2: 0, ts: 0, ti: 0, cond: '' as '' | 'out' | 'in', insNeed: 0, ins: 0 }));
  const one = (i: number, t1: number) => {
    const n = m.list[i], sd = n.side, B = n.zone === 'b', ta = B ? s.tB : s.tA, rh = B ? s.rhB : s.rhA, th = (n.ins < 0 ? s.ins : n.ins) / 1000, D = m.dh[i], v = m.vel(i, q[i]), Re = m.rho[sd] * v * D / m.mu[sd];
    const hi = Math.max(3.66, 0.023 * Re ** 0.8 * 0.71 ** 0.4) * 0.0257 / D, P = perOf(m.dims[i]);
    const U = (x: number) => { const r = m.dims[i].round ? D / 2 * Math.log(1 + 2 * x / D) : x, k = m.dims[i].round ? 1 + 2 * x / D : (P + 8 * x) / P; return { u: 1 / (1 / hi + r / s.lamI + 1 / (s.hO * k)), k }; };
    const u = U(th), mc = m.rho[sd] * q[i] / 3600 * m.exp[sd] * 1006, t2 = ta + (t1 - ta) * Math.exp(-u.u * P * m.L[i] / mc);
    // the wall is worst where the air differs most from the surroundings
    const tw = Math.abs(t1 - ta) > Math.abs(t2 - ta) ? t1 : t2, fl = u.u * (tw - ta), ts = ta + fl / (s.hO * u.k), ti = tw - fl / hi;
    const dO = dewPoint(ta, rh), dI = sd === 'D' ? dewPoint(s.tD, s.rhD) : dewPoint(s.tS, s.rhS);
    const cond = tw < ta && ts < dO ? 'out' : tw > ta && ti < dI ? 'in' : '';
    let need = 0;
    if (cond) for (need of [6, 9, 13, 19, 25, 32, 40, 50, 60, 80, 100, 120, 150, 0]) { if (!need) break; const w = U(need / 1000), f = w.u * (tw - ta); if (cond === 'out' ? ta + f / (s.hO * w.k) >= dO : tw - f / hi >= dI) break; }
    o[i] = { t1, t2, ts, ti, cond, insNeed: need, ins: th * 1000 }; return t2;
  };
  // discharge: from the fan outwards; suction: from the ends to the fan, streams mix at the junctions
  m.list.forEach((n, i) => { if (n.side === 'D') one(i, m.up[i] >= 0 ? o[m.up[i]].t2 : s.tD); });
  for (let i = m.list.length - 1; i >= 0; i--) if (m.list[i].side === 'S') { const K = m.kids[i], Q = K.reduce((a, k) => a + q[k], 0); one(i, K.length ? K.reduce((a, k) => a + q[k] * o[k].t2, 0) / Q : s.tS); }
  return o;
}
