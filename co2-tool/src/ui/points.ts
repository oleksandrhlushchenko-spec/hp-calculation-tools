// Numbering of the cycle points: plain numbers along the flow starting at the GC-1 inlet, only for the points of the current scheme.
import type { Result, PtId } from '../core/cycle';
import { satP, CRIT } from '../core/props';

const ORDER: PtId[] = ['1', 'i1', 'ix', 'i2', 'pm', 'ms', 'i3a', 'j', 'i3', 'c2', 'p2', '2', '2x', 'a', 'b', 'c', '3', '3s', '3x', 'r0', 'r', 'L', 'k1', 'k2', 'k3', 'V', 'F', 'Fx',
  'Lx', 'Ly', '5', 'u1', 'u2', 'u3', '6', '7', '1x', 'ss', 'b5', 'v1', 'v2', 'v3', 'b6', 'b1x', 'b1', 'b2', 'm5', 'y1', 'y2', 'y3', 'm6', 'n5', 'z1', 'z2', 'z3', 'n6', 'n1', 'n2', 'i1s', '2s', 'p2s'];

/** label key of a point: the inlet and the outlet of a pumped line are its circulation receiver's feed and gas */
const PUMPED: Record<string, number> = { '5': 0, '6': 0, b5: 1, b6: 1, m5: 2, m6: 2, n5: 3, n6: 3 };
export function ptKey(r: Result, id: string): string {
  if (r.nr && (id === 'r' || id === 'L' || id === 'V')) return 'p.' + id + 'n';   // no receiver: its circulation receiver
  if (id === 'i3' && r.inj?.on && r.inj.m > 0) return 'p.i3j';
  const k = PUMPED[id]; return 'p.' + id + (k !== undefined && r.pu?.[k] ? 'p' : ''); }
/** label key of an exergy-destruction item: the feed valve of a pumped line is its level valve */
export function edKey(r: Result, k: string): string {
  if (k === 'CM' && r.two) return 'e.CM1';
  if ((k === 'EEV' && r.pu?.[0]) || (k === 'EEV2' && r.pu?.[1]) || (k === 'EEVMT' && (r.pu?.[2] || r.pu?.[3]))) return 'e.' + k + 'p';
  return 'e.' + k;
}
/** the points of this scheme in the order of their numbers: from the GC-1 inlet along the flow, the compressors last */
export function orderedIds(r: Result): PtId[] {
  const ids = ORDER.filter(id => r.ids.includes(id));
  const k = Math.max(0, ids.indexOf(ids.includes('2x') ? '2x' : '2'));
  return [...ids.slice(k), ...ids.slice(0, k)];
}
/** point id -> its number in this scheme (absent when the point is not shown) */
export function pointNumbers(r: Result): Record<string, string> {
  const out: Record<string, string> = {};
  orderedIds(r).forEach((id, i) => { out[id] = String(i + 1); });
  return out;
}

/** vapour quality of a point inside the two-phase region (saturated liquid 0 and saturated vapour 1 included), NaN
 *  outside it and above the critical pressure */
export function ptX(q: { p: number; h: number }): number {
  if (!(q.p < CRIT.p)) return NaN;
  const sp = satP(q.p), x = (q.h - sp.hl) / (sp.hv - sp.hl);
  return x >= -1e-4 && x <= 1 + 1e-4 ? Math.min(1, Math.max(0, x)) : NaN;
}
/** a wet point: two-phase, neither saturated liquid nor saturated vapour */
export const isWet = (x: number) => x > 0.002 && x < 0.998;
