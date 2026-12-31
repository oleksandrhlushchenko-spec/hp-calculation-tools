// Brazed plate heat exchanger with chevron plates: one pass, counterflow or parallel flow. Side A (the refrigerant,
// or a liquid) and side B (water or a glycol solution) alternate in the N − 1 channels of a pack of N plates. The
// flow length is cut into segments; in each the local coefficients of both sides give U and the heat (trapezoidal
// step), the refrigerant pressure falls with the friction of the channel. In counterflow the outlet temperature of
// side B is found by shooting, the inlet pressure of side A by fixed point; the flow of side A by the outlet target.
//
// Correlations (published papers; formulas cross-checked against the MIT-licensed libraries ht and fluids by
// C. Bell and the MIT-licensed thesis code of H. Wu, 2026):
// - single phase: Martin H. (1996) Chem. Eng. Process. 35:301–310, in the form of the VDI Heat Atlas (2010), B6:
//   Nu = 0.122 Pr^1/3 (ξ Re² sin 2φ)^0.374, ξ from Martin's friction model (Darcy);
// - flow boiling: Amalfi R.L., Vakili-Farahani F., Thome J.R. (2016) Int. J. Refrig. 61:185–203, h and friction;
// - condensation: Longo G.A., Righetti G., Zilio C. (2015) Int. J. Heat Mass Transfer 82:530–536: forced
//   convection above Re_eq = 1600, Nusselt film below (blended 1400–1800);
// - enlargement factor and hydraulic diameter: Martin (1996), Φ from the sinusoidal corrugation;
// - port pressure loss: 1.4 velocity heads, Shah & Focke (1988) as in the VDI Heat Atlas.
import { getFluid, type Fluid, type FState, type Sat, type FluidSpec } from './fluid';
import { flowRoot, errCode, errText, FAIL, type Trial } from './flow';
import { rhoCharge } from './refside';
import type { Kind, Target } from './coil';
import { fBoilMix, hCondMix } from './glide';

const K = 273.15, GRAV = 9.81;

export interface PlateGeom {
  /** plates in the pack (end plates included) */
  N: number;
  /** flow length, port centre to port centre, m */
  L: number;
  /** channel width, m */
  W: number;
  /** pressing depth = channel gap, m */
  b: number;
  /** corrugation pitch (wavelength), m */
  lam: number;
  /** chevron angle to the flow direction, degrees (30 soft … 65 hard) */
  beta: number;
  /** plate thickness, m */
  t: number;
  /** plate conductivity, W/(m K) */
  kPlate: number;
  /** port diameter, m */
  Dp: number;
  /** enlargement factor; computed from b and lam when not given */
  phi?: number;
  /** side B gets the larger half of the channels (else side A) */
  moreB?: boolean;
}

export interface PlateAreas {
  phi: number; Dh: number; Ach: number; nA: number; nB: number; Aplate: number; A: number; Vch: number; Aport: number;
}
export function plateAreas(g: PlateGeom): PlateAreas {
  const X = Math.PI * g.b / g.lam;
  const phi = g.phi && g.phi > 1 ? g.phi : (1 + Math.sqrt(1 + X * X) + 4 * Math.sqrt(1 + X * X / 2)) / 6;
  const nCh = g.N - 1, half = Math.floor(nCh / 2);
  const nA = g.moreB === false ? nCh - half : half, nB = nCh - nA;
  const Aplate = phi * g.L * g.W;
  return { phi, Dh: 2 * g.b / phi, Ach: g.b * g.W, nA, nB, Aplate, A: (g.N - 2) * Aplate, Vch: g.b * g.W * g.L, Aport: Math.PI * g.Dp * g.Dp / 4 };
}
export function plateGeomErrors(g: PlateGeom): string[] {
  const e: string[] = [];
  if (!(g.N >= 4 && Number.isInteger(g.N))) e.push('err.pl.N');
  if (!(g.L > 0.02 && g.W > 0.01)) e.push('err.pl.LW');
  if (!(g.b > 0.3e-3 && g.b < 10e-3)) e.push('err.pl.b');
  if (!(g.lam > g.b)) e.push('err.pl.lam');
  if (!(g.beta >= 10 && g.beta <= 80)) e.push('err.pl.beta');
  if (!(g.t > 0 && g.kPlate > 0 && g.Dp > 2e-3)) e.push('err.pl.t');
  return e;
}

