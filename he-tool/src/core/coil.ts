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
import { jf, schmidtPhi, finEff, surfEff, airDp, DC_WANG, type AirCorr } from './airside';
import { smallMisfit } from './airsmall';
import { flowRoot, errCode, errText, FAIL, type Trial } from './flow';
import { fBoilMix, hCondMix } from './glide';
import { getFluid, molarMass, type Fluid, type FState, type FluidSpec } from './fluid';
import { hSingle, hEvap, hCond, hSuper, dpdzTP, dpdzSP, momFlux, rhoCharge, type EvapCorr, type CondCorr, type NbFloor,
  hMicroSingle, hEvapMicro, hCondMicro, dpMicro, microRange, microGeomRange, type MicroTube } from './refside';
import * as AIR from './air';

export type Kind = 'evap' | 'cond' | 'gc' | 'liq';
/** outlet target; 'x': evaporator outlet quality (no superheat; enthalpy quality hl + x(hv − hl) at the outlet p) */
export type Target = { by: 'm' } | { by: 'sh'; v: number } | { by: 'sc'; v: number } | { by: 'tout'; v: number } | { by: 'x'; v: number };

export interface CoilInput {
  geom: CoilGeom;
  air: { t: number; rh: number; /** volume flow at the inlet, m³/h */ V: number; p?: number };
  fluid: FluidSpec;
  kind: Kind;
  /** evaporator: dew temperature at the outlet, °C */ te?: number;
  /** evaporator inlet: quality, or the liquid temperature before the expansion valve (°C) at the given pressure */
  xIn?: number; tLiq?: number; /** evaporator: liquid enthalpy before the valve, J/kg (overrides tLiq) */ hLiq?: number;
  /** condenser: dew (condensing) temperature at the inlet, °C; gas cooler / liquid coil: inlet pressure, Pa */
  tc?: number; pIn?: number;
  /** inlet temperature (condenser, gas cooler, liquid coil), °C */ tIn?: number;
  /** total mass flow of the tube fluid, kg/s (with target 'm'; the starting guess otherwise) */ m?: number;
  target: Target;
  arrangement: 'counter' | 'parallel';
  /** the same circuit run backwards (a reversed duty): the tube order is the reverse of the order for the other
   *  arrangement (differs from the plain order of this arrangement when interlaced) */ revOrder?: boolean;
  /** circuiting: 0 = by rows; w ≥ 2 = interlaced through groups of w rows */ weave?: number;
  /** tubes of the whole coil that carry no refrigerant (a glycol defrost circuit), spread evenly between the
   *  refrigerant tubes: the same number in every circuit band; in the cooling run they pass their air unchanged */
  idle?: number;
  /** "k to 1" circuiting: every circuit of the geometry (Nc) is a group fed by k inlet branches; each branch runs
   *  n1 tubes (the first k·n1 tubes of the circuit order, taken in turn), then the branches merge and the rest of
   *  the tubes carry the whole group flow */
  merge?: { k: number; n1: number };
  nseg?: number;
  /** fouling resistances, m²K/W (outside on Ao, inside on Ai) */ rfo?: number; rfi?: number;
  /** multipliers on the air-side and tube-side coefficients (calibration) */ kAir?: number; kRef?: number;
  /** in-tube correlations */ evapCorr?: EvapCorr; condCorr?: CondCorr;
  /** frost layer per row in the air direction (0 = air inlet row): thickness, m, and conductivity, W/(m·K) */
  frost?: { delta: number[]; k: number[] };
}

export interface SegOut {
  Q: number; hOut: number; pOut: number; tAirOut: number; wAirOut: number; wet: boolean; hi: number; charge: number; dp: number;
  /** heat of the frost deposit (fusion and cooling of the ice), part of Q, not in the air enthalpy change */ fus?: number;
}
export interface TubeRes {
  row: number; idx: number; tIn: number; tOut: number; xIn: number; xOut: number; pIn: number; pOut: number;
  Q: number; wetShare: number; tAirIn: number; tAirOut: number; hi: number;
}
export interface ProfilePt { l: number; T: number; x: number; p: number; tAir: number; hi: number; row: number }
export interface CoilResult {
  ok: boolean; err?: string; warn: string[];
  a: CoilAreas;
  m: number; Q: number; Qsens: number; Qlat: number; /** heat of the frost deposit in Q (not in the air enthalpy change), W */ Qfus?: number; cond: number /* kg/h */;
  air: { mDry: number; vFace: number; vMax: number; G: number; Re: number; j: number; f: number; ho: number; etaF: number; eta0: number; dp: number; corr: AirCorr;
    tIn: number; wIn: number; rhIn: number; tOut: number; wOut: number; rhOut: number; hIn: number; hOut: number; tDewIn: number };
  ref: { pIn: number; pOut: number; tIn: number; tOut: number; hIn: number; hOut: number; xIn: number; xOut: number;
    sh: number; sc: number; dp: number; G: number; hiMean: number; charge: number; tSatIn: number; tSatOut: number; glide: number; phOut: string };
  UA: number; wetShare: number; tubes: TubeRes[]; profile: ProfilePt[]; passes: number; evals: number;
  /** per row in the air direction: frost deposition, kg/s (whole coil), its mean frost-surface and wall temperatures, °C */
  frostRows?: { dm: number; tFs: number; tWall: number }[];
}

const HFG = 2501e3;
/** hydrocarbons (the Cavallini condensation model uses C_T = 1.6 for them) */
const HC = new Set(['Propane', 'n-Butane', 'IsoButane', 'Propylene', 'Ethane', 'n-Pentane', 'Isopentane', 'Ethylene', 'Butene', 'Cyclopentane', 'Neopentane', 'Methane']);

