// Shell-and-tube heat exchanger: geometry of the bundle and the correlations of both sides.
//
// Shell side, single phase: the Bell–Delaware method in the form of Taborek J. (1983), Heat Exchanger Design
// Handbook §3.3 (as also given by Serth R.W., Lestina T., Process Heat Transfer, 2nd ed. 2014, ch. 6): the ideal tube
// bank j and f of Taborek, corrected by J_c (baffle cut), J_l (leakages), J_b (bundle bypass), J_s (unequal end
// spacing), J_r (laminar adverse gradient); the pressure drop by cross flow, window and end zones with R_l, R_b, R_s.
// Clearances by default from TEMA (9th ed., RCB-4.2 and 4.3). Formulas checked against ht (C. Bell, MIT licence).
//
// Shell side, condensation on the bundle: Nusselt (1916) for a horizontal tube, 0.725, with the Rohsenow latent heat
// and the Kern (1958) row factor N^(−1/6); low-fin tubes by Beatty K.O., Katz D.L. (1948) Chem. Eng. Prog. 44:55–70.
//
// Tube side, micro-fin tubes (inner helical fins):
// - geometry: Kedzierski M.A., Lin L. (2022) NIST TN 2224, eqs. (1), (4), (5);
// - flow boiling: NIST TN 2224 eq. (7), mixtures eq. (8) (public domain, U.S. Government work);
// - condensation: Kedzierski M.A., Goncalves J.M. (1997) NISTIR 6095 eq. (11);
// - two-phase pressure drop: Choi J.Y., Kedzierski M.A., Domanski P.A. (1999) NISTIR 6333;
// - single phase: our estimate, the smooth-tube coefficient on the root diameter times the area ratio in turbulent
//   flow (Re ≥ 10⁴), falling linearly to no enhancement at Re 2300.
import type { Sat } from './fluid';

const GRAV = 9.81;
export type Layout = 30 | 45 | 60 | 90;

export interface MicroFin {
  /** fin height, m */ e: number;
  /** number of fins */ nf: number;
  /** fin apex (included) angle, degrees */ apex: number;
  /** fin tip thickness, m (0: sharp) */ tt?: number;
  /** helix angle, degrees (Cavallini 2009, Diani 2014; the NIST correlations do not use it) */ helix?: number;
}
export interface LowFin {
  /** fins per metre */ fpm: number;
  /** fin height, m (the outside diameter Do is over the fins) */ h: number;
  /** fin thickness, m */ tf: number;
}
export interface ShellGeom {
  /** shell inside diameter, m */ Ds: number;
  /** tube outside diameter (over the fins for low-fin tubes), m */ Do: number;
  /** wall thickness under the fins (at the root), m */ tw: number;
  /** tube material conductivity, W/(m K) */ kTube: number;
  /** effective tube length between the tube sheets, m */ L: number;
  /** number of tubes (straight tubes; a tube in every pass is counted once) */ Nt: number;
  /** tube pitch, m */ Pt: number;
  /** layout angle: 30 triangular, 60 rotated triangular, 90 square, 45 rotated square */ layout: Layout;
  /** tube passes */ Np: number;
  /** baffle cut, fraction of Ds */ Bc: number;
  /** central baffle spacing, m */ Lbc: number;
  /** inlet and outlet baffle spacing, m (default: the rest of the length shared equally) */ Lbi?: number; Lbo?: number;
  /** diametral clearances shell–baffle, tube–baffle hole, shell–bundle, m (defaults: TEMA, fixed tube sheet) */
  Lsb?: number; Ltb?: number; Lbb?: number;
  /** pairs of sealing strips */ Nss?: number;
  inner: 'smooth' | 'microfin'; mf?: MicroFin;
  outer: 'smooth' | 'lowfin'; lf?: LowFin;
}

