// Inside-tube heat transfer and pressure drop, smooth round tube.
//  single phase   - VDI Heat Atlas G1 (Gnielinski 2013): laminar with entrance, Gnielinski (Petukhov friction)
//                   above Re 10⁴ with the entrance factor, linear interpolation 2300…10⁴.
//  friction       - Churchill (1977), Darcy factor, smooth tube.
//  evaporation    - Shah (1982) chart correlation in equation form (default), or Gungor & Winterton (1987)
//                   simplified form; both with the horizontal-tube Froude correction. Above the dryout quality 0.9
//                   a linear blend to the vapour-only coefficient at x = 1.
//  condensation   - Cavallini, Del Col, Doretti, Matkovic, Rossetto, Zilio, Censi (2006), with the stratified
//                   (ΔT-dependent) regime that matters at low mass flux (default); or Shah (1979).
//  supercritical  - Pitla, Groll & Ramadhyani (2002): mean of the Gnielinski Nusselt numbers at bulk and wall
//                   temperatures times k_wall/k_bulk (developed for in-tube cooling of supercritical CO2).
//  two-phase Δp   - Müller-Steinhagen & Heck (1986) friction; acceleration with the Zivi (1964) void fraction.
//  charge         - Zivi void fraction in the two-phase region.
import type { FState, Sat } from './fluid';
import type { MfCond, MfDp } from './geom';
import { hMicroBoil, hMicroCond, dpChoi, microSingleE, type MicroFin } from './shellGeom';

const G0 = 9.81;

/** Darcy friction factor, Churchill (1977), smooth tube; also the laminar range */
export function fDarcy(Re: number): number {
  if (!(Re > 1)) return 64;
  const A = Math.pow(2.457 * Math.log(1 / Math.pow(7 / Re, 0.9)), 16);
  const B = Math.pow(37530 / Re, 16);
  return 8 * Math.pow(Math.pow(8 / Re, 12) + Math.pow(A + B, -1.5), 1 / 12);
}
/** mean Nusselt number of a smooth tube, VDI Heat Atlas G1 (Gnielinski 2013), constant wall temperature:
 *  laminar Re ≤ 2300 with the thermal and hydrodynamic entrance (d/L given; 3.66 when not), turbulent Re ≥ 10⁴
 *  Gnielinski with the entrance factor 1 + (d/L)^⅔, and between them the linear interpolation in Re of the two at
 *  2300 and 10⁴ (continuous and monotonic, so the flow searches see one root). */
export function nuTube(Re: number, Pr: number, dL = 0): number {
  const lam = (re: number) => {
    if (!(dL > 0)) return 3.66;
    const z = re * Pr * dL;
    const n2 = 1.615 * Math.cbrt(z), n3 = Math.pow(2 / (1 + 22 * Pr), 1 / 6) * Math.sqrt(z);
    return Math.cbrt(3.66 ** 3 + 0.7 ** 3 + (n2 - 0.7) ** 3 + n3 ** 3);
  };
  const turb = (re: number) => {
    const f = Math.pow(0.79 * Math.log(re) - 1.64, -2);
    return f / 8 * (re - 1000) * Pr / (1 + 12.7 * Math.sqrt(f / 8) * (Math.pow(Pr, 2 / 3) - 1)) * (1 + Math.pow(Math.max(0, dL), 2 / 3));
  };
  if (Re <= 2300) return lam(Re);
  if (Re >= 1e4) return turb(Re);
  const g = (Re - 2300) / (1e4 - 2300);
  return (1 - g) * lam(2300) + g * turb(1e4);
}
/** single-phase coefficient, W/(m²·K); L the length of a straight tube for the entrance effect (none when omitted) */
export function hSingle(G: number, D: number, mu: number, k: number, cp: number, L = 0): number {
  const Re = G * D / mu, Pr = mu * cp / k;
  return nuTube(Re, Pr, L > 0 ? D / L : 0) * k / D;
}
/** liquid-alone Dittus–Boelter coefficient (heating), W/(m²·K) */
function hDB(Re: number, Pr: number, k: number, D: number, n = 0.4): number { return 0.023 * Math.pow(Re, 0.8) * Math.pow(Pr, n) * k / D; }

export type EvapCorr = 'shah' | 'gw';
export type CondCorr = 'cav' | 'shah';

