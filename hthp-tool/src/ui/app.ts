// Application shell: input rail, KPI strip, tabs. Every change of an input is sent to the calculation worker
// (CoolProp in WebAssembly); the page shows the latest answer.
import { DEFAULTS, cmpOn, setPar, evalPar, NeedBatch, type Inputs, type Result, type CycleType, type CmpRow } from '../core/cycle';
import { CMP_KINDS, CMP_SRC, CMPS, cmpById, cmpMakers, cmpList, cmpDefault, parseCmpFile, addCmps, clearCmps, cmpFile, type Cmp, type CmpKind, type CmpFile } from '../core/comp';
import { FLUIDS, onBeat, CLASSES, specName, specSafety, normSpec, type FluidSpec, type SafetyClass } from '../core/fluid';
import { compute, type CalcOut } from '../core/engine';
import { heAddr, heGo, heSave, heButtons, heNormUrl } from './he';
import { initCP, cpReady, cpHealthy, reloadCP } from '../core/cp';
import { candidates, evalSafe, rank, mergeRows, selList, selCount, selStages, casStages, isTabSt, tern, npOf, failRow, selCycs, SEL_CYCS, SEL_DESC, SEL_DEFAULT, type SelKey, type SelOpts, type SelRow, type SelSort, type SelSpec } from '../core/select';
import { t, ts, num, setLang, getLang, type Lang } from './i18n';
import { plotSize, esc, plot } from './plot';
import { scheme } from './scheme';
import { phPlot, tsPlot, hxPlot, presPlot, t2Plot, exBars, hxName, circName } from './dia';
import { pipeRows, pipeTab, pipeReport, psOf, PIPE_DEFAULT, type PipeSet } from './pipes';
import { orderedIds, pointNo } from './points';
import { buildXlsx, saveFile } from './export';
import { pageOps, buildVectorPdf } from './pdf';
import { sheets, pages, edName, edAgg, suctionSum, type ReportData } from './report';
import { info } from './info';

declare const __APP_VERSION__: string;
type Theme = 'auto' | 'light' | 'dark';
interface State { inp: Inputs; mode: 'calc' | 'sel'; tab: string; lang: Lang; open: Record<string, boolean>; theme?: Theme; mix: Record<string, boolean>; sel: SelOpts; selSort: SelSort;
  cmpTy: CmpKind; cmpMk: string; cmpSort: { k: CmpKey; desc: boolean }; pipe: PipeSet;
  /** limits of the search pool: threads and memory, GB; null = automatic */
  perf?: { cores: number | null; memGB: number | null };
  /** address of the HE Calculation tool for "Size in HE" ('' or none = automatic) */
  heUrl?: string }
type CmpKey = 'mk' | 'm' | 'vol' | 'lam' | 'eta' | 'Qh' | 'W' | 'COP' | 'load';
const KEY = 'hthptool.v1';
const st: State = { inp: clone(DEFAULTS), mode: 'calc', tab: 'scheme', lang: 'uk', open: { 'g.cyc': true, 'g.fluid': true, 'g.src': true, 'g.sink': true, 'g.comp': true, 'g.pres': true }, mix: {}, sel: clone(SEL_DEFAULT), selSort: { k: 'COP', desc: true },
  cmpTy: 'co2t', cmpMk: '', cmpSort: { k: 'COP', desc: true }, pipe: { ...PIPE_DEFAULT } };
function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)); }
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (saved?.inp) { st.inp = { ...clone(DEFAULTS), ...saved.inp }; st.tab = saved.tab ?? st.tab; st.mode = saved.mode === 'sel' || saved.tab === 'sel' ? 'sel' : 'calc'; if (st.tab === 'sel') st.tab = 'scheme'; st.lang = saved.lang ?? st.lang; st.open = { ...st.open, ...(saved.open ?? {}) }; st.theme = saved.theme; st.mix = saved.mix ?? {}; st.sel = { ...st.sel, ...(saved.sel ?? {}) }; for (const k of ['fluid', 'fluidL'] as const) if (!st.inp[k]?.ids?.some(id => FLUIDS.some(f => f.id === id))) st.inp[k] = clone(DEFAULTS[k]); if (saved.selSort?.k in SEL_DESC) st.selSort = saved.selSort; if (!FLUIDS.some(f => f.id === st.sel.main && !f.nomix)) st.sel.main = 'R290'; if (CMP_KINDS.includes(saved.cmpTy)) st.cmpTy = saved.cmpTy; if (typeof saved.cmpMk === 'string') st.cmpMk = saved.cmpMk; if (saved.cmpSort?.k) st.cmpSort = saved.cmpSort; if (saved.pipe) st.pipe = { ...PIPE_DEFAULT, ...saved.pipe }; if (saved.perf) st.perf = saved.perf; if (typeof saved.heUrl === 'string') st.heUrl = saved.heUrl; }
} catch { /* fresh start */ }
// compressor models loaded by the user from their own files (the public edition ships none): kept in this browser
// apart from the calculation state
const CMP_KEY = 'hthptool.cmp.v1';
if (typeof document !== 'undefined') try { const f = JSON.parse(localStorage.getItem(CMP_KEY) || 'null') as CmpFile | null; if (f && Array.isArray(f.list)) addCmps(f); } catch { /* storage is optional */ }
/** stores the loaded models; false when the browser refuses (they then stay until the page is reloaded) */
const saveCmp = (): boolean => { try { if (CMPS.length) localStorage.setItem(CMP_KEY, JSON.stringify(cmpFile())); else localStorage.removeItem(CMP_KEY); return true; } catch { return false; } };
/** the chosen model leads its kind and maker; an unknown one falls back to a model of a kind that has some */
function fixCmp(): void {
  const c = cmpById(st.inp.cmp) ?? cmpById(DEFAULTS.cmp);
  if (c) { st.inp.cmp = c.id; st.cmpTy = c.ty; if (st.cmpMk && st.cmpMk !== c.mk) st.cmpMk = c.mk; return; }
  const ty = cmpList(st.cmpTy).length ? st.cmpTy : CMP_KINDS.find(k => cmpList(k).length);
  st.cmpMk = ''; if (ty) st.cmpTy = ty; st.inp.cmp = ty ? cmpDefault(ty)?.id ?? '' : '';
}
fixCmp();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } };

// ---------------------------------------------------------------- inputs
interface Field { k: keyof Inputs; label: string; min: number; max: number; step: number; unit: string; dec: number; when?: (i: Inputs) => boolean }
interface Group { g: string; items: Field[]; when?: (i: Inputs) => boolean; chk?: keyof Inputs; seg0?: { key: keyof Inputs; opts: [string, string][] }; seg?: { key: keyof Inputs; opts: [string, string][]; when?: (i: Inputs) => boolean; end?: string }; fluid?: 'fluid' | 'fluidL'; ro?: string; box?: 'cmp' }
const isCas = (i: Inputs) => i.cyc === 'cascade', isChain = (i: Inputs) => i.cyc === 'chainE' || i.cyc === 'chainEC' || i.cyc === 'chainC';
const ecoOn = (i: Inputs) => !isCas(i) && i.eco === 'on';
const mdl = (i: Inputs) => i.cmpMode === 'model', mdlOn = (i: Inputs) => mdl(i) && cmpOn(i);
const isAir = (i: Inputs) => i.srcM === 'air', isSteam = (i: Inputs) => i.sinkM === 'steam';
const isAirS = (i: Inputs) => i.sinkM === 'air';
const wSrc = (i: Inputs) => !isAir(i), wSink = (i: Inputs) => !isSteam(i);
// evaporator outlet as a vapour quality (the IHX boils the rest off): only for a circuit with an IHX
// (an IHX with ε 0 does nothing: the model then keeps the superheat, so the page shows it)
const ihxH = (i: Inputs) => i.ihx === 'on' && i.eps > 0, ihxLo = (i: Inputs) => isCas(i) && i.ihxL === 'on' && i.epsL > 0;
const anyIhx = (i: Inputs) => ihxH(i) || ihxLo(i);
const xLow = (i: Inputs) => i.evOut === 'x' && (isCas(i) ? ihxLo(i) : ihxH(i));
const xHigh = (i: Inputs) => isCas(i) && i.evOut === 'x' && ihxH(i);
const GROUPS: Group[] = [
  { g: 'g.fluid', fluid: 'fluid', items: [], ro: 'fluid' },
  { g: 'g.fluidL', fluid: 'fluidL', when: isCas, items: [], ro: 'fluidL' },
  { g: 'g.src', seg0: { key: 'srcM', opts: [['water', 'm.srcW'], ['air', 'm.srcA']] },
    items: [{ k: 'Tsi', label: 'f.in', min: -30, max: 150, step: 0.5, unit: '°C', dec: 1 }, { k: 'Tso', label: 'f.out', min: -35, max: 145, step: 0.5, unit: '°C', dec: 1, when: wSrc },
    { k: 'dTa', label: 'f.dTa', min: 0.5, max: 30, step: 0.5, unit: 'K', dec: 1, when: isAir }, { k: 'DTa', label: 'f.DTa', min: 1, max: 40, step: 0.5, unit: 'K', dec: 1, when: isAir },
    { k: 'RH', label: 'f.RH', min: 0, max: 100, step: 1, unit: '%', dec: 0, when: isAir },
    { k: 'dTe', label: 'f.dTe', min: 0.5, max: 20, step: 0.5, unit: 'K', dec: 1, when: wSrc }, { k: 'SH', label: 'f.SH', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => !xLow(i) },
    { k: 'xOut', label: 'f.xOut', min: 0.3, max: 1, step: 0.01, unit: '', dec: 2, when: i => anyIhx(i) && i.evOut === 'x' }], ro: 'src',
    seg: { key: 'evOut', opts: [['sh', 'm.evSH'], ['x', 'm.evX']], end: 'f.evOut', when: anyIhx } },
  { g: 'g.sink', seg0: { key: 'sinkM', opts: [['water', 'm.sinkW'], ['air', 'm.sinkA'], ['steam', 'm.sinkS']] },
    items: [{ k: 'Twi', label: 'f.in', min: -30, max: 190, step: 0.5, unit: '°C', dec: 1, when: wSink }, { k: 'Two', label: 'f.out', min: 5, max: 200, step: 0.5, unit: '°C', dec: 1, when: wSink },
    { k: 'RHs', label: 'f.RHs', min: 0, max: 100, step: 1, unit: '%', dec: 0, when: isAirS },
    { k: 'ps', label: 'f.ps', min: 0.1, max: 100, step: 0.1, unit: 'u.bara', dec: 2, when: isSteam }, { k: 'Tf', label: 'f.Tf', min: 1, max: 300, step: 0.5, unit: '°C', dec: 1, when: isSteam },
    { k: 'dTc', label: 'f.dTc', min: 0.5, max: 20, step: 0.5, unit: 'K', dec: 1 }, { k: 'scMin', label: 'f.scMin', min: 0, max: 20, step: 0.5, unit: 'K', dec: 1 },
    { k: 'Qh', label: 'f.Qh', min: 0.1, max: 100000, step: 1, unit: 'u.kW', dec: 1, when: i => !mdlOn(i) }], ro: 'sink',
    seg: { key: 'scMode', opts: [['water', 'm.scW'], ['min', 'm.scMin']], end: 'f.scMode', when: wSink } },
  { g: 'g.comp', seg: { key: 'cmpMode', opts: [['eta', 'm.cmpEta'], ['model', 'm.cmpModel']] }, box: 'cmp',
    items: [{ k: 'cmpN', label: 'f.cmpN', min: 1, max: 50, step: 1, unit: 'u.pcs', dec: 0, when: mdlOn }, { k: 'cmpF', label: 'f.cmpF', min: 20, max: 120, step: 1, unit: 'u.hz', dec: 0, when: mdlOn },
      { k: 'eta', label: 'f.eta', min: 0.2, max: 1, step: 0.01, unit: '', dec: 3, when: i => !mdlOn(i) }, { k: 'eta2', label: 'f.eta2', min: 0.2, max: 1, step: 0.01, unit: '', dec: 3, when: i => isCas(i) || ecoOn(i) }], ro: 'cmp' },
  { g: 'g.pres', seg: { key: 'pMode', opts: [['fixed', 'm.fixed'], ['opt', 'm.opt']] }, items: [{ k: 'pc', label: 'f.pc', min: 1, max: 300, step: 0.5, unit: 'u.bar', dec: 2, when: i => i.pMode === 'fixed' },
    { k: 'pMax', label: 'f.pMax', min: 5, max: 300, step: 1, unit: 'u.bar', dec: 1 }, { k: 'TdMax', label: 'f.TdMax', min: 50, max: 400, step: 1, unit: '°C', dec: 0 }], ro: 'pres' },
  { g: 'g.ihx', chk: 'ihx', items: [{ k: 'eps', label: 'f.eps', min: 0, max: 1, step: 0.01, unit: '', dec: 2 }] },
  { g: 'g.eco', chk: 'eco', when: i => !isCas(i), seg: { key: 'pmMode', opts: [['geo', 'm.geo'], ['opt', 'm.opt'], ['fixed', 'm.tm']] },
    items: [{ k: 'Tm', label: 'f.Tm', min: -30, max: 150, step: 0.5, unit: '°C', dec: 1, when: i => i.pmMode === 'fixed' }], ro: 'eco' },
  { g: 'g.cas', when: isCas, seg: { key: 'pLMode', opts: [['fixed', 'm.fixed'], ['opt', 'm.opt']] },
    items: [{ k: 'pcL', label: 'f.pcL', min: 1, max: 200, step: 0.5, unit: 'u.bar', dec: 2, when: i => i.pLMode === 'fixed' }, { k: 'dTcas', label: 'f.dTcas', min: 0.5, max: 20, step: 0.5, unit: 'K', dec: 1 },
      { k: 'SCL', label: 'f.SCL', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1 }, { k: 'SH2', label: 'f.SH2', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => !xHigh(i) }], ro: 'cas' },
  { g: 'g.ihxL', chk: 'ihxL', when: isCas, items: [{ k: 'epsL', label: 'f.eps', min: 0, max: 1, step: 0.01, unit: '', dec: 2 }] },
  { g: 'g.chain', when: isChain,
    items: [{ k: 'N', label: 'f.N', min: 2, max: 8, step: 1, unit: '', dec: 0 }] },
  { g: 'g.env', items: [{ k: 'T0', label: 'f.T0', min: -40, max: 50, step: 1, unit: '°C', dec: 1 }] },
];
const CYCLES: CycleType[] = ['single', 'cascade', 'chainE', 'chainEC', 'chainC'];
const FIELDS = () => GROUPS.flatMap(g => g.items);
const field = (k: string) => FIELDS().find(f => f.k === k)!;
const $ = (id: string) => document.getElementById(id)!;
const unit = (u: string) => (u.startsWith('u.') ? t(u) : u);
const lbl = (f: Field, i: Inputs) => {
  // the labels of the efficiencies follow the cycle
  if (f.k === 'eta') return t(isCas(i) ? 'f.etaL' : ecoOn(i) ? 'f.etaLP' : 'f.eta');
  if (f.k === 'eta2') return t(isCas(i) ? 'f.etaH' : 'f.etaHP');
  if (f.k === 'pc' && isCas(i)) return t('f.pcH');
  if (f.k === 'Tsi' && isAir(i)) return t('f.ain');
  // a cascade: which circuit leaves its evaporator wet
  if (f.k === 'xOut' && isCas(i)) return `${t('f.xOut')} (${t(xLow(i) && xHigh(i) ? 'f.xBoth' : xHigh(i) ? 'f.xH' : 'f.xL')})`;
  return t(f.label);
};

