// Application shell: parameters on the left, readings, tabs. The calculation starts with the button and runs in a worker
// on the graphics card; the page shows its progress. The same script runs as the page and as the worker.
import { DEFAULTS, faults, kOf, pipesOf, sizeOf, type Inputs, type Pipe, type Win } from '../core/geom';
import { BYTES } from '../core/gpu';
import { SPONGE } from '../core/lattice';
import type { Result } from '../core/post';
import { Cloud, Tracers, legendHtml, paint, scaleOf, schemeSvg, type Plane, type Qty } from './draw';
import { L, num, setLang, t, type Lang } from './i18n';
import { methTab } from './meth';
import { esc, plot, plotSize, type Curve } from './plot';
import { workerMain, type Ask, type DevInfo, type Meta, type Tell, type View } from './worker';

declare const __APP_VERSION__: string;
type Theme = 'auto' | 'light' | 'dark';
type Tab = 'scheme' | 'flow' | 'd3' | 'prof' | 'conv' | 'cmp' | 'meth';
const TABS: Tab[] = ['scheme', 'flow', 'd3', 'prof', 'conv', 'cmp', 'meth'];
interface Run { n: number; inp: Inputs; res: Result; meta: Meta }
interface State {
  inp: Inputs; cpu: 'no' | 'yes'; lang: Lang; theme: Theme; tab: Tab; open: Record<string, boolean>;
  runs: Run[]; count: number; speed: Record<string, number>; q: Qty; mean: boolean; motion: boolean; pos: { x: number; y: number; z: number };
}
const KEY = 'cfd-calculation-tool';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const calm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** inputs from a file or an earlier version: known fields of the right type only */
function clean(o: unknown): Inputs {
  const i = clone(DEFAULTS) as unknown as Record<string, unknown>, s = (o ?? {}) as Record<string, unknown>;
  const rows = (v: unknown, keys: string[]) => (Array.isArray(v) ? v.slice(0, 12).map(r => Object.fromEntries(keys.map(k => [k, Number((r as Record<string, unknown>)?.[k]) || 0]))) : []);
  for (const k of Object.keys(i)) {
    if (k === 'wins') { if (Array.isArray(s.wins)) i.wins = rows(s.wins, ['y', 'z', 'w', 'h', 'q']); } else if (k === 'pipes') { if (Array.isArray(s.pipes)) i.pipes = rows(s.pipes, ['y', 'z', 'd']); }
    else if (typeof i[k] === 'number') { const f = FIELD[k], v = s[k]; if (typeof v === 'number' && Number.isFinite(v) && (!f || (v >= f.min && v <= f.max))) i[k] = v; }
    else if (typeof s[k] === 'string' && (OPTS[k] ?? []).includes(s[k] as string)) i[k] = s[k];
  }
  return i as unknown as Inputs;
}

// ---------------------------------------------------------------- parameters
interface Field { k: keyof Inputs; label: string; unit: string; min: number; max: number; step: number; dec: number; when?: (i: Inputs) => boolean }
const F = (k: keyof Inputs, unit: string, min: number, max: number, step: number, dec = 0, when?: Field['when'], label = 'f.' + k): Field => ({ k, label, unit, min, max, step, dec, when });
interface Seg { seg: keyof Inputs | 'cpu'; label?: string; opts: [string, string][]; when?: (i: Inputs) => boolean }
interface Html { html: () => string; when?: (i: Inputs) => boolean }
type Item = Field | Seg | Html;
const rnd = (i: Inputs) => i.sec === 'round', rec = (i: Inputs) => i.sec === 'rect', plen = (i: Inputs) => i.kind === 'plenum', duct = (i: Inputs) => i.kind === 'duct', real = (i: Inputs) => i.kind !== 'check';
const GROUPS: { id: string; when: (i: Inputs) => boolean; items: Item[] }[] = [
  { id: 'air', when: real, items: [F('flow', 'u.m3h', 10, 200000, 50), F('tAir', '°C', -40, 80, 1)] },
  { id: 'body', when: plen, items: [F('wIn', 'u.mm', 100, 6000, 10), F('wOut', 'u.mm', 100, 6000, 10), F('h', 'u.mm', 60, 3000, 10), F('len', 'u.mm', 60, 6000, 10), F('taper', 'u.mm', 0, 6000, 10), F('pipeL', 'u.mm', 50, 5000, 10)] },
  { id: 'win', when: plen, items: [{ html: () => rowsHtml('wins', ['y', 'z', 'w', 'h', 'q']) + `<p class="ro">${t('w.note')}</p>` }] },
  { id: 'pipes', when: plen, items: [{ seg: 'own', label: 'f.own', opts: [['no', 'own.no'], ['yes', 'own.yes']] }, F('nP', 'u.pcs', 1, 12, 1, 0, i => i.own === 'no'), F('dP', 'u.mm', 20, 2000, 1, 0, i => i.own === 'no'), F('pitch', 'u.mm', 20, 3000, 5, 0, i => i.own === 'no'), { html: () => rowsHtml('pipes', ['y', 'z', 'd']), when: i => i.own === 'yes' }] },
  { id: 'duct', when: duct, items: [{ seg: 'sec', label: 'f.sec', opts: [['rect', 'sec.rect'], ['round', 'sec.round']] }, F('aW', 'u.mm', 40, 5000, 10, 0, rec), F('aW', 'u.mm', 40, 5000, 10, 0, rnd, 'f.aD'), F('aH', 'u.mm', 40, 5000, 10, 0, rec), F('bW', 'u.mm', 40, 5000, 10, 0, rec), F('bW', 'u.mm', 40, 5000, 10, 0, rnd, 'f.bD'), F('bH', 'u.mm', 40, 5000, 10, 0, rec),
    F('l1', 'u.mm', 20, 10000, 10), F('l2', 'u.mm', 0, 10000, 10), F('l3', 'u.mm', 100, 20000, 10), F('off', 'u.mm', -3000, 3000, 10), F('skew', '%', -90, 90, 5)] },
  { id: 'sheet', when: real, items: [{ seg: 'sheet', opts: [['no', 'no'], ['yes', 'yes']] }, F('shX', 'u.mm', 10, 10000, 10, 0, i => i.sheet === 'yes'), { seg: 'shMode', label: 'f.shMode', opts: [['free', 'sh.free'], ['K', 'sh.K']], when: i => i.sheet === 'yes' },
    F('shF', '%', 10, 95, 1, 0, i => i.sheet === 'yes' && i.shMode === 'free'), F('shK', '', 0.1, 200, 0.5, 1, i => i.sheet === 'yes' && i.shMode === 'K'), { html: () => `<p class="ro">${t('sh.is', { k: num(kOf(st.inp), 1) })}</p>`, when: i => i.sheet === 'yes' && i.shMode === 'free' }] },
  { id: 'mesh', when: () => true, items: [F('dx', 'u.mm', 1, 100, 0.5, 1, real), F('chk', 'u.pcs', 8, 64, 2, 0, i => i.kind === 'check')] },
  { id: 'solver', when: () => true, items: [{ seg: 'cpu', label: 'f.cpu', opts: [['no', 'cpu.no'], ['yes', 'cpu.yes']] }, F('pass', '', 2, 60, 1, 0, real), F('U', '', 0.01, 0.1, 0.005, 3, real), F('nu', '', 0.00005, 0.05, 0.0001, 5, real), F('Cs', '', 0, 0.3, 0.01, 2)] },
];
const FIELD: Record<string, Field> = {}, OPTS: Record<string, string[]> = { kind: ['plenum', 'duct', 'check'] };
for (const g of GROUPS) for (const it of g.items) { if ('k' in it) FIELD[it.k] = it; else if ('seg' in it) OPTS[it.seg] = it.opts.map(o => o[0]); }