// ---------------------------------------------------------------- correlations
/** Martin (VDI Heat Atlas) Darcy friction factor of a chevron channel; beta from the flow direction, degrees */
export function fMartin(Re: number, beta: number): number {
  const p = beta * Math.PI / 180;
  let f0: number, f1: number;
  if (Re < 2000) { f0 = 64 / Re; f1 = 597 / Re + 3.85; }
  else { f0 = Math.pow(1.8 * Math.log10(Re) - 1.5, -2); f1 = 39 * Math.pow(Re, -0.289); }
  const r = Math.cos(p) / Math.sqrt(0.18 * Math.tan(p) + 0.36 * Math.sin(p) + f0 / Math.cos(p)) + (1 - Math.cos(p)) / Math.sqrt(3.8 * f1);
  return 1 / (r * r);
}
/** single-phase coefficient (Martin), W/(m² K), and the Darcy friction factor */
export function hMartin(G: number, Dh: number, beta: number, pr: { mu: number; k: number; cp: number }): { h: number; f: number; Re: number } {
  const Re = Math.max(1, G * Dh / pr.mu), Pr = pr.cp * pr.mu / pr.k;
  const f = fMartin(Re, beta);
  const Nu = 0.122 * Math.cbrt(Pr) * Math.pow(f * Re * Re * Math.sin(2 * beta * Math.PI / 180), 0.374);
  return { h: Nu * pr.k / Dh, f, Re };
}
const sigmaOf = (s: Sat) => (s.sigma > 0 ? s.sigma : 0.01);
/** flow boiling, Amalfi et al. (2016): h, W/(m² K), and the Darcy friction factor of the two-phase flow */
export function hAmalfi(x: number, G: number, Dh: number, s: Sat, q: number, beta: number): { h: number; f: number } {
  const xx = Math.min(0.995, Math.max(0.005, x)), sig = sigmaOf(s);
  const rhom = 1 / (xx / s.rhov + (1 - xx) / s.rhol);
  const Bd = (s.rhol - s.rhov) * GRAV * Dh * Dh / sig;
  const Bo = Math.max(1, q) / (G * (s.hv - s.hl));
  const We = G * G * Dh / (rhom * sig);
  const rs = s.rhol / s.rhov, bs = beta / 70;
  const Nu = Bd < 4
    ? 982 * Math.pow(bs, 1.101) * Math.pow(We, 0.315) * Math.pow(Bo, 0.320) * Math.pow(rs, -0.224)
    : 18.495 * Math.pow(bs, 0.248) * Math.pow(G * xx * Dh / s.muv, 0.135) * Math.pow(G * Dh / s.mul, 0.351) * Math.pow(Bd, 0.235) * Math.pow(Bo, 0.198) * Math.pow(rs, -0.223);
  const C = 2.125 * Math.pow(bs, 9.993) + 0.955;
  const f = 4 * C * 15.698 * Math.pow(We, -0.475) * Math.pow(Bd, 0.255) * Math.pow(rs, -0.571);
  return { h: Nu * s.kl / Dh, f };
}
/** condensation, Longo et al. (2015): forced convection above Re_eq 1600, Nusselt film below; q is the local flux.
 *  Longo give h = 1.875 Φ (λ/d) Re_eq^0.445 Pr^⅓ with d = 2b on the projected plate area; here h is on the enlarged
 *  area (Φ times the projected one), so Φ drops out and d = 2b (= Dh·Φ). The film branch has no Φ on that basis. */
export function hLongo(x: number, G: number, Dh: number, s: Sat, q: number, phi: number, L: number): number {
  const xx = Math.min(1, Math.max(0, x));
  const d = Dh * phi;
  const Req = G * ((1 - xx) + xx * Math.sqrt(s.rhol / s.rhov)) * d / s.mul;
  const Prl = s.cpl * s.mul / s.kl;
  const hfc = 1.875 * (s.kl / d) * Math.pow(Req, 0.445) * Math.cbrt(Prl);
  // Nusselt: h = 0.943 [k³ ρl (ρl − ρv) g r / (μ ΔT L)]^¼ with ΔT = q/h
  const C = 0.943 * Math.pow(s.kl ** 3 * s.rhol * (s.rhol - s.rhov) * GRAV * (s.hv - s.hl) / (s.mul * L), 0.25);
  const hN = Math.pow(C, 4 / 3) * Math.pow(Math.max(50, q), -1 / 3);
  const w = Math.min(1, Math.max(0, (Req - 1400) / 400));
  return (1 - w) * hN + w * hfc;
}
/** flow boiling, Yan & Lin (1999) Int. J. Heat Mass Transfer 42:993–1006 (R134a), form as in ht */
export function hYanEvap(x: number, G: number, Dh: number, s: Sat, q: number): number {
  const xx = Math.min(0.995, Math.max(0.005, x));
  const Geq = G * ((1 - xx) + xx * Math.sqrt(s.rhol / s.rhov));
  const Reeq = Geq * Dh / s.mul, Re = G * Dh / s.mul, Bo = Math.max(1, q) / (Geq * (s.hv - s.hl)), Pr = s.cpl * s.mul / s.kl;
  return 1.926 * (s.kl / Dh) * Reeq * Math.cbrt(Pr) * Math.pow(Bo, 0.3) / Math.sqrt(Re);
}
/** condensation, Yan, Lio & Lin (1999) Int. J. Heat Mass Transfer 42:1137–1146 (R134a): Nu = 4.118 Re_eq^0.4 Pr^1/3 */
export function hYanCond(x: number, G: number, Dh: number, s: Sat): number {
  const xx = Math.min(1, Math.max(0, x));
  const Reeq = G * ((1 - xx) + xx * Math.sqrt(s.rhol / s.rhov)) * Dh / s.mul, Pr = s.cpl * s.mul / s.kl;
  return 4.118 * (s.kl / Dh) * Math.pow(Reeq, 0.4) * Math.cbrt(Pr);
}
export type PlEvapCorr = 'amalfi' | 'yan';
export type PlCondCorr = 'longo' | 'yan';
/** homogeneous two-phase friction (McAdams viscosity), Darcy factor of Martin */
function fHomog(x: number, G: number, Dh: number, s: Sat, beta: number): { f: number; rhom: number } {
  const xx = Math.min(1, Math.max(0, x));
  const mu = 1 / (xx / s.muv + (1 - xx) / s.mul), rhom = 1 / (xx / s.rhov + (1 - xx) / s.rhol);
  return { f: fMartin(Math.max(1, G * Dh / mu), beta), rhom };
}

