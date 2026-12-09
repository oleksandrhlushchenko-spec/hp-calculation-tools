// Refrigerant pipework of every circuit (after the CO2 tool): for each line the smallest tube of the series that keeps
// the velocity within the limit of the line, its velocity and the pressure drop (Darcy-Weisbach, Churchill friction
// factor) over the set length plus an allowance for fittings. Tube series: Wieland K65 (80 / 120 bar), seamless steel
// ASME B36.10 Sch 80, or seamless stainless steel 1.4404 with the wall calculated for the design pressure
// (EN 13480-3). "Auto" takes K65 where it holds (up to 150 C and 120 bar) and stainless steel elsewhere.
// The pressure drop is shown only: the cycle does not take it into account.
import type { Result } from '../core/cycle';
import type { PipeIn } from '../core/engine';
import { t, num } from './i18n';
import { esc } from './plot';
import type { Cell } from './export';

export type Mat = 'auto' | 'k65' | 'steel' | 'ss';
/** psH / psL: design pressures of the high and low side, bar (null: from the inputs); len: line length, m; extra:
 *  fittings, % of the length; lift: height the liquid lines rise, m */
export interface PipeSet { mat: Mat; psH: number | null; psL: number | null; len: number; extra: number; lift: number }
export const PIPE_DEFAULT: PipeSet = { mat: 'auto', psH: null, psL: null, len: 10, extra: 30, lift: 0 };

interface Tube { name: string; od: number; s: number }   // mm
const tubes = (a: [string, number, number][]): Tube[] => a.map(([name, od, s]) => ({ name, od, s }));
// Wieland K65, catalogue "K65 - the tube system for high pressure applications"
const K65_120 = tubes([['3/8"', 9.52, 0.56], ['1/2"', 12.70, 0.75], ['5/8"', 15.87, 0.93], ['3/4"', 19.05, 1.19], ['7/8"', 22.23, 1.38], ['1 1/8"', 28.57, 1.78], ['1 3/8"', 34.92, 2.17], ['1 5/8"', 41.27, 2.56], ['2 1/8"', 53.97, 3.35]]);
const K65_80 = tubes([['3/8"', 9.52, 0.56], ['1/2"', 12.70, 0.75], ['5/8"', 15.87, 0.63], ['3/4"', 19.05, 0.76], ['7/8"', 22.23, 0.89], ['1 1/8"', 28.57, 1.2], ['1 3/8"', 34.92, 1.47], ['1 5/8"', 41.27, 1.74], ['2 1/8"', 53.97, 2.27]]);
// seamless steel, ASME B36.10 Schedule 80 (XS)
const STEEL = tubes([['DN15', 21.3, 3.73], ['DN20', 26.7, 3.91], ['DN25', 33.4, 4.55], ['DN32', 42.2, 4.85], ['DN40', 48.3, 5.08], ['DN50', 60.3, 5.54], ['DN65', 73.0, 7.01], ['DN80', 88.9, 7.62],
  ['DN100', 114.3, 8.56], ['DN125', 141.3, 9.53], ['DN150', 168.3, 10.97], ['DN200', 219.1, 12.70]]);
