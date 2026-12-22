// Shell-and-tube heat exchanger with segmental baffles, straight tubes, 1…8 tube passes (TEMA E shell).
//
// Side A is the refrigerant (DX evaporator, condenser, gas cooler) or liquid A; side B is water or a brine. A flows in
// the tubes (all kinds) or in the shell (condenser with the gas in the shell, liquid/liquid). The cell method: the
// shell is cut by the baffles into Nb + 1 compartments, in each the shell fluid is taken as mixed (its mean state);
// every tube pass crosses all compartments and is marched through them in steps (Heun) against the compartment
// state. The compartment states are found by Anderson-accelerated fixed-point iteration (each iteration: march all
// passes, then the energy balance of the compartments in the shell flow order); the inlet pressure of a DX evaporator
// (outlet dew point given) is part of the same iteration. The flow of side A is found from the outlet target as in the
// plate model. Correlations: see shellGeom.ts and refside.ts.
import { getFluid, molarMass, type Fluid, type FState, type Sat, type FluidSpec } from './fluid';
import { hSingle, hEvap, hCond, hSuper, dpdzTP, momFlux, rhoCharge, fDarcy, type EvapCorr, type CondCorr, type NbFloor } from './refside';
import type { Kind, Target } from './coil';
import type { Side } from './plate';
import { flowRoot, errCode, errText, FAIL, type Trial, type FlowEnd } from './flow';
import { fBoilMix, hCondMix } from './glide';
import {
  shellAreas, shellGeomErrors, bdH, bdDp, etaLowFin, hCondShell, hMicroBoil, hMicroCond, dpChoi, microSingleE,
  type ShellGeom, type ShellAreas, type BDOut,
} from './shellGeom';

const K = 273.15;
const HC = new Set(['Propane', 'n-Butane', 'IsoButane', 'Propylene', 'Ethane', 'n-Pentane', 'Isopentane', 'Ethylene', 'Butene', 'Cyclopentane', 'Neopentane', 'Methane']);

export interface ShellInput {
  geom: ShellGeom;
  kind: Kind;
  /** where side A flows */
  placeA: 'tube' | 'shell';
  fluid: FluidSpec;
  te?: number; xIn?: number; tLiq?: number; tc?: number; pIn?: number; tIn?: number; m?: number;
  target: Target;
  sec: Side;
  /** counter: the shell fluid enters at the end where the tubes leave (against the last pass) */
  arrangement: 'counter' | 'parallel';
  /** steps per tube pass */
  nseg?: number;
  /** fouling, m² K/W: inside (on the nominal inner area), outside (on the outside area) */
  rfi?: number; rfo?: number;
  /** multipliers of the tube-side and shell-side coefficients */
  kT?: number; kS?: number;
  evapCorr?: EvapCorr; condCorr?: CondCorr;
  mixCorr?: boolean;
}
export interface ShellPt {
  /** path along the tubes from the inlet, m; pass; compartment; position from the front tube sheet, m */
  s: number; pass: number; comp: number; z: number;
  TT: number; TS: number; x: number; p: number; hT: number; hS: number; U: number; q: number;
}
export interface ShellResult {
  ok: boolean; err?: string; warn: string[];
  a: ShellAreas; m: number; Q: number;
  ref: {
    pIn: number; pOut: number; tIn: number; tOut: number; hIn: number; hOut: number; xIn: number; xOut: number;
    sh: number; sc: number; dp: number; G: number; hMean: number; charge: number; tSatIn: number; tSatOut: number; glide: number;
    phOut: FState['ph']; v: number; Re: number;
  };
  sec: { m: number; V: number; tIn: number; tOut: number; dp: number; hMean: number; Re: number; v: number };
  tube: { side: 'A' | 'B'; G: number; v: number; Re: number; dp: number; dpRet: number; hMean: number };
  shell: { side: 'A' | 'B'; Re: number; vCross: number; vWin: number; dp: number; hMean: number; bd: BDOut };
  U: number; UA: number; lmtd: number; pinch: number; areaTP: number;
  profile: ShellPt[]; cells: number[][]; evals: number; marches: number; iters: number;
}

// ---------------------------------------------------------------- context
interface St { p: number; h: number; T: number; st: FState }
interface Ctx {
  inp: ShellInput; g: ShellGeom; a: ShellAreas; F: Fluid; S: Fluid; aTube: boolean;
  mB: number; pB: number; TBin: number; TBmin: number; TBmax: number; hc: boolean;
  bProps: (T: number) => { rho: number; mu: number; k: number; cp: number };
  nSub: number[]; RwL: number; rfi: number; rfo: number; kT: number; kS: number;
  /** compartments in the shell flow order */
  order: number[];
  mixc: boolean;
  /** side A: the lowest allowed pressure (Pa; below it the pressure drop is taken as impossible); a liquid A: the
   *  enthalpy at its freezing point (below it the properties stay at the freezing point) and whether it was reached */
  pAmin: number; hAmin: number; frozeA: boolean;
  /** the lower and the higher inlet temperature of the two sides, K */
  Tlo: number; Thi: number;
  /** micro-fin tubes: the correlation parameters met outside their data ranges in the final run */
  mfOut: Set<string>;
  /** smooth tubes: the nucleate-boiling floor of flow boiling (reduced pressure set per call) */
  nb: NbFloor;
}
const rhoH = (st: FState) => (st.ph === 'tp' && st.sat ? 1 / (st.x / st.sat.rhov + (1 - st.x) / st.sat.rhol) : st.rho);
function stB(c: Ctx, T: number, p: number): St {
  const t = Math.min(c.TBmax, Math.max(c.TBmin, T)), b = c.bProps(t);
  return { p, h: T, T, st: { p, h: T, T, x: NaN, ph: 'l', rho: b.rho, mu: b.mu, k: b.k, cp: b.cp } };
}
function stA(c: Ctx, p: number, h: number): St {
  if (h < c.hAmin) {
    // a liquid A below its freezing point: properties at the freezing point, the temperature extrapolated (as for B)
    c.frozeA = true;
    const st = c.F.ph(p, c.hAmin), T = st.T - (c.hAmin - h) / st.cp;
    return { p, h, T, st: { ...st, T } };
  }
  let st: FState;
  try { st = c.F.ph(p, h); } catch (e) {
    // an iterate past every state of the fluid (small flow, large area): properties 5 K beyond the inlet
    // temperatures, the temperature extrapolated; no converged result lies there
    const at = (T: number) => { const s = c.F.ph(p, c.F.hPT(p, T)); return { p, h, T: T + (h - s.h) / s.cp, st: { ...s, T: T + (h - s.h) / s.cp } }; };
    const lo = at(c.Tlo - 5); if (h < lo.st.h) return lo;
    const hi = at(c.Thi + 5); if (h > hi.st.h) return hi;
    throw e;
  }
  // a liquid that flashes on its pressure drop: the drop is too large for this duty
  if (c.inp.kind === 'liq' && st.ph === 'tp') throw new Error('err.dp');
  return { p, h, T: st.T, st };
}
/** enthalpy of side A at the inlet temperature of side B; outside the range of a liquid (freezing point, upper limit of a
 *  brine) by the same extrapolation as in stA and Fluid.ph */
