// Working fluids: pure refrigerants and mixtures of up to three components (mass fractions), all through CoolProp
// (HEOS). The cycle never calls a slow (p, h) flash: every pressure level it meets is turned once into an isobar
// table (T, h, s, density along the isobar from PT and PQ flashes) and states on it are interpolated with cubic
// Hermite segments (dT/dh = 1/cp, ds/dh = 1/T). Isobars are cached per pressure.
import { cp, cpGen, PAIR, PHASE, phaseOpt, cpErr, type CPState } from './cp';

export const TK = 273.15;
/** ASHRAE 34 safety class */
export type SafetyClass = 'A1' | 'A2L' | 'A2' | 'A3' | 'B1' | 'B2L';
export const CLASSES: SafetyClass[] = ['A1', 'A2L', 'A2', 'A3', 'B1', 'B2L'];
/** flammability rank (1 none … 4 high) */
const FLAM: Record<SafetyClass, number> = { A1: 1, B1: 1, A2L: 2, B2L: 2, A2: 3, A3: 4 };
/** cls: ASHRAE 34 safety class (est: an estimate, no class assigned yet); gwp: GWP 100 years (IPCC AR4, the basis of
 *  the EU F-gas regulation; HFO and HC < 10); hc: hydrocarbon; nat: another natural refrigerant; nomix: not offered in mixtures (ammonia only
 *  pure; CoolProp also hangs on propane/ammonia); noTd: the refrigerant search does not hold it to the discharge
 *  temperature limit (ammonia: its machines cool the discharge and the oil) */
export interface FluidDef { id: string; cp: string; cls: SafetyClass; gwp: number; hc?: boolean; est?: boolean; nomix?: boolean; nat?: boolean; noTd?: boolean }
/** refrigerants offered in the interface (ASHRAE number -> CoolProp name) */
export const FLUIDS: FluidDef[] = [
  { id: 'R290', cp: 'Propane', cls: 'A3', gwp: 3, hc: true }, { id: 'R1270', cp: 'Propylene', cls: 'A3', gwp: 2, hc: true },
  { id: 'R600', cp: 'n-Butane', cls: 'A3', gwp: 4, hc: true }, { id: 'R600a', cp: 'IsoButane', cls: 'A3', gwp: 3, hc: true },
  { id: 'R601', cp: 'n-Pentane', cls: 'A3', gwp: 5, hc: true }, { id: 'R601a', cp: 'Isopentane', cls: 'A3', gwp: 5, hc: true },
  { id: 'R717', cp: 'Ammonia', cls: 'B2L', gwp: 0, nomix: true, nat: true, noTd: true }, { id: 'R744', cp: 'CarbonDioxide', cls: 'A1', gwp: 1, nat: true },
  { id: 'R134a', cp: 'R134a', cls: 'A1', gwp: 1430 }, { id: 'R152a', cp: 'R152A', cls: 'A2', gwp: 124 },
  { id: 'R32', cp: 'R32', cls: 'A2L', gwp: 675 }, { id: 'R245fa', cp: 'R245fa', cls: 'B1', gwp: 1030 },
  { id: 'R365mfc', cp: 'R365MFC', cls: 'A2', gwp: 794, est: true },
  { id: 'R1234yf', cp: 'R1234yf', cls: 'A2L', gwp: 4 }, { id: 'R1234ze(E)', cp: 'R1234ze(E)', cls: 'A2L', gwp: 7 },
  { id: 'R1234ze(Z)', cp: 'R1234ze(Z)', cls: 'A2L', gwp: 1, est: true }, { id: 'R1233zd(E)', cp: 'R1233zd(E)', cls: 'A1', gwp: 1 },
  { id: 'R1336mzz(Z)', cp: 'R1336mzz(Z)', cls: 'A1', gwp: 2 },
];
/** class, GWP and kind of a fluid; for a mixture: GWP by mass fractions, the class of its most flammable component
 *  (a conservative estimate: a blend gets its own class only by test) */
/** syn: synthetic (no hydrocarbon, ammonia or CO2 in it) */
export function specSafety(f: FluidSpec): { cls: SafetyClass; gwp: number; hc: boolean; est: boolean; syn: boolean } {
  const ds = f.ids.map(id => FLUIDS.find(d => d.id === id)!).filter(Boolean);
  if (!ds.length) return { cls: 'A1', gwp: NaN, hc: false, est: true, syn: false };
  let worst = ds[0];
  for (const d of ds) if (FLAM[d.cls] > FLAM[worst.cls] || (FLAM[d.cls] === FLAM[worst.cls] && d.cls[0] === 'B')) worst = d;
  const gwp = ds.reduce((a, d, k) => a + d.gwp * (f.w[k] ?? 0), 0);
  return { cls: worst.cls, gwp, hc: ds.every(d => d.hc), est: ds.length > 1 || ds.some(d => d.est), syn: ds.every(d => !d.hc && !d.nat) };
}
export const flamRank = (c: SafetyClass) => FLAM[c] + (c[0] === 'B' ? 0.5 : 0);
/** a working fluid as the user sets it: components and their mass fractions (sum 1) */
export interface FluidSpec { ids: string[]; w: number[] }
export const specKey = (f: FluidSpec) => f.ids.map((id, k) => `${id}:${(+f.w[k].toFixed(6))}`).join(',');
/** clean a specification: components with a fraction, merged duplicates, fractions normalised */
export function normSpec(f: FluidSpec): FluidSpec {
  const m = new Map<string, number>();
  f.ids.forEach((id, k) => { const w = Math.max(0, f.w[k] || 0); if (w > 0 && FLUIDS.some(d => d.id === id)) m.set(id, (m.get(id) ?? 0) + w); });
  const ids = [...m.keys()], tot = [...m.values()].reduce((a, b) => a + b, 0) || 1;
  return ids.length ? { ids, w: ids.map(id => m.get(id)! / tot) } : { ids: ['R290'], w: [1] };
}
export function specName(f: FluidSpec): string {
  if (f.ids.length === 1) return f.ids[0];
  return f.ids.join('/') + ' ' + f.w.map(w => +(w * 100).toFixed(1)).join('/') + ' %';
}

export interface Sat { p: number; Tb: number; Td: number; hb: number; hd: number; sb: number; sd: number; db: number; dd: number }
/** one isobar: nodes sorted by enthalpy, with derivatives for Hermite interpolation */
/** base temperature step of the single-phase runs of an isobar, K (refined where cp changes) */
const STEP = 10;
/** a time limit for a calculation (the refrigerant search): past it every flash fails at once, so a mixture on which
 *  CoolProp iterates very slowly ends quickly with an error instead of holding the search */
const budget = { until: Infinity, hit: false };
/** a finite limit starts the clock and clears the flag; Infinity ends the limit and leaves the flag to be read. Past a
 *  limit still set nothing is cached: the states found then are failures of the limit, not of the fluid */
export function timeLimit(ms: number): void { if (Number.isFinite(ms)) { budget.until = Date.now() + ms; budget.hit = false; } else budget.until = Infinity; }
export const timeLimitHit = () => budget.hit;
/** flashes are being cut off right now (the limit is set and passed): what they give is not kept in any table */
const cut = () => budget.hit && budget.until !== Infinity;
/** step to which the pressure of an isobar is rounded, Pa (0: exact): fewer distinct isobars where an optimizer tries
 *  many close pressures. Cascade of mixtures: 100 Pa about 10 % faster, COP within 5e-5; 1 kPa about half the time,
 *  COP within 0.03 %. A single cycle of a mixture is hardly faster, and at 1 kPa its optimum may move (R290/R601 90/10:
 *  COP −0.12 %) */
