// Steady-state cycles of a high-temperature heat pump with water as heat source and heat sink.
//  single  - single-stage sub/transcritical cycle with an optional internal heat exchanger (IHX); optional two-stage
//            compression with an open flash economizer (pure fluids)
//  cascade - two circuits (own fluids) coupled by a cascade heat exchanger
//  chainE  - N machines, evaporators in series on the source, gas coolers / condensers in parallel on the sink
//  chainEC - N machines, evaporators in series on the source and gas coolers / condensers in series on the sink
//  chainC  - N machines, evaporators in parallel on the source, gas coolers / condensers in series on the sink
// Heat exchangers are counterflow with a minimum temperature approach (pinch); every heat exchanger profile is checked
// along its whole length. Pressure drops are neglected. Units inside: K, Pa, J/kg, W; inputs in C, bar, kW.
import { Fluid, Isobar, Water, TK, FLUIDS, specName, specKey, normSpec, useTick, setIsoRound, timeLimit, timeLimitHit, type FluidSpec } from './fluid';
import { cpGen } from './cp';
import { airSide, airHeat, airRhAt, steamSide, vAir, type Side } from './media';
import { cmpById, cmpAt, cmpList, cmpOwn, inEnv, type Cmp } from './comp';

export type CycleType = 'single' | 'cascade' | 'chainE' | 'chainEC' | 'chainC';
export interface Inputs {
  cyc: CycleType;
  fluid: FluidSpec;            // single cycle, high circuit of the cascade, machines of a chain
  fluidL: FluidSpec;           // low circuit of the cascade
  Tsi: number; Tso: number;    // heat source water in / out, C
  dTe: number; SH: number;     // evaporator pinch, superheat at the evaporator outlet, K
  Twi: number; Two: number;    // heated water in / out, C
  dTc: number; Qh: number;     // gas cooler / condenser pinch, K; heat output, kW
  scMin: number;               // minimum subcooling at the condenser outlet below the critical pressure, K
  scMode: 'water' | 'min';     // below the critical pressure: liquid subcooled down to the water inlet + pinch, or only
                               // as far as the pinch of the condensation allows (at least scMin)
  eta: number; eta2: number;   // isentropic efficiency: compressor (LP stage, low circuit) / HP stage, high circuit
  pMode: 'fixed' | 'opt'; pc: number;   // high pressure: given (bar) or the optimum of COP
  pMax: number; TdMax: number; // limits: high pressure, bar; discharge temperature, C
  ihx: 'on' | 'off'; eps: number;       // internal heat exchanger (high circuit) and its effectiveness
  // evaporator outlet of a circuit with an IHX: superheat (SH, SH2) or vapour quality xOut (by enthalpy at the evaporating
  // pressure); the rest of the liquid boils off in the IHX, which has to deliver vapour to the compressor
  evOut: 'sh' | 'x'; xOut: number;
  /** refrigerant search: a mixture keeps the optimum of the pressure-grid search (no exact polish) */
  selRough?: boolean;
  /** refrigerant search: a pure fluid marked noTd (ammonia) is not held to TdMax */
  selNoTd?: boolean;
  /** isobars at pressures rounded to this step, Pa (0: exact); a faster calculation of mixtures, cascades and chains */
  pRound: number;
  eco: 'on' | 'off'; pmMode: 'geo' | 'opt' | 'fixed'; Tm: number;   // two-stage with flash economizer; intermediate pressure
  // cascade
  pLMode: 'fixed' | 'opt'; pcL: number; dTcas: number; SCL: number; SH2: number;
  ihxL: 'on' | 'off'; epsL: number;
  // chains
  N: number;
  T0: number;                  // dead state for the exergy analysis, C
  // compressor: isentropic efficiency given, or a model of the database (single-stage cycle): its flow sets the heat output
  cmpMode: 'eta' | 'model'; cmp: string; cmpN: number; cmpF: number;   // model id, number of compressors, frequency, Hz
  // heat source: water (Tsi -> Tso, pinch dTe) or humid air (inlet Tsi, cooled by dTa, relative humidity RH %, the
  // evaporating dew temperature DTa below the air inlet, as in the ratings of air coolers; series evaporators in a chain
  // keep the same approach at their air outlet, DTa − dTa)
  srcM: 'water' | 'air'; dTa: number; DTa: number; RH: number;
  // heat sink: water (Twi -> Two), humid air (Twi -> Two at the inlet humidity RHs, %) or dry saturated steam at ps
  // (bar abs.) from feed water at Tf
  sinkM: 'water' | 'steam' | 'air'; RHs: number; ps: number; Tf: number;
}
export const DEFAULTS: Inputs = {
  cyc: 'single', fluid: { ids: ['R290'], w: [1] }, fluidL: { ids: ['R290'], w: [1] },
  Tsi: 35, Tso: 30, dTe: 5, SH: 10, Twi: 70, Two: 130, dTc: 3, Qh: 100, scMin: 0, scMode: 'water',
  eta: 0.7, eta2: 0.7, pMode: 'opt', pc: 55, pMax: 100, TdMax: 200,
  ihx: 'off', eps: 0.5, evOut: 'sh', xOut: 0.9, eco: 'off', pmMode: 'geo', Tm: 50,
  pLMode: 'opt', pcL: 25, dTcas: 5, SCL: 0, SH2: 5, ihxL: 'off', epsL: 0.5,
  N: 3, T0: 10,
  cmpMode: 'eta', cmp: '', cmpN: 1, cmpF: 50,
  srcM: 'water', dTa: 5, DTa: 12, RH: 80, sinkM: 'water', RHs: 50, ps: 3, Tf: 90,
  pRound: 0,
};

// ---------------------------------------------------------------- results
export interface Pt { id: string; p: number; T: number; h: number; s: number; x: number | null; m: number; d: number }   // d: density, kg/m3
/** a process between two points of a circuit: compression, isobaric heat exchange, throttling, mixing */
export interface Seg { a: string; b: string; kind: 'c' | 'q' | 'v' | 'm' }
export interface Circuit { key: string; fluid: string; spec: FluidSpec; pts: Record<string, Pt>; segs: Seg[]; m: number;
  pe: number; pc: number; pm?: number; W: number; Qh?: number; Qe?: number;
  sc?: number;                  // subcooling at the condenser outlet below the critical pressure, K
  te?: number }                 // evaporating dew temperature, C
export interface HxProf { key: string; Q: number; hot: { q: number[]; T: number[] }; cold: { q: number[]; T: number[] }; pinch: number;
  hot0: string; cold0: string }   // which stream is the hot and the cold one (refrigerant circuit key or 'src' / 'sink')
export interface EdItem { key: string; ed: number; m?: number }      // m: machine index of a chain
export interface MachineRes { k: number; Tsi: number; Tso: number; Twi: number; Two: number; pe: number; pc: number; COP: number;
  Qh: number; Qe: number; W: number; T2: number; Te: number; mr: number }
export interface Result {
  ok: boolean; err?: string; warn: string[];
  cyc: CycleType; COP: number; Qh: number; Qe: number; W: number;
  ms: number; mw: number;                 // source and sink water flows, kg/s
  T2max: number;                          // highest discharge temperature, C
  circuits: Circuit[]; hx: HxProf[]; machines?: MachineRes[];
  ED: EdItem[]; EDtot: number; ExSrc: number; ExSink: number; etaEx: number; T0: number;
  pinchE: number; pinchC: number;
  /** air source: dry air flow kg/s, volume flow at the inlet m3/h, condensate kg/h, outlet state, sensible heat ratio */
  air?: { m: number; V: number; cond: number; tOut: number; rhIn: number; rhOut: number; shr: number; Te: number };
  /** steam sink: steam flow kg/h, saturation temperature C, share of the heat that preheats the feed water */
  steam?: { m: number; Ts: number; pre: number; ps: number; Tf: number };
  /** heated air: dry air flow kg/s, volume flow at the inlet m3/h, relative humidity at the outlet 0…1 */
  airS?: { m: number; V: number; rhIn: number; rhOut: number };
  cmp?: CmpRes; cmpRows?: CmpRow[];
}
/** the compressors of a model at the operating point of the cycle */
export interface CmpRes {
  id: string; n: number; f: number;
  lam: number; eta: number; m1: number; P1: number;   // one compressor at its frequency: kg/s, W
  Pmax: number; load: number;                         // largest power at the frequency, W; P1 / Pmax
  ps: number; pd: number; to: number; inEnv: boolean; fit: boolean;
  Vd: number; Vin: number;                            // displacement of all, actual suction volume flow, m3/h
}
/** another model of the same kind at the pressures and the suction state of the cycle */
export interface CmpRow { id: string; lam: number; eta: number; Qh: number; W: number; COP: number; load: number; inEnv: boolean; fit: boolean }

// ---------------------------------------------------------------- water
let WAT: Water | null = null;
export const water = () => (WAT ??= new Water(20e5));
/** water profile in a counterflow exchanger: temperature (K) at a fraction of the duty from the cold end */
function wProfile(Tcold: number, Thot: number): (f: number) => number {
  const W = water(), a = W.iso.hT(Tcold), b = W.iso.hT(Thot);
  return f => W.iso.Th(a + f * (b - a));
}

// ---------------------------------------------------------------- fluids
const FL = new Map<string, Fluid>();
const KEYS = new WeakMap<FluidSpec, { key: string; ids: string[]; w: number[] }>();
let flGen = -1;
export function fluidOf(spec: FluidSpec): Fluid {
  // a new CoolProp instance (after a failure): the states of the old one are gone
  if (flGen !== cpGen) { for (const f of FL.values()) f.dispose(); FL.clear(); flGen = cpGen; }
  // the key of the fluid as the Fluid itself holds it (normalised): the given spec and Fluid.spec name the same entry.
  // The key of a spec object is worked out once (the cycle asks for its fluids in inner loops)
  // (and checked against the components and fractions it was made from: a spec object may be changed in place)
  let m = KEYS.get(spec);
  if (!m || m.ids.length !== spec.ids.length || m.w.length !== spec.w.length || m.ids.some((x, k) => x !== spec.ids[k]) || m.w.some((x, k) => x !== spec.w[k])) {
    m = { key: specKey(normSpec(spec)), ids: [...spec.ids], w: [...spec.w] }; KEYS.set(spec, m);
  }
  const key = m.key;
  let f = FL.get(key);
  if (f) { f.used = useTick(); return f; }
  f = new Fluid(spec); f.used = useTick(); FL.set(key, f);
  // the fluid unused for the longest time leaves the cache and frees its CoolProp state (the search of a refrigerant
  // creates many); the fluids of the running calculation are the latest used
  if (FL.size > 8) {
    let k0 = '', u0 = Infinity;
    for (const [k, g] of FL) if (g.used < u0) { u0 = g.used; k0 = k; }
    const f0 = FL.get(k0)!; FL.delete(k0); f0.dispose();
  }
  return f;
}
/** forget every fluid (their tables may hold failures, e.g. after a time limit) */
export function clearFluids(): void {
  for (const f of FL.values()) f.dispose();
  FL.clear();
}

// ---------------------------------------------------------------- building blocks
class Fail extends Error { constructor(public code: string) { super(code); } }
const NP = 48;    // profile nodes

/** smallest approach between a hot and a cold stream; both given as temperature at a fraction of duty from the cold end */
function minApproach(hot: (f: number) => number, cold: (f: number) => number, extra: number[] = []): number {
  let m = Infinity;
  // a stream with a kink in its profile (steam: start of boiling; air: dew point) names the fractions of its kinks
  const kx = (f: (x: number) => number) => (f as { kx?: number[] }).kx ?? [];
  extra = [...extra, ...kx(hot), ...kx(cold)];
  for (let k = 0; k <= NP; k++) { const f = k / NP, d = hot(f) - cold(f); if (d < m) m = d; }
  for (const f of extra) if (f > 0 && f < 1) { const d = hot(f) - cold(f); if (d < m) m = d; }
  return m;
}
/** fractions where a refrigerant stream crosses its bubble and dew points */
function satFr(I: Isobar, ha: number, hb: number): number[] {
  const s = I.sat; if (!s) return [];
  return [s.hb, s.hd].map(h => (h - ha) / (hb - ha));
}

interface Evap { pe: number; I: Isobar; h1e: number; Te: number }
/** evaporator outlet: superheat over the dew point, K, or the vapour quality (by enthalpy) of a wet outlet */
export type EvOut = number | { x: number };
function outH(I: Isobar, s: { Td: number; hb: number; hd: number }, o: EvOut): number {
  if (typeof o !== 'number') return s.hb + o.x * (s.hd - s.hb);
  return o > 0 ? I.hT(s.Td + o) : s.hd;
}
const shOf = (o: EvOut) => (typeof o === 'number' ? o : 0);
/** the outlet the inputs give an evaporator with superheat SH: a wet outlet only where the circuit has an IHX */
const evOut = (i: Inputs, SH: number, ihx: boolean): EvOut => (ihx && i.evOut === 'x' ? { x: Math.min(1, Math.max(0, i.xOut)) } : SH);
/** a wet evaporator outlet: the IHX has to boil the rest off (the compressor takes vapour) and its streams must not
 *  cross inside (the boiling side warms up along a zeotropic glide) */
/** a wet evaporator outlet that even the largest IHX duty (liquid at hHot) cannot dry: no solution at this pressure
 *  for the reason that matters (the gas cooler would fail first on the wet compression) */
function ihxDry(o: EvOut, Ih: Isobar, ev: Evap, hHot: number, eps: number): void {
  if (typeof o === 'number' || !ev.I.sat) return;
  if (ev.h1e + ihxQ(Ih, ev.I, hHot, ev.h1e, 1, 1, eps) < ev.I.sat.hd - 1) throw new Fail('err.ihxwet');
}
/** suction enthalpy h1 of a circuit with a wet evaporator outlet: the compressor takes vapour only (a wetter suction
 *  is the IHX's failure, reported as such, not as the gas cooler's that the wet compression would cause) */