function hAtB(c: Ctx, p: number, hInA: number): number {
  try { return c.F.hPT(p, c.TBin); } catch { /* out of the range of the fluid */ }
  const s = stA(c, p, Math.max(hInA, c.hAmin)), low = Number.isFinite(c.hAmin) && c.TBin < s.T ? c.F.ph(p, c.hAmin) : null;
  return low ? c.hAmin - low.cp * (low.T - c.TBin) : hInA + 1.2 * s.st.cp * (c.TBin - s.T);
}
/** a stream after giving away the heat dQ (W) and losing the pressure dp */
function adv(c: Ctx, isA: boolean, m: number, s: St, dQ: number, dp: number): St {
  if (isA && s.p - dp < c.pAmin) throw new Error('err.dp');
  const p = Math.max(1e3, s.p - dp);
  if (isA) return stA(c, p, s.h - dQ / m);
  const cp0 = c.bProps(Math.min(c.TBmax, Math.max(c.TBmin, s.T))).cp;
  const cpm = c.bProps(Math.min(c.TBmax, Math.max(c.TBmin, s.T - dQ / (2 * m * cp0)))).cp;
  return stB(c, s.T - dQ / (m * cpm), p);
}

// ---------------------------------------------------------------- tube side
/** the data ranges of the micro-fin correlations: boiling NIST TN 2224 (Kedzierski & Lin 2022), condensation
 *  NISTIR 6095 (Kedzierski & Goncalves 1997); outside them the result is an extrapolation */
function mfRange(c: Ctx, kind: 'b' | 'c', G: number, Dh: number, s: Sat): void {
  const pr = s.p / c.F.pc, Re = G * Dh / s.mul, rr = s.rhol / s.rhov, o = c.mfOut;
  if (kind === 'b') {
    if (pr < 0.04 || pr > 0.69) o.add('p/pc');
    if (rr < 5 || rr > 147) o.add('ρl/ρv');
    if (G < 48 || G > 859) o.add('G');
    if (Re < 628 || Re > 23512) o.add('Re');
  } else {
    if (pr < 0.22 || pr > 0.62) o.add('p/pc');
    if (Re < 3500 || Re > 24000) o.add('Re');
  }
}
/** coefficient on the actual inner area; mt the flow of one tube, qi the flux into the fluid (W/m² of the actual
 *  area), Tw the wall temperature (NaN: unknown) */
function hTube(c: Ctx, st: FState, mt: number, qi: number, Tw: number): number {
  const g = c.g, a = c.a, D = a.Di, An = Math.PI * D * D / 4, ratio = a.aiL / (Math.PI * D);
  const mf = g.inner === 'microfin' ? g.mf : undefined;
  const Gn = mt / An, Ga = mt / a.Aca;
  // single phase on the nominal area, converted to the actual area
  const single = (G: number, pr: { mu: number; k: number; cp: number }) => {
    const h = hSingle(G, D, pr.mu, pr.k, pr.cp, mf ? 0 : g.L);
    return mf ? h * microSingleE(G * D / pr.mu, ratio) / ratio : h;
  };
  if (st.ph === 'tp' && st.sat) {
    const s = st.sat;
    if (qi >= 0) {
      if (mf) {
        mfRange(c, 'b', Ga, a.Dh, s);
        const hb = hMicroBoil(st.x, Ga, a.Dh, s, qi, c.F.pc, mf, c.mixc);
        if (st.x <= 0.9) return hb;
        const hv = single(Gn, { mu: s.muv, k: s.kv, cp: s.cpv }), w = (st.x - 0.9) / 0.1;
        return (1 - w) * hb + w * hv;
      }
      c.nb.pr = st.p / c.F.pc;
      const he = hEvap(st.x, Gn, D, s, qi, c.inp.evapCorr, c.nb);
      return c.mixc ? he * fBoilMix(he, qi, s) : he;
    }
    let hcd: number;
    if (mf) { mfRange(c, 'c', Ga, a.Dh, s); hcd = hMicroCond(st.x, Ga, a.Dh, s, c.F.pc); }
    else hcd = hCond(st.x, Gn, D, s, st.p / c.F.pc, isFinite(Tw) ? st.T - Tw : 3, c.inp.condCorr, c.hc);
    if (c.mixc && s.glide > 0.05) hcd = hCondMix(hcd, single(Math.max(Gn * st.x, 1e-3), { mu: s.muv, k: s.kv, cp: s.cpv }), st.x, s);
    return hcd;
  }
  if (st.ph === 'sc' && isFinite(Tw) && Math.abs(Tw - st.T) > 0.05) {
    try {
      const w = c.F.propsPT(st.p, Tw), h = hSuper(Gn, D, st, w);
      return mf ? h * microSingleE(Gn * D / st.mu, ratio) / ratio : h;
    } catch { /* bulk */ }
  }
  return single(Gn, st);
}
/** friction and acceleration of the tube flow over dz from st0 to st1 (one tube, flow mt) */
function dpTube(c: Ctx, st0: FState, st1: FState, mt: number, dz: number): { f: number; a: number } {
  const a = c.a, G = mt / a.Aca;
  const tp0 = st0.ph === 'tp', tp1 = st1.ph === 'tp';
  if ((tp0 || tp1) && (st0.sat || st1.sat)) {
    const s = (tp0 ? st0.sat : st1.sat)!;
    const x0 = Math.min(1, Math.max(0, st0.x)), x1 = Math.min(1, Math.max(0, st1.x));
    if (c.g.inner === 'microfin') { const d = dpChoi(x0, x1, dz, G, a.Dh, s); return { f: d.fric, a: d.acc }; }
    return { f: dpdzTP((x0 + x1) / 2, G, a.Di, s) * dz, a: G * G * (momFlux(x1, s) - momFlux(x0, s)) };
  }
  const rho = (st0.rho + st1.rho) / 2, mu = (st0.mu + st1.mu) / 2;
  return { f: fDarcy(G * a.Dh / mu) * G * G / (2 * rho * a.Dh) * dz, a: G * G * (1 / st1.rho - 1 / st0.rho) };
}

// ---------------------------------------------------------------- shell side
interface Zone { w: number; s: St; bd: BDOut }
/** a compartment: its mean state (shown) and the zones between its inlet and outlet (vapour, two-phase, liquid) with
 *  their shares of the area */