let isoRound = 0;
/** isobars are kept while the tables of all the fluids together stay under this number of nodes (five Float64 arrays,
 *  40 bytes a node: about 50 MB in a worker). A cascade of two mixtures with an IHX builds 3000 isobars of some 160
 *  nodes of one fluid; with fewer kept, the same inputs calculated again built most of them again. Over the budget the
 *  fluid that holds the most nodes drops its isobars unused for the longest time */
const ISO_NODES = 1.2e6;
let isoNodes = 0;
/** clock of the uses of isobars and fluids: a use stamps the object (one number written; moving the entry to the end of
 *  its Map on every hit cost seconds in a cascade of pure fluids, which asks for a kept isobar millions of times) */
let tick = 0;
export const useTick = () => ++tick;
/** nodes of the isobars kept by all the fluids, and the number of these fluids (diagnostics, tests) */
export const isoMem = () => ({ nodes: isoNodes, fluids: LIVE.size, budget: ISO_NODES });
export const setIsoRound = (q: number) => { isoRound = Number.isFinite(q) && q > 0 ? q : 0; };
/** isobars built again on a fresh CoolProp state (rebuilt) and those still missing a part after it (gap) */
export const isoStat = { rebuilt: 0, gap: 0 };
/** saturated states solved again because the QT flash at the PQ temperature gave a pressure beside the given one */
export const satStat = { fixed: 0, filled: 0, refused: 0 };
/** an isobar with a saturation that lacks a node within 1.5 K above the dew or below the bubble temperature (inside its
 *  temperature range) */
function isoGap(I: Isobar, Tlo: number, Thi: number): boolean {
  const T = I.T, n = T.length, s = I.sat;
  if (n < 2) return true;
  if (!s) return false;
  const near = (a: number, b: number) => { for (let k = 0; k < n; k++) if (T[k] >= a && T[k] <= b) return true; return false; };
  if (s.Td + 1.5 < Thi && !near(s.Td + 1e-3, s.Td + 1.5)) return true;
  if (s.Tb - 1.5 > Tlo && !near(s.Tb - 1.5, s.Tb - 1e-3)) return true;
  return false;
}
export class Isobar {
  /** when it was last asked for (useTick) */
  used = 0;
  constructor(public p: number, public h: Float64Array, public T: Float64Array, public s: Float64Array, public d: Float64Array,
    public dTdh: Float64Array, public sat: Sat | null) {}
  private seg(h: number): number {
    const a = this.h; let lo = 0, hi = a.length - 1;
    if (h <= a[0]) return 0;
    if (h >= a[hi]) return hi - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= h) lo = m; else hi = m; }
    return lo;
  }
  /** temperature, K */
  Th(h: number): number {
    const i = this.seg(h), h0 = this.h[i], h1 = this.h[i + 1], L = h1 - h0, t = (h - h0) / L;
    if (t < 0 || t > 1) return this.T[i] + (t < 0 ? this.dTdh[i] * (h - h0) : this.dTdh[i + 1] * (h - h1) + this.T[i + 1] - this.T[i]);
    return herm(t, this.T[i], this.T[i + 1], this.dTdh[i] * L, this.dTdh[i + 1] * L);
  }
  /** entropy, J/(kg K): ds/dh = 1/T on an isobar */
  sh(h: number): number {
    const i = this.seg(h), h0 = this.h[i], h1 = this.h[i + 1], L = h1 - h0, t = (h - h0) / L;
    if (t < 0) return this.s[i] + (h - h0) / this.T[i];
    if (t > 1) return this.s[i + 1] + (h - h1) / this.T[i + 1];
    return herm(t, this.s[i], this.s[i + 1], L / this.T[i], L / this.T[i + 1]);
  }
  /** density, kg/m3 (linear in 1/rho) */
  dh(h: number): number {
    const i = this.seg(h), t = (h - this.h[i]) / (this.h[i + 1] - this.h[i]);
    return 1 / ((1 - t) / this.d[i] + t / this.d[i + 1]);
  }
  /** enthalpy at a temperature (K): T rises with h along the isobar; on the plateau of a pure fluid the vapour side */
  hT(T: number): number {
    const a = this.T, n = a.length;
    if (T <= a[0]) return this.h[0] + (T - a[0]) / this.dTdh[0];
    if (T >= a[n - 1]) return this.h[n - 1] + (T - a[n - 1]) / Math.max(this.dTdh[n - 1], 1e-9);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= T) lo = m; else hi = m; }
    // invert the Hermite segment by a few Newton steps from the linear guess
    let h = a[hi] === a[lo] ? this.h[hi] : this.h[lo] + (T - a[lo]) / (a[hi] - a[lo]) * (this.h[hi] - this.h[lo]);
    for (let k = 0; k < 6; k++) {
      const f = this.Th(h) - T, e = 1e-3 * (this.h[hi] - this.h[lo]) + 1e-6, d = (this.Th(h + e) - this.Th(h - e)) / (2 * e);
      if (!(d > 0)) break;
      const hn = Math.min(this.h[hi], Math.max(this.h[lo], h - f / d));
      if (Math.abs(hn - h) < 1e-6) { h = hn; break; }
      h = hn;
    }
    return h;
  }
  /** enthalpy at an entropy */
  hs(s: number): number {
    const a = this.s, n = a.length;
    if (s <= a[0]) return this.h[0] + (s - a[0]) * this.T[0];
    if (s >= a[n - 1]) return this.h[n - 1] + (s - a[n - 1]) * this.T[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= s) lo = m; else hi = m; }
    let h = this.h[lo] + (s - a[lo]) / (a[hi] - a[lo]) * (this.h[hi] - this.h[lo]);
    for (let k = 0; k < 6; k++) {
      const f = this.sh(h) - s, T = this.Th(h);
      const hn = Math.min(this.h[hi], Math.max(this.h[lo], h - f * T));
      if (Math.abs(hn - h) < 1e-6) { h = hn; break; }
      h = hn;
    }
    return h;
  }
  /** vapour quality by enthalpy (null outside the two-phase region or above the critical pressure) */
  x(h: number): number | null {
    const q = this.sat; if (!q) return null;
    const x = (h - q.hb) / (q.hd - q.hb);
    return x >= 0 && x <= 1 ? x : null;
  }
  get hMin() { return this.h[0]; }
  get hMax() { return this.h[this.h.length - 1]; }
}
/** the blended isobars of the search mode: their switch (for comparisons), the step of the coarse pressure grid in
 *  ln p, the highest pressure as a part of the cricondenbar, and the step (K) to which the upper temperature of a node
 *  isobar is rounded up, so one node serves the requests of a range of limits (0: a node for every limit) */
export const blendOpt = { on: true, step: 2e-2, top: 0.8, capStep: 50 };
/** the part of a near-critical isobar inside the envelope from (p, T) flashes (switch for comparisons) */
export const nearCritPT = { on: true };
export const blendStat = { n: 0, exact: 0 };
/** the isobar at p between two isobars with saturation, A below and B above it: the nodes of the nearer one, each
 *  joined with the state of the other at the same subcooling (liquid), quality by enthalpy (two-phase) or superheat
 *  (vapour); T, h, s and 1/rho linear in ln p. Saturation temperatures are nearly linear in ln p (their curvature
 *  gives about 1e-4 K over a step of 1 % in pressure) */