let st: State = { inp: clone(DEFAULTS), cpu: 'no', lang: 'uk', theme: 'auto', tab: 'scheme', open: { solver: false }, runs: [], count: 0, speed: {}, q: 'speed', mean: true, motion: !calm, pos: { x: 0.75, y: 0.5, z: 0.5 } };
function load(): void {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<State> | null;
    if (s) { st = { ...st, ...s, inp: clean(s.inp), tab: TABS.includes(s.tab as Tab) ? s.tab as Tab : 'scheme' }; const r = st.runs[st.runs.length - 1]; if (r) last = r; }
  } catch { /* first visit or a damaged record */ }
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* storage full or closed */ } };

// ---------------------------------------------------------------- state of the run
let last: Run | null = null, dev: DevInfo | null = null, wk: Worker | null = null, runId = 0;
interface Live { id: number; inp: Inputs; meta: Meta | null; gpu: boolean; done: number; steps: number; warm: number; secs: number; mlups: number; hist: { t: number; s: number[] }[]; avg: boolean }
let live: Live | null = null, msg: { cls: string; txt: () => string } | null = null;
/** planes of the field that the worker still holds, the volume for the 3D view */
let planes: Partial<Record<'x' | 'y' | 'z', Plane>> = {}, waiting = new Set<string>(), cloud: Cloud | null = null, cloudBusy = false, cloudAt = 0;
const bad = new Map<string, () => string>();
const $ = (id: string) => document.getElementById(id)!;
const ask = (m: Ask) => wk?.postMessage(m);
const same = (a: Inputs, b: Inputs) => JSON.stringify(a) === JSON.stringify(b);
const dur = (s: number) => (s < 90 ? `${num(s, s < 10 ? 1 : 0)} ${t('u.s')}` : `${num(s / 60, s < 600 ? 1 : 0)} ${t('u.min')}`);
const phone = () => window.matchMedia('(max-width: 600px)').matches;
const useCpu = () => st.cpu === 'yes' || (dev !== null && !dev.gpu);
const speedKey = () => (useCpu() ? 'cpu' : dev?.gpu ?? '');

function fault(): string {
  for (const f of bad.values()) return f();
  const f = faults(st.inp); if (f) return t(f[0], f[1]);
  const c = sizeOf(st.inp).cells;
  if (useCpu()) { if (c > 4e6) return t('bad.cpusize'); } else if (dev && c > dev.maxCells) return t('bad.size', { m: num(dev.maxCells / 1e6, 1) });
  return '';
}

// ---------------------------------------------------------------- parameters: HTML
function rowsHtml(name: 'wins' | 'pipes', keys: string[]): string {
  const rows = st.inp[name] as unknown as Record<string, number>[];
  return `<table class="rows"><thead><tr><th></th>${keys.map(k => `<th>${t('w.' + k)}</th>`).join('')}<th></th></tr></thead><tbody>`
    + rows.map((r, n) => `<tr><th>${n + 1}</th>${keys.map(k => `<td><input type="number" data-row="${name}" data-n="${n}" data-f="${k}" value="${r[k]}" aria-label="${n + 1}: ${t('w.' + k)}"></td>`).join('')}<td><button type="button" class="xb" data-del="${name}" data-n="${n}" title="${t('w.del')}" aria-label="${t('w.del')} ${n + 1}">×</button></td></tr>`).join('')
    + `</tbody></table>${rows.length < (name === 'wins' ? 6 : 12) ? `<button type="button" class="link addr" data-add="${name}">${t('w.add')}</button>` : ''}`;
}
function itemHtml(it: Item): string {
  if (it.when && !it.when(st.inp)) return '';
  if ('html' in it) return it.html();
  if ('seg' in it) {
    const cur = it.seg === 'cpu' ? st.cpu : String(st.inp[it.seg]);
    return `<div class="lpbox">${it.label ? `<span class="sl">${t(it.label)}</span>` : ''}<div class="seg" role="group">` + it.opts.map(([v, l]) => `<button type="button" data-seg="${it.seg}" data-val="${v}" aria-pressed="${cur === v}">${t(l)}</button>`).join('') + '</div></div>';
  }
  const id = 'f-' + it.k;
  return `<div class="fld"><label for="${id}">${t(it.label)}</label><input type="number" id="${id}" data-k="${it.k}" min="${it.min}" max="${it.max}" step="${it.step}" value="${st.inp[it.k]}"><span class="un">${it.unit.startsWith('u.') ? t(it.unit) : it.unit}</span></div>`;
}
function rail(): string {
  const i = st.inp;
  let s = `<div class="sysbox"><span class="sysh">${t('kind.h')}</span><div class="seg col" role="group">` + (['plenum', 'duct', 'check'] as const).map(k => `<button type="button" data-seg="kind" data-val="${k}" aria-pressed="${i.kind === k}">${t('kind.' + k)}</button>`).join('') + '</div></div>';
  s += `<div class="sysbox runbox"><button type="button" id="btn-go" class="go"></button><dl id="runinfo"></dl></div>`;
  for (const g of GROUPS) if (g.when(i)) s += `<details class="grp" data-g="${g.id}"${st.open[g.id] === false ? '' : ' open'}><summary><span>${t('g.' + g.id)}</span></summary><div class="grp-in">${g.items.map(itemHtml).join('')}</div></details>`;
  return s;
}
/** smallest pipe diameter or duct size in cells */
const across = (i: Inputs) => (i.kind === 'plenum' ? Math.min(...pipesOf(i).map(p => p.d)) : i.sec === 'round' ? Math.min(i.aW, i.bW) : Math.min(i.aW, i.aH, i.bW, i.bH)) / i.dx;
function runInfo(): void {
  const s = sizeOf(st.inp), ok = !fault(), gb = s.cells * BYTES / 1e9, v = st.speed[speedKey()], el = $('btn-go') as HTMLButtonElement;
  el.textContent = live ? t('halt') : t('go'); el.classList.toggle('stop', !!live); el.disabled = !live && !ok; $('m-go').textContent = el.textContent; ($('m-go') as HTMLButtonElement).disabled = el.disabled; $('m-go').classList.toggle('stop', !!live);
  const row = (a: string, b: string) => `<div><dt>${a}</dt><dd>${b}</dd></div>`;
  $('runinfo').innerHTML = row(t('i.dev'), esc(dev === null ? t('i.probe') : useCpu() ? t('i.cpu') : dev.gpu))
    + row(t('i.cells'), `${num(s.cells / 1e6, s.cells < 1e6 ? 3 : 2)} ${t('u.mln')}`) + row(t('i.mem'), gb < 0.95 ? `${num(gb * 1000, 0)} ${t('u.mb')}` : `${num(gb, 1)} ${t('u.gb')}`)
    + row(t('i.time'), v ? `≈ ${dur(s.cells * s.steps / v / 1e6)}` : `${num(s.steps / 1000, 1)} ${L('тис. кроків', 'thousand steps')}`);
}