function dry(o: EvOut, Il: Isobar, h1: number): number {
  if (typeof o !== 'number' && Il.sat && h1 < Il.sat.hd - 1) throw new Fail('err.ihxwet');
  return h1;
}
function ihxWet(o: EvOut, Ih: Isobar, Il: Isobar, h3: number, h3x: number, h1e: number, h1: number): void {
  if (typeof o === 'number') return;
  const s = Il.sat;
  if (s && h1 < s.hd - 1) throw new Fail('err.ihxwet');
  if (h3 - h3x > 1 && minApproach(x => Ih.Th(h3x + x * (h3 - h3x)), x => Il.Th(h1e + x * (h1 - h1e)), satFr(Il, h1e, h1)) < 0) throw new Fail('err.ihxx');
}
/** evaporator: the highest pressure at which the refrigerant (inlet enthalpy h4, outlet dew + SH) keeps the pinch
 *  against the source profile src (K at a fraction of duty from the cold end) */
/** search mode of the optimizers: the evaporating pressure on a log grid of this step (0: exact) */
let GRID = 0;
// ---------------------------------------------------------------- parallel optimizer
// The outermost pressure optimizer of a calculation (single cycle: the high pressure; cascade: the low-circuit pressure,
// then the high pressure at its optimum) can have its trial pressures evaluated by other workers. It asks for a batch
// of pressures by throwing NeedBatch; the driver (the calculation worker) gets them evaluated in parallel (evalPar on
// the pool), stores the results in PAR.pre and runs the whole calculation again, which now finds them and goes on to
// its next batch. The evaluations are the same functions the serial optimizer calls, so the result is the same; in
// place of the golden section and the bisections (one new pressure per step) the parallel optimizer narrows its
// bracket with K pressures at a time.
export class NeedBatch { constructor(public key: string, public ps: number[]) {} }
/** trial points of the optimizers that ended with an error other than a refusal of the cycle (Fail): a programme or
 *  CoolProp error. The optimizers take such a point for one without a solution and go on, so a result may come out
 *  with its optimum missed: the result then carries the warning w.calcerr */
const calcErr = { n: 0, msg: '' };
export const calcErrors = () => ({ ...calcErr });
function noteErr(e: unknown): void {
  if (e instanceof Fail || e instanceof NeedBatch) return;
  calcErr.n++; calcErr.msg ||= String((e as Error)?.message ?? e).slice(0, 200);
}
export interface ParCtx { k: number; pre: Map<string, Map<number, unknown>> }
let PAR: ParCtx | null = null;
export const setPar = (c: ParCtx | null) => { PAR = c; };
function searchMode<T>(on: boolean, fn: () => T): T { const g = GRID; GRID = on ? 1e-3 : 0; try { return fn(); } finally { GRID = g; } }
/** exact golden section in a narrow bracket around an optimum found in search mode */
function polish<T extends { COP: number; T2: number }>(fn: (p: number) => T, p0: number, best0: T, pHi: number, d = 0.004, pkey?: string): { p: number; best: T } {
  try {
    const o = optimize(fn, p0 / (1 + d), Math.min(p0 * (1 + d), pHi), 2, 1e-4, false, pkey);
    return o.best.COP >= best0.COP - 1e-9 ? { p: o.p, best: o.best } : { p: p0, best: best0 };
  } catch (e) { if (e instanceof NeedBatch) throw e; noteErr(e); return { p: p0, best: best0 }; }
}
/** the search of the evaporating pressure on the grid by secant steps (switch for comparisons) */
export const evapOpt = { secant: true };
function evapSolve(f: Fluid, h4: number, src: (x: number) => number, out: EvOut, dT: number, full: boolean, hint?: number, Tfix?: number): Evap {
  const Thot = src(1), Tcold = src(0), SH = shOf(out);
  const cap = full ? undefined : Thot + 10;
  // search mode: the evaporator isobars of a mixture are blended from those of a coarse pressure grid
  const bl = GRID > 0 && Tfix === undefined;
  // (the upper bound pHi puts the outlet exactly at the source inlet minus the approach: tested on its own isobar,
  // where the difference is zero to rounding; on a blended one it would be ±1e-3 K and the bound would be lost)
  const test = (pe: number, exact = false): number => {
    const I = f.iso(pe, cap, bl && !exact), s = I.sat;
    if (!s) return -1e3;
    const h1e = outH(I, s, out);
    if (!(h1e > h4 + 1)) return -1e3;
    const ref = (x: number) => I.Th(h4 + x * (h1e - h4));
    return minApproach(src, ref, satFr(I, h4, h1e)) - dT;
  };
  if (Tfix !== undefined) {
    // air source: the evaporating dew temperature is given; the refrigerant must stay below the air all along
    const pe = f.pDew(Tfix);
    if (!Number.isFinite(pe)) throw new Fail('err.evap');
    { const I = f.iso(pe, cap), sx = I.sat; if (sx && !(outH(I, sx, out) > h4 + 1)) throw new Fail('err.thrv'); }
    if (Tfix + SH > Thot - 0.05 || test(pe) + dT < 0) throw new Fail('err.airdt');
    return finish(pe);
  }
  // a wet outlet of a zeotrope leaves below its dew temperature: the outlet stays below the source at most up to the
  // bubble pressure of that temperature
  const wet = typeof out !== 'number';
  let pHi = wet ? f.pBub(Thot - dT) : f.pDew(Thot - dT - SH);
  if (!Number.isFinite(pHi)) pHi = Number.isFinite(f.pc) ? f.pc * 0.995 : NaN;
  if (wet && Number.isFinite(f.pc)) pHi = Math.min(pHi, f.pc * 0.995);
  let pLo = f.pDew(Math.max(f.Tlo + 3, Tcold - dT - 60));
  if (!Number.isFinite(pHi) || !Number.isFinite(pLo) || pLo >= pHi) throw new Fail('err.evap');
  if (test(pHi, true) >= 0) return finish(pHi, true);
  if (wet && test(pLo) < 0) {
    // a wet outlet: at low pressures the throttled refrigerant may be drier than the outlet quality, so the solutions
    // start at the lowest pressure at which the outlet is still drier than the inlet (found by bisection)
    const drier = (p: number) => { const I = f.iso(p, cap, bl), sx = I.sat; return !!sx && outH(I, sx, out) > h4 + 1; };
    if (!drier(pLo) && drier(pHi)) {
      const snap = (p: number) => (GRID > 0 ? Math.exp(Math.ceil(Math.log(p) / GRID) * GRID) : p);
      let a = pLo, c = pHi;
      for (let k = 0; k < 40 && c / a - 1 > Math.max(GRID, 1e-4); k++) { const m = Math.sqrt(a * c); if (drier(m)) c = m; else a = m; }
      const p1 = Math.min(snap(c), pHi);
      if (drier(p1)) pLo = p1;
    }
  }
  if (test(pLo) < 0) {
    // the throttled refrigerant is vapour already at the lowest pressure: the gas cooler outlet is too hot
    const I = f.iso(pLo, cap, bl), sl = I.sat;
    if (sl && !(outH(I, sl, out) > h4 + 1)) throw new Fail('err.thrv');
    throw new Fail('err.evap');
  }
  // a narrow bracket around the previous solution saves most of the isobars (search mode: the grid below grows its
  // bracket from the hint on cached grid isobars; two trial pressures off the grid would be new isobars every call)
  if (GRID === 0 && hint && hint > pLo && hint < pHi) {
    const a = hint * 0.985, b = hint * 1.015;
    if (a > pLo && b < pHi && test(a) >= 0 && test(b) < 0) { pLo = a; pHi = b; }
  }
  if (GRID > 0) {
    // search mode: the largest pressure of a fixed log grid that keeps the approach; the grid isobars are cached and
    // reused by the following evaluations, so an evaluation of an optimizer step costs almost no new isobar
    const kOf = (p: number) => Math.log(p) / GRID, pk = (k: number) => Math.exp(k * GRID);
    const kLo = Math.ceil(kOf(pLo)), kHi = Math.floor(kOf(pHi));
    if (kLo <= kHi && evapOpt.secant) {
      // the same answer (the largest pressure of the grid that keeps the approach) with fewer trial pressures: every
      // trial far from the others costs two new node isobars. The approach falls almost linearly with ln p (by the
      // slope of the dew temperature), so the search starts at the hint (without one: at the dew pressure of the cold
      // end of the source less the approach, the answer of a pure fluid) and steps by the secant of what it has found.
      // A pressure without an answer (penalty value) says nothing about the approach when it stands alone: CoolProp
      // fails on the dew point of some mixtures at scattered pressures, and a bisection that takes such a pressure for
      // a broken approach ends far below the answer. The nearest pressure with an answer stands in for it.
      const gC = new Map<number, number>(), raw = (k: number) => { let v = gC.get(k); if (v === undefined) { v = test(pk(k)); gC.set(k, v); } return v; };
      const HOLE = -999;
      /** the trial at k, or at the nearest pressure with an answer inside (a, b), below k first; null: none within 3 steps */
      const g = (k: number, a: number, b: number): [number, number] | null => {
        for (let j = 0; j <= 3; j++) for (const q of j ? [k - j, k + j] : [k]) { if (q <= a || q >= b) continue; const v = raw(q); if (v > HOLE) return [q, v]; }
        return null;
      };
      const Tc0 = Math.max(f.Tlo + 3, Tcold - dT - 60), sl = Tcold - dT > Tc0 + 1 ? (Tcold - dT - Tc0) / Math.log(f.pDew(Tcold - dT) / pLo) * GRID : NaN;
      const p0 = hint && hint > pLo && hint < pHi ? hint : f.pDew(Tcold - dT);
      let k = Number.isFinite(p0) ? Math.min(kHi, Math.max(kLo, Math.floor(kOf(p0)))) : (kLo + kHi) >> 1;
      let lo = NaN, hi = NaN, gl = NaN, gh = NaN, d = 1;
      for (let it = 0; it < 80; it++) {
        const r = g(k, kLo - 1, kHi + 1), v = r ? r[1] : -1e3, q = r ? r[0] : k;
        if (v >= 0) { if (!(q <= lo)) { lo = q; gl = v; } } else if (!(q >= hi)) { hi = q; gh = v; }
        if (!Number.isNaN(lo) && !Number.isNaN(hi)) break;
        if (v >= 0 && Math.max(k, q) >= kHi) return finish(pk(lo));
        if (v < 0 && Math.min(k, q) <= kLo) return finish(pLo);
        // the next trial: past the root estimated from the slope; a penalty value or no slope: doubling steps
        const st = Number.isFinite(sl) && sl > 0 && v > -100 ? Math.ceil(Math.abs(v) / sl * 1.15) + 1 : (d *= 2);
        k = v >= 0 ? Math.min(kHi, Math.max(k, q) + Math.max(1, st)) : Math.max(kLo, Math.min(k, q) - Math.max(1, st));
      }
      if (Number.isNaN(lo)) return finish(pLo);
      if (Number.isNaN(hi)) return finish(pk(lo));
      for (let side = 0; hi - lo > 1;) {
        // the secant of the two ends, a step inside them; the midpoint when an end is a penalty or the secant has
        // kept one end twice
        let m = (lo + hi) >> 1;
        if (gh > -100 && gl < 100 && Math.abs(side) < 2) m = Math.min(hi - 1, Math.max(lo + 1, Math.round(lo + (hi - lo) * gl / (gl - gh))));
        const r = g(m, lo, hi);
        if (!r) { hi = m; gh = -1e3; side = 0; continue; }
        if (r[1] >= 0) { lo = r[0]; gl = r[1]; side = side > 0 ? side + 1 : 1; } else { hi = r[0]; gh = r[1]; side = side < 0 ? side - 1 : -1; }
      }
      return finish(pk(lo));
    }
    if (kLo <= kHi) {
      const okC = new Map<number, boolean>(), ok = (k: number) => { let v = okC.get(k); if (v === undefined) { v = test(pk(k)) >= 0; okC.set(k, v); } return v; };
      // bracket [lo ok, hi not ok], grown from the hint. The ends are tested only when the bracket reaches them: they
      // follow the source profile, which moves a little at every pass of an outer iteration, so each would be a new isobar
      let lo = kLo, hi = kHi;
      if (hint && hint > pLo && hint < pHi) {
        const k0 = Math.min(kHi, Math.max(kLo, Math.floor(kOf(hint))));
        if (ok(k0)) {
          lo = k0; hi = NaN;
          for (let d = 1; lo < kHi; d *= 2) { const k = Math.min(lo + d, kHi); if (ok(k)) lo = k; else { hi = k; break; } }
          if (Number.isNaN(hi)) return finish(pk(kHi));
        } else {
          hi = k0; lo = NaN;
          for (let d = 1; hi > kLo; d *= 2) { const k = Math.max(hi - d, kLo); if (!ok(k)) hi = k; else { lo = k; break; } }
          if (Number.isNaN(lo)) return finish(pLo);
        }
      } else {
        if (!ok(kLo)) return finish(pLo);
        if (ok(kHi)) return finish(pk(kHi));
      }
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ok(m)) lo = m; else hi = m; }
      return finish(pk(lo));
    }
  }
  // Illinois (regula falsi) in ln p; bisection while an end is a penalty value. Every trial pressure costs an
  // isobar, which is expensive for a mixture, so it stops once the approach is met to 1e-4 K
  let gLo = test(pLo), gHi = test(pHi), side = 0;
  for (let k = 0; k < 60 && pHi / pLo - 1 > 2e-7; k++) {
    const a = Math.log(pLo), b = Math.log(pHi);
    const pm = gHi > -100 && gLo < 100 ? Math.exp(a + (b - a) * gLo / (gLo - gHi)) : Math.sqrt(pLo * pHi);
    const pt = pm > pLo && pm < pHi ? pm : Math.sqrt(pLo * pHi), g = test(pt);
    if (g >= 0) { pLo = pt; gLo = g; if (side === 1) gHi /= 2; side = 1; if (g < 1e-4) break; }
    else { pHi = pt; gHi = g; if (side === -1) gLo /= 2; side = -1; }
  }
  return finish(pLo);
  function finish(pe: number, exact = false): Evap {
    const I = f.iso(pe, cap, bl && !exact), s = I.sat!;
    return { pe, I, h1e: outH(I, s, out), Te: s.Td };
  }
}
/** gas cooler / condenser: the lowest outlet enthalpy that keeps the pinch against the heated water. A condenser with
 *  `toWater` subcools its liquid down to the water inlet + pinch: a pressure at which the condensation cannot keep the
 *  pinch with that subcooling is not a solution (the optimum moves up to a pressure where it can) */
