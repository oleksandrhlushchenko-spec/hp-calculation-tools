// Thermophysical properties of CO2 and water by interpolation of tables built with CoolProp
// (tools/gen_tables.py). Units: p in Pa, T in deg C, h in J/kg, s in J/(kg K), v in m3/kg.
import tables from '../data/tables.json';

const D: any = tables;
export const TK = 273.15;
export const CRIT = { T: D.meta.Tc as number, p: D.meta.pc as number, h: D.meta.hc as number, s: D.meta.sc as number };
export const BG = D.bg as {
  isotherms: { T: number; h: number[]; p: number[] }[];
  isobars: { p: number; s: number[]; T: number[] }[];
};
export const SAT = D.sat as { T: number[]; p: number[]; hl: number[]; hv: number[]; sl: number[]; sv: number[]; vl: number[]; vv: number[]; ml: number[]; mv: number[] };
export const LIMITS = { pMin: Math.exp(D.grid.lnP0), pMax: Math.exp(D.grid.lnP1), hMin: D.grid.H0 as number, hMax: D.grid.H1 as number };

/** table stored as 16-bit codes between lo and hi (optionally of the logarithm) */
function u16(q: { b: string; lo: number; hi: number; log: boolean }): Float32Array {
  const bin = atob(q.b), n = bin.length >> 1, out = new Float32Array(n), k = (q.hi - q.lo) / 65535;
  for (let i = 0; i < n; i++) { const v = q.lo + (bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) * k; out[i] = q.log ? Math.exp(v) : v; }
  return out;
}
const G = D.grid;
const GT = u16(G.T), GS = u16(G.S), GV = u16(G.V), GM = u16(G.M);

/** index i such that a[i] <= x <= a[i+1] (clamped) and the fraction inside the interval */
function locate(a: number[], x: number): [number, number] {
  let lo = 0, hi = a.length - 1;
  if (x <= a[0]) return [0, 0];
  if (x >= a[hi]) return [hi - 1, 1];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m; else hi = m; }
  return [lo, (x - a[lo]) / (a[lo + 1] - a[lo])];
}
const mix = (a: number[], i: number, f: number) => a[i] + f * (a[i + 1] - a[i]);

export interface SatState { T: number; p: number; hl: number; hv: number; sl: number; sv: number; vl: number; vv: number; ml: number; mv: number }
function satAt(i: number, f: number): SatState {
  // pressure is interpolated in ln p, which is nearly linear in T
  const p = Math.exp(Math.log(SAT.p[i]) + f * (Math.log(SAT.p[i + 1]) - Math.log(SAT.p[i])));
  return { T: mix(SAT.T, i, f), p, hl: mix(SAT.hl, i, f), hv: mix(SAT.hv, i, f), sl: mix(SAT.sl, i, f), sv: mix(SAT.sv, i, f), vl: mix(SAT.vl, i, f), vv: mix(SAT.vv, i, f), ml: mix(SAT.ml, i, f), mv: mix(SAT.mv, i, f) };
}
export function satT(T: number): SatState { const [i, f] = locate(SAT.T, T); return satAt(i, f); }
export function satP(p: number): SatState {
  const [i] = locate(SAT.p, p);
  const f = Math.min(1, Math.max(0, (Math.log(p) - Math.log(SAT.p[i])) / (Math.log(SAT.p[i + 1]) - Math.log(SAT.p[i]))));
  return satAt(i, f);
}

function grid(arr: Float32Array, p: number, h: number): number {
  let x = (Math.log(p) - G.lnP0) / (G.lnP1 - G.lnP0) * (G.NP - 1);
  let y = (h - G.H0) / (G.H1 - G.H0) * (G.NH - 1);
  x = Math.min(G.NP - 1, Math.max(0, x)); y = Math.min(G.NH - 1, Math.max(0, y));
  const i = Math.min(G.NP - 2, Math.floor(x)), j = Math.min(G.NH - 2, Math.floor(y));
  const fx = x - i, fy = y - j, k = i * G.NH + j;
  return (arr[k] * (1 - fy) + arr[k + 1] * fy) * (1 - fx) + (arr[k + G.NH] * (1 - fy) + arr[k + G.NH + 1] * fy) * fx;
}
/** single-phase value near the dome: interpolate along h between the saturation point and the first
 *  grid column fully outside the dome, so that the kink at the saturation line is not smeared */