interface Ctx {
  inp: CoilInput; g: CoilGeom; a: CoilAreas; F: Fluid; phi: number; ho: number; pAtm: number;
  nseg: number; mAseg: number; AoSeg: number; AiSeg: number; Lseg: number; Rw: number; Vseg: number;
  wet: boolean; eta0: number; order: [number, number][]; hc: boolean;
  /** idle (glycol) tubes per row of one circuit band */ idleRow: number[];
  /** highest inlet pressure that still makes an evaporator (saturation at the air inlet t); Infinity otherwise */
  pInMax: number;
  /** the coldest tube surface (°C) on which the air deposits moisture, for the frost warning */
  tsFrost: number;
  /** the nucleate-boiling floor of flow boiling (reduced pressure set per call) */
  nb: NbFloor;
  /** per row in the air direction: air-side coefficient, surface effectiveness, frost resistance (m²K/W on Ao) */
  hoR: number[]; eta0R: number[]; rfR: number[];
  /** micro-fin tube (undefined: smooth) and the parameters met outside the data of its correlations */
  mt?: MicroTube; mtOut: Set<string>;
  /** the row of the segment being solved */
  row: number;
  /** frost deposition per row, filled in the final pass: kg/s for one circuit, Σ tFs·dm, Σ tWall·dm */
  frostAcc: { dm: number[]; tFs: number[]; tW: number[] } | null;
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
  if (c.mt) {
    const t = c.mt, Gn = G * c.a.Aci / (Math.PI * D * D / 4);
    if (st.ph === 'tp') {
      const s = st.sat!, single = (g: number) => hMicroSingle(g, t, s.muv, s.kv, s.cpv);
      for (const v of microRange(q >= 0 ? 'b' : 'c', G, t, s, c.F.pc)) c.mtOut.add(v);
      if (q >= 0) return k * hEvapMicro(st.x, G, Gn, t, s, q, c.F.pc);
      const hc = hCondMicro(st.x, G, isFinite(tWallGuess) ? st.T - tWallGuess : 3, t, s, c.F.pc);
      return k * (s.glide > 0.05 ? hCondMix(hc, single(Math.max(Gn * st.x, 1e-3)), st.x, s) : hc);
    }
    if (st.ph === 'sc' && isFinite(tWallGuess) && Math.abs(tWallGuess - st.T) > 0.05) {
      try { const w = c.F.propsPT(st.p, tWallGuess); return k * hSuper(Gn, D, st, w) * hMicroSingle(Gn, t, st.mu, st.k, st.cp) / hSingle(Gn, D, st.mu, st.k, st.cp); } catch { /* bulk */ }
    }
    return k * hMicroSingle(Gn, t, st.mu, st.k, st.cp);
  }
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

const L_ICE = 333.5e3, C_ICE = 2050;
/** one segment of area share frac (0…1] of a full segment */
function segment(c: Ctx, st: FState, m: number, tA: number, wA: number, frac: number): SegOut & { out: FState | null; tWall: number; tFs: number } {
  const G = m / c.a.Aci;
  const Ao = c.AoSeg * frac, Ai = c.AiSeg * frac, mA = c.mAseg * frac, L = c.Lseg * frac;
  const cpa = AIR.cpOf(wA), Ca = mA * cpa;
  const ho = c.hoR[c.row], Rf = c.rfR[c.row] / Ao;
  // the frost layer covers fins and tubes: its resistance acts through the surface efficiency, (1/h + rf)/(η0·Ao)
  const Ro = 1 / (c.eta0R[c.row] * ho * Ao) + (c.inp.rfo ?? 0) / Ao + Rf / c.eta0R[c.row];
  const Rw = c.Rw / frac;
  const tR = st.T - 273.15;
  const tp = st.ph === 'tp';
  const canWet = c.wet && tR < tA;
  const tDewA = canWet ? AIR.tDew(wA, c.pAtm) : -1e9;
  const br = canWet ? AIR.bSat(tR, c.pAtm) : 0;
  let q = 0, hi = 0, Q = 0, Qprev = NaN, hOut = st.h, wet = false, tW = NaN, cpEff = st.cp, eta0w = 1;
  let outAtP: FState | null = null, hOutAtP = NaN, tWall = NaN, tFs = NaN;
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
      const ts = tR + (tA - tR) * (Rw + Ri + Rf) / (Ro + Rw + Ri);
      if (tR < tDewA) {
        const bw = AIR.bSat(ts, c.pAtm);
        const etaFw = finEff(Rf > 0 ? 1 / (1 / ho + Rf * Ao) : ho, c.g, c.a.Dc, c.phi, bw / cpa);
        eta0w = surfEff(etaFw, c.a.finShare);
        // a frost layer lies between the wall and the saturated frost surface: an inner resistance (× b)
        const RoS = cpa / (eta0w * ho * Ao) + cpa * (c.inp.rfo ?? 0) / Ao;
        const RiS = br * (Rw + Ri + Rf);
        const CrS = tp ? Infinity : m * cpEff / br;
        const dw = effCross(1 / (RoS + RiS), mA, CrS);
        const Qw = dw.eps * dw.Cmin * (AIR.hOf(tA, wA) - AIR.hSat(tR, c.pAtm));
        if (Qw > Qd) { Q = Qw; wet = true; }
      }
    }
    hOut = st.h + Q / m;
    q = Q / Ai;
    if (canWet) {
      // the surface at the fin root (the coldest outer surface): frost where it is below 0 °C and below the dew point;
      // with a frost layer, its surface (towards the air) is warmer by the drop across the layer
      const Rin = Rw + 1 / (hi * Ai) + (c.inp.rfi ?? 0) / Ai, Rt = Ro + Rin;
      tWall = tR + (tA - tR) * Rin / Rt;
      tFs = tR + (tA - tR) * (Rin + Rf) / Rt;
      if (tWall < tDewA && tWall < c.tsFrost) c.tsFrost = tWall;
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
  // moisture that deposits as frost (surface below 0 °C) also gives its heat of fusion and the cooling of the ice to
  // the surface temperature: this heat goes to the refrigerant and is not in the air enthalpy change
  let fus = 0;
  if (wet && tFs < 0 && wAo < wA) { fus = mA * (wA - wAo) * (L_ICE + C_ICE * -tFs); Q += fus; hOut = st.h + Q / m; }
  // pressure drop and charge, at the mean state
  let dp = 0, charge = 0;
  const outSt = outAtP && hOutAtP === hOut ? outAtP : safePh(c.F, st.p, hOut);
  if (tp || outSt?.ph === 'tp') {
    const s = st.sat ?? outSt!.sat!;
    const x1 = Math.min(Math.max(st.x, 0), 1), x2 = Math.min(Math.max(outSt ? outSt.x : x1, 0), 1);
    const xm = (x1 + x2) / 2;
    if (c.mt) { const d = dpMicro(x1, x2, L, G, c.mt, s, c.F.pc); dp = d.fric + d.acc; }
    else dp = dpdzTP(xm, G, c.a.Di, s) * L + G * G * (momFlux(x2, s) - momFlux(x1, s));
    charge = rhoCharge(xm, s) * c.Vseg * frac;
  } else {
    const rhoM = outSt ? 2 / (1 / st.rho + 1 / outSt.rho) : st.rho;
    const mid = { ...st, rho: rhoM };
    dp = dpdzSP(G, c.a.DhI, mid) * L + (outSt ? G * G * (1 / outSt.rho - 1 / st.rho) : 0);
    charge = rhoM * c.Vseg * frac;
  }
  const pOut = st.p - dp;
  return { Q, hOut, pOut, tAirOut: tAo, wAirOut: wAo, wet, hi, charge, dp, out: outSt, tWall, tFs, fus };
}
function safePh(F: Fluid, p: number, h: number): FState | null { try { return F.ph(p, h); } catch { return null; } }

/** phase boundaries crossed between h1 and h2 at p (enthalpies) */
function boundary(st: FState, h2: number): number | null {
  if (!st.sat || st.ph === 'sc' || st.ph === 'inc') return null;
  const { hl, hv } = st.sat;
  for (const hb of [hl, hv]) if ((st.h - hb) * (h2 - hb) < 0 && Math.abs(st.h - hb) > 1e-3) return hb;
  return null;
}

interface PassOut { tubesOut: { t: number[]; w: number[] }[]; tubes: TubeRes[]; profile: ProfilePt[]; Q: number; qFus: number; hOut: number; pOut: number; charge: number; wetQ: number; hiSum: number; hiN: number }

/** order of the tubes in one circuit: [row, position in the band]. By rows (weave 0/1): the circuit fills a row
 *  and moves to the next one (serpentine along the height). Interlaced (weave w ≥ 2): the rows are taken in groups
 *  of w (from the air outlet in counter flow); within a group the circuit crosses all w rows at each height step,
 *  zigzag through the staggered bank (for w = 2: row a, row b, row a, row b … one step up each time), so every
 *  row of the group carries refrigerant of every stage */
export function circuitOrder(g: CoilGeom, arr: 'counter' | 'parallel', weave = 0): [number, number][] {
  const k = g.Nt / g.Nc, out: [number, number][] = [];
  const rowAt = (rr: number) => (arr === 'counter' ? g.Nr - 1 - rr : rr);
  if (weave >= 2 && g.Nr >= 2) {
    const w = Math.min(Math.round(weave), g.Nr);
    // within a group the outlet-side row comes first at every height step (counter flow kept inside the group);
    // consecutive bends sit at opposite tube sheets, so a 1.5-pitch diagonal bend does not clash with its neighbours
    for (let g0 = 0, gi = 0; g0 < g.Nr; g0 += w, gi++) {
      const rows: number[] = [];
      for (let rr = g0; rr < Math.min(g.Nr, g0 + w); rr++) rows.push(rowAt(rr));
      for (let i = 0; i < k; i++) for (const r of rows) out.push([r, gi % 2 === 0 ? i : k - 1 - i]);
    }
    return out;
  }
  for (let rr = 0; rr < g.Nr; rr++) {
    const r = arr === 'counter' ? g.Nr - 1 - rr : rr;
    for (let i = 0; i < k; i++) out.push([r, rr % 2 === 0 ? i : k - 1 - i]);
  }
  return out;
}

/** the idle (glycol) positions of one circuit band, key row·10000 + position: spread over the rows as evenly as the
 *  count allows, in each row at even spacing, shifted by half a spacing on every other row (staggered) */
export function idleSet(g: CoilGeom, idle?: number): Set<number> {
  const out = new Set<number>();
  const k = g.Nt / g.Nc, n = Math.round((idle ?? 0) / g.Nc);
  if (!(n >= 1) || !Number.isInteger(k)) return out;
  for (let r = 0; r < g.Nr; r++) {
    const nr = Math.floor((r + 1) * n / g.Nr) - Math.floor(r * n / g.Nr);
    if (nr < 1) continue;
    const sp = k / nr, off = r % 2 ? Math.floor(sp / 2) : 0;
    for (let j = 0; j < nr; j++) { let p = (Math.floor((j + 0.5) * sp) + off) % k; while (out.has(r * 10000 + p)) p = (p + 1) % k; out.add(r * 10000 + p); }
  }
  return out;
}

/** tube order of one circuit for the inputs: with a k → 1 merge the circuit is a group of k inlet circuits; branch
 *  j follows the order of an inlet circuit in its own sub-band (positions j·b0 …), the k branches are listed step by
 *  step (k tubes per step) for n1 steps, then the merged path takes the remaining tubes in the group order */
export function orderOf(g: CoilGeom, inp: Pick<CoilInput, 'arrangement' | 'weave' | 'merge' | 'revOrder' | 'idle'>): [number, number][] {
  const o = orderAll(g, inp);
  if (!(inp.idle && inp.idle > 0)) return o;
  const id = idleSet(g, inp.idle);
  return o.filter(([r, p]) => !id.has(r * 10000 + p));
}
function orderAll(g: CoilGeom, inp: Pick<CoilInput, 'arrangement' | 'weave' | 'merge' | 'revOrder'>): [number, number][] {
  const base = inp.revOrder ? circuitOrder(g, inp.arrangement === 'counter' ? 'parallel' : 'counter', inp.weave).slice().reverse() : circuitOrder(g, inp.arrangement, inp.weave);
  const mg = inp.merge;
  if (!mg) return base;
  const k = Math.max(1, Math.round(mg.k)), n1 = Math.round(mg.n1), b0 = g.Nt / (g.Nc * k);
  if (!(k >= 2 && Number.isInteger(b0) && n1 >= 1)) return base;
  const ob = circuitOrder({ ...g, Nc: g.Nc * k }, inp.arrangement, inp.weave).slice(0, n1);
  const out: [number, number][] = [];
  for (const [r, p] of ob) for (let j = 0; j < k; j++) out.push([r, p + j * b0]);
  const used = new Set(out.map(([r, p]) => r * 10000 + p));
  for (const e of base) if (!used.has(e[0] * 10000 + e[1])) out.push(e);
  return out;
}

/** march the fluid through one circuit with the given air entering every row (per row: [position][segment]) */
export const STAT = { passes: 0, segs: 0 };
function pass(c: Ctx, m1: number, pIn: number, hIn: number, airIn: { t: number[]; w: number[] }[], keep: boolean): PassOut {
  const g = c.g, k = g.Nt / g.Nc, ns = c.nseg;
  const order = c.order;
  const tubesOut: { t: number[]; w: number[] }[] = Array.from({ length: g.Nr * k }, () => ({ t: new Array(ns).fill(0), w: new Array(ns).fill(0) }));
  const tubes: TubeRes[] = [], profile: ProfilePt[] = [];
  let p = pIn, h = hIn, Q = 0, charge = 0, wetQ = 0, hiSum = 0, hiN = 0, l = 0, qFus = 0;
  STAT.passes++;
  let st = c.F.ph(p, h);
  const mg = c.inp.merge, kS = mg ? Math.max(1, Math.round(mg.k)) : 1, nS = mg ? kS * Math.round(mg.n1) : 0;
  const tube = (ti: number, m1: number, main = true) => {
    const r = order[ti][0];
    // the tube runs the other way at each bend: alternate along the path (a branch step counts once)
    const step = ti < nS ? Math.floor(ti / kS) : (nS ? nS / kS : 0) + (ti - nS);
    const dir = step % 2 === 0 ? 1 : -1;
    const tr: TubeRes = { row: r, idx: ti, tIn: st.T - 273.15, tOut: 0, xIn: st.x, xOut: 0, pIn: p, pOut: 0, Q: 0, wetShare: 0, tAirIn: 0, tAirOut: 0, hi: 0 };
    let qT = 0, qW = 0, tai = 0, tao = 0, hiT = 0;
    for (let j = 0; j < ns; j++) {
      const s = dir > 0 ? j : ns - 1 - j;
      const tA = airIn[r].t[s], wA = airIn[r].w[s];
      c.row = r;
      STAT.segs++;
      let so = segment(c, st, m1, tA, wA, 1);
      let tAo = so.tAirOut, wAo = so.wAirOut, q = so.Q, ch = so.charge, wetQs = so.wet ? so.Q : 0, hiS = so.hi, fu = so.fus ?? 0;
      const hb = boundary(st, so.hOut);
      if (hb !== null) {
        // split at the phase boundary: the share of the area to reach it, by linear interpolation of the heat
        let f1 = Math.min(0.999, Math.max(0.001, (hb - st.h) / (so.hOut - st.h)));
        let s1 = segment(c, st, m1, tA, wA, f1);
        // refine the share so that the first part ends at the boundary: the duty stays continuous as the boundary
        // moves between segments (otherwise the coupled air field can cycle)
        for (let k = 0; k < 2 && Math.abs(s1.hOut - hb) > 1e-4 * Math.abs(so.hOut - st.h) && s1.hOut !== st.h; k++) {
          f1 = Math.min(0.999, Math.max(0.001, f1 * (hb - st.h) / (s1.hOut - st.h)));
          s1 = segment(c, st, m1, tA, wA, f1);
        }
        const st2 = c.F.ph(s1.pOut, s1.hOut);
        const s2 = segment(c, st2, m1, tA, wA, 1 - f1);
        q = s1.Q + s2.Q; ch = s1.charge + s2.charge; fu = (s1.fus ?? 0) + (s2.fus ?? 0);
        so = s2;
        const hAo = AIR.hOf(s1.tAirOut, s1.wAirOut) * f1 + AIR.hOf(s2.tAirOut, s2.wAirOut) * (1 - f1);
        wAo = s1.wAirOut * f1 + s2.wAirOut * (1 - f1); tAo = AIR.tOfHw(hAo, wAo);
        wetQs = (s1.wet ? s1.Q : 0) + (s2.wet ? s2.Q : 0);
        hiS = s1.hi * f1 + s2.hi * (1 - f1);
      }
      h = so.hOut; p = so.pOut;
      if (!(p > 0)) throw new Error('err.dp');
      // moisture taken from the air on a wall below 0 °C deposits as frost
      if (keep && c.frostAcc && so.tWall < 0 && wA > wAo) {
        const dm = c.mAseg * (wA - wAo), A = c.frostAcc;
        A.dm[r] += dm; A.tFs[r] += dm * Math.min(0, so.tFs); A.tW[r] += dm * so.tWall;
      }
      st = c.F.ph(p, h);
      tubesOut[ti].t[s] = tAo; tubesOut[ti].w[s] = wAo;
      qT += q; qW += wetQs; tai += tA; tao += tAo; hiT += hiS;
      charge += ch; Q += q; qFus += fu; wetQ += wetQs; hiSum += hiS; hiN++;
      if (main) l += c.Lseg;
      if (keep && main) profile.push({ l, T: st.T - 273.15, x: st.x, p, tAir: tA, hi: hiS, row: r });
    }
    Object.assign(tr, { tOut: st.T - 273.15, xOut: st.x, pOut: p, Q: qT, wetShare: qT !== 0 ? qW / qT : 0, tAirIn: tai / ns, tAirOut: tao / ns, hi: hiT / ns });
    tubes.push(tr);
  };
  for (let ti = 0; ti < order.length;) {
    if (ti < nS) {
      // k branches in parallel from the same state, each with 1/k of the flow; then their outlets are mixed
      const p0 = p, h0 = h, s0 = st;
      // the air entering a row is the band average at each position, so the k branches of a step meet the same air
      // and give the same states: solve one and copy it to the others
      const a0 = { Q, charge, qFus, wetQ, hiSum, hiN }, fa = c.frostAcc && keep ? { dm: [...c.frostAcc.dm], tFs: [...c.frostAcc.tFs], tW: [...c.frostAcc.tW] } : null;
      p = p0; h = h0; st = s0; tube(ti, m1 / kS, true);
      const dQ = Q - a0.Q, dCh = charge - a0.charge, dF = qFus - a0.qFus, dW = wetQ - a0.wetQ, dHi = hiSum - a0.hiSum, dN = hiN - a0.hiN, t0 = tubes[tubes.length - 1];
      for (let b = 1; b < kS; b++) {
        Q += dQ; charge += dCh; qFus += dF; wetQ += dW; hiSum += dHi; hiN += dN;
        tubesOut[ti + b] = { t: [...tubesOut[ti].t], w: [...tubesOut[ti].w] };
        tubes.push({ ...t0, idx: ti + b, row: order[ti + b][0] });
      }
      if (fa && c.frostAcc) for (let r = 0; r < fa.dm.length; r++) {
        const A = c.frostAcc, d1 = A.dm[r] - fa.dm[r], d2 = A.tFs[r] - fa.tFs[r], d3 = A.tW[r] - fa.tW[r];
        A.dm[r] += (kS - 1) * d1; A.tFs[r] += (kS - 1) * d2; A.tW[r] += (kS - 1) * d3;
      }
      ti += kS;
    } else { tube(ti, m1); ti++; }
  }
  return { tubesOut, tubes, profile, Q, qFus, hOut: h, pOut: p, charge, wetQ, hiSum, hiN };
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
      // idle tubes pass the air that entered their row unchanged
      const ni = c.idleRow[r - 1];
      if (ni) { hs += ni * AIR.hOf(rows[r - 1].t[s], rows[r - 1].w[s]); ws += ni * rows[r - 1].w[s]; }
      hs /= k; ws /= k;
      w.push(ws); t.push(AIR.tOfHw(hs, ws));
    }
    rows.push({ t, w });
  }
  return rows;
}

