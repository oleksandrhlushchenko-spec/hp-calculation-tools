// Diagrams: log p-h and T-s with the saturation domes, temperature-duty profiles of the heat exchangers, COP over the
// high pressure, exergy destruction by component.
import type { Result, SweepPt, HxProf } from '../core/cycle';
import type { DiaData } from '../core/engine';
import { type VLine, plot, type Curve, type Mark, type Note } from './plot';
import { t, num } from './i18n';
import { pointNo } from './points';

export const circCls = (r: Result, key: string) => (r.cyc === 'cascade' ? (key === 'L' ? 'c-lp' : 'c-cycle') : r.circuits.length > 1 ? 'c-m' + ((r.circuits.findIndex(c => c.key === key) % 6) + 1) : 'c-cycle');
export const circName = (r: Result, key: string) => (r.cyc === 'cascade' ? `${t(key === 'L' ? 's.low' : 's.high')}: ${r.circuits.find(c => c.key === key)!.fluid}`
  : r.circuits.length > 1 ? `${t('s.mach')} ${key.slice(1)}` : r.circuits[0].fluid);

function range(v: number[], padFrac: number, log = false): [number, number] {
  let a = Math.min(...v), b = Math.max(...v);
  if (log) { const la = Math.log(a), lb = Math.log(b), d = (lb - la) * padFrac || 0.2; return [Math.exp(la - d), Math.exp(lb + d)]; }
  const d = (b - a) * padFrac || 1; return [a - d, b + d];
}
function logTicks(a: number, b: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= a && v <= b) out.push(v); }
  return out;
}