// ---------------------------------------------------------------- input and result
export interface Side {
  fluid: FluidSpec;
  /** inlet temperature, °C */
  tIn: number;
  /** volume flow at the inlet, m³/h */
  V: number;
  /** pressure, Pa */
  p?: number;
}
export interface PlateInput {
  geom: PlateGeom;
  kind: Kind;
  /** side A: refrigerant (evap, cond, gc) or a liquid (liq) */
  fluid: FluidSpec;
  te?: number; xIn?: number; tLiq?: number; tc?: number; pIn?: number; tIn?: number; m?: number;
  target: Target;
  /** side B: water or a glycol solution */
  sec: Side;
  arrangement: 'counter' | 'parallel';
  nseg?: number;
  /** fouling resistance on the sides, m² K/W */
  rf?: number;
  /** multipliers of the coefficients (calibration) */
  kA?: number; kB?: number;
  evapCorr?: PlEvapCorr; condCorr?: PlCondCorr;
  /** heat transfer area multiplier at the same channel flows (for the area margin) */
  aScale?: number;
  /** false: no glide corrections of α for mixtures (for comparisons) */
  mixCorr?: boolean;
}
export interface PlatePt { z: number; TA: number; TB: number; x: number; p: number; hA: number; hB: number; U: number; q: number }
export interface PlateResult {
  ok: boolean; err?: string; warn: string[];
  a: PlateAreas;
  m: number; Q: number;
  ref: {
    pIn: number; pOut: number; tIn: number; tOut: number; hIn: number; hOut: number; xIn: number; xOut: number;
    sh: number; sc: number; dp: number; dpPort: number; G: number; hMean: number; charge: number; tSatIn: number; tSatOut: number; glide: number;
    phOut: FState['ph']; vPort: number; vCh: number; Re: number;
  };
  sec: { m: number; V: number; tIn: number; tOut: number; dp: number; dpPort: number; G: number; hMean: number; Re: number; vPort: number; vCh: number };
  U: number; UA: number; lmtd: number; pinch: number; areaTP: number;
  profile: PlatePt[]; evals: number; marches: number;
}

// ---------------------------------------------------------------- solver
export interface Ctx {
  inp: PlateInput; g: PlateGeom; a: PlateAreas; F: Fluid; S: Fluid; pB: number; mB: number; TBin: number;
  n: number; dA: number; dz: number; Rw: number; rf: number; kA: number; kB: number; TBmin: number; TBmax: number;
  bProps: (T: number) => { rho: number; mu: number; k: number; cp: number };
}
interface March {
  TBend: number; hOut: number; pOut: number; dp: number; dpPort: number; Q: number; pts: PlatePt[]; charge: number;
  hAsum: number; hBsum: number; dpB: number; pinch: number; areaTP: number;
}

/** condensing coefficient by the chosen correlation */
function hCondA(c: Ctx, x: number, G: number, s: Sat, q: number): number {
  const h = c.inp.condCorr === 'longo' ? hLongo(x, G, c.a.Dh, s, q, c.a.phi, c.g.L) : hYanCond(x, G, c.a.Dh, s);
  if (!(s.glide > 0.05) || c.inp.mixCorr === false) return h;
  const hg = hMartin(Math.max(G * x, 1e-3), c.a.Dh, c.g.beta, { mu: s.muv, k: s.kv, cp: s.cpv }).h;
  return hCondMix(h, hg, x, s);
}
/** side-A coefficient and friction at a state; TB and Rb (1/hB + wall + fouling) give the wall temperature for
 *  condensation on the wall in the desuperheating zone (Webb: q = h_cond (Tsat − Tw) + h_vap (T − Tsat)) */
export function sideA(c: Ctx, st: FState, G: number, q: number, heating: boolean, TB: number, Rb: number): { h: number; f: number; rho: number } {
  const g = c.g, a = c.a;
  if (st.ph === 'tp' && st.sat) {
    const s = st.sat;
    const rhom = 1 / (st.x / s.rhov + (1 - st.x) / s.rhol);
    if (heating) {
      // boiling; after x = 0.95 towards the vapour coefficient (dryout)
      const B = hAmalfi(st.x, G, a.Dh, s, q, g.beta);
      const hb0 = c.inp.evapCorr === 'yan' ? hYanEvap(st.x, G, a.Dh, s, q) : B.h;
      const hb = c.inp.mixCorr === false ? hb0 : hb0 * fBoilMix(hb0, q, s);
      if (st.x > 0.95) {
        const v = hMartin(G, a.Dh, g.beta, { mu: s.muv, k: s.kv, cp: s.cpv }).h, w = (st.x - 0.95) / 0.05;
        return { h: (1 - w) * hb + w * v, f: B.f, rho: rhom };
      }
      return { h: hb, f: B.f, rho: rhom };
    }
    const fh = fHomog(st.x, G, a.Dh, s, g.beta);
    return { h: hCondA(c, st.x, G, s, q), f: fh.f, rho: fh.rhom };
  }
  const M = hMartin(G, a.Dh, g.beta, st);
  if (!heating && st.ph === 'v' && st.sat) {
    // desuperheating vapour: if the wall is below saturation, the vapour condenses on it
    const s = st.sat, Ts = s.Tv;
    let qq = (st.T - TB) / (1 / M.h + Rb), hc = 0, Tw = TB + qq * Rb;
    for (let k = 0; k < 4 && Tw < Ts; k++) {
      hc = hCondA(c, 1, G, s, qq);
      qq = (hc * (Ts - TB) + M.h * (st.T - Ts)) / (1 + hc * Rb);
      Tw = TB + qq * Rb;
    }
    if (Tw < Ts && st.T - Tw > 1e-3) return { h: Math.max(M.h, qq / (st.T - Tw)), f: M.f, rho: st.rho };
  }
  return { h: M.h, f: M.f, rho: st.rho };
}