/** nucleate pool boiling, Cooper (1984), smooth surface (Rp 1 µm); pr reduced pressure, M molar mass g/mol, q W/m² */
export function hCooper(pr: number, M: number, q: number): number {
  const p = Math.min(0.95, Math.max(1e-3, pr));
  return 55 * Math.pow(p, 0.12) * Math.pow(-Math.log10(p), -0.55) * Math.pow(M, -0.5) * Math.pow(Math.max(Math.abs(q), 1), 0.67);
}
/** the nucleate-boiling floor of flow boiling: reduced pressure, molar mass (g/mol); hit is set when the floor governs */
export interface NbFloor { pr: number; M: number; hit?: boolean }

/** flow boiling; q heat flux into the fluid, W/m². With nb, at a high reduced pressure (p/pc ≥ 0.2: CO2, R410A
 *  near 5 °C and above) the coefficient before dry-out is not taken below Cooper's pool boiling: there Shah and
 *  Gungor–Winterton fall far below it at low G (2–3× for CO2). At lower p/pc the flow correlation is kept as it is
 *  (a stratified flow wets only part of the wall, so the pool value would be optimistic). */
export function hEvap(x: number, G: number, D: number, s: Sat, q: number, corr: EvapCorr = 'shah', nb?: NbFloor): number {
  const xd = 0.9;
  const hfg = s.hv - s.hl, Prl = s.mul * s.cpl / s.kl;
  const Bo = Math.max(Math.abs(q), 1) / (G * hfg);
  const Frl = G * G / (s.rhol * s.rhol * G0 * D);
  const gw = (xx: number) => {
    const hl = hDB(Math.max(G * (1 - xx) * D / s.mul, 100), Prl, s.kl, D);
    let E = 1 + 3000 * Math.pow(Bo, 0.86) + 1.12 * Math.pow(xx / (1 - xx), 0.75) * Math.pow(s.rhol / s.rhov, 0.41);
    if (Frl < 0.05) E *= Math.pow(Frl, 0.1 - 2 * Frl);
    return E * hl;
  };
  const shah = (xx: number) => {
    const hl = hDB(Math.max(G * (1 - xx) * D / s.mul, 100), Prl, s.kl, D);
    const Co = Math.pow((1 - xx) / xx, 0.8) * Math.sqrt(s.rhov / s.rhol);
    const N = Frl >= 0.04 ? Co : 0.38 * Math.pow(Frl, -0.3) * Co;
    const psiCb = 1.8 / Math.pow(N, 0.8);
    const F = Bo >= 11e-4 ? 14.7 : 15.43;
    let psi: number;
    if (N > 1) psi = Math.max(Bo > 3e-5 ? 230 * Math.sqrt(Bo) : 1 + 46 * Math.sqrt(Bo), psiCb);
    else if (N > 0.1) psi = Math.max(F * Math.sqrt(Bo) * Math.exp(2.74 * Math.pow(N, -0.1)), psiCb);
    else psi = Math.max(F * Math.sqrt(Bo) * Math.exp(2.47 * Math.pow(N, -0.15)), psiCb);
    return psi * hl;
  };
  const flow = corr === 'gw' ? gw : shah;
  const hNb = nb && nb.pr >= 0.2 && nb.M > 0 ? hCooper(nb.pr, nb.M, q) : 0;
  const at = (xx: number) => { const h = flow(xx); if (hNb > h) { nb!.hit = true; return hNb; } return h; };
  const xx = Math.min(Math.max(x, 1e-4), 1);
  if (xx <= xd) return at(xx);
  const hv = hSingle(G, D, s.muv, s.kv, s.cpv);
  const hd = at(xd);
  return hd + (hv - hd) * (xx - xd) / (1 - xd);
}
/** condensation; pr reduced pressure, dT = T_sat − T_wall (K), hc: the fluid is a hydrocarbon */
export function hCond(x: number, G: number, D: number, s: Sat, pr: number, dT: number, corr: CondCorr = 'cav', hc = false): number {
  const xx = Math.min(Math.max(x, 1e-4), 0.9999);
  const Relo = G * D / s.mul, Prl = s.mul * s.cpl / s.kl;
  const hlo = hDB(Relo, Prl, s.kl, D);
  if (corr === 'shah') return hlo * (Math.pow(1 - xx, 0.8) + 3.8 * Math.pow(xx, 0.76) * Math.pow(1 - xx, 0.04) / Math.pow(pr, 0.38));
  // Cavallini et al. (2006)
  const rl = s.rhol, rv = s.rhov, hfg = s.hv - s.hl;
  const JG = xx * G / Math.sqrt(G0 * D * rv * (rl - rv));
  const Xtt = Math.pow((1 - xx) / xx, 0.9) * Math.pow(rv / rl, 0.5) * Math.pow(s.mul / s.muv, 0.1);
  const CT = hc ? 1.6 : 2.6;
  const JGT = Math.pow(Math.pow(7.5 / (4.3 * Math.pow(Xtt, 1.111) + 1), -3) + Math.pow(CT, -3), -1 / 3);
  const hA = hlo * (1 + 1.128 * Math.pow(xx, 0.817) * Math.pow(rl / rv, 0.3685) * Math.pow(s.mul / s.muv, 0.2363)
    * Math.pow(1 - s.muv / s.mul, 2.144) * Math.pow(Prl, -0.1));
  if (JG > JGT) return hA;
  const d = Math.max(dT, 0.1);
  const hStrat = 0.725 / (1 + 0.741 * Math.pow((1 - xx) / xx, 0.3321))
    * Math.pow(s.kl * s.kl * s.kl * rl * (rl - rv) * G0 * hfg / (s.mul * D * d), 0.25) + (1 - Math.pow(xx, 0.087)) * hlo;
  return (hA * Math.pow(JGT / JG, 0.8) - hStrat) * (JG / JGT) + hStrat;
}
/** supercritical cooling, Pitla et al. (2002): bulk props b, wall props w */
export function hSuper(G: number, D: number, b: { mu: number; k: number; cp: number }, w: { mu: number; k: number; cp: number }): number {
  const Nub = nuTube(G * D / b.mu, b.mu * b.cp / b.k), Nuw = nuTube(G * D / w.mu, w.mu * w.cp / w.k);
  return (Nub + Nuw) / 2 * (w.k / b.k) * b.k / D;
}