interface Solve1 { po: PassOut; pIn: number; passes: number; air: { t: number[]; w: number[] }[]; dp: number; conv: boolean; /** half-swing of the duty in a settled limit cycle, share */ cyc?: number }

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
  // counter flow couples the rows both ways; so does an interlaced group in any arrangement
  const relax = c.g.Nr > 1 && (c.inp.arrangement === 'counter' || (c.inp.weave ?? 0) >= 2);
  let wLast = 1, avg: { t: number[]; w: number[] }[] | null = null, nAvg = 0, cyc: number | undefined;
  const qHist: number[] = [];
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
    // a limit cycle that survives 0.6 (a segment flipping phase at the outlet): damp harder
    const w = relax && it > 3 && mov > 0.7 * prevMov ? (it > 50 ? 0.3 : 0.6) : 1;
    prevMov = mov; wLast = w;
    if (w < 1) for (let r = 1; r < nxt.length; r++) for (let s = 0; s < c.nseg; s++) { nxt[r].t[s] = w * nxt[r].t[s] + (1 - w) * air[r].t[s]; nxt[r].w[s] = w * nxt[r].w[s] + (1 - w) * air[r].w[s]; }
    // a cycle that survives the damping: iterate on the running mean of the fields (Cesàro), which settles between
    // the states of the cycle
    if (relax && it >= 40) {
      if (!avg) { avg = nxt.map(f => ({ t: [...f.t], w: [...f.w] })); nAvg = 1; }
      else { nAvg++; for (let r = 1; r < nxt.length; r++) for (let s = 0; s < c.nseg; s++) { avg[r].t[s] += (nxt[r].t[s] - avg[r].t[s]) / nAvg; avg[r].w[s] += (nxt[r].w[s] - avg[r].w[s]) / nAvg; } }
      if (it >= 60) { for (let r = 1; r < nxt.length; r++) for (let s = 0; s < c.nseg; s++) { nxt[r].t[s] = avg[r].t[s]; nxt[r].w[s] = avg[r].w[s]; } }
    }
    air = nxt;
    lastD = d; lastG = dpMov; dQ = Math.abs(po.Q - qPrev) / Math.max(1e-9, Math.abs(po.Q)); qPrev = po.Q;
    if (it >= 60) { qHist.push(po.Q); if (qHist.length > 30) qHist.shift(); }
    if ((d < 2e-3 || c.g.Nr === 1) && dpMov < 30) { conv = true; break; }
  }
  // segments switching between wet and dry, or between phases, leave the counterflow air field in a small limit
  // cycle: settled enough when it moves by under half a kelvin and the duty by under 0.1 %
  // (a damped pass moves the duty by only w of its real change)
  if (!conv && !failed && lastD < 0.5 && dQ / wLast < 1e-3 && lastG < 300) conv = true;
  // the outlet pressure can jump with the inlet pressure (a segment changing phase): the bracket has closed on the
  // jump, and the outlet is within 1 % of its pressure
  if (!conv && !failed && pOutT !== undefined && isFinite(hi) && hi - lo < 1e-3 * pIn && lastG < 0.01 * pOutT && lastD < 0.5 && dQ / wLast < 1e-3) conv = true;
  // a cycle the running mean cannot remove (a segment of the merged or outlet tube flipping phase on the averaged
  // field): settled when the averaged field no longer moves and the duty swings within ±0.3 % between two states;
  // the swing is reported (w.cyc)
  if (!conv && !failed && relax && qHist.length >= 30 && lastD < 0.5 && lastG < 300) {
    const qa = Math.min(...qHist), qb = Math.max(...qHist), qm = (qa + qb) / 2;
    if ((qb - qa) / 2 < 3e-3 * Math.abs(qm)) { conv = true; cyc = (qb - qa) / 2 / Math.abs(qm); }
  }
  if (!po) throw failed ?? new Error('err.dp');
  if (keep) po = pass(c, m1, pIn, hIn, air, true);
  return { po, pIn, passes, air, dp: dpRef, conv, cyc };
}

