// Air dryer: the air path through the two coils, the process on a t–x (psychrometric) chart, the cycle.
import type { DryerInput, DryerResult } from '../core/dryer';
import * as AIR from '../core/air';
import { t, num } from './i18n';
import { plot, esc } from './plot';

const kv = (k: string, v: string) => `<tr><th>${t(k)}</th><td>${v}</td></tr>`;
const kW = (w: number) => `${num(w / 1e3, Math.abs(w) < 1e4 ? 2 : 1)} ${t('u.kW')}`;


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

/** coils: the tube drawings of both coils, shown under the air path */
export function dryScheme(r: DryerResult, d: DryerInput, coils = ''): string {
  const P = r.pts, C = r.cyc, p = d.air.p ?? AIR.P_ATM;
  const rows = P.map((q, k) => `<tr><td>${k}</td><td>${num(q.t, 2)}</td><td>${num(q.rh * 100, 1)} %</td><td>${num(q.w * 1e3, 2)}</td><td>${num(q.h / 1e3, 2)}</td><td>${num(q.tDew, 1)}</td></tr>`).join('');
  let s = coils
    + `<div class="two"><div><h3>${t('dy.states')}</h3><div class="tw"><table class="tt"><thead><tr><th>#</th><th>t, °C</th><th>φ</th><th>x, g/kg</th><th>h, kJ/kg</th><th>${t('dy.dew')}, °C</th></tr></thead><tbody>${rows}</tbody></table></div>`
    + `<p class="note">${t('dy.pts')}</p></div><div><h3>${t(C ? 'dy.cyc' : 'dy.liq')}</h3><table class="kvt">`
    + kv('dy.Q1', kW(r.Q1)) + kv('dy.Q2', kW(r.Q2)) + kv('dy.wr', `${num(r.water, 2)} ${t('u.kgh')}`) + kv('dy.dp', `${num(r.dpAir, 0)} ${t('u.Pa')}`);
  if (C) s += kv('dy.pe', `${num(C.pe / 1e5, 2)} ${t('u.bar')}`) + kv('dy.m', `${num(C.m * 3600, 1)} ${t('u.kgh')}`)
    + kv('dy.p2', `${num(C.p2 / 1e5, 2)} ${t('u.bar')}`) + kv('dy.m2', `${num(C.m2 * 3600, 1)} ${t('u.kgh')}`)
    + kv('dy.t2io', `${num(C.tIn2, 1)} → ${num(C.tOut2, 2)} °C`)
    + (Number.isFinite(C.sc2) && !C.gc ? kv('dy.sc2', `${num(C.sc2, 2)} K`) : '') + (Number.isFinite(C.x2) ? kv('dy.x2', num(C.x2, 3)) : '');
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
  if (r.cyc) rows.push(['coil1_m_kg_h', v(r.cyc.m * 3600)], ['pe_bar', v(r.cyc.pe / 1e5)], ['coil2_m_kg_h', v(r.cyc.m2 * 3600)], ['coil2_p_in_bar', v(r.cyc.p2 / 1e5)], ['coil2_t_in_C', v(r.cyc.tIn2)], ['coil2_t_out_C', v(r.cyc.tOut2)], ['coil2_sc_K', v(r.cyc.sc2)], ['coil2_x_out', v(r.cyc.x2)]);
  if (r.heat) rows.push(['heater_m_kg_h', v(r.heat.m * 3600)], ['heater_t_out_C', v(r.heat.tOut)]);
  return rows;
}