/** Zivi (1964) void fraction */
export function voidZivi(x: number, s: Sat): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  return 1 / (1 + (1 - x) / x * Math.pow(s.rhov / s.rhol, 2 / 3));
}
/** two-phase mixture density for the charge (Zivi) */
export function rhoCharge(x: number, s: Sat): number { const a = voidZivi(x, s); return a * s.rhov + (1 - a) * s.rhol; }

/** frictional gradient, Pa/m, Müller-Steinhagen & Heck (1986) */
export function dpdzTP(x: number, G: number, D: number, s: Sat): number {
  const grad = (mu: number, rho: number) => fDarcy(G * D / mu) * G * G / (2 * rho * D);
  const A = grad(s.mul, s.rhol), B = grad(s.muv, s.rhov);
  const xx = Math.min(Math.max(x, 0), 1);
  const Gms = A + 2 * (B - A) * xx;
  return Gms * Math.pow(1 - xx, 1 / 3) + B * xx * xx * xx;
}
/** momentum flux per unit G² for the acceleration pressure drop (separated flow, Zivi void) */
export function momFlux(x: number, s: Sat): number {
  const xx = Math.min(Math.max(x, 0), 1);
  const a = voidZivi(xx, s);
  const v = a > 1e-9 ? xx * xx / (s.rhov * a) : 0;
  const l = a < 1 - 1e-9 ? (1 - xx) * (1 - xx) / (s.rhol * (1 - a)) : 0;
  return v + l;
}
/** single-phase frictional gradient, Pa/m */
export function dpdzSP(G: number, D: number, st: FState): number { return fDarcy(G * D / st.mu) * G * G / (2 * st.rho * D); }

// ---------------------------------------------------------------- micro-fin tubes (helical inner grooves)
// Coefficients on the actual inner area, mass flux on the actual flow area, hydraulic diameter Dh (NIST TN 2224).
//  boiling        - Kedzierski & Lin (2022) NIST TN 2224 eq. (7), zeotropic mixtures eq. (8).
//  condensation   - Kedzierski & Goncalves (1997) NISTIR 6095 eq. (11): data of one tube with the root diameter 8.9 mm;
//                   Cavallini, Del Col, Mancin & Rossetto (2009) Int. J. Refrigeration 32:162–174, for any tube, with
//                   the helix angle; it refers h to the smooth area of the fin-tip diameter and G to its section.
//  two-phase Δp   - Choi, Kedzierski & Domanski (1999) NISTIR 6333, the same 8.9 mm tube;
//                   Diani, Mancin & Rossetto (2014) Int. J. Refrigeration 47:105–119, developed on a 3.4 mm tube (fin
//                   tip); G and D of the fin tip.
// The equations of Cavallini (2009) and Diani (2014) are taken as they are written out in two theses of the University
// of Padova, the authors' own laboratory: E. Donno (2021, hdl:20.500.12608/30763) and F. Benà (2023); the two agree but
// for the viscosity ratio of the Δp model, printed upside down by Donno (the form here also meets the measured Δp).
// Donno measured a 5 mm tube (fin tip 4.28 mm): Δp model −1 % on average, 9–10 % mean absolute error (G ≥ 200);
// condensation 16–28 % low. On the same data the two NIST fits come out 40–60 % (Δp) and up to 2 times (h) too high,
// so below 6.9 mm of root diameter the automatic choice is Cavallini and Diani.
/** inside of a micro-fin tube: root diameter Di, hydraulic diameter Dh, actual / smooth area, the fins */
export interface MicroTube { Di: number; Dh: number; /** actual flow area */ Aca: number; ratio: number; mf: MicroFin; cond?: MfCond; dp?: MfDp }