function outside(arr: Float32Array, p: number, h: number, hsat: number, vsat: number, vapour: boolean): number {
  const dh = (G.H1 - G.H0) / (G.NH - 1);
  const hn = vapour ? hsat + 3 * dh : hsat - 3 * dh;
  if (vapour ? h >= hn : h <= hn) return grid(arr, p, h);
  const vn = grid(arr, p, hn);
  return vsat + (h - hsat) / (hn - hsat) * (vn - vsat);
}
type Key = 'T' | 's' | 'v';
function prop(arr: Float32Array, key: Key, p: number, h: number): number {
  if (p < CRIT.p) {
    const s = satP(p), l = key === 'T' ? s.T : key === 's' ? s.sl : s.vl, g = key === 'T' ? s.T : key === 's' ? s.sv : s.vv;
    if (h >= s.hl && h <= s.hv) return l + (h - s.hl) / (s.hv - s.hl) * (g - l);
    return h > s.hv ? outside(arr, p, h, s.hv, g, true) : outside(arr, p, h, s.hl, l, false);
  }
  return grid(arr, p, h);
}
export const Tph = (p: number, h: number) => prop(GT, 'T', p, h);
export const sph = (p: number, h: number) => prop(GS, 's', p, h);
export const vph = (p: number, h: number) => prop(GV, 'v', p, h);
/** dynamic viscosity, Pa s; in the two-phase region the homogeneous (McAdams) mixture value */
export function muph(p: number, h: number): number {
  if (p < CRIT.p) {
    const s = satP(p);
    if (h >= s.hl && h <= s.hv) { const x = (h - s.hl) / (s.hv - s.hl); return 1 / (x / s.mv + (1 - x) / s.ml); }
    return h > s.hv ? outside(GM, p, h, s.hv, s.mv, true) : outside(GM, p, h, s.hl, s.ml, false);
  }
  return grid(GM, p, h);
}
/** vapour quality at (p, h) below the critical pressure, clamped to 0..1 */
export function quality(p: number, h: number): number {
  if (p >= CRIT.p) return NaN;
  const s = satP(p); return Math.min(1, Math.max(0, (h - s.hl) / (s.hv - s.hl)));
}
function bisect(f: (h: number) => number, target: number, lo: number, hi: number): number {
  for (let k = 0; k < 50; k++) { const m = 0.5 * (lo + hi); if (f(m) < target) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}
/** enthalpy at (p, T); below the critical pressure the branch follows T relative to the saturation temperature */
export function hpT(p: number, T: number): number {
  let lo = LIMITS.hMin, hi = LIMITS.hMax;
  if (p < CRIT.p) { const s = satP(p); if (T <= s.T) hi = s.hl; else lo = s.hv; }
  return bisect(h => Tph(p, h), T, lo, hi);
}
export function hps(p: number, s: number): number { return bisect(h => sph(p, h), s, LIMITS.hMin, LIMITS.hMax); }

export interface WaterTable { T0: number; dT: number; h: number[]; s: number[] }
export const WATER: WaterTable = D.water;
function wAt(a: number[], T: number): number {
  const x = Math.min(a.length - 1, Math.max(0, (T - WATER.T0) / WATER.dT)), i = Math.min(a.length - 2, Math.floor(x));
  return a[i] + (x - i) * (a[i + 1] - a[i]);
}
export const hWater = (T: number) => wAt(WATER.h, T);
export const sWater = (T: number) => wAt(WATER.s, T);
export function TWater(h: number): number { const [i, f] = locate(WATER.h, h); return WATER.T0 + (i + f) * WATER.dT; }
