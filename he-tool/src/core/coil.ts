// Tube-by-tube model of a fin-and-tube air coil.
//
// The coil has Nc identical circuits; each circuit serves a band of Nt/Nc tubes in every row and runs through the
// rows one after another (serpentine inside a row). Counter-cross flow: the fluid enters the row at the air
// outlet; parallel-cross flow: the row at the air inlet. Every tube is cut into nseg segments along its length.
// Each segment is a small cross-flow exchanger (air unmixed, tube fluid mixed) solved by ε-NTU:
//  dry surface   - temperature form;
//  wet surface   - enthalpy form of Braun, Klein & Mitchell (1989) (the saturated-air enthalpy at the fluid
//                  temperature as the driving potential, b = dh_sat/dT), with the wet fin efficiency of Threlkeld;
//                  the segment is taken wet when that gives more heat than the dry form (Braun et al.).
// Air leaving a row mixes within the band of its circuit at each position along the tube before it enters the
// next row. The row-to-row coupling is solved by repeated passes until the air temperatures settle.
// A segment in which the fluid crosses a phase boundary is split at the boundary.
import { areas, geomErrors, type CoilGeom, type CoilAreas } from './geom';
import { jf, schmidtPhi, finEff, surfEff, airDp } from './airside';
import { fBoilMix, hCondMix } from './glide';
import { getFluid, molarMass, type Fluid, type FState, type FluidSpec } from './fluid';
import { hSingle, hEvap, hCond, hSuper, dpdzTP, dpdzSP, momFlux, rhoCharge, type EvapCorr, type CondCorr, type NbFloor } from './refside';
import * as AIR from './air';

export type Kind = 'evap' | 'cond' | 'gc' | 'liq';
export type Target = { by: 'm' } | { by: 'sh'; v: number } | { by: 'sc'; v: number } | { by: 'tout'; v: number };

export interface CoilInput {
  geom: CoilGeom;
  air: { t: number; rh: number; /** volume flow at the inlet, m³/h */ V: number; p?: number };
  fluid: FluidSpec;
  kind: Kind;
  /** evaporator: dew temperature at the outlet, °C */ te?: number;
  /** evaporator inlet: quality, or the liquid temperature before the expansion valve (°C) at the given pressure */
  xIn?: number; tLiq?: number;
  /** condenser: dew (condensing) temperature at the inlet, °C; gas cooler / liquid coil: inlet pressure, Pa */
  tc?: number; pIn?: number;
  /** inlet temperature (condenser, gas cooler, liquid coil), °C */ tIn?: number;
  /** total mass flow of the tube fluid, kg/s (with target 'm'; the starting guess otherwise) */ m?: number;
  target: Target;
  arrangement: 'counter' | 'parallel';
  nseg?: number;
  /** fouling resistances, m²K/W (outside on Ao, inside on Ai) */ rfo?: number; rfi?: number;
  /** multipliers on the air-side and tube-side coefficients (calibration) */ kAir?: number; kRef?: number;
  /** in-tube correlations */ evapCorr?: EvapCorr; condCorr?: CondCorr;
}

export interface SegOut {
  Q: number; hOut: number; pOut: number; tAirOut: number; wAirOut: number; wet: boolean; hi: number; charge: number; dp: number;
}
export interface TubeRes {
  row: number; idx: number; tIn: number; tOut: number; xIn: number; xOut: number; pIn: number; pOut: number;
  Q: number; wetShare: number; tAirIn: number; tAirOut: number; hi: number;
}
export interface ProfilePt { l: number; T: number; x: number; p: number; tAir: number; hi: number; row: number }
export interface CoilResult {
  ok: boolean; err?: string; warn: string[];
  a: CoilAreas;
  m: number; Q: number; Qsens: number; Qlat: number; cond: number /* kg/h */;
  air: { mDry: number; vFace: number; vMax: number; G: number; Re: number; j: number; f: number; ho: number; etaF: number; eta0: number; dp: number;
    tIn: number; wIn: number; rhIn: number; tOut: number; wOut: number; rhOut: number; hIn: number; hOut: number; tDewIn: number };
  ref: { pIn: number; pOut: number; tIn: number; tOut: number; hIn: number; hOut: number; xIn: number; xOut: number;
    sh: number; sc: number; dp: number; G: number; hiMean: number; charge: number; tSatIn: number; tSatOut: number; glide: number; phOut: string };
  UA: number; wetShare: number; tubes: TubeRes[]; profile: ProfilePt[]; passes: number; evals: number;
}

const HFG = 2501e3;
/** hydrocarbons (the Cavallini condensation model uses C_T = 1.6 for them) */
const HC = new Set(['Propane', 'n-Butane', 'IsoButane', 'Propylene', 'Ethane', 'n-Pentane', 'Isopentane', 'Ethylene', 'Butene', 'Cyclopentane', 'Neopentane', 'Methane']);

interface Ctx {
  inp: CoilInput; g: CoilGeom; a: CoilAreas; F: Fluid; phi: number; ho: number; pAtm: number;
  nseg: number; mAseg: number; AoSeg: number; AiSeg: number; Lseg: number; Rw: number; Vseg: number;
  wet: boolean; eta0: number; order: [number, number][]; hc: boolean;
  /** highest inlet pressure that still makes an evaporator (saturation at the air inlet t); Infinity otherwise */
  pInMax: number;
  /** the coldest tube surface (°C) on which the air deposits moisture, for the frost warning */
  tsFrost: number;
  /** the nucleate-boiling floor of flow boiling (reduced pressure set per call) */
  nb: NbFloor;
}