function fluidBox(key: 'fluid' | 'fluidL'): string {
  const spec = st.inp[key], mix = st.mix[key] ?? spec.ids.length > 1;
  let s = `<div class="seg" role="group"><button type="button" data-mix="${key}" data-val="0" aria-pressed="${!mix}">${t('fl.pure')}</button><button type="button" data-mix="${key}" data-val="1" aria-pressed="${mix}">${t('fl.mix')}</button></div>`;
  const opts = (sel: string, none: boolean) => (none ? `<option value=""${sel ? '' : ' selected'}>—</option>` : '') + FLUIDS.filter(f => !mix || !f.nomix || f.id === sel).map(f => `<option value="${f.id}"${f.id === sel ? ' selected' : ''}>${f.id}</option>`).join('');
  if (!mix) s += `<div class="fld"><label for="fl-${key}">${t('fl.fluid')}</label><select id="fl-${key}" data-flp="${key}">${opts(spec.ids[0], false)}</select></div>`;
  else {
    for (let k = 0; k < 3; k++) {
      const id = spec.ids[k] ?? '', w = spec.w[k] !== undefined ? +(spec.w[k] * 100).toFixed(2) : 0;
      s += `<div class="fld flc"><select data-flc="${key}" data-n="${k}" aria-label="${t('fl.comp')} ${k + 1}">${opts(id, k > 0)}</select><input type="number" data-flw="${key}" data-n="${k}" min="0" max="100" step="0.5" value="${id ? w : 0}" aria-label="${t('fl.frac')}"><span class="un">${t('fl.massp')}</span></div>`;
    }
    s += `<p class="ro warnc" id="mixsum-${key}" hidden></p>`;
  }
  return s;
}
/** the compressor model: kind, maker, model (the count and the frequency are ordinary fields) */
function cmpBox(): string {
  const i = st.inp, c = cmpById(i.cmp);
  // the models are not part of this page: the user loads a file of them, kept in this browser only
  const load = `<div class="cmpload"><button type="button" class="lnk" data-cmpload="1">${t(CMPS.length ? 'cmp.more' : 'cmp.load')}</button>`
    + (CMPS.length ? ` <button type="button" class="lnk" data-cmpclear="1">${t('cmp.clear')}</button>` : '')
    + `${info(t('cmp.loadn'))}<input type="file" id="file-cmp" accept=".json,application/json" multiple hidden></div>`
    + (cmpMsg ? `<p class="note" role="status">${esc(cmpMsg)}</p>` : '');
  if (!CMPS.length) return `<p class="ro">${t('cmp.none')}</p>` + load;
  if (!c) return load;
  if (!cmpOn(i)) return `<p class="ro">${t('cmp.na')}</p>` + load;
  const mks = cmpMakers(st.cmpTy), list = cmpList(st.cmpTy, st.cmpMk || undefined).slice().sort((a, b) => a.mk.localeCompare(b.mk) || a.vol - b.vol);
  let s = `<div class="fld fldw"><label for="cmp-ty">${t('cmp.kind')}</label><select id="cmp-ty" data-cmptys="1">` + CMP_KINDS.filter(k => cmpList(k).length).map(k => `<option value="${k}"${st.cmpTy === k ? ' selected' : ''}>${t('cmp.' + k)} · ${cmpList(k).length}</option>`).join('') + '</select></div>';
  s += `<div class="fld fldw"><label for="cmp-mk">${t('cmp.mk')}</label><select id="cmp-mk" data-cmpmk="1"><option value="">${t('cmp.allmk')}</option>${mks.map(m => `<option value="${esc(m)}"${m === st.cmpMk ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></div>`;
  const opt = (x: Cmp) => `<option value="${esc(x.id)}"${x.id === c.id ? ' selected' : ''}>${st.cmpMk ? '' : esc(x.mk) + ' '}${esc(x.m)} · ${num(x.vol, 1)} ${t('u.m3h')}</option>`;
  s += `<div class="fld fldw"><label for="cmp-m">${t('cmp.model')}</label><select id="cmp-m" data-cmpm="1">${list.some(x => x.id === c.id) ? '' : `<option value="" selected>—</option>`}${list.map(opt).join('')}</select></div>`;
  return s + load;
}
/** result of the last file load, shown under the button */
let cmpMsg = '';
/** compressor models from the user's files: added (the same kind, maker and model replaces), kept in the browser and
 *  passed to the workers */
async function loadCmpFiles(files: File[]): Promise<void> {
  const msg: string[] = []; let n = 0, skipped = 0;
  const before = CMPS.length;
  for (const f of files) {
    try { const r = parseCmpFile(await f.text()); addCmps(r.file); n += r.file.list.length; skipped += r.skipped; }
    catch (e) { const k = (e as Error).message; msg.push(t('cmp.err.' + (k === 'json' || k === 'empty' ? k : 'format')).replace('{f}', f.name)); }
  }
  if (n) {
    msg.unshift(t('cmp.ok').replace('{n}', String(n)).replace('{t}', String(CMPS.length)));
    if (skipped) msg.push(t('cmp.skip').replace('{n}', String(skipped)));
    if (!saveCmp()) msg.push(t('cmp.nostore'));
    cmpSync();
    if (!before || !cmpById(st.inp.cmp)) fixCmp();
  }
  cmpMsg = msg.join(' · ');
  changed(true);
}
function dropCmps(): void {
  clearCmps(); saveCmp(); cmpSync(); cmpMsg = ''; fixCmp(); changed(true);
}
/** the workers get the loaded models (a new worker gets them with its start) */
function cmpSync(): void {
  const m = { kind: 'db', db: cmpFile() };
  worker?.postMessage(m); for (const p of pool) p.w.postMessage(m);
}
/** group titles that follow the inputs */
const gTitle = (g: string, i: Inputs) => t(g === 'g.fluid' && isCas(i) ? 'g.fluidH' : g === 'g.src' && isAir(i) ? 'g.srcA' : g === 'g.sink' && isSteam(i) ? 'g.sinkS' : g === 'g.sink' && isAirS(i) ? 'g.sinkA' : g);
const segBox = (key: keyof Inputs, opts: [string, string][], hidden = false) => `<div class="seg" role="group" id="segbox-${String(key)}"${hidden ? ' hidden' : ''}>` + opts.map(([v, l]) => `<button type="button" data-seg="${String(key)}" data-val="${v}" aria-pressed="${String(st.inp[key]) === v}">${t(l)}</button>`).join('') + '</div>';
function rail(): string {
  let s = `<div class="sysbox"><span class="sysh">${t('g.cyc')}${info(t('cyc.note'))}</span><div class="seg vseg" role="group">`
    + CYCLES.map(c => `<button type="button" data-cyc="${c}" aria-pressed="${st.inp.cyc === c}">${t('cyc.' + c)}</button>`).join('') + '</div></div>';
  for (const g of GROUPS) {
    const chk = g.chk ? `<input type="checkbox" class="gchk" data-chk="${g.chk}" aria-label="${t(g.g)}"${st.inp[g.chk] === 'on' ? ' checked' : ''}>` : '';
    const title = gTitle(g.g, st.inp);
    s += `<details class="grp${g.chk && st.inp[g.chk] !== 'on' ? ' goff' : ''}" id="grp-${g.g.slice(2)}" data-g="${g.g}"${st.open[g.g] ? ' open' : ''}${g.when && !g.when(st.inp) ? ' hidden' : ''}><summary>${chk}<span>${title}</span></summary><div class="grp-in">`;
    if (g.fluid) s += `<div id="flbox-${g.fluid}">${fluidBox(g.fluid)}</div>`;
    if (g.seg0) s += segBox(g.seg0.key, g.seg0.opts);
    const segHtml = g.seg ? `<div class="seg" role="group" id="segbox-${g.seg.key}"${g.seg.when && !g.seg.when(st.inp) ? ' hidden' : ''}>` + g.seg.opts.map(([v, l]) => `<button type="button" data-seg="${g.seg!.key}" data-val="${v}" aria-pressed="${String(st.inp[g.seg!.key]) === v}">${t(l)}</button>`).join('') + '</div>' : '';
    if (g.seg && !g.seg.end) s += segHtml;
    if (g.box === 'cmp') s += `<div id="cmpbox"${mdl(st.inp) ? '' : ' hidden'}>${cmpBox()}</div>`;
    for (const f of g.items) s += `<div class="fld" id="fld-${f.k}"${f.when && !f.when(st.inp) ? ' hidden' : ''}><label for="n-${f.k}" id="lb-${f.k}">${esc(lbl(f, st.inp))}</label><input type="number" id="n-${f.k}" data-k="${f.k}" min="${f.min}" max="${f.max}" step="${f.step}" value="${+(st.inp[f.k] as number).toFixed(f.dec)}"><span class="un">${unit(f.unit)}</span></div>`;
    if (g.seg?.end) s += `<div class="segcap" id="segcap-${String(g.seg.key)}"${g.seg.when && !g.seg.when(st.inp) ? ' hidden' : ''}>${t(g.seg.end)}</div>` + segHtml;
    if (g.ro) s += `<p class="ro" id="ro-${g.ro}"></p>`;
    s += '</div></details>';
  }
  return s;
}
const TABS = ['scheme', 'cmp', 'ph', 'ts', 'hx', 'pres', 'ex', 'pts', 'pipe', 'mach'];
// short labels on the strip, the full name in the tooltip
const kpi = (id: string, key: string) => `<div class="kpi" id="kc-${id}" title="${esc(t(key))}"><span class="kl">${ts(key)}</span><span class="kv" id="k-${id}">—</span></div>`;
function shell(): void {
  const THEME_AUTO = '◐';
  $('app').innerHTML =
    `<header class="bar"><div class="brand"><strong>HTHP Calculation tool</strong><span class="sub">${t('app.sub')}</span><span class="ver">v${__APP_VERSION__}</span></div>`
    // phone: the menu folds behind the "more" button
    + `<button type="button" class="more" id="btn-more" aria-expanded="false" aria-controls="menu" aria-label="${t('mb.menu')}">⋯</button>`
    + `<nav class="menu" id="menu"><button type="button" id="btn-reset">${t('menu.reset')}</button><button type="button" id="btn-pdf">${t('menu.pdf')}</button><button type="button" id="btn-xlsx">${t('menu.xlsx')}</button><button type="button" id="btn-set" class="ico" title="${t('menu.set')}" aria-label="${t('menu.set')}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg><span class="lbl">${t('menu.set')}</span></button>`
    + `<div class="seg lang" role="group" aria-label="Language"><button type="button" data-lang="uk" aria-pressed="${st.lang === 'uk'}">UK</button><button type="button" data-lang="en" aria-pressed="${st.lang === 'en'}">EN</button></div>`
    + `<div class="seg lang theme" role="group">` + (['auto', 'light', 'dark'] as Theme[]).map(v => `<button type="button" data-theme-set="${v}" title="${t('th.' + v)}" aria-pressed="${(st.theme ?? 'auto') === v}">${{ auto: THEME_AUTO, light: '☀', dark: '☾' }[v]}</button>`).join('') + '</div></nav></header>'
    // two parts of the program: the calculation of a cycle and the search of a refrigerant
    + `<div class="modes" role="tablist">${(['calc', 'sel'] as const).map(m => `<button type="button" role="tab" data-mode="${m}" aria-selected="${st.mode === m}"><span class="mi">${m === 'calc' ? '⚙' : '⌕'}</span>${t('mode.' + m)}</button>`).join('')}</div>`
    // narrow screen: the parameters slide in from the left over the results; their head keeps the COP in view
    + `<div class="work"><aside class="rail" id="rail" aria-label="${t('mb.params')}"><div class="rhead"><b>${t('mb.params')}</b><span class="rh-v">COP <b id="r-cop">—</b></span><button type="button" class="rclose" id="btn-rclose">${t('mb.done')}</button></div><div class="rail-in" id="rail-in">${rail()}</div></aside>`
    + `<div class="rback" id="rback"></div><main class="main">`
    // narrow screen: a compact bar at the top with the parameters button and the main readings
    + `<div class="mbar"><button type="button" class="mpar" id="btn-rail" aria-controls="rail" aria-expanded="false">☰ ${t('mb.params')}</button><span class="mv">COP <b id="m-cop">—</b></span><span class="mv">Qh <b id="m-qh">—</b></span><span class="mst" id="m-st"></span></div>`
    + `<section class="kpis"><div class="kpi lead"><span class="kl">COP</span><span class="kv" id="k-cop">—</span></div>`
    + kpi('qh', 'k.Qh') + kpi('w', 'k.W') + kpi('qe', 'k.Qe') + kpi('ph', 'k.ph') + kpi('pe', 'k.pe') + kpi('pm', 'k.pm') + kpi('t2', 'k.t2') + kpi('vs', 'k.vs') + kpi('ex', 'k.ex') + kpi('mw', 'k.mw') + kpi('ms', 'k.ms') + '</section>'
    + `<div class="status" id="status" role="status"></div>`
    + `<div class="tabs" role="tablist">` + TABS.map(k => `<button type="button" role="tab" id="tab-${k}" data-tab="${k}" aria-selected="${st.tab === k}">${t('t.' + k)}</button>`).join('') + '</div>'
    + `<section class="pane" id="pane" role="tabpanel"></section><section class="selpage" id="selpage" hidden></section></main></div>`;
}
/** show or hide the groups and fields that depend on the cycle and the modes */
function refreshRail(): void {
  // the search: the inputs of every scheme chosen for it (optimum pressures, compressor by its efficiency)
  const sm = st.mode === 'sel', cs = selCycs(st.sel), vi: Inputs = sm ? { ...st.inp, cyc: cs[0], pMode: 'opt', pLMode: 'opt', cmpMode: 'eta' } : st.inp;
  const vis = (fn?: (i: Inputs) => boolean) => !fn || (sm ? cs.some(c => fn({ ...vi, cyc: c })) : fn(vi));
  for (const g of GROUPS) {
    const el = document.getElementById('grp-' + g.g.slice(2)); if (!el) continue;
    el.hidden = !vis(g.when) || (sm && (g.g === 'g.cyc' || g.g === 'g.fluid' || g.g === 'g.fluidL'));
    if (g.chk) el.classList.toggle('goff', st.inp[g.chk] !== 'on');
    if (g.seg) { const sb = document.getElementById('segbox-' + String(g.seg.key)), hid = !vis(g.seg.when) || (sm && (g.seg.key === 'pMode' || g.seg.key === 'cmpMode' || g.seg.key === 'pLMode')); if (sb) sb.hidden = hid; const cap = document.getElementById('segcap-' + String(g.seg.key)); if (cap) cap.hidden = hid; }
    for (const f of g.items) { const fe = document.getElementById('fld-' + f.k); if (fe) fe.hidden = !vis(f.when); const lb = document.getElementById('lb-' + f.k); if (lb) lb.textContent = lbl(f, vi); }
  }
  const sys = document.querySelector<HTMLElement>('.rail .sysbox'); if (sys) sys.hidden = sm;
  const cb = document.getElementById('cmpbox'); if (cb) { cb.hidden = sm || !mdl(st.inp); if (!cb.hidden) cb.innerHTML = cmpBox(); }
  const ctab = document.getElementById('tab-cmp'); if (ctab) ctab.hidden = sm || !mdlOn(st.inp);
  if (st.tab === 'cmp' && !mdlOn(st.inp)) st.tab = 'scheme';
  applyMode();
  for (const g of ['g.fluid', 'g.src', 'g.sink']) { const sp = document.querySelector(`#grp-${g.slice(2)} summary span`); if (sp) sp.textContent = gTitle(g, st.inp); }
  document.querySelectorAll<HTMLButtonElement>('[data-cyc]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cyc === st.inp.cyc)));
  document.querySelectorAll<HTMLButtonElement>('[data-seg]').forEach(b => b.setAttribute('aria-pressed', String(String(st.inp[b.dataset.seg as keyof Inputs]) === b.dataset.val)));
  const mach = document.getElementById('tab-mach'); if (mach) mach.hidden = !isChain(st.inp);
  if (st.tab === 'mach' && !isChain(st.inp)) st.tab = 'scheme';
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', String((x as HTMLElement).dataset.tab === st.tab)));
}
/** every chosen component has a share and the shares make 100 %; otherwise a line under them says what is missing */
function mixOk(key: 'fluid' | 'fluidL'): boolean {
  let sum = 0, empty = false, n = 0;
  for (let k = 0; k < 3; k++) {
    const sel = document.querySelector<HTMLSelectElement>(`[data-flc="${key}"][data-n="${k}"]`), inp = document.querySelector<HTMLInputElement>(`[data-flw="${key}"][data-n="${k}"]`);
    if (!sel?.value || !inp) continue;
    const v = parseFloat(inp.value); n++;
    if (!Number.isFinite(v) || v <= 0) empty = true; else sum += v;
  }
  const ok = n > 0 && !empty && Math.abs(sum - 100) < 0.01, msg = document.getElementById('mixsum-' + key);
  if (msg) { msg.hidden = ok; msg.textContent = ok ? '' : empty ? t('fl.empty') : `${t('fl.sum')} ${num(sum, 1)} % ≠ 100 %`; }
  return ok;
}
function dropShare(key: 'fluid' | 'fluidL', n: number): void {
  const inp = document.querySelector<HTMLInputElement>(`[data-flw="${key}"][data-n="${n}"]`);
  if (!inp) return;
  inp.value = '0';
  const rest = [0, 1, 2].filter(k => k !== n && document.querySelector<HTMLSelectElement>(`[data-flc="${key}"][data-n="${k}"]`)?.value);
  if (rest.length === 1) { const el = document.querySelector<HTMLInputElement>(`[data-flw="${key}"][data-n="${rest[0]}"]`); if (el) el.value = '100'; }
  else if (rest.length) balance(key, rest[0]);  // the first one keeps its share, the others take the rest
}
/** a share of the mixture typed in: the other components take the rest to 100 %, the last one first */
function balance(key: 'fluid' | 'fluidL', n: number): void {
  const at = (k: number) => ({ sel: document.querySelector<HTMLSelectElement>(`[data-flc="${key}"][data-n="${k}"]`), inp: document.querySelector<HTMLInputElement>(`[data-flw="${key}"][data-n="${k}"]`) });
  const me = at(n).inp, v = parseFloat(me?.value ?? '');
  if (!me || !Number.isFinite(v)) return;
  const x = Math.min(100, Math.max(0, v));
  const others = [0, 1, 2].filter(k => k !== n && at(k).sel?.value && at(k).inp).reverse();
  let need = 100 - x - others.reduce((a, k) => a + (parseFloat(at(k).inp!.value) || 0), 0);
  for (const k of others) {
    const el = at(k).inp!, old = parseFloat(el.value) || 0, nw = Math.min(100, Math.max(0, old + need));
    need -= nw - old; el.value = String(+nw.toFixed(2));
  }
}
function readSpec(key: 'fluid' | 'fluidL'): FluidSpec {
  const ids: string[] = [], w: number[] = [];
  for (let k = 0; k < 3; k++) {
    const sel = document.querySelector<HTMLSelectElement>(`[data-flc="${key}"][data-n="${k}"]`), inp = document.querySelector<HTMLInputElement>(`[data-flw="${key}"][data-n="${k}"]`);
    if (sel?.value && inp && parseFloat(inp.value) > 0) { ids.push(sel.value); w.push(parseFloat(inp.value) / 100); }
  }
  return ids.length ? normSpec({ ids, w }) : st.inp[key];
}

// ---------------------------------------------------------------- calculation (worker)
/** a worker from the page's own script; the address of the script is released once the worker has read it */
function newWorker(): Worker {
  const src = URL.createObjectURL(new Blob([SCRIPT_SRC], { type: 'text/javascript' })), w = new Worker(src);
  window.setTimeout(() => URL.revokeObjectURL(src), 60000);
  return w;
}
let worker: Worker | null = null, ready = false, reqId = 0, last: CalcOut | null = null, lastInp: Inputs | null = null, busy = false, timer = 0, busyTimer = 0;
const SCRIPT_SRC = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null)?.textContent ?? '' : '';
async function wasmBytes(): Promise<ArrayBuffer> {
  const b64 = document.getElementById('cpw')!.textContent!.trim(), bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const ds = new DecompressionStream('gzip');
  return new Response(new Blob([u]).stream().pipeThrough(ds)).arrayBuffer();
}
function workerMain(): void {
  const ctx = self as unknown as { onmessage: (e: MessageEvent) => void; postMessage: (m: unknown) => void };
  let latest: { id: number; inp: Inputs; par?: number } | null = null, running = false;
  // a calculation waiting for a batch of trial pressures from the pool (parallel optimizer, see NeedBatch)
  let wait: { id: number; res: (d: { res?: [number, unknown][]; fail?: boolean; abort?: boolean }) => void } | null = null;
  const computeP = async (d: { id: number; inp: Inputs; par?: number }): Promise<CalcOut | { err: string }> => {
    if (!d.par || d.par < 2) return compute(d.inp);
    const pre = new Map<string, Map<number, unknown>>();
    for (let round = 0; round < 500; round++) {
      let need: NeedBatch | null = null;
      setPar({ k: d.par, pre });
      try { return compute(d.inp); } catch (e) { if (e instanceof NeedBatch) need = e; else throw e; } finally { setPar(null); }
      const nb = need!;
      const r = await new Promise<{ res?: [number, unknown][]; fail?: boolean; abort?: boolean }>(res => { wait = { id: d.id, res }; ctx.postMessage({ kind: 'batch', id: d.id, key: nb.key, ps: nb.ps, inp: d.inp }); });
      wait = null;
      if (r.abort) return { err: 'aborted' };
      if (r.fail || !r.res) return compute(d.inp);           // no pool for it: the serial optimizer
      const m = pre.get(nb.key) ?? new Map<number, unknown>(); pre.set(nb.key, m);
      for (const [p, v] of r.res) m.set(p, v);
    }
    return compute(d.inp);
  };
  const run = async () => {
    if (!latest) { running = false; return; }
    const d = latest; latest = null; running = true;
    ctx.postMessage({ kind: 'work', what: 'calc', id: d.id });
    onBeat(() => ctx.postMessage({ kind: 'beat', id: d.id }));
    let out: CalcOut | { err: string };
    const t0 = Date.now();
    try { out = await computeP(d); if ('ms' in out) out.ms = Date.now() - t0; } catch (e) { out = { err: String((e as Error)?.message ?? e) }; }
    // CoolProp broke its memory during the calculation: a new instance of the module and the same calculation once
    // more; only if it breaks again the fluid is reported as one CoolProp cannot compute
    if (!cpHealthy()) {
      await reloadCP();
      try { out = compute(d.inp); } catch (e) { out = { err: String((e as Error)?.message ?? e) }; }
      if (!cpHealthy()) { out = { err: 'err.cp' }; await reloadCP(); }
    }
    onBeat(null);
    ctx.postMessage({ kind: 'res', id: d.id, out });
    setTimeout(run, 0);
  };
  const sel = selRunner((m: unknown) => ctx.postMessage(m));
  ctx.onmessage = async e => {
    const d = e.data;
    if (d.kind === 'init') {
      if (d.db) addCmps(d.db);
      try { await initCP(d.wasm); ctx.postMessage({ kind: 'ready' }); } catch (err) { ctx.postMessage({ kind: 'fail', err: String(err) }); }
    } else if (d.kind === 'db') { clearCmps(); addCmps(d.db); }
    else if (d.kind === 'calc') { latest = d; if (wait) wait.res({ abort: true }); if (!running) { running = true; setTimeout(run, 0); } }
    else if (d.kind === 'batchr') { if (wait && wait.id === d.id) wait.res(d); }
    else if (d.kind === 'par1') {
      // one trial pressure of a parallel optimizer; a broken CoolProp module: a fresh one and the pressure once more
      const one = () => { try { return evalPar(d.inp, d.key, d.p); } catch { return 'err.calc'; } };
      let r = one();
      if (!cpHealthy()) { await reloadCP(); r = one(); if (!cpHealthy()) { r = 'err.cp'; await reloadCP(); } }
      ctx.postMessage({ kind: 'par1r', id: d.id, key: d.key, p: d.p, r });
    }
    else if (d.kind === 'sel') sel.start(d.id, d.inp, d.opts, d.from ?? 0, d.rows ?? []);
    else if (d.kind === 'sel1') { if (d.fresh) await reloadCP(); ctx.postMessage({ kind: 'sel1r', id: d.id, k: d.k, row: await evalSafe(d.inp, d.spec, d.peMin) }); }
    else if (d.kind === 'selstop') sel.stop(d.id);
  };
}
/** the search of a refrigerant, one candidate per turn of the event loop so that calculations and the stop button
 *  get through between them */
function selRunner(post: (m: unknown) => void) {
  let job: { id: number; inp: Inputs; opts: SelOpts; list: SelSpec[]; rows: SelRow[]; k: number; stop: boolean } | null = null;
  const step = async () => {
    const j = job; if (!j) return;
    if (j.k >= j.list.length) j.list = selList(j.opts, j.rows);       // the next stage or scheme
    if (j.stop || j.k >= j.list.length) { post({ kind: 'seld', id: j.id, stopped: j.stop }); job = null; return; }
    post({ kind: 'work', what: 'sel', id: j.id, k: j.k });
    const row = await evalSafe(j.inp, j.list[j.k], j.opts.peMin);
    if (job !== j) return;
    j.rows.push(row); j.k++;
    if (j.k >= j.list.length) j.list = selList(j.opts, j.rows);
    post({ kind: 'selp', id: j.id, k: j.k, n: j.k >= j.list.length ? j.list.length : Math.max(j.list.length, selCount(j.opts)), row });
    setTimeout(step, 0);
  };
  return {
    start(id: number, inp: Inputs, opts: SelOpts, from = 0, rows: SelRow[] = []) { const busy = !!job; const rs = rows.slice(0, from); job = { id, inp, opts, list: selList(opts, rs), rows: rs, k: from, stop: false }; if (!busy) setTimeout(step, 0); },
    stop(id: number) { if (job && job.id === id) job.stop = true; },
  };
}
/** a worker with CoolProp loaded */
async function spawn(): Promise<Worker> {
  if (!SCRIPT_SRC || typeof Worker === 'undefined') throw new Error('no worker');
  const wasm = await wasmBytes();
  return new Promise<Worker>((res, rej) => {
    const w = newWorker();
    w.onmessage = e => {
      const d = e.data;
      if (d.kind === 'ready') res(w);
      else if (d.kind === 'fail') rej(new Error(d.err));
      else if (w !== worker) return;
      else if (d.kind === 'work') watch(d);
      else if (d.kind === 'beat') {
        // a long calculation of inputs changed since: dropped with its worker, the newest inputs go to a fresh one
        if (cur?.what === 'calc' && cur.id === d.id && d.id !== reqId && busy) { void restart('stop'); return; }
        if (cur?.what === 'calc' && cur.id === d.id) {
          watch(cur, true);
          // a long calculation shows that it is alive
          if (busy && d.id === reqId) setStatus('busy', `${t('st.busy')} ${num((Date.now() - (cur?.t0 ?? Date.now())) / 1000, 0)} ${t('u.s')}`);
        }
      }
      else if (d.kind === 'res') {
        watch(null);
        if (d.id !== reqId) return;
        // CoolProp broke its own memory (a failed flash on a mixture): a fresh module and one more try
        if ('err' in d.out && CP_CRASH.test(d.out.err) && retried !== d.id) { retried = d.id; void restart('crash'); return; }
        busy = false;
        if ('err' in d.out) showErr(CP_CRASH.test(d.out.err) ? 'err.cpcrash' : d.out.err); else { last = d.out; lastInp = reqInp ?? clone(st.inp); render(); }
      }
      else if (d.kind === 'selp' || d.kind === 'seld') { watch(null); selMsg(d); }
      else if (d.kind === 'batch') parBatch(d);
    };
    w.onerror = ev => rej(ev);
    w.postMessage({ kind: 'init', wasm, db: cmpFile() }, [wasm]);
  });
}
async function startEngine(): Promise<void> {
  try { worker = await spawn(); ready = true; } catch {
    // no worker (or it failed): CoolProp on the page itself, the calculation blocks the page while it runs
    worker = null;
    await initCP(await wasmBytes());
    ready = true;
  }
}
// Watchdog. On some mixtures (propane / ammonia, for one) a CoolProp flash never returns; the worker is then stuck
// and nothing can reach it. A job that runs longer than its limit: the worker is dropped and a new one is started;
// a stuck candidate of the search is marked and the search goes on with the next one. A calculation beats while it
// builds isobars: a long one (a cascade of two mixtures) runs on as long as it beats, up to HANG_CALC_MAX_MS, and
// only HANG_CALC_MS without a beat counts as a hang.
const HANG_SEL_MS = 30000, HANG_CALC_MS = 90000, HANG_CALC_MAX_MS = 600000;
/** a job of the search counts as stuck after: a candidate of the single-stage cycle HANG_SEL_MS, a chain, a cascade
 *  or a table of a cascade circuit (ten points) four times that */
const hangOf = (j: SelSpec) => ((j.cyc ?? 'single') === 'single' && !isTabSt(j.st) ? 1 : 4) * HANG_SEL_MS;
let dog = 0, cur: { what: 'calc' | 'sel'; id: number; k?: number; t0?: number } | null = null, restarting = false;
function watch(w: { what: 'calc' | 'sel'; id: number; k?: number; t0?: number } | null, beat = false): void {
  clearTimeout(dog); cur = w;
  if (!w) return;
  if (!beat) w.t0 = Date.now();
  else if (Date.now() - (w.t0 ?? 0) > HANG_CALC_MAX_MS) { void restart('hang'); return; }
  dog = window.setTimeout(() => { void restart('hang'); }, w.what === 'sel' ? HANG_SEL_MS : HANG_CALC_MS);
}
/** messages of a CoolProp module whose memory is broken; the search marks such candidates, a calculation restarts it */
const CP_CRASH = /memory access|getWasmTableEntry|abort|RuntimeError|unreachable|table index/i;
let retried = -1;
async function restart(why: 'hang' | 'stop' | 'crash'): Promise<void> {
  if (!worker || restarting) return;
  restarting = true; clearTimeout(dog); parJ = null;
  const was = cur; cur = null;
  worker.terminate(); worker = null; ready = false;
  const calcHung = why === 'hang' && was?.what === 'calc' && was.id === reqId;
  if (calcHung) busy = false;
  try { worker = await spawn(); ready = true; } catch (e) { restarting = false; setStatus('err', `${t('st.nocp')}: ${esc(String(e))}`); return; }
  restarting = false;
  if (calcHung) showErr('err.hang');
  else if (why === 'crash' && busy) { reqId++; retried = reqId; reqInp = clone(st.inp); worker.postMessage({ kind: 'calc', id: reqId, inp: reqInp }); }
  else if (busy) { busy = false; calc(); }                        // the calculation that waited behind the stuck job
}
/** the inputs of the calculation under way: its result belongs to them, not to what was typed since */
let reqInp: Inputs | null = null;
function calc(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (!ready) return;
    reqId++; busy = true; reqInp = clone(st.inp);
    parJ = null;                                                  // trial pressures of an older calculation are not needed any more
    clearTimeout(busyTimer); busyTimer = window.setTimeout(() => { if (busy) { setStatus('busy', t('st.busy')); stale(true); } }, 250);
    if (worker) worker.postMessage({ kind: 'calc', id: reqId, inp: reqInp, par: parK() });
    else setTimeout(() => { try { last = compute(st.inp); lastInp = reqInp; busy = false; render(); } catch (e) { busy = false; showErr(String(e)); } }, 20);
  }, 120);
}
function showErr(msg: string): void {
  stale(false);
  const txt = msg.startsWith('err.') ? errText(msg) : `${t('err.calc')}: ${esc(msg)}`;
  setStatus('err', txt);
  // nothing of an earlier calculation stays on the screen or goes into a report
  last = null; lastInp = null;
  for (const k of ['qh', 'w', 'qe', 'ph', 'pe', 'pm', 't2', 'vs', 'ex', 'mw', 'ms']) setK(k, '—');
  document.getElementById('kc-w')?.classList.remove('bad');
  const kc = document.getElementById('k-cop'); if (kc) kc.textContent = '—'; setMini('—', '—');
  readouts(null);
  // the pane says the same, not a message left from an earlier calculation
  if (st.mode === 'calc') { const p = document.getElementById('pane'); if (p) p.innerHTML = `<p class="msg">${txt}</p>`; }
}

