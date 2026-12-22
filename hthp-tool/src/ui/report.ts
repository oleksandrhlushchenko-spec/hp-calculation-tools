// Report: tables for the Excel workbook and A4 pages (SVG) for the vector PDF.
import type { SelOpts, SelRow, SelSort } from '../core/select';
import type { Inputs, Result, Solved, SweepPt } from '../core/cycle';
import type { Cell, Sheet } from './export';
import { orderedIds, pointNo } from './points';
import { hxName } from './dia';
import { t, num, getLang } from './i18n';

export interface ReportData {
  inp: Inputs; inputs: [string, string | number, string][]; s: Solved; css: string;
  svg: { scheme: string; ph: string; ts: string; circ?: { title: string; ph: string; ts: string }[]; hx: { title: string; svg: string }[]; pres: string; presL?: string; presM?: { title: string; svg: string }[]; ex: string; env?: string };
  /** the compressor model, if one sets the flow: its name and kind */
  cmpName?: string;
  /** refrigerant pipework: table head, rows for the PDF, cells for Excel */
  pipes?: { head: string[]; rows: string[][]; cells: Cell[][] };
  /** ranked refrigerant search for the same conditions, if one was made */
  sel?: { rows: SelRow[]; why: (x: SelRow) => string; peMin: number; sort: SelSort; opts?: SelOpts } | null;
}
/** name of an exergy item (with the circuit of a cascade) */
export function edName(r: Result, key: string): string {
  const [a, b] = key.includes('.') ? key.split('.') : ['', key];
  const base = t('e.' + b);
  return a ? `${base} (${t(a === 'L' ? 's.low' : 's.high')})` : base;
}
/** exergy items; the machines of a chain summed by component */
export function edAgg(r: Result): { key: string; ed: number }[] {
  const m = new Map<string, number>();
  for (const e of r.ED) m.set(e.key, (m.get(e.key) ?? 0) + e.ed);
  return [...m.entries()].map(([key, ed]) => ({ key, ed })).sort((a, b) => b.ed - a.ed);
}
/** suction volume flows of the compressors (m3/h) and per kW of heat output (m3/(h kW)); `stage` groups them for the
 *  readings: LP / HP of two-stage compression, L / H of a cascade, '' for a single compressor (summed over a chain) */