export function blendIso(A: Isobar, B: Isobar, p: number): Isobar | null {
  const w = Math.log(p / A.p) / Math.log(B.p / A.p), nearA = w < 0.5, M = nearA ? A : B, O = nearA ? B : A, u = nearA ? w : 1 - w;
  const sm = M.sat!, so = O.sat!, n = M.h.length, mix = (a: number, b: number) => a + u * (b - a);
  const H = new Float64Array(n), T = new Float64Array(n), S = new Float64Array(n), D = new Float64Array(n), G = new Float64Array(n);
  const tp = new Uint8Array(n), e = 20;
  for (let j = 0; j < n; j++) {
    const h = M.h[j];
    let ho: number, To: number, go = 0;
    if (h < sm.hb - 1e-6) { To = so.Tb + (M.T[j] - sm.Tb); ho = Math.min(O.hT(To), so.hb); To = O.Th(ho); go = (To - O.Th(ho - e)) / e; }
    else if (h > sm.hd + 1e-6) { To = so.Td + (M.T[j] - sm.Td); ho = Math.max(O.hT(To), so.hd); To = O.Th(ho); go = (O.Th(ho + e) - To) / e; }
    else { tp[j] = 1; ho = so.hb + (h - sm.hb) / (sm.hd - sm.hb) * (so.hd - so.hb); To = O.Th(ho); }
    H[j] = mix(h, ho); T[j] = mix(M.T[j], To); S[j] = mix(M.s[j], O.sh(ho)); D[j] = 1 / mix(1 / M.d[j], 1 / O.dh(ho));
    G[j] = tp[j] ? 0 : mix(M.dTdh[j], go);
    if (j > 0 && !(H[j] > H[j - 1])) return null;
  }
  // inside the dome the slope from the neighbouring two-phase nodes, as in the isobar itself
  for (let k = 0; k < n; k++) if (tp[k]) { const a = k > 0 && tp[k - 1] ? k - 1 : k, b = k + 1 < n && tp[k + 1] ? k + 1 : k; G[k] = b > a ? (T[b] - T[a]) / (H[b] - H[a]) : 0; }
  const sat: Sat = { p, Tb: mix(sm.Tb, so.Tb), Td: mix(sm.Td, so.Td), hb: mix(sm.hb, so.hb), hd: mix(sm.hd, so.hd), sb: mix(sm.sb, so.sb), sd: mix(sm.sd, so.sd),
    db: 1 / mix(1 / sm.db, 1 / so.db), dd: 1 / mix(1 / sm.dd, 1 / so.dd) };
  return new Isobar(p, H, T, S, D, G, sat);
}
function herm(t: number, y0: number, y1: number, m0: number, m1: number): number {
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
}

/** the error of a fluid that CoolProp cannot build (for example a pair without interaction parameters) */
export class FluidError extends Error {}
/** progress beat of a long calculation: called after every isobar built, at most once in BEAT_MS. A CoolProp flash
 *  that never returns stops the beats, which tells a hang from a calculation that is merely long */
const BEAT_MS = 2000;
let beatFn: (() => void) | null = null, beatAt = 0;
export function onBeat(fn: (() => void) | null): void { beatFn = fn; beatAt = Date.now(); }
function beat(): void { if (beatFn) { const t = Date.now(); if (t - beatAt >= BEAT_MS) { beatAt = t; beatFn(); } } }
/** pairs (by CoolProp name) that run on the estimated linear mixing rule; the rule lives in the module, so the set
 *  is cleared on a new module (cpGen) */
const EST = new Set<string>(); let estGen = -1;
const pairKey = (a: string, b: string) => [a, b].sort().join('&');
function estimatePairs(names: string[]): boolean {
  const M = cp();
  if (!M.apply_simple_mixing_rule || !M.get_fluid_param_string) return false;
  if (estGen !== cpGen) { EST.clear(); estGen = cpGen; }
  let any = false;
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    try {
      M.apply_simple_mixing_rule(M.get_fluid_param_string(names[i], 'CAS'), M.get_fluid_param_string(names[j], 'CAS'), 'linear');
      EST.add(pairKey(names[i], names[j])); any = true;
    } catch { /* the pair has data (or is already estimated) */ }
  }
  return any || names.some((a, k) => names.slice(k + 1).some(b => EST.has(pairKey(a, b))));
}

/** counters of the imposed-phase runs (diagnostics) */
export const phStat = { runs: 0, drop: 0, mism: 0 };

const LIVE = new Set<Fluid>();