// ---------------------------------------------------------------- refrigerant search (single-stage)
let selRes: { id: number; key: string; rows: SelRow[]; n: number; running: boolean; stopped: boolean; lastName: string; inp: Inputs; opts: SelOpts; stopReq?: boolean } | null = null, selId = 0;
let localSel: ReturnType<typeof selRunner> | null = null;
/** the conditions of a search: everything but the fluid and the cycle */
const selKey = () => JSON.stringify({ ...st.inp, fluid: null, fluidL: null, cyc: null, pMode: null, pc: null, sel: st.sel });
// The search runs on a pool of its own workers, one candidate per worker at a time, so that it uses the cores of
// the computer and the calculation worker stays free. Candidates are independent; a stage of the ternary search
// starts when the stage before it is complete (its list follows from those rows). A worker stuck in CoolProp is
// dropped (its candidate marked) and replaced.
interface PoolJob { id: number; k: number; spec: SelSpec; again?: boolean }
interface PoolW { w: Worker; job: PoolJob | null; dog: number; pj: { id: number; key: string; p: number } | null }
let pool: PoolW[] = [], poolSize = 0, poolIdle = 0, sel: { id: number; list: SelSpec[]; next: number; out: number; again: PoolJob[] } | null = null, wasmBuf: Promise<ArrayBuffer> | null = null;
// The size of the pool: the settings give the most threads and the most memory (automatic: one logical processor
// left to the page and the calculation, half of the memory the browser reports, which it caps at 8 GB). A worker with
// CoolProp and its tables takes up to WORKER_MB.
const WORKER_MB = 250;
const hwCores = () => (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
const devGB = (): number | undefined => (typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }).deviceMemory : undefined);
const autoCores = () => Math.max(1, hwCores() - 1), autoMem = () => { const g = devGB(); return g ? Math.max(0.5, g / 2) : 2; };
const perfCores = () => Math.max(1, Math.min(hwCores(), st.perf?.cores ?? autoCores()));
const perfMem = () => Math.max(0.25, st.perf?.memGB ?? autoMem());
const poolN = () => Math.max(1, Math.min(perfCores(), Math.floor(perfMem() * 1024 / WORKER_MB)));
/** fewer threads allowed: the idle workers above the limit stop now, the busy ones when their candidate is done */
function poolTrim(): void {
  const n = poolN();
  while (pool.length > n) { const p = pool.find(x => !x.job && !x.pj); if (!p) break; p.w.terminate(); pool = pool.filter(x => x !== p); }
}
async function poolSpawn(): Promise<PoolW | null> {
  if (!SCRIPT_SRC || typeof Worker === 'undefined') return null;
  wasmBuf ??= wasmBytes();
  const wasm = (await wasmBuf).slice(0);
  return new Promise<PoolW | null>(res => {
    const w = newWorker(), p: PoolW = { w, job: null, dog: 0, pj: null };
    w.onmessage = e => {
      const d = e.data;
      if (d.kind === 'ready') res(p);
      else if (d.kind === 'fail') { w.terminate(); res(null); }
      else if (d.kind === 'sel1r') poolDone(p, d.id, d.row);
      else if (d.kind === 'par1r') parDone(p, d);
    };
    w.onerror = () => { w.terminate(); res(null); };
    w.postMessage({ kind: 'init', wasm, db: cmpFile() }, [wasm]);
  });
}
/** keep the pool full: the missing workers start together */
function poolFill(): void {
  while (sel && pool.length + poolSize < poolN()) {
    poolSize++;
    void poolSpawn().then(p => { poolSize--; if (p) { pool.push(p); poolFeed(); } else if (!pool.length && !poolSize) selLocal(); });
  }
}
function poolFeed(): void {
  const S = sel, R = selRes;
  if (!S || !R || R.id !== S.id) return;
  if (S.next >= S.list.length && !S.out && !S.again.length) {
    // a stage is complete: the next one of a ternary search, or the end
    S.list = selList(R.opts, R.rows);
    if (R.stopReq || S.next >= S.list.length) { R.running = false; R.stopped = !!R.stopReq; if (!R.stopReq) R.n = R.rows.length; sel = null; poolRest(); selRender(); return; }
  }
  for (const p of pool) {
    if (p.job || p.pj || R.stopReq || (S.next >= S.list.length && !S.again.length)) continue;
    const j: PoolJob = S.again.shift() ?? { id: S.id, k: S.next, spec: S.list[S.next++] };
    p.job = j; S.out++;
    p.dog = window.setTimeout(() => poolHang(p), hangOf(j.spec));
    p.w.postMessage({ kind: 'sel1', id: S.id, k: j.k, spec: j.spec, inp: R.inp, peMin: R.opts.peMin, fresh: !!j.again });
  }
  if (R.stopReq && !S.out) { R.running = false; R.stopped = true; sel = null; poolRest(); selRender(); }
}
/** a pool left idle for a minute gives its memory back; the next search starts it again */
function poolRest(): void {
  clearTimeout(poolIdle);
  poolIdle = window.setTimeout(() => { if (!sel && !parJ) { for (const p of pool) p.w.terminate(); pool = []; } }, 60000);
}
function poolDone(p: PoolW, id: number, row: SelRow): void {
  clearTimeout(p.dog);
  const j = p.job; p.job = null;
  if (!j || !sel || j.id !== sel.id || !selRes || selRes.id !== id) { poolFeed(); return; }
  sel.out--;
  poolTrim();
  selRes.rows.push(row); selRes.lastName = t('sel.c.' + (row.cyc ?? 'single')) + ': ' + row.name;
  const L = sel.list.length;
  selRes.n = Math.max(L, selCount(selRes.opts));
  poolFeed(); selRender();
}
function poolHang(p: PoolW): void {
  const j = p.job; p.w.terminate(); pool = pool.filter(x => x !== p);
  // a hang, like a broken module, often comes from the candidates the worker ran before: once more on a fresh worker
  if (j && !j.again && sel && j.id === sel.id) { clearTimeout(p.dog); sel.out--; sel.again.push({ ...j, again: true }); }
  else if (j) poolDone({ ...p, job: j }, j.id, failRow(j.spec, 'sel.hang'));
  poolFill();
}
// Parallel optimizer of a calculation (see NeedBatch in the core): the calculation worker asks for a batch of trial
// pressures, the pool evaluates them one per worker, the batch goes back whole. Only for mixtures (a pure fluid is
// done in a fraction of a second, less than starting the workers takes) and not while a search holds the pool. A stuck
// worker or a pool that cannot start sends the calculation back to its serial optimizer.
const HANG_PAR_MS = 90000;
let parJ: { id: number; key: string; inp: Inputs; ps: number[]; next: number; res: [number, unknown][] } | null = null;
function parK(): number {
  const i = st.inp, n = poolN(), mixed = (f: FluidSpec) => f.ids.filter((_, k) => (f.w[k] ?? 0) > 0).length > 1;
  if (!SCRIPT_SRC || typeof Worker === 'undefined' || sel || n < 2) return 0;
  if (i.cyc === 'cascade') return mixed(i.fluid) || mixed(i.fluidL) ? n : 0;
  return i.cyc === 'single' && i.pMode === 'opt' && mixed(i.fluid) ? n : 0;
}
function parBatch(d: { id: number; key: string; ps: number[]; inp: Inputs }): void {
  if (d.id !== reqId || sel) { worker?.postMessage({ kind: 'batchr', id: d.id, abort: d.id !== reqId, fail: true }); return; }
  parJ = { id: d.id, key: d.key, inp: d.inp, ps: d.ps, next: 0, res: [] };
  if (cur?.what === 'calc' && cur.id === d.id) watch(cur, true);
  clearTimeout(poolIdle);
  while (pool.length + poolSize < poolN()) {
    poolSize++;
    void poolSpawn().then(p => { poolSize--; if (p) { pool.push(p); parFeed(); if (sel) poolFeed(); } else if (!pool.length && !poolSize) parFail(); });
  }
  parFeed();
}
function parFeed(): void {
  const J = parJ; if (!J) return;
  for (const p of pool) {
    if (p.job || p.pj || J.next >= J.ps.length) continue;
    const pj = { id: J.id, key: J.key, p: J.ps[J.next++] };
    p.pj = pj; p.dog = window.setTimeout(() => parHang(p), HANG_PAR_MS);
    p.w.postMessage({ kind: 'par1', id: pj.id, key: pj.key, p: pj.p, inp: J.inp });
  }
}
function parDone(p: PoolW, d: { id: number; key: string; p: number; r: unknown }): void {
  clearTimeout(p.dog); p.pj = null;
  const J = parJ;
  if (J && J.id === d.id && J.key === d.key && J.ps.includes(d.p)) {
    J.res.push([d.p, d.r]);
    if (cur?.what === 'calc' && cur.id === d.id) watch(cur, true);       // the calculation is alive
    if (J.res.length >= J.ps.length) { parJ = null; worker?.postMessage({ kind: 'batchr', id: J.id, key: J.key, res: J.res }); poolRest(); }
  }
  parFeed(); if (sel) poolFeed();
}
function parFail(): void { const J = parJ; parJ = null; if (J) worker?.postMessage({ kind: 'batchr', id: J.id, fail: true }); }
function parHang(p: PoolW): void {
  const pj = p.pj, J = parJ;
  p.w.terminate(); pool = pool.filter(x => x !== p); p.pj = null;
  // a worker stuck on an older batch: the present one does not depend on it, a new worker takes its place
  if (J && pj && J.id === pj.id && J.key === pj.key) parFail(); else if (J && !pool.length) parFail(); else parFeed();
}
/** no workers at all: the search on the page itself */
function selLocal(): void {
  const R = selRes; if (!R || !sel) return;
  sel = null;
  localSel ??= selRunner((m: unknown) => selMsg(m as { kind: string; id: number })); localSel.start(R.id, R.inp, R.opts);
}
// ---------------------------------------------------------------- settings of the program
function setBody(): string {
  const g = devGB(), mems = [0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32], c = st.perf?.cores ?? null, m = st.perf?.memGB ?? null;
  const opt = (v: number | null, label: string, cur: number | null) => `<option value="${v ?? ''}"${v === cur ? ' selected' : ''}>${label}</option>`;
  return `<h3>${t('set.title')}</h3><p class="muted small">${t('set.note')}</p>`
    + `<label class="srow"><span>${t('set.cores')}</span><select id="set-cores">${opt(null, `${t('set.auto')} (${autoCores()})`, c)}${Array.from({ length: hwCores() }, (_, i) => opt(i + 1, String(i + 1), c)).join('')}</select></label>`
    + `<label class="srow"><span>${t('set.mem')}</span><select id="set-mem">${opt(null, `${t('set.auto')} (${num(autoMem(), 1)} ${t('u.gb')})`, m)}${mems.map(v => opt(v, `${num(v, v < 1 ? 1 : 0)} ${t('u.gb')}`, m)).join('')}</select></label>`
    + `<p class="small">${t('set.dev')}: ${hwCores()} ${t('set.lp')}, ${t('set.devmem')} ${g ? (g >= 8 ? `≥ 8 ${t('u.gb')} (${t('set.devmem8')})` : `${num(g, 1)} ${t('u.gb')}`) : t('set.nomem')}.<br>`
    + `${t('set.per')} ~${WORKER_MB} ${t('u.mb')}. ${t('set.res')}: <b id="set-n">${poolN()}</b>.</p>`
    + `<label class="srow"><span>${t('set.pround')}</span><select id="set-pround">${[0, 100, 1000].map(v => `<option value="${v}"${(st.inp.pRound ?? 0) === v ? ' selected' : ''}>${t('set.pround' + v)}</option>`).join('')}</select></label>`
    + `<p class="muted small">${t('set.proundNote')}</p>`
    + `<label class="srow scol"><span>${t('set.he')}</span><input type="text" id="set-he" spellcheck="false" value="${esc(st.heUrl ?? '')}" placeholder="${esc(heAddr(''))}"></label>`
    + `<p class="muted small">${t('set.heNote')}</p>`
    + `<div class="srow end"><button type="button" id="set-close">${t('set.close')}</button></div>`;
}
function setOpen(): void {
  let d = document.getElementById('setdlg') as HTMLDialogElement | null;
  if (!d) {
    d = document.createElement('dialog'); d.id = 'setdlg'; d.className = 'setdlg'; document.body.appendChild(d);
    d.addEventListener('change', e => {
      if ((e.target as Element).id === 'set-he') { const el = e.target as HTMLInputElement; st.heUrl = heNormUrl(el.value); el.value = st.heUrl; save(); return; }
      if ((e.target as Element).id === 'set-pround') { st.inp.pRound = +(e.target as HTMLSelectElement).value || 0; changed(); return; }
      const el = e.target as HTMLSelectElement, v = el.value === '' ? null : +el.value;
      const pf = { cores: st.perf?.cores ?? null, memGB: st.perf?.memGB ?? null };
      if (el.id === 'set-cores') pf.cores = v; else if (el.id === 'set-mem') pf.memGB = v;
      st.perf = pf;
      save(); poolTrim(); if (sel) poolFill();
      const n = document.getElementById('set-n'); if (n) n.textContent = String(poolN());
    });
    // a tap on the backdrop or the close button closes it (the dialog sits outside the app's own click handler)
    d.addEventListener('click', e => { const el = e.target as Element; if (el === d || el.id === 'set-close') d!.close(); });
  }
  d.innerHTML = setBody();
  d.showModal();
}
/** a plot of the results enlarged in a window, under the title of its card (and of its sub-heading) */
function plotOpen(svg: SVGSVGElement): void {
  let d = document.getElementById('plotdlg') as HTMLDialogElement | null;
  if (!d) {
    d = document.createElement('dialog'); d.id = 'plotdlg'; d.className = 'plotdlg'; document.body.appendChild(d);
    // a tap anywhere (the plot, the backdrop, the close button) closes it
    d.addEventListener('click', () => d!.close());
  }
  const card = svg.closest('.card');
  let sub = '';
  for (let el = svg.previousElementSibling; el; el = el.previousElementSibling) if (el.tagName === 'H4') { sub = el.innerHTML; break; } else if (el.tagName === 'H3') break;
  const head = (card?.querySelector('h3')?.innerHTML ?? '') + (sub ? ' · ' + sub : '');
  const big = svg.cloneNode(true) as SVGSVGElement;
  big.removeAttribute('style');
  d.innerHTML = `<div class="pdh"><h3>${head}</h3><button type="button" id="plot-close" aria-label="${esc(t('set.close'))}">✕</button></div>`;
  d.appendChild(big);
  d.showModal();
}
function selGo(): void {
  if (selRes?.running) { selStop(); return; }
  const id = ++selId, opts = clone(st.sel), inp = clone(st.inp);
  opts.cycs = selCycs(opts).filter(c => !cycOff(c));
  selRes = { id, key: selKey(), rows: [], n: selCount(opts), running: true, stopped: false, lastName: '', inp, opts };
  sel = { id, list: selList(opts, []), next: 0, out: 0, again: [] }; clearTimeout(poolIdle);
  if (!SCRIPT_SRC || typeof Worker === 'undefined') selLocal(); else { poolFeed(); poolFill(); }
  selRender();
}
function selStop(): void {
  if (!selRes) return;
  const R = selRes; R.stopReq = true;
  if (sel && sel.id === R.id) {
    // the workers busy with a candidate are dropped at once (a stuck one would not hear a stop); the pool refills
    // on the next search
    for (const p of pool) if (p.job) { clearTimeout(p.dog); p.w.terminate(); }
    pool = pool.filter(p => !p.job);
    sel = null; R.running = false; R.stopped = true; poolRest(); selRender();
  } else localSel?.stop(R.id);
}
function selMsg(d: { kind: string; id: number; row?: SelRow; k?: number; n?: number; stopped?: boolean }): void {
  if (!selRes || d.id !== selRes.id) return;
  if (d.kind === 'selp' && d.row) { selRes.rows.push(d.row); selRes.n = d.n ?? selRes.n; selRes.lastName = t('sel.c.' + (d.row.cyc ?? 'single')) + ': ' + d.row.name; }
  if (d.kind === 'seld') { selRes.running = false; selRes.stopped = !!d.stopped; }
  selRender();
}
/** a scheme the search cannot run under the current conditions: steam comes out of every condenser */
const cycOff = (c: CycleType) => isSteam(st.inp) && (c === 'chainEC' || c === 'chainC');
/** results of more than one scheme: a name carries its scheme */
const multiCyc = (rows: SelRow[]) => new Set(rows.map(r => r.cyc ?? 'single')).size > 1;
const selNm = (x: SelRow, multi: boolean) => (multi ? `${t('sel.c.' + (x.cyc ?? 'single'))} · ` : '') + x.name;
function selWhy(x: SelRow): string {
  if (x.ok) return x.pass ? (x.limited ? t('sel.lim') : '') : x.why === 'sel.wet' ? t('sel.wet') : `${t('sel.vac')} (${num(x.pe / 1e5, 2)} < ${num(st.sel.peMin, 2)} ${t('u.bar')})`;
  const e = x.err ?? '';
  if (e === 'sel.cpfail' || e.includes('memory access') || e.includes('abort') || e.includes('getWasmTableEntry') || e.includes('vector')) return t('sel.cpfail');
  if (e.includes('binary pair')) return t('sel.nobip');
  const c = e.split(': ')[0];
  if (c === 'err.evap' || c === 'err.gc' || c === 'err.cond') return t('sel.' + c);
  if (c === 'err.condw') return t('sel.err.cond');
  if (c === 'err.gctd' || c === 'err.gcp') return t('sel.' + c);
  return errText(e);
}
/** the part of the program on show */
function applyMode(): void {
  const sm = st.mode === 'sel';
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === st.mode)));
  for (const sel of ['.main > .kpis', '.main > .status', '.main > .tabs', '#pane']) { const e = document.querySelector<HTMLElement>(sel); if (e) e.hidden = sm; }
  const sp = document.getElementById('selpage'); if (sp) { sp.hidden = !sm; if (sm) sp.innerHTML = selPage(); }
  document.body.classList.toggle('mode-sel', sm);
}
function selRender(): void { if (st.mode === 'sel') { const sp = document.getElementById('selpage'); if (sp) sp.innerHTML = selPage(); } }
const CLS_COLOR: Record<SafetyClass, string> = { A1: '#2f8a57', A2L: '#c99a16', A2: '#d9711c', A3: '#c23b2b', B1: '#3a7cc4', B2L: '#7453b6' };
/** COP of the best candidates as bars coloured by their safety class */
function selChart(rows: SelRow[]): string {
  const top = rows.filter(x => x.pass).slice(0, 15), mc = multiCyc(rows);
  if (!top.length) return '';
  // a narrow screen gets a narrow drawing, so that its text keeps its size
  const narrow = typeof window !== 'undefined' && window.innerWidth < 700;
  const W = narrow ? 400 : 900, rh = narrow ? 26 : 24, x0 = (narrow ? 112 : 190) + (mc ? (narrow ? 60 : 130) : 0), x1 = W - (narrow ? 52 : 70), H = 34 + top.length * rh;
  const cMax = Math.max(...top.map(x => x.COP)), cMin = Math.min(...top.map(x => x.COP));
  const lo = Math.max(0, Math.floor((cMin - 0.25 * (cMax - cMin + 0.05)) * 20) / 20), hi = Math.ceil(cMax * 20) / 20 + 0.0001;
  const X = (c: number) => x0 + (x1 - x0) * (c - lo) / (hi - lo);
  let s = '';
  const step = hi - lo > 1 ? 0.25 : hi - lo > 0.4 ? 0.1 : 0.05;
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) s += `<line class="gl" x1="${X(v)}" x2="${X(v)}" y1="20" y2="${H - 6}"/><text class="tk" x="${X(v)}" y="14" text-anchor="middle">${num(v, step < 0.1 ? 2 : 1)}</text>`;
  top.forEach((x, k) => {
    const y = 24 + k * rh;
    s += `<text class="nm" x="${x0 - 8}" y="${y + 15}" text-anchor="end">${esc(selNm(x, mc))}</text>`
      + `<rect x="${x0}" y="${y + 3}" width="${Math.max(2, X(x.COP) - x0)}" height="${rh - 8}" rx="3" fill="${CLS_COLOR[x.cls]}"/>`
      + `<text class="vl" x="${X(x.COP) + 6}" y="${y + 15}">${num(x.COP, 3)}</text>`;
  });
  const leg = CLASSES.filter(c => top.some(x => x.cls === c)).map(c => `<span><i style="background:${CLS_COLOR[c]}"></i>${c}</span>`).join('');
  // folded by default; its state is kept like that of the input groups
  return `<details class="card spc" data-g="sel.chart"${st.open['sel.chart'] ? ' open' : ''}><summary><h3>${t('sel.top')}</h3></summary><div class="leg">${leg}</div><div class="zwrap"><svg class="selchart" viewBox="0 0 ${W} ${H}" role="img">${s}</svg></div></details>`;
}
/** the three best candidates by COP, suction volume and discharge temperature */
function selBest(rows: SelRow[]): string {
  const ok = rows.filter(x => x.pass); if (!ok.length) return '';
  const pick = (f: (x: SelRow) => number) => ok.reduce((a, b) => (f(b) < f(a) ? b : a));
  const cards: [string, SelRow, string][] = [
    ['sel.bcop', pick(x => -x.COP), `COP ${num(pick(x => -x.COP).COP, 3)}`],
    ['sel.bvs', pick(x => x.vs), `${num(pick(x => x.vs).vs, 3)} ${t('sel.vs')}`],
    ['sel.bt2', pick(x => x.T2), `t₂ ${num(pick(x => x.T2).T2, 1)} °C`],
  ];
  const all = rank(selRes!.rows, st.selSort), mc = multiCyc(rows);
  return `<div class="spbest">` + cards.map(([k, x, v]) => `<div class="card"><span class="kl">${t(k)}${mc ? ' · ' + t('sel.c.' + (x.cyc ?? 'single')) : ''}</span><b class="bn">${esc(x.name)}${x.bip ? ` <span title="${esc(t('w.bipest'))}">≈</span>` : ''}</b><span class="bv">${v} · ${x.cls}${x.est ? '*' : ''} · GWP ${num(x.gwp, 0)}</span><button type="button" class="lnk" data-take="${all.indexOf(x)}">${t('sel.take2')}</button></div>`).join('') + '</div>';
}
const pct = (w: number[]) => w.map(x => +(x * 100).toFixed(1)).join('/');
const mins = (ms: number) => `${num(ms / 60000, 1)} ${t('u.min')}`;
/** the COP over the composition triangle as a picture: every cell of the 10 % lattice whose three corners have a
 *  result is filled with the colour interpolated linearly between them (cells with a missing corner stay empty) */