export function solveCoil(inp: CoilInput): CoilResult {
  const g = inp.geom, a = areas(g);
  const warn: string[] = [];
  const empty = (err: string): CoilResult => ({ ok: false, err, warn, a, m: 0, Q: 0, Qsens: 0, Qlat: 0, cond: 0, air: {} as CoilResult['air'], ref: {} as CoilResult['ref'], UA: 0, wetShare: 0, tubes: [], profile: [], passes: 0, evals: 0 });
  const ge = geomErrors(g);
  if (ge.length) return empty(ge[0]);
  if (inp.merge) {
    const nMax = Math.floor((g.Nr * g.Nt / g.Nc - 1) / Math.max(1, inp.merge.k));
    if (!(inp.merge.k >= 2 && Number.isInteger(inp.merge.k))) return empty('err.sub.k:' + g.Nc * Math.max(1, inp.merge.k));
    // each branch is an inlet circuit: a group's band of tubes per row splits into k equal bands
    if (!Number.isInteger(g.Nt / g.Nc / inp.merge.k)) return empty('err.sub.k:' + g.Nc * inp.merge.k);
    if (nMax < 1) return empty('err.sub.small');
    if (!(inp.merge.n1 >= 1 && inp.merge.n1 <= nMax && Number.isInteger(inp.merge.n1))) return empty('err.sub.n1:' + nMax);
  }
  // idle (glycol) tubes: the same number in every circuit band, at least two refrigerant tubes left
  const idleRow = new Array(g.Nr).fill(0);
  if (inp.idle && inp.idle > 0) {
    if (inp.merge) return empty('err.gly.merge');
    if (!Number.isInteger(inp.idle / g.Nc)) return empty('err.gly.nc:' + g.Nc);
    if (inp.idle / g.Nc > g.Nr * g.Nt / g.Nc - 2) return empty('err.gly.many:' + (g.Nr * g.Nt - 2 * g.Nc));
    for (const key of idleSet(g, inp.idle)) idleRow[Math.floor(key / 10000)]++;
  }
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
    const { lo, hi, text } = F.liqRange()!;
    if (inp.tIn! < lo || inp.tIn! > hi) return empty('err.liqT:' + text);
    if (inp.target.by === 'tout' && (inp.target.v < lo || inp.target.v > hi)) return empty('err.liqOut:' + text);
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
    const fr = frostRows(g, inp.frost);
    const mkCtx = (tMean: number): Ctx => {
      const mu = AIR.muAir(tMean), kA = AIR.kAir(tMean), cpa = AIR.cpOf(wIn);
      const phi = schmidtPhi(g, a.Dc);
      // per row: the frost narrows the passage (more velocity) and adds its conduction resistance
      // with frost: j of the clean geometry at the velocity of the narrowed passage (the correlations do not cover a
      // frosted fin; their own geometry terms extrapolate badly)
      const hoR = fr.map(f => { const G = mTot / f.a.Ac, J = jf(G * a.Dc / mu, g, a); return J.j * G * cpa / Math.pow(mu * cpa / kA, 2 / 3) * (inp.kAir ?? 1); });
      const rfR = fr.map(f => f.rf);
      const eta0R = hoR.map((h, r) => surfEff(finEff(rfR[r] > 0 ? 1 / (1 / h + rfR[r]) : h, g, a.Dc, phi), a.finShare));
      const ho = hoR.reduce((x, y) => x + y, 0) / hoR.length;
      return {
        hoR, eta0R, rfR, row: 0, frostAcc: null,
        eta0: eta0R.reduce((x, y) => x + y, 0) / eta0R.length, order: orderOf(g, inp), idleRow, hc: HC.has(inp.fluid.name),
        inp, g, a, F, phi, ho, pAtm, nseg, mAseg: mDry / g.Nt / nseg,
        AoSeg: a.Ao / a.tubes / nseg, AiSeg: a.Ai / a.tubes / nseg, Lseg: g.L / nseg,
        Rw: Math.log(g.Do / a.Di) / (2 * Math.PI * g.kTube * g.L / nseg), Vseg: a.Vi / a.tubes / nseg,
        wet: inp.kind === 'evap' || inp.kind === 'liq', pInMax, tsFrost: Infinity, nb: { pr: 0, M: molarMass(F) },
        mt: g.inner === 'microfin' && g.mf ? { Di: a.Di, Dh: a.DhI, Aca: a.Aci, ratio: a.aiRatio, mf: g.mf, cond: g.mfCond, dp: g.mfDp } : undefined, mtOut: new Set<string>(),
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
      if (inp.hLiq !== undefined) hIn = inp.hLiq;
      else if (inp.tLiq !== undefined) {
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
      if (t.by === 'x') { const s = F.sat(pOut); return s.hl + Math.min(1, Math.max(0.01, t.v)) * (s.hv - s.hl); }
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
    let tgtMiss: ((r: Solve1) => boolean) | null = null;
    /** the target residual, its slope in ln m from the last bracket, the fine tolerance (0.03 K of the outlet
     *  fluid, 0.1 % of the latent heat for x) */
    let fOf: ((r: Solve1) => number) | null = null, slope = NaN, tolF = NaN;
    // a target beyond the air temperature cannot be reached by any coil: say so with the limit
    {
      const v = 'v' in inp.target ? inp.target.v : NaN, tA = inp.air.t, f1 = (x: number) => x.toFixed(1);
      if (inp.target.by === 'x' && (inp.kind !== 'evap' || !(v >= 0.01 && v <= 1))) return empty('err.xout');
      if (inp.target.by === 'x' && inp.te! + 0.5 >= tA) return empty('err.xair:' + f1(tA));
      // the outlet quality must lie above the inlet quality (the refrigerant only gains vapour)
      if (inp.target.by === 'x') { const s0 = F.sat(F.pSat(inp.te! + K, 1)), xi = (hIn - s0.hl) / (s0.hv - s0.hl); if (v <= xi + 0.02) return empty('err.xin:' + xi.toFixed(2)); }
      if (inp.target.by === 'sh' && inp.kind === 'evap' && inp.te! + v >= tA) return empty('err.shmax:' + f1(tA - inp.te!));
      if (inp.target.by === 'sc' && inp.kind === 'cond') {
        // the liquid leaves at the bubble point − sc (a blend's bubble point lies below tc by its glide)
        let tb = inp.tc!; try { tb = F.sat(F.pSat(inp.tc! + K, 1)).Tl - K; } catch { /* pure */ }
        if (tb - v <= tA) return empty('err.scmax:' + f1(tb - tA));
      }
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
      // outlet enthalpy falls (evaporator) or rises (condenser, cooler) monotonically with the flow
      const sign = inp.kind === 'evap' || (inp.kind === 'liq' && inp.tIn! < inp.air.t) ? 1 : -1;
      let lastErr = '';
      const trial = (mm: number): Trial<Solve1> => {
        try { const s = run(mm); if (!s.conv) { lastErr = 'err.conv'; return { s, f: FAIL }; } return { s, f: sign * (s.po.hOut - hTarget(s.po.pOut)) }; }
        catch (e) { lastErr = errText(e); warm = undefined; return { s: null, f: FAIL }; }
      };
      const tA = inp.air.t, Ca = mDry * AIR.cpOf(wIn);
      const tR = inp.kind === 'evap' ? inp.te! : inp.kind === 'cond' ? inp.tc! : inp.tIn!;
      const qGuess = 0.6 * Ca * Math.abs(tA - tR);
      let dhGuess = Math.abs(hTarget(pFix.pIn ?? pFix.pOut!) - hIn);
      if (!(dhGuess > 1)) dhGuess = 1e5;
      const best = flowRoot(trial, inp.m && inp.m > 0 ? inp.m : qGuess / dhGuess);
      if ('none' in best) return empty(best.failed ? errCode(lastErr) : 'err.target');
      if (best.r.f === FAIL || !best.r.s) return empty(errCode(lastErr));
      // the target lies beyond flows that cannot be solved, or was not reached
      const tolH = Math.max(300, 0.003 * dhGuess);
      tgtMiss = (r: Solve1) => Math.abs(sign * (r.po.hOut - hTarget(r.po.pOut))) > tolH;
      if (Math.abs(best.r.f) > tolH) return empty((best.r.f > 0 || lastErr === 'err.conv') && lastErr ? errCode(lastErr) : 'err.target');
      fOf = (r: Solve1) => sign * (r.po.hOut - hTarget(r.po.pOut));
      const { a: e1, b: e2 } = best;
      if (e1.r.f !== FAIL && e2.r.f !== FAIL && e1.m !== e2.m) slope = (e2.r.f - e1.r.f) / (Math.log(e2.m) - Math.log(e1.m));
      try {
        const pO = best.r.s.po.pOut;
        if (inp.target.by === 'x') { const s = F.sat(pO); tolF = 1e-3 * (s.hv - s.hl); }
        else { const h0 = hTarget(pO), T0 = F.ph(pO, h0).T; tolF = Math.abs(h0 - F.hPT(pO, T0 + (inp.target.by === 'sh' ? 0.5 : -0.5))) * 0.06; }
      } catch { tolF = NaN; }
      if (!(tolF > 20)) tolF = 20;
      m = best.m; sol = best.r.s;
    }
    // final pass with the profile kept
    c.tsFrost = Infinity; c.nb.hit = false; c.mtOut.clear();
    c.frostAcc = { dm: new Array(g.Nr).fill(0), tFs: new Array(g.Nr).fill(0), tW: new Array(g.Nr).fill(0) };
    sol = solveAt(c, m / g.Nc, hIn, pFix, { air: sol.air, dp: sol.dp }, true);
    if (!sol.conv) return empty('err.conv');
    // the final pass settles the air field further than the search did (and a limit cycle lands elsewhere):
    // Newton steps in ln m on the bracket slope until the outlet meets the target to 0.03 K
    for (let k = 0; k < 6 && fOf && slope < 0 && Math.abs(fOf(sol)) > tolF; k++) {
      const f0 = fOf(sol), mN = m * Math.exp(Math.max(-0.1, Math.min(0.1, -f0 / slope)));
      const sN = solveAt(c, mN / g.Nc, hIn, pFix, { air: sol.air, dp: sol.dp }, true);
      if (!sN.conv) break;
      const f1 = fOf(sN);
      // the secant of the last two passes replaces the bracket slope (kept while it has the right sign)
      const sl = (f1 - f0) / (Math.log(mN) - Math.log(m));
      if (sl < 0) slope = sl;
      if (Math.abs(f1) < Math.abs(f0)) { m = mN; sol = sN; }
    }
    // a settled limit cycle must still meet the target (the final pass is a new pass of the cycle)
    if (tgtMiss && tgtMiss(sol)) return empty('err.conv');
    const po = sol.po;
    const out = mixOut(c, sol);
    const stIn = F.ph(sol.pIn, hIn), stOut = F.ph(po.pOut, po.hOut);
    if (inp.kind === 'liq' && F.incomp && stOut.T > F.A.Tmax()) return empty('err.liqOut:' + F.liqRange()!.text);
    const Q = po.Q * g.Nc;
    const cond = mDry * Math.max(0, wIn - out.w);
    const Qlat = cond * HFG + po.qFus * g.Nc;
    // air-side numbers for the report
    const muA = AIR.muAir((inp.air.t + out.t) / 2), Re = Gmax * a.Dc / muA;
    const J = jf(Re, g, a, muA / AIR.rhoOf(inp.air.t, wIn, pAtm));
    for (const k of J.warn) warn.push('w.range.' + k);
    // small tubes left to Wang et al. by the automatic choice: say why
    if (J.corr === 'wang' && (g.airCorr ?? 'auto') === 'auto' && a.Dc < DC_WANG * 0.999) warn.push(g.fin === 'plain' ? 'w.air.plain' : 'w.air.nosmall:' + smallMisfit(g).join(','));
    const etaF = finEff(c.ho, g, a.Dc, c.phi), eta0 = c.eta0;
    const rhoIn = AIR.rhoOf(inp.air.t, wIn, pAtm), rhoOut = AIR.rhoOf(out.t, out.w, pAtm);
    // with frost: the mean of the drops of coils frosted as each row (the rows in series share the depth)
    const dpAir = fr.reduce((acc, f) => { const G = mTot / f.a.Ac; return acc + airDp(G, jf(G * a.Dc / muA, g, a).f, { ...a, Ac: f.a.Ac, sigma: f.a.sigma }, rhoIn, rhoOut); }, 0) / fr.length;
    const fa = c.frostAcc!;
    const fRows = inp.frost || fa.dm.some(v => v > 0) ? fa.dm.map((d, r) => ({ dm: d * g.Nc, tFs: d > 0 ? fa.tFs[r] / d : NaN, tWall: d > 0 ? fa.tW[r] / d : NaN })) : undefined;
    const sIn = stIn.sat, sOut = stOut.sat;
    const sh = sOut && stOut.ph === 'v' ? stOut.T - sOut.Tv : NaN;
    const sc = sOut && stOut.ph === 'l' ? sOut.Tl - stOut.T : NaN;
    const hiMean = po.hiSum / po.hiN;
    // tubes left without refrigerant (glycol defrost) do not take part: the conductance of the active ones
    const active = 1 - c.idleRow.reduce((s, x) => s + x, 0) / a.tubesPerCircuit;
    const UA = active / (1 / (eta0 * c.ho * a.Ao) + 1 / (hiMean * a.Ai) + Math.log(g.Do / a.Di) / (2 * Math.PI * g.kTube * g.L * a.tubes));
    // an evaporator whose inlet pressure had to rise above the air temperature to push the flow through: no
    // evaporator any more (the refrigerant heats the air at the inlet)
    if (inp.kind === 'evap' && sIn && sIn.Tl - K > inp.air.t) return empty('err.dp');
    if (inp.kind === 'evap' && stOut.ph === 'tp' && inp.target.by !== 'x') warn.push('w.evwet');
    // a low outlet quality needs a large flow: the inlet saturation t rises far above the outlet one
    if (inp.target.by === 'x' && stIn.sat && stOut.sat && stIn.sat.Tv - stOut.sat.Tv > 5) warn.push('w.xlow:' + (stIn.sat.Tv - stOut.sat.Tv).toFixed(1));
    if (inp.kind === 'cond' && stOut.ph !== 'l') warn.push('w.cdnosc');
    if (po.pOut <= 0 || stOut.T < 100) warn.push('w.dp');
    if (c.nb.hit) warn.push('w.nbfloor');
    if (c.mt) { const o = new Set([...c.mtOut, ...(inp.kind === 'evap' || inp.kind === 'cond' ? microGeomRange(c.mt, inp.kind === 'evap' ? 'b' : 'c') : [])]); if (o.size) warn.push('w.mf.range:' + [...o].join(', ')); }
    if (sol.cyc && sol.cyc > 5e-4) warn.push('w.cyc:' + (sol.cyc * 100).toFixed(2));
    if ((inp.kind === 'evap' || inp.kind === 'liq') && (out.t < 0.5 || c.tsFrost < 0)) warn.push('w.frost');
    // a limit cycle accepted as settled must close the balance: air side = refrigerant side (the condensate
    // enthalpy is outside the air balance, up to ~0.3 % on a wet coil)
    { const qa = mDry * (AIR.hOf(inp.air.t, wIn) - AIR.hOf(out.t, out.w)), qr = m * (po.hOut - hIn) - po.qFus * g.Nc;
      if (Math.abs(qa - qr) > (cond > 0 ? 0.006 : 0.002) * Math.abs(qr) + 1) return empty('err.conv'); }
    const vFace = inp.air.V / 3600 / a.Afr;
    void tubesPerCirc;
    return {
      ok: true, warn, a, m, Q, Qsens: Q - Qlat, Qlat, Qfus: po.qFus * g.Nc, cond: cond * 3600,
      air: { mDry, vFace, vMax: Gmax / rhoIn, G: Gmax, Re, j: J.j, f: J.f, ho: c.ho, etaF, eta0, dp: dpAir, corr: J.corr,
        tIn: inp.air.t, wIn, rhIn: inp.air.rh, tOut: out.t, wOut: out.w, rhOut: AIR.rhOf(out.t, out.w, pAtm),
        hIn: AIR.hOf(inp.air.t, wIn), hOut: AIR.hOf(out.t, out.w), tDewIn: AIR.tDew(wIn, pAtm) },
      ref: { pIn: sol.pIn, pOut: po.pOut, tIn: stIn.T - K, tOut: stOut.T - K, hIn, hOut: po.hOut, xIn: stIn.x, xOut: stOut.x,
        sh, sc, dp: sol.pIn - po.pOut, G: m / g.Nc / a.Aci, hiMean, charge: po.charge * g.Nc,
        tSatIn: sIn ? (inp.kind === 'cond' ? sIn.Tv : sIn.Tl) - K : NaN, tSatOut: sOut ? (inp.kind === 'evap' ? sOut.Tv : sOut.Tl) - K : NaN, glide: (inp.kind === 'evap' ? sOut : sIn)?.glide ?? 0, phOut: stOut.ph },
      UA, wetShare: po.Q !== 0 ? po.wetQ / po.Q : 0, tubes: po.tubes, profile: po.profile, passes: sol.passes, evals, frostRows: fRows,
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

/** the air side of each row with a frost layer of thickness δ: fins thicker by 2δ and collars larger by 2δ give the
 *  free-flow area (the air speeds up); j and f stay those of the clean geometry at the higher velocity (the
 *  correlations do not hold for the distorted geometry); the layer adds its conduction resistance δ/k on Ao */
export function frostRows(g: CoilGeom, fr?: { delta: number[]; k: number[] }): { g: CoilGeom; a: CoilAreas; a0: CoilAreas; rf: number }[] {
  const a0 = areas(g);
  return Array.from({ length: g.Nr }, (_, r) => {
    const d = Math.max(0, fr?.delta[r] ?? 0);
    const gf = d > 0 ? { ...g, tf: g.tf + 2 * d, Do: g.Do - 2 * d } : g;
    return { g: gf, a: d > 0 ? areas(gf) : a0, a0, rf: d > 0 ? d / Math.max(0.02, fr!.k[r]) : 0 };
  });
}

/** mixed air leaving the last row */
function mixOut(c: Ctx, s: Solve1): { t: number; w: number } {
  const g = c.g, order = c.order;
  let hs = 0, ws = 0, n = 0;
  order.forEach(([r], ti) => { if (r === g.Nr - 1) for (let k = 0; k < c.nseg; k++) { hs += AIR.hOf(s.po.tubesOut[ti].t[k], s.po.tubesOut[ti].w[k]); ws += s.po.tubesOut[ti].w[k]; n++; } });
  const ni = c.idleRow[g.Nr - 1], aL = s.air[g.Nr - 1];
  if (ni && aL) for (let k = 0; k < c.nseg; k++) { hs += ni * AIR.hOf(aL.t[k], aL.w[k]); ws += ni * aL.w[k]; n += ni; }
  hs /= n; ws /= n;
  return { t: AIR.tOfHw(hs, ws), w: ws };
}