export class Fluid {
  readonly spec: FluidSpec; readonly name: string; readonly pure: boolean;
  AS: CPState;
  /** when the cache of fluids last gave it out (useTick) */
  used = 0;
  readonly pc: number;                             // critical pressure, Pa (NaN when the mixture solver fails)
  private tc: number | undefined;
  /** critical temperature, K (NaN when the mixture solver fails). For a mixture CoolProp traces the critical points
   *  again for every call (10-60 ms each for T_critical and p_critical); the cycles need the pressure only, so the
   *  temperature of a mixture is found when something first asks for it (the diagrams) */
  get Tc(): number {
    if (this.tc === undefined) { let T = NaN; try { T = this.AS.T_critical(); } catch { /* not found */ } this.tc = T; }
    return this.tc;
  }
  readonly Tlo: number; readonly Thi: number;      // range of the tables, K
  private isoC = new Map<string, Isobar>();
  private nodes = 0;
  /** keep an isobar (exact or blended) and hold the budget of all the fluids */
  private keep(m: Map<string, Isobar>, key: string, I: Isobar): void {
    I.used = ++tick;
    m.set(key, I); this.nodes += I.h.length; isoNodes += I.h.length;
    // over the budget: the fluid with the most nodes drops its isobars unused for the longest time, down to 90 % of
    // the budget (one pass over its tables for many isobars to come)
    for (let k = 0; k < 16 && isoNodes > ISO_NODES; k++) {
      let big: Fluid = this;
      for (const f of LIVE) if (f.nodes > big.nodes) big = f;
      if (!big.trim(I)) break;
    }
  }
  private trim(kept: Isobar): boolean {
    const all: [Map<string, Isobar>, string, Isobar][] = [];
    for (const m of [this.blC, this.isoC]) for (const [k, J] of m) if (J !== kept) all.push([m, k, J]);
    all.sort((a, b) => a[2].used - b[2].used);
    let n = 0;
    for (const [m, k, J] of all) {
      if (isoNodes <= 0.9 * ISO_NODES) break;
      m.delete(k); this.nodes -= J.h.length; isoNodes -= J.h.length; n++;
    }
    return n > 0;
  }
  /** free the CoolProp state and the tables (the fluid leaves the cache) */
  dispose(): void {
    LIVE.delete(this); isoNodes -= this.nodes; this.nodes = 0;
    this.isoC.clear(); this.blC.clear(); this.satC.clear(); this.pdC.clear(); this.ptC.clear();
    try { (this.AS as unknown as { delete?: () => void }).delete?.(); } catch { /* already gone (a new CoolProp module) */ }
  }
  private satC = new Map<number, Sat | null>();
  private pdC = new Map<number, number>();
  /** unimposed (p, T) flashes of the checks beside the saturation line: the check of a saturated state (satQ) and the
   *  check of the end node of an imposed-phase run ask for the same state, which costs 0.5-5 ms on a mixture */
  private ptC = new Map<string, { h: number; s: number; d: number; cp: number } | null>();
  private ptU(p: number, T: number): { h: number; s: number; d: number; cp: number } | null {
    const key = p + '|' + T;
    let r = this.ptC.get(key);
    if (r !== undefined) return r;
    r = this.pT(p, T);
    if (cut()) return r;
    if (this.ptC.size > 256) this.ptC.delete(this.ptC.keys().next().value!);
    this.ptC.set(key, r);
    return r;
  }
  flashes = 0;
  /** some binary pair of the mixture has no CoolProp data and runs on the estimated linear rule */
  readonly bipEst: boolean;
  constructor(spec: FluidSpec, Tlo = -60 + TK, Thi = 330 + TK) {
    this.spec = normSpec(spec); this.name = specName(this.spec); this.pure = this.spec.ids.length === 1;
    const defs = this.spec.ids.map(id => FLUIDS.find(d => d.id === id)!), names = defs.map(d => d.cp);
    if (!this.pure && defs.some(d => d.nomix)) throw new FluidError('err.nomix');
    const make = (): CPState => { const A = cp().factory('HEOS', names.join('&')); if (!this.pure) A.set_mass_fractions(this.spec.w); return A; };
    let AS: CPState;
    try { AS = make(); } catch (e) {
      // no binary interaction data in CoolProp for a pair: the simple linear mixing rule (critical temperatures and
      // volumes linear in composition) stands in for it, and the result says it is an estimate
      const m = cpErr(e);
      if (!/binary pair/i.test(m) || !estimatePairs(names)) throw new FluidError(m);
      try { AS = make(); } catch (e2) { throw new FluidError(cpErr(e2)); }
    }
    this.AS = AS; this.make = make;
    this.bipEst = !this.pure && names.some((a, k) => names.slice(k + 1).some(b => EST.has(pairKey(a, b))));
    let pc = NaN;
    try { pc = this.AS.p_critical(); } catch { /* mixture critical point not found */ }
    this.pc = pc;
    if (this.pure) void this.Tc;
    let tmin = Tlo;
    try { tmin = Math.max(Tlo, this.AS.Tmin() + 2); } catch { /* keep */ }
    // CO2 freezes above its triple point (216.6 K) at a temperature that rises with pressure (219.6 K at 150 bar,
    // 222.7 K at 300 bar); a PT flash below the melting line breaks the memory of CoolProp WASM, so the isobars of a
    // fluid with CO2 start above the melting line of every pressure the program allows
    if (names.includes('CarbonDioxide')) tmin = Math.max(tmin, 224);
    this.Tlo = tmin; this.Thi = Thi;
    // a mixture without binary data fails on its first flash: test it here
    try { this.AS.update(PAIR.PT, 1e5, 300); }
    catch (e) { const m = cpErr(e); try { (this.AS as unknown as { delete?: () => void }).delete?.(); } catch { /* ignore */ } throw new FluidError(m); }
    LIVE.add(this);
  }
  private up(pair: unknown, a: number, b: number): boolean {
    this.flashes++;
    if (budget.until !== Infinity && Date.now() > budget.until) { budget.hit = true; return false; }
    try { this.AS.update(pair, a, b); return Number.isFinite(this.AS.hmass()); } catch { return false; }
  }
  /** bubble and dew states at a pressure; null above the critical pressure or where the flash fails */
  sat(p: number): Sat | null {
    const key = Math.round(p);
    if (this.satC.has(key)) return this.satC.get(key)!;
    let r: Sat | null = null;
    // mixtures: no PQ flash above the cricondenbar (CoolProp may corrupt its memory there)
    const env = this.pure ? null : this.envelope(), pTopMix = env ? Math.max(...env.p) * 0.999 : Infinity;
    if (!(this.pure && p >= this.pc * 0.9995) && !(!this.pure && p >= pTopMix)) {
      const b = this.satQ(p, 0), d = b ? this.satQ(p, 1) : null;
      if (b && d && d.h > b.h + 1 && d.T >= b.T - 1e-6) r = { p, Tb: b.T, Td: d.T, hb: b.h, hd: d.h, sb: b.s, sd: d.s, db: b.d, dd: d.d };
    }
    if (!cut()) this.satC.set(key, r);
    return r;
  }
  /** one saturated state (q = 0 bubble, 1 dew). A PQ flash of a mixture now and then lands on a wrong root (a
   *  temperature tens of kelvin off, or the enthalpy of the other phase): its temperature is checked against the phase
   *  envelope and its enthalpy against the single-phase state just beside it; a wrong one is solved again by QT flashes
   *  from the envelope temperature (secant on the pressure) */
  private satQ(p: number, q: 0 | 1): { T: number; h: number; s: number; d: number } | null {
    const r = this.satQ0(p, q);
    return r || this.pure ? r : this.satFill(p, q);
  }
  /** quality of the (p, T) flash: between 0 and 1 inside the two-phase region; NaN where the flash fails */
  private qPT(p: number, T: number): number {
    if (!this.up(PAIR.PT, p, T)) return NaN;
    try { return this.AS.Q(); } catch { return NaN; }
  }
  /** the saturation temperature from the (p, T) flash alone: the boundary of the two-phase region near Tg (first
   *  step d, K), its quality extrapolated to q; NaN if no boundary is found */
  private satPT(p: number, q: 0 | 1, Tg: number, d0: number): number {
    const two = (x: number) => x > 1e-12 && x < 1 - 1e-12, sg = q === 1 ? -1 : 1;
    let Tin = NaN, xin = NaN, Tout = NaN;
    for (let d = d0; d <= 5 && !(Number.isFinite(Tin) && Number.isFinite(Tout)); d *= 2) {
      if (!Number.isFinite(Tin)) { const T = Tg + sg * d, Q = this.qPT(p, T); if (two(Q)) { Tin = T; xin = Math.abs(q - Q); } }
      if (!Number.isFinite(Tout)) { const T = Tg - sg * d, Q = this.qPT(p, T); if (!Number.isNaN(Q) && !two(Q)) Tout = T; }
    }
    if (!Number.isFinite(Tin) || !Number.isFinite(Tout)) return NaN;
    // the quality is close to linear in T beside the boundary: two points inside give the temperature where it
    // reaches q; a point most of the way there confirms it (a step that leaves the two-phase region moves the outer
    // bound instead)
    let Tp = NaN, xp = NaN, Ts = NaN;
    for (let it = 0; it < 24 && Math.abs(Tout - Tin) > 2e-6; it++) {
      const est = Number.isFinite(Tp) && xp !== xin ? Tin - xin * (Tin - Tp) / (xin - xp) : NaN, inside = (est - Tin) * (est - Tout) < 0;
      if (inside && Math.abs(est - Ts) < 2e-5) return est;
      if (inside) Ts = est;
      const T = inside ? Tin + 0.6 * (est - Tin) : (Tin + Tout) / 2, Q = this.qPT(p, T);
      if (two(Q)) { Tp = Tin; xp = xin; Tin = T; xin = Math.abs(q - Q); } else if (!Number.isNaN(Q)) Tout = T; else return NaN;
    }
    const est = Number.isFinite(Tp) && xp !== xin ? Tin - xin * (Tin - Tp) / (xin - xp) : Tin;
    return (est - Tin) * (est - Tout) <= 0 ? est : Tin;
  }
  /** the nearest pressure on one side (sg), within d in ln p, whose saturation states are already known */
  private satNear(p: number, q: 0 | 1, sg: 1 | -1, dMax: number): { p: number; T: number; d: number } | null {
    let best: { p: number; T: number; d: number } | null = null;
    for (const x of this.satC.values()) {
      if (!x) continue;
      const d = sg * Math.log(x.p / p);
      if (d > 1e-9 && d <= dMax && (!best || d < best.d)) best = { p: x.p, T: q ? x.Td : x.Tb, d };
    }
    return best;
  }
  /** a saturated state where the flashes of CoolProp give none. In bands of pressure (up to 13 % wide, 1-13 % of
   *  the pressures of some mixtures: R290/R152a, R290/R245fa, R290/R32, R290/R744) the PQ flash of the dew point
   *  returns a temperature tens of kelvin off or fails, and the QT flash a pressure a hundred times too high. The
   *  temperature then comes from the nearest pressures on both sides that have the state (1/T linear in ln p; across a
   *  wide band refined on the boundary of the two-phase region of the (p, T) flash), and the state from the (p, T)
   *  flash with the phase imposed: the saturated vapour (liquid) at the dew (bubble) point has the bulk composition. */
  private satFill(p: number, q: 0 | 1): { T: number; h: number; s: number; d: number } | null {
    const ph = q === 1 ? PHASE.gas : PHASE.liq;
    if (ph === null || typeof this.AS.specify_phase !== 'function') return null;
    const env = this.envelope(), pTop = env ? Math.max(...env.p) * 0.999 : Infinity;
    const Tenv = (x: number) => { const cr = this.envCross(x); return cr.length === 2 ? (q === 0 ? Math.min(...cr) : Math.max(...cr)) : NaN; };
    // the nearest pressure on one side that has the state: among those already calculated, else tried at growing steps
    const nb = (sg: 1 | -1) => {
      const best = this.satNear(p, q, sg, 0.12);
      if (best && best.d <= 0.02) return best;
      for (const d of [0.003, 0.008, 0.02, 0.05, 0.12]) {
        if (best && d >= best.d) break;
        const x = p * Math.exp(sg * d); if (x >= pTop) break;
        const r = this.satQ0(x, q, 2); if (r) return { p: x, T: r.T, d };
      }
      return best;
    };
    const a = nb(-1), b = nb(1), Te = Tenv(p);
    let T = NaN;
    if (a && b) T = 1 / (1 / a.T + Math.log(p / a.p) / Math.log(b.p / a.p) * (1 / b.T - 1 / a.T));
    if (!(a && b && Math.max(a.d, b.d) <= 0.02)) {
      // no close neighbours on both sides: only a boundary that the (p, T) flash itself shows, beside the envelope
      // (a band where the bubble point fails too, at low temperature, has no such boundary and stays without states)
      const Tr = this.satPT(p, q, Number.isFinite(T) ? T : Te, Number.isFinite(T) ? 0.03 : 0.3);
      if (!Number.isFinite(Tr) || !(Math.abs(Tr - Te) < 0.5)) return null;
      T = Tr;
    }
    const r = this.satAt(p, q, T);
    if (r) satStat.filled++;
    return r;
  }
  /** the saturated state at a known saturation temperature: the (p, T) flash with the phase imposed (the saturated
   *  vapour at the dew point and the liquid at the bubble point have the bulk composition) */
  private satAt(p: number, q: 0 | 1, T: number): { T: number; h: number; s: number; d: number } | null {
    const ph = q === 1 ? PHASE.gas : PHASE.liq, two = (x: number) => x > 1e-12 && x < 1 - 1e-12;
    if (ph === null || typeof this.AS.specify_phase !== 'function') return null;
    let r: { T: number; h: number; s: number; d: number } | null = null;
    this.AS.specify_phase!(ph);
    try { if (this.up(PAIR.PT, p, T)) r = { T, h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass() }; } finally { this.AS.unspecify_phase!(); }
    // the imposed phase fails near the top of the envelope: the single-phase state a few millikelvin outside the dome
    for (let e = 2e-3; !r && e < 0.05; e *= 4) {
      const Q = this.qPT(p, T + (q ? e : -e));
      if (!Number.isNaN(Q) && !two(Q)) r = { T, h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass() };
    }
    return r;
  }
  /** (plain 1: a state without a word from the QT flash is taken as it is; 2: only a state that the QT flash
   *  reproduces, none of the longer ways: for the neighbours of a state under repair) */
  private satQ0(p: number, q: 0 | 1, plain: 0 | 1 | 2 = 0): { T: number; h: number; s: number; d: number } | null {
    const st = () => ({ T: this.AS.T(), h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass() });
    const pq = this.up(PAIR.PQ, p, q) ? st() : null;
    if (this.pure) return pq;
    // beside the saturated state the fluid is single phase: liquid below the bubble point, vapour above the dew point
    const near = (x: { T: number; h: number }) => {
      const dT = q === 0 ? -0.2 : 0.2;
      const u = this.ptU(p, x.T + dT);
      if (!u) return true;
      const c = u.cp, h = u.h;
      return Math.abs(h - x.h) < 3e3 + Math.abs(dT) * (Number.isFinite(c) && c > 0 ? c : 5e3);
    };
    const cr = this.envCross(p), Te = cr.length === 2 ? (q === 0 ? Math.min(...cr) : Math.max(...cr)) : NaN;
    // secant on the temperature: QT flash pressure equal to p
    const secant = (Ts: number, span: number): { T: number; h: number; s: number; d: number } | null => {
      let T0 = Ts, T1 = Ts + 0.5, f0 = NaN, f1 = NaN;
      if (this.up(PAIR.QT, q, T0)) f0 = Math.log(this.AS.p() / p);
      if (this.up(PAIR.QT, q, T1)) f1 = Math.log(this.AS.p() / p);
      for (let k = 0; k < 12 && Number.isFinite(f0) && Number.isFinite(f1) && f1 !== f0; k++) {
        const T2 = T1 - f1 * (T1 - T0) / (f1 - f0);
        if (!Number.isFinite(T2) || Math.abs(T2 - Ts) > span) break;
        T0 = T1; f0 = f1; T1 = T2;
        if (!this.up(PAIR.QT, q, T1)) break;
        f1 = Math.log(this.AS.p() / p);
        if (Math.abs(f1) < 1e-7) { const x = st(); return near(x) ? x : null; }
      }
      return null;
    };
    if (pq && (!Number.isFinite(Te) || Math.abs(pq.T - Te) < 4) && near(pq)) {
      // the PQ flash now and then returns a temperature a few tenths of a kelvin to 4 K off (a round value in kelvin,
      // or the temperature of the state before it): close enough to pass the two checks above, but the QT flash at
      // that temperature gives a pressure beside p. (A QT flash that fails or lands far away says nothing: the dew
      // flash by temperature has wrong roots of its own at low pressures.) The state is then solved by QT flashes
      let d = NaN;
      if (this.up(PAIR.QT, q, pq.T)) d = this.AS.p() / p - 1;
      if (Math.abs(d) <= 1e-4) return pq;
      if (plain === 2) return null;
      // no word from the QT flash (it fails or lands far away), or one that the secant cannot follow: the temperature
      // is checked against the boundary of the two-phase region of the (p, T) flash (in the bands where the flashes
      // fail, a dew temperature 0.02-3.6 K off passed the two checks above)
      const side = () => {
        if (plain) return pq;
        // (first the cheap check: on the line of the same state at pressures beside it, those already known within
        // 2 %, else 0.3 % below and above)
        const at = (sg: 1 | -1) => this.satNear(p, q, sg, 0.02) ?? (() => { const x = p * Math.exp(sg * 0.003), r = this.satQ0(x, q, 1); return r ? { p: x, T: r.T, d: 0.003 } : null; })();
        const lo = at(-1), hi = lo ? at(1) : null;
        if (lo && hi && Math.abs(1 / (1 / lo.T + Math.log(p / lo.p) / Math.log(hi.p / lo.p) * (1 / hi.T - 1 / lo.T)) - pq.T) < 1e-3) return pq;
        const Tr = this.satPT(p, q, pq.T, 0.03);
        if (Number.isFinite(Tr)) { if (Math.abs(Tr - pq.T) < 1e-3) return pq; satStat.refused++; return this.satAt(p, q, Tr); }
        // no boundary within reach: the state falls only if the flashes show the same phases on both sides of it
        const two = (x: number) => x > 1e-12 && x < 1 - 1e-12, a = this.qPT(p, pq.T + (q ? -0.05 : 0.05)), b = this.qPT(p, pq.T + (q ? 0.05 : -0.05));
        if (Number.isNaN(a) || Number.isNaN(b) || (two(a) && !two(b))) return pq;
        satStat.refused++;
        return null;
      };
      if (!(Math.abs(d) < 0.3)) return side();
      satStat.fixed++;
      return secant(pq.T, 8) ?? side();
    }
    if (plain === 2) return null;
    if (!Number.isFinite(Te)) return pq && near(pq) ? pq : null;
    // the envelope itself can be wrong (some ternary mixtures): a PQ state that the QT flash at its temperature
    // reproduces, and that matches the single-phase state beside it, stands on its own (away from the critical region,
    // where wrong roots are common)
    const env = this.envelope(), pTop = env ? Math.max(...env.p) : Infinity;
    if (pq && p < 0.85 * pTop && near(pq) && this.up(PAIR.QT, q, pq.T) && Math.abs(this.AS.p() / p - 1) < 1e-3 && Math.abs(this.AS.hmass() - pq.h) < 1e3) return pq;
    return secant(Te, 30);
  }
  /** dew pressure at a temperature (K); NaN above the critical temperature or when the flash fails */
  pDew(T: number): number {
    const key = Math.round(T * 1000);
    if (this.pdC.has(key)) return this.pdC.get(key)!;
    let p = NaN;
    if (!(this.pure && T >= this.Tc - 0.01) && this.up(PAIR.QT, 1, T)) p = this.AS.p();
    if (!cut()) this.pdC.set(key, p);
    return p;
  }
  /** bubble pressure at a temperature (K) */
  pBub(T: number): number {
    if (this.pure && T >= this.Tc - 0.01) return NaN;
    return this.up(PAIR.QT, 0, T) ? this.AS.p() : NaN;
  }
  /** state by (p, T), single phase; null on failure */
  pT(p: number, T: number): { h: number; s: number; d: number; cp: number } | null {
    if (!this.up(PAIR.PT, p, T)) return null;
    let c = NaN; try { c = this.AS.cpmass(); } catch { /* two-phase */ }
    return { h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass(), cp: c };
  }
  /** dynamic viscosity, Pa s, at p and T (K); on the saturation line (x 0 or 1) from the PQ flash; NaN where CoolProp
   *  has no viscosity model for the fluid */
  mu(p: number, T: number, x: number | null = null): number {
    const ok = x !== null && (x <= 0.001 || x >= 0.999) ? this.up(PAIR.PQ, p, x <= 0.001 ? 0 : 1) : this.up(PAIR.PT, p, T);
    if (!ok) return NaN;
    try { const v = this.AS.viscosity(); return Number.isFinite(v) && v > 0 ? v : NaN; } catch { return NaN; }
  }
  private blC = new Map<string, Isobar>();
  /** the isobar at p. `Tcap` (K) limits it to the low-temperature part (evaporator), which is much cheaper.
   *  `blend` (search mode of the optimizers, mixtures): the isobar between the two nearest nodes of a coarse pressure
   *  grid (step BLEND in ln p) is blended from the isobars of these nodes, which are built once and shared by all the
   *  trial pressures between them */
  iso(p: number, Tcap?: number, blend = false): Isobar {
    if (blend && blendOpt.on && !this.pure && isoRound === 0) {
      const BLEND = blendOpt.step, k = Math.floor(Math.log(p) / BLEND + 1e-7), pa = Math.exp(k * BLEND), pb = Math.exp((k + 1) * BLEND);
      // the nodes of the grid with one upper temperature for a range of requests (capStep), so a node is not built
      // again for every limit
      const TcN = Tcap === undefined || !(blendOpt.capStep > 0) ? Tcap : Math.ceil(Tcap / blendOpt.capStep) * blendOpt.capStep;
      if (p / pa - 1 < 1e-9) return this.iso(pa, TcN);
      const cap = TcN === undefined ? this.Thi : Math.min(this.Thi, Math.ceil(TcN / 5) * 5 + 5), key = p.toPrecision(12) + '|' + cap + '|' + BLEND;
      const hit = this.blC.get(key);
      if (hit) { hit.used = ++tick; return hit; }
      const A = this.iso(pa, TcN), B = this.iso(pb, TcN);
      const env = this.envelope(), pTop = env ? Math.max(...env.p) : NaN;
      if (A.sat && B.sat && pb < blendOpt.top * pTop && A.h.length > 8 && B.h.length > 8) {
        const r = blendIso(A, B, p);
        if (r) { if (!cut()) this.keep(this.blC, key, r); blendStat.n++; return r; }
      }
      blendStat.exact++;
    }
    if (isoRound > 0) p = Math.max(isoRound, Math.round(p / isoRound) * isoRound);
    const cap = Tcap === undefined ? this.Thi : Math.min(this.Thi, Math.ceil(Tcap / 5) * 5 + 5);
    const key = Math.round(p) + '|' + cap;
    let r = this.isoC.get(key);
    if (r) { r.used = ++tick; return r; }
    // a full isobar also serves a capped request
    const kf = Math.round(p) + '|' + this.Thi, full = this.isoC.get(kf);
    if (full) { full.used = ++tick; return full; }
    r = this.build(p, cap);
    beat();
    // an isobar cut short by the time limit is not kept
    if (!cut()) this.keep(this.isoC, key, r);
    return r;
  }
  private env: { p: number[]; T: number[]; h: number[]; s: number[]; Q: number[] } | null | undefined;
  /** phase envelope of a mixture (CoolProp): pressure, temperature, bulk enthalpy and entropy along the bubble (Q 0)
   *  and dew (Q 1) lines */
  private envData(): { p: number[]; T: number[]; h: number[]; s: number[]; Q: number[] } | null {
    if (this.env !== undefined) return this.env;
    this.env = null;
    if (!this.pure) {
      try {
        this.AS.build_phase_envelope('');
        const d = this.AS.get_phase_envelope_data(), M = this.AS.molar_mass();
        const arr = (v: any): number[] => (v == null ? [] : Array.isArray(v) ? v : Array.from({ length: v.size() }, (_, i) => v.get(i)));
        const p = arr(d.p), T = arr(d.T), h = arr(d.hmolar_vap).map(x => x / M), s = arr(d.smolar_vap).map(x => x / M), Q = arr(d.Q);
        if (p.length > 4) this.env = { p, T, h: h.length === p.length ? h : p.map(() => NaN), s: s.length === p.length ? s : p.map(() => NaN), Q: Q.length === p.length ? Q : p.map(() => NaN) };
      } catch { /* no envelope */ }
    }
    return this.env;
  }
  envelope(): { p: number[]; T: number[] } | null { return this.envData(); }
  /** temperatures where the phase envelope crosses an isobar */
  private envCross(p: number): number[] {
    const e = this.envelope(); if (!e) return [];
    const out: number[] = [];
    for (let i = 0; i + 1 < e.p.length; i++) {
      const a = e.p[i] - p, b = e.p[i + 1] - p;
      if (a * b <= 0 && e.p[i] !== e.p[i + 1]) { const f = Math.log(p / e.p[i]) / Math.log(e.p[i + 1] / e.p[i]); out.push(e.T[i] + f * (e.T[i + 1] - e.T[i])); }
    }
    return out;
  }
  /** a new AbstractState of the fluid (a mixture flash may fail after some earlier states and work on a fresh one) */
  private make: () => CPState;
  private build(p: number, Thi: number): Isobar {
    const I = this.build0(p, Thi);
    if (isoGap(I, this.Tlo, Thi)) {
      // the isobar misses its saturation states or the single phase just beside them: some mixtures fail flashes there
      // only after certain earlier states of the same AbstractState (R290/R134a 90/10 at 8.6613 bar lost 20-42 C and
      // with them the evaporator outlet); built again on a fresh state, which is kept
      try { const A = this.make(); try { (this.AS as unknown as { delete?: () => void }).delete?.(); } catch { /* ignore */ } this.AS = A; } catch { return I; }
      isoStat.rebuilt++;
      const J = this.build0(p, Thi);
      if (!isoGap(J, this.Tlo, Thi)) return J;
      isoStat.gap++;
    }
    return I;
  }
  private build0(p: number, Thi: number): Isobar {
    const sat = this.sat(p);
    type N = { T: number; h: number; s: number; d: number; c: number };
    const one = (T: number): N | null => { const q = this.pT(p, T); return q && Number.isFinite(q.cp) && q.cp > 0 && Number.isFinite(q.h) ? { T, h: q.h, s: q.s, d: q.d, c: q.cp } : null; };
    // single-phase run between two temperatures: steps of 5 K, refined where the enthalpy step or the change of cp is
    // large; a node whose enthalpy does not rise with temperature (a failed flash) is dropped
    const run = (Ta: number, Tb: number, hLo = -Infinity, hHi = Infinity, ph: unknown = null): N[] => {
      if (Tb <= Ta) return [];
      if (ph === null) return run0(Ta, Tb, hLo, hHi);
      // a mixture well below its cricondenbar: the run lies entirely on one side of the phase envelope, so the phase is
      // known and CoolProp skips its stability analysis (the same state, several times faster)
      let seg: N[]; const st = { drop: 0 };
      this.AS.specify_phase!(ph);
      try { seg = run0(Ta, Tb, hLo, hHi, st); } finally { this.AS.unspecify_phase!(); }
      // a node that failed or fell out of order under the imposed phase: the run may cross a phase boundary
      phStat.runs++;
      if (st.drop > 0) { phStat.drop++; return run0(Ta, Tb, hLo, hHi); }
      // the imposed phase may not be the stable one (a liquid-liquid split at low temperature, or a dew point of a
      // multicomponent mixture that the PQ flash puts too low; both lie at an end of the run): the node at each end is
      // flashed again with the phase found by CoolProp; one that differs sends the whole run back to that
      const n = seg.length;
      for (let k = 0; k < n; k++) {
        if (!(k === 0 || k === n - 1)) continue;
        const q = seg[k], u = this.ptU(p, q.T), f = u && Number.isFinite(u.cp) && u.cp > 0 && Number.isFinite(u.h) ? u : null;
        if (!f || Math.abs(f.h - q.h) > 1e-9 * Math.abs(q.h) + 1e-3) { phStat.mism++; return run0(Ta, Tb, hLo, hHi); }
      }
      return seg;
    };
    const run0 = (Ta: number, Tb: number, hLo: number, hHi: number, st = { drop: 0 }): N[] => {
      const n = Math.max(1, Math.ceil((Tb - Ta) / STEP));
      let seg: N[] = [];
      for (let k = 0; k <= n; k++) { const q = one(Ta + (Tb - Ta) * k / n); if (q && q.h > hLo && q.h < hHi) seg.push(q); else st.drop++; }
      const clean = (a: N[]) => a.filter((q, k) => (k === 0 || q.h > a[k - 1].h) && (k === a.length - 1 || q.h < a[k + 1].h));
      const n0 = seg.length;
      seg = clean(seg); st.drop += n0 - seg.length;
      for (let pass = 0; pass < 7; pass++) {
        const out: N[] = []; let added = false;
        for (let k = 0; k < seg.length; k++) {
          out.push(seg[k]);
          const a = seg[k], b = seg[k + 1];
          if (!b) continue;
          const big = b.h - a.h > 30e3 || Math.max(a.c, b.c) / Math.min(a.c, b.c) > 1.25;
          if (big && b.T - a.T > 0.02) { const m = one((a.T + b.T) / 2); if (m && m.h > a.h && m.h < b.h) { out.push(m); added = true; } else st.drop++; }
        }
        seg = out;
        if (!added) break;
      }
      return seg;
    };
    let nodes: N[] = [];
    if (sat) {
      // liquid, two-phase from PQ flashes (h and s linear in quality for a pure fluid, a smooth T(h) for a mixture), vapour
      const env = this.pure ? null : this.envelope(), pTop = env ? Math.max(...env.p) : NaN;
      const imp = !this.pure && phaseOpt.on && PHASE.liq !== null && typeof this.AS.specify_phase === 'function' && p < phaseOpt.top * pTop;
      const liq = run(this.Tlo, Math.min(Thi, sat.Tb - (this.pure ? 0.01 : 0.2)), -Infinity, sat.hb, imp ? PHASE.liq : null);
      const tp: N[] = [];
      const nq = this.pure ? 1 : 12;
      for (let k = 0; k <= nq; k++) {
        // the ends are the saturation states already found
        if (k === 0) tp.push({ T: sat.Tb, h: sat.hb, s: sat.sb, d: sat.db, c: NaN });
        else if (k === nq) tp.push({ T: sat.Td, h: sat.hd, s: sat.sd, d: sat.dd, c: NaN });
        else if (this.up(PAIR.PQ, p, k / nq)) tp.push({ T: this.AS.T(), h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass(), c: NaN });
      }
      const vap = run(Math.max(this.Tlo, sat.Td + (this.pure ? 0.01 : 0.2)), Thi, sat.hd, Infinity, imp ? PHASE.gas : null);
      nodes = [...liq, ...tp, ...vap];
    } else {
      const cr = this.pure ? [] : this.envCross(p);
      if (cr.length >= 1) {
        // a mixture near its critical point: PQ fails but the isobar still crosses the phase envelope; the part
        // inside the envelope from (p, h) flashes
        const Ta = Math.min(...cr) - 0.3, Tb = (cr.length > 1 ? Math.max(...cr) : Math.min(...cr)) + 0.3;
        const liq = run(this.Tlo, Math.min(Thi, Ta)), vap = run(Math.max(this.Tlo, Tb), Thi);
        const ha = liq.length ? liq[liq.length - 1].h : NaN, hb = vap.length ? vap[0].h : NaN;
        const mid: N[] = [];
        if (Number.isFinite(ha) && Number.isFinite(hb) && hb > ha) {
          // by (p, T) flashes between the two crossings (a (p, h) flash is 10-15 times slower there: it iterates on
          // such flashes); where fewer than half of them give a state inside, by (p, h) flashes as before
          if (nearCritPT.on && Tb > Ta) for (let k = 1; k < 14; k++) {
            const T = Ta + (Tb - Ta) * k / 14, q = this.pT(p, T);
            if (q && Number.isFinite(q.h) && q.h > ha && q.h < hb && (!mid.length || q.h > mid[mid.length - 1].h)) mid.push({ T, h: q.h, s: q.s, d: q.d, c: NaN });
          }
          if (mid.length < 7) {
            mid.length = 0;
            for (let k = 1; k < 14; k++) {
              const h = ha + (hb - ha) * k / 14;
              if (this.up(PAIR.HP, h, p)) mid.push({ T: this.AS.T(), h, s: this.AS.smass(), d: this.AS.rhomass(), c: NaN });
            }
          }
        }
        nodes = [...liq, ...mid, ...vap];
      } else {
        // a mixture above its cricondenbar: single phase from end to end
        const env = this.pure ? null : this.envelope(), pTop = env ? Math.max(...env.p) : NaN;
        const imp = !this.pure && phaseOpt.on && PHASE.sc !== null && typeof this.AS.specify_phase === 'function' && p > 1.05 * pTop;
        nodes = run(this.Tlo, Thi, -Infinity, Infinity, imp ? PHASE.sc : null);
      }
    }
    const u: N[] = [];
    for (const q of nodes) if (!u.length || (q.h > u[u.length - 1].h + 1e-3 && q.T >= u[u.length - 1].T - 1e-6 && q.s > u[u.length - 1].s - 1e-9)) u.push(q);
    const n = u.length;
    const H = new Float64Array(n), T = new Float64Array(n), S = new Float64Array(n), D = new Float64Array(n), G = new Float64Array(n);
    u.forEach((q, k) => { H[k] = q.h; T[k] = q.T; S[k] = q.s; D[k] = q.d; });
    // dT/dh: 1/cp in single phase; inside the dome (no cp) from the neighbouring two-phase nodes (0 for a pure fluid)
    const tpn = (j: number) => j >= 0 && j < n && !Number.isFinite(u[j].c);
    for (let k = 0; k < n; k++) {
      if (!tpn(k)) { G[k] = 1 / u[k].c; continue; }
      const a = tpn(k - 1) ? k - 1 : k, b = tpn(k + 1) ? k + 1 : k;
      G[k] = b > a ? (T[b] - T[a]) / (H[b] - H[a]) : 0;
    }
    return new Isobar(p, H, T, S, D, G, sat);
  }
  /** saturation (or phase envelope) lines for the diagrams: bubble and dew states from the lowest temperature up */
  dome(): { bub: { p: number; T: number; h: number; s: number }[]; dew: { p: number; T: number; h: number; s: number }[] } {
    type D = { p: number; T: number; h: number; s: number };
    const bub: D[] = [], dew: D[] = [];
    if (!this.pure) {
      // mixtures: the phase envelope of CoolProp, which runs along one branch up to the critical point and back down
      // the other ("vap" columns hold the bulk phase on both). Its points are sparse far from the critical point, so
      // the lower 85 % of each branch comes from PQ flashes; no PQ flash near or above the critical point (it may
      // corrupt the memory of the module there)
      const e = this.envData(); if (!e) return { bub, dew };
      const n = e.p.length, ks = e.Q.findIndex(q => Math.abs(q - e.Q[0]) > 0.5);
      if (ks <= 0) return { bub, dew };
      const pt = (k: number): D => ({ p: e.p[k], T: e.T[k], h: e.h[k], s: e.s[k] });
      const ok = (q: D) => q.T >= this.Tlo + 1 && Number.isFinite(q.h) && Number.isFinite(q.s);
      const A = Array.from({ length: ks }, (_, k) => pt(k)).filter(ok), B = Array.from({ length: n - ks }, (_, k) => pt(n - 1 - k)).filter(ok);
      const cr = pt(ks), pcr = cr.p;
      const branch = (pts: D[], q: number): D[] => {
        if (!pts.length) return [];
        const j = pts.findIndex(x => x.p > 0.85 * pcr), p0 = pts[0].p, p1 = j > 0 ? pts[j].p : 0.85 * pcr, out: D[] = [];
        for (let k = 0; k < 40 && p1 > p0; k++) {
          const pp = p0 * Math.pow(p1 / p0, k / 40);
          const x = this.satQ(pp, q as 0 | 1); if (x) out.push({ p: pp, T: x.T, h: x.h, s: x.s });
        }
        return out.concat(j >= 0 ? pts.slice(j) : [], [cr]);
      };
      const qA = e.Q[0] > 0.5 ? 1 : 0;
      const a = branch(A, qA), b = branch(B, 1 - qA);
      return qA === 1 ? { bub: b, dew: a } : { bub: a, dew: b };
    }
    const p0 = this.pBub(this.Tlo + 1) || 1e4;
    const pTop = Number.isFinite(this.pc) ? this.pc * 0.9995 : 60e5;
    const N = 70;
    for (let k = 0; k <= N; k++) {
      const f = k / N, p = p0 * Math.pow(pTop / p0, 1 - (1 - f) * (1 - f));
      for (const [q, arr] of [[0, bub], [1, dew]] as const) {
        if (this.up(PAIR.PQ, p, q)) arr.push({ p, T: this.AS.T(), h: this.AS.hmass(), s: this.AS.smass() });
      }
    }
    return { bub, dew };
  }
}

/** water (heat source and heat sink) on one isobar: liquid up to 200 C */
export class Water {
  readonly iso: Isobar;
  constructor(readonly p = 20e5) { this.iso = waterIso(p); }
  h(Tc: number) { return this.iso.hT(Tc + TK); }
  T(h: number) { return this.iso.Th(h) - TK; }
  s(h: number) { return this.iso.sh(h); }
}
function waterIso(p: number): Isobar {
  const A = cp().factory('HEOS', 'Water');
  const H: number[] = [], T: number[] = [], S: number[] = [], D: number[] = [], G: number[] = [];
  for (let t = 0.5; t <= 205; t += 2.5) {
    A.update(PAIR.PT, p, t + TK);
    H.push(A.hmass()); T.push(t + TK); S.push(A.smass()); D.push(A.rhomass()); G.push(1 / A.cpmass());
  }
  (A as { delete?: () => void }).delete?.();
  const f = (a: number[]) => Float64Array.from(a);
  return new Isobar(p, f(H), f(T), f(S), f(D), f(G), null);
}