// seamless stainless steel 1.4404: outside diameters and the wall thickness series, mm (EN ISO 1127)
const SS_OD = [10, 12, 14, 16, 18, 20, 22, 25, 28, 30, 35, 38, 42, 48.3, 54, 60.3, 76.1, 88.9, 101.6, 114.3, 139.7, 168.3, 219.1];
const SS_WALL = [1, 1.2, 1.5, 1.6, 2, 2.3, 2.5, 2.6, 2.9, 3, 3.2, 3.6, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 8.8, 10, 11, 12.5, 14.2, 16, 17.5, 20];
const SS_TOL = 0.125;                                       // minus tolerance of the wall, share of the ordered thickness
/** 1.4404 Rp1.0 at 20 ... 400 C, MPa (EN 10216-5); design stress f = Rp1.0(t) / 1.5 */
const SS_T = [20, 50, 100, 150, 200, 250, 300, 350, 400], SS_RP = [225, 217, 200, 180, 165, 153, 145, 139, 135];
/** P235GH ReH at 20 ... 300 C, MPa (EN 10216-2); f = min(ReH(t) / 1.5, Rm / 2.4), Rm = 360 MPa */
const CS_T = [20, 100, 150, 200, 250, 300], CS_RE = [235, 198, 187, 170, 150, 132];
const interp = (xs: number[], ys: number[], x: number) => { const v = Math.min(xs[xs.length - 1], Math.max(xs[0], x)); let k = 0; while (k < xs.length - 2 && v > xs[k + 1]) k++; return ys[k] + (v - xs[k]) / (xs[k + 1] - xs[k]) * (ys[k + 1] - ys[k]); };
const fSS = (T: number) => interp(SS_T, SS_RP, T) / 1.5, fCS = (T: number) => Math.min(interp(CS_T, CS_RE, T) / 1.5, 360 / 2.4);
/** wall thickness needed for the pressure p, bar (EN 13480-3, seamless), mm; allowable pressure of a wall, bar */
const eReq = (p: number, od: number, f: number) => p / 10 * od / (2 * f + p / 10);
const pAllow = (od: number, s: number, tol: number, f: number) => { const e = s * (1 - tol); return 10 * 2 * f * e / (od - e); };
const ROUGH = { k65: 1.5e-6, steel: 45e-6, ss: 15e-6 };     // absolute roughness, m
export const K65_TMAX = 150;                                // the 80 / 120 bar ratings of K65 hold up to this temperature, C
const P_ATM = 1.013;                                        // PS is a gauge pressure, bar
/** velocity limits of the kinds of line, m/s */
export const VLIM: Record<PipeIn['kind'], [number, number]> = { suc: [6, 12], gas: [6, 15], dis: [8, 15], liq: [0.3, 1.5], dense: [0.5, 2.5] };
/** oil carried up a vertical gas riser: Wallis flooding criterion, j_g* >= 0.85, POE oil 900 kg/m3 */
const vOil = (rho: number, d: number) => 0.85 * Math.sqrt(9.80665 * d * Math.max(1, 900 - rho) / rho);

function friction(Re: number, eps: number, d: number): number {
  const A = Math.pow(-2.457 * Math.log(Math.pow(7 / Re, 0.9) + 0.27 * eps / d), 16), B = Math.pow(37530 / Re, 16);
  return 8 * Math.pow(Math.pow(8 / Re, 12) + 1 / Math.pow(A + B, 1.5), 1 / 12);
}
/** the material of a line: "auto" is K65 where its rating holds, stainless steel elsewhere */
const matOf = (set: Mat, T: number, PS: number): Exclude<Mat, 'auto'> => (set !== 'auto' ? set : T <= K65_TMAX && PS <= 120 ? 'k65' : 'ss');
function pickTube(mat: Exclude<Mat, 'auto'>, PS: number, T: number, Vs: number, vmax: number) {
  const Td = Math.max(20, T);
  let series: Tube[];
  if (mat === 'ss') {
    const f = fSS(Td);
    series = SS_OD.map(od => { const e = eReq(PS, od, f) / (1 - SS_TOL), w = SS_WALL.find(x => x >= e - 1e-9) ?? NaN; return { name: `${num(od, 1)}×${num(w, 1)}`, od, s: w }; })
      .filter(tb => Number.isFinite(tb.s) && tb.od / (tb.od - 2 * tb.s) <= 1.7);
  } else if (mat === 'steel') series = STEEL.filter(tb => pAllow(tb.od, tb.s, 0.125, fCS(Td)) >= PS);
  else series = PS <= 80 ? K65_80 : K65_120;
  if (!series.length) series = mat === 'steel' ? STEEL : K65_120;
  const di = (tb: Tube) => (tb.od - 2 * tb.s) / 1000, vel = (tb: Tube) => Vs / (Math.PI * di(tb) ** 2 / 4);
  let tb = series.find(x => vel(x) <= vmax);
  const over = !tb; if (!tb) tb = series[series.length - 1];
  const pall = mat === 'ss' ? pAllow(tb.od, tb.s, SS_TOL, fSS(Td)) : mat === 'steel' ? pAllow(tb.od, tb.s, 0.125, fCS(Td)) : series === K65_80 ? 80 : 120;
  return { tb, d: di(tb), v: vel(tb), over, pall };
}