function triFill(node: Map<string, number>, hue: (c: number) => number[], xy: (w: number[]) => number[], W: number, H: number): string {
  if (typeof document === 'undefined') return '';
  const S = 2, cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
  const g = cv.getContext('2d'); if (!g) return '';
  const img = g.createImageData(cv.width, cv.height), d = img.data;
  const rgb = (h: number, s: number, l: number) => { const f = (n: number) => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0) * 255, f(8) * 255, f(4) * 255]; };
  const at = (a: number, b: number) => node.get(a + ',' + b);
  const cell = (v: [number, number][]) => {
    const c = v.map(([a, b]) => at(a, b)); if (c.some(x => x === undefined)) return;
    const p = v.map(([a, b]) => xy([a / 10, b / 10, (10 - a - b) / 10]).map(z => z * S));
    const x0 = Math.floor(Math.min(p[0][0], p[1][0], p[2][0])), x1 = Math.ceil(Math.max(p[0][0], p[1][0], p[2][0]));
    const y0 = Math.floor(Math.min(p[0][1], p[1][1], p[2][1])), y1 = Math.ceil(Math.max(p[0][1], p[1][1], p[2][1]));
    const den = (p[1][1] - p[2][1]) * (p[0][0] - p[2][0]) + (p[2][0] - p[1][0]) * (p[0][1] - p[2][1]);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const l0 = ((p[1][1] - p[2][1]) * (x - p[2][0]) + (p[2][0] - p[1][0]) * (y - p[2][1])) / den;
      const l1 = ((p[2][1] - p[0][1]) * (x - p[2][0]) + (p[0][0] - p[2][0]) * (y - p[2][1])) / den, l2 = 1 - l0 - l1;
      if (l0 < -0.01 || l1 < -0.01 || l2 < -0.01 || x < 0 || y < 0 || x >= cv.width || y >= cv.height) continue;
      const [hh, ss, ll] = hue(l0 * c[0]! + l1 * c[1]! + l2 * c[2]!), [r, gg, bb] = rgb(hh, ss, ll), o = (y * cv.width + x) * 4;
      d[o] = r; d[o + 1] = gg; d[o + 2] = bb; d[o + 3] = 255;
    }
  };
  for (let a = 0; a < 10; a++) for (let b = 0; a + b < 10; b++) {
    cell([[a, b], [a + 1, b], [a, b + 1]]);
    if (a + b < 9) cell([[a + 1, b], [a, b + 1], [a + 1, b + 1]]);
  }
  g.putImageData(img, 0, 0);
  return `<image href="${cv.toDataURL('image/png')}" x="0" y="0" width="${W}" height="${H}"/>`;
}
const selTime = (rs: SelRow[]) => rs.reduce((a, r) => a + (r.ms ?? 0), 0);
/** one stage of a search: its number, whether it has started, its name and lines */
const stg = (k: number, on: boolean, name: string, lines: string[]) => `<div class="st${on ? ' on' : ''}"><b>${k}</b><div><span>${name}</span>${lines.filter(Boolean).map(l => `<small>${l}</small>`).join('')}</div></div>`;
const stgs = (items: string[]) => `<div class="card tstg" style="--n:${items.length}">${items.join('')}</div>`;
const ofSt = (rows: SelRow[], ...x: string[]) => rows.filter(r => x.includes(r.st ?? 'b'));
const good = (r: SelRow) => r.ok && r.pass;
const ofN = (k: number, n?: number) => (n === undefined ? `${k}` : `${Math.min(k, n)} / ${n}`);
/** the stages of a scheme with one fluid (single-stage cycle, chains): pure and binary, [ternary grid, refinement],
 *  exact polish */
