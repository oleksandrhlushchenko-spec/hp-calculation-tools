// Air dryer: the air path through the two coils, the process on a t–x (psychrometric) chart, the cycle.
import type { DryerInput, DryerResult } from '../core/dryer';
import * as AIR from '../core/air';
import { t, num } from './i18n';
import { plot, esc } from './plot';

const kv = (k: string, v: string) => `<tr><th>${t(k)}</th><td>${v}</td></tr>`;
const kW = (w: number) => `${num(w / 1e3, Math.abs(w) < 1e4 ? 2 : 1)} ${t('u.kW')}`;

/** the two coils on the air path, with the air states between them */
function pathSvg(r: DryerResult, d: DryerInput): string {
  const P = r.pts, W = 760, H = 190, ref = d.mode === 'ref';
  const box = (x: number, n: 1 | 2, cls: string, label: string) =>
    `<rect x="${x}" y="40" width="150" height="110" rx="6" class="${cls}"/><text x="${x + 75}" y="88" text-anchor="middle" class="dlab">${esc(t('dy.coil' + n))}</text><text x="${x + 75}" y="108" text-anchor="middle" class="dsub">${esc(label)}</text>`;
  const st = (x: number, k: number) => `<text x="${x}" y="30" text-anchor="middle" class="dsub">${num(P[k].t, 1)} °C · ${num(P[k].rh * 100, 0)} %</text><text x="${x}" y="172" text-anchor="middle" class="dsub">${num(P[k].w * 1e3, 2)} g/kg</text>`;
  return `<svg class="scheme dry" viewBox="0 0 ${W} ${H}" role="img">`
    + `<defs><marker id="dya" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="arrowh"/></marker></defs>`
    + `<line x1="20" y1="95" x2="740" y2="95" class="airline" marker-end="url(#dya)"/>`
    + box(170, 1, 'coil-c', ref ? t('kind.evap') : t('dy.cooler')) + box(440, 2, 'coil-h', ref ? t(d.ref?.hx === 'gc' ? 'kind.gc' : 'kind.cond') : t('dy.heater'))
    + st(85, 0) + st(395, 1) + st(675, 2)
    + `<text x="245" y="168" text-anchor="middle" class="dsub">${num(r.water, 2)} ${t('u.kgh')} ${t('dy.water')}</text>`
    + '</svg>';
}

/** the process on a t–x chart with lines of relative humidity */
function chart(r: DryerResult, p: number): string {
  const P = r.pts, ts = P.map(q => q.t), ws = P.map(q => q.w * 1e3);
  const tLo = Math.floor(Math.min(...ts, ...P.map(q => q.tDew)) / 5) * 5 - 5, tHi = Math.ceil(Math.max(...ts) / 5) * 5 + 5;
  const wHi = Math.max(...ws) * 1.3;
  const curves = [10, 20, 40, 60, 80, 100].map(rh => {
    const x: number[] = [], y: number[] = [];
    for (let tt = tLo; tt <= tHi; tt += 0.5) { x.push(tt); y.push(AIR.wOf(tt, rh / 100, p) * 1e3); }
    return { x, y, cls: rh === 100 ? 'c-cycle' : 'c-aux', w: rh === 100 ? 2 : 1, dash: rh !== 100 };
  });
  const notes = [20, 40, 60, 80].map(rh => { const tt = tHi - 2, w = AIR.wOf(tt, rh / 100, p) * 1e3; return w < wHi ? { x: tt, y: w, text: rh + ' %', anchor: 'end' as const, dy: -4 } : null; }).filter(Boolean) as { x: number; y: number; text: string; anchor: 'end'; dy: number }[];
  return plot({ h: 380, x: { min: tLo, max: tHi, label: t('dy.t'), fmt: v => num(v, 0) }, y: { min: 0, max: wHi, label: t('dy.x'), fmt: v => num(v, wHi < 10 ? 1 : 0) },
    curves: [...curves, { x: ts, y: ws, cls: 'c-src', w: 3 }],
    marks: P.map((q, k) => ({ x: q.t, y: q.w * 1e3, label: String(k), dx: 8, dy: -8, cls: 'c-src' })), notes });
}