/** single phase on the actual area; Gn is the mass flux on the root-diameter area (our estimate, see microSingleE) */
export function hMicroSingle(Gn: number, t: MicroTube, mu: number, k: number, cp: number): number {
  return hSingle(Gn, t.Di, mu, k, cp) * microSingleE(Gn * t.Di / mu, t.ratio) / t.ratio;
}
/** flow boiling in a micro-fin tube; above x = 0.9 a linear blend to the vapour-only coefficient, as for smooth tubes */
export function hEvapMicro(x: number, G: number, Gn: number, t: MicroTube, s: Sat, q: number, pc: number): number {
  const h = hMicroBoil(Math.min(x, 0.9), G, t.Dh, s, q, pc, t.mf);
  if (x <= 0.9) return h;
  return h + (hMicroSingle(Gn, t, s.muv, s.kv, s.cpv) - h) * (Math.min(x, 1) - 0.9) / 0.1;
}
/** fin-tip diameter of a micro-fin tube, and the ratio of its section to the actual flow area */
const tip = (t: MicroTube) => { const D = t.Di - 2 * t.mf.e; return { D, kG: t.Aca / (Math.PI * D * D / 4) }; };
const HELIX_DEF = 18;
/** condensation in a micro-fin tube, Cavallini et al. (2009); returned on the actual inner area; dT = tsat − tw */
export function hCavMicro(x: number, G: number, dT: number, t: MicroTube, s: Sat): number {
  const { D, kG } = tip(t), Ga = G * kG, m = t.mf, be = (m.helix ?? HELIX_DEF) * Math.PI / 180, gm = m.apex * Math.PI / 360;
  const xx = Math.min(0.999, Math.max(0.001, x)), Pr = s.mul * s.cpl / s.kl, dr = s.rhol - s.rhov, rx = (1 - xx) / xx;
  const aLO = 0.023 * (Ga * D / s.mul) ** 0.8 * Pr ** 0.4 * s.kl / D;
  const aAS = aLO * (1 + 1.128 * xx ** 0.817 * (s.rhol / s.rhov) ** 0.3685 * (s.mul / s.muv) ** 0.2363 * (1 - s.muv / s.mul) ** 2.144 * Pr ** -0.1);
  const Rx = (2 * m.e * m.nf * (1 - Math.sin(gm)) / (Math.PI * D * Math.cos(gm)) + 1) / Math.cos(be);
  const Fr = Ga * Ga / (G0 * D * dr * dr), A = 1 + 1.119 * Fr ** -0.3821 * (Rx - 1) ** 0.3586;
  const no = (4064.4 * D + 23.257) / m.nf, C = no >= 0.8 ? 1 : no ** 1.904;
  const Xtt = rx ** 0.9 * (s.rhov / s.rhol) ** 0.5 * (s.mul / s.muv) ** 0.1;
  const JV = xx * Ga / Math.sqrt(G0 * D * s.rhov * dr), Js = 0.6 * ((7.5 / (4.3 * Xtt ** 1.111 + 1)) ** -3 + 2.5 ** -3) ** (-1 / 3);
  const aDS = 0.725 / (1 + 0.741 * rx ** 0.3321) * (s.kl ** 3 * s.rhol * dr * G0 * (s.hv - s.hl) / (s.mul * D * Math.max(dT, 0.05))) ** 0.25;
  const aD = C * (2.4 * xx ** 0.1206 * (Rx - 1) ** 1.466 * Math.min(1, JV / Js) ** 0.6875 + 1) * aDS + C * (1 - xx ** 0.087) * Rx * aLO;
  const aA = aAS * A * C;
  return Math.cbrt(aA ** 3 + aD ** 3) * D / (t.Di * t.ratio);
}
/** friction gradient of the two-phase flow in a micro-fin tube, Diani et al. (2014), Pa/m */
export function dpdzDiani(x: number, G: number, t: MicroTube, s: Sat, pc: number): number {
  const { D, kG } = tip(t), Ga = G * kG, be = (t.mf.helix ?? HELIX_DEF) * Math.PI / 180;
  const xx = Math.min(1, Math.max(0, x)), mr = s.muv / s.mul;
  const Z = (1 - xx) ** 2 + xx * xx * s.rhol / s.rhov * mr ** 0.2;
  const F = xx ** 0.9525 * (1 - xx) ** 0.414, H = (s.rhol / s.rhov) ** 1.132 * mr ** 0.44 * (1 - mr) ** 3.542;
  // 1 − entrained liquid fraction
  const E1 = xx > 0 && s.sigma > 0 ? Math.min(1, Math.max(0.05, -0.331 * Math.log(s.mul * Ga * xx / (s.rhov * s.sigma)) - 0.0919)) : 1;
  const eD = 0.18 * (t.mf.e / D) / (0.1 + Math.cos(be)), f = (1.74 - 2 * Math.log10(2 * eD)) ** -2 / 4;
  return (Z + 3.595 * F * H * E1 ** (1.398 * s.p / pc)) * 2 * f * Ga * Ga / (D * s.rhol);
}
/** root diameter below which the automatic choice takes the models checked on 5 mm tubes, m */
const D_SMALL = 6.9e-3;
const isCav = (t: MicroTube) => (t.cond ?? 'auto') === 'auto' ? t.Di < D_SMALL : t.cond === 'cav';
const isDiani = (t: MicroTube) => (t.dp ?? 'auto') === 'auto' ? t.Di < D_SMALL : t.dp === 'diani';
export const hCondMicro = (x: number, G: number, dT: number, t: MicroTube, s: Sat, pc: number) => (isCav(t) ? hCavMicro(x, G, dT, t, s) : hMicroCond(x, G, t.Dh, s, pc));
/** two-phase pressure drop over dz of a micro-fin tube, Pa: friction and (homogeneous) acceleration */
export function dpMicro(x0: number, x1: number, dz: number, G: number, t: MicroTube, s: Sat, pc: number): { fric: number; acc: number } {
  const d = dpChoi(x0, x1, dz, G, t.Dh, s);
  return isDiani(t) ? { fric: dpdzDiani((x0 + x1) / 2, G, t, s, pc) * dz, acc: d.acc } : d;
}