export interface BD {
  Sm: number; Sw: number; Ssb: number; Stb: number; Sb: number; Fc: number; Fw: number; Ntcc: number; Ntcw: number; Dw: number;
  rs: number; rlm: number; Fsbp: number; rss: number; thetaDs: number; Dotl: number; Dctl: number; Pp: number; Pn: number;
  Lsb: number; Ltb: number; Lbb: number; Jc: number; Jl: number; Rl: number;
}
export interface ShellAreas {
  /** inner root diameter, outer root diameter, m */ Di: number; Dr: number;
  /** outside area per metre of one tube: total, bare root part, fins; inside actual area per metre */ aoL: number; arL: number; afL: number; aiL: number;
  /** tube-side flow area of one tube and hydraulic diameter */ Aca: number; Dh: number;
  /** diameter that blocks the cross flow (fins projected) */ Dproj: number;
  /** total outside and inside areas, m² */ Ao: number; Ai: number;
  /** number of baffles and the end spacings, m */ Nb: number; Lbi: number; Lbo: number;
  /** compartment lengths, from z = 0 */ comp: number[];
  /** tubes per pass */ Ntp: number;
  /** volumes inside the tubes and in the shell, m³ */ Vt: number; Vs: number;
  /** estimated largest tube count for the shell */ NtMax: number;
  /** mean number of tubes in a vertical column (condensate inundation) */ Nrow: number;
  bd: BD;
}

const rad = (d: number) => d * Math.PI / 180;
/** micro-fin tube of the root diameter Di (NIST TN 2224 eqs. 1, 4, 5): actual inner perimeter, flow area, hydraulic
 *  diameter; pitchLeft: the root length left between two fins (≤ 0: the fins overlap) */
export function microGeom(Di: number, m: MicroFin): { aiL: number; Aca: number; Dh: number; pitchLeft: number } {
  const tt = m.tt ?? 0, tb = tt + 2 * m.e * Math.tan(rad(m.apex) / 2);
  const aiL = 2 * m.nf * Math.sqrt(m.e * m.e + ((tb - tt) / 2) ** 2) + Math.PI * Di - m.nf * (tb - tt);
  const Aca = Math.PI * Di * Di / 4 - m.nf * m.e * (tt + tb) / 2;
  return { aiL, Aca, Dh: 4 * Aca / aiL, pitchLeft: Math.PI * Di / m.nf - tb };
}
/** pitch normal and parallel to the cross flow, and the effective pitch of the narrowest gaps */
function pitches(g: ShellGeom): { Pn: number; Pp: number; Peff: number; C1: number } {
  const P = g.Pt;
  switch (g.layout) {
    case 30: return { Pn: P, Pp: 0.866 * P, Peff: P, C1: 0.866 };
    case 60: return { Pn: 1.732 * P, Pp: 0.5 * P, Peff: 0.866 * P, C1: 0.866 };
    case 45: return { Pn: 1.414 * P, Pp: 0.707 * P, Peff: 0.707 * P, C1: 1 };
    default: return { Pn: P, Pp: P, Peff: P, C1: 1 };
  }
}
/** TEMA RCB-4.3 shell-to-baffle diametral clearance, m */
/** bundle-to-shell diametral clearance when not given: Taborek's fixed-tubesheet fit 12 mm + 0.005 Ds for process
 *  shells; small refrigerant shells (Ds < 300 mm) have the bundle filling the shell: one tube gap plus 2 mm (never above
 *  the fit). Audit 0.1.5 M3. */
export function autoLbb(g: { Ds: number; Do: number; Pt: number }): number {
  const big = Math.max(0.010, 0.012 + 0.005 * g.Ds);
  if (g.Ds >= 0.3) return big;
  return Math.min(big, Math.max(0.003, g.Pt - g.Do + 0.002));
}
export function temaLsb(Ds: number): number {
  const IN = 0.0254, d = Ds / IN;
  if (d < 18) return 0.125 * IN;
  if (d < 40) return 0.1875 * IN;
  if (d < 55) return 0.25 * IN;
  if (d < 70) return 0.3125 * IN;
  if (d < 85) return 0.375 * IN;
  return 0.4375 * IN;
}
/** TEMA RCB-4.2 tube-to-baffle-hole diametral clearance, m */
export function temaLtb(Do: number, span: number): number { return Do <= 0.03175 && span > 0.914 ? 0.0254 / 64 : 0.0254 / 32; }

