// "Winter" tab: check of the selected compressor sets and the gas lines at a winter operating point set by hand.
import { solve, type Inputs, type Result } from '../core/cycle';
import { winOp, toGc, winPlo, winT3, winInputs, WIN_PAR_MIN, type WinRes, type WinOp, type WinFlag } from '../core/winter';
import type { StageKey } from '../core/comp';
import { winPipes, type PipeState, type WinPipe } from './pipes';
import { stageName, warnText } from './cmp';
import { t, num } from './i18n';
import { info } from './info';
import { esc } from './plot';
import type { Cell } from './export';

const isTwo = (i: Inputs) => i.sys === 's2' || i.sys === 's2p';
/** the winter settings shown in the tab: key, label, unit, range, step */
export const WIN_FIELDS = (i: Inputs): [keyof Inputs, string, string, number, number, number][] => [
  ...(isTwo(i) && !i.noMT ? [['wMT', 'w.mt', '%', 5, 100, 5]] as [keyof Inputs, string, string, number, number, number][] : []),
  ['wLT', isTwo(i) ? 'w.lt' : 'w.load', '%', 5, 100, 5],
  ['wT3', i.gc4 === 'off' ? 'w.t3w' : 'w.t3', '°C', -25, 30, 1],
  ['wPrec', 'w.prec', 'bar', 15, 70, 0.5],
  ['wPmin', 'w.pmin', 'bar', 30, 120, 1],
];
export const winRange = (k: string): [number, number] => ({ wMT: [5, 100], wLT: [5, 100], wT3: [-25, 30], wPrec: [15, 70], wPmin: [30, 120] } as Record<string, [number, number]>)[k] ?? [-1e9, 1e9];

export interface WinCheck { ops: { d: WinOp | null; w: WinOp }[]; pipes: WinPipe[]; issues: number }
/** the stages at the design point and in winter, the gas lines; issues - the number of warnings */
export function winCheck(i: Inputs, r: Result, w: WinRes, ps: PipeState): WinCheck {
  const ops: { d: WinOp | null; w: WinOp }[] = w.r.cmp.map(e => {
    const d = r.cmp.find(x => x.key === e.key);
    return { d: d ? winOp(d, i.fMin, i.fMax, toGc(r, d.key)) : null, w: winOp(e, i.fMin, i.fMax, toGc(w.r, e.key)) };
  });
  // the parallel compressor replaced by the bypass: its row shows how it would have to run
  if (w.byp && w.par) { const d = r.cmp.find(x => x.key === 'PAR'); ops.push({ d: d ? winOp(d, i.fMin, i.fMax, toGc(r, 'PAR')) : null, w: w.par }); }
  const pipes = winPipes(r, w.r, ps);
  // with the bypass the parallel compressor standing still is the planned winter mode, not an issue
  const issues = ops.reduce((s, o) => s + (w.byp && o.w.key === 'PAR' ? 0 : o.w.flags.filter(f => f !== 'ok' && f !== 'stop').length), 0) + pipes.filter(p => p.low).length;
  return { ops, pipes, issues };
}

const hz = () => t('u.hz');
/** how a stage runs: start / stop units at 50 Hz, converter units and their frequency */
function opText(o: WinOp | null, fMin: number): string {
  if (!o || o.flags.includes('nodata')) return '—';
  if (o.flags.includes('stop')) return t('w.f.stop');
  const s: string[] = [];
  if (o.fix) s.push(`${o.fix} × 50 ${hz()}` + (isFinite(o.load) && o.load < 1 - 1e-6 ? ` (${t('w.last')} ${num(o.load * 100, 0)} %)` : ''));
  if (o.nv) s.push(isFinite(o.fNeed) ? `${o.nv} × ${num(o.fNeed, 1)} ${hz()} < ${num(fMin, 0)}` : `${o.nv} × ${num(o.f, 1)} ${hz()}`);
  return s.join(' + ') || '—';
}
const FLAG_CLS: Record<WinFlag, string> = { ok: 'okx', stop: 'mut', cyc: 'warnx', env: 'bad', t2low: 'warnx', over: 'bad', nodata: 'mut' };
function flagsText(k: StageKey, o: WinOp, html: boolean): string {
  const l = o.flags.map(f => html ? `<span class="${FLAG_CLS[f]}">${esc(t('w.f.' + f))}</span>` : t('w.f.' + f));
  // the parallel compressor that cannot run: the flash gas goes through the bypass valve
  if (k === 'PAR' && (o.flags.includes('cyc') || o.flags.includes('env'))) l.push(html ? `<span class="mut">${esc(t('w.byp'))}</span>` : t('w.byp'));
  return l.join(html ? '<br>' : '; ');
}
const kgh = (m: number) => (isFinite(m) ? m * 3600 : NaN);

