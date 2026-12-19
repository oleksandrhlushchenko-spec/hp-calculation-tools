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
 *  pure; CoolProp also hangs on propane/ammonia) */
export interface FluidDef { id: string; cp: string; cls: SafetyClass; gwp: number; hc?: boolean; est?: boolean; nomix?: boolean; nat?: boolean }
/** refrigerants offered in the interface (ASHRAE number -> CoolProp name) */
export const FLUIDS: FluidDef[] = [
  { id: 'R290', cp: 'Propane', cls: 'A3', gwp: 3, hc: true }, { id: 'R1270', cp: 'Propylene', cls: 'A3', gwp: 2, hc: true },
  { id: 'R600', cp: 'n-Butane', cls: 'A3', gwp: 4, hc: true }, { id: 'R600a', cp: 'IsoButane', cls: 'A3', gwp: 3, hc: true },
  { id: 'R601', cp: 'n-Pentane', cls: 'A3', gwp: 5, hc: true }, { id: 'R601a', cp: 'Isopentane', cls: 'A3', gwp: 5, hc: true },
  { id: 'R717', cp: 'Ammonia', cls: 'B2L', gwp: 0, nomix: true, nat: true }, { id: 'R744', cp: 'CarbonDioxide', cls: 'A1', gwp: 1, nat: true },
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
export function timeLimit(ms: number): void { if (Number.isFinite(ms)) { budget.until = Date.now() + ms; budget.hit = false; } else budget.until = Infinity; }
export const timeLimitHit = () => budget.hit;
/** step to which the pressure of an isobar is rounded, Pa (0: exact): fewer distinct isobars where an optimizer tries
 *  many close pressures. Cascade of mixtures: 100 Pa about 10 % faster, COP within 5e-5; 1 kPa about half the time,
 *  COP within 0.03 %. A single cycle of a mixture is hardly faster, and at 1 kPa its optimum may move (R290/R601 90/10:
 *  COP −0.12 %) */
let isoRound = 0;
export const setIsoRound = (q: number) => { isoRound = Number.isFinite(q) && q > 0 ? q : 0; };
/** isobars built again on a fresh CoolProp state (rebuilt) and those still missing a part after it (gap) */
export const isoStat = { rebuilt: 0, gap: 0 };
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

export class Fluid {
  readonly spec: FluidSpec; readonly name: string; readonly pure: boolean;
  AS: CPState;
  readonly Tc: number; readonly pc: number;        // critical point, K / Pa (NaN when the mixture solver fails)
  readonly Tlo: number; readonly Thi: number;      // range of the tables, K
  private isoC = new Map<string, Isobar>();
  private satC = new Map<number, Sat | null>();
  private pdC = new Map<number, number>();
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
    let Tc = NaN, pc = NaN;
    try { Tc = this.AS.T_critical(); pc = this.AS.p_critical(); } catch { /* mixture critical point not found */ }
    this.Tc = Tc; this.pc = pc;
    let tmin = Tlo;
    try { tmin = Math.max(Tlo, this.AS.Tmin() + 2); } catch { /* keep */ }
    // CO2 freezes above its triple point (216.6 K) at a temperature that rises with pressure (219.6 K at 150 bar,
    // 222.7 K at 300 bar); a PT flash below the melting line breaks the memory of CoolProp WASM, so the isobars of a
    // fluid with CO2 start above the melting line of every pressure the program allows
    if (names.includes('CarbonDioxide')) tmin = Math.max(tmin, 224);
    this.Tlo = tmin; this.Thi = Thi;
    // a mixture without binary data fails on its first flash: test it here
    try { this.AS.update(PAIR.PT, 1e5, 300); } catch (e) { throw new FluidError(cpErr(e)); }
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
    this.satC.set(key, r);
    return r;
  }
  /** one saturated state (q = 0 bubble, 1 dew). A PQ flash of a mixture now and then lands on a wrong root (a
   *  temperature tens of kelvin off, or the enthalpy of the other phase): its temperature is checked against the phase
   *  envelope and its enthalpy against the single-phase state just beside it; a wrong one is solved again by QT flashes
   *  from the envelope temperature (secant on the pressure) */
  private satQ(p: number, q: 0 | 1): { T: number; h: number; s: number; d: number } | null {
    const st = () => ({ T: this.AS.T(), h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass() });
    const pq = this.up(PAIR.PQ, p, q) ? st() : null;
    if (this.pure) return pq;
    // beside the saturated state the fluid is single phase: liquid below the bubble point, vapour above the dew point
    const near = (x: { T: number; h: number }) => {
      const dT = q === 0 ? -0.2 : 0.2;
      if (!this.up(PAIR.PT, p, x.T + dT)) return true;
      let c = NaN; try { c = this.AS.cpmass(); } catch { /* two-phase */ }
      const h = this.AS.hmass();
      return Math.abs(h - x.h) < 3e3 + Math.abs(dT) * (Number.isFinite(c) && c > 0 ? c : 5e3);
    };
    const cr = this.envCross(p), Te = cr.length === 2 ? (q === 0 ? Math.min(...cr) : Math.max(...cr)) : NaN;
    if (pq && (!Number.isFinite(Te) || Math.abs(pq.T - Te) < 4) && near(pq)) return pq;
    if (!Number.isFinite(Te)) return pq && near(pq) ? pq : null;
    // the envelope itself can be wrong (some ternary mixtures): a PQ state that the QT flash at its temperature
    // reproduces, and that matches the single-phase state beside it, stands on its own (away from the critical region,
    // where wrong roots are common)
    const env = this.envelope(), pTop = env ? Math.max(...env.p) : Infinity;
    if (pq && p < 0.85 * pTop && near(pq) && this.up(PAIR.QT, q, pq.T) && Math.abs(this.AS.p() / p - 1) < 1e-3 && Math.abs(this.AS.hmass() - pq.h) < 1e3) return pq;
    // secant on the temperature: QT flash pressure equal to p
    let T0 = Te, T1 = Te + 0.5, f0 = NaN, f1 = NaN;
    if (this.up(PAIR.QT, q, T0)) f0 = Math.log(this.AS.p() / p);
    if (this.up(PAIR.QT, q, T1)) f1 = Math.log(this.AS.p() / p);
    for (let k = 0; k < 12 && Number.isFinite(f0) && Number.isFinite(f1) && f1 !== f0; k++) {
      const T2 = T1 - f1 * (T1 - T0) / (f1 - f0);
      if (!Number.isFinite(T2) || Math.abs(T2 - Te) > 30) break;
      T0 = T1; f0 = f1; T1 = T2;
      if (!this.up(PAIR.QT, q, T1)) break;
      f1 = Math.log(this.AS.p() / p);
      if (Math.abs(f1) < 1e-7) { const x = st(); return near(x) ? x : null; }
    }
    return null;
  }
  /** dew pressure at a temperature (K); NaN above the critical temperature or when the flash fails */
  pDew(T: number): number {
    const key = Math.round(T * 1000);
    if (this.pdC.has(key)) return this.pdC.get(key)!;
    let p = NaN;
    if (!(this.pure && T >= this.Tc - 0.01) && this.up(PAIR.QT, 1, T)) p = this.AS.p();
    this.pdC.set(key, p);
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
  /** the isobar at p. `Tcap` (K) limits it to the low-temperature part (evaporator), which is much cheaper */
  iso(p: number, Tcap?: number): Isobar {
    if (isoRound > 0) p = Math.max(isoRound, Math.round(p / isoRound) * isoRound);
    const cap = Tcap === undefined ? this.Thi : Math.min(this.Thi, Math.ceil(Tcap / 5) * 5 + 5);
    const key = Math.round(p) + '|' + cap;
    let r = this.isoC.get(key);
    if (r) return r;
    // a full isobar also serves a capped request
    const full = this.isoC.get(Math.round(p) + '|' + this.Thi);
    if (full) return full;
    r = this.build(p, cap);
    beat();
    if (this.isoC.size > 1500) this.isoC.delete(this.isoC.keys().next().value!);
    this.isoC.set(key, r);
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
        const q = seg[k], f = one(q.T);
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
          const big = b.h - a.h > 12e3 || Math.max(a.c, b.c) / Math.min(a.c, b.c) > 1.25;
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
      const imp = !this.pure && phaseOpt.on && PHASE.liq !== null && typeof this.AS.specify_phase === 'function' && p < 0.8 * pTop;
      const liq = run(this.Tlo, Math.min(Thi, sat.Tb - (this.pure ? 0.01 : 0.2)), -Infinity, sat.hb, imp ? PHASE.liq : null);
      const tp: N[] = [];
      const nq = this.pure ? 1 : 12;
      for (let k = 0; k <= nq; k++) {
        if (this.up(PAIR.PQ, p, k / nq)) tp.push({ T: this.AS.T(), h: this.AS.hmass(), s: this.AS.smass(), d: this.AS.rhomass(), c: NaN });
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
          for (let k = 1; k < 14; k++) {
            const h = ha + (hb - ha) * k / 14;
            if (this.up(PAIR.HP, h, p)) mid.push({ T: this.AS.T(), h, s: this.AS.smass(), d: this.AS.rhomass(), c: NaN });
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
  const f = (a: number[]) => Float64Array.from(a);
  return new Isobar(p, f(H), f(T), f(S), f(D), f(G), null);
}