export function shellGeomErrors(g: ShellGeom): string[] {
  const e: string[] = [];
  if (!(g.Ds > 0.05 && g.Ds < 4)) e.push('err.st.Ds');
  if (!(g.Do > 3e-3 && g.Do < 0.08 && g.tw > 0.1e-3 && 2 * g.tw < 0.5 * g.Do)) e.push('err.st.Do');
  if (!(g.Pt >= 1.2 * g.Do)) e.push('err.st.Pt');
  if (!(g.L > 0.2)) e.push('err.st.L');
  if (!(Number.isInteger(g.Np) && g.Np >= 1 && g.Np <= 8)) e.push('err.st.Np');
  if (!(Number.isInteger(g.Nt) && g.Nt >= g.Np)) e.push('err.st.Nt');
  if (!(g.Bc >= 0.15 && g.Bc <= 0.45)) e.push('err.st.Bc');
  if (!(g.Lbc > 0.02 && g.Lbc <= g.L / 2)) e.push('err.st.Lbc');
  if (!(g.kTube > 0)) e.push('err.st.k');
  if (g.Ds < 4 * g.Pt) e.push('err.st.Ds');
  if (g.inner === 'microfin') {
    const m = g.mf, Dr = g.Do - 2 * g.tw - (g.outer === 'lowfin' ? 2 * (g.lf?.h ?? 0) : 0);
    if (!m || !(m.e > 0.02e-3 && m.e < Dr / 8 && m.nf >= 8 && m.nf <= 120 && m.apex >= 5 && m.apex <= 90)) e.push('err.st.mf');
  }
  if (g.outer === 'lowfin') {
    const f = g.lf;
    if (!f || !(f.fpm >= 200 && f.fpm <= 2500 && f.h > 0.2e-3 && f.h < 0.2 * g.Do && f.tf > 0.05e-3 && f.tf * f.fpm < 0.8)) e.push('err.st.lf');
  }
  return e;
}