function gcSolve(I: Isobar, h2: number, sink: (x: number) => number, dT: number, scMin: number, toWater = false): number {
  if (toWater && I.sat) {
    const T2 = I.Th(h2);
    if (T2 - sink(1) < dT) throw new Fail('err.gc');
    const h3w = I.hT(sink(0) + dT);
    if (scMin > 0 && h3w > I.hT(I.sat.Tb - scMin) + 1) throw new Fail('err.cond');
    if (h3w < I.sat.hb && minApproach(x => I.Th(h3w + x * (h2 - h3w)), sink, satFr(I, h3w, h2)) >= dT - 0.01) return h3w;
    throw new Fail('err.condw');
  }
  const h3 = gcPinch(I, h2, sink, dT);
  // below the critical pressure the refrigerant has to leave as liquid with at least the minimum subcooling
  if (I.sat && h3 > (scMin > 0 ? I.hT(I.sat.Tb - scMin) : I.sat.hb) + 1) throw new Fail('err.cond');
  return h3;
}
function gcPinch(I: Isobar, h2: number, sink: (x: number) => number, dT: number): number {
  const T2 = I.Th(h2);
  if (T2 - sink(1) < dT) throw new Fail('err.gc');
  const g = (h3: number) => minApproach(x => I.Th(h3 + x * (h2 - h3)), sink, satFr(I, h3, h2)) - dT;
  let lo = I.hT(sink(0)), hi = h2 - 1;
  if (g(lo) >= 0) return lo;
  if (g(hi) < 0) throw new Fail('err.gc');
  for (let k = 0; k < 60 && hi - lo > 0.05; k++) { const m = (lo + hi) / 2; if (g(m) >= 0) hi = m; else lo = m; }
  return hi;
}
function compress(Il: Isobar, Ih: Isobar, h1: number, eta: number, cmp?: Cmp, ownId: string | null = null): { h2: number; s1: number } {
  const s1 = Il.sh(h1), h2s = Ih.hs(s1);
  if (cmp) eta = cmpAt(cmp, dewC(Il, h1), Il.p, Ih.p, Il.dh(h1), h2s - h1, cmpOwn(cmp, ownId)).eta;
  return { h2: h1 + (h2s - h1) / eta, s1 };
}
/** the id of a pure fluid (null for a mixture) */
const pureId = (sp: FluidSpec) => (sp.ids.length === 1 ? sp.ids[0] : null);
/** dew temperature of the suction pressure, C (the temperature of the state when there is none) */
const dewC = (Il: Isobar, h1: number) => (Il.sat ? Il.sat.Td : Il.Th(h1)) - TK;
/** IHX duty (W per unit time for the flows mh, mc): eps times the smaller of the two ideal duties */
function ihxQ(Ih: Isobar, Il: Isobar, h3: number, h1e: number, mh: number, mc: number, eps: number): number {
  const T3 = Ih.Th(h3), T1 = Il.Th(h1e);
  if (eps <= 0 || T3 <= T1) return 0;
  let qMax = Math.min(mh * (h3 - Ih.hT(T1)), mc * (Il.hT(T3) - h1e));
  // a wet inlet of a zeotrope warms up along its glide while it boils: the streams can touch inside the exchanger
  // before either end does, so the ideal duty is the largest one without a crossing anywhere
  const s = Il.sat;
  if (s && h1e < s.hd - 1 && mh === mc) {
    const gap = (q: number) => minApproach(x => Ih.Th(h3 - q + x * q), x => Il.Th(h1e + x * q), satFr(Il, h1e, h1e + q));
    if (gap(qMax) < 0) {
      let lo = 0, hi = qMax;
      for (let k = 0; k < 50 && hi - lo > 0.01; k++) { const m = (lo + hi) / 2; if (gap(m) >= 0) lo = m; else hi = m; }
      qMax = lo;
    }
  }
  return eps * qMax;
}

// ---------------------------------------------------------------- one machine (single-stage, optionally two-stage)
interface MOpts { f: Fluid; eta: number; eta2: number; cmp?: Cmp; fid: string | null; SH: EvOut; dTe: number; dTc: number; sc: number; scW: boolean; eps: number;
  eco: null | { mode: 'geo' | 'opt' | 'fixed'; Tm: number }; TdMax: number }
/** src, sink: temperature (K) at a fraction of the duty from the cold end; Te: fixed evaporating dew temperature, K
 *  (air source); S, K: the source and sink streams per kg of their flow (for flows and exergy) */
interface Bounds { src: (x: number) => number; sink: (x: number) => number; Te?: number; S?: Side; K?: Side }
/** circuit per 1 kg/s through the gas cooler */
interface Mach { pts: Record<string, Pt>; segs: Seg[]; W: number; Qh: number; Qe: number; pe: number; pc: number; pm?: number; Te: number;
  T2: number; sgen: Record<string, number>; COP: number }

function mkPt(id: string, I: Isobar, h: number, m: number): Pt { return { id, p: I.p, T: I.Th(h) - TK, h, s: I.sh(h), x: I.x(h), m, d: I.dh(h) }; }

/** the IHX duty that reproduces itself, q = F(q), where F(q) is the IHX duty at the gas cooler outlet that the
 *  suction heated by q gives. Plain iteration from above first (the discharge is hottest there; starting from zero,
 *  a first discharge too cold to heat the water would reject a feasible pressure). When it does not settle, bisection
 *  on F(q) − q, a duty without a gas cooler solution counting as too small. A pressure without a solution even at
 *  the largest duty fails with the gas cooler's reason */
function ihxFix(F: (q: number) => number, qHi: number): number {
  let q = qHi;
  try {
    for (let j = 0; j < 50; j++) { const qn = F(q); if (Math.abs(qn - q) < 0.01) return qn; q = qn; }
  } catch (e) { if (!(e instanceof Fail)) throw e; }
  const g = (x: number) => { try { return F(x) - x; } catch (e) { if (e instanceof Fail) return Infinity; throw e; } };
  let lo = 0, hi = qHi, gh = g(hi);
  for (let k = 0; k < 20 && gh > 0 && Number.isFinite(gh); k++) { lo = hi; hi = hi + gh * 1.5 + 1; gh = g(hi); }
  if (!Number.isFinite(gh)) F(hi);                     // throws the reason of the largest duty
  for (let k = 0; k < 80 && hi - lo > 0.005; k++) { const m = (lo + hi) / 2; if (g(m) > 0) lo = m; else hi = m; }
  return F(hi);
}
/** the IHX duty is consistent with the states it joins (the iterations ended on a solution, not on their step limit) */
function ihxCheck(q: number, qOf: number): void {
  if (Math.abs(q - qOf) > Math.max(1, 1e-3 * Math.abs(q))) throw new Fail('err.conv');
}

function machineAt(o: MOpts, b: Bounds, pc: number, hint?: { pe?: number }): Mach {
  if (o.eco) return ecoAt(o, b, pc, hint);
  const f = o.f, Ih = f.iso(pc), full = o.eps > 0;
  let h4 = Ih.hT(b.sink(0) + o.dTc), pe = NaN, ev!: Evap, h1 = 0, h2 = 0, h3 = 0, q = 0;
  for (let it = 0; it < 40; it++) {
    ev = evapSolve(f, h4, b.src, o.SH, o.dTe, full, hint?.pe ?? (Number.isFinite(pe) ? pe : undefined), b.Te);
    if (full) {
      const e = ev, F = (qq: number) => ihxQ(Ih, e.I, gcSolve(Ih, compress(e.I, Ih, dry(o.SH, e.I, e.h1e + qq), o.eta, o.cmp, o.fid).h2, b.sink, o.dTc, o.sc, o.scW), e.h1e, 1, 1, o.eps);
      ihxDry(o.SH, Ih, ev, Math.max(h4, Ih.hT(b.sink(1))), o.eps);
      q = ihxFix(F, ihxQ(Ih, ev.I, Math.max(h4, Ih.hT(b.sink(1))), ev.h1e, 1, 1, o.eps));
    } else q = 0;
    h1 = dry(o.SH, ev.I, ev.h1e + q); h2 = compress(ev.I, Ih, h1, o.eta, o.cmp, o.fid).h2; h3 = gcSolve(Ih, h2, b.sink, o.dTc, o.sc, o.scW);
    const h4n = h3 - q;
    const done = Number.isFinite(pe) && Math.abs(ev.pe - pe) < 0.2 && Math.abs(h4n - h4) < 0.05;
    pe = ev.pe; h4 = h4n;
    if (done) break;
  }
  if (full) { ihxCheck(q, ihxQ(Ih, ev.I, h3, ev.h1e, 1, 1, o.eps)); ihxWet(o.SH, Ih, ev.I, h3, h3 - q, ev.h1e, h1); }
  const Il = ev.I;
  const pts: Record<string, Pt> = {
    '1e': mkPt('1e', Il, ev.h1e, 1), '1': mkPt('1', Il, h1, 1), '2': mkPt('2', Ih, h2, 1), '3': mkPt('3', Ih, h3, 1),
    '3x': mkPt('3x', Ih, h3 - q, 1), '4': mkPt('4', Il, h4, 1) };
  if (pts['2'].T + TK > o.TdMax) throw new Fail('err.td');
  const segs: Seg[] = full ? [{ a: '1e', b: '1', kind: 'q' }, { a: '1', b: '2', kind: 'c' }, { a: '2', b: '3', kind: 'q' }, { a: '3', b: '3x', kind: 'q' }, { a: '3x', b: '4', kind: 'v' }, { a: '4', b: '1e', kind: 'q' }]
    : [{ a: '1', b: '2', kind: 'c' }, { a: '2', b: '3', kind: 'q' }, { a: '3', b: '4', kind: 'v' }, { a: '4', b: '1', kind: 'q' }];
  if (!full) { delete pts['1e']; delete pts['3x']; pts['1'] = mkPt('1', Il, ev.h1e, 1); }
  const P = pts, W = h2 - h1, Qh = h2 - h3, Qe = ev.h1e - h4;
  const sgen: Record<string, number> = { CM: P['2'].s - P['1'].s, VAL: P['4'].s - (full ? P['3x'].s : P['3'].s) };
  if (full) sgen.IHX = (P['3x'].s - P['3'].s) + (P['1'].s - P['1e'].s);
  sgen.GC = P['3'].s - P['2'].s; sgen.EVAP = (full ? P['1e'].s : P['1'].s) - P['4'].s;      // water side added by the caller
  return { pts, segs, W, Qh, Qe, pe, pc, Te: ev.Te, T2: P['2'].T, sgen, COP: Qh / W };
}