function plainStages(o: SelOpts, rows: SelRow[], c: CycleType): string {
  const S = selStages(o, rows, c), bin = ofSt(rows, 'b'), t2 = ofSt(rows, 't'), t3 = ofSt(rows, 'r'), ex = ofSt(rows, 'e');
  const s1 = stg(1, true, t(o.mix ? 'sel.s1' : 'sel.s1p'), [`${ofN(bin.length, S.nb)} · ${mins(selTime(bin))}`, S.partners.length ? `${t('sel.prt')}: ${S.partners.join(', ')}` : '']);
  const sE = (k: number) => stg(k, S.ne > 0, t('sel.s4'), S.ne ? [`${S.ne} · ${mins(selTime(ex))}`] : ['—']);
  if (!tern(o)) return stgs(o.mix ? [s1, sE(2)] : [s1]);
  const edge = t2.filter(r => r.spec.ids.length === 2);
  return stgs([s1,
    stg(2, bin.length >= S.nb && S.nt > 0, t('sel.s2'), S.nt ? [`${ofN(t2.length, S.nt)} · ${mins(selTime(t2))}`, `${t2.filter(good).length} ${t('sel.solved')}`, edge.length ? `${t('sel.edge')}: ${edge.length}` : ''] : ['—']),
    stg(3, t3.length > 0, t('sel.s3'), t3.length ? [`${t3.length} · ${mins(selTime(t3))}`, S.best ? `${t('sel.bestt')}: ${S.best.spec.ids.join('/')} ${pct(S.best.spec.w)}` : ''] : ['—']),
    sE(4)]);
}
/** the stages of the cascade: circuit tables, the rest of the high tables, [ternary tables and their rest], cascades of
 *  the leading pairs, exact runs */
function casStagesHtml(o: SelOpts, rows0: SelRow[]): string {
  const S = casStages(o, rows0), rows = rows0.filter(r => r.cyc === 'cascade'), tm = (...x: string[]) => mins(selTime(ofSt(rows, ...x)));
  const out = [stg(1, true, t('sel.cs1'), [`${ofN(S.tab, 2 * S.n)} · ${tm('TL', 'TH')}`, t('sel.cs1n')])];
  out.push(stg(2, S.rh > 0 || S.nRH !== undefined, t('sel.cs2'), S.nRH === undefined ? ['—'] : [`${ofN(S.rh, S.nRH)} · ${tm('RH')}`]));
  if (tern(o)) {
    out.push(stg(3, S.nt !== undefined, t('sel.cs3'), S.nt === undefined ? ['—'] : [`${ofN(S.t, S.nt)} · ${tm('tL', 'tH')}`, S.pL.length ? `${t('sel.prtL')}: ${S.pL.join(', ')}` : '', S.pH.length ? `${t('sel.prtH')}: ${S.pH.join(', ')}` : '']));
    out.push(stg(4, S.nrH !== undefined, t('sel.cs4'), S.nrH === undefined ? ['—'] : [`${ofN(S.rH, S.nrH)} · ${tm('rH')}`]));
  }
  const k = out.length;
  out.push(stg(k + 1, S.nc !== undefined, t('sel.cs5'), S.nc === undefined ? ['—'] : [`${ofN(S.c, S.nc)} · ${tm('c')}`, S.best ? `${t('sel.bestt')}: ${esc(S.best.name)}` : '']));
  out.push(stg(k + 2, S.e > 0, t('sel.s4'), S.ne === undefined ? ['—'] : [`${ofN(S.e, S.ne)} · ${tm('e')}`]));
  return stgs(out);
}
/** a ternary search on a scheme with one fluid: the best triple against the pure main component and the best binary
 *  mixture, the COP of the best triple over its composition triangle and the best of every triple */
function ternPart(o: SelOpts, rows: SelRow[], c: CycleType): string {
  const S = selStages(o, rows, c), mr = mergeRows(rows), bin = ofSt(rows, 'b');
  const pure = bin.find(r => r.spec.ids.length === 1 && r.spec.ids[0] === o.main && r.ok);
  const bb = bin.filter(r => good(r) && r.spec.ids.length === 2 && r.spec.ids[0] === o.main).sort((a, b) => b.COP - a.COP)[0];
  const best = S.best, all = rank(selRes!.rows, st.selSort);
  if (!best) return '';
  const d = (a: number, b: number) => `${a >= b ? '+' : ''}${num((a / b - 1) * 100, 1)} %`;
  let h = `<div class="spbest"><div class="card"><span class="kl">${t('sel.tbest')}</span><b class="bn">${esc(best.spec.ids.join(' / '))}${best.bip ? ` <span title="${esc(t('w.bipest'))}">≈</span>` : ''}</b><span class="bv">${pct(best.spec.w)} % · COP ${num(best.COP, 3)} · ${best.cls}${best.est ? '*' : ''} · GWP ${num(best.gwp, 0)}</span><button type="button" class="lnk" data-take="${all.indexOf(best)}">${t('sel.take2')}</button></div>`
    + (pure ? `<div class="card"><span class="kl">${t('sel.vpure')} ${esc(o.main)}</span><b class="bn">${d(best.COP, pure.COP)}</b><span class="bv">COP ${num(pure.COP, 3)} → ${num(best.COP, 3)}</span></div>` : '')
    + (bb ? `<div class="card"><span class="kl">${t('sel.vbin')}</span><b class="bn">${d(best.COP, bb.COP)}</b><span class="bv">${esc(bb.spec.ids.join('/'))} ${pct(bb.spec.w)} · COP ${num(bb.COP, 3)}</span></div>` : '') + `</div>`;
  // the triangle of the best triple: corners main (top), partner 1 (left), partner 2 (right)
  const ids = best.spec.ids.join('|'), [A, B, C] = best.spec.ids, eid = B + '|' + C;
  const tri = mr.filter(r => r.spec.ids.join('|') === ids || r.spec.ids.join('|') === eid);
  const W = 520, H = 470, P = [[W / 2, 40], [60, 420], [W - 60, 420]];
  const xy = (w: number[]) => [0, 1].map(k => w[0] * P[0][k] + w[1] * P[1][k] + w[2] * P[2][k]);
  const w3 = (r: SelRow) => (r.spec.ids.length === 3 ? r.spec.w : [0, r.spec.w[0], r.spec.w[1]]);
  // COP at the nodes of the 10 % lattice: the triples, the binary mixtures on the three sides (main with each partner
  // from stage 1, the two partners from stage 2) and the pure fluids at the corners
  const node = new Map<string, number>(), nk = (a: number, b: number) => a + ',' + b;
  const put = (w: number[], v: number) => { const a = Math.round(w[0] * 10), b = Math.round(w[1] * 10); if (Math.abs(w[0] * 10 - a) < 1e-6 && Math.abs(w[1] * 10 - b) < 1e-6) node.set(nk(a, b), v); };
  for (const r of mr) {
    if (!good(r)) continue;
    const id = r.spec.ids, w = r.spec.w;
    if (id.join('|') === ids) put(w, r.COP);
    else if (id.length === 2 && id[0] === A && id[1] === B) put([w[0], w[1], 0], r.COP);
    else if (id.length === 2 && id[0] === A && id[1] === C) put([w[0], 0, w[1]], r.COP);
    else if (id.length === 2 && id[0] === B && id[1] === C) put([0, w[0], w[1]], r.COP);
    else if (id.length === 1) { const k = [A, B, C].indexOf(id[0]); if (k >= 0) put([0, 1, 2].map(j => (j === k ? 1 : 0)), r.COP); }
  }
  const cops = [...node.values(), ...tri.filter(good).map(r => r.COP)], cmin = Math.min(...cops), cmax = Math.max(...cops);
  const hue = (v: number) => { const q = (v - cmin) / (cmax - cmin || 1); return [200 - 160 * q, 0.6, (82 - 42 * q) / 100]; };
  const col = (v: number) => { const [hh, s2, l] = hue(v); return `hsl(${hh} ${s2 * 100}% ${l * 100}%)`; };
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="tri" role="img">` + triFill(node, hue, xy, W, H)
    + `<polygon points="${P.map(q => q.join(',')).join(' ')}" fill="none" stroke="var(--line)" stroke-width="1.5"/>`;
  for (let k = 1; k < 10; k++) {
    const a = k / 10;
    for (const [u, v] of [[[a, 1 - a, 0], [a, 0, 1 - a]], [[1 - a, a, 0], [0, a, 1 - a]], [[1 - a, 0, a], [0, 1 - a, a]]]) { const p = xy(u), q = xy(v); svg += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="rgba(255,255,255,.35)" stroke-width=".6"/>`; }
  }
  // the calculated compositions: invisible targets with their COP on hover, a cross where there is no solution
  for (const r of tri) {
    const [x, y] = xy(w3(r));
    svg += good(r) ? `<circle cx="${x}" cy="${y}" r="9" fill="transparent"><title>${esc(r.name)} · COP ${num(r.COP, 3)}</title></circle>` : `<text x="${x}" y="${y + 4}" text-anchor="middle" class="tx"><title>${esc(r.name)} · ${esc(selWhy(r))}</title>×</text>`;
  }
  { const [x, y] = xy(best.spec.w); svg += `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="var(--ink)" stroke-width="2.5"/><circle cx="${x}" cy="${y}" r="2.5" fill="var(--ink)"/><text x="${x + 13}" y="${y - 10}" class="tbv">${num(best.COP, 3)}</text>`; }
  svg += `<text x="${P[0][0]}" y="${P[0][1] - 14}" text-anchor="middle" class="tc">${esc(A)} 100 %</text><text x="${P[1][0] - 6}" y="${P[1][1] + 26}" class="tc">${esc(B)} 100 %</text><text x="${P[2][0] + 6}" y="${P[2][1] + 26}" text-anchor="end" class="tc">${esc(C)} 100 %</text></svg>`;
  // results of a search made before the side of the two partners was calculated: say why that band is blank
  const noEdge = !mr.some(r => r.spec.ids.join('|') === eid);
  const leg = `<div class="tleg"><span>${num(cmin, 2)}</span><i style="background:linear-gradient(90deg, ${col(cmin)}, ${col((cmin + cmax) / 2)}, ${col(cmax)})"></i><span>${num(cmax, 2)}</span><span class="muted">${t('sel.tleg')}${noEdge ? ' · ' + t('sel.tleg0') : ''}</span></div>`;
  // the best of every triple
  const trip: { name: string; r?: SelRow }[] = [];
  for (let i = 0; i < S.partners.length; i++) for (let j = i + 1; j < S.partners.length; j++) {
    const id = [o.main, S.partners[i], S.partners[j]].join('|');
    trip.push({ name: `${o.main} / ${S.partners[i]} / ${S.partners[j]}`, r: mr.filter(r => good(r) && r.spec.ids.join('|') === id).sort((a, b) => b.COP - a.COP)[0] });
  }
  trip.sort((a, b) => (b.r?.COP ?? 0) - (a.r?.COP ?? 0));
  const lo = (pure?.COP ?? Math.min(...trip.map(q => q.r?.COP ?? Infinity))) * 0.98, hi = Math.max(best.COP, ...trip.map(q => q.r?.COP ?? 0));
  const bar = (v: number) => `<div class="tb"><i style="width:${Math.max(3, (v - lo) / (hi - lo || 1) * 100)}%"></i></div>`;
  const line = (cls: string, name: string, r?: SelRow, w = true) => `<div class="trow ${cls}"><span class="tn">${esc(name)}</span>${r ? bar(r.COP) : '<div class="tb"></div>'}<span class="tvl">${r ? num(r.COP, 3) : '—'}</span><span class="muted">${r && w ? pct(r.spec.w) : ''}</span></div>`;
  const list = (pure ? line('ref', `${o.main} (${t('sel.pure1')})`, pure, false) : '') + (bb ? line('ref', `${t('sel.vbin')} ${bb.spec.ids.join('/')}`, bb) : '')
    + trip.map(q => line(q.r && q.r.spec.ids.join('|') === ids ? 'cur' : '', q.name, q.r)).join('');
  return h + `<div class="tgrid"><div class="card"><h3>${t('sel.tri')}: ${esc(best.spec.ids.join(' / '))}</h3>${svg}${leg}</div><div class="card"><h3>${t('sel.trips')}</h3>${list}<p class="muted small">${t('sel.tripn')}</p></div></div>`;
}
/** the results of one scheme: its stages, its best picks and (ternary, one fluid) its composition triangle; with
 *  several schemes each in a block of its own, open unless the user folded it */