interface ShellC { s: St; bd: BDOut; zones: Zone[] }
function bdOf(c: Ctx, st: FState, mS: number): BDOut {
  if (st.ph === 'tp' && st.sat) { const v = st.sat; return bdH(c.g, c.a, Math.max(mS * st.x, 1e-6), { mu: v.muv, k: v.kv, cp: v.cpv }); }
  return bdH(c.g, c.a, mS, st);
}
/** compartment of the liquid B: one zone at the temperature that drives the heat. The shell fluid crossing the bank
 *  approaches the tube fluid exponentially: with the conductance UA of the compartment and the mean tube temperature Tt
 *  (both from the last march), Q = C (tIn − Tt)(1 − e^−N), N = UA/C, so the driving temperature is
 *  Tt + (tIn − Tt)(1 − e^−N)/N. The arithmetic mean of inlet and outlet would let a compartment with N > 2 overshoot
 *  the tube temperature. Without a march yet: the arithmetic mean. */
function compB(c: Ctx, tIn: number, tOut: number, p: number, mS: number, stat?: { Tt: number; UA: number }): ShellC {
  let T = (tIn + tOut) / 2;
  if (stat && stat.UA > 0 && Number.isFinite(stat.Tt)) {
    const cp = c.bProps(Math.min(c.TBmax, Math.max(c.TBmin, tIn))).cp, N = stat.UA / (mS * cp);
    T = stat.Tt + (tIn - stat.Tt) * (N > 1e-6 ? (1 - Math.exp(-N)) / N : 1);
  }
  const s = stB(c, T, p), bd = bdOf(c, s.st, mS);
  return { s, bd, zones: [{ w: 1, s, bd }] };
}
/** compartment of side A between the enthalpies hIn and hOut: a zone per phase crossed; the area shares from the heat
 *  of each zone over its conductance and temperature difference to the tube fluid (Tt, Rt from the last march) */
function compA(c: Ctx, hIn: number, hOut: number, p: number, mS: number, Tt: number, Rt: number, qo: number, UA = 0): ShellC {
  const lo = Math.min(hIn, hOut), hi = Math.max(hIn, hOut);
  let sm = stA(c, p, (hIn + hOut) / 2);
  const s0 = sm.st.sat;
  const cuts = s0 ? [s0.hl, s0.hv].filter(b => b > lo + 1e-6 * (Math.abs(lo) + 1) && b < hi - 1e-6 * (Math.abs(hi) + 1)) : [];
  if (!cuts.length) {
    // one phase in the whole compartment: the driving state from the exponential approach to the tube fluid (as in
    // compB), so that a compartment with a large NTU cannot overshoot the tube temperature
    if (UA > 0 && sm.st.ph !== 'tp' && Number.isFinite(Tt) && sm.st.cp > 0) {
      const sI = stA(c, p, hIn), N = UA / (mS * sm.st.cp);
      const T = Tt + (sI.T - Tt) * (N > 1e-6 ? (1 - Math.exp(-N)) / N : 1);
      try { const h = c.F.hPT(p, T); if (Number.isFinite(h)) sm = stA(c, p, h); } catch { /* keep the mean */ }
    }
    const bdm = bdOf(c, sm.st, mS);
    return { s: sm, bd: bdm, zones: [{ w: 1, s: sm, bd: bdm }] };
  }
  const bdm = bdOf(c, sm.st, mS);
  const b = [lo, ...cuts, hi], zones: Zone[] = [];
  let sum = 0;
  for (let k = 0; k + 1 < b.length; k++) {
    const s = stA(c, p, (b[k] + b[k + 1]) / 2), bd = bdOf(c, s.st, mS);
    const h = s.st.ph === 'tp' && s.st.sat ? hCondShell(c.g, c.a, s.st.sat, qo > 0 ? qo : 1e4, 0) : bd.h;
    const U = 1 / (1 / h + Math.max(Rt, 0));
    const w = (b[k + 1] - b[k]) / (U * Math.max(0.3, Math.abs(s.T - Tt)));
    zones.push({ w, s, bd }); sum += w;
  }
  for (const z of zones) z.w /= sum;
  return { s: sm, bd: bdm, zones };
}
/** shell coefficient on the effective outside area at the outside flux qo (W/m², magnitude); Tt the tube fluid
 *  temperature and Rt the resistance from the wall to it per unit effective outside area (desuperheating) */
function hShell(c: Ctx, sc: { s: St; bd: BDOut }, qo: number, Tw: number, Tt: number, Rt: number, hGuess: number): number {
  const st = sc.s.st, g = c.g, a = c.a;
  if (!c.aTube) {
    // side A in the shell
    if (st.ph === 'tp' && st.sat) {
      const s = st.sat;
      let h = hCondShell(g, a, s, qo, hGuess);
      if (c.mixc && s.glide > 0.05) h = hCondMix(h, sc.bd.h, st.x, s);
      return h;
    }
    const hv = sc.bd.h;
    if (st.ph === 'v' && st.sat && Tt < st.T) {
      // desuperheating: if the wall is below saturation the vapour condenses on it (Webb)
      const s = st.sat, Ts = s.Tv;
      let q = (st.T - Tt) / (1 / hv + Rt), Twall = Tt + q * Rt, hcd = 0;
      for (let k = 0; k < 4 && Twall < Ts; k++) {
        hcd = hCondShell(g, a, s, q, hcd || hGuess);
        q = (hcd * (Ts - Tt) + hv * (st.T - Ts)) / (1 + hcd * Rt);
        Twall = Tt + q * Rt;
      }
      if (Twall < Ts && st.T - Twall > 1e-3) return Math.max(hv, q / (st.T - Twall));
    }
    return hv;
  }
  // side B (liquid) in the shell: wall viscosity correction
  if (isFinite(Tw)) {
    const muW = c.bProps(Math.min(c.TBmax, Math.max(c.TBmin, Tw))).mu;
    return sc.bd.h * Math.pow(st.mu / muW, 0.14);
  }
  return sc.bd.h;
}