/** parameters of a micro-fin tube flow outside the data of the correlations ('b' boiling, 'c' condensation) */
export function microRange(kind: 'b' | 'c', G: number, t: MicroTube, s: Sat, pc: number): string[] {
  const w: string[] = [], pr = s.p / pc, Re = G * t.Dh / s.mul, rr = s.rhol / s.rhov;
  const r = (k: string, v: number, lo: number, hi: number) => { if (!(v >= lo * 0.999 && v <= hi * 1.001)) w.push(k); };
  if (kind === 'b') { r('p/pc', pr, 0.04, 0.69); r('ρl/ρv', rr, 5, 147); r('G', G, 48, 859); r('Re', Re, 628, 23512); }
  else if (!isCav(t)) { r('p/pc', pr, 0.22, 0.62); r('Re', Re, 3500, 24000); }
  else r('G', G * tip(t).kG, 75, 600);
  if (isDiani(t)) r('G(Δp)', G * tip(t).kG, 200, 600);
  return w;
}
/** the micro-fins themselves: against the data of TN 2224 (Table 4) for boiling; for condensation against the limits of
 *  the chosen model (Cavallini: e/D < 0.04 and the usual tubes, helix 6–30°; NIST: the one 8.9 mm tube) */
export function microGeomRange(t: MicroTube, kind: 'b' | 'c'): string[] {
  const w: string[] = [], m = t.mf, r = (k: string, v: number, lo: number, hi: number) => { if (!(v >= lo * 0.999 && v <= hi * 1.001)) w.push(k); };
  r('e', m.e * 1e3, 0.1, 0.26);
  if (kind === 'b') { r('nf', m.nf, 40, 82); r('apex', m.apex, 11, 66); r('D', t.Di * 1e3, 2.1, 12); }
  else if (isCav(t)) { r('nf', m.nf, 40, 70); r('e/D', m.e / tip(t).D, 0, 0.04); r('helix', m.helix ?? HELIX_DEF, 6, 30); r('D', t.Di * 1e3, 3.5, 15); }
  else r('D', t.Di * 1e3, 8, 10);
  return w;
}