// ---------------------------------------------------------------- shell
const lab = (k: string) => t('t.' + k);
function shell(): void {
  $('app').innerHTML = `<header class="bar"><div class="brand"><strong>CFD Calculation tool</strong><span class="sub">${t('app.sub')}</span><span class="ver">v${__APP_VERSION__}</span></div>`
    + `<button type="button" class="more" id="btn-more" aria-expanded="false" aria-controls="menu" aria-label="${t('mb.menu')}">⋯</button>`
    + `<nav class="menu" id="menu"><button type="button" id="btn-reset">${t('menu.reset')}</button><button type="button" id="btn-save" title="${t('menu.saveT')}">${t('menu.save')}</button><button type="button" id="btn-open" title="${t('menu.openT')}">${t('menu.open')}</button><button type="button" id="btn-csv">${t('menu.csv')}</button><input type="file" id="file" accept=".json,application/json" hidden>`
    + `<div class="seg lang" role="group" aria-label="Language"><button type="button" data-lang="uk" aria-pressed="${st.lang === 'uk'}">UK</button><button type="button" data-lang="en" aria-pressed="${st.lang === 'en'}">EN</button></div>`
    + '<div class="seg lang theme" role="group">' + (['auto', 'light', 'dark'] as Theme[]).map(v => `<button type="button" data-theme-set="${v}" title="${t('th.' + v)}" aria-label="${t('th.' + v)}" aria-pressed="${st.theme === v}">${{ auto: '◐', light: '☀', dark: '☾' }[v]}</button>`).join('') + '</div></nav></header>'
    + `<div class="work"><aside class="rail" id="rail" aria-label="${t('mb.params')}"><div class="rhead"><b>${t('mb.params')}</b><button type="button" class="rclose" id="btn-rclose">${t('mb.done')}</button></div><div class="rail-in" id="rail-in">${rail()}</div></aside>`
    + `<div class="rback" id="rback"></div><main class="main" id="main"><div class="mbar"><button type="button" class="mpar" id="btn-rail" aria-controls="rail" aria-expanded="false">☰ ${t('mb.params')}</button><button type="button" class="mpar mgo" id="m-go"></button><span class="mst" id="m-st"></span></div>`
    + `<section class="kpis" id="kpis"></section><div class="status" id="status" role="status"></div>`
    + `<div class="tabs" role="tablist">${TABS.map(k => `<button type="button" role="tab" data-tab="${k}" aria-selected="${st.tab === k}">${lab(k)}</button>`).join('')}</div><section class="pane" id="pane" role="tabpanel"></section></main></div>`;
}
function applyTheme(): void { const r = document.documentElement; if (st.theme === 'auto') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', st.theme); }
/** the result that belongs to what is on the screen; null while a run is going */
const shown = () => (live ? null : last);
const kindShown = () => (live?.inp ?? last?.inp ?? st.inp).kind;

function kpis(): void {
  const r = shown()?.res, i = shown()?.inp ?? st.inp, m = shown()?.meta, k = kindShown(), d = '—';
  const c = (key: string, v: string, u = '', sub = '', lead = false) => `<div class="kpi${lead ? ' lead' : ''}" title="${esc(t(key))}"><span class="kl">${t(key)}</span><span class="kv">${v}${r && u ? ` <small>${u}</small>` : ''}</span>${sub ? `<span class="ks">${sub}</span>` : ''}</div>`;
  const back = c('k.back', r ? num(r.backMax * 100, 0) : d, '%', r ? t('k.maxarea') : ''), dp = c('k.dp', r ? '≈ ' + num(r.dp, r.dp < 10 ? 1 : 0) : d, t('u.pa'), r ? `ζ ${num(r.zeta, 2)}` : ''), sp = c('k.speed', r ? num(r.mlups, r.mlups < 100 ? 1 : 0) : d, L('млн/с', 'M/s'), r ? dur(r.secs) : '');
  if (k === 'plenum') {
    const f = r?.flows ?? [], lo = Math.min(...f), hi = Math.max(...f);
    $('kpis').innerHTML = c('k.spread', r ? num(r.spread * 100, 1) : d, '%', '', true) + c('k.min', r ? num(lo, 0) : d, t('u.m3h'), r ? `${t('k.pipe')} ${f.indexOf(lo) + 1}` : '') + c('k.max', r ? num(hi, 0) : d, t('u.m3h'), r ? `${t('k.pipe')} ${f.indexOf(hi) + 1}` : '')
      + c('k.v', r && m ? num(m.uOut, 1) : d, t('u.ms')) + back + dp + c('k.drift', r ? '±' + num(r.drift * 100, 1) : d, '%', r ? t('k.halves') : '') + sp;
  } else if (k === 'duct') $('kpis').innerHTML = c('k.cv', r ? num(r.cvOut * 100, 1) : d, '%', '', true) + c('k.vin', r && m ? num(i.flow / 3600 / (i.sec === 'round' ? Math.PI * i.aW ** 2 / 4e6 : i.aW * i.aH / 1e6), 1) : d, t('u.ms')) + c('k.vout', r && m ? num(m.uOut, 1) : d, t('u.ms')) + back + dp + sp;
  else { const q = r?.chk?.[3]; $('kpis').innerHTML = c('k.loss', q ? num(q.loss, 3) : d, '', '', true) + c('k.th', '0' + (st.lang === 'uk' ? ',' : '.') + '250') + c('k.err', q ? (q.loss > 0.25 ? '+' : '') + num((q.loss / 0.25 - 1) * 100, 0) : d, '%') + c('k.rise', q ? num(q.rise, 3) : d, '', L('теорія 0,50', 'theory 0.50')) + sp; }
}
function notes(): string[] {
  const o: string[] = [], r = shown()?.res, i = st.inp;
  if (dev && !dev.gpu) o.push(t('n.nogpu')); else if (dev && st.cpu === 'no') { if (dev.soft) o.push(t('n.soft')); else if (/intel/i.test(dev.gpu) && /Windows/.test(navigator.userAgent)) o.push(t('n.intel')); }
  if (i.kind !== 'check' && !fault() && across(i) < 45) o.push(t(i.kind === 'plenum' ? 'n.mesh' : 'n.meshD', { n: Math.round(across(i)) }));
  if (r && r.drift > 0.03) o.push(t('n.drift', { d: num(r.drift * 100, 1) }));
  if (r && kindShown() !== 'check') o.push(t('n.dp'));
  return o;
}
const finer = () => { const d = Math.max(1, Math.round(st.inp.dx * 0.7 * 2) / 2); return d < st.inp.dx ? d : 0; };
function status(): void {
  const el = $('status'), m = $('m-st'), f = fault(), ns = notes();
  $('main').classList.toggle('stale', !live && !!last && !same(last.inp, st.inp));
  if (live) {
    const p = live.done / live.steps, left = live.done ? live.secs * (1 / p - 1) : 0;
    el.className = 'status busy'; m.className = 'mst'; m.textContent = `${num(p * 100, 0)} %`;
    el.innerHTML = (live.done ? `${t('s.run', { p: num(p * 100, 0), r: dur(left) })} · ${t(live.avg ? 's.avg' : 's.warm')} · ${num(live.mlups, live.mlups < 100 ? 1 : 0)} ${L('млн комірок/с', 'M cells/s')}` : t('s.prep')) + `<progress max="1" value="${p}"></progress>`;
    return;
  }
  const r = shown(), stale = r && !same(r.inp, st.inp);
  const head = f || (msg ? msg.txt() : stale ? t('s.stale') : r ? t('s.done', { s: dur(r.res.secs), m: num(r.res.mlups, r.res.mlups < 100 ? 1 : 0), d: esc(r.res.engine) }) : t('s.ready'));
  const cls = f ? 'err' : msg ? msg.cls : ns.length ? 'warn' : 'ok', fine = r && !stale && !f && !msg && r.inp.kind !== 'check' && across(r.inp) < 70 && finer() ? `<button type="button" class="link" id="btn-finer">${t('s.finer', { d: num(finer(), finer() % 1 ? 1 : 0) })}</button>` : '';
  el.className = 'status ' + cls; m.className = 'mst ' + cls; m.textContent = f || msg?.cls === 'err' ? '!' : r && !stale ? '✓' : '';
  el.innerHTML = `<div class="sth"><span>${f ? esc(head) : head}</span>${fine}</div>` + (ns.length && !f ? `<ul class="stl">${ns.map(x => `<li>${x}</li>`).join('')}</ul>` : '');
}

// ---------------------------------------------------------------- tabs
const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const rgb = (v: string): [number, number, number] => { const c = document.createElement('canvas').getContext('2d')!; c.fillStyle = css(v); const h = c.fillStyle; return [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)) as [number, number, number]; };
const CLS = ['c-hp', 'c-lp', 'c-wat', 'c-mp', 'c-src', 'c-lp2', 'c-mt', 'c-aux'];
const pCls = (n: number) => CLS[n % CLS.length];
/** case of the field the worker holds: the running one, else the last of this session */
const metaNow = () => live?.meta ?? (held && last ? last.meta : null);
let held = false;