/** tables for the report: winter settings, stages, gas lines */
export function winTables(i: Inputs, r: Result, w: WinRes, c: WinCheck): { inputs: [string, Cell, string][]; stages: Cell[][] | null; pipes: Cell[][] } {
  const inputs: [string, Cell, string][] = WIN_FIELDS(i).map(([k, l, u]) => [t(l), i[k] as number, u === 'bar' ? t('u.bar') : u]);
  inputs.push([t('w.pgc'), w.p, t('u.bar')], [t('w.eer'), w.r.EER, ''], [t('w.q0'), w.r.Q0tot / 1e3, t('u.kW')]);
  const stages = c.ops.length ? [STAGE_HEAD(), ...c.ops.map(o => [stageName(i, o.w.key), setText(i, o.w.key), kgh(o.d?.mreq ?? NaN), opText(o.d, i.fMin), kgh(o.w.mreq), kgh(o.w.mmin), opText(o.w, i.fMin), isFinite(o.w.T2) ? o.w.T2 : '', flagsText(o.w.key, o.w, false)] as Cell[])] : null;
  const pipes = [PIPE_HEAD(), ...c.pipes.map(p => [p.label, p.tube, p.v, p.mw > 0 ? p.vw : '', p.vmin, t(p.riser ? 'w.yes' : 'w.no'), pipeState(p)] as Cell[])];
  return { inputs, stages, pipes };
}
const setText = (i: Inputs, k: StageKey) => (i.cmp[k] ?? []).filter(x => x.nf > 0 || x.nv > 0).map(x => `${x.nf + x.nv}×${x.model}` + (x.nv ? ` (${x.nv} ${t('cm.vfd')})` : '')).join(', ');
const STAGE_HEAD = () => [t('cm.stage'), t('w.set'), `G ${t('w.des')}, ${t('u.kgh')}`, t('w.opd'), `G ${t('w.win')}, ${t('u.kgh')}`, `G ${t('w.min')}, ${t('u.kgh')}`, t('w.opw'), 't₂, °C', t('w.state')];
const PIPE_HEAD = () => [t('pp.line'), t('pp.tube'), `v ${t('w.des')}, ${t('u.ms')}`, `v ${t('w.win')}, ${t('u.ms')}`, `v ${t('w.oil')}, ${t('u.ms')}`, t('w.riser'), t('w.state')];
/** state of a gas line in winter: not running, oil carried up the riser or not, no riser to check */
const pipeState = (p: WinPipe) => t(!(p.mw > 0) ? 'w.f.stop' : !p.riser ? 'w.f.flat' : p.low ? 'w.f.low' : 'w.f.ok');