// ---------------------------------------------------------------- march of all passes
interface MarchOut {
  Qc: number[]; out: St; dpT: number; dpRet: number; Q: number; UA: number; pts: ShellPt[]; charge: number; hTsum: number; hSsum: number; nSteps: number;
  pinch: number; areaTP: number; cells: number[][];
  /** per compartment: mean tube fluid temperature, tube-side resistance per effective outside area, outside flux */
  stats: { Tt: number; Rt: number; qo: number; UA: number; TtU: number }[];
}
function march(c: Ctx, mT: number, inT: St, shell: ShellC[], keep: boolean): MarchOut {
  const g = c.g, a = c.a, isA = c.aTube, nC = a.comp.length;
  const mt = mT / a.Ntp, Ga = mt / a.Aca;
  const Qc = new Array(nC).fill(0), cells: number[][] = [];
  let s = inT, dpT = 0, dpRet = 0, Q = 0, UA = 0, charge = 0, hTsum = 0, hSsum = 0, nSteps = 0, pinch = Infinity, areaTP = 0;
  const pts: ShellPt[] = [];
  // inlet: half a velocity head
  const vh = (st: FState) => Ga * Ga / (2 * rhoH(st));
  { const d = 0.5 * vh(s.st); dpT += d; dpRet += d; s = adv(c, isA, mT, s, 0, d); }
  const zs: number[] = [0]; for (const L of a.comp) zs.push(zs[zs.length - 1] + L);
  let qo = 0, hiP = 0, hoP = 0;
  const cs = a.comp.map(() => ({ Tt: 0, Rt: 0, qo: 0, n: 0, UA: 0, TU: 0 }));
  for (let k = 0; k < g.Np; k++) {
    const fwd = k % 2 === 0;
    const row = new Array(nC).fill(0);
    if (k > 0) { const d = 2 * vh(s.st); dpT += d; dpRet += d; s = adv(c, isA, mT, s, 0, d); }
    for (let jj = 0; jj < nC; jj++) {
      const j = fwd ? jj : nC - 1 - jj, n = c.nSub[j], dz = a.comp[j] / n;
      const sc = shell[j];
      const dAi = a.aiL * dz * a.Ntp, dAin = Math.PI * a.Di * dz * a.Ntp, dAr = a.arL * dz * a.Ntp, dAf = a.afL * dz * a.Ntp;
      const Rw = c.RwL / (dz * a.Ntp);
      const ua = (hi: number, ho: number) => {
        const eta = etaLowFin(g, a, ho), Aeff = dAr + eta * dAf;
        return 1 / (1 / (hi * dAi) + c.rfi / dAin + Rw + 1 / (ho * Aeff) + c.rfo / (dAr + dAf));
      };
      /** conductance of the step against all zones of the compartment and their effective temperature */
      const cell = (st: FState, dQguess: number) => {
        // the tube side first with the wall from the last fluxes, then the shell side with the tube-side resistance;
        // the wall lies between the two fluids
        const Tm = sc.s.T;
        const cl = (T: number, T2: number) => Math.min(Math.max(st.T, T2), Math.max(Math.min(st.T, T2), T));
        const TwI = hiP > 0 ? cl(st.T - dQguess / (hiP * dAi), Tm) : NaN;
        const hi = c.kT * hTube(c, st, mt, -dQguess / dAi, TwI);
        const eta = etaLowFin(g, a, hoP || 2000), Aeff = dAr + eta * dAf;
        const Rt = Aeff * (1 / (hi * dAi) + c.rfi / dAin + Rw);
        let UAs = 0, UT = 0, hoW = 0;
        for (const z of sc.zones) {
          const Tz = z.s.T;
          const TwO = hoP > 0 ? cl(Tz + dQguess / (hoP * Aeff), Tz) : NaN;
          const ho = c.kS * hShell(c, z, Math.abs(dQguess) / Aeff, TwO, st.T, Rt, hoP);
          const u = ua(hi, ho) * z.w;
          UAs += u; UT += u * Tz; hoW += z.w * ho;
        }
        return { hi, ho: hoW, UA: UAs, Ts: UT / UAs, Rt };
      };
      const AoStep = dAr + dAf;
      for (let i = 0; i < n; i++) {
        const st0 = s.st;
        const dQg = (qo > 0 ? qo : 1000 * Math.abs(st0.T - sc.s.T)) * AoStep * Math.sign(st0.T - sc.s.T);
        const c0 = cell(st0, dQg);
        let Ts = c0.Ts;
        const dT0 = st0.T - Ts;
        pinch = Math.min(pinch, Math.abs(dT0));
        const dQ0 = c0.UA * dT0;
        // predictor end state; friction and acceleration from it
        const s1 = adv(c, isA, mT, s, dQ0, 0);
        const fr = dpTube(c, st0, s1.st, mt, dz);
        const dT1 = s1.T - Ts;
        let dQ: number, hi = c0.hi, ho = c0.ho, UAm = c0.UA;
        if (dT0 * dT1 <= 0) dQ = dQ0 * dT0 / (dT0 - dT1 || 1e-12);
        else {
          // corrector: coefficients at the mid state
          const sm = adv(c, isA, mT, s, dQ0 / 2, (fr.f + fr.a) / 2);
          const cm = cell(sm.st, dQ0);
          hi = cm.hi; ho = cm.ho; UAm = cm.UA; Ts = cm.Ts;
          dQ = UAm * (st0.T + s1.T - 2 * Ts) / 2;
          if (dQ * dQ0 < 0) dQ = 0;
          if (Math.abs(dQ) > 1.5 * Math.abs(dQ0)) dQ = dQ0 * 1.5;
        }
        cs[j].Tt += st0.T; cs[j].Rt += c0.Rt; cs[j].qo += Math.abs(dQ) / AoStep; cs[j].n++;
        cs[j].UA += UAm; cs[j].TU += UAm * (Ts + dQ / UAm);
        const ratio = dQ0 !== 0 ? dQ / dQ0 : 1;
        const sE = adv(c, isA, mT, s, dQ, Math.max(0, fr.f + fr.a * ratio));
        dpT += s.p - sE.p;
        hiP = hi; hoP = ho;
        qo = Math.abs(dQ) / AoStep;
        Qc[j] += dQ; row[j] += dQ; Q += dQ; UA += UAm; nSteps++;
        hTsum += hi; hSsum += ho;
        if (isA) {
          const xm = Math.min(1, Math.max(0, (st0.x + sE.st.x) / 2));
          const rm = st0.ph === 'tp' && st0.sat ? rhoCharge(xm, st0.sat) : sE.st.ph === 'tp' && sE.st.sat ? rhoCharge(xm, sE.st.sat) : (st0.rho + sE.st.rho) / 2;
          charge += rm * a.Aca * dz * a.Ntp;
          if (st0.ph === 'tp' || sE.st.ph === 'tp') areaTP += AoStep;
        }
        if (keep) {
          const z = fwd ? zs[j] + (i + 0.5) * dz : zs[j + 1] - (i + 0.5) * dz;
          pts.push({ s: k * g.L + (fwd ? z : g.L - z), pass: k, comp: j, z, TT: (st0.T + sE.T) / 2 - K, TS: Ts - K, x: isA ? (st0.x + sE.st.x) / 2 : sc.s.st.x,
            p: isA ? (s.p + sE.p) / 2 : sc.s.p, hT: hi, hS: ho, U: UAm / AoStep, q: qo });
        }
        s = sE;
      }
    }
    cells.push(row);
  }
  const stats = cs.map(v => ({ Tt: v.Tt / Math.max(1, v.n), Rt: v.Rt / Math.max(1, v.n), qo: v.qo / Math.max(1, v.n), UA: v.UA, TtU: v.UA > 0 ? v.TU / v.UA : NaN }));
  return { Qc, out: s, dpT, dpRet, Q, UA, pts, charge, hTsum, hSsum, nSteps, pinch, areaTP, cells, stats };
}

// ---------------------------------------------------------------- fixed point of the compartment states
/** Anderson acceleration (type II, memory 5, mixing beta) of x = G(x); restarts from the best point when it stalls;
 *  returns the best x and its G output */
