// Heat transfer of zeotropic (gliding) mixtures: the mass-transfer resistance lowers the coefficient of the pure-
// fluid correlations. Applied to every fluid whose saturation has a glide (binary mixtures, also pseudo-pure blends).
import type { Sat } from './fluid';

/** boiling: Thome & Shakir (1987), h_mix = h / (1 + (h/q)·ΔT_bp·(1 − exp(−B0·q/(ρl·Δh_lv·βl)))), B0 = 1,
 *  βl = 0.0003 m/s; ΔT_bp taken as the glide at the pressure. Applied to the whole coefficient (conservative where
 *  convective boiling dominates). */
export function fBoilMix(h: number, q: number, s: Sat): number {
  const g = s.glide, qq = Math.abs(q);
  if (!(g > 0.05) || !(qq > 1) || !(h > 0)) return 1;
  const hlv = s.hv - s.hl;
  return 1 / (1 + (h / qq) * g * (1 - Math.exp(-qq / (s.rhol * hlv * 3e-4))));
}
/** condensation: Silver (1947), Bell & Ghaly (1973), 1/h_mix = 1/h + Z_g/h_g, Z_g = x·cp_v·dT/dh along the glide,
 *  h_g the coefficient of the vapour flowing alone (mass flux G·x) */
export function hCondMix(h: number, hg: number, x: number, s: Sat): number {
  const g = s.glide;
  if (!(g > 0.05) || !(hg > 0) || !(h > 0)) return h;
  const Z = Math.max(0, Math.min(1, x)) * s.cpv * g / (s.hv - s.hl);
  return 1 / (1 / h + Z / hg);
}