/** the diagram lines of one circuit (machine) only: its fluid's dome and its own paths */
function only(r: Result, d: DiaData, key?: string): { d: DiaData; cs: Result['circuits'] } {
  if (!key) return { d, cs: r.circuits };
  const cs = r.circuits.filter(x => x.key === key);
  return { d: { domes: d.domes.filter(x => x.fluid === cs[0]?.fluid), paths: d.paths.filter(x => x.circuit === key), iso: (d.iso ?? []).filter(x => x.fluid === cs[0]?.fluid) }, cs };
}
/** the isolines for the range of this diagram's own paths: 6–9 isotherms at a round step, up to 9 isobars */
function isoPick(d: DiaData, kind: 'T' | 'p'): DiaData['iso'] {
  const pts = d.paths.flatMap(x => x.pts);
  if (!pts.length) return [];
  if (kind === 'T') {
    const Tl = Math.min(...pts.map(q => q.T)), Th = Math.max(...pts.map(q => q.T)), dT = Th - Tl;
    const st = dT > 150 ? 25 : dT > 70 ? 20 : dT > 35 ? 10 : 5;
    return d.iso.filter(l => l.kind === 'T' && Math.abs(l.v / st - Math.round(l.v / st)) < 1e-6 && l.v >= Tl - 10 && l.v <= Th + 10);
  }
  const pl = Math.min(...pts.map(q => q.p)), ph = Math.max(...pts.map(q => q.p));
  const ls = d.iso.filter(l => l.kind === 'p' && l.v * 1e5 > pl * 0.6 && l.v * 1e5 < ph * 1.4);
  return ls.length > 9 ? ls.filter((_, k) => k % 2 === 0) : ls;
}
/** isolines in thin grey under the cycle, each labelled at its last point inside the chart */
function isoCurves(lines: { v: number; pts: { x: number; y: number }[] }[], unit: string, box: [number, number, number, number], log: boolean): { curves: Curve[]; notes: Note[] } {
  const curves: Curve[] = [], notes: Note[] = [], [x0, x1, y0, y1] = box;
  // keep the label clear of the frame: 4 % in from the right and the top
  const xr = x1 - (x1 - x0) * 0.04, yr = log ? Math.exp(Math.log(y1) - (Math.log(y1) - Math.log(y0)) * 0.04) : y1 - (y1 - y0) * 0.04;
  for (const l of lines) {
    curves.push({ x: l.pts.map(q => q.x), y: l.pts.map(q => q.y), cls: 'c-iso' });
    const ins = l.pts.filter(q => q.x > x0 && q.x < xr && q.y > y0 && q.y < yr);
    const q = ins[ins.length - 1];
    if (q) notes.push({ x: q.x, y: q.y, text: `${num(l.v, l.v < 10 && l.v % 1 ? 1 : 0)} ${unit}`, cls: 'isol', dx: 3, dy: -3 });
  }
  return { curves, notes };
}
/** `key`: one circuit (machine) only */
export function phPlot(r: Result, d0: DiaData, w?: number, h?: number, key?: string): string {
  const curves: Curve[] = [], marks: Mark[] = [], hs: number[] = [], ps: number[] = [], { d, cs } = only(r, d0, key);
  for (const dm of d.domes) {
    curves.push({ x: dm.bub.map(q => q.h / 1e3), y: dm.bub.map(q => q.p / 1e5), cls: 'c-dome' }, { x: dm.dew.map(q => q.h / 1e3), y: dm.dew.map(q => q.p / 1e5), cls: 'c-dome' });
    if (dm.crit) { const tb = dm.bub[dm.bub.length - 1], td = dm.dew[dm.dew.length - 1]; if (tb && td && !dm.fluid.includes('/')) curves.push({ x: [tb.h / 1e3, dm.crit.h / 1e3, td.h / 1e3], y: [tb.p / 1e5, dm.crit.p / 1e5, td.p / 1e5], cls: 'c-dome' }); }
  }
  for (const p of d.paths) { curves.push({ x: p.pts.map(q => q.h / 1e3), y: p.pts.map(q => q.p / 1e5), cls: circCls(r, p.circuit), dash: p.kind === 'm' }); for (const q of p.pts) { hs.push(q.h / 1e3); ps.push(q.p / 1e5); } }
  for (const c of cs) { const nos = pointNo(c); for (const [id, q] of Object.entries(c.pts)) marks.push({ x: q.h / 1e3, y: q.p / 1e5, label: cs.length > 2 ? undefined : nos[id], cls: 'pt' }); }
  const [x0, x1] = range(hs, 0.12), [y0, y1] = range(ps, 0.25, true);
  const iso = isoCurves(isoPick(d, 'T').map(l => ({ v: l.v, pts: l.pts.map(q => ({ x: q.h / 1e3, y: q.p / 1e5 })) })), '°C', [x0, x1, y0, y1], true);
  return plot({ w, h, x: { min: x0, max: x1, label: `h, ${t('u.kJkg')}` }, y: { min: y0, max: y1, log: true, label: `p, ${t('u.bar')}`, ticks: logTicks(y0, y1), fmt: v => num(v, v < 10 ? 1 : 0) },
    curves: [...iso.curves, ...curves], marks, notes: iso.notes, legend: key ? undefined : legend(r) });
}
export function tsPlot(r: Result, d0: DiaData, w?: number, h?: number, key?: string): string {
  const curves: Curve[] = [], marks: Mark[] = [], ss: number[] = [], Ts: number[] = [], { d, cs } = only(r, d0, key);
  for (const dm of d.domes) {
    curves.push({ x: dm.bub.map(q => q.s / 1e3), y: dm.bub.map(q => q.T), cls: 'c-dome' }, { x: dm.dew.map(q => q.s / 1e3), y: dm.dew.map(q => q.T), cls: 'c-dome' });
    if (dm.crit && !dm.fluid.includes('/')) { const tb = dm.bub[dm.bub.length - 1], td = dm.dew[dm.dew.length - 1]; if (tb && td) curves.push({ x: [tb.s / 1e3, dm.crit.s / 1e3, td.s / 1e3], y: [tb.T, dm.crit.T, td.T], cls: 'c-dome' }); }
  }
  for (const p of d.paths) { curves.push({ x: p.pts.map(q => q.s / 1e3), y: p.pts.map(q => q.T), cls: circCls(r, p.circuit), dash: p.kind === 'm' }); for (const q of p.pts) { ss.push(q.s / 1e3); Ts.push(q.T); } }
  for (const c of cs) { const nos = pointNo(c); for (const [id, q] of Object.entries(c.pts)) marks.push({ x: q.s / 1e3, y: q.T, label: cs.length > 2 ? undefined : nos[id], cls: 'pt' }); }
  const [x0, x1] = range(ss, 0.15), [y0, y1] = range(Ts, 0.1);
  const iso = isoCurves(isoPick(d, 'p').map(l => ({ v: l.v, pts: l.pts.map(q => ({ x: q.s / 1e3, y: q.T })) })), t('u.bar'), [x0, x1, y0, y1], false);
  return plot({ w, h, x: { min: x0, max: x1, label: `s, ${t('u.kJkgK')}`, fmt: v => num(v, 2) }, y: { min: y0, max: y1, label: 'T, °C' }, curves: [...iso.curves, ...curves], marks, notes: iso.notes, legend: key ? undefined : legend(r) });
}
function legend(r: Result) {
  return r.circuits.length > 1 ? r.circuits.map(c => ({ label: circName(r, c.key), cls: circCls(r, c.key) })) : undefined;
}
/** name of a heat exchanger (with the circuit / machine) */
export function hxName(r: Result, key: string): string {
  const [a, b] = key.includes('.') ? key.split('.') : ['', key];
  const base = t(b === 'GC' && r.steam ? 'hx.GCs' : b === 'EVAP' && r.air ? 'hx.EVAPa' : 'hx.' + b);
  if (!a) return base;
  if (r.cyc === 'cascade') return `${base} (${t(a === 'L' ? 's.low' : 's.high')})`;
  return `${t('s.mach')} ${a.slice(1)}: ${base}`;
}
const streamCls = (r: Result, s: string) => (s === 'src' ? 'c-src' : s === 'sink' ? 'c-water' : circCls(r, s));
export function hxPlot(r: Result, x: HxProf, w = 560, h = 320): string {
  const Q = x.hot.q.map(q => q / 1e3), all = [...x.hot.T, ...x.cold.T];
  const [y0, y1] = range(all, 0.08);
  const k = x.hot.T.reduce((bi, v, i) => (v - x.cold.T[i] < x.hot.T[bi] - x.cold.T[bi] ? i : bi), 0);
  return plot({ w, h, x: { min: 0, max: Math.max(...Q) || 1, label: `Q, ${t('u.kW')}`, fmt: v => num(v, v >= 100 ? 0 : 1) }, y: { min: y0, max: y1, label: 'T, °C' },
    curves: [{ x: Q, y: x.hot.T, cls: streamCls(r, x.hot0) }, { x: Q, y: x.cold.T, cls: x.key.endsWith('IHX') ? 'c-lp' : streamCls(r, x.cold0) }, { x: [Q[k], Q[k]], y: [x.cold.T[k], x.hot.T[k]], cls: 'c-pinch', dash: true }],
    // both curves rise with Q: on the right half the label goes above the hot curve and runs left, on the left half
    // below the cold curve and runs right, so it never sits on a line
    notes: [k > Q.length / 2 ? { x: Q[k], y: x.hot.T[k], text: `ΔT ${num(x.pinch, 2)} K`, dx: -6, dy: -8, anchor: 'end' }
      : { x: Q[k], y: x.cold.T[k], text: `ΔT ${num(x.pinch, 2)} K`, dx: 6, dy: 16, anchor: 'start' }] });
}
/** the pressure axis around the solutions: where the pressures below or above them have none, a little of that range
 *  stays in view behind a line that names the reason */