function pane(): void {
  const p = $('pane'); stopAnim();
  plotSize.w = Math.max(340, Math.min(900, p.clientWidth - 24)); plotSize.h = phone() ? 300 : 340;
  const r = shown();
  if (st.tab === 'scheme') p.innerHTML = schemeSvg(st.inp, r && same(r.inp, st.inp) ? r.res : null, phone()) + (r ? (r.inp.kind === 'plenum' ? pipeTable(r) : r.inp.kind === 'check' ? checkTable(r) : '') : '');
  else if (st.tab === 'flow') flowTab(p);
  else if (st.tab === 'd3') d3Tab(p);
  else if (st.tab === 'prof') p.innerHTML = profTab(r);
  else if (st.tab === 'conv') p.innerHTML = convTab();
  else if (st.tab === 'cmp') p.innerHTML = cmpTab();
  else p.innerHTML = methTab();
}
function pipeTable(r: Run): string {
  const f = r.res.flows, s = f.reduce((a, b) => a + b, 0), P = pipesOf(r.inp), M = Math.max(...f.map(v => Math.abs(v * f.length / s - 1)), 0.05);
  return `<div class="tw"><table class="tt"><thead><tr><th>${t('tb.pipe')}</th><th>${t('tb.d')}</th><th>${t('tb.flow')}</th><th>${t('tb.v')}</th><th>${t('tb.share')}</th><th>${t('tb.dev')}</th><th class="dvc"></th></tr></thead><tbody>`
    + f.map((v, n) => { const e = v * f.length / s - 1; return `<tr><th>${n + 1}</th><td>${P[n].d}</td><td>${num(v, 0)}</td><td>${num(v / 3600 / (Math.PI * P[n].d ** 2 / 4e6), 2)}</td><td>${num(v / s * 100, 1)}</td><td>${e > 0 ? '+' : ''}${num(e * 100, 1)}</td><td class="dvc"><i class="${e < 0 ? 'lo' : 'hi'}" style="${e < 0 ? 'right' : 'left'}:50%;width:${(Math.abs(e) / M * 48).toFixed(1)}%"></i></td></tr>`; }).join('') + '</tbody></table></div>';
}
function checkTable(r: Run): string {
  return `<h3 class="mt">${t('ck.h')}</h3><div class="tw"><table class="tt"><thead><tr><th>${t('ck.x')}</th><th>${t('ck.loss')}</th><th>${t('ck.th')}</th><th>${t('ck.rise')}</th><th>${t('ck.th')}</th></tr></thead><tbody>`
    + (r.res.chk ?? []).map(q => `<tr><th>${q.x}</th><td>${num(q.loss, 3)}</td><td>${num(0.25, 3)}</td><td>${num(q.rise, 3)}</td><td>${num(0.5, 3)}</td></tr>`).join('') + `</tbody></table></div><p class="foot">${t('ck.note')}</p>`;
}
const none = (k: string) => `<p class="empty">${t(k)}</p>`;

