// Air properties, friction and local loss coefficients. Published formulas, coded from their description; sources are
// named at each one and in the Method tab. Sizes in metres, velocities in m/s, pressures in Pa.

export const rhoAir = (tC: number, p: number) => p / (287.05 * (tC + 273.15));
/** barometric pressure of the standard atmosphere, Pa */
export const pAtm = (alt: number) => 101325 * (1 - 2.25577e-5 * alt) ** 5.25588;
/** dynamic viscosity, Sutherland */
export const muAir = (tC: number) => { const T = tC + 273.15; return 1.716e-5 * (T / 273.15) ** 1.5 * (273.15 + 110.4) / (T + 110.4); };
/** saturation pressure of water, Pa, and dew point, °C (Magnus) */
export const pSat = (t: number) => 611.2 * Math.exp(17.62 * t / (243.12 + t));
export const dewPoint = (t: number, rh: number) => { const g = Math.log(Math.max(rh, 0.1) / 100) + 17.62 * t / (243.12 + t); return 243.12 * g / (17.62 - g); };
/** water in the air with the dew point t, kg per kg of dry air */
export const humidity = (dew: number, p: number) => { const v = pSat(dew); return 0.622 * v / (p - v); };

/** Darcy friction factor: Colebrook-White; laminar 64/Re, linear between Re 2300 and 4000 */
export function lambda(Re: number, eD: number): number {
  if (Re < 1) return 64;
  if (Re <= 2300) return 64 / Re;
  if (Re < 4000) { const a = 64 / 2300, b = colebrook(4000, eD); return a + (b - a) * (Re - 2300) / 1700; }
  return colebrook(Re, eD);
}
function colebrook(Re: number, eD: number): number {
  let x = -2 * Math.log10(eD / 3.7 + 5.74 / Re ** 0.9);                    // 1/sqrt(λ), Swamee-Jain as the start
  for (let k = 0; k < 6; k++) x = -2 * Math.log10(eD / 3.7 + 2.51 * x / Re);
  return 1 / (x * x);
}

const rad = Math.PI / 180;
/** smooth bend: Idelchik diagram 6-1, ζ = kRe·A1·B1·C1 (friction is counted with the duct length).
 *  r = R0/D or R0/b0, ab = a0/b0 (side across the plane of the bend / side in the plane; 1 for round ducts) */
export function bendSmooth(deg: number, r: number, ab: number, Re: number): number {
  const A = deg <= 70 ? 0.9 * Math.sin(deg * rad) : deg >= 100 ? 0.7 + 0.35 * deg / 90 : 0.9 * Math.sin(70 * rad) + (0.7 + 0.35 * 100 / 90 - 0.9 * Math.sin(70 * rad)) * (deg - 70) / 30;
  const x = Math.max(r, 0.5), B = x >= 1 ? 0.21 / Math.sqrt(x) : 0.21 / x ** 2.5;
  const C = ab <= 4 ? 0.85 + 0.125 / Math.max(ab, 0.25) : 1.115 - 0.84 / Math.min(ab, 8);
  // rough walls, Re 4e4 … 2e5; above that no correction
  const R = Math.max(Re, 1e4), k = x > 0.7 ? 11.5 / R ** 0.19 : x >= 0.55 ? 5.45 / R ** 0.131 : 1 + 4400 / R;
  return A * B * (ab === 1 ? 1 : C) * Math.max(1, k);
}
/** mitre bend without vanes: Idelchik diagram 6-7, Weisbach's ζ with the correction A */
export function bendMitre(deg: number, ab: number): number {
  const s = Math.sin(deg * rad / 2) ** 2, C = ab === 1 ? 1 : 0.97 - 0.13 * Math.log(Math.min(8, Math.max(0.25, ab)));
  return C * (0.95 + 33.5 / Math.max(deg, 15)) * (0.95 * s + 2.05 * s * s);
}
/** mitre bend with turning vanes: an estimate for ordinary single-thickness vanes, scaled with the angle */
export const bendVanes = (deg: number) => 0.3 * Math.min(1.5, deg / 90);

/** gradual contraction F1 → F2 (F2 < F1), referred to the velocity in F2; Rennels & Hudson. deg = full angle */
export function contraction(f2f1: number, deg: number, lam: number): number {
  const b = Math.sqrt(f2f1), b2 = f2f1, b5 = b2 * b2 * b, a = deg * rad, sh = Math.sin(a / 2);
  const l = 1 + 0.622 * (a / Math.PI) ** 0.8 * (1 - 0.215 * b2 - 0.785 * b5);
  return lam * (1 - b2 * b2) / (8 * sh) + 0.0696 * sh * (1 - b5) * l * l + (l - 1) ** 2;
}
/** gradual expansion F1 → F2 (F1 < F2), referred to the velocity in F1; Rennels & Hudson. deg = full angle */
export function expansion(f1f2: number, deg: number, lam: number): number {
  const b2 = f1f2, b = Math.sqrt(b2), b4 = b2 * b2, a = deg * rad, e = (1 - b2) ** 2, fr = lam * (1 - b4) / (8 * Math.sin(a / 2));
  if (deg <= 20) return 8.3 * Math.tan(a / 2) ** 1.75 * e + fr;
  if (deg <= 60) return (1.366 * Math.sqrt(Math.sin(2 * Math.PI * (deg - 15) / 180)) - 0.17 - (b < 0.5 ? 3.28 * (0.0625 - b4) * Math.sqrt(0.025 * (deg - 20)) : 0)) * e + fr;
  const w = Math.sqrt((deg - 60) / 120);
  return b < 0.5 ? (1.205 - 3.28 * (0.0625 - b4) - 12.8 * b4 * b2 * w) * e : (1.205 - 0.2 * w) * e;
}