export function shellAreas(g: ShellGeom): ShellAreas {
  const lf = g.outer === 'lowfin' ? g.lf! : undefined;
  const Dr = lf ? g.Do - 2 * lf.h : g.Do;
  const Di = Dr - 2 * g.tw;
  // outside: root part, fins (two faces and the tip), projected diameter that blocks the cross flow
  let arL = Math.PI * Dr, afL = 0, Dproj = g.Do;
  if (lf) {
    arL = Math.PI * Dr * (1 - lf.tf * lf.fpm);
    afL = lf.fpm * (Math.PI / 2 * (g.Do * g.Do - Dr * Dr) + Math.PI * g.Do * lf.tf);
    Dproj = Dr + 2 * lf.h * lf.tf * lf.fpm;
  }
  // inside: actual perimeter, flow area and hydraulic diameter (NIST TN 2224 eqs. 1, 4, 5)
  let aiL = Math.PI * Di, Aca = Math.PI * Di * Di / 4, Dh = Di;
  if (g.inner === 'microfin' && g.mf) {
    ({ aiL, Aca, Dh } = microGeom(Di, g.mf));
  }
  // baffles
  const fit = g.Lbi === undefined && g.Lbo === undefined;
  let Nb: number, Lbi: number, Lbo: number;
  if (fit) {
    Nb = Math.max(1, Math.round(g.L / g.Lbc) - 1);
    Lbi = Lbo = (g.L - (Nb - 1) * g.Lbc) / 2;
  } else {
    Lbi = g.Lbi ?? g.Lbc; Lbo = g.Lbo ?? g.Lbc;
    Nb = Math.max(1, Math.round((g.L - Lbi - Lbo) / g.Lbc) + 1);
  }
  const comp = [Lbi, ...Array(Nb - 1).fill(g.Lbc), Lbo];
  const sc = g.L / comp.reduce((a, b) => a + b, 0);
  for (let i = 0; i < comp.length; i++) comp[i] *= sc;
  // Bell–Delaware areas
  const { Pn, Pp, Peff, C1 } = pitches(g);
  const Lsb = g.Lsb ?? temaLsb(g.Ds), Ltb = g.Ltb ?? temaLtb(g.Do, 2 * g.Lbc), Lbb = g.Lbb ?? autoLbb(g);
  const Ds = g.Ds, Dotl = Ds - Lbb, Dctl = Dotl - g.Do;
  const thetaDs = 2 * Math.acos(1 - 2 * g.Bc);
  const cl = (Ds / Dctl) * (1 - 2 * g.Bc);
  const thetaCtl = cl < 1 ? 2 * Math.acos(Math.max(-1, cl)) : 0;
  const Fw = (thetaCtl - Math.sin(thetaCtl)) / (2 * Math.PI), Fc = 1 - 2 * Fw;
  const Sm = g.Lbc * (Lbb + Dctl / Peff * (g.Pt - Dproj));
  const Swg = Ds * Ds / 8 * (thetaDs - Math.sin(thetaDs));
  const Swt = g.Nt * Fw * Math.PI * Dproj * Dproj / 4;
  const Sw = Math.max(1e-6, Swg - Swt);
  const Dw = 4 * Sw / (Math.PI * Dproj * g.Nt * Fw + thetaDs * Ds);
  const Ntcc = Math.max(1, Ds * (1 - 2 * g.Bc) / Pp);
  const Ntcw = Math.max(0.5, 0.8 / Pp * (Ds * g.Bc - (Ds - Dctl) / 2));
  const Ssb = Ds * Lsb * (2 * Math.PI - thetaDs) / 4;
  const Stb = Math.PI / 4 * ((g.Do + Ltb) ** 2 - g.Do ** 2) * g.Nt * (1 - Fw);
  const Sb = g.Lbc * Lbb;
  const rs = Ssb / (Ssb + Stb), rlm = (Ssb + Stb) / Sm, Fsbp = Sb / Sm, rss = (g.Nss ?? 0) / Ntcc;
  const Jc = 0.55 + 0.72 * Fc;
  const Jl = 0.44 * (1 - rs) + (1 - 0.44 * (1 - rs)) * Math.exp(-2.2 * rlm);
  const pR = -0.15 * (1 + rs) + 0.8;
  const Rl = Math.exp(-1.33 * (1 + rs) * Math.pow(rlm, pR));
  const bd: BD = { Sm, Sw, Ssb, Stb, Sb, Fc, Fw, Ntcc, Ntcw, Dw, rs, rlm, Fsbp, rss, thetaDs, Dotl, Dctl, Pp, Pn, Lsb, Ltb, Lbb, Jc, Jl, Rl };
  // largest tube count: tube field in the outer tube limit, less the pass partition lanes (estimate)
  const NtMax = Math.floor(Math.PI / 4 * Dctl * Dctl / (C1 * g.Pt * g.Pt) * (1 - (g.Np > 1 ? 0.03 + 0.012 * g.Np : 0)));
  const Ntp = g.Nt / g.Np;
  const Vt = g.Nt * Aca * g.L;
  const Vs = (Math.PI / 4 * Ds * Ds - g.Nt * Math.PI / 4 * Dproj * Dproj) * g.L;
  const Nrow = Math.max(1, Math.PI / 4 * Dctl / (g.layout === 90 ? g.Pt : g.layout === 45 ? 0.707 * g.Pt : g.layout === 30 ? 0.866 * g.Pt : 0.5 * g.Pt));
  return {
    Di, Dr, aoL: arL + afL, arL, afL, aiL, Aca, Dh, Dproj, Ao: g.Nt * g.L * (arL + afL), Ai: g.Nt * g.L * aiL,
    Nb, Lbi: comp[0], Lbo: comp[comp.length - 1], comp, Ntp, Vt, Vs, NtMax, Nrow, bd,
  };
}