// field maps
/** the damped planes at the outlet are not shown: the flow there is not real */
const N = (m: Meta) => ({ x: m.nx - SPONGE, y: m.ny, z: m.nz });
const idx = (m: Meta, a: 'x' | 'y' | 'z') => Math.min(N(m)[a] - 1, Math.max(0, Math.round(st.pos[a] * (N(m)[a] - 1))));
const mmOf = (m: Meta, a: 'x' | 'y' | 'z') => (a === 'x' ? (idx(m, a) + 0.5) * m.dx : (a === 'y' ? m.y0 : m.z0) + idx(m, a) * m.dx);
const VIEWS = [['z', 'fl.plan'], ['y', 'fl.side'], ['x', 'fl.cross']] as const;
function flowTab(p: HTMLElement): void {
  const m = metaNow(); if (!m) { p.innerHTML = none('fl.none'); return; }
  const b = (attr: string, on: boolean, txt: string) => `<button type="button" ${attr} aria-pressed="${on}">${txt}</button>`;
  p.innerHTML = `<div class="zbar">${(['speed', 'ux', 'p'] as Qty[]).map(q => b(`data-q="${q}"`, st.q === q, t('q.' + q))).join('')}<span class="sp"></span>${b('data-mean="1"', st.mean, t('q.mean'))}${b('data-mean="0"', !st.mean, t('q.now'))}<span class="sp"></span>${b('id="btn-motion"', st.motion, t('q.trace'))}<button type="button" id="btn-png">${t('q.png')}</button></div><div id="fl-leg"></div><div class="maps">`
    + VIEWS.map(([a, k]) => { const w = a === 'x' ? m.ny : N(m).x, h = a === 'z' ? m.ny : m.nz; return `<figure class="map m${a}" style="--ar:${(w / h).toFixed(4)}"><figcaption><span id="cap-${a}">${t(k, { v: num(mmOf(m, a), 0) })}</span><input type="range" min="0" max="1" step="${(1 / Math.max(1, N(m)[a] - 1)).toFixed(6)}" value="${st.pos[a]}" data-pos="${a}" aria-label="${t(k, { v: '' })}"></figcaption><div class="cvs" style="aspect-ratio:${w}/${h}"><canvas id="cv-${a}"></canvas>${a === 'x' ? '' : `<canvas id="tr-${a}" class="over"></canvas>`}</div></figure>`; }).join('')
    + `</div><p class="foot">${st.q === 'ux' ? t('fl.uxn') : st.q === 'p' ? t('fl.pn') : ''}</p>`;
  for (const [a] of VIEWS) want(a);
  paintMaps();
}
function want(a: 'x' | 'y' | 'z'): void {
  const m = metaNow(); if (!m || waiting.has(a)) return;
  waiting.add(a); ask({ t: 'plane', key: a, axis: a, at: idx(m, a), mean: st.mean });
}
let anim = 0; const tracers: Partial<Record<'y' | 'z', Tracers>> = {};
function stopAnim(): void { cancelAnimationFrame(anim); anim = 0; }
function paintMaps(): void {
  const m = metaNow(), ps = VIEWS.map(v => planes[v[0]]).filter((p): p is Plane => !!p);
  if (!m || st.tab !== 'flow' || !ps.length || !$('fl-leg')) return;
  const s = scaleOf(st.q, ps, m), wall = rgb('--line'), sheet = css('--ink');
  $('fl-leg').innerHTML = legendHtml(s, t(st.q === 'p' ? 'u.pa' : 'u.ms'));
  const v = scaleOf('speed', ps, m).hi / m.cu;
  for (const p of ps) {
    const cv = $('cv-' + p.axis) as HTMLCanvasElement | null; if (!cv) continue;
    const w = Math.round(cv.clientWidth * Math.min(2, devicePixelRatio || 1)); if (!w) continue;
    cv.width = w; cv.height = Math.round(w * p.h / p.w); paint(cv, p, s, m, wall, sheet);
    if (p.axis !== 'x') { const o = $('tr-' + p.axis) as HTMLCanvasElement; o.width = cv.width; o.height = cv.height; if (st.motion) tracers[p.axis] = new Tracers(p, v); else delete tracers[p.axis]; }
  }
  if (st.motion && !anim) anim = requestAnimationFrame(tick);
}
function tick(): void {
  anim = 0;
  if (st.tab === 'flow' && st.motion) { for (const a of ['y', 'z'] as const) { const o = document.getElementById('tr-' + a) as HTMLCanvasElement | null; if (o) tracers[a]?.frame(o); } anim = requestAnimationFrame(tick); }
  else if (st.tab === 'd3' && cloud) { const cv = document.getElementById('cv3') as HTMLCanvasElement | null; if (cv) { if (cloud.on) cloud.move(); size3(cv); cloud.draw(cv, css('--ink'), css('--muted')); } anim = requestAnimationFrame(tick); }
}
function size3(cv: HTMLCanvasElement): void { const k = Math.min(2, devicePixelRatio || 1), w = Math.round(cv.clientWidth * k), h = Math.round(cv.clientHeight * k); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } }
function d3Tab(p: HTMLElement): void {
  const m = metaNow(); if (!m) { p.innerHTML = none('fl.none'); return; }
  p.innerHTML = `<div class="zbar"><button type="button" id="btn-d3">${t(cloud?.on === false ? 'd3.play' : 'd3.pause')}</button><span class="hint">${t('d3.hint')}</span></div><div id="d3-leg"></div><canvas id="cv3" class="cv3"></canvas>`;
  if (!cloud) wantView(); else { legend3(); anim = requestAnimationFrame(tick); }
}
function wantView(): void { if (cloudBusy) return; cloudBusy = true; cloudAt = performance.now(); ask({ t: 'view', mean: st.mean || !live }); }
let vMax = 0;
function legend3(): void { const m = metaNow(), e = document.getElementById('d3-leg'); if (m && e) e.innerHTML = legendHtml({ q: 'speed', lo: 0, hi: vMax * m.cu }, t('u.ms')); }