function schBlock(o: SelOpts, rows0: SelRow[], c: CycleType, multi: boolean): string {
  const rows = rows0.filter(r => (r.cyc ?? 'single') === c), ranked = rank(rows, { k: 'COP', desc: true });
  const body = (c === 'cascade' ? casStagesHtml(o, rows0) : plainStages(o, rows, c)) + selBest(ranked) + (tern(o) && c !== 'cascade' ? ternPart(o, rows, c) : '');
  if (!multi) return body;
  const top = ranked.find(r => r.pass), g = 'sel.sch.' + c;
  return `<details class="schb" data-g="${g}"${st.open[g] === false ? '' : ' open'}><summary><h3>${t('cyc.' + c)}</h3>${top ? `<span class="muted small">COP ${num(top.COP, 3)} · ${esc(top.name)}</span>` : ''}</summary>${body}</details>`;
}
/** the results of a search: the best over all schemes (several schemes), then every scheme */
function selBlocks(o: SelOpts, rows: SelRow[], ranked: SelRow[]): string {
  const cs = selCycs(o), multi = cs.length > 1;
  return (multi ? `<h3 class="tsch">${t('sel.ball')}</h3>` + selBest(ranked) : '') + cs.map(c => schBlock(o, rows, c, multi)).join('');
}
/** the search page: conditions, filters, start, best picks, chart, table */
function selPage(): string {
  const o = st.sel, i = st.inp, n = selCount({ ...o, cycs: selCycs(o).filter(c => !cycOff(c)) }), vk = tern(o) ? 'tern' : o.mix ? 'bin' : 'pure', cs = selCycs(o).filter(c => !cycOff(c));
  const approx = tern(o) || cs.includes('cascade');
  const cond = `${t('s.src')} ${isAir(i) ? `${t('s.air')} ${num(i.Tsi, 1)} → ${num(i.Tsi - i.dTa, 1)} °C, φ ${num(i.RH, 0)} %, ΔT ${num(i.DTa, 1)} K` : `${num(i.Tsi, 1)} → ${num(i.Tso, 1)} °C`} · ${isSteam(i) ? `${t('s.steam')} ${num(i.ps, 2)} ${t('u.bar')} ${t('f.Tf').toLowerCase()} ${num(i.Tf, 1)} °C` : `${t('s.sink')} ${isAirS(i) ? t('s.air') + ' ' : ''}${num(i.Twi, 1)} → ${num(i.Two, 1)} °C${isAirS(i) ? `, φ ${num(i.RHs, 0)} %` : ''}`} · ${t('f.eta')} ${num(i.eta, 2)} · ${i.ihx === 'on' ? `${t('sel.ihx')} ε ${num(i.eps, 2)}` : t('sel.noihx')} · ${t(i.eco === 'on' ? 'sel.eco' : 'sel.noeco')} · ${cs.map(c => t('sel.c.' + c) + (c.startsWith('chain') ? ` (N ${i.N})` : '')).join(', ')}`;
  const opts = FLUIDS.filter(f => !f.nomix).map(f => `<option value="${f.id}"${f.id === o.main ? ' selected' : ''}>${f.id}</option>`).join('');
  let h = `<div class="sphead"><div><h2>${t('mode.sel')}</h2><p class="muted small">${t('sel.cond')}: ${cond}</p></div>`
    + `<div class="spgo"><button type="button" id="btn-sel" class="big">${selRes?.running ? t('sel.stop') : t('sel.go')}</button><span class="muted small">${t('sel.count')}: <b>${approx ? '≈' : ''}${n}</b>${tern(o) ? ' · ' + t('sel.slow3') : o.mix || cs.length > 1 ? ' · ' + t('sel.slow2') : ''}</span></div></div>`
    + `<div class="spfilt">`
    + `<div class="card"><h3>${t('sel.f.cyc')}</h3><div class="cycl">${SEL_CYCS.map(c => { const off = cycOff(c); return `<label class="chkl"${off ? ` title="${esc(t('sel.nosteam'))}"` : ''}><input type="checkbox" data-selcyc="${c}"${selCycs(o).includes(c) && !off ? ' checked' : ''}${off ? ' disabled' : ''}> ${t('cyc.' + c)}</label>`; }).join('')}</div></div>`
    + `<div class="card"><h3>${t('sel.f.var')}</h3><div class="seg vsel" role="group">${(['pure', 'bin', 'tern'] as const).map(v => `<button type="button" data-selv="${v}" aria-pressed="${v === vk}">${t('sel.v.' + v)}</button>`).join('')}</div>`
    + `<div class="serc"><label>${t('sel.main')}<select data-selk="main"${o.mix ? '' : ' disabled'}>${opts}</select></label>`
    + `<label>${t('sel.np')}<input type="number" data-selk="np" min="2" max="8" step="1" value="${npOf(o)}"${tern(o) ? '' : ' disabled'} class="npin"></label></div>`
    + (tern(o) ? `<p class="muted small vplan">${t('sel.tplan').replace('{b}', String(candidates(o).length)).replace('{p}', String(npOf(o))).replace('{t}', String(npOf(o) * (npOf(o) - 1) / 2 * 36)).replace('{e}', String(npOf(o) * (npOf(o) - 1) / 2 * 9))}</p>` : '') + `</div>`
    + `<div class="card"><h3>${t('sel.f.lim')}</h3><div class="serc"><label>${t('sel.pemin')}, ${t('u.bar')}<input type="number" data-selk="peMin" min="0" max="50" step="0.1" value="${o.peMin}"></label>`
    + `<label>${t('sel.gwp')} ≤<input type="number" data-selk="gwpMax" min="0" step="1" placeholder="${t('sel.nolim')}" value="${o.gwpMax ?? ''}"></label>`
    + `</div><div class="serc kindc"><label class="chkl"><input type="checkbox" data-selk="hc"${o.hc ? ' checked' : ''}> ${t('sel.hc')}</label><label class="chkl"><input type="checkbox" data-selk="syn"${o.syn ? ' checked' : ''}> ${t('sel.syn')}</label></div></div>`
    + `<div class="card"><h3>${t('sel.f.cls')}</h3><div class="chips">${CLASSES.map(c => `<label class="chip"><input type="checkbox" data-selcls="${c}"${o.cls.includes(c) ? ' checked' : ''}><i style="background:${CLS_COLOR[c]}"></i>${c}</label>`).join('')}</div></div>`
    + `</div>`;
  if (!selRes) return h + `<p class="note">${t('sel.note')}${selCycs(o).length > 1 ? ' ' + t('sel.cycn') : ''}</p>`;
  const R = selRes;
  if (R.running || R.stopped) h += `<div class="selprog"><progress max="${R.n}" value="${R.rows.length}"></progress><span>${R.rows.length} / ${R.n}${R.running ? ' · ' + esc(R.lastName) : ' · ' + t('sel.stopped')}</span></div>`;
  if (R.key !== selKey() && !R.running) h += `<p class="note warnc">${t('sel.stale')}</p>`;
  const ranked = rank(R.rows, { k: 'COP', desc: true });
  h += selBlocks(R.opts, R.rows, ranked) + selChart(ranked) + `<div class="card"><h3>${t('sel.all')}</h3>` + selTable() + '</div>';
  return h + `<p class="note">${t('sel.note')}${selCycs(o).length > 1 ? ' ' + t('sel.cycn') : ''}</p>`;
}
function selTable(): string {
  let h = '';
  if (!selRes) return h;
  const R = selRes;
  const rows = rank(R.rows, st.selSort), mc = multiCyc(rows), cops = rows.filter(x => x.ok).map(x => x.COP), best = Math.max(...cops, 0), worst = Math.min(...cops, best);
  // bars over the spread of the results, so that small differences show
  const bw = (c: number) => (best > worst ? 6 + 58 * (c - worst) / (best - worst) : 64);
  if (!rows.length) return h;
  const so = st.selSort, sh = (k: SelKey, label: string) => `<th${so.k === k ? ' aria-sort="' + (so.desc ? 'descending' : 'ascending') + '"' : ''}><button type="button" class="srt${so.k === k ? ' on' : ''}" data-ssort="${k}" title="${t('sel.sort')}">${label}<span>${so.k === k ? (so.desc ? '▼' : '▲') : '↕'}</span></button></th>`;
  h += `<div class="tw"><table class="pts sel"><thead><tr><th>№</th>${sh('name', t('sel.fluid'))}${mc ? `<th>${t('sel.cych')}</th>` : ''}${sh('cls', t('sel.clsh'))}${sh('gwp', 'GWP')}${sh('COP', 'COP')}${sh('etaEx', t('sel.ex'))}${sh('pc', `p<sub>h</sub>, ${t('u.bar')}`)}${sh('pe', `p<sub>e</sub>, ${t('u.bar')}`)}${sh('pr', 'p<sub>h</sub>/p<sub>e</sub>')}${sh('T2', 't₂, °C')}${sh('vs', t('sel.vs'))}<th>${t('sel.why')}</th><th></th></tr></thead><tbody>`;
  let n = 0;
  rows.forEach((x, i) => {
    const no = x.pass ? String(++n) : '', cur = (x.cyc ?? 'single') === st.inp.cyc && JSON.stringify(normSpec(x.spec)) === JSON.stringify(normSpec(st.inp.fluid))
      && (!x.specL || JSON.stringify(normSpec(x.specL)) === JSON.stringify(normSpec(st.inp.fluidL)));
    h += `<tr class="${x.pass ? '' : 'dim'}${cur ? ' cur' : ''}"><th>${no}</th><td>${esc(x.name)}${x.bip ? ` <span class="muted" title="${esc(t('w.bipest'))}">≈</span>` : ''}</td>${mc ? `<td class="cyc">${t('sel.c.' + (x.cyc ?? 'single'))}</td>` : ''}<td${x.est ? ` title="${t('sel.est')}"` : ''}>${x.cls}${x.est ? '*' : ''}</td><td>${num(x.gwp, 0)}</td>`
      + (x.ok ? `<td${x.rough ? ` class="rough" title="${esc(t('sel.rough'))}"` : ''}>${num(x.COP, 3)}<span class="cbar" style="width:${bw(x.COP).toFixed(1)}px"></span></td><td>${num(x.etaEx, 3)}</td><td>${num(x.pc / 1e5, 1)}</td><td>${num(x.pe / 1e5, 2)}</td><td>${num(x.pc / x.pe, 2)}</td><td${x.T2 > st.inp.TdMax ? ` class="notd" title="${esc(t('sel.notd'))}"` : ''}>${num(x.T2, 1)}${x.T2 > st.inp.TdMax ? '*' : ''}</td><td>${num(x.vs, 3)}</td>`
        : '<td>—</td><td></td><td></td><td></td><td></td><td></td><td></td>')
      + `<td class="why">${esc(selWhy(x))}</td><td>${x.ok ? `<button type="button" class="lnk" data-take="${i}">${t('sel.take')}</button>` : ''}</td></tr>`;
  });
  return h + '</tbody></table></div>' + (rows.some(x => x.rough) ? `<p class="muted small">${t('sel.roughn')}</p>` : '') + (rows.some(x => x.cyc === 'cascade') ? `<p class="muted small">${t('sel.casn')}</p>` : '') + (rows.some(x => x.ok && x.T2 > st.inp.TdMax) ? `<p class="muted small">* ${t('sel.notd')}</p>` : '');
}
/** ranked rows of the search for the report, if it was made for the current conditions */
function selForReport(): SelRow[] | null {
  if (!selRes || !selRes.rows.length || selRes.key !== selKey()) return null;
  const rows = rank(selRes.rows, st.selSort).filter(r => (r.cyc ?? 'single') === st.inp.cyc);
  return rows.length ? rows : null;
}
/** while a new result is being calculated the old readings, diagrams and tables are greyed out */
function stale(on: boolean): void { document.querySelector('.main')?.classList.toggle('stale', on); }
function setStatus(cls: 'ok' | 'busy' | 'warn' | 'err', html: string): void {
  const el = $('status'); el.className = 'status ' + cls; el.innerHTML = html;
  // the compact bar of a narrow screen: a mark of the state, the full text as its tooltip
  const m = document.getElementById('m-st');
  if (m) { m.className = 'mst ' + cls; m.textContent = { err: '✕', busy: '…', warn: '⚠', ok: '✓' }[cls]; m.title = el.textContent ?? ''; }
}
/** the parameters drawer of a narrow screen */
function railOpen(on: boolean): void {
  document.body.classList.toggle('rail-on', on);
  document.getElementById('btn-rail')?.setAttribute('aria-expanded', String(on));
  if (on) (document.querySelector('#rail .rclose') as HTMLElement | null)?.focus({ preventScroll: true });
}
/** the folded header menu of a phone */
function menuOpen(on: boolean): void {
  document.getElementById('menu')?.classList.toggle('open', on);
  document.getElementById('btn-more')?.setAttribute('aria-expanded', String(on));
}
/** COP and heat output in the compact bar and the drawer head */
function setMini(cop: string, qh: string): void {
  for (const id of ['m-cop', 'r-cop']) { const e = document.getElementById(id); if (e) e.textContent = cop; }
  const q = document.getElementById('m-qh'); if (q) q.textContent = qh;
}