// ---------------------------------------------------------------- Bell–Delaware
type Coef = [number, number, number, number]; // a1 a2 b1 b2
const IDEAL: Record<30 | 45 | 90, { a3: number; a4: number; b3: number; b4: number; r: Coef[] }> = {
  // Re ranges: ≥1e4, 1e3–1e4, 1e2–1e3, 10–1e2, <10
  30: { a3: 1.450, a4: 0.519, b3: 7.00, b4: 0.500, r: [[0.321, -0.388, 0.372, -0.123], [0.321, -0.388, 0.486, -0.152], [0.593, -0.477, 4.570, -0.476], [1.360, -0.657, 45.100, -0.973], [1.400, -0.667, 48.000, -1.000]] },
  45: { a3: 1.930, a4: 0.500, b3: 6.59, b4: 0.520, r: [[0.370, -0.396, 0.303, -0.126], [0.370, -0.396, 0.333, -0.136], [0.730, -0.500, 3.500, -0.476], [1.498, -0.656, 26.200, -0.913], [1.550, -0.667, 32.000, -1.000]] },
  90: { a3: 1.187, a4: 0.370, b3: 6.30, b4: 0.378, r: [[0.370, -0.395, 0.391, -0.148], [0.107, -0.266, 0.0815, 0.022], [0.408, -0.460, 6.090, -0.602], [0.900, -0.631, 32.100, -0.963], [0.970, -0.667, 35.000, -1.000]] },
};
/** Taborek ideal tube bank: Colburn j and Fanning-type f (Δp_bi = 2 f Ntcc G²/ρ) */
export function idealBank(Re: number, layout: Layout, pitchRatio: number): { j: number; f: number } {
  const c = IDEAL[layout === 60 ? 30 : layout];
  const R = Math.max(1, Re);
  const k = R >= 1e4 ? 0 : R >= 1e3 ? 1 : R >= 100 ? 2 : R >= 10 ? 3 : 4;
  const [a1, a2, b1, b2] = c.r[k];
  const a = c.a3 / (1 + 0.14 * Math.pow(R, c.a4)), b = c.b3 / (1 + 0.14 * Math.pow(R, c.b4));
  return { j: a1 * Math.pow(1.33 / pitchRatio, a) * Math.pow(R, a2), f: b1 * Math.pow(1.33 / pitchRatio, b) * Math.pow(R, b2) };
}
export interface BDOut { h: number; Re: number; j: number; hIdeal: number; Jb: number; Js: number; Jr: number; J: number; f: number; Rb: number }
/** Bell–Delaware coefficient on the bare outside area (root area for low-fin tubes) at the mass flow m (kg/s);
 *  props of the bulk, muW the viscosity at the wall (liquids; NaN: no correction) */
export function bdH(g: ShellGeom, a: ShellAreas, m: number, pr: { mu: number; k: number; cp: number }, muW = NaN): BDOut {
  const b = a.bd, D = g.outer === 'lowfin' ? a.Dr : g.Do;
  const G = m / b.Sm, Re = Math.max(1e-3, D * G / pr.mu), Pr = pr.cp * pr.mu / pr.k;
  const ib = idealBank(Re, g.layout, g.Pt / a.Dproj);
  const phi = muW > 0 ? Math.pow(pr.mu / muW, 0.14) : 1;
  const hIdeal = ib.j * pr.cp * G * Math.pow(Pr, -2 / 3) * phi;
  const lam = Re < 100;
  const Jb = b.rss >= 0.5 ? 1 : Math.exp(-(lam ? 1.35 : 1.25) * b.Fsbp * (1 - Math.cbrt(2 * b.rss)));
  const n = lam ? 1 / 3 : 0.6, li = a.Lbi / g.Lbc, lo = a.Lbo / g.Lbc;
  const Js = (a.Nb - 1 + Math.pow(li, 1 - n) + Math.pow(lo, 1 - n)) / (a.Nb - 1 + li + lo);
  let Jr = 1;
  if (Re < 100) {
    const Nc = (b.Ntcc + b.Ntcw) * (a.Nb + 1), Jr20 = Math.max(0.4, Math.pow(10 / Nc, 0.18));
    Jr = Re <= 20 ? Jr20 : Jr20 + (20 - Re) / 80 * (Jr20 - 1);
  }
  const J = b.Jc * b.Jl * Jb * Js * Jr;
  const Rb = b.rss >= 0.5 ? 1 : Math.exp(-(lam ? 4.5 : 3.7) * b.Fsbp * (1 - Math.cbrt(2 * b.rss)));
  return { h: hIdeal * J, Re, j: ib.j, hIdeal, Jb, Js, Jr, J, f: ib.f / phi, Rb };
}
/** Bell–Delaware pressure drop of one compartment (index 0 … Nb) and of the window after it, Pa */
export function bdDp(g: ShellGeom, a: ShellAreas, idx: number, m: number, pr: { mu: number; rho: number }, o: BDOut): { cross: number; win: number } {
  const b = a.bd, G = m / b.Sm, lam = o.Re < 100;
  const dpbi = 2 * o.f * b.Ntcc * G * G / pr.rho;
  const Gw = m / Math.sqrt(b.Sm * b.Sw);
  const dpw = lam
    ? 26 * pr.mu / pr.rho * Gw * (b.Ntcw / (g.Pt - a.Dproj) + g.Lbc / (b.Dw * b.Dw)) + Gw * Gw / pr.rho
    : (2 + 0.6 * b.Ntcw) * Gw * Gw / (2 * pr.rho);
  const nn = lam ? 1 : 0.2;
  const end = idx === 0 || idx === a.Nb;
  let cross: number;
  if (end) {
    const r = (idx === 0 ? a.Lbi : a.Lbo) / g.Lbc;
    cross = dpbi * (1 + b.Ntcw / b.Ntcc) * o.Rb * Math.pow(1 / r, 2 - nn);
  } else cross = dpbi * o.Rb * b.Rl;
  return { cross, win: idx < a.Nb ? dpw * b.Rl : 0 };
}