export interface Suct { circuit: string; stage: string; V: number; spec: number }
export function suction(r: Result): Suct[] {
  const out: Suct[] = [], kW = r.Qh / 1e3;
  for (const c of r.circuits) {
    const eco = !!c.pts['mx'];
    const add = (id: string, stage: string) => { const q = c.pts[id]; if (q && q.d > 0) { const V = q.m / q.d * 3600; out.push({ circuit: c.key, stage, V, spec: V / kW }); } };
    if (r.cyc === 'cascade') add('1', c.key);
    else if (eco) { add('1', 'LP'); add('mx', 'HP'); }
    else add('1', '');
  }
  return out;
}
/** the stages summed: the value of the reading */
export function suctionSum(r: Result): { stage: string; V: number; spec: number }[] {
  const m = new Map<string, { V: number; spec: number }>();
  for (const x of suction(r)) { const e = m.get(x.stage) ?? { V: 0, spec: 0 }; e.V += x.V; e.spec += x.spec; m.set(x.stage, e); }
  const ord = ['L', 'H', 'LP', 'HP', ''];
  return [...m.entries()].sort((a, b) => ord.indexOf(a[0]) - ord.indexOf(b[0])).map(([stage, v]) => ({ stage, ...v }));
}
/** a warning, with its argument after a colon (machine numbers) */
const wt = (w: string) => { const [k, a] = w.split(':'); return a ? `${t(k)} ${a}` : t(k); };
function results(r: Result, s: Solved): [string, number, string][] {
  const kW = t('u.kW'), out: [string, number, string][] = [
    ['COP', r.COP, ''], [t('k.Qh'), r.Qh / 1e3, kW], [t('k.W'), r.W / 1e3, kW], [t('k.Qe'), r.Qe / 1e3, kW],
    [t('k.t2'), r.T2max, '°C'], [t('k.ex'), r.etaEx, ''], r.airS ? [t('k.maS'), r.airS.V, t('u.m3h')] : [t(r.steam ? 'k.mst' : 'k.mw'), r.mw * 3600, t('u.kgh')], r.air ? [t('k.ma'), r.air.V, t('u.m3h')] : [t('k.ms'), r.ms * 3600, t('u.kgh')]];
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  if (r.air) out.push([t('k.maM'), r.air.m * 3600, t('u.kgh')], [t('ro.aout'), r.air.tOut, '°C'], [cap(t('ro.cond')), r.air.cond, t('u.kgh')], ['SHR', r.air.shr, '']);
  if (r.airS) out.push([t('k.maSm'), r.airS.m * 3600, t('u.kgh')], [t('ro.aoutSrh'), r.airS.rhOut * 100, '%']);
  if (r.steam) out.push([t('ro.ts'), r.steam.Ts, '°C'], [cap(t('ro.pre')), r.steam.pre * 100, '%']);
  for (const c of r.circuits) {
    const pre = r.cyc === 'cascade' ? `${t(c.key === 'L' ? 's.low' : 's.high')}: ` : r.machines ? `${t('s.mach')} ${c.key.slice(1)}: ` : '';
    out.push([pre + t('k.ph'), c.pc / 1e5, t('u.bar')], [pre + t('k.pe'), c.pe / 1e5, t('u.bar')]);
    if (c.pm) out.push([pre + t('k.pm'), c.pm / 1e5, t('u.bar')]);
    out.push([pre + t('r.mr'), c.m * 3600, t('u.kgh')], [pre + t('k.W'), c.W / 1e3, kW]);
    for (const x of suction(r).filter(q => q.circuit === c.key)) {
      const st = x.stage === 'LP' || x.stage === 'HP' ? ` (${t('st.' + x.stage)})` : '';
      out.push([pre + t('r.vs') + st, x.V, t('u.m3h')], [pre + t('k.vsl') + st, x.spec, t('u.m3hkw')]);
    }
  }
  if (s.popt !== null) out.push([t('ro.popt'), s.popt / 1e5, t('u.bar')]);
  const c = r.cmp;
  if (c) {
    const pre = `${t('g.comp')}: `;
    out.push([pre + t('cmp.lam'), c.lam, ''], [pre + t('cmp.eta'), c.eta, ''], [pre + t('cmp.pw') + ` (1 ${t('u.pcs')})`, c.P1 / 1e3, t('u.kW')],
      [pre + t('cmp.max') + ' ' + t('cmp.pw').toLowerCase() + ` (1 ${t('u.pcs')})`, c.Pmax / 1e3, t('u.kW')], [pre + t('k.load'), c.load * 100, '%'],
      [pre + t('cmp.vd'), c.Vd, t('u.m3h')], [pre + t('cmp.vin'), c.Vin, t('u.m3h')], [pre + t('cmp.pr'), c.pd / c.ps, '']);
  }
  return out;
}
function points(r: Result): Cell[][] {
  const rows: Cell[][] = [[t('r.circ'), '№', t('p.state'), `p, ${t('u.bar')}`, 'T, °C', `h, ${t('u.kJkg')}`, `s, ${t('u.kJkgK')}`, 'x', `G, ${t('u.kgh')}`]];
  for (const c of r.circuits) {
    const nos = pointNo(c), name = r.cyc === 'cascade' ? t(c.key === 'L' ? 's.low' : 's.high') : r.machines ? `${t('s.mach')} ${c.key.slice(1)}` : c.fluid;
    for (const id of orderedIds(c)) { const q = c.pts[id]; rows.push([name, nos[id], t('pt.' + id), q.p / 1e5, q.T, q.h / 1e3, q.s / 1e3, q.x, q.m * 3600]); }
  }
  return rows;
}
function exergy(r: Result): Cell[][] {
  const fuel = r.W + r.ExSrc, rows: Cell[][] = [[t('ex.comp'), `${t('ex.ed')}, ${t('u.kW')}`, `${t('ex.share')}, %`]];
  for (const e of edAgg(r)) rows.push([edName(r, e.key), e.ed / 1e3, e.ed / fuel * 100]);
  rows.push([t('ex.tot'), r.EDtot / 1e3, r.EDtot / fuel * 100], [t('ex.w'), r.W / 1e3, null], [t('ex.src'), r.ExSrc / 1e3, null], [t('ex.sink'), r.ExSink / 1e3, r.ExSink / fuel * 100], [t('k.ex'), r.etaEx, null], ['T₀, °C', r.T0, null]);
  return rows;
}
function machines(r: Result): Cell[][] | null {
  if (!r.machines) return null;
  return [[t('s.mach'), `${t(r.air ? 'm.srcAir' : 'm.src')} ${t('f.in')}, °C`, `${t(r.air ? 'm.srcAir' : 'm.src')} ${t('f.out')}, °C`, `${t(r.airS ? 'm.sinkAir' : r.steam ? 'm.sinkStm' : 'm.sink')} ${t('f.in')}, °C`, `${t(r.airS ? 'm.sinkAir' : r.steam ? 'm.sinkStm' : 'm.sink')} ${t('f.out')}, °C`, 'te, °C', `pe, ${t('u.bar')}`, `ph, ${t('u.bar')}`, 't2, °C', 'COP', `Qh, ${t('u.kW')}`, `N, ${t('u.kW')}`, `Qe, ${t('u.kW')}`],
    ...r.machines.map(m => [m.k + 1, m.Tsi, m.Tso, m.Twi, m.Two, m.Te, m.pe / 1e5, m.pc / 1e5, m.T2, m.COP, m.Qh / 1e3, m.W / 1e3, m.Qe / 1e3] as Cell[])];
}
/** the filters of the search, for the title of its page */
function selFilt(o?: SelOpts): string {
  if (!o) return '';
  let s = '';
  if (o.cls && o.cls.length < 6) s += ` · ${t('sel.clsh')} ${o.cls.join(', ')}`;
  if (o.hc) s += ` · ${t('sel.hc').toLowerCase()}`;
  if (o.syn) s += ` · ${t('sel.syn').toLowerCase()}`;
  if (o.gwpMax != null) s += ` · GWP ≤ ${o.gwpMax}`;
  return s;
}
/** the refrigerant search as table rows */
function selRows(d: ReportData): Cell[][] | null {
  if (!d.sel) return null;
  const head: Cell[] = ['№', t('sel.fluid'), t('sel.clsh'), 'GWP', 'COP', t('sel.ex'), `p_h, ${t('u.bar')}`, `p_e, ${t('u.bar')}`, 'p_h/p_e', 't2, °C', t('sel.vs'), t('sel.why')];
  let n = 0;
  return [head, ...d.sel.rows.map(x => [x.pass ? ++n : '', x.name, x.cls + (x.est ? '*' : ''), Math.round(x.gwp), x.ok ? x.COP : null, x.ok ? x.etaEx : null, x.ok ? x.pc / 1e5 : null, x.ok ? x.pe / 1e5 : null, x.ok ? x.pc / x.pe : null, x.ok ? x.T2 : null, x.ok ? x.vs : null, d.sel!.why(x)] as Cell[])];
}
export function sheets(d: ReportData): Sheet[] {
  const r = d.s.r, H = [t('r.par'), t('r.val'), t('r.unit')];
  const out: Sheet[] = [
    { name: t('r.inputs'), rows: [H, ...d.inputs] },
    { name: t('r.results'), rows: [H, ...results(r, d.s)] },
    { name: t('t.pts'), rows: points(r) },
    { name: t('t.ex'), rows: exergy(r) },
  ];
  const curve = (sw: SweepPt[]) => sw.map(q => [q.p / 1e5, q.COP, q.T2] as Cell[]);
  const m = machines(r); if (m) out.push({ name: t('t.mach'), rows: m });
  out.push({ name: t('t.hx'), rows: [[t('r.hx'), `Q, ${t('u.kW')}`, `ΔTmin, K`], ...r.hx.map(x => [hxName(r, x.key), x.Q / 1e3, x.pinch] as Cell[])] });
  if (d.s.sweep) out.push({ name: t('t.pres'), rows: [[`p, ${t('u.bar')}`, 'COP', 't2, °C'], ...curve(d.s.sweep), ...(d.s.sweepL ? [[], [t('pr.copL')], [`p, ${t('u.bar')}`, 'COP', 't2, °C'], ...curve(d.s.sweepL)] as Cell[][] : [])] });
  if (d.pipes) out.push({ name: t('t.pipe'), rows: [d.pipes.head, ...d.pipes.cells] });
  const sr = selRows(d); if (sr) out.push({ name: t('t.sel'), rows: sr });
  if (r.warn.length) out.push({ name: t('r.notes'), rows: [[t('r.notes')], ...r.warn.map(w => [wt(w)])] });
  return out;
}

