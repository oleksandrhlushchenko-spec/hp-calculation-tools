// Condenser with "k to 1" circuiting: the comparison with plain circuiting, CSV.
import type { SubResult } from '../core/subcool';
import type { CoilResult } from '../core/coil';
import { t, num } from './i18n';

const kWs = (w: number) => `${num(Math.abs(w) / 1e3, Math.abs(w) < 1e4 ? 2 : 1)} ${t('u.kW')}`;
const outS = (x: CoilResult) => x.ref.phOut === 'l' ? `${t('s.leg.l')}, ${t('k.sc')} ${num(x.ref.sc, 1)} K` : x.ref.phOut === 'tp' ? `x ${num(x.ref.xOut, 3)}` : t('s.leg.v');
export const mergeTxt = (r: SubResult) => { const m = r.sub!.merge; return m.ph === 'l' ? t('s.leg.l') : m.ph === 'tp' ? `x ${num(m.x, 3)}` : t('s.leg.v'); };

export function subTable(r: SubResult, nr: number, nt: number, byFlow = false): string {
  const S = r.sub!, B = S.base, C = S.base2;
  const row = (k: string, a: string, b: string, c = '') => `<tr><th>${t(k)}</th><td>${a}</td><td>${b}</td><td>${c}</td></tr>`;
  const f = (x: CoilResult | undefined, g: (x: CoilResult) => string) => (x ? g(x) : '—');
  const tpcB = nr * nt / S.nIn;
  let h = `<h3>${t('sb.h').replace('{k}', String(S.k))}</h3><div class="tw"><table class="tt sbt"><thead><tr><th></th><th>${S.k} → 1</th><th>${t('sb.base')}, ${S.nIn}</th><th>${t('sb.base')}, ${S.nOut}</th></tr></thead><tbody>`
    + row('sb.nc', `${S.nIn} → ${S.nOut}`, String(S.nIn), String(S.nOut))
    + row('sb.tpc', `${S.n1} × ${S.k} + ${S.n2}`, String(tpcB), String(tpcB * S.k))
    + row('sb.G', `${num(S.Gb, 0)} → ${num(r.ref.G, 0)}`, f(B, x => num(x.ref.G, 0)), f(C, x => num(x.ref.G, 0)))
    + row('sb.mrg', `${num(S.merge.t, 1)} °C · ${mergeTxt(r)}`, '—', '—')
    + row('sb.Q', kWs(r.Q), f(B, x => kWs(x.Q)), f(C, x => kWs(x.Q)))
    + row('sb.m', `${num(r.m * 3600, 1)} ${t('u.kgh')}`, f(B, x => `${num(x.m * 3600, 1)} ${t('u.kgh')}`), f(C, x => `${num(x.m * 3600, 1)} ${t('u.kgh')}`))
    + row('sb.dp', `${num(r.ref.dp / 1e3, 1)} ${t('u.kPa')}`, f(B, x => `${num(x.ref.dp / 1e3, 1)} ${t('u.kPa')}`), f(C, x => `${num(x.ref.dp / 1e3, 1)} ${t('u.kPa')}`))
    + row('sb.hi', num(r.ref.hiMean, 0), f(B, x => num(x.ref.hiMean, 0)), f(C, x => num(x.ref.hiMean, 0)))
    + row('sb.out', `${num(r.ref.tOut, 1)} °C · ${outS(r)}`, f(B, x => `${num(x.ref.tOut, 1)} °C · ${outS(x)}`), f(C, x => `${num(x.ref.tOut, 1)} °C · ${outS(x)}`))
    + row('sb.airout', `${num(r.air.tOut, 1)} °C`, f(B, x => `${num(x.air.tOut, 1)} °C`), f(C, x => `${num(x.air.tOut, 1)} °C`))
    + row('sb.ch', `${num(r.ref.charge, 3)} ${t('u.kg')}`, f(B, x => `${num(x.ref.charge, 3)} ${t('u.kg')}`), f(C, x => `${num(x.ref.charge, 3)} ${t('u.kg')}`))
    + '</tbody></table></div>';
  // both plain circuitings: as many circuits as the inlet (lower Δp) and as the outlet (higher G and Δp)
  const pc = (x: CoilResult) => (Math.abs(r.Q) >= Math.abs(x.Q) ? '+' : '−') + num(Math.abs(Math.abs(r.Q) / Math.abs(x.Q) - 1) * 100, 1);
  if (B) h += `<p class="note">${t(byFlow ? 'sb.gainM' : 'sb.gain').replace('{q1}', pc(B)).replace('{n1}', String(S.nIn)).replace('{q2}', C ? pc(C) : '—').replace('{n2}', String(S.nOut))
    .replace('{dp}', [r, B, C].map(x => (x ? num(x.ref.dp / 1e3, 1) : '—')).join(' / '))}</p>`;
  return h;
}

export function subCsv(r: SubResult): string[][] {
  const v = (x: number) => String(+x.toPrecision(6)), S = r.sub!;
  const rows = [['circuiting', 'Q_W', 'm_kg_h', 'dp_ref_Pa', 't_out_C', 'sc_out_K', 'G_kg_m2s', 'hi_mean', 't_air_out_C', 'charge_kg']];
  for (const [n, c] of [[`${S.k}_to_1`, r], [`plain_${S.nIn}`, S.base], [`plain_${S.nOut}`, S.base2]] as const) if (c)
    rows.push([n, v(Math.abs(c.Q)), v(c.m * 3600), v(c.ref.dp), v(c.ref.tOut), v(c.ref.sc), v(c.ref.G), v(c.ref.hiMean), v(c.air.tOut), v(c.ref.charge)]);
  rows.push([], ['branches_k', String(S.k)], ['tubes_per_branch', String(S.n1)], ['tubes_after_merge', String(S.n2)], ['merge_t_C', v(S.merge.t)], ['merge_x', v(S.merge.x)], ['G_branch', v(S.Gb)]);
  return rows;
}