function anderson<T>(G: (x: number[]) => { y: number[]; aux: T }, x0: number[], tol: number, maxIt: number, beta = 0.6): { x: number[]; aux: T; it: number; res: number } {
  const M = 5;
  let x = x0.slice();
  let Xs: number[][] = [], Fs: number[][] = [];
  let best: { x: number[]; aux: T; res: number; it: number } | undefined;
  let it = 0;
  for (; it < maxIt; it++) {
    const r = G(x);
    const f = r.y.map((v, i) => v - x[i]);
    const res = Math.max(...f.map(Math.abs));
    if (!isFinite(res)) { if (best) return { ...best, it }; throw new Error('err.calc:shell iteration'); }
    if (!best || res < best.res) best = { x: x.slice(), aux: r.aux, res, it };
    if (res < tol) return { x, aux: r.aux, it: it + 1, res };
    if (Xs.length && (res > 4 * best.res || it - best.it > 12)) {
      // diverging or stalled: restart from the best point with a damped step
      Xs = []; Fs = [];
      const rb = best;
      x = rb.x.map((v, i) => v + 0.3 * (rb === best && rb.it === it ? f[i] : 0));
      best = { ...rb, it };
      continue;
    }
    Xs.push(x.slice()); Fs.push(f);
    if (Xs.length > M + 1) { Xs.shift(); Fs.shift(); }
    const mk = Fs.length - 1;
    if (mk === 0) { x = x.map((v, i) => v + beta * f[i]); continue; }
    const dF: number[][] = [], dX: number[][] = [];
    for (let q = 0; q < mk; q++) { dF.push(Fs[q + 1].map((v, i) => v - Fs[q][i])); dX.push(Xs[q + 1].map((v, i) => v - Xs[q][i])); }
    const A = dF.map(u => dF.map(v => u.reduce((s, ui, i) => s + ui * v[i], 0)));
    const b = dF.map(u => u.reduce((s, ui, i) => s + ui * f[i], 0));
    const tr = A.reduce((s, row, i) => s + row[i], 0) / mk;
    for (let q = 0; q < mk; q++) A[q][q] += 1e-10 * tr + 1e-300;
    const gam = solveLin(A, b);
    if (!gam) { x = x.map((v, i) => v + beta * f[i]); Xs = []; Fs = []; continue; }
    x = x.map((v, i) => v + beta * f[i] - gam.reduce((s, gq, q) => s + gq * (dX[q][i] + beta * dF[q][i]), 0));
  }
  return { ...best!, it };
}
function solveLin(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (!(Math.abs(M[p][i]) > 1e-300)) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = i + 1; r < n; r++) { const f = M[r][i] / M[i][i]; for (let q = i; q <= n; q++) M[r][q] -= f * M[i][q]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let q = i + 1; q < n; q++) s -= M[i][q] * x[q]; x[i] = s / M[i][i]; }
  return x.every(isFinite) ? x : null;
}

interface Solve1 {
  r: MarchOut; shell: ShellC[]; shellOut: St; tubeIn: St; dpS: number; x: number[]; it: number; n: number; pInA: number; res: number;
}
/** a solution at the flow mA of side A */
function solveAtFlow(c: Ctx, mA: number, hInA: number, pFix: { pIn?: number; pOut?: number }, keep: boolean, warm?: number[]): Solve1 {
  const a = c.a, nC = a.comp.length, aTube = c.aTube;
  const mT = aTube ? mA : c.mB, mS = aTube ? c.mB : mA;
  const withDp = aTube && pFix.pIn === undefined;
  const pS = aTube ? c.pB : pFix.pIn!;
  // scaled unknowns: the outlet of every compartment (shell B: T in K; shell A: h in kJ/kg), then the tube-side Δp of
  // side A (kPa)
  const sc = aTube ? 1 : 1e3;
  const inS = aTube ? c.TBin : hInA;
  const x0 = warm && warm.length === nC + (withDp ? 1 : 0) ? warm.slice() : [...new Array(nC).fill(inS / sc), ...(withDp ? [0] : [])];
  let marches = 0;
  let stats: MarchOut['stats'] | undefined, freeze = false;
  // the compartment outlets lie between the inlet of the shell fluid and the state it would have at the inlet
  // temperature of the tube fluid
  let bLo: number, bHi: number;
  {
    const pA = pFix.pIn ?? pFix.pOut!;
    const other = aTube ? c.F.ph(pA, hInA).T : hAtB(c, pS, hInA);
    bLo = Math.min(inS, other) / sc; bHi = Math.max(inS, other) / sc;
    const pad = aTube ? 0.5 : 0.5; bLo -= pad; bHi += pad;
  }
  // the tube-side Δp of a DX evaporator (kPa): not below zero, not past the critical pressure or 80 % of the outlet pressure
  const dpCap = withDp ? Math.max(1, Math.min(0.8 * pFix.pOut!, 0.95 * c.F.pc - pFix.pOut!) / 1e3) : 0;
  const clampX = (x: number[]) => x.map((v, i) => (i < nC ? Math.min(bHi, Math.max(bLo, v)) : Math.min(dpCap, Math.max(0, v))));
  const build = (x: number[], inT: St): ShellC[] => {
    const shell = new Array<ShellC>(nC);
    let sIn = inS;
    for (const j of c.order) {
      const out = x[j] * sc;
      const st = stats?.[j];
      shell[j] = aTube ? compB(c, sIn, out, pS, mS, st ? { Tt: st.TtU, UA: st.UA } : undefined) : compA(c, sIn, out, pS, mS, st ? (st.UA > 0 ? st.TtU : st.Tt) : inT.T, st?.Rt ?? 3e-4, st?.qo ?? 0, st?.UA ?? 0);
      sIn = out;
    }
    return shell;
  };
  const G = (x0: number[]) => {
    const x = clampX(x0);
    const pInT = aTube ? (pFix.pIn ?? pFix.pOut! + (x[nC] ?? 0) * 1e3) : c.pB;
    const inT = aTube ? stA(c, pInT, hInA) : stB(c, c.TBin, c.pB);
    const shell = build(x, inT);
    const r = march(c, mT, inT, shell, false);
    marches++;
    if (!freeze) stats = r.stats;
    // energy balance of the compartments in the shell flow order
    const y = new Array(x.length).fill(0);
    let sIn = inS;
    for (const j of c.order) {
      const out = aTube ? adv(c, false, mS, stB(c, sIn, pS), -r.Qc[j], 0).T : sIn + r.Qc[j] / mS;
      y[j] = out / sc;
      sIn = out;
    }
    if (withDp) y[nC] = r.dpT / 1e3;
    // the zone shares use the last march; hold them once the states are close, so that the map is fixed
    // (B in the shell: its driving temperatures use the stats too, so hold them only once the states are close)
    if (!freeze && Math.max(...y.map((v, i) => Math.abs(v - x[i]))) < (aTube ? 0.02 : 0.3)) freeze = true;
    return { y, aux: { r, shell, inT, sOut: sIn } };
  };
  let sol = anderson(G, x0, 1e-3, 120);
  if (sol.res >= 1e-3 && warm) {
    stats = undefined; freeze = false;
    const cold = anderson(G, [...new Array(nC).fill(inS / sc), ...(withDp ? [0] : [])], 1e-3, 120);
    if (cold.res < sol.res) sol = { ...cold, it: cold.it + sol.it };
  }
  // a balance reached only with an outlet beyond the inlet temperature of the other stream (a compartment too large for
  // its flow) is no solution: that distance counts as the residual
  const xIn = clampX(sol.x);
  sol.res = Math.max(sol.res, ...sol.x.map((v, i) => Math.abs(v - xIn[i])));
  const aux = sol.aux;
  let r = aux.r, shell = aux.shell;
  if (keep) {
    shell = build(clampX(sol.x), aux.inT);
    r = march(c, mT, aux.inT, shell, true); marches++;
  }
  // shell-side pressure drop by compartments, with the local state
  let dpS = 0;
  for (let j = 0; j < nC; j++) {
    const st = shell[j].s.st;
    const pr = st.ph === 'tp' && st.sat ? { mu: 1 / (st.x / st.sat.muv + (1 - st.x) / st.sat.mul), rho: rhoH(st) } : { mu: st.mu, rho: st.rho };
    const o = st.ph === 'tp' ? bdH(c.g, a, mS, { mu: pr.mu, k: st.k, cp: st.sat!.cpl }) : shell[j].bd;
    const d = bdDp(c.g, a, j, mS, pr, o);
    dpS += d.cross + d.win;
  }
  const sOutV = aux.sOut;
  if (!aTube && pS - dpS < c.pAmin) throw new Error('err.dp');
  const shellOut = aTube ? stB(c, sOutV, pS - dpS) : stA(c, Math.max(1e3, pS - dpS), sOutV);
  return { r, shell, shellOut, tubeIn: aux.inT, dpS, x: sol.x, it: sol.it, n: marches, pInA: aTube ? aux.inT.p : pS, res: sol.res };
}

