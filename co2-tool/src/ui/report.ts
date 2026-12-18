// Report content: tables for the Excel workbook and A4 pages (as SVG) for the PDF.
import { type Result, type SweepRow } from '../core/cycle';
import type { Cell, Sheet } from './export';
import { pointNumbers, orderedIds, ptKey, edKey } from './points';
import { t, num, getLang } from './i18n';

export interface ReportData {
  inputs: [string, Cell, string][];           // label, value, unit
  r: Result; opt: { p: number; EER: number; COPt: number; by: 'EER' | 'COPt' } | null; sweep: SweepRow[]; T0: number;
  pipes?: Cell[][];                           // pipe sizing table
  cb?: Cell[][];                              // compressor branches and headers
  win?: { inputs: [string, Cell, string][]; stages: Cell[][] | null; pipes: Cell[][] };   // winter check
  cmp?: { head: string[]; rows: (string | number)[][]; charts: { cap: string; ok: boolean; svg: string }[] };   // compressor models
  svg: { scheme: string; pipes?: string; ph: string; ts: string; gc: string; pres: string; flow: string };
  css: string;                                // chart and scheme rules of the page stylesheet
  notes?: string[];                           // warnings of the cycle, the pipework, the optimum and the winter check
}
const L = (uk: string, en: string) => (getLang() === 'uk' ? uk : en);