// ---------------------------------------------------------------- rendering
const kW = (v: number, d = 1) => `${num(v / 1e3, d)} ${t('u.kW')}`;
const bar = (p: number) => `${num(p / 1e5, 2)} ${t('u.bar')}`;
function setK(id: string, v: string | null): void { const c = document.getElementById('kc-' + id); if (c) c.hidden = v === null; const e = document.getElementById('k-' + id); if (e && v !== null) e.textContent = v; }
function errText(code: string): string {
  const [c, ...rest] = code.split(': ');
  const s = t(c), m = /^#(\d+|L|H)$/.exec(rest.join(': '));
  return m ? `${m[1] === 'L' ? t('s.low') : m[1] === 'H' ? t('s.high') : t('s.mach') + ' ' + m[1]}: ${s}` : rest.length ? `${s} (${rest.join(': ')})` : s;
}
function render(): void {
  stale(false);
  if (!last) return;
  const { s } = last, r = s.r, inp = lastInp ?? st.inp;
  clearTimeout(busyTimer);
  if (!r.ok) {
    setStatus('err', errText(r.err ?? 'err.calc'));
    for (const k of ['qh', 'w', 'qe', 'ph', 'pe', 'pm', 't2', 'vs', 'ex', 'mw', 'ms']) setK(k, '—');
    document.getElementById('kc-w')?.classList.remove('bad');
    $('k-cop').textContent = '—'; setMini('—', '—');
    if (st.tab !== 'sel') $('pane').innerHTML = `<p class="msg">${esc(errText(r.err ?? 'err.calc'))}</p>`;
    readouts(null);
    return;
  }
  $('k-cop').textContent = num(r.COP, 3); setMini(num(r.COP, 3), kW(r.Qh));
  setK('qh', kW(r.Qh)); setK('w', kW(r.W)); setK('qe', kW(r.Qe));
  const main = r.cyc === 'cascade' ? r.circuits[1] : r.circuits[0], low = r.circuits[0];
  const chain = !!r.machines;
  setK('ph', chain ? null : bar(main.pc)); setK('pe', chain ? null : bar(low.pe)); setK('pm', !chain && main.pm ? bar(main.pm) : r.cyc === 'cascade' ? bar(low.pc) : null);
  const pmLbl = document.querySelector('#kc-pm .kl'), pmK = r.cyc === 'cascade' ? 'k.pcL' : 'k.pm'; if (pmLbl) pmLbl.textContent = ts(pmK); document.getElementById('kc-pm')?.setAttribute('title', t(pmK));
  {
    // suction volume per kW of heat: one number, or the two stages / circuits as "low / high" (named in the tooltip)
    const vs = suctionSum(r), c = document.getElementById('kc-vs');
    setK('vs', vs.map(v => num(v.spec, vs.length > 1 ? 2 : 3)).join(' / '));
    if (c) c.title = `${t('k.vsl')}: ` + vs.map(v => `${v.stage ? t('st.' + v.stage) + ' ' : ''}${num(v.spec, 3)}`).join(', ') + ` ${t('u.m3hkw')}`;
  }
  {
    // a compressor model: its motor load beside the power (red when overloaded), the model in the tooltip
    const c = r.cmp, m = c ? cmpById(c.id) : undefined, kc = document.getElementById('kc-w');
    const kv = document.getElementById('k-w'); if (kv && c && m) kv.innerHTML = `${kW(r.W)}<span class="ks">${t('k.loadS')} ${num(c.load * 100, 0)} %</span>`;
    if (kc) { kc.classList.toggle('bad', !!c && c.load > 1.0005); kc.title = c && m ? `${t('k.W')} · ${c.n} × ${m.mk} ${m.m} · ${num(c.f, 0)} ${t('u.hz')} · ${t('k.load')} ${num(c.load * 100, 0)} %` : t('k.W'); }
  }
  setK('t2', `${num(r.T2max, 1)} °C`); setK('ex', num(r.etaEx, 3));
  setK('mw', r.airS ? `${num(r.airS.V, 0)} ${t('u.m3h')}` : `${num(r.mw * 3600, 0)} ${t('u.kgh')}`); setK('ms', r.air ? `${num(r.air.V, 0)} ${t('u.m3h')}` : `${num(r.ms * 3600, 0)} ${t('u.kgh')}`);
  medKpi(r.air ? 'k.ma' : 'k.ms', r.steam ? 'k.mst' : r.airS ? 'k.maS' : 'k.mw');
  const notes: string[] = r.warn.map(w => { const [k, a] = w.split(':'); return a ? `${t(k)} ${a}` : t(k); });
  setStatus(notes.length ? 'warn' : 'ok', notes.length ? notes.map(esc).join('<br>') : `${t('st.ok')} · ${last.ms} ${t('u.ms')}`);
  readouts(r);
  pane();
}
/** the flow tiles name the medium */
function medKpi(ks: string, kw: string): void {
  for (const [id, k] of [['ms', ks], ['mw', kw]]) { const c = document.getElementById('kc-' + id); if (!c) continue; c.title = t(k); const l = c.querySelector('.kl'); if (l) l.textContent = ts(k); }
}
function readouts(r: Result | null): void {
  const set = (id: string, html: string) => { const e = document.getElementById('ro-' + id); if (e) e.innerHTML = html; };
  for (const id of ['fluid', 'fluidL', 'src', 'sink', 'pres', 'eco', 'cas', 'cmp']) set(id, '');
  if (!r || !last) return;
  const s = last.s, dm = (name: string) => last!.dia.domes.find(d => d.fluid === name);
  const fl = (c: { fluid: string }) => { const d = dm(c.fluid); return d?.crit ? `${t('ro.crit')}: ${num(d.crit.T, 1)} °C, ${num(d.crit.p / 1e5, 1)} ${t('u.bar')}` : ''; };
  const main = r.cyc === 'cascade' ? r.circuits[1] : r.circuits[0];
  const sf = (f: FluidSpec) => { const q = specSafety(normSpec(f)); return ` · ${t('sel.clsh')} ${q.cls}${q.est ? '*' : ''} · GWP ${num(q.gwp, 0)}`; };
  set('fluid', fl(main) + sf(st.inp.fluid)); if (r.cyc === 'cascade') set('fluidL', fl(r.circuits[0]) + sf(st.inp.fluidL));
  const ev = r.circuits[0];
  const a = r.air, sm = r.steam, as = r.airS;
  const airRo = a ? `${t('ro.aout')} ${num(a.tOut, 1)} °C, φ ${num(a.rhOut * 100, 0)} % · G ${num(a.V, 0)} ${t('u.m3h')} (${num(a.m, 2)} ${t('u.kgs')}) · ${t('ro.cond')} ${num(a.cond, 1)} ${t('u.kgh')} · SHR ${num(a.shr, 2)}` : '';
  const sinkRo = (sm ? `${t('ro.ts')} ${num(sm.Ts, 1)} °C · ${t('ro.steam')} ${num(sm.m, 0)} ${t('u.kgh')} · ${t('ro.pre')} ${num(sm.pre * 100, 1)} %<br>` : '')
    + (as ? `G ${num(as.V, 0)} ${t('u.m3h')} (${num(as.m, 2)} ${t('u.kgs')}) · φ ${t('ro.aoutS')} ${num(as.rhOut * 100, 1)} %<br>` : '');
  if (r.machines) {
    // chains: evaporating temperatures machine by machine, then the air or steam of the whole streams
    // wet evaporator outlets (their IHX dries them): the quality and the suction superheat machine by machine
    const wetM = r.circuits.every(c => c.pts['1e'] && c.pts['1e'].x !== null && c.pts['1e'].x < 0.9999 && c.te !== undefined)
      ? ` · ${t('ro.x1')} ${num(r.circuits[0].pts['1e'].x!, 3)} · ${t('ro.shs')} ${r.circuits.map(c => num(c.pts['1'].T - c.te!, 1)).join(' / ')} K` : '';
    set('src', `${t('ro.te')}: ${r.machines.map(m => num(m.Te, 1)).join(' / ')} °C${wetM} · ${a && (r.cyc === 'chainE' || r.cyc === 'chainEC') ? `${t('ro.aappr')} ${num(r.machines[0].Tso - r.machines[0].Te, 1)} K · ` : ''}${t('ro.pinch')} ${num(r.pinchE, 2)} K` + (airRo ? '<br>' + airRo : ''));
    set('sink', sinkRo + `${t('ro.pinch')} ${num(r.pinchC, 2)} K`);
  }
  if (!r.machines) {
    const te = ev.pts['1e'] ?? ev.pts['1'], tDew = ev.te ?? te.T - (lastInp?.SH ?? 0);
    // a wet evaporator outlet: its quality and the superheat the IHX gives at the suction
    const wet = ev.pts['1e'] && te.x !== null && te.x < 0.9999 ? ` · ${t('ro.x1')} ${num(te.x, 3)} · ${t('ro.shs')} ${num(ev.pts['1'].T - tDew, 1)} K` : '';
    set('src', `${t('ro.te')}: ${num(tDew, 1)} °C${wet} · ${t('ro.pinch')} ${num(r.pinchE, 2)} K`
      + (a ? `<br>${t('ro.aout')} ${num(a.tOut, 1)} °C, φ ${num(a.rhOut * 100, 0)} % · G ${num(a.V, 0)} ${t('u.m3h')} (${num(a.m, 2)} ${t('u.kgs')}) · ${t('ro.cond')} ${num(a.cond, 1)} ${t('u.kgh')} · SHR ${num(a.shr, 2)}` : ''));
    set('sink', sinkRo + `${t('ro.t3')}: ${num(main.pts['3'].T, 1)} °C${main.sc !== undefined ? ` · ${t('ro.sc')} ${num(main.sc, 1)} K` : ''} · ${t('ro.pinch')} ${num(r.pinchC, 2)} K`);
  }
  if (r.cmp) {
    const c = r.cmp;
    set('cmp', `λ ${num(c.lam, 3)} · η<sub>is</sub> ${num(c.eta, 3)} · ${t('cmp.p1')} ${kW(c.P1, 2)} ${t('cmp.of')} ${kW(c.Pmax, 2)} (${num(c.load * 100, 0)} %)`);
    set('sink', `Q<sub>h</sub> ${kW(r.Qh)} (${t('cmp.fromc')}) · ` + (document.getElementById('ro-sink')?.innerHTML ?? ''));
  }
  if (s.popt !== null) set('pres', `${t('ro.popt')}: ${num(s.popt / 1e5, 2)} ${t('u.bar')}${s.limited ? ' · ' + t('ro.lim') : ''}`);
  if (main.pm) set('eco', `p<sub>m</sub> ${num(main.pm / 1e5, 2)} ${t('u.bar')}`);
  if (r.cyc === 'cascade') {
    const H = r.circuits[1], e = H.pts['1e'], wet = e && e.x !== null && e.x < 0.9999 && H.te !== undefined ? ` · ${t('ro.x1')} ${num(e.x, 3)} · ${t('ro.shs')} ${num(H.pts['1'].T - H.te, 1)} K` : '';
    set('cas', `${t('k.pcL')}: ${num(r.circuits[0].pc / 1e5, 2)} ${t('u.bar')} · ${t('k.peH')}: ${num(H.pe / 1e5, 2)} ${t('u.bar')}${wet}`);
  }
}
function pane(): void {
  if (!last || !last.s.r.ok) return;
  const r = last.s.r, inp = lastInp ?? st.inp, el = $('pane');
  let h = '';
  switch (st.tab) {
    case 'scheme': h = `<div class="zwrap">${scheme(inp, r)}</div>`; break;
    case 'ph': h = perCirc(r, phPlot); break;
    case 'ts': h = perCirc(r, tsPlot); break;
    case 'hx': h = `<div class="cards hxc ra3">` + r.hx.map((x, k) => `<div class="card"><h3>${esc(hxName(r, x.key))} · ${kW(x.Q)} · ΔT<sub>min</sub> ${num(x.pinch, 2)} K</h3>${hxPlot(r, x)}${heButtons(last!.he[k], k)}</div>`).join('') + '</div>'; break;
    case 'pres': h = presTab(r, inp); break;
    case 'ex': h = exTab(r); break;
    case 'pts': h = ptsTab(r); break;
    case 'mach': h = machTab(r); break;
    case 'cmp': h = cmpTab(r); break;
    case 'pipe': h = pipeTabNow(r, inp); break;
  }
  el.innerHTML = h;
}
/** a machine of several circuits: a diagram of each circuit on its own scale (no common one) */
function perCirc(r: Result, f: typeof phPlot): string {
  if (r.circuits.length < 2) return f(r, last!.dia);
  return `<div class="cards dia1">` + r.circuits.map(c => `<div class="card"><h3>${esc(circName(r, c.key))}</h3>${f(r, last!.dia, undefined, undefined, c.key)}</div>`).join('')
    + '</div>';
}
/** pipe rows of the last result with the pipe settings (no new calculation: the settings only size the tubes) */
function pipeNow(r: Result, inp: Inputs) {
  const lines = last?.pipe ?? [], psL = last?.psL ?? {};
  return { rows: pipeRows(lines, st.pipe, inp.pMax, psL), ps: psOf(st.pipe, inp.pMax, psL[r.circuits[r.circuits.length - 1].key]) };
}
function pipeTabNow(r: Result, inp: Inputs): string {
  const { rows, ps } = pipeNow(r, inp);
  if (!rows.length) return `<p class="msg muted">—</p>`;
  return pipeTab(r, rows, st.pipe, ps, k => r.circuits.length > 1 ? circName(r, k) : `${t('pp.circ1')} ${r.circuits[0].fluid}`);
}
function presTab(r: Result, inp: Inputs): string {
  const s = last!.s, main = r.cyc === 'cascade' ? r.circuits[1] : r.circuits[0];
  if (r.machines) {
    // a chain: each machine has its own optimum at its own source and water temperatures
    if (!s.sweepM) return `<p class="msg muted">${t('pr.chain')}</p>`;
    const lab = `${t('ax.pc')}, ${t('u.bar')}`;
    return `<p class="note">${t('pr.chainM')}</p><div class="cards hxc ra5">` + r.machines.map((m, k) => {
      const sw = s.sweepM![k]; if (!sw) return '';
      return `<div class="card"><h3>${esc(circName(r, r.circuits[k].key))} · COP ${num(m.COP, 3)} · ${num(m.pc / 1e5, 2)} ${t('u.bar')}</h3><h4>${t('pr.cop')}</h4>`
        + presPlot(sw.sweep, m.pc, sw.popt, inp.pMax, lab, undefined, undefined, sw.popt !== null ? m.COP : undefined) + `<h4>${t('pr.t2')}</h4>` + t2Plot(sw.sweep, inp.TdMax, lab) + '</div>';
    }).join('') + '</div>';
  }
  let h = '';
  if (s.sweep) {
    const lab = `${t(r.cyc === 'cascade' ? 'ax.pcH' : 'ax.pc')}, ${t('u.bar')}`;
    h += `<h3>${t('pr.cop')}</h3>` + presPlot(s.sweep, main.pc, s.popt, inp.pMax, lab, undefined, undefined, s.popt !== null ? r.COP : undefined) + `<h3>${t('pr.t2')}</h3>` + t2Plot(s.sweep, inp.TdMax, lab);
  }
  if (s.sweepL) h += `<h3>${t('pr.copL')}</h3>` + presPlot(s.sweepL, r.circuits[0].pc, s.poptL ?? null, inp.pMax, `${t('ax.pcL')}, ${t('u.bar')}`);
  return h || `<p class="msg muted">—</p>`;
}
function exTab(r: Result): string {
  const fuel = r.W + r.ExSrc, items = edAgg(r).map(e => ({ name: edName(r, e.key), ed: e.ed }));
  let h = `<table class="pts"><thead><tr><th>${t('ex.comp')}</th><th>${t('ex.ed')}, ${t('u.kW')}</th><th>${t('ex.share')}, %</th></tr></thead><tbody>`;
  for (const it of items) h += `<tr><th>${esc(it.name)}</th><td>${num(it.ed / 1e3, 3)}</td><td>${num(it.ed / fuel * 100, 1)}</td></tr>`;
  h += `<tr><th>${t('ex.tot')}</th><td>${num(r.EDtot / 1e3, 3)}</td><td>${num(r.EDtot / fuel * 100, 1)}</td></tr>`;
  h += `<tr><th>${t('ex.w')}</th><td>${num(r.W / 1e3, 3)}</td><td></td></tr><tr><th>${t('ex.src')}</th><td>${num(r.ExSrc / 1e3, 3)}</td><td></td></tr>`;
  h += `<tr><th>${t('ex.sink')}</th><td>${num(r.ExSink / 1e3, 3)}</td><td>${num(r.ExSink / fuel * 100, 1)}</td></tr><tr><th>${t('k.ex')}</th><td>${num(r.etaEx, 4)}</td><td></td></tr>`;
  h += `<tr><th>T₀</th><td>${num(r.T0, 1)} °C</td><td></td></tr></tbody></table>`;
  return h + `<h3>${t('ex.bars')}</h3>` + exBars(items, fuel, 760, r.ExSink) + `<p class="note">${t('ex.note')}</p>`;
}
function ptsTab(r: Result): string {
  let h = '';
  for (const c of r.circuits) {
    const nos = pointNo(c);
    const name = r.cyc === 'cascade' ? `${t(c.key === 'L' ? 's.low' : 's.high')}: ${c.fluid}` : r.machines ? `${t('s.mach')} ${c.key.slice(1)}: ${c.fluid}` : c.fluid;
    h += `<h3>${esc(name)}</h3><table class="pts"><thead><tr><th>№</th><th>${t('p.state')}</th><th>p, ${t('u.bar')}</th><th>T, °C</th><th>h, ${t('u.kJkg')}</th><th>s, ${t('u.kJkgK')}</th><th>x</th><th>G, ${t('u.kgh')}</th></tr></thead><tbody>`;
    for (const id of orderedIds(c)) {
      const q = c.pts[id];
      h += `<tr><th>${nos[id]}</th><td class="tl">${t('pt.' + id)}</td><td>${num(q.p / 1e5, 3)}</td><td>${num(q.T, 2)}</td><td>${num(q.h / 1e3, 2)}</td><td>${num(q.s / 1e3, 4)}</td><td>${q.x === null ? '' : num(q.x, 3)}</td><td>${num(q.m * 3600, 1)}</td></tr>`;
    }
    h += '</tbody></table>';
  }
  return h;
}
/** application limits of a model in pressures with the operating point of the cycle */
function envPlot(c: Cmp, ps: number, pd: number, w?: number, h?: number): string {
  const xs = c.env.map(p => p[0]).concat(ps / 1e5), ys = c.env.map(p => p[1]).concat(pd / 1e5);
  const pad = (a: number, b: number) => { const d = (b - a) * 0.08 || 1; return [Math.max(0, a - d), b + d]; };
  const [x0, x1] = pad(Math.min(...xs), Math.max(...xs)), [y0, y1] = pad(Math.min(...ys), Math.max(...ys));
  const ring = c.env.concat([c.env[0]]);
  return plot({ w, h, x: { min: x0, max: x1, label: `${t('cmp.ps')}, ${t('u.bar')}` }, y: { min: y0, max: y1, label: `${t('cmp.pd')}, ${t('u.bar')}` },
    curves: [{ x: ring.map(p => p[0]), y: ring.map(p => p[1]), cls: 'c-env' }],
    marks: [{ x: ps / 1e5, y: pd / 1e5, cls: 'pt now', r: 6, label: `${num(ps / 1e5, 2)} / ${num(pd / 1e5, 2)} ${t('u.bar')}` }] });
}
const cmpVal = (x: CmpRow, k: CmpKey): number | string => { const c = cmpById(x.id)!; return k === 'mk' ? c.mk : k === 'm' ? c.m : k === 'vol' ? c.vol : x[k]; };
const CMP_DESC: Record<CmpKey, boolean> = { mk: false, m: false, vol: false, lam: true, eta: true, Qh: true, W: false, COP: true, load: false };
function cmpTab(r: Result): string {
  const c = r.cmp, m = c ? cmpById(c.id) : undefined;
  if (!c || !m) return `<p class="msg muted">${t('cmp.na')}</p>`;
  const kc = (l: string, v: string, w = '', bad = false) => `<div class="card"><span class="kl">${l}</span><b>${v}</b>${w ? `<span class="small${bad ? ' warnc' : ' muted'}">${w}</span>` : ''}</div>`;
  const src = CMP_SRC_NOTE(m);
  let h = `<div class="cmph"><h2>${c.n} × ${esc(m.mk)} ${esc(m.m)} · ${num(c.f, 0)} ${t('u.hz')}</h2><p class="muted small">${t('cmp.' + m.ty)} · ${esc(m.ser)} · ${t('cmp.data')}: ${esc(m.rf)}${src ? ' — ' + esc(src) : ''}</p></div>`;
  h += `<div class="cards">`
    + kc(t('cmp.vd'), `${c.n} × ${num(m.vol * c.f / 50, 2)} = ${num(c.Vd, 1)} ${t('u.m3h')}`, c.f !== 50 ? `${num(m.vol, 2)} ${t('u.m3h')} ${t('cmp.at50')}` : '')
    + kc(t('cmp.vin'), `${num(c.Vin, 1)} ${t('u.m3h')}`)
    + kc(t('cmp.lam'), num(c.lam, 3))
    + kc(t('cmp.eta'), num(c.eta, 3))
    + kc(t('cmp.pw'), `${c.n} × ${kW(c.P1, 2)}`, `${t('cmp.max')} ${kW(c.Pmax, 2)} · ${num(c.load * 100, 0)} %${c.load > 1.0005 ? ' · ' + t('cmp.over') : ''}`, c.load > 1.0005)
    + kc(t('cmp.pr'), num(c.pd / c.ps, 2), c.fit ? '' : t('cmp.nofit'), !c.fit)
    + kc(t('cmp.mflow'), `${num(c.m1 * c.n * 3600, 0)} ${t('u.kgh')}`)
    + kc(t('cmp.env'), c.inEnv ? t('cmp.inenv') : t('cmp.outenv'), '', !c.inEnv)
    + '</div>';
  h += `<div class="cmpgrid"><div class="card cmpenv"><h3>${t('cmp.envh')}</h3>${envPlot(m, c.ps, c.pd, 560, 400)}<p class="note">${t('cmp.envn')} ${m.pm === 'mot' ? t('cmp.pmmot') : t('cmp.pmenv')}</p></div>`;
  // the other models of the kind (and the maker of the filter) at the same pressures and suction state
  const so = st.cmpSort, rows = (r.cmpRows ?? []).filter(x => !st.cmpMk || cmpById(x.id)?.mk === st.cmpMk);
  rows.sort((a, b) => { const va = cmpVal(a, so.k), vb = cmpVal(b, so.k); const d = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number); return so.desc ? -d : d; });
  const sh = (k: CmpKey, label: string) => `<th${so.k === k ? ' aria-sort="' + (so.desc ? 'descending' : 'ascending') + '"' : ''}><button type="button" class="srt${so.k === k ? ' on' : ''}" data-csort="${k}">${label}<span>${so.k === k ? (so.desc ? '▼' : '▲') : '↕'}</span></button></th>`;
  h += `<div class="card"><h3>${t('cmp.cmp')} (${t('cmp.' + m.ty)}${st.cmpMk ? ' · ' + esc(st.cmpMk) : ''}, ${rows.length})</h3><p class="note">${t('cmp.cmpn')}</p><div class="tw cmpt"><table class="pts sel"><thead><tr>`
    + sh('mk', t('cmp.mk')) + sh('m', t('cmp.model')) + sh('vol', `V, ${t('u.m3h')}`) + sh('lam', 'λ') + sh('eta', 'η<sub>is</sub>') + sh('Qh', `Q<sub>h</sub>, ${t('u.kW')}`) + sh('W', `N, ${t('u.kW')}`) + sh('COP', 'COP') + sh('load', `${t('cmp.loadh')}, %`) + `<th>${t('cmp.envs')}</th><th></th></tr></thead><tbody>`;
  for (const x of rows) {
    const q = cmpById(x.id)!, cur = x.id === c.id;
    h += `<tr class="${cur ? 'cur' : ''}${!x.inEnv || x.load > 1.0005 ? ' dim' : ''}"><td>${esc(q.mk)}</td><td class="tl">${esc(q.m)}</td><td>${num(q.vol, 1)}</td><td>${num(x.lam, 2)}</td><td>${num(x.eta, 3)}</td><td>${num(x.Qh / 1e3, 1)}</td><td>${num(x.W / 1e3, 1)}</td><td>${num(x.COP, 3)}</td>`
      + `<td${x.load > 1.0005 ? ' class="warnc"' : ''}>${num(x.load * 100, 0)}</td><td>${x.inEnv ? '✓' : '⚠'}${x.fit ? '' : '*'}</td><td>${cur ? `<b class="accent">${t('cmp.cur')}</b>` : `<button type="button" class="lnk" data-cpick="${esc(x.id)}">${t('cmp.pick')}</button>`}</td></tr>`;
  }
  return h + '</tbody></table></div></div></div>';
}
const CMP_SRC_NOTE = (m: Cmp) => CMP_SRC[(m.ty === 'fr' ? 'fr:' : 'co2:') + m.mk] ?? '';
function machTab(r: Result): string {
  if (!r.machines) return '';
  let h = `<table class="pts"><thead><tr><th>${t('s.mach')}</th><th>${t(r.air ? 'm.srcAir' : 'm.src')}, °C</th><th>${t(r.airS ? 'm.sinkAir' : r.steam ? 'm.sinkStm' : 'm.sink')}, °C</th><th>t<sub>e</sub>, °C</th><th>p<sub>e</sub>, ${t('u.bar')}</th><th>p<sub>h</sub>, ${t('u.bar')}</th><th>t₂, °C</th><th>COP</th><th>Q<sub>h</sub>, ${t('u.kW')}</th><th>N, ${t('u.kW')}</th><th>Q<sub>e</sub>, ${t('u.kW')}</th></tr></thead><tbody>`;
  for (const m of r.machines) h += `<tr><th>${m.k + 1}</th><td>${num(m.Tsi, 1)} → ${num(m.Tso, 1)}</td><td>${num(m.Twi, 1)} → ${num(m.Two, 1)}</td><td>${num(m.Te, 1)}</td><td>${num(m.pe / 1e5, 2)}</td><td>${num(m.pc / 1e5, 2)}</td><td>${num(m.T2, 1)}</td><td>${num(m.COP, 3)}</td><td>${num(m.Qh / 1e3, 1)}</td><td>${num(m.W / 1e3, 1)}</td><td>${num(m.Qe / 1e3, 1)}</td></tr>`;
  return h + '</tbody></table>';
}

