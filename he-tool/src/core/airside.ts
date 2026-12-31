// Air side of a fin-and-tube coil: Colburn j and Fanning f factors, heat transfer coefficient, fin efficiency and
// pressure drop.
//
// Correlations (implemented from the published papers; coefficients cross-checked against two independent
// implementations: NIST EVAP-COND, file Airhtc.for, and python-hvac by T. Christiaens, MIT licence):
//  plain  - Wang C.C., Chi K.Y., Chang C.J. (2000) Heat transfer and friction characteristics of plain fin-and-tube
//           heat exchangers, part II: correlation. Int. J. Heat Mass Transfer 43:2693–2700. Eqs. for j and f.
//           (The NIST source prints 0.018 for the one-row j constant; the paper and python-hvac give 0.108.)
//  louver - Wang C.C., Lee C.J., Chang C.T., Lin S.P. (1999) Heat transfer and friction correlation for compact
//           louvered fin-and-tube heat exchangers. Int. J. Heat Mass Transfer 42:1945–1956.
//  wavy   - Wang C.C., Hwang Y.M., Lin Y.T. (2002) Empirical correlations for heat transfer and flow friction
//           characteristics of herringbone wavy fin-and-tube heat exchangers. Int. J. Refrigeration 25:673–680.
// Tubes under 6.9 mm of collar diameter (louver, slit, herringbone wavy): airsmall.ts.
// Fin efficiency: Schmidt (1949) equivalent circular fin for hexagonal (staggered) plate fins, the form used by the
// papers above to reduce their data. Wet fins: Threlkeld's enthalpy form, m² scaled by b/cp.
// Pressure drop: Kays & London core equation; the papers' f already includes the entrance and exit losses.
import type { CoilGeom, CoilAreas } from './geom';
import { hasSmall, smallJF, smallMisfit } from './airsmall';

/** the correlation used: Wang et al. for tubes of 7 mm and more, or the ones for small tubes */
export type AirCorr = 'wang' | 'small';
export interface JF { j: number; f: number; warn: string[]; corr: AirCorr }
type Raw = Omit<JF, 'corr'>;
/** smallest collar diameter in the data of Wang et al., m */
export const DC_WANG = 6.9e-3;

/** choice of the air-side correlation: by hand (g.airCorr), otherwise the small-tube one when Dc is below the data of
 *  Wang et al. and the geometry is inside its own data. Slit fins have the small-tube correlation only. */
export function airCorrOf(g: CoilGeom, Dc: number): AirCorr {
  if (g.fin === 'slit') return 'small';
  if (!hasSmall(g) || g.airCorr === 'wang') return 'wang';
  if (g.airCorr === 'small') return 'small';
  return Dc < DC_WANG * 0.9999 && smallMisfit(g).length === 0 ? 'small' : 'wang';
}

const ln = Math.log;

function plain(Re: number, g: CoilGeom, a: CoilAreas): Raw {
  const N = Math.min(g.Nr, 6), Dc = a.Dc, Dh = a.Dh, Pt = g.Pt, Pl = g.Pl, Fp = g.Fp, lnRe = ln(Re);
  let j: number;
  if (N < 2) {
    const P1 = 1.9 - 0.23 * lnRe, P2 = -0.236 + 0.126 * lnRe;
    j = 0.108 * Re ** -0.29 * (Pt / Pl) ** P1 * (Fp / Dc) ** -1.084 * (Fp / Dh) ** -0.786 * (Fp / Pt) ** P2;
  } else {
    const P3 = -0.361 - 0.042 * N / lnRe + 0.158 * ln(N * (Fp / Dc) ** 0.41);
    const P4 = -1.224 - 0.076 * (Pl / Dh) ** 1.42 / lnRe;
    const P5 = -0.083 + 0.058 * N / lnRe;
    const P6 = -5.735 + 1.21 * ln(Re / N);
    j = 0.086 * Re ** P3 * N ** P4 * (Fp / Dc) ** P5 * (Fp / Dh) ** P6 * (Fp / Pt) ** -0.93;
  }
  const F1 = -0.764 + 0.739 * Pt / Pl + 0.177 * Fp / Dc - 0.00758 / N;
  const F2 = -15.689 + 64.021 / lnRe, F3 = 1.696 - 15.695 / lnRe;
  const f = 0.0267 * Re ** F1 * (Pt / Pl) ** F2 * (Fp / Dc) ** F3;
  const warn: string[] = [];
  rng(warn, 'Re', Re, 300, 20000); rng(warn, 'Dc', Dc * 1e3, 6.9, 13.6); rng(warn, 'Pt', Pt * 1e3, 20.4, 31.8);
  rng(warn, 'Pl', Pl * 1e3, 12.7, 32); rng(warn, 'Fp', Fp * 1e3, 1.0, 8.7); rng(warn, 'Nr', g.Nr, 1, 6);
  return { j, f, warn };
}