// ---------------------------------------------------------------- condensation on the bundle
/** annular fin efficiency (Schmidt approximation), fin of height (Do − Dr)/2 */
export function etaLowFin(g: ShellGeom, a: ShellAreas, h: number): number {
  if (g.outer !== 'lowfin' || !g.lf) return 1;
  const r = a.Dr / 2, R = g.Do / 2, ratio = R / r;
  const mm = Math.sqrt(2 * h / (g.kTube * g.lf.tf));
  const phi = (ratio - 1) * (1 + 0.35 * Math.log(ratio));
  const X = mm * r * phi;
  return X > 1e-6 ? Math.tanh(X) / X : 1;
}
/** condensation on the outside of the bundle at the heat flux q (W/m² of the effective outside area): returns the
 *  coefficient on the effective area (root + η·fins). Nusselt 0.725 with h'fg = hfg + 0.68 cpl ΔT, Kern N^−1/6;
 *  low-fin tubes Beatty–Katz. */
export function hCondShell(g: ShellGeom, a: ShellAreas, s: Sat, q: number, hGuess: number): number {
  const hfg = s.hv - s.hl, base = s.kl ** 3 * s.rhol * (s.rhol - s.rhov) * GRAV / s.mul;
  const row = Math.pow(a.Nrow, -1 / 6);
  let h = hGuess > 0 ? hGuess : 3000;
  for (let k = 0; k < 4; k++) {
    const dT = Math.max(0.02, Math.abs(q) / h);
    const hf = hfg + 0.68 * s.cpl * dT;
    let hn: number;
    if (g.outer === 'lowfin' && g.lf) {
      const eta = etaLowFin(g, a, h), Aeff = a.arL + eta * a.afL;
      const Lm = Math.PI * (g.Do * g.Do - a.Dr * a.Dr) / (4 * g.Do);
      hn = 0.689 * Math.pow(base * hf / dT, 0.25) * (a.arL / Aeff * Math.pow(a.Dr, -0.25) + 1.3 * eta * a.afL / Aeff * Math.pow(Lm, -0.25));
    } else hn = 0.725 * Math.pow(base * hf / (dT * g.Do), 0.25);
    hn *= row;
    if (Math.abs(hn - h) < 1e-3 * h) { h = hn; break; }
    h = 0.5 * (h + hn);
  }
  return h;
}