// charts
const range = (v: number[]): [number, number] => { const a = Math.min(...v), b = Math.max(...v), d = (b - a) * 0.06 || 1; return [a - d, b + d]; };
const axisFmt = (v: number) => num(v, Number.isInteger(+v.toFixed(6)) ? 0 : Math.abs(v) < 0.1 ? 3 : 1);
function profTab(r: Run | null): string {
  if (!r) return none('pr.none');
  const { res, meta: m, inp: i } = r, chk = i.kind === 'check', h = m.nz / 2, xs = res.st.map(s => (chk ? (s.x + 0.5) / h - 2 : (s.x + 0.5) * m.dx)), k = chk ? 1 / (0.5 * 0.08 ** 2) : m.cp, p0 = res.st[res.st.length - 1].ps;
  const ps = res.st.map(s => (s.ps - p0) * k), pt = res.st.map(s => (s.pt - p0) * k), [a, b] = range([...ps, ...pt]);
  const v = [...(m.xSheet >= 0 ? [{ x: (m.xSheet + 0.5) * m.dx, label: t('sc.sheet') }] : []), ...(i.kind === 'plenum' ? [{ x: i.len, label: t('pr.pipes'), side: 'start' as const }] : [])];
  const x = { min: Math.min(...xs), max: Math.max(...xs), label: chk ? t('ck.x') : t('pr.x'), fmt: axisFmt };
  const cv = res.st.map(s => s.cv * 100), bk = res.st.map(s => s.back * 100), leg = (l: [string, string][]) => `<div class="legend">${l.map(([c, n]) => `<span class="chip"><i class="${c}"></i>${n}</span>`).join('')}</div>`;
  return `<h3>${t('pr.p')}</h3>` + plot({ x, y: { min: a, max: b, label: chk ? '2p/ρU²' : t('pr.py'), fmt: axisFmt }, curves: [{ x: xs, y: pt, cls: 'c-hp' }, { x: xs, y: ps, cls: 'c-lp' }], vlines: v }) + leg([['c-hp', t('pr.pt')], ['c-lp', t('pr.ps')]])
    + (chk ? '' : `<p class="foot conf">${t('n.dp')}</p>`)
    + `<h3 class="mt">${t('pr.cv')}</h3>` + plot({ x, y: { min: 0, max: Math.max(...cv, 10) * 1.05, label: t('pr.cvy'), fmt: axisFmt }, curves: [{ x: xs, y: cv, cls: 'c-hp' }, { x: xs, y: bk, cls: 'c-lp' }], vlines: v }) + leg([['c-hp', t('pr.cvl')], ['c-lp', t('pr.back')]]);
}
let hist: { h: Live['hist']; warm: number; steps: number } | null = null;
function convTab(): string {
  const q = live ? { h: live.hist, warm: live.warm, steps: live.steps } : hist; if (!q || q.h.length < 2) return none('co.none');
  const n = q.h[0].s.length, xs = q.h.map(v => v.t / 1000), cs: Curve[] = [];
  for (let k = 0; k < n; k++) cs.push({ x: xs, y: q.h.map(v => v.s[k] * 100), cls: pCls(k), w: 1.8 });
  return `<h3>${t('co.h')}</h3>` + plot({ x: { min: 0, max: q.steps / 1000, label: t('co.x'), fmt: axisFmt }, y: { min: 0, max: Math.max(...cs.flatMap(c => c.y)) * 1.08 || 1, label: t('co.y'), fmt: axisFmt }, curves: cs, vlines: [{ x: q.warm / 1000, label: t('co.avg') }] })
    + `<div class="legend">${cs.map((c, k) => `<span class="chip"><i class="${c.cls}"></i>${n > 1 ? k + 1 : t('co.out')}</span>`).join('')}</div><p class="foot">${t('co.note')}</p>`;
}
function caseName(i: Inputs): string {
  if (i.kind === 'check') return t('kind.check');
  if (i.kind === 'duct') { const d = i.sec === 'round'; return `${L('Канал', 'Duct')} ${d ? `Ø${i.aW} → Ø${i.bW}` : `${i.aW}×${i.aH} → ${i.bW}×${i.bH}`}, ${num(i.flow, 0)} ${t('u.m3h')}`; }
  const P = pipesOf(i); return `${L('Пленум', 'Plenum')} ${i.wIn}/${i.wOut}×${i.h}×${i.len}, ${P.length} × ${P.every(p => p.d === P[0].d) ? 'Ø' + P[0].d : 'Ø…'}, ${num(i.flow, 0)} ${t('u.m3h')}`;
}
function cmpTab(): string {
  if (!st.runs.length) return none('cm.none');
  const pl = st.runs.filter(r => r.inp.kind === 'plenum' && r.res.flows.length > 1).slice(-6), nMax = Math.max(0, ...pl.map(r => r.res.flows.length));
  const cs: Curve[] = pl.map((r, k) => { const s = r.res.flows.reduce((a, b) => a + b, 0) / r.res.flows.length; return { x: r.res.flows.map((_, n) => n + 1), y: r.res.flows.map(v => v / s * 100), cls: pCls(k), dash: r.inp.sheet === 'yes' }; });
  let s = '';
  if (cs.length) { const [a, b] = range([...cs.flatMap(c => c.y), 98, 102]); s = `<h3>${t('cm.h')}</h3>` + plot({ x: { min: 0.8, max: nMax + 0.2, label: t('cm.x'), ticks: Array.from({ length: nMax }, (_, k) => k + 1) }, y: { min: a, max: b, label: '%', fmt: axisFmt }, curves: cs, marks: cs.flatMap(c => c.x.map((x, n) => ({ x, y: c.y[n], cls: 'pt ' + c.cls, r: 3.5 }))) }) + `<div class="legend">${pl.map((r, k) => `<span class="chip"><i class="${pCls(k)}"></i>№ ${r.n}: ${num(r.inp.dx, r.inp.dx % 1 ? 1 : 0)} ${t('u.mm')}${r.inp.sheet === 'yes' ? `, K ${num(kOf(r.inp), 1)}` : ''}</span>`).join('')}</div>`; }
  s += `<div class="tw"><table class="tt cmp"><thead><tr><th>№</th><th class="l">${t('cm.case')}</th><th>${t('cm.sheet')}</th><th>${t('cm.dx')}</th><th>${t('cm.spread')}</th><th>${t('cm.range')}</th><th>${t('cm.cv')}</th><th>${t('cm.dp')}</th><th>${t('cm.time')}</th><th></th></tr></thead><tbody>`;
  for (const r of [...st.runs].reverse()) {
    const c = r.inp.kind === 'check', p = r.inp.kind === 'plenum', f = r.res.flows;
    s += `<tr><th>${r.n}</th><td class="l">${esc(caseName(r.inp))}</td><td>${r.inp.sheet === 'yes' && !c ? num(kOf(r.inp), 1) : '—'}</td><td>${c ? `h/${r.inp.chk}` : num(r.inp.dx, 1)}</td><td>${p ? num(r.res.spread * 100, 1) : '—'}</td><td>${p ? `${num(Math.min(...f), 0)}…${num(Math.max(...f), 0)}` : '—'}</td><td>${c ? '—' : num(r.res.cvOut * 100, 0)}</td><td>${c ? `ζ ${num(r.res.chk?.[3].loss ?? NaN, 3)}` : '≈ ' + num(r.res.dp, 1)}</td><td>${dur(r.res.secs)}</td><td><button type="button" class="link" data-load="${r.n}">${t('cm.load')}</button> <button type="button" class="xb" data-drop="${r.n}" title="${t('w.del')}" aria-label="${t('w.del')} ${r.n}">×</button></td></tr>`;
  }
  return s + `</tbody></table></div><p class="foot"><button type="button" class="link" id="btn-clear">${t('cm.clear')}</button></p>`;
}