// ---------------------------------------------------------------- export
function chartCss(): string {
  let css = '';
  for (const sh of Array.from(document.styleSheets)) {
    try { for (const rule of Array.from(sh.cssRules)) { const sel = (rule as CSSStyleRule).selectorText || ''; if (sel.startsWith('.plot') || sel.startsWith('.scheme')) css += rule.cssText; } } catch { /* foreign */ }
  }
  return css;
}
function inputRows(i: Inputs): [string, string | number, string][] {
  const rows: [string, string | number, string][] = [[t('g.cyc'), t('cyc.' + i.cyc), '']];
  rows.push([t(isCas(i) ? 'g.fluidH' : 'g.fluid'), specName(i.fluid), '']);
  if (isCas(i)) rows.push([t('g.fluidL'), specName(i.fluidL), '']);
  for (const g of GROUPS) {
    if (g.when && !g.when(i)) continue;
    if (g.chk) { rows.push([gTitle(g.g, i), t(i[g.chk] === 'on' ? 'm.on' : 'm.off'), '']); if (i[g.chk] !== 'on') continue; }
    if (g.seg0) rows.push([`${gTitle(g.g, i)}: ${t('x.med')}`, t(g.seg0.opts.find(o => o[0] === String(i[g.seg0!.key]))![1]), '']);
    if (g.seg && (!g.seg.when || g.seg.when(i))) rows.push([g.seg.end ? `${gTitle(g.g, i)}: ${t(g.seg.end)}` : `${gTitle(g.g, i)}: ${t('x.mode')}`, t(g.seg.opts.find(o => o[0] === String(i[g.seg!.key]))![1]), '']);
    if (g.box === 'cmp' && mdlOn(i)) { const c = cmpById(i.cmp)!; rows.push([`${gTitle(g.g, i)}: ${t('cmp.model')}`, `${c.mk} ${c.m} (${t('cmp.' + c.ty)}, ${num(c.vol, 2)} ${t('u.m3h')})`, '']); }
    for (const f of g.items) if (!f.when || f.when(i)) rows.push([`${gTitle(g.g, i)}: ${lbl(f, i)}`, i[f.k] as number, unit(f.unit)]);
  }
  return rows;
}
function reportData(): ReportData | null {
  if (!last || !last.s.r.ok) return null;
  const r = last.s.r, inp = lastInp ?? st.inp, sz = { ...plotSize };
  plotSize.w = 760; plotSize.h = 440;
  try {
    const main = r.cyc === 'cascade' ? r.circuits[1] : r.circuits[0];
    return { inp, inputs: inputRows(inp), s: last.s, css: chartCss(),
      svg: { scheme: scheme(inp, r), ph: phPlot(r, last.dia), ts: tsPlot(r, last.dia), circ: r.circuits.length > 1 ? r.circuits.map(c => ({ title: circName(r, c.key), ph: phPlot(r, last!.dia, undefined, undefined, c.key), ts: tsPlot(r, last!.dia, undefined, undefined, c.key) })) : [], hx: r.hx.map(x => ({ title: `${hxName(r, x.key)} · ΔT ${num(x.pinch, 2)} K`, svg: hxPlot(r, x, 700, 430) })),
        pres: last.s.sweep && !r.machines ? presPlot(last.s.sweep, main.pc, last.s.popt, inp.pMax, `${t(r.cyc === 'cascade' ? 'ax.pcH' : 'ax.pc')}, ${t('u.bar')}`) : '',
        presL: last.s.sweepL ? presPlot(last.s.sweepL, r.circuits[0].pc, last.s.poptL ?? null, inp.pMax, `${t('ax.pcL')}, ${t('u.bar')}`) : '',
        presM: r.machines && last.s.sweepM ? r.machines.map((m, k) => ({ title: `${circName(r, r.circuits[k].key)} · COP ${num(m.COP, 3)}`,
          svg: presPlot(last!.s.sweepM![k].sweep, m.pc, last!.s.sweepM![k].popt, inp.pMax, `${t('ax.pc')}, ${t('u.bar')}`, undefined, undefined, last!.s.sweepM![k].popt !== null ? m.COP : undefined) })) : [],
        ex: exBars(edAgg(r).map(e => ({ name: edName(r, e.key), ed: e.ed })), r.W + r.ExSrc, 760, r.ExSink),
        env: r.cmp && cmpById(r.cmp.id) ? envPlot(cmpById(r.cmp.id)!, r.cmp.ps, r.cmp.pd, 640, 440) : undefined },
      pipes: (() => { const { rows } = pipeNow(r, inp); return rows.length ? pipeReport(rows, k => (r.cyc === 'cascade' ? t(k === 'L' ? 's.low' : 's.high') : r.circuits.length > 1 ? circName(r, k) : r.circuits[0].fluid), r.circuits.length > 1) : undefined; })(),
      cmpName: r.cmp && cmpById(r.cmp.id) ? `${r.cmp.n} × ${cmpById(r.cmp.id)!.mk} ${cmpById(r.cmp.id)!.m} · ${num(r.cmp.f, 0)} ${t('u.hz')}` : undefined,
      sel: (() => { const rows = selForReport(); return rows ? { rows, why: selWhy, peMin: st.sel.peMin, sort: st.selSort, opts: st.sel } : null; })() };
  } finally { plotSize.w = sz.w; plotSize.h = sz.h; }
}
let toastTimer = 0;
function toast(msg: string, cls: string): void {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.className = 'toast ' + cls; el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { el!.hidden = true; }, cls === 'err' ? 8000 : 4000);
}
async function doExport(kind: 'pdf' | 'xlsx'): Promise<void> {
  const d = busy ? null : reportData();
  if (!d) { toast(t('x.noresult'), 'err'); return; }
  toast(t('x.work'), 'ok');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');
  try {
    let res: string;
    if (kind === 'xlsx') res = await saveFile(`HTHP-calculation-tool-${stamp}.xlsx`, buildXlsx(sheets(d)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    else {
      const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-99999px;top:0;width:794px;height:1123px;overflow:hidden';
      document.body.appendChild(host);
      const ops: { ops: string; land: boolean }[] = [];
      try {
        for (const p of pages(d)) {
          host.innerHTML = p; const root = host.firstElementChild as SVGSVGElement, land = root.getAttribute('width') === '1123';
          host.style.width = land ? '1123px' : '794px'; host.style.height = land ? '794px' : '1123px';
          ops.push({ ops: pageOps(root), land });
        }
      } finally { host.remove(); }
      res = await saveFile(`HTHP-calculation-tool-${stamp}.pdf`, await buildVectorPdf(ops), 'application/pdf');
    }
    toast(t('x.' + res), res === 'saved' ? 'ok' : 'warn');
  } catch { toast(t('x.unavailable'), 'err'); }
}

// ---------------------------------------------------------------- events
function applyTheme(): void { const th = st.theme ?? 'auto'; if (th === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', th); }
function rebuild(): void { shell(); refreshRail(); applyTheme(); if (last) render(); }
function changed(structural = false): void {
  save();
  if (structural) refreshRail();
  calc();
}
/** saved inputs from an older or damaged state: every number finite and in its range, every choice one of its options */
function sanitize(): void {
  const i = st.inp as unknown as Record<string, unknown>, d = DEFAULTS as unknown as Record<string, unknown>;
  const opts: Record<string, string[]> = { cyc: CYCLES };
  for (const g of GROUPS) {
    if (g.seg) opts[String(g.seg.key)] = g.seg.opts.map(o => o[0]);
    if (g.seg0) opts[String(g.seg0.key)] = g.seg0.opts.map(o => o[0]);
    if (g.chk) opts[String(g.chk)] = ['on', 'off'];
  }
  for (const k of Object.keys(d)) {
    const v = i[k], dv = d[k];
    if (typeof dv === 'number') { if (typeof v !== 'number' || !Number.isFinite(v)) i[k] = dv; }
    else if (typeof dv === 'string') { if (typeof v !== 'string' || (opts[k] && !opts[k].includes(v))) i[k] = dv; }
    else if (dv && typeof dv === 'object' && (typeof v !== 'object' || v === null)) i[k] = clone(dv);
  }
  for (const f of FIELDS()) { const v = i[f.k] as number; if (v < f.min || v > f.max) i[f.k] = Math.min(f.max, Math.max(f.min, v)); }
  for (const k of ['fluid', 'fluidL'] as const) {
    const sp = st.inp[k];
    if (!Array.isArray(sp?.ids) || !Array.isArray(sp?.w) || sp.ids.length !== sp.w.length || !sp.ids.length || sp.w.some(x => typeof x !== 'number' || !Number.isFinite(x))) st.inp[k] = clone(DEFAULTS[k]);
  }
}
function boot(): void {
  try { sanitize(); } catch { st.inp = clone(DEFAULTS); }
  setLang(st.lang);
  document.documentElement.lang = st.lang;
  // a saved state the page cannot draw: start afresh rather than show an empty page
  try { rebuild(); } catch { st.inp = clone(DEFAULTS); st.mix = {}; st.tab = 'scheme'; st.mode = 'calc'; save(); rebuild(); }
  setStatus('busy', t('st.load'));
  const app = $('app');
  app.addEventListener('input', e => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.k) {
      const f = field(el.dataset.k), v = parseFloat(el.value);
      if (!Number.isFinite(v)) return;
      (st.inp[f.k] as number) = Math.min(f.max, Math.max(f.min, v));
      changed();
    } else if (el.dataset.flw) { balance(el.dataset.flw as 'fluid', +el.dataset.n!); mixOk(el.dataset.flw as 'fluid'); }   // the calculation waits for the change
    else if (el.dataset.selk === 'peMin') { const v = parseFloat(el.value); if (Number.isFinite(v) && v >= 0) { st.sel.peMin = v; save(); } }
    else if (el.dataset.selk === 'gwpMax') { const v = parseFloat(el.value); st.sel.gwpMax = Number.isFinite(v) && v >= 0 ? v : null; save(); }
  });
  app.addEventListener('change', e => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el.dataset.k) { const f = field(el.dataset.k); el.value = String(+(st.inp[f.k] as number).toFixed(f.dec)); }
    else if ((el as HTMLInputElement).dataset.pk) {
      // pipe settings size the tubes of the last result again; an empty design pressure goes back to the automatic one
      const k = (el as HTMLInputElement).dataset.pk as keyof PipeSet, v = parseFloat(el.value);
      if (k === 'psH' || k === 'psL') st.pipe[k] = Number.isFinite(v) && v > 0 ? v : null;
      else if (Number.isFinite(v) && v >= 0) (st.pipe[k] as number) = v;
      save(); pane();
    }
    else if ((el as HTMLSelectElement).dataset.flp) { const key = (el as HTMLSelectElement).dataset.flp as 'fluid'; st.inp[key] = { ids: [el.value], w: [1] }; changed(); }
    else if (el.id === 'file-cmp') { const fl = Array.from((el as HTMLInputElement).files ?? []); el.value = ''; if (fl.length) void loadCmpFiles(fl); }
    else if ((el as HTMLSelectElement).dataset.cmptys) { const k = el.value as CmpKind; if (k !== st.cmpTy && cmpDefault(k)) { st.cmpTy = k; st.cmpMk = ''; st.inp.cmp = cmpDefault(k)!.id; } changed(true); }
    else if ((el as HTMLSelectElement).dataset.cmpmk) { st.cmpMk = el.value; const c = cmpById(st.inp.cmp), d0 = cmpDefault(st.cmpTy, st.cmpMk); if (st.cmpMk && c?.mk !== st.cmpMk && d0) st.inp.cmp = d0.id; changed(true); }
    else if ((el as HTMLSelectElement).dataset.cmpm) { if (cmpById(el.value)) { st.inp.cmp = el.value; changed(true); } }
    else if ((el as HTMLSelectElement).dataset.flc || (el as HTMLInputElement).dataset.flw) {
      // a mixture is calculated only once every chosen component has its share and the shares make 100 %
      const key = ((el as HTMLSelectElement).dataset.flc ?? (el as HTMLInputElement).dataset.flw) as 'fluid';
      // a component taken out ("—"): its share goes to the others, the last one first
      if ((el as HTMLSelectElement).dataset.flc && !el.value) dropShare(key, +(el as HTMLSelectElement).dataset.n!);
      if (mixOk(key)) { st.inp[key] = readSpec(key); changed(); }
    }
    else if (el.dataset.selk === 'mix') { st.sel.mix = (el as HTMLInputElement).checked; save(); selRender(); }
    else if (el.dataset.selk === 'main') { st.sel.main = el.value; save(); selRender(); }
    else if (el.dataset.selk === 'np') { const v = Math.round(parseFloat(el.value)); if (v >= 2 && v <= 8) { st.sel.np = v; save(); } selRender(); }
    else if (el.dataset.selk === 'peMin' || el.dataset.selk === 'gwpMax') selRender();
    // hydrocarbons only and synthetic only exclude each other
    else if (el.dataset.selk === 'hc') { st.sel.hc = (el as HTMLInputElement).checked; if (st.sel.hc) st.sel.syn = false; save(); selRender(); }
    else if (el.dataset.selk === 'syn') { st.sel.syn = (el as HTMLInputElement).checked; if (st.sel.syn) st.sel.hc = false; save(); selRender(); }
    else if (el.dataset.selcyc) {
      // at least one scheme stays chosen
      const c = el.dataset.selcyc as CycleType, on = (el as HTMLInputElement).checked, cur = selCycs(st.sel), nx = SEL_CYCS.filter(k => (k === c ? on : cur.includes(k)));
      if (!nx.length) { (el as HTMLInputElement).checked = true; return; }
      st.sel.cycs = nx; save(); refreshRail(); selRender();
    }
    else if (el.dataset.selcls) { const c = el.dataset.selcls as SafetyClass, on = (el as HTMLInputElement).checked; st.sel.cls = CLASSES.filter(k => (k === c ? on : st.sel.cls.includes(k))); save(); selRender(); }
    else if ((el as HTMLInputElement).dataset.chk) { const k = (el as HTMLInputElement).dataset.chk as keyof Inputs; (st.inp[k] as string) = (el as HTMLInputElement).checked ? 'on' : 'off'; changed(true); }
  });
  app.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.dataset?.g) { st.open[d.dataset.g] = d.open; save(); } }, true);
  app.addEventListener('click', e => {
    const pl = (e.target as Element).closest?.('.pane svg.plot') as SVGSVGElement | null;
    if (pl) { plotOpen(pl); return; }
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b) { if ((e.target as HTMLElement).classList?.contains('gchk')) e.stopPropagation(); return; }
    const d = b.dataset;
    if (d.cyc) { st.inp.cyc = d.cyc as CycleType; changed(true); }
    else if (d.pmat) { st.pipe.mat = d.pmat as PipeSet['mat']; save(); pane(); }
    else if (d.seg) { (st.inp[d.seg as keyof Inputs] as string) = d.val!; changed(true); }
    else if (d.cmpty) { const k = d.cmpty as CmpKind; if (k !== st.cmpTy && cmpDefault(k)) { st.cmpTy = k; st.cmpMk = ''; st.inp.cmp = cmpDefault(k)!.id; } changed(true); }
    else if (d.cmpload) (document.getElementById('file-cmp') as HTMLInputElement | null)?.click();
    else if (d.cmpclear) dropCmps();
    else if (d.cpick) { const c = cmpById(d.cpick); if (c) { st.inp.cmp = c.id; changed(true); } }
    else if (d.csort) { const k = d.csort as CmpKey; st.cmpSort = st.cmpSort.k === k ? { k, desc: !st.cmpSort.desc } : { k, desc: CMP_DESC[k] }; save(); pane(); }
    else if (d.mix) {
      const key = d.mix as 'fluid' | 'fluidL', on = d.val === '1';
      st.mix[key] = on;
      if (on && st.inp[key].ids.length === 1) st.inp[key] = { ids: [st.inp[key].ids[0], 'R601'], w: [0.9, 0.1] };
      if (!on) st.inp[key] = { ids: [st.inp[key].ids[0]], w: [1] };
      $('flbox-' + key).innerHTML = fluidBox(key);
      changed();
    }
    else if (d.tab) { st.tab = d.tab; document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', String((x as HTMLElement).dataset.tab === st.tab))); save(); pane(); }
    else if (d.lang) { st.lang = d.lang as Lang; setLang(st.lang); document.documentElement.lang = st.lang; save(); rebuild(); }
    else if (d.themeSet) { st.theme = d.themeSet as Theme; save(); applyTheme(); document.querySelectorAll('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.themeSet === st.theme))); }
    else if (b.id === 'btn-sel') selGo();
    else if (d.selv) { st.sel.mix = d.selv !== 'pure'; st.sel.tern = d.selv === 'tern'; save(); selRender(); }
    else if (d.ssort) { const k = d.ssort as SelKey; st.selSort = st.selSort.k === k ? { k, desc: !st.selSort.desc } : { k, desc: SEL_DESC[k] }; save(); selRender(); }
    else if (d.take !== undefined && selRes) {
      const x = rank(selRes.rows, st.selSort)[+d.take]; if (!x) return;
      // the scheme, the fluids and the optimum pressures of the search
      st.inp.fluid = clone(x.spec); st.mix.fluid = x.spec.ids.length > 1;
      if (x.specL) { st.inp.fluidL = clone(x.specL); st.mix.fluidL = x.specL.ids.length > 1; }
      $('flbox-fluid').innerHTML = fluidBox('fluid');
      const fl = document.getElementById('flbox-fluidL'); if (fl) fl.innerHTML = fluidBox('fluidL');
      st.inp.cyc = x.cyc ?? 'single'; st.inp.pMode = 'opt'; if (x.cyc === 'cascade') st.inp.pLMode = 'opt';
      // ammonia runs in the search without the discharge temperature limit: raise the limit so that the calculation gives it
      if (x.ok && x.T2 > st.inp.TdMax) { st.inp.TdMax = Math.ceil(x.T2 / 10) * 10 + 10; ($('n-TdMax') as HTMLInputElement).value = String(st.inp.TdMax); }
      st.mode = 'calc'; st.tab = 'scheme'; refreshRail(); changed(); pane();
    }
    else if (d.mode) { st.mode = d.mode as 'calc' | 'sel'; save(); refreshRail(); if (st.mode === 'calc') pane(); window.scrollTo(0, 0); }
    else if (b.id === 'btn-rail') railOpen(true);
    else if (b.id === 'btn-rclose') railOpen(false);
    else if (b.id === 'btn-more') menuOpen(!document.getElementById('menu')?.classList.contains('open'));
    else if (b.id === 'btn-reset') { st.inp = clone(DEFAULTS); st.mix = {}; save(); rebuild(); calc(); }
    else if (b.id === 'btn-pdf') void doExport('pdf');
    else if (b.id === 'btn-xlsx') void doExport('xlsx');
    else if (b.id === 'btn-set') setOpen();
    else if (d.he !== undefined && last) heGo(last, +d.he, hxName(last.s.r, last.s.r.hx[+d.he].key), heAddr(st.heUrl ?? ''));
    else if (d.hej !== undefined && last) heSave(last, +d.hej, hxName(last.s.r, last.s.r.hx[+d.hej].key));
    if (b.closest('#menu')) menuOpen(false);
  });
  // the drawer closes with its backdrop or Escape; the folded menu with a tap elsewhere
  document.addEventListener('click', e => { if ((e.target as Element).id === 'rback') railOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { railOpen(false); menuOpen(false); } });
  document.addEventListener('pointerdown', e => { const m = document.getElementById('menu'); if (m?.classList.contains('open') && !(e.target as Element).closest('#menu, #btn-more')) menuOpen(false); });
  // explanations: the "i" in a circle shows its text in a floating box under the mouse, with the keyboard focus, or
  // after a tap; on a touch screen as a sheet at the bottom, which a tap closes
  const infoOf = (e: Event) => ((e.target as Element | null)?.closest?.('.info') ?? null) as HTMLElement | null;
  let infoPinned: HTMLElement | null = null;
  const coarse = matchMedia('(pointer: coarse)');
  const infoShow = (b: HTMLElement) => {
    let box = document.getElementById('itip');
    if (!box) { box = document.createElement('div'); box.id = 'itip'; box.className = 'itip'; box.setAttribute('role', 'tooltip'); document.body.appendChild(box); }
    box.innerHTML = b.querySelector('.info-t')?.innerHTML ?? ''; box.hidden = false;
    box.classList.toggle('sheet', coarse.matches);
    if (coarse.matches) { box.insertAdjacentHTML('afterbegin', `<span class="ix" aria-hidden="true">×</span>`); box.style.left = box.style.top = ''; return; }
    const r = b.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = `${Math.max(6, Math.min(r.left - 14, innerWidth - w - 6))}px`;
    box.style.top = `${r.bottom + 8 + h > innerHeight - 6 ? Math.max(6, r.top - h - 8) : r.bottom + 8}px`;
  };
  const infoHide = () => { const box = document.getElementById('itip'); if (box) box.hidden = true; infoPinned = null; };
  document.addEventListener('pointerover', e => { const b = infoOf(e); if (b && e.pointerType === 'mouse') infoShow(b); });
  document.addEventListener('pointerout', e => { const b = infoOf(e); if (b && e.pointerType === 'mouse' && b !== infoPinned && !b.contains(e.relatedTarget as Node)) infoHide(); });
  document.addEventListener('focusin', e => { const b = infoOf(e); if (b && !coarse.matches) infoShow(b); });
  document.addEventListener('focusout', e => { if (infoOf(e) && !infoPinned) infoHide(); });
  document.addEventListener('click', e => {
    if ((e.target as Element | null)?.closest?.('#itip')) { e.preventDefault(); e.stopImmediatePropagation(); infoHide(); return; }
    const b = infoOf(e); if (b) { e.preventDefault(); if (infoPinned === b) infoHide(); else { infoShow(b); infoPinned = b; } } else if (infoPinned) infoHide(); }, true);
  document.addEventListener('scroll', () => { if (!infoPinned) { const box = document.getElementById('itip'); if (box && !box.hidden && !document.activeElement?.closest?.('.info')) box.hidden = true; } }, { capture: true, passive: true });
  startEngine().then(() => { setStatus('busy', t('st.busy')); calc(); }).catch(err => setStatus('err', `${t('st.nocp')}: ${esc(String(err))}`));
}

// the page and the worker run the same script: the worker has no document
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot(); }
else workerMain();
void getLang; void cpReady;