/** heat exchanger effectiveness, cross flow with air unmixed (Ca) and tube fluid mixed (Cr) */
function effCross(NTUbase: number, Ca: number, Cr: number): { eps: number; Cmin: number } {
  // NTUbase = UA (W/K or kg/s in the enthalpy form)
  if (!isFinite(Cr) || Cr > 1e6 * Ca) { const N = NTUbase / Ca; return { eps: 1 - Math.exp(-N), Cmin: Ca }; }
  if (Ca < Cr) {
    const C = Ca / Cr, N = NTUbase / Ca;
    return { eps: (1 - Math.exp(-C * (1 - Math.exp(-N)))) / C, Cmin: Ca };
  }
  const C = Cr / Ca, N = NTUbase / Cr;
  return { eps: 1 - Math.exp(-(1 - Math.exp(-N * C)) / C), Cmin: Cr };
}

/** inside coefficient for the state st at the heat flux q (W/m², positive into the fluid) */
function hInside(c: Ctx, st: FState, G: number, q: number, tWallGuess: number): number {
  const D = c.a.Di, k = c.inp.kRef ?? 1;
  if (st.ph === 'tp') {
    const s = st.sat!;
    if (q >= 0) { c.nb.pr = st.p / c.F.pc; const he = hEvap(st.x, G, D, s, q, c.inp.evapCorr, c.nb); return k * he * fBoilMix(he, q, s); }
    const dT = isFinite(tWallGuess) ? st.T - tWallGuess : 3;
    const hc = hCond(st.x, G, D, s, st.p / c.F.pc, dT, c.inp.condCorr, c.hc);
    return k * (s.glide > 0.05 ? hCondMix(hc, hSingle(Math.max(G * st.x, 1e-3), D, s.muv, s.kv, s.cpv), st.x, s) : hc);
  }
  if (st.ph === 'sc' && isFinite(tWallGuess) && Math.abs(tWallGuess - st.T) > 0.05) {
    try { const w = c.F.propsPT(st.p, tWallGuess); return k * hSuper(G, D, st, w); } catch { /* fall back to bulk */ }
  }
  return k * hSingle(G, D, st.mu, st.k, st.cp, c.g.L);
}

