// What the page shows, from planes of the field: flow per outlet, losses, evenness.
import type { Case } from './geom';
import { SOLID } from './lattice';

/** flow through each outlet in lattice units (velocity × cells) of the plane x = xOut */
export function outFlows(c: Case, plane: Float32Array): number[] {
  const q = new Array<number>(c.nPort).fill(0);
  for (let k = 0; k < c.port.length; k++) if (c.port[k] >= 0) q[c.port[k]] += plane[4 * k];
  return q;
}
export const inFlow = (c: Case) => { let s = 0; for (let k = 0; k < c.dom.ui.length; k += 4) s += c.dom.ui[k]; return s; };
/** the run has broken down: not a number, or far faster than the inlet */
export function broken(plane: Float32Array): boolean {
  for (let k = 0; k < plane.length; k += 4) { const v = plane[k]; if (!(Math.abs(v) < 0.6)) return true; }
  return false;
}

export interface Station { x: number; ps: number; pt: number; cv: number; back: number; q: number }
/** one cross-section, averaged field: mean static and flow-weighted total pressure (lattice p/ρ), unevenness of the
 *  axial velocity (standard deviation / mean), share of the area with reversed flow, flow */
export function station(c: Case, x: number, plane: Float32Array): Station {
  const o = x * c.ny * c.nz, m = c.dom.mask;
  let n = 0, ps = 0, q = 0, q2 = 0, e = 0, back = 0;
  for (let k = 0; k < c.ny * c.nz; k++) {
    if (m[o + k] === SOLID) continue;
    const u = plane[4 * k], v = plane[4 * k + 1], w = plane[4 * k + 2], p = plane[4 * k + 3];
    n++; ps += p; q += u; q2 += u * u; e += (p + 0.5 * (u * u + v * v + w * w)) * u;
    if (u < 0) back++;
  }
  const a = q / n;
  return { x, ps: ps / n, pt: e / q, cv: Math.sqrt(Math.max(0, q2 / n - a * a)) / a, back: back / n, q };
}

export interface Result {
  engine: string; soft: boolean; cells: number; steps: number; secs: number; mlups: number;
  /** m³/h per outlet; the largest change of an outlet's share between the two halves of the average (relative) */
  flows: number[]; drift: number;
  /** (max − min) / mean of the outlet flows, or of their mean velocities if the pipes differ */
  spread: number;
  st: Station[];
  /** total pressure loss from the inlet plane to the outlets, Pa; its coefficient on the inlet dynamic pressure */
  dp: number; zeta: number;
  /** unevenness of the velocity at the outlet plane, largest share of reversed area over the length */
  cvOut: number; backMax: number;
  /** flow out / flow in − 1 */
  bal: number;
  /** check: loss coefficients 4…10 h after the expansion */
  chk?: { x: number; loss: number; rise: number }[];
}
export function stationsAt(c: Case): number[] {
  const n = Math.min(60, c.xOut - 1), s = new Set<number>([c.xRef, c.xOut]);
  for (let k = 0; k <= n; k++) s.add(Math.round(1 + (c.xOut - 1) * k / n));
  if (c.nz && c.dom.per) { const h = c.nz / 2; for (const a of [2, 4, 6, 8, 10, 12]) s.add(2 * h + a * h); }
  return [...s].filter(x => x >= 1 && x <= c.xOut).sort((a, b) => a - b);
}
/** m1: outlet flows averaged over the first part `w1` (0…1) of the samples, m: over all of them (lattice units) */
export function summary(c: Case, flowM3h: number, m1: number[], w1: number, m: number[], st: Station[]): Pick<Result, 'flows' | 'drift' | 'spread' | 'dp' | 'zeta' | 'cvOut' | 'backMax' | 'bal' | 'chk' | 'st'> {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0), tot = sum(m), t1 = sum(m1), m2 = m.map((v, k) => (v - w1 * m1[k]) / (1 - w1)), t2 = sum(m2);
  const area = m.map((_, n) => c.port.reduce((a, p) => a + (p === n ? 1 : 0), 0)), v = m.map((q, n) => q / area[n]), eq = Math.max(...area) / Math.min(...area) < 1.03, w = eq ? m : v;
  const ref = st.find(s => s.x === c.xRef)!, out = st.find(s => s.x === c.xOut)!;
  const qa = inFlow(c), n0 = c.dom.ui.reduce((a, x, k) => a + (k % 4 === 0 && x > 0 ? 1 : 0), 0), dyn = 0.5 * (qa / n0) ** 2;
  let chk: Result['chk'];
  if (c.dom.per) { const h = c.nz / 2, U2 = 0.5 * 0.08 ** 2; chk = [4, 6, 8, 10].map(a => { const s = st.find(q => q.x === (2 + a) * h)!; return { x: a, loss: (ref.pt - s.pt) / U2, rise: (s.ps - ref.ps) / U2 }; }); }
  return {
    flows: m.map(q => q / tot * flowM3h), drift: Math.max(...m.map((_, k) => Math.abs(m2[k] / t2 - m1[k] / t1) / (m[k] / tot))),
    spread: m.length > 1 ? (Math.max(...w) - Math.min(...w)) / (sum(w) / w.length) : 0,
    st, dp: (ref.pt - out.pt) * c.cp, zeta: (ref.pt - out.pt) / dyn, cvOut: out.cv, backMax: Math.max(...st.map(s => s.back)), bal: tot / qa - 1, chk,
  };
}
