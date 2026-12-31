// Geometry of a fin-and-tube coil: round tubes in a staggered bank, continuous plate fins (plain, louvered, slit or
// herringbone wavy). Definitions follow Wang, Chi & Chang (2000) and Wang et al. (1999, 2002): fin collar diameter
// Dc = Do + 2·δf, minimum free-flow area Ac, total outside area Ao = fins + exposed tube, hydraulic diameter
// Dh = 4·Ac·L_depth/Ao. All lengths in metres.

import { microGeom, type MicroFin } from './shellGeom';

export type FinType = 'plain' | 'louver' | 'wavy' | 'slit';

export interface CoilGeom {
  /** tube outside diameter */ Do: number;
  /** tube wall thickness */ tw: number;
  /** transverse tube pitch (in a row, across the air) */ Pt: number;
  /** longitudinal tube pitch (row to row, along the air) */ Pl: number;
  /** tubes per row */ Nt: number;
  /** rows in the air direction */ Nr: number;
  /** finned tube length */ L: number;
  /** fin pitch (centre to centre) */ Fp: number;
  /** fin thickness */ tf: number;
  fin: FinType;
  /** louver pitch and height (louver fins) */ Lp?: number; Lh?: number;
  /** louvers per tube row (small-tube louver correlation; 4 when omitted) */ Nl?: number;
  /** slits per tube row and slit height, slits 1 mm wide (slit fins) */ Ns?: number; Sh?: number;
  /** air-side correlation: automatic (default), Wang et al. or the one for tubes under 7 mm */ airCorr?: 'auto' | 'wang' | 'small';
  /** wave height (peak to valley) and projected half wavelength (wavy fins) */ Pd?: number; Xf?: number;
  /** thermal conductivity of fin and tube, W/(m·K) */ kFin: number; kTube: number;
  /** densities of fin and tube materials, kg/m³ (for the mass) */ rhoFin?: number; rhoTube?: number;
  /** parallel refrigerant circuits */ Nc: number;
  /** inside surface of the tube (smooth when omitted) and its micro-fins (helical inner grooves); with micro-fins the
   *  wall tw is the wall under the fins, so Do − 2·tw is the root diameter */
  inner?: 'smooth' | 'microfin'; mf?: MicroFin;
  /** micro-fin tube: condensation and two-phase Δp models (automatic when omitted: by the diameter) */
  mfCond?: MfCond; mfDp?: MfDp;
}
export type MfCond = 'auto' | 'cav' | 'nist';
export type MfDp = 'auto' | 'diani' | 'choi';

export interface CoilAreas {
  Dc: number; Di: number; H: number; depth: number; Nf: number;
  Afr: number; Ac: number; sigma: number;
  Af: number; At: number; Ao: number; Dh: number;
  Ai: number; Vi: number;
  /** inside of one tube: flow area, hydraulic diameter (Di for a smooth tube), actual inner area / smooth area of Di */
  Aci: number; DhI: number; aiRatio: number;
  /** fin area / total outside area */ finShare: number;
  /** total outside area / tube outside area (louver friction correlation) */ AoAt: number;
  mFin: number; mTube: number;
  tubes: number; tubesPerCircuit: number; tubesPerRowPerCircuit: number;
}

export function areas(g: CoilGeom): CoilAreas {
  const Dc = g.Do + 2 * g.tf, Di = g.Do - 2 * g.tw;
  const H = g.Nt * g.Pt, depth = g.Nr * g.Pl, Nf = g.L / g.Fp;
  const tubes = g.Nt * g.Nr;
  const Afr = H * g.L;
  // narrowest gap: across the row, or (staggered, more than one row) along the diagonal to the next row
  let gap = g.Pt - Dc;
  if (g.Nr > 1) gap = Math.min(gap, 2 * (Math.hypot(g.Pt / 2, g.Pl) - Dc));
  const Ac = g.Nt * gap * (g.L - Nf * g.tf);
  // wavy fins: the fin surface is longer by 1/cosθ along the air, tanθ = Pd/Xf (Pd here: wave height peak to valley)
  const stretch = g.fin === 'wavy' && g.Pd && g.Xf ? Math.hypot(1, g.Pd / g.Xf) : 1;
  const Af = 2 * Nf * (H * depth * stretch - tubes * Math.PI * Dc * Dc / 4);
  const At = tubes * Math.PI * Dc * (g.L - Nf * g.tf);
  const Ao = Af + At;
  const Dh = 4 * Ac * depth / Ao;
  let Ai = tubes * Math.PI * Di * g.L, Vi = tubes * Math.PI * Di * Di / 4 * g.L, Aci = Math.PI * Di * Di / 4, DhI = Di, aiRatio = 1;
  if (g.inner === 'microfin' && g.mf) {
    const m = microGeom(Di, g.mf);
    Aci = m.Aca; DhI = m.Dh; aiRatio = m.aiL / (Math.PI * Di);
    Ai = tubes * m.aiL * g.L; Vi = tubes * Aci * g.L;
  }
  const mFin = Af / 2 * g.tf * (g.rhoFin ?? 2700);
  const mTube = tubes * Math.PI * (g.Do * g.Do - Di * Di) / 4 * g.L * (g.rhoTube ?? 8930);
  return {
    Dc, Di, H, depth, Nf, Afr, Ac, sigma: Ac / Afr, Af, At, Ao, Dh, Ai, Vi, Aci, DhI, aiRatio, finShare: Af / Ao, AoAt: Ao / At, mFin, mTube,
    tubes, tubesPerCircuit: tubes / g.Nc, tubesPerRowPerCircuit: g.Nt / g.Nc,
  };
}

/** geometry problems that make the calculation meaningless (keys for i18n) */
export function geomErrors(g: CoilGeom): string[] {
  const e: string[] = [];
  const pos = [g.Do, g.tw, g.Pt, g.Pl, g.L, g.Fp, g.tf, g.kFin, g.kTube];
  if (pos.some(v => !(v > 0))) e.push('err.geom.pos');
  if (!(Number.isInteger(g.Nt) && g.Nt >= 1 && Number.isInteger(g.Nr) && g.Nr >= 1)) e.push('err.geom.n');
  if (!(Number.isInteger(g.Nc) && g.Nc >= 1)) e.push('err.geom.nc');
  else if (g.Nt % g.Nc !== 0) e.push('err.geom.ncdiv');
  if (!(2 * g.tw < g.Do)) e.push('err.geom.wall');
  if (!(g.Pt > g.Do + 2 * g.tf)) e.push('err.geom.pt');
  if (!(g.tf < g.Fp)) e.push('err.geom.fp');
  if (g.fin === 'louver' && !(g.Lp! > 0 && g.Lh! > 0)) e.push('err.geom.louver');
  if (g.fin === 'louver' && g.Nl !== undefined && !(Number.isInteger(g.Nl) && g.Nl >= 1)) e.push('err.geom.louver');
  if (g.fin === 'slit' && !(Number.isInteger(g.Ns) && g.Ns! >= 1 && g.Sh! > 0 && g.Sh! < g.Fp)) e.push('err.geom.slit');
  if (g.fin === 'wavy' && !(g.Pd! > 0 && g.Xf! > 0)) e.push('err.geom.wavy');
  if (g.inner === 'microfin') {
    const m = g.mf, Dr = g.Do - 2 * g.tw;
    if (!m || !(m.e > 0.02e-3 && m.e < Dr / 8 && m.nf >= 8 && m.nf <= 120 && m.apex >= 5 && m.apex <= 90) || !(microGeom(Dr, m).pitchLeft > 0)) e.push('err.st.mf');
  }
  return e;
}