/** one segment of area share frac (0…1] of a full segment */
function segment(c: Ctx, st: FState, m: number, tA: number, wA: number, frac: number): SegOut & { out: FState | null } {
  const G = m / (Math.PI * c.a.Di * c.a.Di / 4);
  const Ao = c.AoSeg * frac, Ai = c.AiSeg * frac, mA = c.mAseg * frac, L = c.Lseg * frac;
  const cpa = AIR.cpOf(wA), Ca = mA * cpa;
  const ho = c.ho;
  const Ro = 1 / (c.eta0 * ho * Ao) + (c.inp.rfo ?? 0) / Ao;
  const Rw = c.Rw / frac;
  const tR = st.T - 273.15;
  const tp = st.ph === 'tp';
  const canWet = c.wet && tR < tA;
  const tDewA = canWet ? AIR.tDew(wA, c.pAtm) : -1e9;
  const br = canWet ? AIR.bSat(tR, c.pAtm) : 0;
  let q = 0, hi = 0, Q = 0, Qprev = NaN, hOut = st.h, wet = false, tW = NaN, cpEff = st.cp, eta0w = 1;
  let outAtP: FState | null = null, hOutAtP = NaN;
  for (let it = 0; it < 5; it++) {
    hi = hInside(c, st, G, q, tW);
    const Ri = 1 / (hi * Ai) + (c.inp.rfi ?? 0) / Ai;
    const UAdry = 1 / (Ro + Rw + Ri);
    const Cr = tp ? Infinity : m * cpEff;
    const d = effCross(UAdry, Ca, Cr);
    const Qd = d.eps * d.Cmin * (tA - tR);
    Q = Qd; wet = false;
    if (canWet) {
      // wet surface, enthalpy potential (Braun et al. 1989)
      // the surface is wet where it is below the dew point of the air; Braun et al. take the whole segment as
      // wet when the wet analysis gives more heat than the dry one (then the coldest part is below the dew point)
      const ts = tR + (tA - tR) * (Rw + Ri) / (Ro + Rw + Ri);
      if (tR < tDewA) {
        const bw = AIR.bSat(ts, c.pAtm);
        const etaFw = finEff(ho, c.g, c.a.Dc, c.phi, bw / cpa);
        eta0w = surfEff(etaFw, c.a.finShare);
        const RoS = cpa / (eta0w * ho * Ao) + cpa * (c.inp.rfo ?? 0) / Ao;
        const RiS = br * (Rw + Ri);
        const CrS = tp ? Infinity : m * cpEff / br;
        const dw = effCross(1 / (RoS + RiS), mA, CrS);
        const Qw = dw.eps * dw.Cmin * (AIR.hOf(tA, wA) - AIR.hSat(tR, c.pAtm));
        if (Qw > Qd) { Q = Qw; wet = true; }
      }
    }
    hOut = st.h + Q / m;
    q = Q / Ai;
    if (canWet) {
      // the surface at the fin root (the coldest outer surface): frost where it is below 0 °C and below the dew point
      const tsR = tR + (tA - tR) * (Rw + 1 / (hi * Ai) + (c.inp.rfi ?? 0) / Ai) / (Ro + Rw + 1 / (hi * Ai) + (c.inp.rfi ?? 0) / Ai);
      if (tsR < tDewA && tsR < c.tsFrost) c.tsFrost = tsR;
    }
    tW = st.T + Q / (hi * Ai); // fluid heated (Q > 0): the wall is hotter than the fluid
    if (Math.abs(Q - Qprev) <= 1e-4 * Math.abs(Q) + 1e-3) break;
    Qprev = Q;
    if (!tp) {
      // the mean specific heat over the segment (matters near the pseudo-critical point)
      outAtP = safePh(c.F, st.p, hOut); hOutAtP = hOut;
      if (outAtP && Math.abs(outAtP.T - st.T) > 0.02 && outAtP.ph !== 'tp') {
        const cpN = Math.abs((hOut - st.h) / (outAtP.T - st.T));
        if (Math.abs(cpN - cpEff) < 0.003 * cpEff && st.ph !== 'sc') { cpEff = cpN; break; }
        cpEff = cpN;
      } else break;
      c.F.hint(st.T);
    } else if (it >= 2) break;
  }
  // air leaving the segment
  let tAo: number, wAo: number;
  if (!wet) { tAo = tA - Q / Ca; wAo = wA; }
  else {
    const hA = AIR.hOf(tA, wA), hAo = hA - Q / mA;
    const NTUo = eta0w * ho * Ao / (mA * cpa);
    const hsEff = hA - (hA - hAo) / (1 - Math.exp(-NTUo));
    const tsEff = AIR.tSatOfH(hsEff, c.pAtm);
    tAo = tsEff + (tA - tsEff) * Math.exp(-NTUo);
    wAo = (hAo - 1006 * tAo) / (HFG + 1860 * tAo);
    const ws = AIR.wSat(tAo, c.pAtm);
    if (wAo > ws) { wAo = ws; tAo = AIR.tOfHw(hAo, wAo); }
    if (wAo > wA) { wAo = wA; tAo = AIR.tOfHw(hAo, wAo); }
  }
  // pressure drop and charge, at the mean state
  let dp = 0, charge = 0;
  const outSt = outAtP && hOutAtP === hOut ? outAtP : safePh(c.F, st.p, hOut);
  if (tp || outSt?.ph === 'tp') {
    const s = st.sat ?? outSt!.sat!;
    const x1 = Math.min(Math.max(st.x, 0), 1), x2 = Math.min(Math.max(outSt ? outSt.x : x1, 0), 1);
    const xm = (x1 + x2) / 2;
    dp = dpdzTP(xm, G, c.a.Di, s) * L + G * G * (momFlux(x2, s) - momFlux(x1, s));
    charge = rhoCharge(xm, s) * c.Vseg * frac;
  } else {
    const rhoM = outSt ? 2 / (1 / st.rho + 1 / outSt.rho) : st.rho;
    const mid = { ...st, rho: rhoM };
    dp = dpdzSP(G, c.a.Di, mid) * L + (outSt ? G * G * (1 / outSt.rho - 1 / st.rho) : 0);
    charge = rhoM * c.Vseg * frac;
  }
  const pOut = st.p - dp;
  return { Q, hOut, pOut, tAirOut: tAo, wAirOut: wAo, wet, hi, charge, dp, out: outSt };
}
function safePh(F: Fluid, p: number, h: number): FState | null { try { return F.ph(p, h); } catch { return null; } }

/** phase boundaries crossed between h1 and h2 at p (enthalpies) */
function boundary(st: FState, h2: number): number | null {
  if (!st.sat || st.ph === 'sc' || st.ph === 'inc') return null;
  const { hl, hv } = st.sat;
  for (const hb of [hl, hv]) if ((st.h - hb) * (h2 - hb) < 0 && Math.abs(st.h - hb) > 1e-3) return hb;
  return null;
}

interface PassOut { tubesOut: { t: number[]; w: number[] }[]; tubes: TubeRes[]; profile: ProfilePt[]; Q: number; hOut: number; pOut: number; charge: number; wetQ: number; hiSum: number; hiN: number }

/** order of the tubes in one circuit: [row, position in the band] */
export function circuitOrder(g: CoilGeom, arr: 'counter' | 'parallel'): [number, number][] {
  const k = g.Nt / g.Nc, out: [number, number][] = [];
  for (let rr = 0; rr < g.Nr; rr++) {
    const r = arr === 'counter' ? g.Nr - 1 - rr : rr;
    for (let i = 0; i < k; i++) out.push([r, rr % 2 === 0 ? i : k - 1 - i]);
  }
  return out;
}