export interface PipeRow {
  circuit: string; key: string; kind: PipeIn['kind']; mat: Exclude<Mat, 'auto'>; tname: string; od: number; s: number; di: number;
  p: number; T: number; rho: number; m: number; v: number; vmin: number; vmax: number; vOil: number | null;
  dp: number; dTs: number | null;      // Pa; drop of the saturation temperature, K
  PS: number; pall: number;            // bar
  over: boolean; low: boolean; pover: boolean; hot: boolean; oilLow: boolean;
  sub: number | null; subNeed: number | null; flash: boolean;   // liquid lines: subcooling and what the drop and the lift take, K
}
/** design pressures of a circuit, bar: high side from the input or p max, low side from the input or the standstill */
export function psOf(set: PipeSet, pMax: number, psL: number | undefined): { H: number; L: number } {
  return { H: set.psH ?? Math.ceil(pMax / 5) * 5, L: set.psL ?? Math.ceil(((psL ?? 2e6) / 1e5 - P_ATM) / 5) * 5 };
}
export function pipeRows(lines: PipeIn[], set: PipeSet, pMax: number, psL: Record<string, number>): PipeRow[] {
  return lines.map(l => {
    const ps = psOf(set, pMax, psL[l.circuit]);
    // suction lines take the low side design pressure; the lines of the economizer stage (intermediate pressure) the
    // high side one, on the safe side
    const PS = l.key === 'suc' || l.key === 'evo' ? ps.L : ps.H;
    const [vmin, vmax] = VLIM[l.kind], Vs = l.m / l.rho;
    let mat = matOf(set.mat, l.T, PS), k = pickTube(mat, PS, l.T, Vs, vmax);
    // auto: a line too big for K65 (its series ends at 2 1/8") goes to stainless steel
    if (set.mat === 'auto' && mat === 'k65' && k.over) { mat = 'ss'; k = pickTube(mat, PS, l.T, Vs, vmax); }
    const Re = l.rho * k.v * k.d / l.mu;
    const dp = friction(Re, ROUGH[mat], k.d) * set.len * (1 + set.extra / 100) / k.d * l.rho * k.v * k.v / 2;
    const gasLine = l.kind === 'suc' || l.kind === 'gas' || l.kind === 'dis';
    const dTs = gasLine && l.dpdT ? dp / l.dpdT : null;
    const vo = gasLine ? vOil(l.rho, k.d) : null;
    const liq = l.kind === 'liq' && l.Tsat !== null && l.dpdT;
    const sub = liq ? l.Tsat! - l.T : null, subNeed = liq ? (dp + l.rho * 9.80665 * Math.max(0, set.lift)) / l.dpdT! : null;
    return { circuit: l.circuit, key: l.key, kind: l.kind, mat, tname: k.tb.name, od: k.tb.od, s: k.tb.s, di: k.d * 1000, p: l.p, T: l.T, rho: l.rho, m: l.m, v: k.v, vmin, vmax, vOil: vo,
      dp, dTs, PS, pall: k.pall, over: k.over, low: k.v < vmin, pover: l.p / 1e5 - P_ATM > 0.9 * PS + 1e-6 || PS > k.pall + 1e-6, hot: mat === 'k65' && l.T > K65_TMAX,
      oilLow: vo !== null && k.v < vo, sub, subNeed, flash: !!liq && sub! >= 0.05 && sub! < subNeed! - 0.01 };
  });
}