/** one pass along the plate from the inlet of side A; tB0 is side B at z = 0 (its outlet in counterflow) */
function march(c: Ctx, mA: number, hIn: number, pIn: number, tB0: number, keep: boolean): March {
  const { a, F, n, dA, dz } = c;
  const counter = c.inp.arrangement === 'counter';
  const GA = mA / (a.nA * a.Ach), GB = c.mB / (a.nB * a.Ach);
  let h = hIn, p = pIn, TB = tB0, Q = 0, charge = 0, hAsum = 0, hBsum = 0, dpB = 0, pinch = Infinity, areaTP = 0;
  let q = 0;
  const pts: PlatePt[] = [];
  let st = F.ph(p, h);
  const heating = st.T < TB;
  // a first guess of the flux
  q = 2000 * Math.abs(TB - st.T);
  const sgnB = counter ? -1 : 1;
  for (let i = 0; i < n; i++) {
    // a segment in which side A passes a phase boundary is split there: the parts have their own coefficients and the
    // temperature of side A bends at the boundary. Taken as one step, the heat of the segment jumped when the boundary
    // moved from one segment to the next, and the shooting on side B and the flow search had no exact root
    let rem = 1, parts = 0;
    const h0 = h, T0 = st.T, p0 = p, TB0 = TB;
    let Qs = 0, sA = 0, sB = 0, sU = 0, xM = NaN;
    while (rem > 1e-9) {
      const b = c.bProps(TB);
      const hb = hMartin(GB, a.Dh, c.g.beta, b);
      const hB = hb.h * c.kB, Rb = 1 / hB + c.Rw + c.rf;
      const sa = sideA(c, st, GA, q, heating, TB, Rb);
      const hA = sa.h * c.kA;
      const U = 1 / (1 / hA + c.Rw + 1 / hB + c.rf);
      const dT0 = st.T - TB, CB = c.mB * b.cp;
      pinch = Math.min(pinch, Math.abs(dT0));
      // predictor: heat at the start temperatures, then the end states
      let dQ0 = U * dA * rem * dT0;
      // side A choked to a vanishing pressure: no properties, the flow is far too large
      if (!Number.isFinite(dQ0)) throw new Error('err.dp');
      const dpf = sa.f * dz * rem / a.Dh * GA * GA / (2 * sa.rho);
      const p1 = Math.max(1e3, p - dpf);
      const rate = dQ0;
      let st1: FState;
      try { st1 = F.ph(p1, h - dQ0 / mA); } catch (e) {
        // a small flow on a large area: the step runs past every state of the fluid. Side A can at most reach TB here
        const hB1 = F.hPT(p1, TB), dQ1 = mA * (h - hB1);
        if (!(dQ1 * dT0 > 0 && Math.abs(dQ1) < Math.abs(dQ0))) throw e;
        dQ0 = dQ1; st1 = F.ph(p1, hB1);
      }
      // the phase boundary side A meets first on its way, and the heat up to it
      let Qb = NaN, Tb = NaN;
      const s1 = st1.sat;
      if (s1 && dQ0 !== 0 && parts < 3) {
        const up = dQ0 < 0, hEnd = h - dQ0 / mA;
        const hs = st.ph === 'tp' ? (up ? s1.hv : s1.hl) : st.ph === 'l' && up ? s1.hl : st.ph === 'v' && !up ? s1.hv : NaN;
        if (up ? hEnd > hs : hEnd < hs) { Qb = mA * (h - hs); Tb = hs === s1.hv ? s1.Tv : s1.Tl; if (Qb * dQ0 < 0) Qb = 0; }
      }
      // the temperature difference along the step: N is its loss at the starting rate, as a share of dT0, from the end
      // state (at the phase boundary, if side A meets one). A falling difference is exponential, so it never changes its
      // sign; a growing one is linear (beside dT0 = 0 the pressure drop alone makes N large). Up to N² both are the same
      const heat = (N: number) => (N < 1e-6 ? rate * (1 - N / 2) : rate * -Math.expm1(-N) / N);
      let dQ = 0, s = rem, cross = false;
      if (dT0 !== 0) {
        if (Qb === 0) { cross = true; s = 0; }
        else if (Qb === Qb) {
          const dTb = Tb - (TB + sgnB * Qb / CB), N = (dT0 - dTb) / dT0 * (rate / Qb);
          dQ = heat(N);
          if (Math.abs(dQ) >= Math.abs(Qb) && dTb * dT0 > 0) {
            dQ = Qb; cross = true;
            s = rem * Math.min(1, N < 1e-6 ? 2 * Qb / rate / (1 + Math.sqrt(1 - 2 * N * Qb / rate)) : -Math.log(dTb / dT0) / N);
          }
        } else dQ = heat((dT0 - (st1.T - (TB + sgnB * dQ0 / CB))) / dT0 * (rate / dQ0));
        if (!cross) {
          // where the temperature of side A is not straight, the end can still land beyond TB: less heat, until it does not
          const gap = (d: number) => (F.ph(p1, h - d / mA).T - (TB + sgnB * d / CB)) * Math.sign(dT0);
          if (gap(dQ) < -1e-3) {
            let lo = 0, hi = dQ;
            for (let k = 0; k < 30; k++) { const d = (lo + hi) / 2, x = gap(d); if (x < 0) hi = d; else { lo = d; if (x < 1e-3) break; } }
            dQ = lo;
          }
        }
      }
      if (s > 1e-9) q = Math.abs(dQ) / (dA * s);
      // corrector: the end state with the averaged heat; friction at the mean of both ends
      const hN = h - dQ / mA;
      const stM = F.ph(p1, (h + hN) / 2);
      const saM = sideA(c, stM, GA, q, heating, TB, Rb);
      const dpfM = (sa.f + saM.f) / 2 * dz * s / a.Dh * GA * GA / (sa.rho + saM.rho);
      // acceleration (homogeneous): G² Δ(1/ρ)
      const pN = Math.max(1e3, p - dpfM);
      const stN = F.ph(pN, hN);
      const rhoN = stN.ph === 'tp' && stN.sat ? 1 / (stN.x / stN.sat.rhov + (1 - stN.x) / stN.sat.rhol) : stN.rho;
      const rho0 = st.ph === 'tp' && st.sat ? 1 / (st.x / st.sat.rhov + (1 - st.x) / st.sat.rhol) : st.rho;
      const dpAcc = GA * GA * (1 / rhoN - 1 / rho0);
      const pE = Math.max(1e3, pN - dpAcc);
      let stE = Math.abs(dpAcc) > 1 ? F.ph(pE, hN) : stN;
      // a liquid that flashes on its pressure drop: the drop is too large for this flow
      if (c.inp.kind === 'liq' && stE.ph === 'tp') throw new Error('err.dp');
      // side B friction
      dpB += hb.f * dz * s / a.Dh * GB * GB / (2 * b.rho);
      // hold-up of side A in this part
      charge += (stM.ph === 'tp' && stM.sat ? rhoCharge(stM.x, stM.sat) : stM.rho) * a.Vch / c.n * s * a.nA;
      if (st.ph === 'tp' || (!cross && stE.ph === 'tp')) areaTP += dA * s;
      sA += hA * s; sB += hB * s; sU += U * s; Qs += dQ;
      if (parts === 0) xM = stM.x;
      Q += dQ;
      TB += sgnB * dQ / CB;
      // a shooting guess far off can take side B out of its liquid range: stop, the sign of the residual is enough
      if (!keep && (TB < c.TBmin || TB > c.TBmax)) return { TBend: TB, hOut: hN, pOut: pE, dp: pIn - pE, dpPort: 0, Q, pts, charge, hAsum, hBsum, dpB, pinch, areaTP };
      if (cross && stE.sat) {
        // the next part starts just behind the boundary
        const up = dQ0 < 0, at = st.ph === 'tp' ? (up ? stE.sat.hv : stE.sat.hl) : (up ? stE.sat.hl : stE.sat.hv);
        stE = F.ph(pE, at + (up ? 1 : -1));
      }
      h = hN; p = pE; st = stE;
      rem -= s; parts++;
      if (!cross) break;
    }
    hAsum += sA; hBsum += sB;
    if (keep) pts.push({ z: (i + 0.5) * dz, TA: (T0 + st.T) / 2 - K, TB: (TB0 + TB) / 2 - K, x: parts > 1 ? F.ph((p0 + p) / 2, (h0 + h) / 2).x : xM, p: (p0 + p) / 2, hA: sA, hB: sB, U: sU, q: Math.abs(Qs) / dA });
  }
  pinch = Math.min(pinch, Math.abs(st.T - TB));
  // ports: 1.4 velocity heads at the mean density of inlet and outlet
  const stIn = F.ph(pIn, hIn);
  const rIn = stIn.ph === 'tp' && stIn.sat ? 1 / (stIn.x / stIn.sat.rhov + (1 - stIn.x) / stIn.sat.rhol) : stIn.rho;
  const rOut = st.ph === 'tp' && st.sat ? 1 / (st.x / st.sat.rhov + (1 - st.x) / st.sat.rhol) : st.rho;
  const Gp = mA / a.Aport;
  const dpPort = 1.4 * Gp * Gp / 2 * (1 / rIn + 1 / rOut) / 2;
  const bm = c.bProps((c.TBin + TB) / 2);
  const GpB = c.mB / a.Aport;
  const dpPortB = 1.4 * GpB * GpB / (2 * bm.rho);
  return { TBend: TB, hOut: h, pOut: Math.max(1e3, p - dpPort), dp: pIn - p + dpPort, dpPort, Q, pts, charge, hAsum, hBsum, dpB: dpB + dpPortB, pinch, areaTP };
}

