// Fan curve, operating point, and the flows that really come out of the ends.
import { Model, type Result, type Sys } from './calc';
import type { Node, Side } from './net';

export interface Curve { q: number[]; p: number[] }
/** total pressure of the fan at the flow q; straight lines between the points, the last slope goes on beyond them */
export function fanP(c: Curve, q: number): number {
  const n = c.q.length; let k = 1; while (k < n - 1 && q > c.q[k]) k++;
  const a = k - 1, s = (c.p[k] - c.p[a]) / (c.q[k] - c.q[a]); return c.p[a] + s * (q - c.q[a]);
}
/** the curve: the user's points, or a typical shape of a centrifugal fan put through the design point */
export function curveOf(s: Sys, r: Result): Curve {
  if (s.curve === 'own') { const P = s.pts.filter(p => p.q >= 0 && p.p >= 0).sort((a, b) => a.q - b.q).filter((p, k, A) => !k || p.q > A[k - 1].q); return { q: P.map(p => p.q), p: P.map(p => p.p) }; }
  const x = Array.from({ length: 35 }, (_, k) => k / 20);
  return { q: x.map(v => v * r.qFan), p: x.map(v => (1.28 + 0.35 * v - 0.63 * v * v) * r.pFan) };
}

/** network whose dampers and sizes are fixed at the result of the design calculation */
export class Plant {
  m: Model; sides: { sd: Side; ends: number[] }[]; ahu: number; q0: number;
  constructor(s: Sys, nodes: Node[], r: Result, damped: boolean) {
    this.m = new Model(s, nodes); const m = this.m;
    m.list.forEach((n, i) => { const p = r.by.get(n.id)!; m.setT(i, p.tn); m.setDims(i, p.dims); m.q0[i] = p.q; m.leak[i] = p.leak; });
    if (damped) for (const d of r.dampers) m.damp[m.ix.get(d.n.id)!] = d.dp;
    this.sides = (['D', 'S'] as const).map(sd => ({ sd, ends: m.ends.map((_, k) => k).filter(k => m.list[m.ends[k]].side === sd) })).filter(x => x.ends.length);
    this.ahu = s.ahu; this.q0 = r.qFan;
  }
  /** distribution of the total flow Q of a side over its ends; returns the pressure the side takes.
   *  Newton's method on "every path takes the same pressure" */
  share(side: { sd: Side; ends: number[] }, Q: number, qe: number[]): number {
    const m = this.m, E = side.ends, n = E.length, leak = m.list.reduce((a, x, i) => a + (x.side === side.sd ? m.leak[i] : 0), 0), goal = Math.max(Q * 0.02, Q - leak);
    const sum = E.reduce((a, k) => a + qe[k], 0) || 1; for (const k of E) qe[k] *= goal / sum;
    const path = E.map(k => { const o: number[] = []; for (let i = m.ends[k]; i >= 0; i = m.up[i]) o.push(i); return o; });
    let P = 0;
    const lossOf = () => { const q = m.flows(qe), X = m.list.map((_, i) => m.piece(i, q)), dp = X.map(x => x.dp), g = X.map(x => x.g); return { q, g, p: path.map(a => a.reduce((s, i) => s + dp[i], 0)) }; };
    let L = lossOf(), err = Infinity;
    for (let it = 0; it < 60; it++) {
      P = L.p.reduce((a, b) => a + b, 0) / n; err = Math.max(...L.p.map(v => Math.abs(v - P)));
      if (n === 1 || err < 1e-4 * Math.max(1, P)) break;
      // Jacobian from the slopes of the pieces shared by two paths; the last unknown is the common pressure
      const J: number[][] = [];
      for (let a = 0; a < n; a++) {
        const row = new Array<number>(n + 2).fill(0), mine = new Set(path[a]);
        for (let b = 0; b < n; b++) for (const i of path[b]) if (mine.has(i)) row[b] += L.g[i];
        row[n] = -1; row[n + 1] = -L.p[a]; J.push(row);
      }
      J.push([...new Array<number>(n).fill(1), 0, 0]);
      const dx = gauss(J); if (!dx) break;
      let f = 1; const old = E.map(k => qe[k]);
      for (let a = 0; a < n; a++) if (dx[a] < 0) f = Math.min(f, -0.7 * old[a] / dx[a]);
      for (let h = 0; h < 6; h++) {
        E.forEach((k, a) => { qe[k] = Math.max(1e-3, old[a] + f * dx[a]); });
        const L2 = lossOf(), P2 = L2.p.reduce((a, b) => a + b, 0) / n;
        if (Math.max(...L2.p.map(v => Math.abs(v - P2))) < err || h === 5) { L = L2; break; }
        f /= 2;
      }
    }
    return P;
  }
  /** pressure the whole network takes at the fan flow Q; qe receives the flows of the ends */
  need(Q: number, qe: number[]): number { let p = this.ahu * (Q / this.q0) ** 2; for (const x of this.sides) p += this.share(x, Q, qe); return p; }
  start(): number[] { return this.m.ends.map(i => this.m.q0[i]); }
  /** operating point on the fan curve */
  point(c: Curve): { q: number; p: number; qe: number[] } | null {
    const qe = this.start(); let a = this.q0 * 0.03, b = this.q0 * 4, x = this.q0, p = 0;
    const g = (Q: number) => { p = this.need(Q, qe); return fanP(c, Q) - p; };
    if (g(a) <= 0) return null;
    for (let k = 0; k < 60; k++) {
      const v = g(x); if (Math.abs(v) < 1e-3 * Math.max(1, p)) return { q: x, p, qe };
      if (v > 0) a = x; else b = x;
      // the network takes about k·Q²: next guess from the parabola through this point, kept inside the bracket
      const kq = p / (x * x), h = x * 1e-3, s = (fanP(c, x + h) - fanP(c, x)) / h, n = x + v / (2 * kq * x - s); x = n > a && n < b ? n : (a + b) / 2;
    }
    return { q: x, p, qe };
  }
  /** speed of the fan, share of the speed of the curve, that gives the design flow */
  speed(c: Curve, p: number): number {
    let a = 0.1, b = 4; const ok = (k: number) => k * k * fanP(c, this.q0 / k) >= p; if (!ok(b)) return NaN;
    for (let i = 0; i < 50; i++) { const x = (a + b) / 2; if (ok(x)) b = x; else a = x; } return b;
  }
}
/** solves the augmented system, null if singular */
function gauss(A: number[][]): number[] | null {
  const n = A.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-14) return null; [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let v = A[r][n]; for (let k = r + 1; k < n; k++) v -= A[r][k] * x[k]; x[r] = v / A[r][r]; }
  return x;
}