function louver(Re: number, g: CoilGeom, a: CoilAreas): Raw {
  const N = Math.min(g.Nr, 6), Dc = a.Dc, Dh = a.Dh, Pt = g.Pt, Pl = g.Pl, Fp = g.Fp, Lp = g.Lp!, Lh = g.Lh!, lnRe = ln(Re);
  let j: number;
  if (Re < 1000) {
    const J1 = -0.991 - 0.1055 * (Pl / Pt) ** 3.1 * ln(Lh / Lp);
    const J2 = -0.7344 + 2.1059 * N ** 0.55 / (lnRe - 3.2);
    const J3 = 0.08485 * (Pl / Pt) ** -4.4 * N ** -0.68;
    const J4 = -0.1741 * ln(N);
    j = 14.3117 * Re ** J1 * (Fp / Dc) ** J2 * (Lh / Lp) ** J3 * (Fp / Pl) ** J4 * (Pl / Pt) ** -1.724;
  } else {
    const J5 = -0.6027 + 0.02593 * (Pl / Dh) ** 0.52 * N ** -0.5 * ln(Lh / Lp);
    const J6 = -0.4776 + 0.40774 * N ** 0.7 / (lnRe - 4.4);
    const J7 = -0.58655 * (Fp / Dh) ** 2.3 * (Pl / Pt) ** -1.6 * N ** -0.65;
    const J8 = 0.0814 * (lnRe - 3);
    j = 1.1373 * Re ** J5 * (Fp / Pl) ** J6 * (Lh / Lp) ** J7 * (Pl / Pt) ** J8 * N ** 0.3545;
  }
  let f: number;
  const lA = ln(a.AoAt);
  if (N === 1) {
    const F1 = 0.1691 + 4.4118 * (Fp / Pl) ** -0.3 * (Lh / Lp) ** -2 * ln(Pl / Pt) * (Fp / Pt) ** 3;
    const F2 = -2.6642 - 14.3809 / lnRe;
    const F3 = -0.6816 * ln(Fp / Pl);
    const F4 = 6.4668 * (Fp / Pt) ** 1.7 * lA;
    f = 0.00317 * Re ** F1 * (Fp / Pl) ** F2 * (Dh / Dc) ** F3 * (Lh / Lp) ** F4 * lA ** -6.0483;
  } else {
    const F5 = 0.1395 - 0.0101 * (Fp / Pl) ** 0.58 * (Lh / Lp) ** -2 * lA * (Pl / Pt) ** 1.9;
    const F6 = -6.4367 / lnRe, F7 = 0.07191 * lnRe, F8 = -2.0585 * (Fp / Pt) ** 1.67 * lnRe, F9 = 0.1036 * ln(Pl / Pt);
    f = 0.06393 * Re ** F5 * (Fp / Dc) ** F6 * (Dh / Dc) ** F7 * (Lh / Lp) ** F8 * N ** F9 * (lnRe - 4.0) ** -1.093;
  }
  const warn: string[] = [];
  rng(warn, 'Re', Re, 300, 8000); rng(warn, 'Dc', Dc * 1e3, 6.93, 10.42); rng(warn, 'Pt', Pt * 1e3, 17.7, 25.4);
  rng(warn, 'Pl', Pl * 1e3, 12.7, 22); rng(warn, 'Fp', Fp * 1e3, 1.2, 2.49); rng(warn, 'Nr', g.Nr, 1, 6);
  rng(warn, 'Lh', Lh * 1e3, 0.79, 1.4); rng(warn, 'Lp', Lp * 1e3, 1.7, 3.75);
  return { j, f, warn };
}

