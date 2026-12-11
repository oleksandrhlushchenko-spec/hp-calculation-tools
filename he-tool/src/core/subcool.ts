// Condenser with "k to 1" circuiting (Alex's "2 до 1" picture): k gas circuits run in parallel through the first
// tubes, merge inside the two-phase zone, and one path carries on to condense and subcool the liquid. The merge
// keeps the mass flux (and the in-tube coefficient) up where the vapour has mostly condensed. Each of the Nc/k
// groups serves the band of k circuits; the branches take the first k·n1 tubes of the group order in turn (the air
// outlet rows in counter flow), the merged path the rest (the air inlet rows: coldest air for the subcooling).
// For comparison the plain coil is solved at the same target with Nc circuits and with Nc/k circuits.
import { solveCoil, type CoilInput, type CoilResult } from './coil';
import { getFluid } from './fluid';

export interface SubInput { coil: CoilInput; /** inlet branches per merged path */ k: number; /** tubes in each branch before the merge */ n1: number }
export type SubResult = CoilResult & { sub?: { k: number; n1: number; nIn: number; nOut: number; n2: number; merge: { t: number; x: number; ph: string }; Gb: number; base?: CoilResult; base2?: CoilResult } };

export function solveSub(si: SubInput): SubResult {
  const c = si.coil, g = c.geom, k = Math.round(si.k), n1 = Math.round(si.n1);
  if (c.kind !== 'cond') return { ...solveCoil({ ...c, geom: { ...g, Nr: 0 } }), ok: false, err: 'err.sub.kind' };
  const ng = g.Nc / k;
  if (!(k >= 2 && Number.isInteger(ng))) return { ...solveCoil({ ...c, geom: { ...g, Nr: 0 } }), ok: false, err: 'err.sub.k:' + g.Nc };
  const r = solveCoil({ ...c, geom: { ...g, Nc: ng }, merge: { k, n1 } }) as SubResult;
  if (!r.ok) return r;
  const base = solveCoil(c), base2 = solveCoil({ ...c, geom: { ...g, Nc: ng } });
  const F = getFluid(c.fluid);
  // the state where the branches meet: the inlet of the first merged tube
  const tm = r.tubes[k * n1];
  const merge = tm ? { t: tm.tIn, x: tm.xIn, ph: !Number.isFinite(tm.xIn) ? '' : tm.xIn <= 0 ? 'l' : tm.xIn >= 1 ? 'v' : 'tp' } : { t: NaN, x: NaN, ph: '' };
  if (merge.ph === 'l') r.warn.push('w.sub.early:' + (F.sat(tm.pIn).Tl - 273.15 - tm.tIn).toFixed(1));
  if (merge.ph === 'v' || (merge.ph === 'tp' && merge.x > 0.9)) r.warn.push('w.sub.late:' + (merge.ph === 'v' ? 1 : merge.x).toFixed(2));
  const tpg = g.Nr * g.Nt / ng;
  r.sub = { k, n1, nIn: g.Nc, nOut: ng, n2: tpg - k * n1, merge, Gb: r.ref.G / k, base: base.ok ? base : undefined, base2: base2.ok ? base2 : undefined };
  return r;
}