// ---------------------------------------------------------------- micro-fin tubes
/** flow boiling in a micro-fin tube, NIST TN 2224 eq. (7) (and (8) for a glide): h on the actual inner area.
 *  G on the actual flow area, q on the actual inner area. */
export function hMicroBoil(x: number, G: number, Dh: number, s: Sat, q: number, pc: number, mf: MicroFin, mixc = true): number {
  const xx = Math.min(0.99, Math.max(0.01, x));
  const Re = G * Dh / s.mul, Pr = s.cpl * s.mul / s.kl, pr = s.p / pc;
  const Bo = Math.max(1, Math.abs(q)) / (G * (s.hv - s.hl));
  const sig = s.sigma > 0 ? s.sigma : 0.01;
  const Bd = GRAV * Dh * (s.rhol - s.rhov) * mf.e / (sig * mf.nf);
  const Co = Math.pow((1 - xx) / xx, 0.8) * Math.sqrt(s.rhov / s.rhol);
  const C1 = 0.53 - 0.64 * xx * xx, C2 = -0.23 * xx * xx, C3 = -5.80 * xx + 7.46 * xx * xx, C4 = 0.44 - 0.77 * xx + 0.40 * xx * xx;
  const C5 = 0.56 - 0.11 * xx, C6 = -0.068, C7 = -4.70 * xx + 6.22 * xx * xx;
  let Nu = 713.50 * Math.pow(Re, C1) * Math.pow(Pr, C2) * Math.pow(pr, C3) * Math.pow(Bo, C4) * Math.pow(Bd, C5) * Math.pow(Co, C6) * Math.pow(s.rhol / s.rhov, C7);
  if (mixc && s.glide > 0.05) Nu *= 1 - 0.166 * Math.pow(s.glide / s.Tl, 0.12 * xx * (1 - xx));
  return Nu * s.kl / Dh;
}
/** condensation in a micro-fin tube, NISTIR 6095 eq. (11): h on the actual inner area */
export function hMicroCond(x: number, G: number, Dh: number, s: Sat, pc: number): number {
  const xx = Math.min(0.999, Math.max(0.001, x));
  // the fit has (−log10 p/pc) in a negative power: held at the top of its data (p/pc 0.62) with margin to 0.69
  const Re = G * Dh / s.mul, Pr = s.cpl * s.mul / s.kl, pr = Math.min(0.69, s.p / pc);
  const vv = 1 / s.rhov, vl = 1 / s.rhol, v = xx * vv + (1 - xx) * vl, Sv = (vv - vl) / v;
  const Nu = 4.94 * Math.pow(Re, 0.235) * Math.pow(Pr, 0.308) * Math.pow(pr, -1.16 * xx * xx) * Math.pow(-Math.log10(pr), -0.887 * xx * xx) * Math.pow(Sv, 2.708 * xx);
  return Nu * s.kl / Dh;
}
/** two-phase pressure drop over a step dz with qualities x0 → x1, Choi et al. (1999) NISTIR 6333: friction and
 *  acceleration, homogeneous specific volumes; G on the actual flow area */
export function dpChoi(x0: number, x1: number, dz: number, G: number, Dh: number, s: Sat): { fric: number; acc: number } {
  const v = (x: number) => { const xx = Math.min(1, Math.max(0, x)); return xx / s.rhov + (1 - xx) / s.rhol; };
  const vin = v(x0), vout = v(x1);
  const Kf = Math.max(1, Math.abs(x1 - x0) * (s.hv - s.hl) / (dz * GRAV));
  const fN = 0.00506 * Math.pow(G * Dh / s.mul, -0.0951) * Math.pow(Kf, 0.1554);
  return { fric: fN * dz * (vout + vin) / Dh * G * G, acc: (vout - vin) * G * G };
}
/** single-phase enhancement of a micro-fin tube per unit length against the smooth tube of the root diameter:
 *  the area ratio in turbulent flow (Re ≥ 10⁴), none at Re ≤ 2300 (estimate) */
export function microSingleE(Re: number, areaRatio: number): number {
  const w = Math.min(1, Math.max(0, (Re - 2300) / 7700));
  return 1 + (areaRatio - 1) * w;
}