/** march the fluid through one circuit with the given air entering every row (per row: [position][segment]) */
export const STAT = { passes: 0, segs: 0 };
function pass(c: Ctx, m1: number, pIn: number, hIn: number, airIn: { t: number[]; w: number[] }[], keep: boolean): PassOut {
  const g = c.g, k = g.Nt / g.Nc, ns = c.nseg;
  const order = c.order;
  const tubesOut: { t: number[]; w: number[] }[] = Array.from({ length: g.Nr * k }, () => ({ t: new Array(ns).fill(0), w: new Array(ns).fill(0) }));
  const tubes: TubeRes[] = [], profile: ProfilePt[] = [];
  let p = pIn, h = hIn, Q = 0, charge = 0, wetQ = 0, hiSum = 0, hiN = 0, l = 0;
  STAT.passes++;
  let st = c.F.ph(p, h);
  for (let ti = 0; ti < order.length; ti++) {
    const r = order[ti][0];
    const dir = ti % 2 === 0 ? 1 : -1;
    const tr: TubeRes = { row: r, idx: ti, tIn: st.T - 273.15, tOut: 0, xIn: st.x, xOut: 0, pIn: p, pOut: 0, Q: 0, wetShare: 0, tAirIn: 0, tAirOut: 0, hi: 0 };
    let qT = 0, qW = 0, tai = 0, tao = 0, hiT = 0;
    for (let j = 0; j < ns; j++) {
      const s = dir > 0 ? j : ns - 1 - j;
      const tA = airIn[r].t[s], wA = airIn[r].w[s];
      STAT.segs++;
      let so = segment(c, st, m1, tA, wA, 1);
      let tAo = so.tAirOut, wAo = so.wAirOut, q = so.Q, ch = so.charge, wetQs = so.wet ? so.Q : 0, hiS = so.hi;
      const hb = boundary(st, so.hOut);
      if (hb !== null) {
        // split at the phase boundary: the share of the area to reach it, by linear interpolation of the heat
        const f1 = Math.min(0.999, Math.max(0.001, (hb - st.h) / (so.hOut - st.h)));
        const s1 = segment(c, st, m1, tA, wA, f1);
        const st2 = c.F.ph(s1.pOut, s1.hOut);
        const s2 = segment(c, st2, m1, tA, wA, 1 - f1);
        q = s1.Q + s2.Q; ch = s1.charge + s2.charge;
        so = s2;
        const hAo = AIR.hOf(s1.tAirOut, s1.wAirOut) * f1 + AIR.hOf(s2.tAirOut, s2.wAirOut) * (1 - f1);
        wAo = s1.wAirOut * f1 + s2.wAirOut * (1 - f1); tAo = AIR.tOfHw(hAo, wAo);
        wetQs = (s1.wet ? s1.Q : 0) + (s2.wet ? s2.Q : 0);
        hiS = s1.hi * f1 + s2.hi * (1 - f1);
      }
      h = so.hOut; p = so.pOut;
      if (!(p > 0)) throw new Error('err.dp');
      st = c.F.ph(p, h);
      tubesOut[ti].t[s] = tAo; tubesOut[ti].w[s] = wAo;
      qT += q; qW += wetQs; tai += tA; tao += tAo; hiT += hiS;
      charge += ch; Q += q; wetQ += wetQs; hiSum += hiS; hiN++;
      l += c.Lseg;
      if (keep) profile.push({ l, T: st.T - 273.15, x: st.x, p, tAir: tA, hi: hiS, row: r });
    }
    Object.assign(tr, { tOut: st.T - 273.15, xOut: st.x, pOut: p, Q: qT, wetShare: qT !== 0 ? qW / qT : 0, tAirIn: tai / ns, tAirOut: tao / ns, hi: hiT / ns });
    tubes.push(tr);
  }
  return { tubesOut, tubes, profile, Q, hOut: h, pOut: p, charge, wetQ, hiSum, hiN };
}

/** air entering each row from the tubes of the previous row (band average at each position) */
function airField(c: Ctx, po: PassOut | null): { t: number[]; w: number[] }[] {
  const g = c.g, ns = c.nseg, k = g.Nt / g.Nc, inp = c.inp;
  const wIn = AIR.wOf(inp.air.t, inp.air.rh, c.pAtm);
  const rows: { t: number[]; w: number[] }[] = [];
  const order = c.order;
  for (let r = 0; r < g.Nr; r++) {
    if (r === 0 || !po) { rows.push({ t: new Array(ns).fill(inp.air.t), w: new Array(ns).fill(wIn) }); continue; }
    const t: number[] = [], w: number[] = [];
    for (let s = 0; s < ns; s++) {
      let hs = 0, ws = 0;
      order.forEach(([rr], ti) => { if (rr === r - 1) { hs += AIR.hOf(po.tubesOut[ti].t[s], po.tubesOut[ti].w[s]); ws += po.tubesOut[ti].w[s]; } });
      hs /= k; ws /= k;
      w.push(ws); t.push(AIR.tOfHw(hs, ws));
    }
    rows.push({ t, w });
  }
  return rows;
}

interface Solve1 { po: PassOut; pIn: number; passes: number; air: { t: number[]; w: number[] }[]; dp: number; conv: boolean }

/** one coil solution at the circuit flow m1 and the inlet enthalpy hIn; pIn fixed, or found from pOut. The
 *  row-to-row air coupling and the inlet pressure are updated together, pass after pass. With pOut given, pIn is
 *  the root of g(pIn) = pOut(pIn) − pOut, by secant steps kept inside the bracket found so far (direct substitution
 *  pIn = pOut + Δp(pIn) diverges when Δp grows fast as the pressure falls: long circuits, low te). A pass that fails
 *  (the pressure runs out) counts as pIn too low. conv = false when the passes did not settle. */