const matName = (m: Exclude<Mat, 'auto'>) => t('pp.m.' + m);
const tubeName = (q: PipeRow) => (q.mat === 'ss' ? `${q.tname} ${t('pp.mm')}` : q.mat === 'steel' ? `${q.tname} (${num(q.od, 1)}×${num(q.s, 2)})` : q.tname);
const f = (v: number | null, d: number) => (v === null || !Number.isFinite(v) ? '—' : num(v, d));
function gauge(q: PipeRow): string {
  const max = q.vmax * 1.5, x = (v: number) => Math.max(0, Math.min(100, v / max * 100));
  return `<div class="pg"><div class="pg-ok" style="left:${x(q.vmin)}%;width:${x(q.vmax) - x(q.vmin)}%"></div>`
    + (q.vOil !== null ? `<div class="pg-oil" style="left:${x(q.vOil)}%" title="${esc(t('pp.oilmin'))}"></div>` : '')
    + `<div class="pg-v${q.over || q.low ? ' bad' : ''}" style="left:${x(q.v)}%"></div></div>`
    + `<div class="pg-l"><span>0</span><span>${num(q.vmin, 1)}–${num(q.vmax, 1)} ${t('pp.ms')}</span><span>${num(max, 0)}</span></div>`;
}
function card(q: PipeRow): string {
  const ok = (b: boolean, good: string, bad: string) => `<span class="${b ? 'okc' : 'badc'}">${b ? good + ' ✓' : bad}</span>`;
  let s = `<div class="card pcard"><div class="pk">${t('pp.' + q.key)}<span>${t('pp.' + q.key + '.d')}</span></div>`
    + `<div class="ptb">${esc(q.tname)} <small>${matName(q.mat)} · ${num(q.od, 2)}×${num(q.s, 2)} ${t('pp.mm')}</small></div>`
    + `<div class="pv"><b>${num(q.v, 1)}</b> ${t('pp.ms')}${q.over ? ` <span class="badc">${t('pp.over')}</span>` : q.low ? ` <span class="badc">${t('pp.low')}</span>` : ''}</div>${gauge(q)}`
    + `<div class="pr"><span>Δp <b>${num(q.dp / 1e5, 3)}</b> ${t('u.bar')}</span><span>${q.dTs !== null ? `ΔT<sub>${t('pp.sat')}</sub> <b>${num(q.dTs, 2)}</b> K` : q.kind === 'dense' || q.kind === 'dis' ? t('pp.scrit') : ''}</span></div>`
    + `<div class="pr"><span>PS ${num(q.PS, 0)} ${t('u.bar')} · ${t('pp.pall')} ${num(q.pall, 0)}</span>${q.mat === 'k65' ? ok(!q.hot, `t ${num(q.T, 0)} °C ≤ ${K65_TMAX}`, `t ${num(q.T, 0)} °C > ${K65_TMAX}: ${t('pp.hot')}`) : `<span>t ${num(q.T, 0)} °C</span>`}</div>`;
  if (q.pover) s += `<div class="pr"><span class="badc">${t('pp.pover')}</span></div>`;
  if (q.vOil !== null) s += `<div class="pr"><span>${t('pp.riser')} ${num(q.vOil, 1)} ${t('pp.ms')}</span>${ok(!q.oilLow, t('pp.oilok'), t('pp.oilno'))}</div>`;
  // saturated liquid (a condenser without subcooling, the flash tank) makes a little vapour in any line: noted, not flagged
  if (q.sub !== null) s += `<div class="pr"><span>${t('pp.sub')} ${num(q.sub, 1)} K · ${t('pp.need')} ${num(q.subNeed ?? 0, 2)} K</span>${q.sub < 0.05 ? `<span>${t('pp.satl')}</span>` : ok(!q.flash, t('pp.noflash'), t('pp.flash'))}</div>`;
  return s + '</div>';
}
const HEAD = () => [t('pp.line'), `p, ${t('u.bar')}`, 't, °C', `ρ, ${t('pp.kgm3')}`, `G, ${t('u.kgh')}`, t('pp.mat'), t('pp.tube'), `d${t('pp.in')}, ${t('pp.mm')}`, `v, ${t('pp.ms')}`, `v${t('pp.oil')}, ${t('pp.ms')}`, `Δp, ${t('u.bar')}`, `ΔT${t('pp.sat')}, K`, `PS / ${t('pp.pall')}, ${t('u.bar')}`];
/** the tab: settings, then the cards and the table of every circuit */
export function pipeTab(r: Result, rows: PipeRow[], set: PipeSet, ps: { H: number; L: number }, title: (key: string) => string): string {
  const seg = (['auto', 'k65', 'steel', 'ss'] as Mat[]).map(m => `<button type="button" data-pmat="${m}" aria-pressed="${set.mat === m}">${t('pp.m.' + m)}</button>`).join('');
  const inp = (k: keyof PipeSet, v: number | null, ph: number | null, lab: string, step = 1) => `<label>${lab}<input type="number" data-pk="${k}" min="0" step="${step}" value="${v ?? ''}"${ph !== null ? ` placeholder="${num(ph, 0)}"` : ''}></label>`;
  let h = `<div class="card pctl"><div class="pcol"><span class="kl">${t('pp.mat')}</span><div class="seg" role="group">${seg}</div><span class="hint">${t('pp.auto')}</span></div>`
    + `<div class="pcol"><span class="kl">${t('pp.ps')}, ${t('u.bar')}</span><div class="prow">${inp('psH', set.psH, ps.H, t('pp.psH'))}${inp('psL', set.psL, ps.L, t('pp.psL'))}</div><span class="hint">${t('pp.pshint')}</span></div>`
    + `<div class="pcol"><span class="kl">${t('pp.route')}</span><div class="prow">${inp('len', set.len, null, t('pp.len'))}${inp('extra', set.extra, null, t('pp.extra'), 5)}${inp('lift', set.lift, null, t('pp.lift'), 0.5)}</div></div></div>`;
  for (const c of r.circuits) {
    const rs = rows.filter(q => q.circuit === c.key);
    if (!rs.length) continue;
    h += `<h3 class="psec">${esc(title(c.key))} · G ${num(c.m * 3600, 0)} ${t('u.kgh')}</h3><div class="pcards">${rs.map(card).join('')}</div>`;
    h += `<div class="tscroll"><table class="pts ptab"><thead><tr>${HEAD().map(x => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>`
      + rs.map(q => `<tr><th>${t('pp.' + q.key)}</th>` + tableRow(q).slice(1).map((v, i) => `<td${(i === 7 && (q.over || q.low)) || (i === 8 && q.oilLow) ? ' class="badc"' : ''}>${esc(String(v))}</td>`).join('') + '</tr>').join('')
      + '</tbody></table></div>';
  }
  return h + `<p class="note">${t('pp.note')}</p>`;
}
function tableRow(q: PipeRow): string[] {
  return [t('pp.' + q.key), num(q.p / 1e5, 2), num(q.T, 1), num(q.rho, 1), num(q.m * 3600, 0), matName(q.mat), tubeName(q), num(q.di, 2), num(q.v, 2), f(q.vOil, 2), num(q.dp / 1e5, 3), f(q.dTs, 2), `${num(q.PS, 0)} / ${num(q.pall, 0)}`];
}
/** rows for the report: a circuit column in front when there are several */
export function pipeReport(rows: PipeRow[], title: (key: string) => string, many: boolean): { head: string[]; rows: string[][]; cells: Cell[][] } {
  const head = [...(many ? [t('pp.circ')] : []), ...HEAD()];
  const body = rows.map(q => [...(many ? [title(q.circuit)] : []), ...tableRow(q)]);
  const cells: Cell[][] = rows.map(q => [...(many ? [title(q.circuit)] : []), t('pp.' + q.key), q.p / 1e5, q.T, q.rho, q.m * 3600, matName(q.mat), tubeName(q), q.di, q.v, q.vOil, q.dp / 1e5, q.dTs, `${num(q.PS, 0)} / ${num(q.pall, 0)}`] as Cell[]);
  return { head, rows: body, cells };
}