function results(d: ReportData): [string, number, string][] {
  const r = d.r, kW = t('u.kW'), rows: [string, number, string][] = [
    [t('k.EER'), r.EER, ''], [t('k.COPh'), r.COPh, ''], [t('k.COPt'), r.COPt, ''],
    [t('k.Q0'), r.Q0tot / 1e3, kW], [`${t('k.Q0')}: ${t(r.lt2 ? 'ks.q0lt1' : 'r.lt')}`, r.Q0 / 1e3, kW], ...(r.lt2 ? [[t('k.Q0LT2'), r.Q0LT2 / 1e3, kW], [t('k.N4'), r.W4 / 1e3, kW]] as [string, number, string][] : []),
    ...(r.two ? [[`${t('k.Q0')}: ${t(r.mt2 ? 'ks.q0mt1' : 'r.mt')}`, r.Q0MT / 1e3, kW]] as [string, number, string][] : []), ...(r.mt2 ? [[t('k.Q0MT2'), r.Q0MT2 / 1e3, kW], [t('k.N5'), r.W5 / 1e3, kW]] as [string, number, string][] : []),
    ...(r.Qsc > 0 ? [[t('e.SC'), r.Qsc / 1e3, kW]] as [string, number, string][] : []), ...(r.ac.on ? [[`${t('k.Q0')}: ${t('s.ac')}`, r.Qac / 1e3, kW], [`${t('p.gcw')}, ${t('s.ac')}`, r.ac.mw * 3600, t('u.kgh')]] as [string, number, string][] : []),
    [t('k.Qgc'), (r.Qgc + (r.ic.air ? 0 : r.Qic)) / 1e3, kW], [t('k.N'), r.W / 1e3, kW],
    ...r.pu.flatMap((q, k) => (q ? [[`${t('s.pu' + (k + 1))}: ${t('p.circ')}`, q.mc * 3600, t('u.kgh')], [`${t('s.pu' + (k + 1))}: N`, q.W / 1e3, kW]] : [])) as [string, number, string][],
    [r.two ? t('p.cmlp') : t('p.cm'), r.W1 / 1e3, kW], ...(r.two ? [[t('p.cmhp'), r.W2 / 1e3, kW]] as [string, number, string][] : []), ...(r.par ? [[t('p.cmp'), r.W3 / 1e3, kW]] as [string, number, string][] : []),
    [t('s.gc1'), r.st[0].Q / 1e3, kW], [t('s.gc2'), r.st[1].Q / 1e3, kW], [t('s.gc3'), r.st[2].Q / 1e3, kW], [t('e.GC4'), r.Qair / 1e3, kW], [t('r.qloss'), r.Qloss / 1e3, kW], ...(r.two ? [[t('p.icq'), r.Qic / 1e3, kW]] as [string, number, string][] : []),
    ...(r.msc.on ? [[t('p.msc'), r.msc.Q / 1e3, kW], [`${t('p.msc')}: ${t('p.mscm')}`, r.msc.m * 3600, t('u.kgh')], ...(r.msc.act ? [[`${t('p.msc')}: ${t('s.sh')}`, r.msc.SH, 'K']] : [])] as [string, number, string][] : []),
    [t('p.ihx1'), r.Qx / 1e3, kW], ...(r.ihx2 ? [[t('p.ihx2'), r.Qx2 / 1e3, kW]] as [string, number, string][] : []),
    [`${t('p.gcw')}, ${t('s.gc1')}`, r.st[0].mw * 3600, t('u.kgh')], [`${t('p.gcw')}, ${t('s.gc2')}`, r.st[1].mw * 3600, t('u.kgh')], [`${t('p.gcw')}, ${t('s.gc3')}`, r.st[2].mw * 3600, t('u.kgh')],
    ...(r.two && !r.ic.air ? [[`${t('p.gcw')}, ${t('s.ic')}`, r.ic.mw * 3600, t('u.kgh')]] as [string, number, string][] : []),
    [`${t('c.pinch')}, ${t('s.gc1')}`, r.st[0].dT, 'K'], [`${t('c.pinch')}, ${t('s.gc2')}`, r.st[1].dT, 'K'], [`${t('c.pinch')}, ${t('s.gc3')}`, r.st[2].dT, 'K'],
    [t('k.t2'), r.T2max, '°C'], [t('k.x'), r.x, ''], [t('k.ex'), r.etaEx, ''],
    [`p ${t('r.pd')}`, r.pD / 1e5, t('u.bar')], [`p ${t('r.ps')}`, r.pS / 1e5, t('u.bar')], ...(r.two ? [[t('r.pmid'), r.pmid / 1e5, t('u.bar')], [t('p.shhp'), r.shHP, 'K']] as [string, number, string][] : []),
    ...(r.two && r.inj.on ? [[`${t('p.inj')}, ${t('u.kgh')}`, r.inj.m * 3600, t('u.kgh')], [`${t('p.inj')}: ${t('r.t2')}`, r.inj.T2, '°C']] as [string, number, string][] : []),
    [t('p.vol'), r.Vact, t('u.m3h')], ...(r.two ? [[t('p.volhp'), r.VactHP, t('u.m3h')]] as [string, number, string][] : []), ...(r.par ? [[t('p.volp'), r.VactP, t('u.m3h')]] as [string, number, string][] : []),
    [t('p.flow.m'), r.m * 3600, t('u.kgh')], [t('p.flow.e'), r.me * 3600, t('u.kgh')], ...(r.lt2 ? [[t('p.flow.lt2'), r.me2 * 3600, t('u.kgh')]] as [string, number, string][] : []),
    ...(r.two ? [[t('p.flow.mt'), r.mMT1 * 3600, t('u.kgh')], ...(r.mt2 ? [[t('p.flow.mt2'), r.mMT2 * 3600, t('u.kgh')]] : []), [t('p.flow.hp'), r.mHP * 3600, t('u.kgh')]] as [string, number, string][] : []), [t('p.flow.f'), r.mf * 3600, t('u.kgh')], ...(r.par ? [[t('p.cmp'), r.mP * 3600, t('u.kgh')]] as [string, number, string][] : []),
  ];
  if (d.opt) { const l = t(d.opt.by === 'COPt' ? 'r.optcop' : 'r.opteer'); rows.push([`${l}, ${t('ax.pgc')}`, d.opt.p, ''], [`${l}, EER`, d.opt.EER, ''], [`${l}, COP`, d.opt.COPt, '']); }
  return rows;
}
function points(d: ReportData): Cell[][] {
  const rows: Cell[][] = [[t('p.point'), `p, ${t('u.bar')}`, 'T, °C', `h, ${L('кДж/кг', 'kJ/kg')}`, `s, ${L('кДж/(кг·К)', 'kJ/(kg·K)')}`, t('p.state')]];
  const pn = pointNumbers(d.r);
  for (const id of orderedIds(d.r)) { const q = d.r.pt[id]; if (q) rows.push([pn[id] ?? id, q.p / 1e5, q.T, q.h / 1e3, q.s / 1e3, t(ptKey(d.r, id))]); }
  return rows;
}
function exergy(d: ReportData): Cell[][] {
  const r = d.r, rows: Cell[][] = [[L('Елемент', 'Component'), `${L('Деструкція ексергії', 'Exergy destruction')}, ${t('u.kW')}`, `${t('e.share')}, %`]];
  for (const k of r.edKeys) rows.push([t(edKey(d.r, k)), r.ED[k] / 1e3, r.ED[k] / r.EDtot * 100]);
  rows.push([t('e.loss'), r.EDtot / 1e3, 100], [`${t('e.fuel')}: ${t(r.Wp > 0 ? 'e.fuel.np' : 'e.fuel.n')}`, r.W / 1e3, null], [`${t('e.prod')}: ${t('e.cold')}`, r.Ecold / 1e3, null], [`${t('e.prod')}: ${t('e.wat')}`, r.Ewat / 1e3, null], [t('k.ex'), r.etaEx, null], [`T₀, °C`, d.T0, null]);
  return rows;
}

