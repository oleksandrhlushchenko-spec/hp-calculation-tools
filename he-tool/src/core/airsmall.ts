// Air side of fin-and-tube coils with small tubes (about 3–5 mm), dry surface. The correlations of Wang et al. stop at
// a collar diameter of 6.9 mm; the ones here continue below it.
//
//  louver, slit - Nasuta D. (2017) Determining the air-side performance of small-diameter, enhanced tube-fin heat
//           exchangers through numerical and experimental methods. MSc thesis, University of Maryland,
//           doi:10.13016/M2VD6P548, Appendices A–C. First published by Sarpotdar S., Nasuta D., Aute V. (2016), Int.
//           Refrig. Air Cond. Conf. Purdue, papers 1715 (louver) and 1714 (slit). Fits to CFD (louver: 1256 runs),
//           then corrected by tests of 16 coils with 5 mm tubes: factors of Table 21 on h (0.793 louver, 0.678 slit)
//           and on Δp (0.984, 0.834). With them the measured h is met within 20 % for 99 % (louver) and 86 % (slit)
//           of the points and Δp within 20 % for all of them.
//  wavy (herringbone) - Fernandes Bacellar D. (2016) Airside passive heat transfer enhancement, using multi-scale
//           analysis and shape optimization, for compact heat exchangers with small characteristic lengths. PhD thesis,
//           University of Maryland, hdl:1903/19066, eqs. 87–92, Tables 46–47 (2–10 rows). Fit to 1300 CFD runs, 96 % of
//           Nu and 95 % of Cf within 15 %; NOT checked by tests at 5 mm. Table 51 follows Nu = h·Dh/k (eq. 89) except
//           for the equilateral designs, whose h is higher by 1/ηo; the definition is used here (the lower h).
// Each correlation keeps the areas, the velocity and the Reynolds number of its own paper; the result is converted to
// the definitions of the coil model (j and f on the minimum section of geom.ts), so h and Δp stay those of the paper.
import type { CoilGeom, CoilAreas } from './geom';
import { ETA_LOUVER, J_LOUVER, F_LOUVER, ETA_SLIT, J_SLIT, F_SLIT, NU_HERR, CF_HERR, type Term } from './airsmallData';

const ln = Math.log, PI = Math.PI;
/** correction factors from the tests of 5 mm coils (Nasuta 2017, Table 21) */
export const CORR = { louver: { h: 0.793, dp: 0.984 }, slit: { h: 0.678, dp: 0.834 } } as const;
/** default number of louvers per tube row */
export const NL_DEF = 4;

const ev = (T: Term[], L: number[]) => {
  let s = 0;
  for (const [c, i, k] of T) s += i === undefined ? c : k === undefined ? c * L[i] : c * L[i] * L[k];
  return Math.exp(s);
};

/** the cell of the louver and slit correlations: areas per half pitch and one fin (code of Appendices A–C) */
export function umdCell(g: CoilGeom): { Dc: number; A: number; Am: number; sigma: number; Dh: number; phi: number } {
  const { Pt, Pl, Nr: N, Fp, tf } = g, Dc = g.Do + 2 * tf;
  const A = 2 * (Pt / 2 * Pl * N - PI / 4 * Dc * Dc / 2 * N) + Pt * tf + PI * Dc * N * (Fp - tf) / 2;
  const block = (Pt - Dc) * tf / Fp, xd = Math.hypot(Pt / 2, Pl);
  const across = Pt - Dc - block, c = Math.min(across, 2 * (xd - Dc - block));
  const Am = ((g.Nt - 1) * c + across) * Fp / g.Nt / 2;
  const Req = 1.27 * Pt / Dc * Math.sqrt(xd / Pt - 0.3);
  return { Dc, A, Am, sigma: Am / (Pt / 2 * Fp), Dh: 4 * Am * Pl * N / A, phi: (Req - 1) * (1 + 0.35 * ln(Req)) };
}

/** j and f of the louver and slit correlations in their own definitions, before the correction by tests */
export function umdJF(kind: 'louver' | 'slit', Re: number, g: CoilGeom): { j: number; f: number } {
  const u = umdCell(g), sl = kind === 'slit', X = sl ? g.Sh! : g.Lp!, n = sl ? g.Ns! : g.Nl ?? NL_DEF, th = 27 * PI / 180;
  // the louver height of the correlation follows from the pitch at 27° (+ the fin of the CFD model)
  const Lh = g.Lp ? g.Lp * Math.sin(th) * Math.cos(th) + 0.000125 : 1;
  const L = [g.Pl, g.Pt, g.Nr, X, n, g.Fp, Lh, u.Dc, u.Dh, u.A, u.Am, Re, u.sigma, u.phi, 1].map(ln);
  L[14] = ln(ev(sl ? ETA_SLIT : ETA_LOUVER, L));
  return { j: ev(sl ? J_SLIT : J_LOUVER, L), f: ev(sl ? F_SLIT : F_LOUVER, L) };
}