/** two-stage with an open flash economizer: per 1 kg/s through the HP compressor and the gas cooler */
function ecoAt(o: MOpts, b: Bounds, pc: number, hint?: { pe?: number }): Mach {
  const f = o.f, eco = o.eco!;
  if (eco.mode === 'opt') {
    // intermediate pressure for the best COP at this high pressure: golden section in log p
    const ev0 = machineGeo(o, b, pc, hint);
    const lo = Math.log(ev0.pe * 1.05), hi = Math.log(Math.min(pc * 0.95, Number.isFinite(f.pc) ? f.pc * 0.97 : pc * 0.95));
    if (!(hi > lo)) return ev0;
    const cop = (lp: number) => { try { return ecoFixed(o, b, pc, Math.exp(lp), hint).COP; } catch (e) { noteErr(e); return -1; } };
    let a = lo, c = hi, g = 0.381966, x1 = a + g * (c - a), x2 = c - g * (c - a), f1 = cop(x1), f2 = cop(x2);
    for (let k = 0; k < 26 && c - a > 1e-4; k++) {
      if (f1 >= f2) { c = x2; x2 = x1; f2 = f1; x1 = a + g * (c - a); f1 = cop(x1); } else { a = x1; x1 = x2; f1 = f2; x2 = c - g * (c - a); f2 = cop(x2); }
    }
    // the middle of the last bracket may itself have no solution (a narrow band of intermediate pressures, e.g. where
    // the IHX dries the suction): then the better of the best point tried and the geometric mean
    let best: Mach | null = null;
    try { best = ecoFixed(o, b, pc, Math.exp((a + c) / 2), hint); } catch (e) { if (!(e instanceof Fail)) throw e; }
    if (!best) { const lp = f1 >= f2 ? x1 : x2; if (Math.max(f1, f2) > 0) try { best = ecoFixed(o, b, pc, Math.exp(lp), hint); } catch (e) { if (!(e instanceof Fail)) throw e; } }
    return best && best.COP >= ev0.COP ? best : ev0;
  }
  if (eco.mode === 'fixed') {
    const pm = f.pDew(eco.Tm + TK);
    if (!Number.isFinite(pm) || pm >= pc) throw new Fail('err.pm');
    return ecoFixed(o, b, pc, pm, hint);
  }
  return machineGeo(o, b, pc, hint);
}
/** geometric mean of the evaporating and the high pressure (iterated, the evaporating pressure depends on it) */
function machineGeo(o: MOpts, b: Bounds, pc: number, hint?: { pe?: number }): Mach {
  let pe = hint?.pe ?? NaN, r: Mach | null = null;
  if (!Number.isFinite(pe)) pe = machineAt({ ...o, eco: null }, b, pc).pe;
  for (let it = 0; it < 30; it++) {
    r = ecoFixed(o, b, pc, Math.sqrt(pe * pc), { pe });
    if (Math.abs(r.pe - pe) < 0.5) break;
    pe = r.pe;
  }
  return r!;
}
function ecoFixed(o: MOpts, b: Bounds, pc: number, pm: number, hint?: { pe?: number }): Mach {
  const f = o.f, Ih = f.iso(pc), Im = f.iso(pm), sm = Im.sat;
  if (!sm) throw new Fail('err.pm');
  let x = 0, q = 0, h3 = 0, h2 = 0, h2L = 0, hmix = 0, h1 = 0, pe = NaN, ev!: Evap;
  let h6 = sm.hb, h4 = h6;
  for (let it = 0; it < 60; it++) {
    ev = evapSolve(f, h4, b.src, o.SH, o.dTe, o.eps > 0, hint?.pe ?? (Number.isFinite(pe) ? pe : undefined), b.Te);
    if (ev.pe >= pm * 0.999) throw new Fail('err.pm');
    // IHX on the liquid line after the flash tank (flows equal on both sides: the LP flow)
    if (o.eps > 0) ihxDry(o.SH, Im, ev, sm.hb, o.eps);
    q = ihxQ(Im, ev.I, h6, ev.h1e, 1, 1, o.eps);
    h1 = ev.h1e + q;
    h2L = compress(ev.I, Im, dry(o.SH, ev.I, h1), o.eta).h2;
    let xn = x;
    for (let j = 0; j < 60; j++) {
      hmix = (1 - xn) * h2L + xn * sm.hd;
      h2 = compress(Im, Ih, hmix, o.eta2).h2;
      h3 = gcSolve(Ih, h2, b.sink, o.dTc, o.sc, o.scW);
      const x2 = Math.max(0, (h3 - sm.hb) / (sm.hd - sm.hb));
      if (x2 >= 0.98) throw new Fail('err.flash');
      if (Math.abs(x2 - xn) < 1e-9) { xn = x2; break; }
      xn = x2;
    }
    x = xn;
    // liquid from the flash tank: saturated, or the subcooled liquid itself when there is no flash gas
    h6 = h3 <= sm.hb ? h3 : sm.hb;
    const h4n = h6 - q;
    const done = Number.isFinite(pe) && Math.abs(ev.pe - pe) < 0.2 && Math.abs(h4n - h4) < 0.05;
    pe = ev.pe; h4 = h4n;
    if (done) break;
  }
  if (o.eps > 0) ihxWet(o.SH, Im, ev.I, h6, h6 - q, ev.h1e, h1);
  const mL = 1 - x, Il = ev.I;
  const pts: Record<string, Pt> = {
    '1e': mkPt('1e', Il, ev.h1e, mL), '1': mkPt('1', Il, h1, mL), '2L': mkPt('2L', Im, h2L, mL), 'mx': mkPt('mx', Im, hmix, 1),
    '2': mkPt('2', Ih, h2, 1), '3': mkPt('3', Ih, h3, 1), '5': mkPt('5', Im, h3, 1), '7': mkPt('7', Im, sm.hd, x),
    '6': mkPt('6', Im, h6, mL), '6x': mkPt('6x', Im, h6 - q, mL), '4': mkPt('4', Il, h4, mL) };
  const T2 = Math.max(pts['2'].T, pts['2L'].T);
  if (T2 + TK > o.TdMax) throw new Fail('err.td');
  const ih = o.eps > 0;
  if (!ih) { delete pts['1e']; delete pts['6x']; pts['1'] = mkPt('1', Il, ev.h1e, mL); }
  const P = pts;
  const segs: Seg[] = [...(ih ? [{ a: '1e', b: '1', kind: 'q' } as Seg] : []), { a: '1', b: '2L', kind: 'c' }, { a: '2L', b: 'mx', kind: 'm' }, { a: '7', b: 'mx', kind: 'm' },
    { a: 'mx', b: '2', kind: 'c' }, { a: '2', b: '3', kind: 'q' }, { a: '3', b: '5', kind: 'v' }, { a: '5', b: '7', kind: 'q' }, { a: '5', b: '6', kind: 'q' },
    ...(ih ? [{ a: '6', b: '6x', kind: 'q' }, { a: '6x', b: '4', kind: 'v' }] as Seg[] : [{ a: '6', b: '4', kind: 'v' }] as Seg[]), { a: '4', b: ih ? '1e' : '1', kind: 'q' }];
  const W = mL * (h2L - h1) + (h2 - hmix), Qh = h2 - h3, Qe = mL * (ev.h1e - h4);
  const sgen: Record<string, number> = {
    CM1: mL * (P['2L'].s - P['1'].s), CM2: P['2'].s - P['mx'].s, MIX: P['mx'].s - mL * P['2L'].s - x * P['7'].s,
    VAL1: P['5'].s - P['3'].s, VAL: mL * (P['4'].s - (ih ? P['6x'].s : P['6'].s)), GC: P['3'].s - P['2'].s,
    EVAP: mL * ((ih ? P['1e'].s : P['1'].s) - P['4'].s) };
  // flash tank: two-phase in, saturated vapour and liquid out (no loss when the liquid is saturated)
  sgen.FT = x * P['7'].s + mL * P['6'].s - P['5'].s;
  if (ih) sgen.IHX = mL * ((P['6x'].s - P['6'].s) + (P['1'].s - P['1e'].s));
  return { pts, segs, W, Qh, Qe, pe, pc, pm, Te: ev.Te, T2, sgen, COP: Qh / W };
}