function solveAt(c: Ctx, m1: number, hIn: number, pFix: { pIn?: number; pOut?: number }, warm?: { air: { t: number[]; w: number[] }[]; dp: number }, keep = false): Solve1 {
  let air = warm?.air ?? airField(c, null);
  let dpRef = warm?.dp ?? 0;
  const pOutT = pFix.pOut;
  let pIn = pFix.pIn ?? pOutT! + dpRef;
  let po: PassOut | null = null, passes = 0, prevMov = Infinity, conv = false, lastD = NaN, lastG = NaN, dQ = NaN, qPrev = NaN;
  let lo = pOutT ?? 0, hi = Infinity, pPrev = NaN, gPrev = NaN, failed: unknown = null;
  const relax = c.g.Nr > 1 && c.inp.arrangement === 'counter';
  for (let it = 0; it < 150; it++) {
    passes++;
    let pr: PassOut;
    try { pr = pass(c, m1, pIn, hIn, air, false); } catch (e) {
      if (pOutT === undefined) throw e;
      // the refrigerant ran out of pressure: a higher inlet pressure
      failed = e; lo = Math.max(lo, pIn); pPrev = NaN;
      if (pIn >= c.pInMax * 0.999) throw new Error('err.dp');
      pIn = isFinite(hi) ? (lo + hi) / 2 : Math.min(pIn + Math.max(pIn - pOutT, 0.05 * pOutT) * 2, c.pInMax);
      if (pIn > 40 * pOutT) throw e;
      continue;
    }
    po = pr; failed = null;
    const nxt = airField(c, po);
    let d = 0;
    for (let r = 1; r < nxt.length; r++) for (let s = 0; s < c.nseg; s++) d = Math.max(d, Math.abs(nxt[r].t[s] - air[r].t[s]));
    let dpMov = 0;
    if (pOutT !== undefined) {
      const gNow = po.pOut - pOutT;
      dpRef = pIn - po.pOut;
      if (gNow > 0) hi = Math.min(hi, pIn); else lo = Math.max(lo, pIn);
      let pNew = pOutT + dpRef;                                   // substitution
      if (isFinite(gPrev) && gNow !== gPrev && pIn !== pPrev) {    // secant
        const sl = (gNow - gPrev) / (pIn - pPrev);
        if (sl > 0) pNew = pIn - gNow / sl;
      }
      if (isFinite(hi) && (pNew <= lo || pNew >= hi)) pNew = (lo + hi) / 2;
      else if (pNew <= lo) pNew = lo + (pIn - lo) / 2 + 1;
      // even the highest inlet pressure of an evaporator does not push the flow through
      if (gNow < 0 && pIn >= c.pInMax * 0.999) throw new Error('err.dp');
      pNew = Math.min(pNew, c.pInMax);
      dpMov = Math.abs(gNow);
      pPrev = pIn; gPrev = gNow;
      if (dpMov >= 30) pIn = pNew;
      // the bracket moves with the air field: widen it again when it has closed on a stale root
      if (isFinite(hi) && hi - lo < 1) { lo = pOutT; hi = Infinity; }
    }
    // relaxation when the passes oscillate (strong coupling in counter flow)
    const mov = d;
    const w = relax && it > 3 && mov > 0.7 * prevMov ? 0.6 : 1;
    prevMov = mov;
    if (w < 1) for (let r = 1; r < nxt.length; r++) for (let s = 0; s < c.nseg; s++) { nxt[r].t[s] = w * nxt[r].t[s] + (1 - w) * air[r].t[s]; nxt[r].w[s] = w * nxt[r].w[s] + (1 - w) * air[r].w[s]; }
    air = nxt;
    lastD = d; lastG = dpMov; dQ = Math.abs(po.Q - qPrev) / Math.max(1e-9, Math.abs(po.Q)); qPrev = po.Q;
    if ((d < 2e-3 || c.g.Nr === 1) && dpMov < 30) { conv = true; break; }
  }
  // segments switching between wet and dry, or between phases, leave the counterflow air field in a small limit
  // cycle: settled enough when it moves by under half a kelvin and the duty by under 0.1 %
  if (!conv && !failed && lastD < 0.5 && dQ < 1e-3 && lastG < 300) conv = true;
  // the outlet pressure can jump with the inlet pressure (a segment changing phase): the bracket has closed on the
  // jump, and the outlet is within 1 % of its pressure
  if (!conv && !failed && pOutT !== undefined && isFinite(hi) && hi - lo < 1e-3 * pIn && lastG < 0.01 * pOutT && lastD < 0.5 && dQ < 1e-3) conv = true;
  if (!po) throw failed ?? new Error('err.dp');
  if (keep) po = pass(c, m1, pIn, hIn, air, true);
  return { po, pIn, passes, air, dp: dpRef, conv };
}