// ---- tees and wyes: Idelchik's correlations (chapter 7) in the form of Crane TP-410 (2009).
// All coefficients refer to the velocity in the common duct. q = Qb/Qc, f = Fb/Fc, the straight run keeps the common size.
/** dividing flow, branch at the angle deg to the flow */
export function divBranch(q: number, f: number, deg: number): number {
  const u = q / f, c = Math.cos(deg * rad);
  if (deg < 75) { const G = f <= 0.35 ? (q <= 0.4 ? 1.1 - 0.7 * q : 0.85) : q <= 0.6 ? 1 - 0.6 * q : 0.6; return G * (1 + u * u - 2 * u * c); }
  const G = f <= 2 / 3 ? 1 : 1 + 0.3 * q * q;
  return Math.sqrt(f) <= 2 / 3 ? G * (1 + u * u - 2 * u * c) : G * (1 + 0.3 * u * u - 2 * u * Math.min(0, c));
}
/** dividing flow, straight run */
export const divRun = (q: number, f: number) => (f <= 0.4 ? 0.4 : q <= 0.5 ? 2 * (2 * q - 1) : 0.3 * (2 * q - 1)) * q * q;
/** merging flow, branch */
export function conBranch(q: number, f: number, deg: number): number {
  const A = f <= 0.35 ? 1 : q <= 0.4 ? 0.9 * (1 - q) : 0.55;
  return A * (1 + (q / f) ** 2 - 2 * (1 - q) ** 2 - 2 * Math.cos(deg * rad) * q * q / f);
}
/** merging flow, straight run */
export const conRun = (q: number, f: number, deg: number) => (deg >= 75 ? 1.55 * q - q * q : 1 - (1 - q) ** 2 - 2 * Math.cos(deg * rad) * q * q / f);
/** merging of ducts none of which goes straight on: momentum balance of the junction.
 *  q, f, deg of this duct; others = momentum of the rest along the common duct, Σ (Qi/Qc)²·(Fc/Fi)·cos αi */
export const conSplit = (q: number, f: number, deg: number, others: number) => 1 + (q / f) ** 2 - 2 * others - 2 * Math.cos(deg * rad) * q * q / f;

/** sharp-edged orifice plate in a duct, f = F0/F1, referred to the duct velocity (Idelchik, diagram 4-14) */
export const orifice = (f: number) => ((1 + 0.707 * Math.sqrt(1 - f) - f) / f) ** 2;
/** free area ratio of the plate that gives ζ */
export function orificeFor(zeta: number): number {
  let a = 0.01, b = 0.9999;
  for (let k = 0; k < 50; k++) { const m = (a + b) / 2; if (orifice(m) > zeta) a = m; else b = m; }
  return (a + b) / 2;
}
/** throttle blade turned by the angle, single blade; Weisbach's measurements: [deg, round, rectangular] */
const BLADE: [number, number, number][] = [[5, 0.24, 0.28], [10, 0.52, 0.45], [15, 0.9, 0.77], [20, 1.54, 1.34], [25, 2.51, 2.16], [30, 3.91, 3.54], [35, 6.22, 5.72], [40, 10.8, 9.27], [45, 18.7, 15.07], [50, 32.6, 24.9], [55, 58.8, 42.7], [60, 118, 77.4], [65, 256, 158], [70, 751, 368]];
export function bladeAngle(zeta: number, round: boolean): number {
  const c = round ? 1 : 2;
  if (zeta <= BLADE[0][c]) return BLADE[0][0] * zeta / BLADE[0][c];
  for (let k = 1; k < BLADE.length; k++) if (zeta <= BLADE[k][c]) { const a = BLADE[k - 1], b = BLADE[k]; return a[0] + (b[0] - a[0]) * Math.log(zeta / a[c]) / Math.log(b[c] / a[c]); }
  return 70;
}
/** ζ of the blade at an angle; the damper itself when open: 0.2 (an estimate) */
export function bladeZeta(deg: number, round: boolean): number {
  const c = round ? 1 : 2, d = Math.min(70, Math.max(0, deg));
  if (d <= BLADE[0][0]) return 0.2 + (BLADE[0][c] - 0.2) * d / BLADE[0][0];
  const k = BLADE.findIndex(b => b[0] >= d), a = BLADE[k - 1], b = BLADE[k];
  return a[c] * (b[c] / a[c]) ** ((d - a[0]) / (b[0] - a[0]));
}
/** leakage factor of the tightness class, m³/(s·m²) at 1 Pa: f = k·p^0.65 (EN 12237, EN 1507) */
export const LEAK: Record<string, number> = { no: 0, A: 0.027e-3, B: 0.009e-3, C: 0.003e-3, D: 0.001e-3 };
/** equivalent roughness, mm */
export const ROUGH: Record<string, number> = { steel: 0.1, plastic: 0.01, flex: 3, concrete: 1.5, brick: 4 };