/** workbook: tables only */
export function sheets(d: ReportData): Sheet[] {
  const r = d.r, out: Sheet[] = [
    { name: L('Вхідні дані', 'Inputs'), rows: [[L('Параметр', 'Parameter'), L('Значення', 'Value'), L('Одиниця', 'Unit')], ...d.inputs] },
    { name: L('Показники', 'Results'), rows: [[L('Показник', 'Quantity'), L('Значення', 'Value'), L('Одиниця', 'Unit')], ...results(d)] },
    { name: t('t.pts'), rows: points(d) },
    { name: t('t.ex'), rows: exergy(d) },
    { name: t('t.gc'), rows: [[t('ax.q'), 'T CO₂, °C'], ...r.prof.q.map((q, i) => [q, r.prof.T[i]])] },
    { name: t('t.pres'), rows: [[t('ax.pgc'), 'EER', t('k.COPt'), t('k.ex'), 'T2, °C', `${t('k.Qgc')}, ${t('u.kW')}`], ...d.sweep.map(s => [s.p, s.EER, s.COPt, s.etaEx, s.T2, s.Qgc / 1e3])] },
  ];
  if (d.notes?.length) out.splice(2, 0, { name: L('Зауваження', 'Notes'), rows: [[L('Зауваження', 'Notes')], ...d.notes.map(n => [n])] });
  if (d.pipes) out.push({ name: t('t.pipes'), rows: d.pipes });
  if (d.cb) out.push({ name: t('cb.title'), rows: d.cb });
  if (d.cmp) out.push({ name: t('t.cmp'), rows: [d.cmp.head, ...d.cmp.rows] });
  if (d.win) out.push({ name: t('t.win'), rows: [[L('Параметр', 'Parameter'), L('Значення', 'Value'), L('Одиниця', 'Unit')], ...d.win.inputs, [], ...(d.win.stages ? [...d.win.stages, []] : []), ...d.win.pipes] });
  return out;
}

// ---------- PDF pages
const PW = 794, PH = 1123, MX = 40, ROW = 17;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const txt = (x: number, y: number, s: string, cls = 'rc', anchor = 'start') => `<text class="${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${esc(s)}</text>`;
function table(x: number, y: number, widths: number[], rows: string[][], right: boolean[], header = true): { svg: string; h: number } {
  const W = widths.reduce((a, b) => a + b, 0); let s = '', yy = y;
  rows.forEach((row, ri) => {
    let xx = x;
    row.forEach((c, ci) => {
      // a row with only its first cell filled is a section title: bold
      const title = ri > 0 && ci === 0 && c !== '' && row.slice(1).every(v => v === '');
      let t1 = txt(right[ci] ? xx + widths[ci] - 6 : xx + 4, yy + 12, c, (ri === 0 && header) || title ? 'rb' : right[ci] ? 'rn' : 'rc', right[ci] ? 'end' : 'start');
      // a label longer than its column is squeezed to fit instead of running into the next one
      // (a label whose value and unit cells are empty may use the whole row)
      const room = (ci === 0 && row.slice(1).every(v => v === '') ? W : widths[ci]) - 10;
      if (c.length * 4.9 > room) t1 = t1.replace('<text ', `<text style="font-size:${(10.5 * room / (c.length * 4.9)).toFixed(2)}px" `);
      s += t1; xx += widths[ci];
    });
    yy += ROW;
    s += `<line class="${ri === 0 && header ? 'rl2' : 'rl'}" x1="${x}" x2="${x + W}" y1="${yy}" y2="${yy}"/>`;
  });
  return { svg: s, h: yy - y };
}
function embed(svg: string, x: number, y: number, w: number): { svg: string; h: number } {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg), h = m ? w * +m[2] / +m[1] : w * 0.6;
  return { svg: svg.replace('<svg ', `<svg x="${x}" y="${y}" width="${w}" height="${h}" `), h };
}
function wrap(s: string, max: number): string[] {
  const out: string[] = []; let line = '';
  for (const w of s.split(' ')) { if ((line + ' ' + w).length > max && line) { out.push(line); line = w; } else line = line ? line + ' ' + w : w; }
  if (line) out.push(line);
  return out;
}
const f = (v: Cell, n: number) => (typeof v === 'number' ? num(v, n) : v === null ? '' : String(v));