/** side B would leave its liquid range (freezing below, boiling above) */
function secLimitErr(c: Ctx, t: number, lo: number, hi: number): string {
  const nearLo = Math.abs(t - lo) <= Math.abs(t - hi);
  if (nearLo && Math.abs(lo - c.TBmin) < 1e-6) return 'err.pl.secFreeze:' + (c.TBmin - 273.15 - 0.05).toFixed(1);
  if (!nearLo && Math.abs(hi - c.TBmax) < 1e-6) return 'err.pl.secHot:' + (c.TBmax - 273.15 + 0.05).toFixed(1);
  return 'err.pl.conv';
}
/** a solution at a given flow of side A: shooting on side B (counterflow) and fixed point on the inlet pressure */
function solveAtFlow(c: Ctx, mA: number, hIn: number, pFix: { pIn?: number; pOut?: number }, keep: boolean, guess?: { tB0: number; dp: number }): { r: March; tB0: number; pIn: number; n: number } {
  const counter = c.inp.arrangement === 'counter';
  let dp = guess?.dp ?? 0, pIn = pFix.pIn ?? pFix.pOut! + dp;
  let nM = 0, conv = false;
  let r!: March, tB0 = c.TBin;
  for (let it = 0; it < 12; it++) {
    pIn = pFix.pIn ?? pFix.pOut! + dp;
    // an evaporator inlet pressure near the critical one: the pressure drop is out of any range
    if (pFix.pIn === undefined && pIn > 0.98 * c.F.pc) throw new Error('err.dp');
    if (!counter) {
      r = march(c, mA, hIn, pIn, c.TBin, keep); nM++; tB0 = c.TBin;
      if (r.TBend < c.TBmin - 0.01 || r.TBend > c.TBmax + 0.01) throw new Error(secLimitErr(c, r.TBend, c.TBmin, c.TBmax));
    }
    else {
      // side B at z = 0 is its outlet: between the inlet temperatures of the two sides; the residual grows with it
      const TAin = c.F.ph(pIn, hIn).T;
      const res = (t: number) => { nM++; const m = march(c, mA, hIn, pIn, t, false); return { t, m, f: m.TBend - c.TBin }; };
      // and inside the liquid range of side B
      const lo = Math.max(Math.min(TAin, c.TBin) + 1e-4, c.TBmin), hi = Math.min(Math.max(TAin, c.TBin) - 1e-4, c.TBmax);
      const clamp = (t: number) => Math.min(hi, Math.max(lo, t));
      type R = ReturnType<typeof res>;
      let best: R | undefined, jump = false;
      // from the last solution: secant steps
      if (guess) {
        let r1 = res(clamp(guess.tB0)), r2 = res(clamp(guess.tB0 + (r1.f > 0 ? -0.05 : 0.05)));
        for (let k = 0; k < 6; k++) {
          const b = Math.abs(r1.f) < Math.abs(r2.f) ? r1 : r2;
          if (!best || Math.abs(b.f) < Math.abs(best.f)) best = b;
          if (Math.abs(best.f) < 2e-4) break;
          const d = r2.f - r1.f; if (!(Math.abs(d) > 1e-12)) break;
          const t = clamp(r2.t - r2.f * (r2.t - r1.t) / d);
          r1 = r2; r2 = res(t);
        }
        if (Math.abs(r2.f) < Math.abs(best!.f)) best = r2;
      }
      if (!best || Math.abs(best.f) > 2e-4) {
        // the whole range: Illinois
        let a1 = res(lo), a2 = res(hi);
        if (a1.f * a2.f > 0) best = Math.abs(a1.f) < Math.abs(a2.f) ? a1 : a2;
        else {
          let side = 0;
          best = Math.abs(a1.f) < Math.abs(a2.f) ? a1 : a2;
          for (let k = 0; k < 60 && Math.abs(best.f) > 2e-4; k++) {
            const t = a2.t - a2.f * (a2.t - a1.t) / (a2.f - a1.f);
            const rr = res(t);
            if (Math.abs(rr.f) < Math.abs(best.f)) best = rr;
            if (rr.f * a2.f < 0) { a1 = a2; side = 0; } else { if (side === -1) a1 = { ...a1, f: a1.f / 2 }; side = -1; }
            a2 = rr;
            if (Math.abs(a2.t - a1.t) < 1e-7) { jump = true; break; }
          }
        }
      }
      // no solution with side B liquid all along: at this load it would freeze (or boil)
      // (a jump of the residual where a phase boundary passes from one segment to the next leaves no exact root:
      // the side of the jump closer to zero is the solution while its misfit is below 1 % of side B's own change)
      if (!best || Math.abs(best.f) > Math.max(0.01, jump ? 0.01 * Math.abs(best.t - c.TBin) : 0)) {
        if (best && best.m.dp > 0.5 * pIn) throw new Error('err.dp');
        throw new Error(secLimitErr(c, best ? best.t : lo, lo, hi));
      }
      tB0 = best.t;
      r = keep ? march(c, mA, hIn, pIn, tB0, true) : best.m;
      if (keep) nM++;
    }
    if (pFix.pIn !== undefined || Math.abs(r.dp - dp) < 20) { dp = r.dp; conv = true; break; }
    dp = r.dp;
  }
  if (!conv && Math.abs(r.dp - dp) > 300) throw new Error('err.conv');
  return { r, tB0, pIn, n: nM };
}