export function tabWin(i: Inputs, r: Result, w: WinRes | null, c: WinCheck | null, pending: boolean): string {
  const set = `<div class="serc">` + WIN_FIELDS(i).map(([k, l, u, lo, hi, step]) =>
    `<label>${t(l)}, ${u === 'bar' ? t('u.bar') : u}<input type="number" data-win="${k}" value="${i[k]}" min="${lo}" max="${hi}" step="${step}"></label>`).join('') + '</div>';
  if (pending) return set + `<p class="msg">${t('x.calc')}</p>`;
  if (!w) {
    // why: the error of the winter inputs at the lowest allowed gas-cooler pressure
    const e = solve({ ...winInputs(i), pgc: winPlo(i) }).err;
    return set + `<p class="msg">${t('w.nores')}${e ? ' ' + esc(t(e)) : ''}</p>`;
  }
  if (!w.r.ok || !c) return set + `<p class="msg">${esc(t(w.r.err ?? 'w.nores'))}</p>`;
  const chip = (l: string, a: string, b: string) => `<div class="wchip"><span>${esc(l)}</span><b>${a} → ${b}</b></div>`;
  let s = set + `<div class="wchips">`
    + chip(t('w.pgc') + ', ' + t('u.bar'), num(i.pgc, 1), num(w.p, 1))
    + chip(t('w.prec') + ', ' + t('u.bar'), num(i.prec, 1), num(i.wPrec, 1))
    + chip('EER', num(r.EER, 2), num(w.r.EER, 2))
    + chip(t('w.q0') + ', ' + t('u.kW'), num(r.Q0tot / 1e3, 1), num(w.r.Q0tot / 1e3, 1))
    + `<div class="wchip ${c.issues ? 'wbad' : 'wok'}"><span>${t('w.state')}</span><b>${c.issues ? `⚠ ${c.issues} ${t('w.issues')}` : '✓ ' + t('w.f.ok')}</b></div></div>`;
  s += `<h3>${t('w.cmp')}${info(t('w.note').replace('{p}', num(winPlo(i), 1)))}</h3>`;
  if (i.cmpSrc === 'eta' || !c.ops.length) s += `<p class="foot">${t('w.nocmp')}</p>`;
  else {
    const num1 = (v: number) => (isFinite(v) ? num(v, 1) : '—');
    s += `<div class="tw"><table class="pts wint"><thead><tr>${STAGE_HEAD().map((h, n) => `<th${[2, 4, 5, 7].includes(n) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>`
      + c.ops.map(o => `<tr><th scope="row">${esc(stageName(i, o.w.key))}</th><td>${esc(setText(i, o.w.key))}</td><td class="n">${num1(kgh(o.d?.mreq ?? NaN))}</td><td>${esc(opText(o.d, i.fMin))}</td>`
        + `<td class="n">${num1(kgh(o.w.mreq))}</td><td class="n">${num1(kgh(o.w.mmin))}</td><td>${esc(opText(o.w, i.fMin))}</td><td class="n">${num1(o.w.T2)}</td><td>${flagsText(o.w.key, o.w, true)}</td></tr>`).join('')
      + `</tbody></table></div>`;
  }
  if (w.byp) s += `<p class="foot">${t(i.cmpSrc === 'eta' ? 'w.bypeta' : 'w.bypnote').replace('{s}', num(WIN_PAR_MIN * 100, 0))}${i.sys === 's2p' && i.lpTo === 'par' && !i.noMT ? ' ' + t('w.byplp') : ''}</p>`;
  s += `<h3 class="mt">${t('w.pipes')}${info(t('w.risernote'))}</h3><div class="tw"><table class="pts wint"><thead><tr>${PIPE_HEAD().map((h, n) => `<th${n >= 2 && n <= 4 ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>`
    + c.pipes.map(p => `<tr><th scope="row">${esc(p.label)}</th><td>${esc(p.tube)}</td><td class="n">${num(p.v, 2)}</td><td class="n">${p.mw > 0 ? num(p.vw, 2) : '—'}</td><td class="n">${num(p.vmin, 2)}</td>`
      + `<td><input type="checkbox" data-riser="${p.key}"${p.riser ? ' checked' : ''} aria-label="${esc(t('w.riser'))}"></td>`
      + `<td><span class="${!(p.mw > 0) || !p.riser ? 'mut' : p.low ? 'warnx' : 'okx'}">${pipeState(p)}</span></td></tr>`).join('')
    + `</tbody></table></div>`;
  if (winT3(i) > i.wT3 + 1e-9) s += `<p class="foot">${t('w.t3lim').replace('{t}', num(winT3(i), 1))}</p>`;
  const warn = w.r.warn.filter(x => !x.startsWith('cw.'));
  if (warn.length) s += `<p class="foot">${t('w.cyc')}: ${warn.map(x => esc(warnText(i, x))).join(' ')}</p>`;
  return s;
}