export function dryScheme(r: DryerResult, d: DryerInput): string {
  const P = r.pts, C = r.cyc, p = d.air.p ?? AIR.P_ATM;
  const rows = P.map((q, k) => `<tr><td>${k}</td><td>${num(q.t, 2)}</td><td>${num(q.rh * 100, 1)} %</td><td>${num(q.w * 1e3, 2)}</td><td>${num(q.h / 1e3, 2)}</td><td>${num(q.tDew, 1)}</td></tr>`).join('');
  let s = pathSvg(r, d)
    + `<div class="two"><div><h3>${t('dy.states')}</h3><div class="tw"><table class="tt"><thead><tr><th>#</th><th>t, °C</th><th>φ</th><th>x, g/kg</th><th>h, kJ/kg</th><th>${t('dy.dew')}, °C</th></tr></thead><tbody>${rows}</tbody></table></div>`
    + `<p class="note">${t('dy.pts')}</p></div><div><h3>${t(C ? 'dy.cyc' : 'dy.liq')}</h3><table class="kvt">`
    + kv('dy.Q1', kW(r.Q1)) + kv('dy.Q2', kW(r.Q2)) + kv('dy.wr', `${num(r.water, 2)} ${t('u.kgh')}`) + kv('dy.dp', `${num(r.dpAir, 0)} ${t('u.Pa')}`);
  if (C && C.tGc !== undefined) s += kv('dy.pgc', `${num(C.pc / 1e5, 2)} ${t('u.bar')}`) + kv('dy.tgi', `${num(C.t2, 1)} °C`) + kv('dy.tgc', `${num(C.tGc, 2)} °C`) + kv('dy.pe', `${num(C.pe / 1e5, 2)} ${t('u.bar')}`) + kv('dy.m', `${num(C.m * 3600, 1)} ${t('u.kgh')}`) + (C.Qout > 1 ? kv('dy.qout', kW(C.Qout)) : '');
  else if (C) s += kv('dy.tc', `${num(C.tc, 2)} °C · ${num(C.pc / 1e5, 2)} ${t('u.bar')}`) + kv('dy.pe', `${num(C.pe / 1e5, 2)} ${t('u.bar')}`) + kv('dy.m', `${num(C.m * 3600, 1)} ${t('u.kgh')}`)
    + kv('dy.t2', `${num(C.t2, 1)} °C`) + kv('dy.P', kW(C.P)) + kv('dy.cop', num(C.COP, 2)) + kv('dy.smer', `${num(C.SMER, 2)} ${t('u.kgkwh')}`) + (C.Qout > 1 ? kv('dy.qout', kW(C.Qout)) : '');
  if (!C && r.c1) s += kv('dy.cout', `${num(r.c1.ref.tOut, 1)} °C`);
  if (r.heat) s += kv('dy.hm', `${num(r.heat.m * 3600, 0)} ${t('u.kgh')}`) + kv('dy.hout', `${num(r.heat.tOut, 1)} °C`);
  s += '</table></div></div>' + `<h3>${t('dy.chart')}</h3>` + chart(r, p);
  return s;
}

export function dryCsv(r: DryerResult): string[][] {
  const rows = [['point', 't_C', 'rh', 'x_g_kg', 'h_kJ_kg', 't_dew_C']];
  r.pts.forEach((q, k) => rows.push([String(k), ...[q.t, q.rh, q.w * 1e3, q.h / 1e3, q.tDew].map(v => String(+v.toPrecision(6)))]));
  rows.push([]);
  rows.push(['water_kg_h', String(+r.water.toPrecision(6))], ['Q1_W', String(+r.Q1.toPrecision(6))], ['Q2_W', String(+r.Q2.toPrecision(6))], ['dp_air_Pa', String(+r.dpAir.toPrecision(6))]);
  const v = (x: number) => String(+x.toPrecision(6));
  if (r.cyc && r.cyc.tGc !== undefined) rows.push(['p_gc_bar', v(r.cyc.pc / 1e5)], ['t_gas_in_C', v(r.cyc.t2)], ['t_gc_out_C', v(r.cyc.tGc)], ['m_ref_kg_h', v(r.cyc.m * 3600)], ['pe_bar', v(r.cyc.pe / 1e5)], ['Qout_W', v(r.cyc.Qout)]);
  else if (r.cyc) rows.push(['tc_C', v(r.cyc.tc)], ['m_ref_kg_h', v(r.cyc.m * 3600)], ['pe_bar', v(r.cyc.pe / 1e5)], ['pc_bar', v(r.cyc.pc / 1e5)], ['t2_C', v(r.cyc.t2)], ['P_W', v(r.cyc.P)], ['Qout_W', v(r.cyc.Qout)], ['COP', v(r.cyc.COP)], ['SMER_kg_kWh', v(r.cyc.SMER)]);
  if (r.heat) rows.push(['heater_m_kg_h', v(r.heat.m * 3600)], ['heater_t_out_C', v(r.heat.tOut)]);
  return rows;
}