export function solvePlate(inp: PlateInput): PlateResult {
  const g = inp.geom, a = plateAreas(g);
  const warn: string[] = [];
  const empty = (err: string): PlateResult => ({ ok: false, err, warn, a, m: 0, Q: 0, ref: {} as PlateResult['ref'], sec: {} as PlateResult['sec'], U: 0, UA: 0, lmtd: NaN, pinch: NaN, areaTP: 0, profile: [], evals: 0, marches: 0 });
  const ge = plateGeomErrors(g);
  if (ge.length) return empty(ge[0]);
  let F: Fluid, S: Fluid;
  try { F = getFluid(inp.fluid); S = getFluid(inp.sec.fluid); } catch { return empty('err.fluid'); }
  if (F.mix) {
    if (inp.kind === 'gc') return empty('err.mixgc');
    if (F.mix.est) warn.push('w.bipest');
    const tLow = Math.min(inp.te ?? 99, inp.tc ?? 99) + K;
    if (F.mix.f.some(f => f.spec.name === 'CarbonDioxide') && tLow < 225) return empty('err.mixlow');
  }
  const range = inp.kind === 'liq' ? F.liqRange() : null;
  if (range) {
    const { lo, hi, text } = range;
    if (inp.tIn! < lo || inp.tIn! > hi) return empty('err.liqT:' + text);
    if (inp.target.by === 'tout' && (inp.target.v < lo || inp.target.v > hi)) return empty('err.liqOut:' + text);
  }
  try {
    const pB = inp.sec.p ?? 3e5;
    const TBin = inp.sec.tIn + K;
    const cache = new Map<number, { rho: number; mu: number; k: number; cp: number }>();
    // side B properties on a 0.05 K grid, linear between its nodes: taken at the nearest node they would step, and the
    // shooting of the counterflow march turns a step of the viscosity into a jump of up to 0.2 K at the far end
    type BP = { rho: number; mu: number; k: number; cp: number };
    const node = (i: number): BP => {
      let v = cache.get(i);
      if (!v) { const pr = S.propsPT(pB, Math.min(TBmax, Math.max(TBmin, i / 20))); v = { rho: pr.rho, mu: pr.mu, k: pr.k, cp: pr.cp }; cache.set(i, v); }
      return v;
    };
    const bProps = (T: number): BP => {
      const x = Math.min(TBmax, Math.max(TBmin, T)) * 20, i = Math.floor(x), w = x - i, a = node(i), b = node(i + 1), l = (u: number, v: number) => u + w * (v - u);
      return { rho: l(a.rho, b.rho), mu: l(a.mu, b.mu), k: l(a.k, b.k), cp: l(a.cp, b.cp) };
    };
    // the liquid range of side B: above freezing (or the INCOMP minimum), below boiling at its pressure
    let TBmin = 273.16 + 0.05, TBmax = 600;
    if (S.incomp) { TBmin = S.tFreeze() + 0.05; TBmax = S.A.Tmax() - 0.05; }
    else { try { TBmax = Math.min(S.Tc - 1, S.pSat(S.Tc - 1, 0) > pB ? S.sat(pB).Tl - 0.5 : S.Tc - 1); } catch { /* keep */ } if (inp.sec.fluid.name !== 'Water') TBmin = 0; }
    if (TBin < TBmin || TBin > TBmax) return empty('err.secT:' + (TBmin - 273.15 - 0.05).toFixed(1) + ' … ' + (TBmax - 273.15 + 0.05).toFixed(1));
    const b0 = bProps(TBin);
    const mB = inp.sec.V / 3600 * b0.rho;
    if (!(mB > 0)) return empty('err.sec');
    const n = Math.max(10, Math.min(200, Math.round(inp.nseg ?? 40)));
    const c: Ctx = {
      inp, g, a, F, S, pB, mB, TBin, n, dA: a.A / n * (inp.aScale ?? 1), dz: g.L / n, Rw: g.t / g.kPlate, rf: inp.rf ?? 0,
      kA: inp.kA ?? 1, kB: inp.kB ?? 1, bProps, TBmin, TBmax,
    };
    // inlet of side A
    let hIn: number, pFix: { pIn?: number; pOut?: number };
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
    const hTarget = (pOut: number): number => {
      const t = inp.target;
      if (t.by === 'sh') { const s = F.sat(pOut); return F.hPT(pOut, s.Tv + Math.max(0.05, t.v)); }
      if (t.by === 'x') { const s = F.sat(pOut); return s.hl + Math.min(1, Math.max(0.01, t.v)) * (s.hv - s.hl); }
      if (t.by === 'sc') { const s = F.sat(pOut); return F.hPT(pOut, s.Tl - Math.max(0.05, t.v)); }
      if (t.by === 'tout') return F.hPT(pOut, t.v + K);
      return NaN;
    };
    // targets beyond the inlet temperature of side B cannot be reached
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
    let evals = 0, marches = 0;
    let guess: { tB0: number; dp: number } | undefined;
    const run = (m: number, keep = false) => {
      evals++;
      const s = solveAtFlow(c, m, hIn, pFix, keep, guess);
      marches += s.n;
      guess = { tB0: s.tB0, dp: s.r.dp };
      return s;
    };
    let m: number;
    if (inp.target.by === 'm') {
      if (!(inp.m! > 0)) return empty('err.m');
      m = inp.m!;
    } else {
      const sign = inp.kind === 'evap' || (inp.kind === 'liq' && inp.tIn! < inp.sec.tIn) ? 1 : -1;
      let lastErr = '';
      const trial = (mm: number): Trial<ReturnType<typeof run>> => {
        try { const s = run(mm); return { s, f: sign * (s.r.hOut - hTarget(s.r.pOut)) }; }
        catch (e) { lastErr = errText(e); guess = undefined; return { s: null, f: FAIL }; }
      };
      const TA = inp.kind === 'evap' ? inp.te! : inp.kind === 'cond' ? inp.tc! : inp.tIn!;
      const qGuess = 0.7 * mB * b0.cp * Math.abs(inp.sec.tIn - TA);
      let dh = Math.abs(hTarget(pFix.pIn ?? pFix.pOut!) - hIn);
      if (!(dh > 1)) dh = 1e5;
      const best = flowRoot(trial, inp.m && inp.m > 0 ? inp.m : qGuess / dh);
      if ('none' in best) return empty(best.failed ? errCode(lastErr) : 'err.target');
      if (best.r.f === FAIL || !best.r.s) return empty(errCode(lastErr));
      // the target lies beyond flows that cannot be solved, or was not reached
      if (Math.abs(best.r.f) > Math.max(300, 0.003 * dh)) return empty(best.r.f > 0 && lastErr ? errCode(lastErr) : 'err.target');
      m = best.m;
      guess = { tB0: best.r.s.tB0, dp: best.r.s.r.dp };
    }
    const fin = run(m, true);
    const r = fin.r;
    const stIn = F.ph(fin.pIn, hIn), stOut = F.ph(r.pOut, r.hOut);
    const sh = stOut.sat && stOut.ph === 'v' ? stOut.T - stOut.sat.Tv : NaN;
    const sc = stOut.sat && stOut.ph === 'l' ? stOut.sat.Tl - stOut.T : NaN;
    const TBout = inp.arrangement === 'counter' ? fin.tB0 : r.TBend;
    // the pressure drop lifts the inlet saturation t above the source: the refrigerant would heat side B
    if (inp.kind === 'evap' && stIn.sat && stIn.sat.Tl > TBin) return empty('err.dp');
    if (range && stOut.T - K > range.hi) return empty('err.liqOut:' + range.text);
    // mean temperature difference: Q / UA with the area-mean U
    const U = r.pts.reduce((s, p) => s + p.U, 0) / r.pts.length;
    const UA = U * a.A;
    const lmtd = Math.abs(r.Q) / UA;
    const GA = m / (a.nA * a.Ach), GB = mB / (a.nB * a.Ach);
    const bm = bProps((TBin + TBout) / 2);
    const ReB = GB * a.Dh / bm.mu;
    if (ReB < 50) warn.push('w.pl.lamB');
    // a low outlet quality needs a large flow: the inlet saturation t rises far above the outlet one
    if (inp.target.by === 'x' && stIn.sat && stOut.sat && stIn.sat.Tv - stOut.sat.Tv > 5) warn.push('w.xlow:' + (stIn.sat.Tv - stOut.sat.Tv).toFixed(1));
    // Yan & Lin boiling: R134a data at G 55–70 kg/(m²s), q 11–15 kW/m²; far below it Bo^0.3 collapses
    if (inp.kind === 'evap' && inp.evapCorr === 'yan' && (GA < 50 || GA > 80)) warn.push('w.pl.yanG:' + GA.toFixed(0));
    if (S.incomp && Math.min(...r.pts.map(p => p.TA)) < TBmin - 273.15) warn.push('w.pl.freezeB:' + (TBmin - 273.15 - 0.05).toFixed(1));
    if (inp.kind === 'evap' && (inp.sec.fluid.name === 'Water' && !inp.sec.fluid.incomp) && Math.min(...r.pts.map(p => p.TA)) < 0.5) warn.push('w.pl.freeze');
    const vPortA = m / a.Aport / Math.min(stIn.rho, stOut.rho);
    const ReA = GA * a.Dh / (stOut.mu || 1e-5);
    return {
      ok: true, warn, a, m, Q: r.Q, evals, marches,
      ref: {
        pIn: fin.pIn, pOut: r.pOut, tIn: stIn.T - K, tOut: stOut.T - K, hIn, hOut: r.hOut, xIn: stIn.x, xOut: stOut.x, sh, sc,
        dp: r.dp, dpPort: r.dpPort, G: GA, hMean: r.hAsum / c.n, charge: r.charge,
        tSatIn: stIn.sat ? (inp.kind === 'cond' ? stIn.sat.Tv : stIn.sat.Tl) - K : NaN, tSatOut: stOut.sat ? (inp.kind === 'evap' ? stOut.sat.Tv : stOut.sat.Tl) - K : NaN,
        glide: (inp.kind === 'evap' ? stOut.sat : stIn.sat)?.glide ?? 0,
        phOut: stOut.ph, vPort: vPortA, vCh: GA / Math.min(stIn.rho, stOut.rho), Re: ReA,
      },
      sec: { m: mB, V: inp.sec.V, tIn: inp.sec.tIn, tOut: TBout - K, dp: r.dpB, dpPort: 1.4 * (mB / a.Aport) ** 2 / (2 * bm.rho), G: GB, hMean: r.hBsum / c.n, Re: ReB, vPort: mB / a.Aport / bm.rho, vCh: GB / bm.rho },
      U, UA, lmtd, pinch: r.pinch, areaTP: r.areaTP / a.A, profile: r.pts,
    };
  } catch (e) {
    return empty(errCode(errText(e)));
  }
}