interface PRange { x0: number; x1: number; lo: { x: number; why: string } | null; hi: { x: number; why: string } | null }
function pRange(sw: SweepPt[], ok: SweepPt[], hiAll: number): PRange {
  const all0 = Math.min(...sw.map(s => s.p / 1e5)), first = Math.min(...ok.map(s => s.p / 1e5)), last = Math.max(...ok.map(s => s.p / 1e5));
  const below = sw.filter(s => s.COP === null && s.p / 1e5 < first), above = sw.filter(s => s.COP === null && s.p / 1e5 > last);
  const why = (e?: string) => t(e === 'err.gc' ? 'pr.e.gc' : e === 'err.td' ? 'pr.e.td' : e === 'err.evap' ? 'pr.e.evap' : 'pr.e.none');
  const span = Math.max(last - first, 0.02 * last);
  const lo = below.length && first - all0 > 0.15 * (hiAll - all0) ? { x: first, why: why(below[below.length - 1].err) } : null;
  const hi = above.length && hiAll - last > 0.15 * (hiAll - all0) ? { x: last, why: why(above[0].err) } : null;
  return { x0: lo ? Math.max(all0, first - 0.35 * span) : all0, x1: hi ? Math.min(hiAll, last + 0.35 * span) : hiAll, lo, hi };
}
export function presPlot(sw: SweepPt[], cur: number | null, popt: number | null, pMax: number, label: string, w?: number, h?: number, copOpt?: number): string {
  const ok = sw.filter(s => s.COP !== null);
  if (!ok.length) return '';
  const xHi = Math.max(pMax, ...ok.map(s => s.p / 1e5)), pf = pRange(sw, ok, xHi);
  const xs = ok.map(s => s.p / 1e5), ys = ok.map(s => s.COP as number);
  // a COP that hardly changes (a few points at the edge of the feasible pressures) is not blown up to the full height:
  // at least 0.1 of COP on the axis
  let [y0, y1] = range(ys, 0.15);
  if (y1 - y0 < 0.1) { const c = (y0 + y1) / 2; y0 = c - 0.05; y1 = c + 0.05; }
  const vlines = [] as VLine[];
  if (cur !== null) vlines.push({ x: cur / 1e5, label: `${num(cur / 1e5, 2)} ${t('u.bar')}`, cls: 'vline' });
  if (pMax <= pf.x1 + 1e-9) vlines.push({ x: pMax, label: `p max ${num(pMax, 0)}`, cls: 'vlim' });
  if (pf.lo) vlines.push({ x: pf.lo.x, label: `← ${pf.lo.why}`, cls: 'vlim', top: false, side: 'end' });
  if (pf.hi) vlines.push({ x: pf.hi.x, label: `${pf.hi.why} →`, cls: 'vlim', top: false, side: 'start' });
  const marks: Mark[] = popt !== null ? [{ x: popt / 1e5, y: copOpt ?? Math.max(...ys), label: t('d.opt'), cls: 'pt' }] : [];
  return plot({ w, h, x: { min: pf.x0, max: pf.x1, label }, y: { min: y0, max: y1, label: 'COP', fmt: v => num(v, 2) },
    curves: [{ x: xs, y: ys, cls: 'c-cycle' }], marks, vlines });
}
export function t2Plot(sw: SweepPt[], TdMax: number, label: string, w?: number, h?: number): string {
  const ok = sw.filter(s => s.T2 !== null);
  if (!ok.length) return '';
  const xs = ok.map(s => s.p / 1e5), ys = ok.map(s => s.T2 as number);
  const [y0, y1] = range([...ys, Math.min(TdMax, Math.max(...ys) + 20)], 0.1);
  const xHi = Math.max(...sw.map(s => s.p / 1e5)), pf = pRange(sw, ok, xHi);
  return plot({ w, h, x: { min: pf.x0, max: pf.x1, label }, y: { min: y0, max: y1, label: 't₂, °C' },
    curves: [{ x: xs, y: ys, cls: 'c-cycle' }, { x: [xs[0], xs[xs.length - 1]], y: [TdMax, TdMax], cls: 'c-lim', dash: true }] });
}
/** horizontal bars of the exergy balance: the product (exergy gained by the heated water) in its own colour, then the
 *  destruction by component; shares of the fuel, so that they add up to 100 % */
export function exBars(items: { name: string; ed: number }[], fuel: number, W = 760, product?: number): string {
  const rows = [...(product !== undefined ? [{ name: t('ex.prod'), ed: product, cls: 'bar-prod' }] : []), ...items.map(i => ({ ...i, cls: 'bar-ed' }))];
  const rowH = 26, X0 = 250, X1 = W - 110, H = 20 + rowH * rows.length, max = Math.max(...rows.map(i => i.ed), 1);
  let s = `<svg class="plot" viewBox="0 0 ${W} ${H}" role="img">`;
  rows.forEach((it, k) => {
    const y = 10 + k * rowH, w = Math.max(1, (X1 - X0) * it.ed / max);
    s += `<text class="tick" x="${X0 - 8}" y="${y + 15}" text-anchor="end">${esc2(it.name)}</text><rect class="${it.cls}" x="${X0}" y="${y + 4}" width="${w}" height="15" rx="2"/>`
      + `<text class="tick" x="${X0 + w + 6}" y="${y + 15}">${num(it.ed / 1e3, 2)} ${t('u.kW')} · ${num(it.ed / fuel * 100, 1)} %</text>`;
  });
  return s + '</svg>';
}
const esc2 = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