// ---------------------------------------------------------------- driver
export function solveShell(inp: ShellInput): ShellResult {
  const g = inp.geom, warn: string[] = [];
  const ge = shellGeomErrors(g);
  let a: ShellAreas;
  try { a = shellAreas(g); } catch { a = {} as ShellAreas; }
  const empty = (err: string): ShellResult => ({
    ok: false, err, warn, a, m: 0, Q: 0, ref: {} as ShellResult['ref'], sec: {} as ShellResult['sec'], tube: {} as ShellResult['tube'],
    shell: {} as ShellResult['shell'], U: 0, UA: 0, lmtd: NaN, pinch: NaN, areaTP: 0, profile: [], cells: [], evals: 0, marches: 0, iters: 0,
  });
  if (ge.length) return empty(ge[0]);
  if ((inp.kind === 'evap' || inp.kind === 'gc') && inp.placeA !== 'tube') return empty('err.st.place');
  if (g.Nt > a.NtMax * 1.05) warn.push('w.st.ntmax:' + a.NtMax);
  if (g.Lbc < Math.max(0.05, 0.2 * g.Ds)) warn.push('w.st.lbcmin');
  if (g.Lbc > g.Ds) warn.push('w.st.lbcmax');
  let F: Fluid, S: Fluid;
  try { F = getFluid(inp.fluid); S = getFluid(inp.sec.fluid); } catch { return empty('err.fluid'); }
  if (F.mix) {
    if (inp.kind === 'gc') return empty('err.mixgc');
    if (F.mix.est) warn.push('w.bipest');
    const tLow = Math.min(inp.te ?? 99, inp.tc ?? 99) + K;
    if (F.mix.f.some(f => f.spec.name === 'CarbonDioxide') && tLow < 225) return empty('err.mixlow');
  }
  try {
    const pB = inp.sec.p ?? 3e5, TBin = inp.sec.tIn + K;
    let TBmin = 273.16 + 0.05, TBmax = 600;
    if (S.incomp) { TBmin = S.tFreeze() + 0.05; TBmax = S.A.Tmax() - 0.05; }
    else { try { TBmax = Math.min(S.Tc - 1, S.pSat(S.Tc - 1, 0) > pB ? S.sat(pB).Tl - 0.5 : S.Tc - 1); } catch { /* keep */ } if (inp.sec.fluid.name !== 'Water') TBmin = 0; }
    if (TBin < TBmin || TBin > TBmax) return empty('err.secT:' + (TBmin - K - 0.05).toFixed(1) + ' … ' + (TBmax - K + 0.05).toFixed(1));
    const cache = new Map<number, { rho: number; mu: number; k: number; cp: number }>();
    const bProps = (T: number) => {
      const key = Math.round(Math.min(TBmax, Math.max(TBmin, T)) * 20);
      let v = cache.get(key);
      if (!v) { const pr = S.propsPT(pB, key / 20); v = { rho: pr.rho, mu: pr.mu, k: pr.k, cp: pr.cp }; cache.set(key, v); }
      return v;
    };
    const b0 = bProps(TBin);
    const mB = inp.sec.V / 3600 * b0.rho;
    if (!(mB > 0)) return empty('err.sec');
    const aTube = inp.placeA === 'tube';
    const nPass = Math.max(6, Math.min(120, Math.round(inp.nseg ?? Math.max(12, 48 / Math.sqrt(g.Np)))));
    const nSub = a.comp.map(L => Math.max(1, Math.round(nPass * L / g.L)));
    // shell flow order: counter = the shell inlet at the end where the tubes leave
    const tubeOutAtL = g.Np % 2 === 1;
    const startAtL = inp.arrangement === 'counter' ? tubeOutAtL : !tubeOutAtL;
    const order = a.comp.map((_, i) => (startAtL ? a.comp.length - 1 - i : i));
    const TA0 = (inp.kind === 'evap' ? inp.te ?? inp.sec.tIn : inp.tIn ?? inp.sec.tIn) + K;
    const c: Ctx = {
      inp, g, a, F, S, aTube, mB, pB, TBin, TBmin, TBmax, bProps, nSub, order,
      hc: !!(HC.has(inp.fluid.name) || inp.fluid.mix?.ids.every(id => HC.has(id))),
      RwL: Math.log(a.Dr / a.Di) / (2 * Math.PI * g.kTube), rfi: inp.rfi ?? 0, rfo: inp.rfo ?? 0, kT: inp.kT ?? 1, kS: inp.kS ?? 1,
      mixc: inp.mixCorr !== false, pAmin: 0, hAmin: -Infinity, frozeA: false, mfOut: new Set(), nb: { pr: 0, M: molarMass(F) },
      Tlo: Math.min(TBin, TA0), Thi: Math.max(TBin, TA0),
    };
    // inlet of side A (as in the plate model)
    let hIn: number, pFix: { pIn?: number; pOut?: number };
    const range = inp.kind === 'liq' ? F.liqRange() : null, lo = range?.lo ?? (inp.fluid.name === 'Water' ? 0.01 : -Infinity), hi = range?.hi ?? Infinity;
    const liqText = range?.text ?? lo.toFixed(1) + ' … ';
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
      if (range && (inp.tIn < lo || inp.tIn > hi)) return empty('err.liqT:' + liqText);
      if (inp.kind === 'gc' && !(inp.pIn! > F.pc)) warn.push('w.gcsub');
      hIn = F.hPT(inp.pIn!, inp.tIn + K);
    }
    c.pAmin = 0.25 * (pFix.pIn ?? pFix.pOut!);
    let tAmin = NaN;
    if (inp.kind === 'liq') {
      if (inp.tIn! < lo || inp.tIn! > hi) return empty('err.liqT:' + liqText);
      if (inp.target.by === 'tout' && (inp.target.v < lo || inp.target.v > hi)) return empty('err.liqOut:' + liqText);
      if (Number.isFinite(lo)) { tAmin = lo; try { c.hAmin = F.hPT(pFix.pIn!, lo + K + 0.05); } catch { /* no limit */ } }
      if (F.ph(pFix.pIn!, hIn).ph === 'tp') return empty('err.in');
    }
    const hTarget = (pOut: number): number => {
      const t = inp.target;
      if (t.by === 'sh') { const s = F.sat(pOut); return F.hPT(pOut, s.Tv + Math.max(0.05, t.v)); }
      if (t.by === 'x') { const s = F.sat(pOut); return s.hl + Math.min(1, Math.max(0.01, t.v)) * (s.hv - s.hl); }
      if (t.by === 'sc') { const s = F.sat(pOut); return F.hPT(pOut, s.Tl - Math.max(0.05, t.v)); }
      if (t.by === 'tout') return F.hPT(pOut, t.v + K);
      return NaN;
    };
    {
      const t = inp.target, v = 'v' in t ? t.v : NaN, tB = inp.sec.tIn, f1 = (x: number) => x.toFixed(1);
      if (inp.target.by === 'x' && (inp.kind !== 'evap' || !(v >= 0.01 && v <= 1))) return empty('err.xout');
      // the outlet quality must lie above the inlet quality (the refrigerant only gains vapour)
      if (inp.target.by === 'x') { const s0 = F.sat(F.pSat(inp.te! + K, 1)), xi = (hIn - s0.hl) / (s0.hv - s0.hl); if (v <= xi + 0.02) return empty('err.xin:' + xi.toFixed(2)); }
      if (t.by === 'sh' && inp.kind === 'evap' && inp.te! + v >= tB) return empty('err.shmax:' + f1(tB - inp.te!));
      if (t.by === 'sc' && inp.kind === 'cond') {
        // the liquid leaves at the bubble point − sc (a blend's bubble point lies below tc by its glide)
        let tb = inp.tc!; try { tb = F.sat(F.pSat(inp.tc! + K, 1)).Tl - K; } catch { /* pure */ }
        if (tb - v <= tB) return empty('err.scmax:' + f1(tb - tB));
      }
      if (t.by === 'tout' && inp.kind === 'evap' && v <= inp.te!) return empty('err.toutte:' + f1(inp.te!));
      if (t.by === 'tout') {
        const heat = inp.kind === 'liq' ? inp.tIn! < tB : inp.kind === 'evap';
        if (heat ? v >= tB : v <= tB) return empty((heat ? 'err.toutmax:' : 'err.toutmin:') + f1(tB));
      }
    }
    let evals = 0, marches = 0, iters = 0;
    let warm: number[] | undefined;
    const run = (m: number, keep = false) => {
      evals++;
      const s = solveAtFlow(c, m, hIn, pFix, keep, warm);
      marches += s.n; iters += s.it;
      warm = s.x;
      return s;
    };
    const outA = (s: Solve1) => (aTube ? { h: s.r.out.h, p: s.r.out.p } : { h: s.shellOut.h, p: s.shellOut.p });
    let m: number;
    if (inp.target.by === 'm') {
      if (!(inp.m! > 0)) return empty('err.m');
      m = inp.m!;
    } else {
      const sign = inp.kind === 'evap' || (inp.kind === 'liq' && inp.tIn! < inp.sec.tIn) ? 1 : -1;
      let lastErr = '';
      const trial = (mm: number): Trial<Solve1> => {
        try { const s = run(mm); const o = outA(s); return { s, f: sign * (o.h - hTarget(o.p)) }; }
        catch (e) { lastErr = errText(e); warm = undefined; return { s: null, f: FAIL }; }
      };
      const TA = inp.kind === 'evap' ? inp.te! : inp.kind === 'cond' ? inp.tc! : inp.tIn!;
      const qGuess = 0.6 * mB * b0.cp * Math.abs(inp.sec.tIn - TA);
      let dh = Math.abs(hTarget(pFix.pIn ?? pFix.pOut!) - hIn);
      if (!(dh > 1)) dh = 1e5;
      const m0 = inp.m && inp.m > 0 ? inp.m : qGuess / dh;
      const sol = flowRoot(trial, m0);
      if ('none' in sol) return empty(lastErr ? errCode(lastErr) : 'err.target');
      let best: FlowEnd<Solve1> = sol;
      // the target lies only beyond a flow that fails (usually the pressure drop): report that failure
      if (!best.r.s || (Math.abs(best.r.f) > 2000 && (!sol.a.r.s || !sol.b.r.s) && lastErr)) return empty(errCode(lastErr));
      // a single-phase side in laminar–turbulent transition can make the outlet turn back with the flow: then there
      // are more roots above this one. The one at the largest flow (turbulent) is the design point; the lower one is
      // named in a warning
      if (inp.kind === 'liq' || inp.kind === 'gc') {
        for (const k of [1.5, 2, 3, 4, 6, 8, 12, 16]) {
          const mk = best.m * k, rk = trial(mk);
          if (!rk.s) break;
          if (rk.f > 0) {
            const up = flowRoot(trial, mk, { first: rk });
            if (!('none' in up) && up.r.s && Math.abs(up.r.f) < 2000) { warn.push('w.st.roots:' + (best.m * 3600).toFixed(0)); best = up; }
            break;
          }
        }
      }
      m = best.m;
      warm = best.r.s!.x;
    }
    c.frozeA = false; c.mfOut.clear(); c.nb.hit = false;
    const fin = run(m, true);
    // the residual is in K (B in the shell), kJ/kg (A in the shell) and kPa (DX inlet pressure): a stall at a few
    // hundredths is harmless (a kink of the correlations near dry-out), tenths are not
    if (fin.res >= 0.2) return empty('err.st.conv');
    const r = fin.r;
    // side A in and out
    const pInA = fin.pInA;
    const oA = outA(fin);
    const stIn = F.ph(pInA, hIn), stOut = oA.h < c.hAmin ? stA(c, oA.p, oA.h).st : F.ph(oA.p, oA.h);
    const sh = stOut.sat && stOut.ph === 'v' ? stOut.T - stOut.sat.Tv : NaN;
    const sc = stOut.sat && stOut.ph === 'l' ? stOut.sat.Tl - stOut.T : NaN;
    const TBout = aTube ? fin.shellOut.T : r.out.T;
    const dpA = aTube ? r.dpT : fin.dpS, dpB = aTube ? fin.dpS : r.dpT;
    const UA = r.UA, U = UA / a.Ao, lmtd = Math.abs(r.Q) / UA;
    // velocities and Reynolds numbers
    const mT = aTube ? m : mB, mS = aTube ? mB : m;
    const mt = mT / a.Ntp, Gt = mt / a.Aca;
    const rhoT = Math.min(rhoH(fin.tubeIn.st), rhoH(r.out.st));
    const muT = aTube ? (stIn.ph === 'tp' && stIn.sat ? stIn.sat.mul : stIn.mu) : fin.tubeIn.st.mu;
    const ReT = Gt * a.Dh / muT;
    const midS = fin.shell[Math.floor(fin.shell.length / 2)];
    const bdM = midS.bd;
    const rhoS = Math.min(...fin.shell.map(s => rhoH(s.s.st)));
    const vCross = mS / (a.bd.Sm * rhoS), vWin = mS / (a.bd.Sw * rhoS);
    if (bdM.Re < 100) warn.push('w.st.lamS');
    if (aTube && ReT < 2300 && (inp.kind === 'liq' || inp.kind === 'gc')) warn.push('w.st.lamT');
    if (!aTube && ReT < 2300) warn.push('w.st.lamT');
    if (S.incomp && Math.min(...r.pts.map(p => Math.min(p.TT, p.TS))) < TBmin - K) warn.push('w.pl.freezeB:' + (TBmin - K - 0.05).toFixed(1));
    if (inp.kind === 'evap' && inp.sec.fluid.name === 'Water' && !inp.sec.fluid.incomp && Math.min(...r.pts.map(p => p.TT)) < 0.5) warn.push('w.pl.freeze');
    // the pressure drop lifts the inlet saturation t above the source: the refrigerant would heat side B
    if (inp.kind === 'evap' && stIn.sat && stIn.sat.Tl > TBin) return empty('err.dp');
    if (inp.kind === 'liq' && F.incomp && stOut.T > F.A.Tmax()) return empty('err.liqOut:' + liqText);
    if (fin.res >= 0.02) warn.push('w.st.conv');
    if (inp.target.by !== 'm') {
      // the outlet must meet the target: a flow search that ended away from it is a failure, not an answer
      const tgt = inp.target, dev = tgt.by === 'sh' ? sh - tgt.v : tgt.by === 'sc' ? sc - tgt.v : tgt.by === 'x' ? stOut.x - tgt.v : stOut.T - K - tgt.v;
      if (!(Math.abs(dev) <= (tgt.by === 'x' ? 0.02 : Math.max(0.3, 0.05 * Math.abs(tgt.v))))) return empty('err.target');
    }
    if (c.frozeA) warn.push('w.st.freezeA:' + tAmin.toFixed(1));
    // a low outlet quality needs a large flow: the inlet saturation t rises far above the outlet one
    if (inp.target.by === 'x' && stIn.sat && stOut.sat && stIn.sat.Tv - stOut.sat.Tv > 5) warn.push('w.xlow:' + (stIn.sat.Tv - stOut.sat.Tv).toFixed(1));
    if (c.nb.hit) warn.push('w.nbfloor');
    if (g.inner === 'microfin' && g.mf) {
      const mf = g.mf;
      if (mf.nf < 40 || mf.nf > 82) c.mfOut.add('nf');
      if (mf.e < 0.10e-3 || mf.e > 0.26e-3) c.mfOut.add('e');
      if (mf.apex < 11 || mf.apex > 66) c.mfOut.add('β');
      if (c.mfOut.size) warn.push('w.mf.range:' + [...c.mfOut].join(', '));
    }
    { const dB = aTube ? fin.dpS : r.dpT; if (dB > 0.5 * c.pB) warn.push('w.st.dpB'); }
    let chargeA = r.charge;
    if (!aTube) for (let j = 0; j < fin.shell.length; j++) {
      const st = fin.shell[j].s.st;
      chargeA += (st.ph === 'tp' && st.sat ? rhoCharge(st.x, st.sat) : st.rho) * a.Vs * a.comp[j] / g.L;
    }
    const nS = Math.max(1, r.nSteps);
    const hA = aTube ? r.hTsum / nS : r.hSsum / nS, hB = aTube ? r.hSsum / nS : r.hTsum / nS;
    const vA = aTube ? Gt / rhoT : vCross, vB = aTube ? vCross : Gt / rhoT;
    return {
      ok: true, warn, a, m, Q: r.Q * (aTube ? 1 : -1) * 1, evals, marches, iters,
      ref: {
        pIn: pInA, pOut: oA.p, tIn: stIn.T - K, tOut: stOut.T - K, hIn, hOut: oA.h, xIn: stIn.x, xOut: stOut.x, sh, sc,
        dp: dpA, G: aTube ? Gt : mS / a.bd.Sm, hMean: hA, charge: chargeA,
        tSatIn: stIn.sat ? (inp.kind === 'cond' ? stIn.sat.Tv : stIn.sat.Tl) - K : NaN, tSatOut: stOut.sat ? (inp.kind === 'evap' ? stOut.sat.Tv : stOut.sat.Tl) - K : NaN,
        glide: (inp.kind === 'evap' ? stOut.sat : stIn.sat)?.glide ?? 0,
        phOut: stOut.ph, v: vA, Re: aTube ? ReT : bdM.Re,
      },
      sec: { m: mB, V: inp.sec.V, tIn: inp.sec.tIn, tOut: TBout - K, dp: dpB, hMean: hB, Re: aTube ? bdM.Re : ReT, v: vB },
      tube: { side: aTube ? 'A' : 'B', G: Gt, v: Gt / rhoT, Re: ReT, dp: r.dpT, dpRet: r.dpRet, hMean: r.hTsum / nS },
      shell: { side: aTube ? 'B' : 'A', Re: bdM.Re, vCross, vWin, dp: fin.dpS, hMean: r.hSsum / nS, bd: bdM },
      U, UA, lmtd, pinch: r.pinch, areaTP: aTube ? r.areaTP / a.Ao : fin.shell.filter(s => s.s.st.ph === 'tp').length / fin.shell.length, profile: r.pts, cells: r.cells,
    };
  } catch (e) {
    return empty(errCode(errText(e)));
  }
}