// ---------------------------------------------------------------- run
function all(): void { runInfo(); kpis(); status(); pane(); }
function changed(redraw = true): void { msg = null; save(); runInfo(); kpis(); status(); if (redraw && (st.tab === 'scheme')) pane(); }
function start(): void {
  if (live) { ask({ t: 'stop' }); return; }
  if (fault()) return;
  msg = null; held = false; planes = {}; waiting.clear(); cloud = null; cloudBusy = false; hist = null;
  live = { id: ++runId, inp: clone(st.inp), meta: null, gpu: true, done: 0, steps: 1, warm: 1, secs: 0, mlups: 0, hist: [], avg: false };
  ask({ t: 'start', id: live.id, inp: live.inp, cpu: useCpu() });
  if (st.tab === 'scheme') { st.tab = 'flow'; tabMarks(); }
  railOpen(false); all();
}
function tabMarks(): void { document.querySelectorAll<HTMLElement>('.tabs button').forEach(x => x.setAttribute('aria-selected', String(x.dataset.tab === st.tab))); }
function heard(m: Tell): void {
  if (m.t === 'dev') { dev = m; runInfo(); status(); return; }
  if (m.t === 'plane') {
    waiting.delete(m.key); const c = metaNow(); if (!c) return;
    planes[m.axis] = { axis: m.axis, at: m.at, data: m.data, w: m.axis === 'x' ? c.ny : N(c).x, h: m.axis === 'z' ? c.ny : c.nz };
    if (m.at !== idx(c, m.axis) || (m.mean !== st.mean && !live)) want(m.axis);
    if (st.tab === 'flow' && !waiting.size) paintMaps(); return;
  }
  if (m.t === 'view') {
    cloudBusy = false; const c = metaNow(), i = live?.inp ?? last?.inp; if (!c || !i) return;
    const v: number[] = []; for (let k = 0; k < m.data.length; k += 4 * 7) { const u = Math.hypot(m.data[k], m.data[k + 1], m.data[k + 2]); if (u > 0) v.push(u); }
    v.sort((a, b) => a - b); vMax = v[Math.floor(v.length * 0.99)] || 1e-6;
    const old: Cloud | null = cloud; cloud = new Cloud(m as View, c, i, vMax); if (old) { cloud.az = old.az; cloud.el = old.el; cloud.zoom = old.zoom; cloud.on = old.on; }
    if (st.tab === 'd3') { legend3(); if (!anim) anim = requestAnimationFrame(tick); } return;
  }
  if (!live || m.id !== live.id) return;
  if (m.t === 'begin') { live.meta = m.meta; live.steps = m.meta.steps; live.warm = m.meta.warm; live.gpu = m.gpu; status(); if (st.tab === 'flow' || st.tab === 'd3') pane(); }
  else if (m.t === 'prog') {
    Object.assign(live, { done: m.done, secs: m.secs, mlups: m.mlups, avg: m.avg }); live.hist.push({ t: m.done, s: m.shares });
    status();
    if (st.tab === 'conv') pane(); else if (st.tab === 'flow') { for (const [a] of VIEWS) want(a); } else if (st.tab === 'd3' && performance.now() - cloudAt > 4000) wantView();
  } else if (m.t === 'done') {
    st.speed[m.res.engine === 'CPU' ? 'cpu' : dev?.gpu ?? m.res.engine] = m.res.mlups;
    last = { n: ++st.count, inp: live.inp, res: m.res, meta: live.meta! }; st.runs = [...st.runs, last].slice(-20);
    hist = { h: live.hist, warm: live.warm, steps: live.steps }; live = null; held = true; planes = {}; cloud = null; save(); all();
  } else {
    if (m.t === 'err') { const k = m.key; msg = { cls: 'err', txt: () => esc(t(k)) }; } else msg = { cls: 'warn', txt: () => t('s.stopped') };
    hist = { h: live.hist, warm: live.warm, steps: live.steps }; live = null; held = false; planes = {}; cloud = null; waiting.clear(); cloudBusy = false; all();
  }
}