/** A4 pages of the report as standalone SVG documents; the schemes (main and with the tube sizes) and the pipe table
 *  on landscape pages */
export function pages(d: ReportData): string[] {
  const r = d.r, body: string[] = [], W = PW - 2 * MX, land = new Set<number>();
  // a scheme on a landscape page: as large as the page allows, centred
  const head = (y: number, s: string) => txt(MX, y, s, 'rh');
  const LW = PH - 2 * MX, LH = PW - 90 - 50;
  const landScheme = (svg: string, title: string) => {
    const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg), ratio = m ? +m[1] / +m[2] : 1.5, w = Math.min(LW, LH * ratio);
    land.add(body.length); body.push(head(80, title) + embed(svg, MX + (LW - w) / 2, 92, w).svg);
  };
  // pages 1…: inputs and results side by side, continued on further pages when long
  const PER = Math.floor((PH - 60 - 92) / ROW) - 1;              // data rows of a full portrait page
  const cont = (s: string, k: number) => k ? `${s} (${L('продовження', 'continued')})` : s;
  let lastY = 0;                                                 // bottom of the tables on the last inputs / results page
  {
    const hi = [L('Параметр', 'Parameter'), L('Значення', 'Value'), L('Одиниця', 'Unit')], hr = [L('Показник', 'Quantity'), L('Значення', 'Value'), L('Одиниця', 'Unit')];
    const ri = d.inputs.map(x => [x[0], f(x[1], 2), x[2]]), rr = results(d).map(x => [x[0], f(x[1], x[2] === '' || x[2] === t('u.kW') ? 3 : 2), x[2]]);
    for (let k = 0; k * PER < Math.max(ri.length, rr.length); k++) {
      const a = ri.slice(k * PER, (k + 1) * PER), b = rr.slice(k * PER, (k + 1) * PER);
      lastY = 92 + (Math.max(a.length, b.length) + 1) * ROW;
      let pg = '';
      if (a.length) pg += head(80, cont(L('Вхідні дані', 'Inputs'), k)) + table(MX, 92, [298, 62, 44], [hi, ...a], [false, true, false]).svg;
      if (b.length) pg += txt(MX + 414, 80, cont(L('Показники', 'Results'), k), 'rh') + table(MX + 414, 92, [190, 64, 46], [hr, ...b], [false, true, false]).svg;
      body.push(pg);
    }
  }
  // the warnings, wrapped to the page width
  if (d.notes?.length) {
    const wrap = (s: string, n = 118) => { const out: string[] = []; let cur = ''; for (const w of s.split(' ')) { if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out; };
    // below the tables of the last inputs / results page when they fit there, otherwise on a page of their own
    const need = d.notes.reduce((h, n) => h + wrap(n).length * 15 + 5, 0) + 24;
    let pg: string, y: number;
    if (lastY + 30 + need < PH - 60) { pg = body.pop()! + head(lastY + 30, L('Зауваження', 'Notes')); y = lastY + 54; }
    else { pg = head(80, L('Зауваження', 'Notes')); y = 104; }
    for (const n of d.notes) {
      const ls = wrap(n);
      if (y + ls.length * 15 > PH - 60) { body.push(pg); pg = head(80, cont(L('Зауваження', 'Notes'), 1)); y = 104; }
      ls.forEach((l, k) => { pg += txt(MX + (k ? 12 : 0), y, (k ? '' : '• ') + l, 'rw'); y += 15; }); y += 5;
    }
    body.push(pg);
  }
  // landscape: the scheme, the scheme with the tube sizes, the pipe table
  landScheme(d.svg.scheme, t('t.scheme'));
  if (d.svg.pipes) landScheme(d.svg.pipes, `${t('t.scheme')}: ${t('t.pipes')}`);
  if (d.pipes && d.pipes.length > 1) {
    const dec = [0, 2, 0, 1, 1, 1, 2, 0, 1, 0, 0, 0, 1, 2, 3, 2], wd = [214, 48, 36, 48, 50, 60, 56, 34, 76, 52, 106, 60, 48, 44, 50, 61];
    const rows = d.pipes.map((row, i) => (i === 0 ? row.map(c => String(c ?? '')) : row.map((c, k) => f(c, dec[k] ?? 2))));
    const per = Math.floor((PW - 92 - 60) / ROW) - 1;
    for (let i = 1, k = 0; i < rows.length; i += per, k++) {
      const tb = table(MX, 92, wd, [rows[0], ...rows.slice(i, i + per)], rows[0].map((_, k) => k > 0 && k !== 8 && k !== 9 && k !== 10));
      land.add(body.length); body.push(head(80, cont(t('t.pipes'), k)) + tb.svg);
    }
  }
  // landscape: compressor branches and headers (split over pages when long)
  if (d.cb && d.cb.length > 1) {
    const dec = [0, 2, 0, 1, 1, 1, 0, 0, 0, 2, 2, 2, 3, 2, 0], wd = [240, 44, 40, 40, 64, 34, 52, 54, 104, 44, 42, 58, 46, 56, 112];
    const all = d.cb.slice(1).map(row => row.map((c, k) => f(c, dec[k] ?? 2))), hd = d.cb[0].map(c => String(c ?? ''));
    const per = Math.floor((PW - 92 - 60) / ROW) - 2;
    for (let i = 0; i < all.length; i += per) {
      const tb = table(MX, 92, wd, [hd, ...all.slice(i, i + per)], hd.map((_, k) => k > 0 && k !== 7 && k !== 8 && k !== 14));
      land.add(body.length); body.push(head(80, cont(t('cb.title'), i ? 1 : 0)) + tb.svg);
    }
  }
  // landscape: compressor models (table and the application limits with the operating points)
  if (d.cmp) {
    const dec = [0, 0, 0, 0, 0, 0, 0, 3, 2, 0, 0], wd = [140, 96, 90, 110, 120, 104, 118, 50, 60, 50, 105];
    const rows = [d.cmp.head, ...d.cmp.rows.map(row => row.map((c, k) => f(c as Cell, dec[k] ?? 2)))];
    const tb = table(MX, 92, wd, rows, rows[0].map((_, k) => [3, 4, 5, 7, 8, 9].includes(k)));
    let page = head(80, t('t.cmp')) + tb.svg, y = 92 + tb.h + 30;
    const cw = (LW - 2 * 16) / 3;
    const rowH = cw * 270 / 440;
    d.cmp.charts.forEach((c, n) => {
      const col = n % 3;
      if (col === 0 && n > 0) y += rowH + 30;
      if (col === 0 && y + 16 + rowH > PW - 50) { land.add(body.length); body.push(page); page = head(80, t('t.cmp')); y = 92; }
      page += txt(MX + col * (cw + 16), y + 8, c.cap + (c.ok ? '' : ' — ' + t('cm.outenv')), 'rh') + embed(c.svg, MX + col * (cw + 16), y + 16, cw).svg;
    });
    land.add(body.length); body.push(page);
  }
  // landscape: winter check (settings, compressors, gas lines)
  if (d.win) {
    const wv = d.win, BOT = PW - 50;
    let page = head(80, t('t.win')), y = 92;
    const put = (title: string, wd: number[], rows: string[][], right: boolean[]) => {
      if (title && y + 30 + ROW * rows.length > BOT) { land.add(body.length); body.push(page); page = head(80, cont(t('t.win'), 1)); y = 92; }
      if (title) { page += txt(MX, y + 18, title, 'rh'); y += 28; }
      const tb = table(MX, y, wd, rows, right); page += tb.svg; y += tb.h + 14;
    };
    put('', [330, 80, 60], [[L('Параметр', 'Parameter'), L('Значення', 'Value'), L('Одиниця', 'Unit')], ...wv.inputs.map(x => [x[0], f(x[1], 2), x[2]])], [false, true, false]);
    if (wv.stages) put(t('w.cmp'), [96, 180, 58, 124, 58, 58, 104, 40, 325], wv.stages.map((row, i) => row.map(c => i === 0 ? String(c ?? '') : f(c, 1))), [false, false, true, false, true, true, false, true, false]);
    put(t('w.pipes'), [300, 230, 110, 110, 110, 183], wv.pipes.map((row, i) => row.map(c => i === 0 ? String(c ?? '') : f(c, 2))), [false, false, true, true, true, false]);
    land.add(body.length); body.push(page);
  }
  // page 2: diagrams
  { const a = embed(d.svg.ph, MX, 90, W), b = embed(d.svg.ts, MX, 90 + a.h + 44, W); body.push(head(80, t('t.ph')) + a.svg + head(90 + a.h + 34, t('t.ts')) + b.svg); }
  // cycle points (continued on further pages when long), exergy destruction with its bars, the exergy flow diagram;
  // every block starts on a new page when it does not fit under the previous one
  {
    const BOT = PH - 60, p = points(d), ph = p[0].map(String);
    const pr = p.slice(1).map(row => [f(row[0], 0), f(row[1], 2), f(row[2], 1), f(row[3], 1), f(row[4], 4), f(row[5], 0)]);
    let pg = '', y = 92;
    for (let k = 0; k * PER < pr.length; k++) {
      if (k) { body.push(pg); pg = ''; }
      const a = table(MX, 92, [44, 66, 64, 76, 84, 380], [ph, ...pr.slice(k * PER, (k + 1) * PER)], [false, true, true, true, true, false]);
      pg += head(80, cont(t('t.pts'), k)) + a.svg; y = 92 + a.h;
    }
    const x = exergy(d), xr = x.map((row, i) => i === 0 ? row.map(String) : [f(row[0], 0), f(row[1], row[0] === t('k.ex') ? 3 : 2), f(row[2], 1)]);
    let ey = y + 40;
    if (ey + 12 + ROW * xr.length > BOT) { body.push(pg); pg = ''; ey = 80; }
    const b = table(MX, ey + 12, [330, 130, 110], xr, [false, true, true]);
    const max = Math.max(...d.r.edKeys.map(k => r.ED[k])); let bars = '';
    d.r.edKeys.forEach((k, i) => { bars += `<rect x="${MX + 590}" y="${ey + 12 + ROW * (i + 1) + 4}" width="${Math.max(1, 120 * r.ED[k] / max)}" height="9" fill="#c2410c"/>`; });
    pg += head(ey, t('e.title')) + b.svg + bars;
    const fy = ey + 12 + b.h + 40, fl = embed(d.svg.flow, MX, fy + 6, W);
    if (fy + 6 + fl.h < BOT) body.push(pg + head(fy, t('fl.title')) + fl.svg);
    else { body.push(pg); body.push(head(80, t('fl.title')) + embed(d.svg.flow, MX, 96, W).svg); }
  }
  // page 4: gas cooler and pressure
  { const a = embed(d.svg.gc, MX, 90, W), b = embed(d.svg.pres, MX, 90 + a.h + 44, W); body.push(head(80, t('t.gc')) + a.svg + head(90 + a.h + 34, `${t('t.pres')}: EER`) + b.svg); }
  const css = `.rpt{--bg:#ffffff;--panel:#ffffff;--panel2:#f7f9fa;--ink:#16212b;--muted:#5a6978;--line:#d3dae1;--iso:#c3ccd5;--accent:#0d6b88;--hp:#c2410c;--mp:#a8690a;--lp:#1d6cb3;--wat:#26794a;--src:#7453b6;--warn:#9a5b06;--mt:#a2329b;--mt2:#5b3fd6;--lp2:#0a8a8a;--okc:#26794a;--envfill:#e6f0f4;--sans:Arial,'Segoe UI','DejaVu Sans',sans-serif}`
    + d.css + `.rt{font:600 17px var(--sans);fill:var(--ink)}.rs{font:11px var(--sans);fill:var(--muted)}.rw{font:11px var(--sans);fill:var(--warn)}.rh{font:600 13px var(--sans);fill:var(--ink)}.rc{font:10.5px var(--sans);fill:var(--ink)}.rb{font:600 10.5px var(--sans);fill:var(--ink)}.rn{font:10.5px var(--sans);fill:var(--ink)}.rl{stroke:var(--line);stroke-width:.7}.rl2{stroke:var(--muted);stroke-width:1}`;
  const date = new Date().toLocaleString(getLang() === 'uk' ? 'uk-UA' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
  return body.map((b, i) => {
    const w = land.has(i) ? PH : PW, h = land.has(i) ? PW : PH;
    return `<svg xmlns="http://www.w3.org/2000/svg" class="rpt" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><style>${css}</style><rect width="${w}" height="${h}" fill="#ffffff"/>`
      + txt(MX, 44, 'CO₂ calculation tool', 'rt') + txt(MX + 172, 44, t('app.sub'), 'rs') + txt(w - MX, 44, date, 'rs', 'end') + `<line class="rl2" x1="${MX}" x2="${w - MX}" y1="54" y2="54"/>`
      + b + txt(w - MX, h - 30, `${i + 1} / ${body.length}`, 'rs', 'end') + '</svg>';
  });
}