// ---------------------------------------------------------------- pressure optimum
export interface SweepPt { p: number; COP: number | null; T2: number | null; err?: string }
interface OptOut<T> { best: T; p: number; sweep: SweepPt[]; limited: boolean }
/** COP over the high pressure: a scan in log p, then a golden section around the best scan point */
function optimize<T extends { COP: number; T2: number }>(fn: (p: number) => T, pLo: number, pHi: number, nScan = 24, tol = 2e-5, extras = true, pkey?: string): OptOut<T> {
  const sweep: SweepPt[] = [], memo = new Map<number, T | string>();
  // search mode: trial pressures on the log grid as well, so that the isobars of the gas cooler are shared by the
  // machines of a chain, the passes of its iterations and the inner optimizations of a cascade
  const snap = (p: number) => (GRID > 0 ? Math.exp(Math.round(Math.log(p) / GRID) * GRID) : p);
  // parallel: the results come from the batches evaluated elsewhere (PAR.pre); a pressure without one is asked for
  const par = PAR && pkey ? PAR : null, pre = par ? (par.pre.get(pkey!) ?? new Map<number, unknown>()) : null, K = par ? Math.max(2, par.k) : 0;
  const ev = (p0: number): T | null => {
    const p = snap(p0);
    let r = memo.get(p);
    // (a point evaluated elsewhere that ended with such an error comes back as 'err.calc')
    if (r === undefined && pre) { if (!pre.has(p)) throw new NeedBatch(pkey!, [p]); r = pre.get(p) as T | string; if (r === 'err.calc') calcErr.n++; }
    if (r === undefined) { try { r = fn(p); } catch (e) { if (e instanceof NeedBatch) throw e; noteErr(e); r = e instanceof Fail ? e.code : 'err.calc'; } }
    memo.set(p, r);
    return typeof r === 'string' ? null : r;
  };
  /** parallel: every pressure of the list at once (a no-op in the serial optimizer, which evaluates on demand) */
  const need = (qs: number[]) => {
    if (!pre) return;
    const miss = [...new Set(qs.map(snap))].filter(p => !memo.has(p) && !pre.has(p));
    if (miss.length) throw new NeedBatch(pkey!, miss);
  };
  let bi = -1, bc = -Infinity;
  let ps: number[] = [];
  for (let k = 0; k <= nScan; k++) ps.push(pLo * Math.pow(pHi / pLo, k / nScan));
  const errAt = (p: number) => { const m = memo.get(snap(p)); return typeof m === 'string' ? m : undefined; };
  const scan = () => {
    bi = -1; bc = -Infinity;
    need(ps);
    ps.forEach((p, k) => { const r = ev(p); if (r && r.COP > bc) { bc = r.COP; bi = k; } });
  };
  scan();
  // no solution on the scan: between two points that fail for different reasons (the water is not heated below,
  // the discharge temperature is too high above) the solutions may lie in a narrow window: the scan is refined there
  for (let pass = 0; pass < 2 && bi < 0; pass++) {
    const add: number[] = [];
    for (let k = 0; k + 1 < ps.length; k++) {
      const e0 = errAt(ps[k]), e1 = errAt(ps[k + 1]);
      if (e0 && e1 && e0 !== e1) for (let j = 1; j < 16; j++) add.push(ps[k] * Math.pow(ps[k + 1] / ps[k], j / 16));
    }
    if (!add.length) break;
    ps = [...ps, ...add].sort((x, y) => x - y);
    scan();
  }
  // a narrow window of solutions (a few scan points in it): the scan is refined over the window out to its failing
  // neighbours before the golden section, which would otherwise start between a failing point and the edge of the
  // window and miss a better optimum inside it
  if (bi >= 0 && nScan >= 6) {
    const okK = ps.map((q, k) => (ev(q) ? k : -1)).filter(k => k >= 0);
    if (okK.length < 4 && okK.length < ps.length) {
      const lo = ps[Math.max(0, okK[0] - 1)], hi = ps[Math.min(ps.length - 1, okK[okK.length - 1] + 1)], add: number[] = [];
      for (let j = 1; j < 16; j++) add.push(lo * Math.pow(hi / lo, j / 16));
      ps = [...ps, ...add].sort((x, y) => x - y);
      scan();
    }
  }
  for (const p of ps) { const r = ev(p); sweep.push({ p: snap(p), COP: r ? r.COP : null, T2: r ? r.T2 : null, err: errAt(p) }); }
  if (bi < 0) {
    // too low a pressure for the water and too high a discharge temperature above it: the two limits together
    const errs = new Set(sweep.map(s => s.err));
    // a wet evaporator outlet that the IHX cannot dry at some pressure: that is what the user can change (ε, x)
    if (errs.has('err.ihxwet')) throw new Fail('err.ihxwet');
    if ((errs.has('err.gc') || errs.has('err.cond') || errs.has('err.condw')) && errs.has('err.td')) throw new Fail('err.gctd');
    if (errAt(ps[ps.length - 1]) === 'err.gc') throw new Fail('err.gcp');   // not even at the highest pressure
    // the most frequent reason among the scan points
    const cnt = new Map<string, number>();
    for (const s of sweep) if (s.err) cnt.set(s.err, (cnt.get(s.err) ?? 0) + 1);
    throw new Fail([...cnt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'err.nores');
  }
  let a = Math.log(ps[Math.max(0, bi - 1)]), c = Math.log(ps[Math.min(ps.length - 1, bi + 1)]);
  const cop = (lp: number) => ev(Math.exp(lp))?.COP ?? -1;
  // the best scan point next to one without a solution: the optimum may sit on the edge of the solutions (the water
  // is just heated, the IHX just dries the suction …). A golden section across that edge sees "no solution" as a
  // poor value and stops short of it, so the edge is found by bisection first and the section runs on the solutions
  {
    const okAt = (lp: number) => ev(Math.exp(lp)) !== null;
    const edge = (bad: number, good: number) => {
      if (par) {
        // K pressures across the bracket at once: the one nearest to the failing end that has a solution
        for (let k = 0; k < 30 && Math.abs(good - bad) > tol; k++) {
          const xs = Array.from({ length: K }, (_, j) => bad + (good - bad) * (j + 1) / (K + 1));
          need(xs.map(Math.exp));
          const j = xs.findIndex(okAt);
          if (j < 0) bad = xs[K - 1]; else { good = xs[j]; if (j > 0) bad = xs[j - 1]; }
        }
        return good;
      }
      for (let k = 0; k < 30 && Math.abs(good - bad) > tol; k++) { const m = (bad + good) / 2; if (okAt(m)) good = m; else bad = m; } return good;
    };
    if (bi > 0 && !okAt(a)) a = edge(a, Math.log(ps[bi]));
    if (bi < ps.length - 1 && !okAt(c)) c = edge(c, Math.log(ps[bi]));
  }
  if (par) {
    // K pressures inside the bracket at once; the bracket shrinks to the neighbours of the best of them
    for (let k = 0; k < 30 && c - a > tol; k++) {
      const xs = Array.from({ length: K }, (_, j) => a + (c - a) * (j + 1) / (K + 1));
      need([...xs, (a + c) / 2].map(Math.exp));
      const fs = xs.map(cop); let j = 0;
      for (let q = 1; q < K; q++) if (fs[q] > fs[j]) j = q;
      const na = j > 0 ? xs[j - 1] : a, nc = j < K - 1 ? xs[j + 1] : c;
      a = na; c = nc;
    }
  } else {
    const g = 0.381966;
    let x1 = a + g * (c - a), x2 = c - g * (c - a), f1 = cop(x1), f2 = cop(x2);
    for (let k = 0; k < 30 && c - a > tol; k++) {
      if (f1 >= f2) { c = x2; x2 = x1; f2 = f1; x1 = a + g * (c - a); f1 = cop(x1); } else { a = x1; x1 = x2; f1 = f2; x2 = c - g * (c - a); f2 = cop(x2); }
    }
  }
  need([Math.exp((a + c) / 2)]);
  let p = snap(Math.exp((a + c) / 2)), best = ev(p);
  if (!best || best.COP < bc) { p = snap(ps[bi]); best = ev(p)!; }
  // the best of all the pressures tried: where the COP is not smooth to the last digits (inner optimizations of a
  // cascade) the last bracket may hold less than a pressure met on the way
  for (const [q, r] of memo) if (typeof r !== 'string' && r.COP > best.COP) { p = q; best = r; }
  // a narrow window of solutions (few scan points in it): the chart gets it in detail, out to the failing neighbours
  if (extras) {
    const okK = ps.map((q, k) => (ev(q) ? k : -1)).filter(k => k >= 0);
    if (okK.length < 6) {
      const lo = ps[Math.max(0, okK[0] - 1)], hi = ps[Math.min(ps.length - 1, okK[okK.length - 1] + 1)];
      need(Array.from({ length: 15 }, (_, j) => lo * Math.pow(hi / lo, (j + 1) / 16)));
      for (let j = 1; j < 16; j++) { const q = lo * Math.pow(hi / lo, j / 16), r = ev(q); sweep.push({ p: snap(q), COP: r ? r.COP : null, T2: r ? r.T2 : null, err: errAt(q) }); }
    }
    need([p * 0.995, p * 1.005, p * 1.01, p * 1.02].filter(q => q >= pLo && q <= pHi));
  }
  // the optimum and a few points beside it make the curve of the pressure tab follow the sharp top
  for (const q of extras ? [p, p * 0.995, p * 1.005, p * 1.01, p * 1.02] : []) {
    if (q < pLo || q > pHi) continue;
    const r = ev(q); if (r) sweep.push({ p: snap(q), COP: r.COP, T2: r.T2 });
  }
  sweep.sort((x, y) => x.p - y.p);
  const uniq = sweep.filter((x, k) => k === 0 || x.p !== sweep[k - 1].p);
  return { best, p, sweep: uniq, limited: bi === ps.length - 1 };
}
/** lowest high pressure worth trying: condensation just above the water inlet */
function pLow(f: Fluid, sinkCold: number, pe: number): number {
  let p = f.pDew(sinkCold);
  if (!Number.isFinite(p)) p = Number.isFinite(f.pc) ? f.pc * 0.9 : 10e5;
  return Math.max(p, pe * 1.05);
}

// ---------------------------------------------------------------- solving the cycles
/** the source outlet temperature: water as given, air cooled by its Δt */
const srcOut = (i: Inputs) => (i.srcM === 'air' ? i.Tsi - i.dTa : i.Tso);
/** source and sink of one evaporator and one gas cooler: the whole streams, or a part of them in a chain. Air through
 *  evaporators in series enters the next one at the state the previous one left it (its humidity follows from the inlet
 *  of the whole stream), and each evaporator boils at its own air inlet − ΔT; heated air keeps its moisture */
function srcSink(i: Inputs, Tsi = i.Tsi, Tso = srcOut(i), Twi = i.Twi, Two = i.Two): Bounds {
  const air = i.srcM === 'air', stm = i.sinkM === 'steam';
  const W = water(), w = (a: number, c: number): Side => { const ha = W.h(a), hc = W.h(c); return { dh: hc - ha, ds: W.s(hc) - W.s(ha), prof: () => NaN }; };
  const b: Bounds = { src: air ? () => NaN : wProfile(Tso + TK, Tsi + TK), sink: stm ? () => NaN : wProfile(Twi + TK, Two + TK), S: w(Tso, Tsi), K: w(Twi, Two) };
  if (air) { const a = airSide(Tsi, Tso, airRhAt(i.Tsi, i.RH / 100, Tsi)); b.src = a.side.prof; b.S = a.side; b.Te = Tso - (i.DTa - i.dTa) + TK; } // the same approach at the air outlet in every evaporator: Tsi − ΔT for one
  if (stm) { const st = steamSide(i.ps * 1e5, i.Tf); b.sink = st.side.prof; b.K = st.side; }
  if (i.sinkM === 'air') { const a = airHeat(Twi, Two, i.RHs / 100, i.Twi); b.sink = a.side.prof; b.K = a.side; }
  return b;
}
/** source and sink per kg of their flow: duty and entropy change */
const sides = (_i: Inputs, b: Bounds): { S: Side; K: Side } => ({ S: b.S!, K: b.K! });
/** what the result reports about an air source or a steam sink */
function media(i: Inputs, r: Result): void {
  if (i.srcM === 'air') {
    const a = airSide(i.Tsi, i.Tsi - i.dTa, i.RH / 100), m = r.ms;
    r.air = { m, V: m * vAir(a.inl.t, a.inl.w) * 3600, cond: m * a.cond * 3600, tOut: a.out.t, rhIn: a.inl.rh, rhOut: a.out.rh, shr: a.shr, Te: i.Tsi - i.DTa };
    // frost: the refrigerant enters every evaporator on the air below 0 °C (a zeotropic mixture enters well below its
    // dew temperature; in a chain the later evaporators boil colder)
    const evs = r.machines ? r.circuits : [r.circuits[0]], cold = evs.map((c, k) => (c.pts['4'].T < 0 ? k + 1 : 0)).filter(k => k);
    if (i.RH > 0 && cold.length) r.warn.push(r.machines ? 'w.frostm:' + cold.join(', ') : 'w.frost');
  }
  if (i.sinkM === 'steam') { const st = steamSide(i.ps * 1e5, i.Tf); r.steam = { m: r.mw * 3600, Ts: st.Ts - TK, pre: st.pre, ps: i.ps, Tf: i.Tf }; }
  if (i.sinkM === 'air') { const a = airHeat(i.Twi, i.Two, i.RHs / 100); r.airS = { m: r.mw, V: r.mw * vAir(a.inl.t, a.inl.w) * 3600, rhIn: a.inl.rh, rhOut: a.out.rh }; }
}
/** the compressor model of the inputs where it applies: the single-stage cycle without the economizer */
export const cmpOn = (i: Inputs) => i.cmpMode === 'model' && i.cyc === 'single' && i.eco !== 'on' && !!cmpById(i.cmp);
/** discharge temperature limit of a circuit with fluid f, C */
const tdLim = (i: Inputs, f: Fluid) => i.selNoTd && f.pure && FLUIDS.some(d => d.noTd && d.id === f.spec.ids[0]) ? Infinity : i.TdMax;
function mOpts(i: Inputs, f: Fluid): MOpts {
  return { f, eta: i.eta, eta2: i.eta2, cmp: i.cyc === 'single' && cmpOn(i) ? cmpById(i.cmp) : undefined, fid: pureId(f.spec), SH: evOut(i, i.SH, i.ihx === 'on' && i.eps > 0), dTe: i.srcM === 'air' ? 0 : i.dTe, dTc: i.dTc, sc: i.scMin, scW: i.scMode === 'water' && i.sinkM !== 'steam', eps: i.ihx === 'on' ? i.eps : 0,
    eco: i.eco === 'on' && f.pure ? { mode: i.pmMode, Tm: i.Tm } : null, TdMax: tdLim(i, f) + TK };
}
/** one machine at the given or the optimum high pressure */
function machine(i: Inputs, o: MOpts, b: Bounds, pFixed: number | null, around?: number, quick = false, pkey?: string): { m: Mach; opt: OptOut<Mach> | null } {
  // `around`: start from a previous optimum (passes of a chain iteration); `quick`: a mixture keeps the search-mode
  // result (intermediate passes), the last pass polishes
  if (pFixed !== null) return { m: machineAt(o, b, pFixed), opt: null };
  let hintPe: number | undefined;
  const fn = (p: number) => { const r = machineAt(o, b, p, hintPe ? { pe: hintPe } : undefined); hintPe = r.pe; return r; };
  // a mixture searches on the pressure grid (its isobars are expensive) and polishes the optimum exactly
  const mix = !o.f.pure, pMax = i.pMax * 1e5;
  const fin = (opt: OptOut<Mach>): { m: Mach; opt: OptOut<Mach> } => {
    if (!mix || quick || i.selRough) return { m: opt.best, opt };
    hintPe = opt.best.pe;
    // the exact states at an optimum on the edge of the solutions (found on the grid of the search, a step on the
    // safe side) may fall just outside it: the pressure steps into the window by up to 1.6 %, the better side first
    let p0 = opt.p, m0: Mach | null = null, e0: unknown = null;
    const tryAt = (p: number) => { try { return machineAt(o, b, p, { pe: opt.best.pe }); } catch (e) { if (!(e instanceof Fail)) throw e; e0 ??= e; return null; } };
    m0 = tryAt(p0);
    for (const d of [1e-3, 2e-3, 4e-3, 8e-3, 16e-3]) {
      if (m0) break;
      const got = [p0 * (1 + d), p0 * (1 - d)].filter(p => p <= pMax).map(p => ({ p, m: tryAt(p) })).filter(x => x.m) as { p: number; m: Mach }[];
      if (got.length) { const g = got.reduce((a, c) => (c.m.COP > a.m.COP ? c : a)); p0 = g.p; m0 = g.m; }
    }
    if (!m0) throw e0;
    const pl = polish(fn, p0, m0, pMax, 0.004, pkey ? pkey + 'P' : undefined);
    const sweep = pl.p === opt.p ? opt.sweep : [...opt.sweep.filter(q => q.p !== pl.p), { p: pl.p, COP: pl.best.COP, T2: pl.best.T2 }].sort((x, y) => x.p - y.p);
    return { m: pl.best, opt: { ...opt, p: pl.p, best: pl.best, sweep } };
  };
  if (around) {
    // warm start (iterations of a chain): a narrow range around the previous optimum, the full range if it hits an end
    const lo = around * 0.94, hi = Math.min(around * 1.06, pMax);
    try {
      const opt = searchMode(mix, () => optimize(fn, lo, hi, 6, 2e-5, false));
      if (opt.p > lo * 1.012 && (opt.p < hi / 1.012 || hi >= pMax)) return fin(opt);
    } catch (e) { if (e instanceof NeedBatch) throw e; noteErr(e); /* full range */ }
  }
  // a first evaporating pressure for the lower bound of the scan
  const pe0 = (() => { try { return evapSolve(o.f, o.f.iso(pMax).hT(b.sink(0) + o.dTc), b.src, o.SH, o.dTe, false, undefined, b.Te).pe; } catch (e) { noteErr(e); return 1e5; } })();
  return fin(searchMode(mix, () => optimize(fn, pLow(o.f, b.sink(0) + o.dTc, pe0), pMax, 24, 2e-5, true, pkey)));
}

// ---------------------------------------------------------------- cascade search: the circuits apart
// A search over cascades would need every pair of a low and a high fluid. Instead each circuit is calculated alone on
// a grid of cascade temperatures Tc (the outlet of the low circuit's condenser, the cold end of the cascade
// exchanger): the low circuit from the source up to condensing so that its liquid leaves at Tc (bubble at Tc + SCL),
// the high circuit evaporating against the low side condensing at Tc + SCL, with its hot gas taken as the last tenth of
// the exchanger (pinch ΔT of the cascade exchanger, at its optimum high pressure).
// The COP of a pair at Tc follows from the two: per unit of heat W = 1/COP_H + (1 − 1/COP_H)/COP_L (COP_L: heat
// rejected by the low circuit over its work). The tables only pick the pairs; the full cascade is calculated for them.
export const CAS_NT = 10;
/** a point of a table that was left to another pass of the search (see CAS_FIRST) */
export const CAS_SKIP = 'sel.skip';
/** the grid of cascade temperatures, K: from the source inlet + ΔTe + 5 K to the sink inlet − ΔT − 5 K */
export function casGrid(i: Inputs): number[] {
  const lo = (i.srcM === 'air' ? i.Tsi : i.Tsi) + i.dTe + 5, hi = (i.sinkM === 'steam' ? i.Tf : i.Twi) - i.dTc - 5;
  if (!(hi > lo + 2)) return [];
  return Array.from({ length: CAS_NT }, (_, k) => lo + (hi - lo) * k / (CAS_NT - 1) + TK);
}
export interface CasPt { COP: number; pe: number; pc: number; T2: number; vs: number }
/** the low circuit alone, liquid out of its condenser at Tc (K): COP as heat rejected over work */
function casLowAt(i: Inputs, f: Fluid, b: Bounds, Tc: number): CasPt {
  const pcL = f.pBub(Tc + i.SCL);
  if (!Number.isFinite(pcL) || (Number.isFinite(f.pc) && pcL >= f.pc * 0.98)) throw new Fail('err.casL');
  const Ic = f.iso(pcL), sat = Ic.sat;
  if (!sat) throw new Fail('err.casL');
  const eps = i.ihxL === 'on' ? i.epsL : 0, out = evOut(i, i.SH, eps > 0);
  const h3 = i.SCL > 0 ? Ic.hT(sat.Tb - i.SCL) : sat.hb;
  let h4 = h3, pe = NaN, ev!: Evap, q = 0, h1 = 0, h2 = 0;
  for (let it = 0; it < 40; it++) {
    ev = evapSolve(f, h4, b.src, out, i.dTe, eps > 0, Number.isFinite(pe) ? pe : undefined, b.Te);
    if (ev.pe >= pcL) throw new Fail('err.casL');
    if (eps > 0) ihxDry(out, Ic, ev, h3, eps);
    q = eps > 0 ? ihxQ(Ic, ev.I, h3, ev.h1e, 1, 1, eps) : 0;
    h1 = dry(out, ev.I, ev.h1e + q); h2 = compress(ev.I, Ic, h1, i.eta).h2;
    const h4n = h3 - q, done = Number.isFinite(pe) && Math.abs(ev.pe - pe) < 0.2 && Math.abs(h4n - h4) < 0.05;
    pe = ev.pe; h4 = h4n;
    if (done) break;
  }
  if (!(h2 > h3)) throw new Fail('err.casL');
  const T2 = Ic.Th(h2) - TK;
  if (T2 > tdLim(i, f)) throw new Fail('err.td');
  const d1 = ev.I.dh(h1);
  return { COP: (h2 - h3) / (h2 - h1), pe, pc: pcL, T2, vs: d1 > 0 ? 1 / d1 / (h2 - h3) : NaN };
}
/** the high circuit alone, evaporating against the low side whose liquid leaves at Tc (K), at its optimum (or the given) high pressure */
function casHighAt(i: Inputs, f: Fluid, b0: Bounds, Tc: number): CasPt {
  const eps = i.ihx === 'on' ? i.eps : 0;
  const o: MOpts = { f, eta: i.eta2, eta2: i.eta2, fid: null, SH: evOut(i, i.SH2, eps > 0), dTe: i.dTcas, dTc: i.dTc, sc: i.scMin,
    scW: i.scMode === 'water' && i.sinkM !== 'steam', eps, eco: null, TdMax: tdLim(i, f) + TK };
  // the low side in the cascade exchanger: liquid out at Tc, condensing at Tc + SCL, its hot gas over the last tenth
  const src = (x: number) => Tc + Math.min(i.SCL, i.SCL * x / 0.05) + Math.max(0, x - 0.9) * 300;
  const b: Bounds = { src, sink: b0.sink, K: b0.K };
  const m = machine(i, o, b, i.pMode === 'fixed' ? i.pc * 1e5 : null, undefined, true).m;
  const d1 = m.pts['1'].d;
  return { COP: m.COP, pe: m.pe, pc: m.pc, T2: m.T2, vs: d1 > 0 ? 1 / d1 / m.Qh : NaN };
}
/** one circuit of a candidate fluid over the whole grid: each point its states or the code of its failure;
 *  only: the points of the grid to calculate (the others CAS_SKIP) */
export function casTable(i: Inputs, circ: 'L' | 'H', spec: FluidSpec, lim = Infinity, only?: number[]): (CasPt | string)[] {
  setIsoRound(i.pRound ?? 0);
  const T = casGrid(i);
  let f: Fluid;
  const skip = (k: number) => !!only && !only.includes(k);
  try { f = fluidOf(spec); } catch (e) { return T.map((_, k) => skip(k) ? CAS_SKIP : e instanceof Fail ? e.code : 'err.fluid'); }
  const b = srcSink(i);
  return T.map((Tc, k) => {
    if (skip(k)) return CAS_SKIP;
    // a time limit for each point (the search): a point that runs out of it counts as failed
    timeLimit(lim);
    let r: CasPt | string;
    try { r = searchMode(!f.pure, () => (circ === 'L' ? casLowAt(i, f, b, Tc) : casHighAt(i, f, b, Tc))); }
    catch (e) { r = e instanceof Fail ? e.code : 'err.calc'; }
    finally { timeLimit(Infinity); }
    if (!Number.isFinite(lim) || !timeLimitHit()) return r;
    // the limit was reached: a result that came out all the same rests on flashes cut off by it (the optimizer takes
    // them for pressures without a solution), and the tables of the fluid hold these failures: the point counts as
    // slow and the next one starts on a new fluid
    clearFluids();
    try { f = fluidOf(spec); } catch { /* the points left fail on the old one */ }
    return 'sel.slowmix';
  });
}
/** the COP of a cascade from its circuits at one cascade temperature */
export const casCOP = (L: CasPt, H: CasPt) => 1 / (1 / H.COP + (1 - 1 / H.COP) / L.COP);
/** one trial pressure of a parallel optimizer (see NeedBatch): the cycle at that pressure, or the code of its failure */
export function evalPar(i: Inputs, key: string, p: number): unknown {
  setIsoRound(i.pRound ?? 0);
  const wrap = (fn: () => unknown) => { try { return fn(); } catch (e) { return e instanceof Fail ? e.code : 'err.calc'; } };
  if (key === 'single' || key === 'singleP') {
    // the search on the grid (mixtures), the polish of its optimum exact
    const f = fluidOf(i.fluid), o = mOpts(i, f), b = srcSink(i);
    return wrap(() => searchMode(!f.pure && key === 'single', () => machineAt(o, b, p)));
  }
  const C = casSetup(i);
  if (key === 'casL') return wrap(() => searchMode(C.mix, () => C.lowHi(p).c));
  if (key.startsWith('casH:')) { const pL = +key.slice(5); return wrap(() => searchMode(C.mix, () => C.at(pL, p))); }
  if (key.startsWith('casP:')) { const pL = +key.slice(5); return wrap(() => C.at(pL, p)); }
  return 'err.calc';
}
export interface Solved { r: Result; sweep: SweepPt[] | null; popt: number | null; limited: boolean; sweepL?: SweepPt[] | null; poptL?: number | null;
  /** chains: the COP over the high pressure of each machine at its final source and water temperatures */
  sweepM?: { sweep: SweepPt[]; popt: number | null; limited: boolean }[] }

export function solve(i: Inputs): Solved {
  setIsoRound(i.pRound ?? 0);
  calcErr.n = 0; calcErr.msg = '';
  const s = solve0(i);
  if (s.r.ok && calcErr.n > 0) s.r.warn.push('w.calcerr:' + calcErr.n);
  // a mixture of a pair without CoolProp data: the result rests on the estimated mixing rule
  if (s.r.ok && s.r.circuits.some(c => !!fluidOf(c.spec).bipEst)) s.r.warn.push('w.bipest');
  if (s.r.ok && i.pRound > 0) s.r.warn.push('w.pround:' + String(Math.round(i.pRound)));
  return s;
}
function solve0(i: Inputs): Solved {
  try {
    if (i.cyc === 'cascade' || i.cyc === 'chainE' || i.cyc === 'chainEC' || i.cyc === 'chainC') {
      const s = i.cyc === 'cascade' ? solveCascade(i) : solveChain(i);
      if (i.cmpMode === 'model' && s.r.ok) s.r.warn.push('w.cmpna');    // the model applies to the single-stage cycle only
      return s;
    }
    return solveSingle(i);
  } catch (e) {
    if (e instanceof NeedBatch) throw e;
    const raw = String((e as Error)?.message ?? e), own = /^err\.\w+$/.test(raw);   // a message that is itself a code
    const code = e instanceof Fail ? e.code : own ? raw : (e as Error)?.constructor?.name === 'FluidError' ? 'err.fluid' : 'err.calc';
    const msg = e instanceof Fail || own ? '' : raw;
    return { r: failRes(i, code, msg), sweep: null, popt: null, limited: false };
  }
}
function failRes(i: Inputs, code: string, msg = ''): Result {
  return { ok: false, err: code + (msg ? ': ' + msg : ''), warn: [], cyc: i.cyc, COP: NaN, Qh: NaN, Qe: NaN, W: NaN, ms: NaN, mw: NaN, T2max: NaN, circuits: [], hx: [],
    ED: [], EDtot: NaN, ExSrc: NaN, ExSink: NaN, etaEx: NaN, T0: i.T0, pinchE: NaN, pinchC: NaN };
}
function checkInputs(i: Inputs): void {
  if (i.srcM === 'air') {
    if (!(i.dTa > 0) || !(i.DTa > 0) || !(i.RH >= 0 && i.RH <= 100)) throw new Fail('err.air');
  } else if (!(i.Tsi > i.Tso)) throw new Fail('err.src');
  else if (i.Tso < 0.5) throw new Fail('err.wfrz');
  if (i.sinkM === 'steam') {
    if (!(i.ps >= 0.05 && i.ps <= 200)) throw new Fail('err.steamp');
    // steam comes out of every condenser: they can only run in parallel
    if (i.cyc === 'chainEC' || i.cyc === 'chainC') throw new Fail('err.medch');
    try { steamSide(i.ps * 1e5, i.Tf); } catch { throw new Fail('err.steamf'); }
  } else if (!(i.Two > i.Twi)) throw new Fail('err.sink');
  if (i.sinkM === 'air' && !(i.RHs >= 0 && i.RHs <= 100)) throw new Fail('err.air');
  if (i.sinkM === 'water' && i.Twi < 0.5) throw new Fail('err.wfrz');
  if (cmpOn(i)) { if (!(i.cmpN >= 1) || !(i.cmpF > 0)) throw new Fail('err.cmpn'); }
  else if (!(i.Qh > 0)) throw new Fail('err.qh');
}

function solveSingle(i: Inputs): Solved {
  checkInputs(i);
  const f = fluidOf(i.fluid), o = mOpts(i, f), b = srcSink(i);
  const { m, opt } = machine(i, o, b, i.pMode === 'fixed' ? i.pc * 1e5 : null, undefined, false, 'single');
  const cr = o.cmp ? cmpRun(i, o.cmp, f, m) : null;
  const r = assembleSingle(i, f, m, b, cr?.mr);
  if (cr) {
    r.cmp = cr.res; r.cmpRows = cr.rows;
    if (cr.res.load > 1.0005) r.warn.push('w.cmpover');
    if (!cr.res.inEnv) r.warn.push('w.cmpenv');
    if (!cr.res.fit) r.warn.push('w.cmpfit');
    const fr = o.cmp!.f ?? [25, 87];
    if (i.cmpF < fr[0] - 1e-9 || i.cmpF > fr[1] + 1e-9) r.warn.push('w.cmpf');
  }
  if (i.cmpMode === 'model' && !o.cmp) r.warn.push('w.cmpna');
  if (i.eco === 'on' && !f.pure) r.warn.push('w.ecomix');
  return { r, sweep: opt?.sweep ?? sweepFixed(i, o, b), popt: opt ? opt.p : null, limited: opt?.limited ?? false };
}
/** for a fixed pressure: the COP curve around it for the pressure tab */
function sweepFixed(i: Inputs, o: MOpts, b: Bounds): SweepPt[] {
  const out: SweepPt[] = [];
  const lo = pLow(o.f, b.sink(0) + o.dTc, 1e5), hi = i.pMax * 1e5;
  for (let k = 0; k <= 20; k++) {
    const p = lo * Math.pow(hi / lo, k / 20);
    try { const r = machineAt(o, b, p); out.push({ p, COP: r.COP, T2: r.T2 }); } catch (e) { out.push({ p, COP: null, T2: null, err: e instanceof Fail ? e.code : 'err.calc' }); }
  }
  return out;
}

/** the compressors of a model at the operating point of a machine: refrigerant flow, the compressor readings and the
 *  other models of the same kind at the same pressures and suction state */
function cmpRun(i: Inputs, c: Cmp, f: Fluid, m: Mach): { mr: number; res: CmpRes; rows: CmpRow[] } {
  const Il = f.iso(m.pe), Ih = f.iso(m.pc), p1 = m.pts['1'], h1 = p1.h, h2s = Ih.hs(Il.sh(h1)), dhs = h2s - h1;
  const to = dewC(Il, h1), rho = Il.dh(h1), k = i.cmpF / 50, n = Math.max(1, Math.round(i.cmpN));
  const fid = pureId(f.spec), at = (x: Cmp) => cmpAt(x, to, m.pe, m.pc, rho, dhs, cmpOwn(x, fid));
  const q = at(c), mr = n * q.m * k;
  const res: CmpRes = { id: c.id, n, f: i.cmpF, lam: q.lam, eta: q.eta, m1: q.m * k, P1: q.P * k, Pmax: c.pmax * k, load: q.P / c.pmax,
    ps: m.pe, pd: m.pc, to, inEnv: inEnv(c, m.pe, m.pc), fit: q.fit, Vd: n * c.vol * k, Vin: mr / rho * 3600 };
  // heat per kg changes with the discharge enthalpy only (the gas cooler outlet is held by the water)
  const qh0 = m.Qh, h2 = m.pts['2'].h;
  const rows: CmpRow[] = cmpList(c.ty).map(x => {
    const r = at(x), mx = n * r.m * k, h2x = h1 + dhs / r.eta, Qh = mx * (qh0 + h2x - h2), W = mx * (h2x - h1);
    return { id: x.id, lam: r.lam, eta: r.eta, Qh, W, COP: Qh / W, load: r.P / x.pmax, inEnv: inEnv(x, m.pe, m.pc), fit: r.fit };
  });
  return { mr, res, rows };
}

/** scale a machine to its heat output (or to the refrigerant flow of the compressors) and add water sides, heat
 *  exchanger profiles and exergy */
function assembleSingle(i: Inputs, f: Fluid, m: Mach, b: Bounds, mrSet?: number): Result {
  const T0 = i.T0 + TK, { S, K } = sides(i, b);
  const mr = mrSet ?? i.Qh * 1e3 / m.Qh;         // refrigerant through the gas cooler, kg/s
  const Qhw = mr * m.Qh;                         // heat output, W
  const mw = Qhw / K.dh, Qe = m.Qe * mr, ms = Qe / S.dh;
  const pts: Record<string, Pt> = {};
  for (const [k, q] of Object.entries(m.pts)) pts[k] = { ...q, m: q.m * mr };
  const sg = { ...m.sgen };
  for (const k of Object.keys(sg)) sg[k] *= mr;
  sg.GC += mw * K.ds; sg.EVAP -= ms * S.ds;
  const ED: EdItem[] = Object.entries(sg).map(([key, s]) => ({ key, ed: T0 * s }));
  const ExSink = mw * (K.dh - T0 * K.ds), ExSrc = ms * (S.dh - T0 * S.ds);
  const Wt = m.W * mr, EDtot = ED.reduce((a, e) => a + e.ed, 0);
  const circ: Circuit = { key: 'A', fluid: f.name, spec: f.spec, pts, segs: m.segs, m: mr, pe: m.pe, pc: m.pc, pm: m.pm, W: Wt, Qh: Qhw, Qe, te: m.Te - TK };
  { const sat = f.iso(m.pc).sat; if (sat) circ.sc = sat.Tb - TK - pts['3'].T; }
  const hx = hxSingle(f, circ, b, m, 'A', Qhw, Qe);
  const r: Result = { ok: true, warn: [], cyc: i.cyc, COP: m.COP, Qh: Qhw, Qe, W: Wt, ms, mw, T2max: m.T2, circuits: [circ], hx,
    ED, EDtot, ExSrc, ExSink, etaEx: ExSink / (Wt + ExSrc), T0: i.T0, pinchE: 0, pinchC: 0 };
  r.pinchE = hx.find(h => h.key === 'EVAP')?.pinch ?? NaN; r.pinchC = hx.find(h => h.key === 'GC')?.pinch ?? NaN;
  warnings(i, r, f); media(i, r);
  return r;
}
/** temperature-duty profiles of the heat exchangers of one circuit (duty in W, from the cold end of each exchanger) */
function hxSingle(f: Fluid, c: Circuit, b: Bounds, m: Mach, key: string, Qh: number, Qe: number, cascadeSrc = false): HxProf[] {
  const P = c.pts, out: HxProf[] = [];
  const prof = (p: number, ha: number, hb: number) => { const I = f.iso(p); return (x: number) => I.Th(ha + x * (hb - ha)) - TK; };
  // the profiles on an even grid plus their kinks (saturation points of the refrigerant, the start of boiling of steam,
  // the dew point of air): the smallest approach shown is the one the solver keeps
  const kxOf = (fn: (x: number) => number) => (fn as { kx?: number[] }).kx ?? [];
  const mk = (k: string, Q: number, hot: (x: number) => number, cold: (x: number) => number, hot0: string, cold0: string, kinks: number[] = []): HxProf => {
    const q: number[] = [], H: number[] = [], C: number[] = [];
    const xs = [...Array.from({ length: 81 }, (_, j) => j / 80), ...kinks.filter(x => x > 0 && x < 1)].sort((a, c) => a - c);
    let pin = Infinity;
    for (const x of xs) { q.push(x * Q); const th = hot(x), tc = cold(x); H.push(th); C.push(tc); pin = Math.min(pin, th - tc); }
    return { key: k, Q, hot: { q, T: H }, cold: { q, T: C }, pinch: pin, hot0, cold0 };
  };
  out.push(mk('GC', Qh, prof(m.pc, P['3'].h, P['2'].h), x => b.sink(x) - TK, key, 'sink', [...satFr(f.iso(m.pc), P['3'].h, P['2'].h), ...kxOf(b.sink)]));
  const e1 = P['1e'] ?? P['1'];
  if (!cascadeSrc) out.push(mk('EVAP', Qe, x => b.src(x) - TK, prof(m.pe, P['4'].h, e1.h), 'src', key, [...satFr(f.iso(m.pe), P['4'].h, e1.h), ...kxOf(b.src)]));
  if (P['1e'] && P['3x'] && P['3'].h - P['3x'].h > 1) {
    const Q = c.m * (P['3'].h - P['3x'].h);
    out.push(mk('IHX', Q, prof(m.pc, P['3x'].h, P['3'].h), prof(m.pe, P['1e'].h, P['1'].h), key, key));
  }
  if (P['6x'] && P['1e']) {
    const Q = P['6'].m * (P['6'].h - P['6x'].h);
    out.push(mk('IHX', Q, prof(m.pm!, P['6x'].h, P['6'].h), prof(m.pe, P['1e'].h, P['1'].h), key, key));
  }
  return out;
}
function warnings(i: Inputs, r: Result, f: Fluid): void {
  // an IHX that cannot work: the liquid after the gas cooler is not warmer than the suction vapour
  if (r.circuits.some(c => c.pts['3x'] && c.pts['3'].h - c.pts['3x'].h <= 1)) r.warn.push('w.ihx0');
  for (const c of r.circuits) {
    const P = c.pts, s = P['1'];
    // a suction within 1 J/kg of the dew point is saturated vapour (the IHX drying a wet outlet exactly)
    if (s && s.x !== null && s.x < 0.99999 && !r.warn.includes('w.wet')) r.warn.push('w.wet');
    // a wet evaporator outlet that the IHX dries only just: the result sits on that limit
    const e1 = P['1e'];
    if (e1 && e1.x !== null && e1.x < 1 - 1e-6 && s && c.te !== undefined && (s.x !== null || s.T - c.te < 0.05) && !r.warn.includes('w.ihxlim')) r.warn.push('w.ihxlim');
    // an overhanging fluid (R1336mzz(Z), R1233zd(E) …) with little superheat: the compression ends in the two-phase region
    for (const id of ['2', '2L']) { const d = P[id]; if (d && d.x !== null && d.x < 0.999 && !r.warn.includes('w.wetd')) r.warn.push('w.wetd'); }
    // an economizer without flash vapour (the liquid is already colder than the saturation of the intermediate
    // pressure): two compressions in a row without intercooling, worse than one stage
    if (P['7'] && P['7'].m < 1e-6 * c.m && !r.warn.includes('w.econf')) r.warn.push('w.econf');
  }
  void i; void f;
}

// ---------------------------------------------------------------- cascade
interface Cas { L: Mach; H: Mach; mH: number; mL: number; COP: number; T2: number }
/** a throttling failure of one cascade circuit names the circuit (the other reasons are the optimizer's to sort) */
function named<T>(c: 'L' | 'H', fn: () => T): T {
  try { return fn(); } catch (e) { if (e instanceof Fail && e.code === 'err.thrv') throw new Fail(`err.thrv: #${c}`); throw e; }
}
function cascadeAt(i: Inputs, fL: Fluid, fH: Fluid, b: Bounds, pcL: number, pcH: number, hint?: { peL?: number; peH?: number }): Cas {
  const IcL = fL.iso(pcL), IcH = fH.iso(pcH), satL = IcL.sat;
  const epsL = i.ihxL === 'on' ? i.epsL : 0, epsH = i.ihx === 'on' ? i.eps : 0, oL = evOut(i, i.SH, epsL > 0), oH = evOut(i, i.SH2, epsH > 0);
  let h3L = satL ? IcL.hT(satL.Tb - i.SCL) : IcL.hT(b.src(1) + 20);
  if (satL && i.SCL <= 0) h3L = satL.hb;
  let h4L = h3L, h4H = IcH.hT(b.sink(0) + i.dTc), peL = hint?.peL ?? NaN, peH = hint?.peH ?? NaN;
  let evL!: Evap, evH!: Evap, h1L = 0, h2L = 0, qL = 0, h1H = 0, h2H = 0, h3H = 0, qH = 0;
  for (let it = 0; it < 60; it++) {
    evL = named('L', () => evapSolve(fL, h4L, b.src, oL, i.dTe, epsL > 0, Number.isFinite(peL) ? peL : undefined, b.Te));
    if (evL.pe >= pcL) throw new Fail('err.casL');
    if (epsL > 0) ihxDry(oL, IcL, evL, h3L, epsL);
    qL = epsL > 0 ? ihxQ(IcL, evL.I, h3L, evL.h1e, 1, 1, epsL) : 0;
    h1L = dry(oL, evL.I, evL.h1e + qL); h2L = compress(evL.I, IcL, h1L, i.eta).h2;
    if (h2L <= h3L) throw new Fail('err.casL');
    const hh2L = h2L, hh3L = h3L;
    const cas = (x: number) => IcL.Th(hh3L + x * (hh2L - hh3L));
    evH = named('H', () => evapSolve(fH, h4H, cas, oH, i.dTcas, epsH > 0, Number.isFinite(peH) ? peH : undefined));
    if (evH.pe >= pcH) throw new Fail('err.casH');
    const scW = i.scMode === 'water' && i.sinkM !== 'steam';
    if (epsH > 0) {
      const e = evH, F = (qq: number) => ihxQ(IcH, e.I, gcSolve(IcH, compress(e.I, IcH, dry(oH, e.I, e.h1e + qq), i.eta2).h2, b.sink, i.dTc, i.scMin, scW), e.h1e, 1, 1, epsH);
      ihxDry(oH, IcH, evH, Math.max(h4H, IcH.hT(b.sink(1))), epsH);
      qH = ihxFix(F, ihxQ(IcH, evH.I, Math.max(h4H, IcH.hT(b.sink(1))), evH.h1e, 1, 1, epsH));
    } else qH = 0;
    h1H = dry(oH, evH.I, evH.h1e + qH); h2H = compress(evH.I, IcH, h1H, i.eta2).h2; h3H = gcSolve(IcH, h2H, b.sink, i.dTc, i.scMin, i.scMode === 'water' && i.sinkM !== 'steam');
    const h4Hn = h3H - qH, h4Ln = h3L - qL;
    // low side above its critical pressure: cooled down to the high-side inlet plus the approach
    const h3Ln = satL ? h3L : IcL.hT(evH.I.Th(h4Hn) + i.dTcas);
    const done = Number.isFinite(peL) && Number.isFinite(peH) && Math.abs(evL.pe - peL) < 0.2 && Math.abs(evH.pe - peH) < 0.2
      && Math.abs(h4Hn - h4H) < 0.05 && Math.abs(h4Ln - h4L) < 0.05 && Math.abs(h3Ln - h3L) < 0.05;
    peL = evL.pe; peH = evH.pe; h4H = h4Hn; h4L = h4Ln; h3L = h3Ln;
    if (done) break;
  }
  if (epsH > 0) { ihxCheck(qH, ihxQ(IcH, evH.I, h3H, evH.h1e, 1, 1, epsH)); ihxWet(oH, IcH, evH.I, h3H, h3H - qH, evH.h1e, h1H); }
  if (epsL > 0) { ihxCheck(qL, ihxQ(IcL, evL.I, h3L, evL.h1e, 1, 1, epsL)); ihxWet(oL, IcL, evL.I, h3L, h3L - qL, evL.h1e, h1L); }
  const ptsOf = (ev: Evap, Ic: Isobar, h1: number, h2: number, h3: number, q: number, h4: number, eps: number): Mach => {
    const Il = ev.I, ih = eps > 0;
    const pts: Record<string, Pt> = { '1e': mkPt('1e', Il, ev.h1e, 1), '1': mkPt('1', Il, h1, 1), '2': mkPt('2', Ic, h2, 1), '3': mkPt('3', Ic, h3, 1),
      '3x': mkPt('3x', Ic, h3 - q, 1), '4': mkPt('4', Il, h4, 1) };
    if (!ih) { delete pts['1e']; delete pts['3x']; }
    const P = pts;
    const segs: Seg[] = ih ? [{ a: '1e', b: '1', kind: 'q' }, { a: '1', b: '2', kind: 'c' }, { a: '2', b: '3', kind: 'q' }, { a: '3', b: '3x', kind: 'q' }, { a: '3x', b: '4', kind: 'v' }, { a: '4', b: '1e', kind: 'q' }]
      : [{ a: '1', b: '2', kind: 'c' }, { a: '2', b: '3', kind: 'q' }, { a: '3', b: '4', kind: 'v' }, { a: '4', b: '1', kind: 'q' }];
    const sgen: Record<string, number> = { CM: P['2'].s - P['1'].s, VAL: P['4'].s - (ih ? P['3x'].s : P['3'].s), GC: P['3'].s - P['2'].s, EVAP: (ih ? P['1e'].s : P['1'].s) - P['4'].s };
    if (ih) sgen.IHX = (P['3x'].s - P['3'].s) + (P['1'].s - P['1e'].s);
    return { pts, segs, W: h2 - h1, Qh: h2 - h3, Qe: ev.h1e - h4, pe: ev.pe, pc: Ic.p, Te: ev.Te, T2: P['2'].T, sgen, COP: (h2 - h3) / (h2 - h1) };
  };
  const L = ptsOf(evL, IcL, h1L, h2L, h3L, qL, h4L, epsL), H = ptsOf(evH, IcH, h1H, h2H, h3H, qH, h4H, epsH);
  if (L.T2 > tdLim(i, fL) || H.T2 > tdLim(i, fH)) throw new Fail('err.td');
  // per 1 kg/s in the high circuit: the low circuit carries the cascade duty
  const mL = H.Qe / L.Qh;
  const COP = H.Qh / (H.W + mL * L.W);
  return { L, H, mH: 1, mL, COP, T2: Math.max(L.T2, H.T2) };
}
/** the fluids, bounds and evaluations of a cascade (also what a parallel worker evaluates) */
function casSetup(i: Inputs) {
  const fL = fluidOf(i.fluidL), fH = fluidOf(i.fluid), b = srcSink(i), mix = !fL.pure || !fH.pure;
  const C = { fL, fH, b, mix, hint: {} as { peL?: number; peH?: number },
    at: (pL: number, pH: number): Cas => { const r = cascadeAt(i, fL, fH, b, pL, pH, C.hint); C.hint = { peL: r.L.pe, peH: r.H.pe }; return r; },
    // high pressure for a given low-circuit pressure: fixed or optimum
    lowHi: (pL: number, inner = true, pkey?: string): { c: Cas; opt: OptOut<Cas> | null } => {
      if (i.pMode === 'fixed') return { c: C.at(pL, i.pc * 1e5), opt: null };
      // lowest high pressure: the high circuit condenses just above the water inlet; inside the search over the low
      // pressure a looser optimum and no extra points for the plot
      const opt = optimize(p => C.at(pL, p), pLow(fH, b.sink(0) + i.dTc, 1e5), i.pMax * 1e5, 16, inner ? 1e-4 : 2e-5, !inner, pkey);
      return { c: opt.best, opt };
    } };
  return C;
}
function solveCascade(i: Inputs): Solved {
  checkInputs(i);
  const C = casSetup(i), { fL, fH, b, mix, at, lowHi } = C;
  let res: { c: Cas; opt: OptOut<Cas> | null }, sweepL: SweepPt[] | null = null, poptL: number | null = null;
  let lLo = 0, lHi = Infinity;                   // range of the low-circuit pressure search
  // a fixed high pressure: "not even at p max" means "not at this pressure"
  const fixedGc = <T>(fn: () => T): T => { try { return fn(); } catch (e) { if (i.pMode === 'fixed' && e instanceof Fail && e.code === 'err.gcp') throw new Fail('err.gc'); throw e; } };
  if (i.pLMode === 'fixed') res = fixedGc(() => searchMode(mix, () => lowHi(i.pcL * 1e5, false, 'casH:' + i.pcL * 1e5)));
  else {
    // low-circuit pressure: from condensation just above the source to the high limit
    const lo = Math.max(fL.pDew(b.src(1) + i.dTe) || 1e5, 1e5);
    const hi = Math.min(i.pMax * 1e5, Number.isFinite(fL.pc) ? Math.max(fL.pc * 0.99, lo * 1.5) : i.pMax * 1e5);
    lLo = lo * 1.02; lHi = hi;
    const o2 = fixedGc(() => searchMode(mix, () => optimize(p => lowHi(p).c, lo * 1.02, hi, 10, 1e-4, true, 'casL')));
    sweepL = o2.sweep; poptL = o2.p;
    res = searchMode(mix, () => lowHi(o2.p, false, 'casH:' + o2.p));
  }
  // the result itself with the exact evaporating pressures
  {
    const pH = res.opt ? res.opt.p : i.pc * 1e5, pL = poptL ?? i.pcL * 1e5;
    C.hint = { peL: res.c.L.pe, peH: res.c.H.pe };
    // an optimum at the edge of a narrow window of solutions (the search keeps the grid evaporating pressure, a step
    // on the safe side): the exact states may fall just outside it, so the pressures step into the window, the low one
    // first, then the high one, by up to 1.6 %, inside the search ranges; of the two directions of a step size the
    // better COP; the point taken joins the pressure curves
    const pHlo = pLow(fH, b.sink(0) + i.dTc, 1e5), pHhi = i.pMax * 1e5;
    const exact = (): { c: Cas; pL: number; pH: number } => {
      let e0: unknown = null;
      const tryAt = (l: number, h: number) => { try { return { c: at(l, h), pL: l, pH: h }; } catch (e) { if (!(e instanceof Fail)) throw e; e0 ??= e; C.hint = { peL: res.c.L.pe, peH: res.c.H.pe }; return null; } };
      const r0 = tryAt(pL, pH); if (r0) return r0;
      for (const side of ['L', 'H'] as const) {
        if ((side === 'L' && i.pLMode === 'fixed') || (side === 'H' && !res.opt)) continue;
        for (const d of [1e-3, 2e-3, 4e-3, 8e-3, 16e-3]) {
          const got = [1 + d, 1 - d].map(k => {
            const l = side === 'L' ? pL * k : pL, h = side === 'H' ? pH * k : pH;
            if (side === 'L' && (l < lLo || l > lHi)) return null;
            if (side === 'H' && (h < pHlo || h > pHhi)) return null;
            return tryAt(l, h);
          }).filter(x => x !== null);
          if (got.length) return got.reduce((a, c) => (c.c.COP > a.c.COP ? c : a));
        }
      }
      throw e0;
    };
    const ex = exact();
    let c0 = ex.c, pHf = ex.pH;
    if (poptL !== null && ex.pL !== poptL) {
      poptL = ex.pL;
      if (sweepL) { sweepL = [...sweepL.filter(q => q.p !== ex.pL), { p: ex.pL, COP: ex.c.COP, T2: ex.c.T2 }].sort((x, y) => x.p - y.p); }
    }
    if (mix && res.opt && !i.selRough) { const pl = polish(p => at(ex.pL, p), ex.pH, c0, i.pMax * 1e5, 0.004, 'casP:' + ex.pL); c0 = pl.best; pHf = pl.p; }
    res = { c: c0, opt: res.opt ? { ...res.opt, p: pHf, best: c0, sweep: [...res.opt.sweep.filter(q => q.p !== pHf), { p: pHf, COP: c0.COP, T2: c0.T2 }].sort((x, y) => x.p - y.p) } : null };
  }
  const c = res.c, T0 = i.T0 + TK, { S, K } = sides(i, b);
  const mH = i.Qh * 1e3 / c.H.Qh, mL = c.mL * mH;
  const mw = i.Qh * 1e3 / K.dh, Qe = c.L.Qe * mL, ms = Qe / S.dh;
  const scale = (m: Mach, k: number) => { const o: Record<string, Pt> = {}; for (const [id, q] of Object.entries(m.pts)) o[id] = { ...q, m: q.m * k }; return o; };
  const cL: Circuit = { key: 'L', fluid: fL.name, spec: fL.spec, pts: scale(c.L, mL), segs: c.L.segs, m: mL, pe: c.L.pe, pc: c.L.pc, W: c.L.W * mL, Qe, Qh: c.L.Qh * mL, te: c.L.Te - TK };
  const cH: Circuit = { key: 'H', fluid: fH.name, spec: fH.spec, pts: scale(c.H, mH), segs: c.H.segs, m: mH, pe: c.H.pe, pc: c.H.pc, W: c.H.W * mH, Qe: c.H.Qe * mH, Qh: i.Qh * 1e3, te: c.H.Te - TK };
  const ED: EdItem[] = [];
  const add = (pre: string, sg: Record<string, number>, k: number, skip: string[]) => { for (const [key, s] of Object.entries(sg)) if (!skip.includes(key)) ED.push({ key: pre + key, ed: T0 * s * k }); };
  add('L.', c.L.sgen, mL, ['GC']); add('H.', c.H.sgen, mH, ['EVAP']);
  const P = (cc: Circuit, id: string) => cc.pts[id];
  ED.find(e => e.key === 'L.EVAP')!.ed -= T0 * ms * S.ds;
  ED.find(e => e.key === 'H.GC')!.ed += T0 * mw * K.ds;
  // cascade exchanger: low side gas cooling / condensation, high side evaporation
  const e1H = P(cH, '1e') ?? P(cH, '1');
  ED.push({ key: 'CAS', ed: T0 * (mL * (P(cL, '3').s - P(cL, '2').s) + mH * (e1H.s - P(cH, '4').s)) });
  const ExSink = mw * (K.dh - T0 * K.ds), ExSrc = ms * (S.dh - T0 * S.ds);
  const Wt = cL.W + cH.W;
  const hxL = hxSingle(fL, cL, b, c.L, 'L', cL.Qh!, Qe).filter(h => h.key !== 'GC').map(h => ({ ...h, key: 'L.' + h.key }));
  const hxH = hxSingle(fH, cH, b, c.H, 'H', i.Qh * 1e3, cH.Qe!, true).map(h => ({ ...h, key: 'H.' + h.key }));
  // the cascade exchanger: hot = low circuit 3 -> 2, cold = high circuit 4 -> 1e
  const IL = fL.iso(c.L.pc), IH = fH.iso(c.H.pe), Qc = cH.Qe!;
  const q: number[] = [], Hh: number[] = [], Cc: number[] = []; let pin = Infinity;
  for (let j = 0; j <= 80; j++) { const x = j / 80; q.push(x * Qc); Hh.push(IL.Th(P(cL, '3').h + x * (P(cL, '2').h - P(cL, '3').h)) - TK); Cc.push(IH.Th(P(cH, '4').h + x * (e1H.h - P(cH, '4').h)) - TK); pin = Math.min(pin, Hh[j] - Cc[j]); }
  const hx = [...hxH, { key: 'CAS', Q: Qc, hot: { q, T: Hh }, cold: { q, T: Cc }, pinch: pin, hot0: 'L', cold0: 'H' }, ...hxL];
  const r: Result = { ok: true, warn: [], cyc: 'cascade', COP: i.Qh * 1e3 / Wt, Qh: i.Qh * 1e3, Qe, W: Wt, ms, mw, T2max: c.T2, circuits: [cL, cH], hx,
    ED, EDtot: ED.reduce((a, e) => a + e.ed, 0), ExSrc, ExSink, etaEx: ExSink / (Wt + ExSrc), T0: i.T0,
    pinchE: hx.find(h => h.key === 'L.EVAP')?.pinch ?? NaN, pinchC: hx.find(h => h.key === 'H.GC')?.pinch ?? NaN };
  warnings(i, r, fH); media(i, r);
  return { r, sweep: res.opt?.sweep ?? null, popt: res.opt ? res.opt.p : null, limited: res.opt?.limited ?? false, sweepL, poptL };
}

// ---------------------------------------------------------------- chains
function solveChain(i: Inputs): Solved {
  checkInputs(i);
  const N = Math.max(2, Math.min(8, Math.round(i.N)));
  const f = fluidOf(i.fluid), o = mOpts(i, f), W = water(), T0 = i.T0 + TK;
  // the heated stream: water, or air (constant specific heat at constant moisture), J/kg against C and back
  const cA = i.sinkM === 'air' ? airHeat(i.Twi, i.Two, i.RHs / 100).side.dh / (i.Two - i.Twi) : 0;
  const hK = (t: number) => (cA ? cA * t : W.h(t)), tK = (h: number) => (cA ? h / cA : W.T(h));
  const hwi = hK(i.Twi), hwo = hK(i.Two);
  // source split: equal temperature steps; machine 0 takes the hottest part of the source
  const tso = srcOut(i), Ts = Array.from({ length: N + 1 }, (_, k) => i.Tsi - (i.Tsi - tso) * k / N);
  const dhs = Ts.slice(0, N).map((t, k) => sides(i, srcSink(i, t, Ts[k + 1])).S.dh);
  // sink: parallel (all heat Twi -> Two) or in series (intermediate temperatures from the energy balance)
  const series = i.cyc === 'chainEC', srcPar = i.cyc === 'chainC';
  // the source range of a machine: its own step in series, the whole range in parallel
  const sI = (k: number) => (srcPar ? i.Tsi : Ts[k]), sO = (k: number) => (srcPar ? tso : Ts[k + 1]);
  let Tw: { i: number; o: number }[] = Array.from({ length: N }, () => ({ i: i.Twi, o: i.Two }));
  // evaporators in parallel, gas coolers in series: equal water temperature steps, machine 1 heats the coldest water
  if (srcPar) Tw = Array.from({ length: N }, (_, k) => ({ i: i.Twi + (i.Two - i.Twi) * k / N, o: i.Twi + (i.Two - i.Twi) * (k + 1) / N }));
  if (series) {
    const step = (i.Two - i.Twi) / N;
    // counterflow: machine 0 (hottest source) heats the hottest water part
    Tw = Array.from({ length: N }, (_, k) => { const j = N - 1 - k; return { i: i.Twi + step * j, o: i.Twi + step * (j + 1) }; });
  }
  let ms_: Mach[] = [], opts: (OptOut<Mach> | null)[] = [], nIt = 0;
  // the iterations of the water temperatures start every optimum from the previous one; the last pass is exact
  const run = (warm: boolean, quick = warm) => {
    // a machine without a solution: its number goes with the reason
    const rs = Tw.map((tw, k) => { try { return machine(i, o, srcSink(i, sI(k), sO(k), tw.i, tw.o), i.pMode === 'fixed' ? i.pc * 1e5 : null, warm ? ms_[k].pc : undefined, quick); } catch (e) { if (e instanceof Fail && !e.code.includes(':')) throw new Fail(`${e.code}: #${k + 1}`); throw e; } });
    ms_ = rs.map(x => x.m); opts = rs.map(x => x.opt);
  };
  run(false);
  if (series) {
    for (let it = 0; it < 25; it++) {
      nIt++;
      // heat of each machine per unit source flow, then the water temperatures that take exactly this heat
      const qh = ms_.map((m, k) => dhs[k] * m.Qh / m.Qe), tot = qh.reduce((a, b) => a + b, 0);
      const order = Array.from({ length: N }, (_, k) => N - 1 - k);   // counterflow: the water meets the coldest part of the source first
      let h = hwi; const nw: { i: number; o: number }[] = new Array(N);
      for (const k of order) { const h2 = h + (hwo - hwi) * qh[k] / tot; nw[k] = { i: tK(h), o: tK(h2) }; h = h2; }
      const dmax = Math.max(...nw.map((x, k) => Math.abs(x.o - Tw[k].o) + Math.abs(x.i - Tw[k].i)));
      Tw = nw;
      if (dmax < 0.005) break;
      run(true);
    }
    // the final machines at the converged water temperatures: a full search (it also gives each machine's COP curve
    // over the whole pressure range), exact
    run(false, false);
  }
  void nIt;
  // flows. Evaporators in series: one source flow through all of them. In parallel: each machine takes the heat
  // of its water step, its source branch follows from its evaporator (all branches Tsi -> Tso).
  const mw = i.Qh * 1e3 / sides(i, srcSink(i)).K.dh;
  const qh = ms_.map((m, k) => dhs[k] * m.Qh / m.Qe);
  // source and sink of each machine per kg of their flows (water, or the air of the inputs)
  const sd = Tw.map((tw, k) => sides(i, srcSink(i, sI(k), sO(k), tw.i, tw.o)));
  const share = srcPar
    ? ms_.map((m, k) => { const mr = mw * sd[k].K.dh / m.Qh, Qe = m.Qe * mr; return { mr, Qe, msk: Qe / sd[k].S.dh }; })
    : (() => { const ms0 = i.Qh * 1e3 / qh.reduce((a, b) => a + b, 0); return ms_.map((m, k) => ({ mr: ms0 * dhs[k] / m.Qe, Qe: ms0 * dhs[k], msk: ms0 })); })();
  const ms = srcPar ? share.reduce((a, x) => a + x.msk, 0) : share[0].msk;
  const circuits: Circuit[] = [], ED: EdItem[] = [], hx: HxProf[] = [], machines: MachineRes[] = [];
  let Wt = 0, Qe = 0, T2 = -Infinity, ExSrc = 0, ExSink = 0;
  // steam: every condenser takes feed water at Tf to dry saturated steam
  const stmT = i.sinkM === 'steam' ? steamSide(i.ps * 1e5, i.Tf).Ts - TK : null;
  const ex = (x: Side) => x.dh - T0 * x.ds;
  ms_.forEach((m, k) => {
    const { Qe: Qek, mr, msk } = share[k], Qhk = m.Qh * mr, Wk = m.W * mr;
    Wt += Wk; Qe += Qek; T2 = Math.max(T2, m.T2);
    const pts: Record<string, Pt> = {};
    for (const [id, q] of Object.entries(m.pts)) pts[id] = { ...q, m: q.m * mr };
    const key = 'M' + (k + 1);
    const c: Circuit = { key, fluid: f.name, spec: f.spec, pts, segs: m.segs, m: mr, pe: m.pe, pc: m.pc, W: Wk, Qh: Qhk, Qe: Qek, te: m.Te - TK };
    circuits.push(c);
    const b = srcSink(i, sI(k), sO(k), Tw[k].i, Tw[k].o);
    hx.push(...hxSingle(f, c, b, m, key, Qhk, Qek).map(h => ({ ...h, key: key + '.' + h.key })));
    // water through this gas cooler: the whole flow in series, its share in parallel
    const mwk = Qhk / sd[k].K.dh;
    const sg = { ...m.sgen };
    for (const kk of Object.keys(sg)) sg[kk] *= mr;
    sg.GC += mwk * sd[k].K.ds; sg.EVAP -= msk * sd[k].S.ds;
    // exergy of the streams machine by machine (air leaves its condensate in every evaporator it passes)
    ExSrc += msk * ex(sd[k].S); ExSink += mwk * ex(sd[k].K);
    for (const [kk, s] of Object.entries(sg)) ED.push({ key: kk, ed: T0 * s, m: k });
    machines.push({ k, Tsi: sI(k), Tso: sO(k), Twi: stmT ? i.Tf : Tw[k].i, Two: stmT ?? Tw[k].o, pe: m.pe, pc: m.pc, COP: m.COP, Qh: Qhk, Qe: Qek, W: Wk, T2: m.T2, Te: m.Te - TK, mr });
  });
  // parallel gas coolers: every branch leaves at Two, nothing is lost by mixing; in series no mixing at all
  const r: Result = { ok: true, warn: [], cyc: i.cyc, COP: i.Qh * 1e3 / Wt, Qh: i.Qh * 1e3, Qe, W: Wt, ms, mw, T2max: T2, circuits, hx, machines,
    ED, EDtot: ED.reduce((a, e) => a + e.ed, 0), ExSrc, ExSink, etaEx: ExSink / (Wt + ExSrc), T0: i.T0,
    pinchE: Math.min(...hx.filter(h => h.key.endsWith('.EVAP')).map(h => h.pinch)), pinchC: Math.min(...hx.filter(h => h.key.endsWith('.GC')).map(h => h.pinch)) };
  warnings(i, r, f); media(i, r);
  const sweepM = opts.map((op, k) => op ? { sweep: op.sweep, popt: op.p, limited: op.limited }
    : { sweep: sweepFixed(i, o, srcSink(i, sI(k), sO(k), Tw[k].i, Tw[k].o)), popt: null, limited: false });
  // a machine whose optimum lies at p max: the same warning as for one machine, with its number
  const lim = sweepM.map((m, k) => (m.limited ? k + 1 : 0)).filter(k => k);
  if (lim.length) r.warn.push('w.plimm:' + lim.join(', '));
  return { r, sweep: null, popt: null, limited: false, sweepM };
}

export { specName };