export function solveCoil(inp: CoilInput): CoilResult {
  const g = inp.geom, a = areas(g);
  const warn: string[] = [];
  const empty = (err: string): CoilResult => ({ ok: false, err, warn, a, m: 0, Q: 0, Qsens: 0, Qlat: 0, cond: 0, air: {} as CoilResult['air'], ref: {} as CoilResult['ref'], UA: 0, wetShare: 0, tubes: [], profile: [], passes: 0, evals: 0 });
  const ge = geomErrors(g);
  if (ge.length) return empty(ge[0]);
  const pAtm = inp.air.p ?? AIR.P_ATM;
  let F: Fluid;
  try { F = getFluid(inp.fluid); } catch { return empty('err.fluid'); }
  if (F.mix) {
    if (inp.kind === 'gc') return empty('err.mixgc');
    if (F.mix.est) warn.push('w.bipest');
    const tLow = Math.min(inp.te ?? 99, inp.tc ?? 99) + 273.15;
    if (F.mix.f.some(f => f.spec.name === 'CarbonDioxide') && tLow < 225) return empty('err.mixlow');
  }
  if (F.incomp && inp.kind === 'liq') {
    const lo = F.tFreeze() - 273.15, hi = F.A.Tmax() - 273.15;
    if (inp.tIn! < lo || inp.tIn! > hi) return empty('err.liqT:' + lo.toFixed(1) + ' … ' + hi.toFixed(1));
    if (inp.air.t < lo) warn.push('w.liqFreeze:' + lo.toFixed(1));
  }
  if (inp.kind === 'liq' && inp.fluid.name === 'Water' && inp.air.t < 0.5) warn.push('w.liqFreeze:0');
  try {
    // air side
    const wIn = AIR.wOf(inp.air.t, inp.air.rh, pAtm);
    const mDry = inp.air.V / 3600 / AIR.vOf(inp.air.t, wIn, pAtm);
    const mTot = mDry * (1 + wIn);
    const nseg = Math.max(1, Math.min(40, Math.round(inp.nseg ?? 8)));
    const tubesPerCirc = g.Nr * g.Nt / g.Nc;
    const Gmax = mTot / a.Ac;
    const mkCtx = (tMean: number): Ctx => {
      const mu = AIR.muAir(tMean), kA = AIR.kAir(tMean), cpa = AIR.cpOf(wIn);
      const Re = Gmax * a.Dc / mu;
      const J = jf(Re, g, a);
      const ho = J.j * Gmax * cpa / Math.pow(mu * cpa / kA, 2 / 3) * (inp.kAir ?? 1);
      const phi = schmidtPhi(g, a.Dc);
      return {
        eta0: surfEff(finEff(ho, g, a.Dc, phi), a.finShare), order: circuitOrder(g, inp.arrangement), hc: HC.has(inp.fluid.name),
        inp, g, a, F, phi, ho, pAtm, nseg, mAseg: mDry / g.Nt / nseg,
        AoSeg: a.Ao / a.tubes / nseg, AiSeg: a.Ai / a.tubes / nseg, Lseg: g.L / nseg,
        Rw: Math.log(g.Do / a.Di) / (2 * Math.PI * g.kTube * g.L / nseg), Vseg: a.Vi / a.tubes / nseg,
        wet: inp.kind === 'evap' || inp.kind === 'liq', pInMax, tsFrost: Infinity, nb: { pr: 0, M: molarMass(F) },
      };
    };
    let pInMax = Infinity;
    if (inp.kind === 'evap') { try { pInMax = F.pSat(Math.min(inp.air.t + 273.15, F.Tc - 1), 1); } catch { /* none */ } }
    let c = mkCtx(inp.air.t);
    // fluid inlet
    let hIn: number, pFix: { pIn?: number; pOut?: number };
    const K = 273.15;
    if (inp.kind === 'evap') {
      if (!(inp.te !== undefined && inp.te + K < F.Tc)) return empty('err.te');
      const pOut = F.pSat(inp.te + K, 1);
      if (F.mix && pOut > F.pMixMax) return empty('err.mixcrit');
      pFix = { pOut };
      const s = F.sat(pOut);
      if (inp.tLiq !== undefined) {
        // liquid before the valve: only below the critical point (CO2 at 40 °C is not a liquid)
        if (!(inp.tLiq + K < F.Tc - 0.5)) return empty('err.tliqcrit:' + (F.Tc - K - 0.5).toFixed(1));
        const pl = F.pSat(inp.tLiq + K, 0); hIn = F.sat(pl).hl;
      }
      else hIn = s.hl + (inp.xIn ?? 0.2) * (s.hv - s.hl);
      if (!(hIn < s.hv)) return empty('err.evin');
    } else if (inp.kind === 'cond') {
      if (!(inp.tc !== undefined && inp.tc + K < F.Tc)) return empty('err.tc');
      const pIn = F.pSat(inp.tc + K, 1);
      if (F.mix && pIn > F.pMixMax) return empty('err.mixcrit');
      pFix = { pIn };
      const s = F.sat(pIn);
      if (!(inp.tIn !== undefined && inp.tIn + K > s.Tv)) return empty('err.cdin');
      hIn = F.hPT(pIn, inp.tIn + K + 1e-6);
    } else {
      if (!(inp.pIn! > 0 && inp.tIn !== undefined)) return empty('err.in');
      pFix = { pIn: inp.pIn };
      if (inp.kind === 'gc' && !(inp.pIn! > F.pc)) warn.push('w.gcsub');
      hIn = F.hPT(inp.pIn!, inp.tIn + K);
    }
    // target outlet enthalpy at the outlet pressure
    const hTarget = (pOut: number): number => {
      const t = inp.target;
      if (t.by === 'sh') { const s = F.sat(pOut); return F.hPT(pOut, s.Tv + Math.max(0.05, t.v)); }
      if (t.by === 'sc') { const s = F.sat(pOut); return F.hPT(pOut, s.Tl - Math.max(0.05, t.v)); }
      if (t.by === 'tout') return F.hPT(pOut, t.v + K);
      return NaN;
    };
    let evals = 0;
    let warm: { air: { t: number[]; w: number[] }[]; dp: number } | undefined;
    let tMean = inp.air.t;
    const run = (mTotF: number): Solve1 => {
      evals++;
      let r = solveAt(c, mTotF / g.Nc, hIn, pFix, warm);
      warm = { air: r.air, dp: r.dp };
      // the air-side coefficient at the mean air temperature
      const tm = (inp.air.t + mixOut(c, r).t) / 2;
      if (Math.abs(tm - tMean) > 0.3) { tMean = tm; c = mkCtx(tm); r = solveAt(c, mTotF / g.Nc, hIn, pFix, warm); warm = { air: r.air, dp: r.dp }; }
      return r;
    };
    let m: number, sol: Solve1;
    // a target beyond the air temperature cannot be reached by any coil: say so with the limit
    {
      const v = 'v' in inp.target ? inp.target.v : NaN, tA = inp.air.t, f1 = (x: number) => x.toFixed(1);
      if (inp.target.by === 'sh' && inp.kind === 'evap' && inp.te! + v >= tA) return empty('err.shmax:' + f1(tA - inp.te!));
      if (inp.target.by === 'sc' && inp.kind === 'cond' && inp.tc! - v <= tA) return empty('err.scmax:' + f1(inp.tc! - tA));
      if (inp.target.by === 'tout' && inp.kind === 'evap' && v <= inp.te!) return empty('err.toutte:' + f1(inp.te!));
      if (inp.target.by === 'tout') {
        const heat = inp.kind === 'liq' ? inp.tIn! < tA : inp.kind === 'evap';
        if (heat ? v >= tA : v <= tA) return empty((heat ? 'err.toutmax:' : 'err.toutmin:') + f1(tA));
      }
    }
    if (inp.target.by === 'm') {
      if (!(inp.m! > 0)) return empty('err.m');
      m = inp.m!;
      sol = run(m);
      if (!sol.conv) return empty('err.conv');
    } else {
      // outlet enthalpy falls (evaporator) or rises (condenser, cooler) monotonically with the flow: bracket
      // the flow in log scale, then regula falsi (Illinois)
      const sign = inp.kind === 'evap' || (inp.kind === 'liq' && inp.tIn! < inp.air.t) ? 1 : -1;
      // f falls with the flow; a flow that cannot be solved (pressure runs out, flash fails) counts as too much flow
      const FAIL = -1e9;
      let lastErr = '';
      const resid = (mm: number): { r: Solve1 | null; f: number } => {
        try { const r = run(mm); if (!r.conv) { lastErr = 'err.conv'; return { r, f: FAIL }; } return { r, f: sign * (r.po.hOut - hTarget(r.po.pOut)) }; }
        catch (e) { lastErr = String((e as Error)?.message ?? e); warm = undefined; return { r: null, f: FAIL }; }
      };
      const tA = inp.air.t, Ca = mDry * AIR.cpOf(wIn);
      const tR = inp.kind === 'evap' ? inp.te! : inp.kind === 'cond' ? inp.tc! : inp.tIn!;
      const qGuess = 0.6 * Ca * Math.abs(tA - tR);
      let dhGuess = Math.abs(hTarget(pFix.pIn ?? pFix.pOut!) - hIn);
      if (!(dhGuess > 1)) dhGuess = 1e5;
      let m1 = inp.m && inp.m > 0 ? inp.m : qGuess / dhGuess;
      let r1 = resid(m1);
      let m2 = r1.f > 0 ? m1 * 2 : m1 / 2;
      let r2 = resid(m2);
      for (let k = 0; k < 40 && r1.f * r2.f > 0; k++) {
        if (r2.f !== FAIL && (r1.f === FAIL || Math.abs(r2.f) < Math.abs(r1.f))) { m1 = m2; r1 = r2; }
        m2 = r1.f > 0 ? m1 * 2 : m1 / 2;
        r2 = resid(m2);
      }
      if (r1.f * r2.f > 0) return empty(r1.f === FAIL && r2.f === FAIL ? (lastErr.startsWith('err.') ? lastErr : 'err.calc:' + lastErr) : 'err.target');
      let side = 0;
      let best = r1.f !== FAIL && (r2.f === FAIL || Math.abs(r1.f) < Math.abs(r2.f)) ? { m: m1, r: r1 } : { m: m2, r: r2 };
      for (let k = 0; k < 60; k++) {
        const lm1 = Math.log(m1), lm2 = Math.log(m2);
        let lm = lm2 - r2.f * (lm2 - lm1) / (r2.f - r1.f);
        // an end that failed has no slope: bisect; also when the secant lands next to an end
        const lo = Math.min(lm1, lm2), w = Math.abs(lm2 - lm1);
        if (r1.f === FAIL || r2.f === FAIL || !(lm > lo + 0.02 * w && lm < lo + 0.98 * w)) { lm = (lm1 + lm2) / 2; side = 0; }
        const mm = Math.exp(lm);
        const rr = resid(mm);
        if (rr.f !== FAIL && (best.r.f === FAIL || Math.abs(rr.f) < Math.abs(best.r.f))) best = { m: mm, r: rr };
        if ((rr.f !== FAIL && Math.abs(rr.f) < 20) || w < 1e-7) break;
        if (rr.f * r2.f < 0) { m1 = m2; r1 = r2; side = 0; } else { if (side === -1 && r1.f !== FAIL) r1 = { ...r1, f: r1.f / 2 }; side = -1; }
        m2 = mm; r2 = rr;
      }
      if (best.r.f === FAIL || !best.r.r) return empty(lastErr.startsWith('err.') ? lastErr : 'err.calc:' + lastErr);
      // the target lies beyond flows that cannot be solved, or was not reached
      const tolH = Math.max(300, 0.003 * dhGuess);
      if (Math.abs(best.r.f) > tolH) return empty(best.r.f > 0 && lastErr ? (lastErr.startsWith('err.') ? lastErr : 'err.calc:' + lastErr) : 'err.target');
      m = best.m; sol = best.r.r!;
      // the air properties for the air-side coefficient at the mean air temperature, then a final solution
    }
    // final pass with the profile kept
    c.tsFrost = Infinity; c.nb.hit = false;
    sol = solveAt(c, m / g.Nc, hIn, pFix, { air: sol.air, dp: sol.dp }, true);
    if (!sol.conv) return empty('err.conv');
    const po = sol.po;
    const out = mixOut(c, sol);
    const stIn = F.ph(sol.pIn, hIn), stOut = F.ph(po.pOut, po.hOut);
    const Q = po.Q * g.Nc;
    const cond = mDry * Math.max(0, wIn - out.w);
    const Qlat = cond * HFG;
    // air-side numbers for the report
    const muA = AIR.muAir((inp.air.t + out.t) / 2), Re = Gmax * a.Dc / muA;
    const J = jf(Re, g, a);
    for (const k of J.warn) warn.push('w.range.' + k);
    const etaF = finEff(c.ho, g, a.Dc, c.phi), eta0 = surfEff(etaF, a.finShare);
    const rhoIn = AIR.rhoOf(inp.air.t, wIn, pAtm), rhoOut = AIR.rhoOf(out.t, out.w, pAtm);
    const dpAir = airDp(Gmax, J.f, a, rhoIn, rhoOut);
    const sIn = stIn.sat, sOut = stOut.sat;
    const sh = sOut && stOut.ph === 'v' ? stOut.T - sOut.Tv : NaN;
    const sc = sOut && stOut.ph === 'l' ? sOut.Tl - stOut.T : NaN;
    const hiMean = po.hiSum / po.hiN;
    const UA = 1 / (1 / (eta0 * c.ho * a.Ao) + 1 / (hiMean * a.Ai) + Math.log(g.Do / a.Di) / (2 * Math.PI * g.kTube * g.L * a.tubes));
    // an evaporator whose inlet pressure had to rise above the air temperature to push the flow through: no
    // evaporator any more (the refrigerant heats the air at the inlet)
    if (inp.kind === 'evap' && sIn && sIn.Tl - K > inp.air.t) return empty('err.dp');
    if (inp.kind === 'evap' && stOut.ph === 'tp') warn.push('w.evwet');
    if (inp.kind === 'cond' && stOut.ph !== 'l') warn.push('w.cdnosc');
    if (po.pOut <= 0 || stOut.T < 100) warn.push('w.dp');
    if (c.nb.hit) warn.push('w.nbfloor');
    if ((inp.kind === 'evap' || inp.kind === 'liq') && (out.t < 0.5 || c.tsFrost < 0)) warn.push('w.frost');
    const vFace = inp.air.V / 3600 / a.Afr;
    void tubesPerCirc;
    return {
      ok: true, warn, a, m, Q, Qsens: Q - Qlat, Qlat, cond: cond * 3600,
      air: { mDry, vFace, vMax: Gmax / rhoIn, G: Gmax, Re, j: J.j, f: J.f, ho: c.ho, etaF, eta0, dp: dpAir,
        tIn: inp.air.t, wIn, rhIn: inp.air.rh, tOut: out.t, wOut: out.w, rhOut: AIR.rhOf(out.t, out.w, pAtm),
        hIn: AIR.hOf(inp.air.t, wIn), hOut: AIR.hOf(out.t, out.w), tDewIn: AIR.tDew(wIn, pAtm) },
      ref: { pIn: sol.pIn, pOut: po.pOut, tIn: stIn.T - K, tOut: stOut.T - K, hIn, hOut: po.hOut, xIn: stIn.x, xOut: stOut.x,
        sh, sc, dp: sol.pIn - po.pOut, G: m / g.Nc / (Math.PI * a.Di * a.Di / 4), hiMean, charge: po.charge * g.Nc,
        tSatIn: sIn ? (inp.kind === 'cond' ? sIn.Tv : sIn.Tl) - K : NaN, tSatOut: sOut ? (inp.kind === 'evap' ? sOut.Tv : sOut.Tl) - K : NaN, glide: (inp.kind === 'evap' ? sOut : sIn)?.glide ?? 0, phOut: stOut.ph },
      UA, wetShare: po.Q !== 0 ? po.wetQ / po.Q : 0, tubes: po.tubes, profile: po.profile, passes: sol.passes, evals,
    };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // a liquid cooled by air below its freezing point: CoolProp refuses the state
    if (inp.kind === 'liq' && /freezing point|below the minimum|is not a valid number/i.test(msg)) {
      const lo = F.incomp ? F.tFreeze() - 273.15 : 0;
      if (inp.air.t < lo + 1) return empty('err.liqFrz:' + lo.toFixed(1));
    }
    return empty(msg.startsWith('err.') ? msg : 'err.calc: ' + msg);
  }
}

/** mixed air leaving the last row */
function mixOut(c: Ctx, s: Solve1): { t: number; w: number } {
  const g = c.g, order = circuitOrder(g, c.inp.arrangement);
  let hs = 0, ws = 0, n = 0;
  order.forEach(([r], ti) => { if (r === g.Nr - 1) for (let k = 0; k < c.nseg; k++) { hs += AIR.hOf(s.po.tubesOut[ti].t[k], s.po.tubesOut[ti].w[k]); ws += s.po.tubesOut[ti].w[k]; n++; } });
  hs /= n; ws /= n;
  return { t: AIR.tOfHw(hs, ws), w: ws };
}