function wavy(Re: number, g: CoilGeom, a: CoilAreas): Raw {
  const N = Math.min(g.Nr, 6), Dc = a.Dc, Dh = a.Dh, Pt = g.Pt, Pl = g.Pl, fs = g.Fp - g.tf, lnRe = ln(Re);
  const tan = g.Pd! / g.Xf!;
  let j: number, f: number;
  if (Re < 1000) {
    const J1 = 0.0045 - 0.491 * Re ** (-0.0316 - 0.0171 * ln(N * tan)) * (Pl / Pt) ** (-0.109 * ln(N * tan))
      * (Dc / Dh) ** (0.542 + 0.0471 * N) * (fs / Dc) ** 0.984 * (fs / Pt) ** -0.349;
    const J2 = -2.72 + 6.84 * tan, J3 = 2.66 * tan;
    j = 0.882 * Re ** J1 * (Dc / Dh) ** J2 * (fs / Pt) ** J3 * (fs / Dc) ** -1.58 * tan ** -0.2;
    const F1 = -0.574 - 0.137 * (lnRe - 5.26) ** 0.245 * (Pt / Dc) ** -0.765 * (Dc / Dh) ** -0.243
      * (fs / Dh) ** -0.474 * tan ** -0.217 * N ** 0.035;
    const F2 = -3.05 * tan, F3 = -0.192 * N, F4 = -0.646 * tan;
    f = 4.37 * Re ** F1 * (fs / Dh) ** F2 * (Pl / Pt) ** F3 * (Dc / Dh) ** 0.2054 * N ** F4;
  } else {
    const j1 = -0.0545 - 0.0538 * tan - 0.302 * N ** -0.24 * (fs / Pl) ** -1.3 * (Pl / Pt) ** 0.379
      * (Pl / Dh) ** -1.35 * tan ** -0.256;
    const j2 = -1.29 * (Pl / Pt) ** (1.77 - 9.43 * tan) * (Dc / Dh) ** (0.229 - 1.43 * tan)
      * N ** (-0.166 - 1.08 * tan) * (fs / Pt) ** (-0.174 * ln(0.5 * N));
    j = 0.0646 * Re ** j1 * (Dc / Dh) ** j2 * (fs / Pt) ** -1.03 * (Pl / Dc) ** 0.432 * tan ** -0.692 * N ** -0.737;
    const f1 = -0.141 * (fs / Pl) ** 0.0512 * tan ** -0.472 * (Pl / Pt) ** 0.35 * (Pt / Dh) ** (0.449 * tan)
      * N ** (-0.049 + 0.237 * tan);
    const f2 = -0.562 * lnRe ** -0.0923 * N ** 0.013;
    const f3 = 0.302 * Re ** 0.03 * (Pt / Dc) ** 0.026;
    const f4 = -0.306 + 3.63 * tan;
    f = 0.228 * Re ** f1 * tan ** f2 * (fs / Pl) ** f3 * (Pl / Dc) ** f4 * (Dc / Dh) ** 0.383 * (Pl / Pt) ** -0.247;
  }
  const warn: string[] = [];
  rng(warn, 'Re', Re, 300, 10000); rng(warn, 'Dc', Dc * 1e3, 7.66, 16.85); rng(warn, 'Pt', Pt * 1e3, 21, 38.1);
  rng(warn, 'Pl', Pl * 1e3, 12.7, 33); rng(warn, 'Fp', g.Fp * 1e3, 1.21, 6.45); rng(warn, 'Nr', g.Nr, 1, 6);
  rng(warn, 'theta', Math.atan(tan) * 180 / Math.PI, 5.3, 18.5);
  return { j, f, warn };
}