// ---------------------------------------------------------------- files
function download(data: BlobPart, type: string, name: string): void { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function csv(): void {
  const r = last; if (!r) { msg = { cls: 'warn', txt: () => t('pr.none') }; status(); return; }
  const P = pipesOf(r.inp), q = (v: number) => String(+v.toPrecision(6)), rows: string[][] = [['CFD Calculation tool', __APP_VERSION__], ['case', caseName(r.inp)], ['cell_mm', q(r.meta.dx)], ['cells', q(r.res.cells)], ['steps', q(r.res.steps)], ['sheet_K', r.inp.kind === 'check' ? '0' : q(kOf(r.inp))], ['total_pressure_loss_Pa_overestimated', q(r.res.dp)], []];
  if (r.inp.kind === 'plenum') { rows.push(['pipe', 'y_mm', 'z_mm', 'd_mm', 'flow_m3_h']); r.res.flows.forEach((v, n) => rows.push([String(n + 1), q(P[n].y), q(P[n].z), q(P[n].d), q(v)])); rows.push([]); }
  if (r.res.chk) { rows.push(['x_h', 'loss', 'pressure_rise']); r.res.chk.forEach(c => rows.push([q(c.x), q(c.loss), q(c.rise)])); rows.push([]); }
  rows.push(['x_mm', 'p_static_Pa', 'p_total_Pa', 'velocity_unevenness', 'reversed_area_share']);
  for (const s of r.res.st) rows.push([(s.x + 0.5) * r.meta.dx, s.ps * r.meta.cp, s.pt * r.meta.cp, s.cv, s.back].map(q));
  download(rows.map(x => x.join(';')).join('\n'), 'text/csv', `cfd-${r.inp.kind}-${r.n}.csv`);
}
function png(): void {
  const cs = VIEWS.map(([a]) => $('cv-' + a) as HTMLCanvasElement).filter(c => c.width), w = Math.max(...cs.map(c => c.width)), o = document.createElement('canvas'), gap = 16;
  o.width = w; o.height = cs.reduce((a, c) => a + c.height + gap, -gap); const g = o.getContext('2d')!; g.fillStyle = css('--panel'); g.fillRect(0, 0, w, o.height);
  let y = 0; for (const c of cs) { g.drawImage(c, 0, y); y += c.height + gap; }
  o.toBlob(b => { if (b) download(b, 'image/png', 'cfd-field.png'); });
}

// ---------------------------------------------------------------- events
function railOpen(on: boolean): void { document.body.classList.toggle('rail-on', on); $('btn-rail').setAttribute('aria-expanded', String(on)); }
function menuOpen(on: boolean): void { $('menu').classList.toggle('open', on); $('btn-more').setAttribute('aria-expanded', String(on)); }
function rebuild(): void { bad.clear(); const y = $('rail').scrollTop; $('rail-in').innerHTML = rail(); $('rail').scrollTop = y; }
function click(b: HTMLButtonElement): void {
  const d = b.dataset;
  if (b.closest('#menu')) menuOpen(false);
  if (b.id === 'btn-go' || b.id === 'm-go') start();
  else if (b.id === 'btn-rail') railOpen(true); else if (b.id === 'btn-rclose') railOpen(false); else if (b.id === 'btn-more') menuOpen(!$('menu').classList.contains('open'));
  else if (d.seg) {
    if (d.seg === 'cpu') st.cpu = d.val as State['cpu']; else {
      if (d.seg === 'own' && d.val === 'yes' && st.inp.own === 'no') st.inp.pipes = pipesOf(st.inp).map(p => ({ ...p }));
      (st.inp as unknown as Record<string, string>)[d.seg] = d.val!;
    }
    rebuild(); changed();
  } else if (d.add) {
    const P = st.inp.pipes, W = st.inp.wins;
    if (d.add === 'wins') W.push(W.length ? { ...W[W.length - 1] } as Win : { y: 0, z: 0, w: 300, h: 200, q: 50 }); else P.push(P.length ? { ...P[P.length - 1], y: P[P.length - 1].y + st.inp.pitch } as Pipe : { y: 0, z: 0, d: st.inp.dP });
    rebuild(); changed();
  } else if (d.del) { (st.inp[d.del as 'wins' | 'pipes'] as unknown[]).splice(+d.n!, 1); rebuild(); changed(); }
  else if (d.tab) { st.tab = d.tab as Tab; tabMarks(); save(); pane(); }
  else if (d.lang) { st.lang = d.lang as Lang; setLang(st.lang); document.documentElement.lang = st.lang; save(); shell(); all(); }
  else if (d.themeSet) { st.theme = d.themeSet as Theme; applyTheme(); document.querySelectorAll<HTMLElement>('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.themeSet === st.theme))); save(); paintMaps(); }
  else if (b.id === 'btn-reset') { st.inp = clone(DEFAULTS); st.cpu = 'no'; msg = null; rebuild(); save(); all(); }
  else if (b.id === 'btn-save') download(JSON.stringify({ tool: 'CFD Calculation tool', version: __APP_VERSION__, inp: st.inp }, null, 1), 'application/json', `cfd-${st.inp.kind}.json`);
  else if (b.id === 'btn-open') ($('file') as HTMLInputElement).click(); else if (b.id === 'btn-csv') csv();
  else if (b.id === 'btn-finer') { st.inp.dx = finer(); rebuild(); changed(false); start(); }
  else if (d.q) { st.q = d.q as Qty; save(); pane(); } else if (d.mean) { st.mean = d.mean === '1'; cloud = null; save(); pane(); }
  else if (b.id === 'btn-motion') { st.motion = !st.motion; save(); pane(); } else if (b.id === 'btn-png') png();
  else if (b.id === 'btn-d3' && cloud) { cloud.on = !cloud.on; b.textContent = t(cloud.on ? 'd3.pause' : 'd3.play'); }
  else if (d.load) { const r = st.runs.find(x => x.n === +d.load!); if (r && !live) { if (r !== last) { held = false; planes = {}; cloud = null; hist = null; } last = r; st.inp = clone(r.inp); msg = null; st.tab = 'scheme'; tabMarks(); rebuild(); save(); all(); } }
  else if (d.drop) { st.runs = st.runs.filter(x => x.n !== +d.drop!); save(); pane(); } else if (b.id === 'btn-clear') { st.runs = []; save(); pane(); }
}
function change(el: HTMLInputElement): void {
  if (el.id === 'file') {
    const f = el.files?.[0]; el.value = ''; if (!f) return;
    void f.text().then(s => { const o = JSON.parse(s) as { inp?: unknown }; if (!o || typeof o.inp !== 'object') throw new Error('no inputs'); st.inp = clean(o.inp); msg = null; rebuild(); save(); all(); }).catch(() => { msg = { cls: 'err', txt: () => t('m.badfile') }; status(); }); return;
  }
  const v = parseFloat(el.value.replace(',', '.')), row = el.dataset.row, k = el.dataset.k;
  if (row) { const key = row + el.dataset.n + el.dataset.f, lab = t('w.' + el.dataset.f), max = el.dataset.f === 'q' ? 1e6 : 6000, lo = el.dataset.f === 'y' || el.dataset.f === 'z' ? -6000 : el.dataset.f === 'q' ? 0 : 1; check(el, key, v, lo, max, 0, lab, () => { (st.inp[row as 'wins' | 'pipes'] as unknown as Record<string, number>[])[+el.dataset.n!][el.dataset.f!] = v; }); } else if (k) {
    const f = FIELD[k]; check(el, k, v, f.min, f.max, f.dec, t(f.label), () => { (st.inp as unknown as Record<string, number>)[k] = f.dec === 0 && f.k === 'nP' ? Math.round(v) : v; });
    if (k === 'shF' && !bad.size) rebuild();
  }
  changed();
}
function check(el: HTMLInputElement, key: string, v: number, lo: number, hi: number, dec: number, label: string, set: () => void): void {
  if (v >= lo && v <= hi) { bad.delete(key); el.removeAttribute('aria-invalid'); set(); } else { el.setAttribute('aria-invalid', 'true'); bad.set(key, () => t('bad.field', { f: label, v: `${num(lo, dec)} … ${num(hi, dec)}` })); }
}
function bind(): void {
  document.addEventListener('click', e => { if ((e.target as Element).id === 'rback') { railOpen(false); return; } const b = (e.target as Element).closest('button'); if (b) click(b); });
  document.addEventListener('change', e => { const el = e.target as HTMLInputElement; if (el.tagName === 'INPUT' && !el.dataset.pos) change(el); });
  document.addEventListener('input', e => { const el = e.target as HTMLInputElement, a = el.dataset?.pos as 'x' | 'y' | 'z' | undefined, m = metaNow(); if (!a || !m) return; st.pos[a] = +el.value; $('cap-' + a).textContent = t(VIEWS.find(v => v[0] === a)![1], { v: num(mmOf(m, a), 0) }); want(a); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { railOpen(false); menuOpen(false); } });
  document.addEventListener('pointerdown', e => { if ($('menu').classList.contains('open') && !(e.target as Element).closest('#menu, #btn-more')) menuOpen(false); });
  document.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.dataset?.g) { st.open[d.dataset.g] = d.open; save(); } }, true);
  // turning and zooming the 3D view
  const pts = new Map<number, [number, number]>(); let gap = 0;
  document.addEventListener('pointerdown', e => { if ((e.target as Element).id !== 'cv3') return; (e.target as Element).setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); gap = 0; });
  document.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p || !cloud) return;
    if (pts.size === 1) { cloud.az -= (e.clientX - p[0]) * 0.008; cloud.el = Math.min(1.5, Math.max(-0.2, cloud.el + (e.clientY - p[1]) * 0.008)); }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) cloud.zoom = Math.min(8, Math.max(0.4, cloud.zoom * d / gap)); gap = d; }
  });
  for (const n of ['pointerup', 'pointercancel'] as const) document.addEventListener(n, e => { pts.delete(e.pointerId); gap = 0; });
  document.addEventListener('wheel', e => { if ((e.target as Element).id !== 'cv3' || !cloud) return; e.preventDefault(); cloud.zoom = Math.min(8, Math.max(0.4, cloud.zoom * Math.exp(-e.deltaY * 0.0012))); }, { passive: false });
  let rs = 0; window.addEventListener('resize', () => { clearTimeout(rs); rs = window.setTimeout(() => { if (!live || st.tab !== 'd3') pane(); }, 150); });
  window.addEventListener('beforeunload', e => { if (live) e.preventDefault(); });
}

// ---------------------------------------------------------------- start
const SCRIPT_SRC = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null)?.textContent ?? '' : '';
if (typeof document === 'undefined') workerMain();
else {
  load(); setLang(st.lang); document.documentElement.lang = st.lang; applyTheme(); shell(); bind();
  wk = new Worker(URL.createObjectURL(new Blob([SCRIPT_SRC], { type: 'text/javascript' })));
  wk.onmessage = e => heard(e.data as Tell);
  wk.onerror = e => { msg = { cls: 'err', txt: () => esc(e.message || 'worker') }; live = null; all(); };
  ask({ t: 'probe' }); all();
}