// ---------------------------------------------------------------- PDF pages
const PW = 794, PH = 1123, MX = 40, ROW = 17, BOT = PH - 60;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const txt = (x: number, y: number, s: string, cls = 'rc', anchor = 'start') => `<text class="${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${esc(s)}</text>`;
function table(x: number, y: number, widths: number[], rows: string[][], right: boolean[]): { svg: string; h: number } {
  const W = widths.reduce((a, b) => a + b, 0); let s = '', yy = y;
  rows.forEach((row, ri) => {
    let xx = x;
    row.forEach((c, ci) => {
      let t1 = txt(right[ci] ? xx + widths[ci] - 6 : xx + 4, yy + 12, c, ri === 0 ? 'rb' : 'rc', right[ci] ? 'end' : 'start');
      const room = widths[ci] - 10;
      if (c.length * 5.2 > room) t1 = t1.replace('<text ', `<text style="font-size:${(10.5 * room / (c.length * 5.2)).toFixed(2)}px" `);
      s += t1; xx += widths[ci];
    });
    yy += ROW;
    s += `<line class="${ri === 0 ? 'rl2' : 'rl'}" x1="${x}" x2="${x + W}" y1="${yy}" y2="${yy}"/>`;
  });
  return { svg: s, h: yy - y };
}
function embed(svg: string, x: number, y: number, w: number): { svg: string; h: number } {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg), h = m ? w * +m[2] / +m[1] : w * 0.6;
  return { svg: svg.replace('<svg ', `<svg x="${x}" y="${y}" width="${w}" height="${h}" `), h };
}
const fmt = (v: Cell, n: number) => (typeof v === 'number' ? num(v, n) : v === null ? '' : String(v));
/** table rows over as many pages as needed */
function paged(title: string, head: string[], rows: string[][], widths: number[], right: boolean[], body: string[], first?: { pg: string; y: number }): { pg: string; y: number } {
  let pg = first?.pg ?? '', y = first?.y ?? 80, k = 0;
  while (k < rows.length || k === 0) {
    const room = Math.max(1, Math.floor((BOT - y - 12) / ROW) - 1);
    const part = rows.slice(k, k + room);
    const tb = table(MX, y + 12, widths, [head, ...part], right);
    pg += txt(MX, y, k ? `${title} (${t('r.cont')})` : title, 'rh') + tb.svg;
    y += 12 + tb.h + 30; k += room;
    if (k < rows.length) { body.push(pg); pg = ''; y = 80; }
    if (!rows.length) break;
  }
  return { pg, y };
}
export function pages(d: ReportData): string[] {
  const r = d.s.r, body: string[] = [], land = new Set<number>(), W = PW - 2 * MX;
  // page 1: inputs and results
  {
    const inRows = d.inputs.map(([a, b, c]) => [a, fmt(b, typeof b === 'number' ? (Math.abs(b) < 10 ? 2 : 1) : 0), c]);
    const resRows = results(r, d.s).map(([a, b, c]) => [a, num(b, a === 'COP' || a === t('k.ex') ? 3 : 2), c]);
    let s = paged(t('r.inputs'), [t('r.par'), t('r.val'), t('r.unit')], inRows, [480, 120, 114], [false, true, false], body);
    s = paged(t('r.results'), [t('r.par'), t('r.val'), t('r.unit')], resRows, [480, 120, 114], [false, true, false], body, s);
    if (r.warn.length) { s.pg += txt(MX, s.y, t('r.notes'), 'rh'); r.warn.forEach((w, k) => { s.pg += txt(MX, s.y + 18 + k * 16, '• ' + wt(w), 'rw'); }); }
    body.push(s.pg);
  }
  // scheme on a landscape page
  {
    const LW = PH - 2 * MX, LH = PW - 90 - 50, m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(d.svg.scheme), ratio = m ? +m[1] / +m[2] : 1.5, w = Math.min(LW, LH * ratio);
    land.add(body.length); body.push(txt(MX, 80, t('t.scheme'), 'rh') + embed(d.svg.scheme, MX + (LW - w) / 2, 92, w).svg);
  }
  // diagrams
  if (!d.svg.circ?.length) { const a = embed(d.svg.ph, MX, 92, W), b = embed(d.svg.ts, MX, 92 + a.h + 50, W); body.push(txt(MX, 80, t('t.ph'), 'rh') + a.svg + txt(MX, 92 + a.h + 38, t('t.ts'), 'rh') + b.svg); }
  // a machine of several circuits: the diagrams of each circuit on its own page
  for (const c of d.svg.circ ?? []) { const a = embed(c.ph, MX, 92, W), b = embed(c.ts, MX, 92 + a.h + 50, W); body.push(txt(MX, 80, `${c.title} · ${t('t.ph')}`, 'rh') + a.svg + txt(MX, 92 + a.h + 38, `${c.title} · ${t('t.ts')}`, 'rh') + b.svg); }
  // heat exchanger profiles over the full width, two to a page
  {
    let pg = txt(MX, 80, t('t.hx'), 'rh'), y = 96;
    d.svg.hx.forEach(x => {
      const e = embed(x.svg, MX, y + 16, W);
      if (y + 16 + e.h > BOT) { body.push(pg); pg = ''; y = 80; }
      pg += txt(MX, y + 8, x.title, 'rs') + embed(x.svg, MX, y + 16, W).svg;
      y += 16 + e.h + 24;
    });
    body.push(pg);
  }
  // points, exergy, machines, pressure
  {
    const pr = points(r), pRows = pr.slice(1).map(row => [String(row[0]), String(row[1]), String(row[2]), fmt(row[3], 3), fmt(row[4], 2), fmt(row[5], 2), fmt(row[6], 4), row[7] === null ? '' : fmt(row[7], 3), fmt(row[8], 1)]);
    let s = paged(t('t.pts'), pr[0].map(String), pRows, [92, 30, 196, 66, 62, 70, 70, 50, 78], [false, false, false, true, true, true, true, true, true], body);
    const ex = exergy(r), eRows = ex.slice(1).map(row => [String(row[0]), fmt(row[1], row[0] === t('k.ex') ? 4 : 3), fmt(row[2], 1)]);
    if (s.y + 40 + ROW * ex.length > BOT) { body.push(s.pg); s = { pg: '', y: 80 }; }
    s = paged(t('t.ex'), ex[0].map(String), eRows, [420, 150, 144], [false, true, true], body, s);
    const bars = embed(d.svg.ex, MX, s.y, W);
    if (s.y + bars.h > BOT) { body.push(s.pg); s = { pg: '', y: 80 }; }
    s.pg += embed(d.svg.ex, MX, s.y, W).svg; s.y += bars.h + 30;
    const mt = machines(r);
    if (mt) {
      const mr = mt.slice(1).map(row => row.map((v, j) => fmt(v, j === 0 ? 0 : j === 9 ? 3 : j >= 6 && j <= 7 ? 2 : 1)));
      if (s.y + 40 + ROW * mt.length > BOT) { body.push(s.pg); s = { pg: '', y: 80 }; }
      s = paged(t('t.mach'), mt[0].map(String), mr, [40, 56, 56, 56, 56, 48, 56, 56, 52, 50, 64, 60, 64], mt[0].map((_, j) => j > 0), body, s);
    }
    body.push(s.pg);
  }
  if (d.svg.pres) {
    const e = embed(d.svg.pres, MX, 92, W);
    body.push(txt(MX, 80, t('pr.cop'), 'rh') + e.svg + (d.svg.presL ? txt(MX, 92 + e.h + 38, t('pr.copL'), 'rh') + embed(d.svg.presL, MX, 92 + e.h + 50, W).svg : ''));
  }
  // a chain: the COP curve of each machine, two per page
  for (let k = 0; k < (d.svg.presM ?? []).length; k += 2) {
    const a = d.svg.presM![k], b = d.svg.presM![k + 1], ea = embed(a.svg, MX, 92, W);
    body.push(txt(MX, 80, `${t('pr.cop')} · ${a.title}`, 'rh') + ea.svg + (b ? txt(MX, 92 + ea.h + 38, `${t('pr.cop')} · ${b.title}`, 'rh') + embed(b.svg, MX, 92 + ea.h + 50, W).svg : ''));
  }
  // refrigerant pipework
  if (d.pipes) {
    const many = d.pipes.head.length > 13, base = [92, 40, 40, 42, 46, 54, 76, 42, 36, 38, 44, 38, 56];
    const w = many ? [84, ...base.map((x, k) => (k === 0 ? 96 : k === 6 ? 62 : k === 3 ? 38 : x))] : base, sc = W / w.reduce((a, b) => a + b, 0);
    const right = d.pipes.head.map((_, k) => k >= (many ? 2 : 1) && k !== (many ? 7 : 6) && k !== (many ? 6 : 5));
    const s2 = paged(t('t.pipe'), d.pipes.head, d.pipes.rows, w.map(x => x * sc), right, body);
    body.push(s2.pg + txt(MX, s2.y - 10, t('pp.notepdf'), 'rs'));
  }
  if (d.svg.env) body.push(txt(MX, 80, `${t('cmp.envh')}${d.cmpName ? ' · ' + d.cmpName : ''}`, 'rh') + embed(d.svg.env, MX, 92, W * 0.8).svg);
  const sr = selRows(d);
  if (sr) {
    const rows = sr.slice(1).map(row => row.map((v, j) => fmt(v, j === 0 || j === 3 ? 0 : j === 4 || j === 5 || j === 10 ? 3 : j === 7 || j === 8 ? 2 : 1)));
    const s = paged(`${t('t.sel')} · ${t('sel.pemin')} ${num(d.sel!.peMin, 2)} ${t('u.bar')}${selFilt(d.sel!.opts)} · ${t('sel.by')}: ${sr[0][{ name: 1, cls: 2, gwp: 3, COP: 4, etaEx: 5, pc: 6, pe: 7, pr: 8, T2: 9, vs: 10 }[d.sel!.sort.k]]} (${t(d.sel!.sort.desc ? 'sel.desc' : 'sel.asc')})`, sr[0].map(String), rows, [22, 118, 34, 38, 40, 40, 42, 40, 46, 42, 60, 172], [false, false, false, true, true, true, true, true, true, true, true, false], body);
    body.push(s.pg);
  }
  const css = `.rpt{--bg:#ffffff;--panel:#ffffff;--panel2:#f7f9fa;--ink:#16212b;--muted:#5a6978;--line:#d3dae1;--iso:#c3ccd5;--accent:#0d6b88;--hp:#c2410c;--mp:#a8690a;--lp:#1d6cb3;--wat:#26794a;--src:#7453b6;--warn:#9a5b06;--mt:#a2329b;--mt2:#5b3fd6;--lp2:#0a8a8a;--okc:#26794a;--envfill:#e6f0f4;--sans:Arial,'Segoe UI','DejaVu Sans',sans-serif}`
    + d.css + `.rt{font:600 17px var(--sans);fill:var(--ink)}.rs{font:11px var(--sans);fill:var(--muted)}.rw{font:11px var(--sans);fill:var(--warn)}.rh{font:600 13px var(--sans);fill:var(--ink)}.rc{font:10.5px var(--sans);fill:var(--ink)}.rb{font:600 10.5px var(--sans);fill:var(--ink)}.rl{stroke:var(--line);stroke-width:.7}.rl2{stroke:var(--muted);stroke-width:1}`;
  const date = new Date().toLocaleString(getLang() === 'uk' ? 'uk-UA' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
  return body.map((b, i) => {
    const w = land.has(i) ? PH : PW, h = land.has(i) ? PW : PH;
    return `<svg xmlns="http://www.w3.org/2000/svg" class="rpt" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><style>${css}</style><rect width="${w}" height="${h}" fill="#ffffff"/>`
      + txt(MX, 44, 'HTHP Calculation tool', 'rt') + txt(MX + 200, 44, `${t('cyc.' + d.inp.cyc)} · ${r.circuits.map(c => c.fluid).filter((x, k, a) => a.indexOf(x) === k).join(' / ')}`, 'rs') + txt(w - MX, 44, date, 'rs', 'end')
      + `<line class="rl2" x1="${MX}" x2="${w - MX}" y1="54" y2="54"/>` + b + txt(w - MX, h - 30, `${i + 1} / ${body.length}`, 'rs', 'end') + '</svg>';
  });
}