function rng(w: string[], k: string, v: number, lo: number, hi: number) {
  if (!(v >= lo * 0.999 && v <= hi * 1.001)) w.push(k);
}

/** j and f at the Reynolds number based on the collar diameter and the maximum mass velocity; nu: kinematic viscosity
 *  of the air, m²/s (only for the velocity range of the small-tube correlations) */
export function jf(Re: number, g: CoilGeom, a: CoilAreas, nu?: number): JF {
  if (airCorrOf(g, a.Dc) === 'small') {
    const r = smallJF(Re, g, a, nu);
    if (!(r.j > 0 && r.f > 0 && Number.isFinite(r.j) && Number.isFinite(r.f))) throw new Error('err.airjf');
    return { j: r.j, f: r.f, warn: r.warn.map(k => 's.' + k), corr: 'small' };
  }
  const one = (R: number) => (g.fin === 'louver' ? louver(R, g, a) : g.fin === 'wavy' ? wavy(R, g, a) : plain(R, g, a));
  // below the data (Re 300) the fitted exponents run out of their domain (wavy: (ln Re − 5.26)^0.245 is NaN below
  // Re 192; louver: (ln Re − 4)^−1.093 below Re 55): from the value at Re 300, laminar trends j ~ Re^−0.5, f ~ Re^−1
  // (the range warning stays on)
  const R0 = 300;
  let r: Raw;
  if (Re < R0) { const b = one(R0); r = { j: b.j * (Re / R0) ** -0.5, f: b.f * (Re / R0) ** -1, warn: b.warn.includes('Re') ? b.warn : [...b.warn, 'Re'] }; }
  else r = one(Re);
  if (!(r.j > 0 && r.f > 0 && Number.isFinite(r.j) && Number.isFinite(r.f))) throw new Error('err.airjf');
  return { ...r, corr: 'wang' };
}

/** Schmidt equivalent-fin parameter φ for plate fins on a staggered bank (one row: the rectangular form) */
export function schmidtPhi(g: CoilGeom, Dc: number): number {
  const r = Dc / 2, xm = g.Pt / 2;
  let ratio: number;
  if (g.Nr > 1) { const xl = Math.hypot(g.Pt / 2, g.Pl) / 2; ratio = 1.27 * xm / r * Math.sqrt(Math.max(1e-6, xl / xm - 0.3)); }
  else { const xl = g.Pl / 2; ratio = 1.28 * xm / r * Math.sqrt(Math.max(1e-6, xl / xm - 0.2)); }
  ratio = Math.max(ratio, 1.0001);
  return (ratio - 1) * (1 + 0.35 * ln(ratio));
}
/** efficiency of the fin alone at the outside coefficient h, W/(m²·K); bcp = b/cp for a wet fin (1 when dry) */
export function finEff(h: number, g: CoilGeom, Dc: number, phi: number, bcp = 1): number {
  const m = Math.sqrt(2 * h * bcp / (g.kFin * g.tf));
  const x = m * Dc / 2 * phi;
  return x > 1e-9 ? Math.tanh(x) / x : 1;
}
/** surface (overall outside) efficiency */
export const surfEff = (etaF: number, finShare: number) => 1 - finShare * (1 - etaF);

/** air pressure drop through the core, Pa (Kays & London; f includes entrance and exit) */
export function airDp(G: number, f: number, a: CoilAreas, rhoIn: number, rhoOut: number): number {
  const rhoM = 2 / (1 / rhoIn + 1 / rhoOut);
  return G * G / (2 * rhoIn) * (f * a.Ao / a.Ac * rhoIn / rhoM + (1 + a.sigma * a.sigma) * (rhoIn / rhoOut - 1));
}