const pow = (x: number[], T: [string, number][]) => {
  let s = 0;
  for (const [p, c] of T) { let t = c; for (let i = 0; i < 7; i++) for (let k = +p[i]; k > 0; k--) t *= x[i]; s += t; }
  return Math.exp(s);
};
/** Nu (on Dh) and Cf of the herringbone wavy fin; Re on Do and the velocity in the minimum section */
export function herrNuCf(Re: number, g: CoilGeom): { Nu: number; Cf: number } {
  const x = [g.Fp / g.Do, g.Pl / g.Do, g.Pt / g.Do, g.Pd! / g.Xf!, g.tf / g.Fp, g.Nr, Re].map(ln);
  return { Nu: pow(x, NU_HERR), Cf: pow(x, CF_HERR) };
}

/** a small-tube correlation exists for this fin type */
export const hasSmall = (g: CoilGeom) => g.fin !== 'plain';

/** geometry outside the data of the small-tube correlation of this fin type (empty: it applies) */
export function smallMisfit(g: CoilGeom): string[] {
  const w: string[] = [], D = g.Do, r = (k: string, v: number, lo: number, hi: number) => { if (!(v >= lo * 0.999 && v <= hi * 1.001)) w.push(k); };
  if (g.fin === 'plain') return ['plain'];
  if (g.fin === 'wavy') {
    r('Do', D * 1e3, 2, 5); r('PlDo', g.Pl / D, 1.25, 4); r('PtDo', g.Pt / D, 1.25, 4); r('Nr', g.Nr, 2, 10);
    r('Fp', g.Fp * 1e3, 0.5, 2.5); r('tf', g.tf * 1e3, 0.05, 0.1); r('tan', g.Pd! / g.Xf!, 0.088, 0.84);
    return w;
  }
  // nominal 3–5 mm; an expanded 5 mm tube is about 5.2 mm. The fins of the CFD and of the tested coils: 0.095–0.125 mm
  r('Do', D * 1e3, 3, 5.22); r('PlDo', g.Pl / D, 2, 4); r('PtPl', g.Pt / g.Pl, 1, 2); r('Nr', g.Nr, 1, 6);
  r('Fp', g.Fp * 1e3, 25.4 / 40, 25.4 / 14); r('tf', g.tf * 1e3, 0.095, 0.125);
  if (g.fin === 'louver') { r('Lp', g.Lp! * 1e3, 0.8, 1.8); r('Nl', g.Nl ?? NL_DEF, 2, 8); }
  else { r('Sh', g.Sh! / (g.Fp - g.tf), 0.3, 0.7); r('Ns', g.Ns!, 2, 6); }
  return w;
}

/** Prandtl number of the air in the wavy-fin data (Bacellar 2016, Table 24) */
const PR_HERR = 1005 * 1.86e-5 / 2.57e-2;

/** j and f in the definitions of the coil model; Re on the collar diameter and the section Ac of geom.ts, nu: kinematic
 *  viscosity of the air (for the range of the face velocity) */
export function smallJF(Re: number, g: CoilGeom, a: CoilAreas, nu = 1.55e-5): { j: number; f: number; warn: string[] } {
  const warn = smallMisfit(g), uf = Re * nu / a.Dc * a.sigma, wavy = g.fin === 'wavy', uLo = wavy ? 0.5 : 0.75;
  if (!(uf >= uLo * 0.999 && uf <= (wavy ? 7 : 5) * 1.001)) warn.push('u');
  // far below the data (under 0.4 m/s) the quadratic fits are not extended: laminar trends j ~ Re^−0.5, f ~ Re^−1
  const Re0 = 0.4 * a.Dc / (1.55e-5 * a.sigma), lam = Re < Re0 ? Re / Re0 : 1, R = Re / lam;
  let j: number, f: number;
  if (wavy) {
    const D = g.Do, bl = 1 - g.tf / g.Fp;
    let gap = g.Pt - D;
    if (g.Nr > 1) gap = Math.min(gap, 2 * (Math.hypot(g.Pt / 2, g.Pl) - D));
    const sg = gap * bl / g.Pt, A = 2 * (g.Pt * g.Pl - PI * D * D / 4) * Math.hypot(1, g.Pd! / g.Xf!) + PI * D * (g.Fp - g.tf), Dh = 4 * gap * (g.Fp - g.tf) * g.Pl / A;
    const s = a.sigma / sg, r = herrNuCf(R * s * D / a.Dc, g);
    // h = Nu·k/Dh → j = Nu·Dc/(Dh·Re·Pr^⅓); Δp = Cf·(4·depth/Dh)·G²/2ρ
    j = r.Nu * a.Dc / (Dh * R * Math.cbrt(PR_HERR));
    f = r.Cf * (4 * a.depth / Dh) * s * s / (a.Ao / a.Ac);
  } else {
    const kind = g.fin === 'slit' ? 'slit' : 'louver', u = umdCell(g), s = a.sigma / u.sigma, r = umdJF(kind, R * s, g);
    j = r.j * s * CORR[kind].h;
    f = r.f * (u.A / u.Am) * s * s / (a.Ao / a.Ac) * CORR[kind].dp;
  }
  return { j: j * lam ** -0.5, f: f / lam, warn };
}
