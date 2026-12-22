// Application shell: splash screen, menu bar, input rail, KPI strip and tabs. Recalculates on every input change.
import { DEFAULTS, isTwo, isPar, hasMT2, INJ_SH_MIN, PREC_DEF, PREC_AC, pmap, optBoth, recLimits, recSweep, type RecRow, type PMap, type OptBy, P_MIN, P_MAX, optLimited, pgcLim, TE2_MIN, noReceiver, mscAvail, solve, optimum, sweep, type Inputs, type Result, type SweepRow, type PtId, type SysType } from '../core/cycle';
import { pipeTab, pipeNotes, pipeRows, pipeTable, cbTab, cbRows, cbTable, SEC_ORDER, PIPE_DEFAULT, P_ATM, CB_DEFAULT, type PipeState } from './pipes';
import { BG, SAT, CRIT, Tph, sph } from '../core/props';
import { t, num, setLang, getLang, setMainMT, setNoMT, type Lang } from './i18n';
import { plot, plotSize, esc, type Curve, type Mark, type Note } from './plot';
import { scheme } from './scheme';
import { info, infoRow } from './info';
import { pointNumbers, orderedIds, ptKey, edKey, ptX, isWet } from './points';
import { buildXlsx, saveFile, type Cell } from './export';
import { pageOps, buildVectorPdf } from './pdf';
import { sheets, pages, type ReportData } from './report';
import { exergyFlow } from './flow';
import { winter, type WinRes } from '../core/winter';
import { restoreInputs } from './state';
import { tabWin, winCheck, winTables, winRange } from './winter';
import { cmpBox, tabSet, tabCmp, srcName, setLoadMsg, warnText, autoPick, stagesOf, cmpReport, stageName, kindOf, APK, APK_ALT, APK_MAN, autoSet, autoSer } from './cmp';
import { autoSelect, bySeries, N_MAX, NV_MAX, type AutoSet } from '../core/autopick';
import { models, parseCmpFile, addSources, removeSource, CMP_SRC, CMP_HAS, type StageKey, type CmpType, type CmpSrc, type CmpSource } from '../core/comp';

type PMode = 'fixed' | 'opt' | 'optcop';
declare const __APP_VERSION__: string;
type Zoom = number | 'fit' | 'width';   // scheme scale: a factor of the drawing size, fit into the pane, or the pane width
type Theme = 'auto' | 'light' | 'dark';   // colour scheme: from the system, or set by hand
interface State { inp: Inputs; pMode: PMode; tab: string; lang: Lang; open: Record<string, boolean>; pipes: PipeState; zoom?: Zoom; theme?: Theme;
  notesHidden?: boolean }   // the list of warnings folded to one line
const OPEN_DEFAULT: Record<string, boolean> = { 'g.evap': true, 'g.mt': true, 'g.comp': true, 'g.pres': true, 'g.gc': true };
const st: State = { inp: { ...DEFAULTS }, pMode: 'fixed', tab: 'scheme', lang: 'uk', open: { ...OPEN_DEFAULT }, pipes: JSON.parse(JSON.stringify(PIPE_DEFAULT)) };
const KEY = 'co2tool.v1';
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.inp) Object.assign(st, s, { inp: restoreInputs(s.inp), open: { ...OPEN_DEFAULT, ...(s.open || {}) }, pipes: { ...PIPE_DEFAULT, ...(s.pipes || {}), matBy: { ...((s.pipes || {}).matBy || {}) }, ps: { ...PIPE_DEFAULT.ps, ...((s.pipes || {}).ps || {}) }, len: { ...PIPE_DEFAULT.len, ...((s.pipes || {}).len || {}) }, cb: { ...CB_DEFAULT, ...((s.pipes || {}).cb || {}) } } }); } catch { /* storage is optional */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } };
// compressor models loaded by the user from their own files: kept in this browser apart from the calculation state
const CMP_KEY = 'co2tool.cmp.v1';
let cmpStored: CmpSource[] = [];
if (typeof document !== 'undefined') try { const l = JSON.parse(localStorage.getItem(CMP_KEY) || '[]'); if (Array.isArray(l)) { cmpStored = l; addSources(l); } } catch { /* storage is optional */ }
/** stores the loaded models; false when the browser refuses (the data then stay until the page is reloaded) */
const saveCmp = (): boolean => { try { if (cmpStored.length) localStorage.setItem(CMP_KEY, JSON.stringify(cmpStored)); else localStorage.removeItem(CMP_KEY); return true; } catch { return false; } };

interface Field { k: keyof Inputs; label: string; min: number; max: number; step: number; unit: string; dec: number; when?: (i: Inputs) => boolean }
interface Group { g: string; seg?: { key: string; opts: [string, string][]; when?: (i: Inputs) => boolean }; chk?: keyof Inputs; items: Field[]; readout?: string; when?: (i: Inputs) => boolean }
const man = (i: Inputs) => !i.cmpSrc || i.cmpSrc === 'eta';   // manual isentropic efficiencies (no compressor models)
/** single-stage plant with MT evaporators */
const isMT1 = (i: Inputs) => (i.sys === 's1' || i.sys === 's1p') && !!i.mainMT;
/** the second MT line can be switched on: a booster with MT evaporators or a single-stage MT plant */
const mt2Avail = (i: Inputs) => (isTwo(i) && !i.noMT) || isMT1(i);
/** LT booster without MT evaporators */
const isLTB = (i: Inputs) => isTwo(i) && !!i.noMT;
const hasIhx2 = (i: Inputs) => i.sys !== 's1';
const W_ITEMS = (n: 1 | 2 | 3): Field[] => [
  { k: `w${n}i` as keyof Inputs, label: 'f.in', min: 0, max: 120, step: 0.5, unit: '°C', dec: 1 },
  { k: `w${n}o` as keyof Inputs, label: 'f.out', min: 1, max: 150, step: 0.5, unit: '°C', dec: 1 },
  { k: `d${n}` as keyof Inputs, label: 'f.pin', min: 0.5, max: 20, step: 0.5, unit: 'K', dec: 1 }];
// liquid feed of an evaporator line: direct expansion or pumped (circulation receiver); the pump fields of a pumped line
const FEED = (key: keyof Inputs) => ({ key, opts: [['dx', 'm.dx'], ['pump', 'm.pump']] as [string, string][] });
const PUMP_ITEMS = (feed: keyof Inputs, n: keyof Inputs, H: keyof Inputs, e: keyof Inputs): Field[] => {
  const on = (i: Inputs) => i[feed] === 'pump';
  return [{ k: n, label: 'f.pn', min: 1, max: 20, step: 0.1, unit: '', dec: 1, when: on }, { k: H, label: 'f.pH', min: 0, max: 100, step: 1, unit: 'u.m', dec: 1, when: on },
    { k: e, label: 'f.pEta', min: 0.05, max: 1, step: 0.01, unit: '', dec: 2, when: on }];
};
const GROUPS: Group[] = [
  { g: 'g.evap', seg: FEED('feed'), items: [{ k: 'Te', label: 'f.Te', min: -50, max: 20, step: 0.5, unit: '°C', dec: 1 }, { k: 'SH', label: 'f.SH', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => i.feed !== 'pump' },
    { k: 'Q0', label: 'f.Q0', min: 1, max: 2000, step: 1, unit: 'u.kW', dec: 1 }, { k: 'dts', label: 'f.dts', min: 0, max: 5, step: 0.1, unit: 'K', dec: 1 }, ...PUMP_ITEMS('feed', 'pn', 'pH', 'pEta')], readout: 'evap' },
  { g: 'g.lt2', seg: FEED('feed2'), when: i => i.lt2Mode === 'on', items: [{ k: 'Te2', label: 'f.Te2', min: TE2_MIN, max: 10, step: 0.5, unit: '°C', dec: 1 }, { k: 'SH2', label: 'f.SH', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => i.feed2 !== 'pump' },
    { k: 'Q0LT2', label: 'f.Q0', min: 0, max: 2000, step: 1, unit: 'u.kW', dec: 1 }, { k: 'dts2', label: 'f.dts', min: 0, max: 5, step: 0.1, unit: 'K', dec: 1 }, ...PUMP_ITEMS('feed2', 'pn2', 'pH2', 'pEta2')], readout: 'lt2' },
  // LT booster: the group holds only the saturation temperature of the intermediate pressure
  { g: 'g.mt', seg: { ...FEED('feedMT'), when: i => !i.noMT }, when: isTwo, items: [{ k: 'TeMT', label: 'f.TeMT', min: -30, max: 25, step: 0.5, unit: '°C', dec: 1 },
    ...([{ k: 'SHMT', label: 'f.SH', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1, when: (i: Inputs) => i.feedMT !== 'pump' },
    { k: 'Q0MT', label: 'f.Q0MT', min: 0, max: 5000, step: 1, unit: 'u.kW', dec: 1 }, { k: 'dtsMT', label: 'f.dts', min: 0, max: 5, step: 0.1, unit: 'K', dec: 1 }, ...PUMP_ITEMS('feedMT', 'pnMT', 'pHMT', 'pEtaMT')] as Field[])
      .map(f => ({ ...f, when: (i: Inputs) => !i.noMT && (!f.when || f.when(i)) }))], readout: 'mt' },
  { g: 'g.mt2', seg: FEED('feedMT2'), when: hasMT2, items: [{ k: 'TeMT2', label: 'f.TeMT', min: -30, max: 25, step: 0.5, unit: '°C', dec: 1 }, { k: 'SHMT2', label: 'f.SH', min: 0, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => i.feedMT2 !== 'pump' },
    { k: 'Q0MT2', label: 'f.Q0MT', min: 0, max: 5000, step: 1, unit: 'u.kW', dec: 1 }, { k: 'dtsMT2', label: 'f.dts', min: 0, max: 5, step: 0.1, unit: 'K', dec: 1 }, ...PUMP_ITEMS('feedMT2', 'pnMT2', 'pHMT2', 'pEtaMT2')], readout: 'mt2' },
  { g: 'g.rec', when: i => !noReceiver(i), seg: { key: 'recMode', opts: [['fixed', 'm.fixed'], ['opt', 'm.ropt']] },
    items: [{ k: 'prec', label: 'f.prec', min: 8, max: 73, step: 0.5, unit: 'u.bar', dec: 1 },
      { k: 'recDp', label: 'f.recDp', min: 1, max: 20, step: 0.5, unit: 'u.bar', dec: 1, when: i => i.recMode === 'opt' },
      { k: 'recMax', label: 'f.recMax', min: 20, max: 70, step: 1, unit: 'u.bar', dec: 0, when: i => i.recMode === 'opt' }], readout: 'rec' },
  { g: 'g.ac', chk: 'acMode',
    items: [{ k: 'Qac', label: 'f.Qac', min: 0, max: 2000, step: 1, unit: 'u.kW', dec: 1 }, { k: 'aci', label: 'f.in', min: 0.5, max: 40, step: 0.5, unit: '°C', dec: 1 },
      { k: 'aco', label: 'f.out', min: 0, max: 35, step: 0.5, unit: '°C', dec: 1 }, { k: 'dac', label: 'f.pin', min: 0.5, max: 20, step: 0.5, unit: 'K', dec: 1 }], readout: 'ac' },
  { g: 'g.comp',
    items: [{ k: 'eta', label: 'f.eta', min: 0.3, max: 0.95, step: 0.01, unit: '', dec: 2, when: man }, { k: 'eta2', label: 'f.eta2', min: 0.3, max: 0.95, step: 0.01, unit: '', dec: 2, when: i => man(i) && isTwo(i) },
      { k: 'eta3', label: 'f.eta3', min: 0.3, max: 0.95, step: 0.01, unit: '', dec: 2, when: i => man(i) && isPar(i) }, { k: 'eta4', label: 'f.eta4', min: 0.3, max: 0.95, step: 0.01, unit: '', dec: 2, when: i => man(i) && i.lt2Mode === 'on' },
      { k: 'eta5', label: 'f.eta5', min: 0.3, max: 0.95, step: 0.01, unit: '', dec: 2, when: i => man(i) && hasMT2(i) },
      { k: 'cLoss', label: 'f.cLoss', min: 0, max: 0.3, step: 0.01, unit: '', dec: 2 }], readout: 'comp' },
  { g: 'g.ic', when: isTwo, seg: { key: 'icMode', opts: [['air', 'm.icair'], ['water', 'm.icwater']] },
    items: [{ k: 'icTa', label: 'f.icTa', min: 0, max: 80, step: 0.5, unit: '°C', dec: 1, when: i => i.icMode === 'air' },
    { k: 'wici', label: 'f.in', min: 0, max: 120, step: 0.5, unit: '°C', dec: 1, when: i => i.icMode !== 'air' }, { k: 'wico', label: 'f.out', min: 1, max: 150, step: 0.5, unit: '°C', dec: 1, when: i => i.icMode !== 'air' },
    { k: 'dic', label: 'f.pin', min: 0.5, max: 20, step: 0.5, unit: 'K', dec: 1, when: i => i.icMode !== 'air' }, { k: 'shHP', label: 'f.shHP', min: 0, max: 40, step: 0.5, unit: 'K', dec: 1 }], readout: 'ic' },
  { g: 'g.inj', when: isTwo, chk: 'injMode', items: [{ k: 'injT2', label: 'f.injT2', min: 60, max: 180, step: 1, unit: '°C', dec: 0 }, { k: 'injSH', label: 'f.injSH', min: INJ_SH_MIN, max: 40, step: 0.5, unit: 'K', dec: 1 }], readout: 'inj' },
  { g: 'g.pres', seg: { key: 'pMode', opts: [['fixed', 'm.fixed'], ['opt', 'm.opt'], ['optcop', 'm.optcop']] }, items: [{ k: 'pgc', label: 'f.pgc', min: P_MIN, max: P_MAX, step: 0.5, unit: 'u.bar', dec: 2 }], readout: 'opt' },
  { g: 'g.w1', chk: 'gc1', items: W_ITEMS(1), readout: 'w1' },
  { g: 'g.w2', chk: 'gc2', items: W_ITEMS(2), readout: 'w2' },
  { g: 'g.w3', chk: 'gc3', items: W_ITEMS(3), readout: 'w3' },
  { g: 'g.gc', chk: 'gc4', items: [{ k: 'T3', label: 'f.T3', min: -10, max: 50, step: 0.5, unit: '°C', dec: 1 },
    { k: 'scMin', label: 'f.scMin', min: 0, max: 10, step: 0.5, unit: 'K', dec: 1 }], readout: 'gc' },
  { g: 'g.sc', chk: 'scMode', items: [{ k: 'Tsc', label: 'f.Tsc', min: -20, max: 50, step: 0.5, unit: '°C', dec: 1 }, { k: 'dpsc', label: 'f.dpsc', min: 0, max: 5, step: 0.05, unit: 'u.bar', dec: 2 }], readout: 'sc' },
  // liquid subcooler on the MT suction: two-stage plants and single-stage MT plants with a receiver
  { g: 'g.msc', when: i => mscAvail(i), chk: 'mscMode', items: [{ k: 'mscDT', label: 'f.mscDT', min: 0.5, max: 30, step: 0.5, unit: 'K', dec: 1 },
    { k: 'mscSH', label: 'f.mscSH', min: 0, max: 40, step: 0.5, unit: 'K', dec: 1 }, { k: 'dpmh', label: 'f.dpmh', min: 0, max: 5, step: 0.05, unit: 'u.bar', dec: 2 },
    { k: 'dpmc', label: 'f.dpmc', min: 0, max: 5, step: 0.05, unit: 'u.bar', dec: 2 }], readout: 'msc' },
  { g: 'g.ihx', chk: 'ihxMode', items: [{ k: 'eps', label: 'f.eps', min: 0, max: 1, step: 0.01, unit: '', dec: 2 }], readout: 'ihx' },
  { g: 'g.ihx3', when: i => i.lt2Mode === 'on', chk: 'ihx3Mode', items: [{ k: 'eps3', label: 'f.eps', min: 0, max: 1, step: 0.01, unit: '', dec: 2 }], readout: 'ihx3' },
  { g: 'g.ihx2', when: hasIhx2, chk: 'ihx2Mode', items: [{ k: 'eps2', label: 'f.eps', min: 0, max: 1, step: 0.01, unit: '', dec: 2 }], readout: 'ihx2' },
  { g: 'g.dp', items: (['dpd', 'dpic', 'dp1', 'dp2', 'dp3', 'dp4', 'dpac', 'dpx2h', 'dpx2c', 'dpxh', 'dpxc', 'dpe'] as (keyof Inputs)[]).map(k => ({ k, label: 'f.' + k, min: 0, max: 5, step: 0.05, unit: 'u.bar', dec: 2,
    when: k === 'dpic' ? isTwo : k === 'dpx2h' || k === 'dpx2c' ? hasIhx2 : undefined })), readout: 'dp' },
  { g: 'g.env', items: [{ k: 'T0', label: 'f.T0', min: -20, max: 45, step: 1, unit: '°C', dec: 0 }] },
];
const TABS = ['scheme', 'cmp', 'ph', 'ts', 'ex', 'gc', 'pres', 'pipes', 'win', 'pts', 'set'];
const $ = (id: string) => document.getElementById(id)!;
const unit = (u: string) => (u.startsWith('u.') ? t(u) : u);
const segVal = (key: string): string => (key === 'pMode' ? st.pMode : String(st.inp[key as keyof Inputs]));

function shell(): void {
  setMainMT(isMT1(st.inp)); setNoMT(isLTB(st.inp));
  // system type first, then the parameter groups as collapsible blocks; only the groups of this system are shown
  // system type from two check boxes: second (HP) stage with the MT evaporators, parallel compressor
  let rail = `<div class="sysbox"><span class="sysh">${t('g.sys')}${info(t('sys.note'))}</span>`
    // evaporators: LT and MT -> two-stage (booster); MT only or LT only -> single stage
    + `<label class="chk"><input type="checkbox" id="chk-lt"${!isMT1(st.inp) ? ' checked' : ''}>${t('sys.lt')}</label>`
    + `<label class="chk"><input type="checkbox" id="chk-mt"${(isTwo(st.inp) && !isLTB(st.inp)) || isMT1(st.inp) ? ' checked' : ''}>${t('sys.mt')}</label>`
    + `<label class="chk"><input type="checkbox" id="chk-par"${isPar(st.inp) ? ' checked' : ''}>${t('sys.par')}</label>`
    // second LT line (any system) and second MT line (two-stage only)
    + `<label class="chk"><input type="checkbox" id="chk-lt2Mode" data-chk="lt2Mode"${st.inp.lt2Mode === 'on' ? ' checked' : ''}>${t('sys.lt2')}</label>`
    + `<label class="chk" id="lbl-mt2"${mt2Avail(st.inp) ? '' : ' hidden'}><input type="checkbox" id="chk-mt2Mode" data-chk="mt2Mode"${st.inp.mt2Mode === 'on' ? ' checked' : ''}>${t('sys.mt2')}</label>`
    + `<div class="lpbox" id="lpbox"${st.inp.sys === 's2p' && !isLTB(st.inp) ? '' : ' hidden'}><label for="sel-lp">${t('f.lpTo')}</label><select id="sel-lp">${(['mt', 'par'] as const).map(v => `<option value="${v}"${st.inp.lpTo === v ? ' selected' : ''}>${t('lp.' + v)}</option>`).join('')}</select></div></div>`;
  for (const g of GROUPS) {
    // a group that can be switched off carries its check box in the header, so it works with the group collapsed
    const chk = g.chk ? `<input type="checkbox" class="gchk" id="chk-${g.chk}" data-chk="${g.chk}" title="${t('m.on')}" aria-label="${t(g.g)}: ${t('m.on')}"${st.inp[g.chk] !== 'off' ? ' checked' : ''}>` : '';
    rail += `<details class="grp${g.chk && st.inp[g.chk] === 'off' ? ' goff' : ''}" id="grp-${g.g.slice(2)}" data-g="${g.g}"${st.open[g.g] ? ' open' : ''}><summary>${chk}<span>${t(g.g)}</span></summary><div class="grp-in">`;
    // on / off check box of the group (heat exchangers)
    if (g.seg) {
      rail += `<div class="seg" id="segbox-${g.seg.key}" role="group" aria-label="${t(g.g)}"${g.seg.when && !g.seg.when(st.inp) ? ' hidden' : ''}>` + g.seg.opts.map(([v, l]) =>
        `<button type="button" id="seg-${g.seg!.key}-${v}" data-seg="${g.seg!.key}" data-val="${v}" aria-pressed="${segVal(g.seg!.key) === v}">${t(l)}</button>`).join('') + '</div>';
    }
    for (const f of g.items) {
      rail += `<div class="fld" id="fld-${f.k}"><label for="n-${f.k}">${t(f.label)}</label><input type="number" id="n-${f.k}" data-k="${f.k}" min="${f.min}" max="${f.max}" step="${f.step}"><span class="un">${unit(f.unit)}</span></div>`;
    }
    if (g.readout) rail += `<p class="ro" id="ro-${g.readout}"></p>`;
    if (g.g === 'g.comp') rail += '<div class="cmpbox" id="cmpbox"></div>';
    rail += '</div></details>';
  }
  // compact strip: short labels, the full name as a tooltip
  const kpi = (id: string, label: string) => `<div class="kpi" title="${esc(label)}"><span class="kl">${t('ks.' + id.slice(2))}</span><span class="kv" id="${id}">—</span></div>`;
  $('app').innerHTML =
    `<header class="bar"><div class="brand"><strong>CO₂ calculation tool</strong><span class="sub">${t('app.sub')}</span><span class="ver">v${__APP_VERSION__}</span></div>` +
    // on a phone the menu folds behind the "more" button
    `<button type="button" class="more" id="btn-more" aria-expanded="false" aria-controls="menu" aria-label="${t('m.menu')}">⋯</button>` +
    `<nav class="menu" id="menu"><button type="button" id="btn-reset">${t('menu.reset')}</button><button type="button" id="btn-pdf">${t('menu.pdf')}</button><button type="button" id="btn-xlsx">${t('menu.xlsx')}</button>` +
    `<div class="seg lang" role="group" aria-label="Language"><button type="button" id="lang-uk" data-lang="uk" aria-pressed="${st.lang === 'uk'}">UK</button><button type="button" id="lang-en" data-lang="en" aria-pressed="${st.lang === 'en'}">EN</button></div>`
    + `<div class="seg lang theme" role="group" aria-label="${t('th.title')}">` + (['auto', 'light', 'dark'] as Theme[]).map(v => `<button type="button" id="theme-${v}" data-theme-set="${v}" title="${t('th.' + v)}" aria-label="${t('th.' + v)}" aria-pressed="${(st.theme ?? 'auto') === v}">${{ auto: THEME_AUTO, light: '☀', dark: '☾' }[v]}</button>`).join('') + '</div></nav></header>' +
    // narrow screen: the parameters slide in from the left over the results (drawer), its head keeps the EER in view
    `<div class="work"><aside class="rail" id="rail" aria-label="${t('m.params')}"><div class="rhead"><b>${t('m.params')}</b><span class="rh-v">EER <b id="r-eer">—</b></span><button type="button" class="rclose" id="btn-rclose">${t('m.done')}</button></div><div class="rail-in">${rail}</div></aside>`
    + `<div class="rback" id="rback"></div><main class="main">` +
    // narrow screen: a compact bar that stays at the top: the parameters button and the main readings
    `<div class="mbar"><button type="button" class="mpar" id="btn-rail" aria-controls="rail" aria-expanded="false">☰ ${t('m.params')}</button><span class="mv">EER <b id="m-eer">—</b></span><span class="mv">N <b id="m-n">—</b></span><span class="mst" id="m-st"></span></div>` +
    `<section class="kpis"><div class="kpi lead"><span class="kl">${t('k.EER')}</span><span class="kv" id="k-eer">—</span></div>` +
    // capacity and power of every circuit separately; cells of absent circuits are hidden
    kpi('k-q0', t('k.Q0')) + kpi('k-q0lt2', t('k.Q0LT2')) + kpi('k-q0mt', t('k.Q0MT')) + kpi('k-q0mt2', t('k.Q0MT2')) + kpi('k-qac', t('k.Qac')) + kpi('k-n1', t('k.N1')) + kpi('k-n4', t('k.N4')) + kpi('k-n2', t('p.cmhp')) + kpi('k-n5', t('k.N5')) + kpi('k-n3', t('p.cmp')) + kpi('k-np', t('k.Np'))
    + kpi('k-qgc', t('k.Qgc')) + kpi('k-qair', t('k.Qair')) + kpi('k-coph', t('k.COPh')) + '</section>' +
    `<div class="status" id="status" role="status"></div>` +
    `<div class="tabs" role="tablist">` + TABS.map(k => `<button type="button" role="tab" id="tab-${k}" data-tab="${k}" aria-selected="${st.tab === k}">${t('t.' + k)}</button>`).join('') + '</div>' +
    `<section class="pane" id="pane" role="tabpanel"></section></main></div>`;
  for (const g of GROUPS) for (const f of g.items) syncField(f);
}
function syncField(f: Field): void {
  const v = val(f);
  (document.getElementById('n-' + f.k) as HTMLInputElement).value = String(+v.toFixed(f.dec));
}
const val = (f: Field) => st.inp[f.k] as number;
const setVal = (f: Field, v: number) => { (st.inp[f.k] as number) = v; };
/** allowed value of a field: its own range and the interlocks (heated water outlet above its inlet, chilled AC water outlet below its inlet) */
function clamp(f: Field, v: number): number {
  let x = Math.min(f.max, Math.max(f.min, v));
  const i = st.inp;
  if (f.k === 'wico') x = Math.max(x, i.wici + 0.5);
  if (f.k === 'wici') x = Math.min(x, i.wico - 0.5);
  if (f.k === 'aco') x = Math.min(x, i.aci - 0.5);
  if (f.k === 'aci') x = Math.max(x, i.aco + 0.5);
  for (const n of [1, 2, 3]) {
    if (f.k === `w${n}o`) x = Math.max(x, (i[`w${n}i` as keyof Inputs] as number) + 0.5);
    if (f.k === `w${n}i`) x = Math.min(x, (i[`w${n}o` as keyof Inputs] as number) - 0.5);
  }
  return x;
}
const FIELDS = () => GROUPS.flatMap(g => g.items);
const field = (k: string) => FIELDS().find(f => f.k === k)!;

// ---------- tab contents
const kJ = (h: number) => h / 1e3, b = (p: number) => p / 1e5;
// ---- scheme scale: buttons, Ctrl + wheel about the pointer, dragging pans a scaled scheme
const ZMIN = 0.3, ZMAX = 4;
function zoomBox(svg: string): string {
  const z = st.zoom ?? 'fit';
  return `<div class="zbar" role="group" aria-label="${t('zm.t')}"><button type="button" data-zoom="out" title="${t('zm.out')}" aria-label="${t('zm.out')}">−</button><span class="zval" id="zval"></span>`
    + `<button type="button" data-zoom="in" title="${t('zm.in')}" aria-label="${t('zm.in')}">+</button><button type="button" data-zoom="fit" aria-pressed="${z === 'fit'}">${t('zm.fit')}</button>`
    + `<button type="button" data-zoom="width" aria-pressed="${z === 'width'}">${t('zm.width')}</button><button type="button" data-zoom="1" aria-pressed="${z === 1}">100 %</button><span class="zhint">${t('zm.hint')}</span></div>`
    + `<div class="zwrap${typeof z === 'number' ? ' zpan' : ''}" id="zwrap">${svg}</div>`;
}
/** the scale of the scheme now on the screen (screen px per drawing unit) */
function zoomNow(): number {
  const svg = document.querySelector('#zwrap svg.scheme') as SVGSVGElement | null;
  if (!svg) return 1;
  const rc = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;   // the drawing keeps its proportions inside the element
  return Math.min(rc.width / vb.width, rc.height / vb.height);
}
function applyZoom(): void {
  const svg = document.querySelector('#zwrap svg.scheme') as SVGSVGElement | null, wrap = document.getElementById('zwrap');
  if (!svg || !wrap) return;
  const z = st.zoom ?? 'fit', w = svg.viewBox.baseVal.width;
  svg.style.width = typeof z === 'number' ? `${w * z}px` : z === 'width' ? '100%' : '';
  svg.style.maxWidth = typeof z === 'number' ? 'none' : '';
  svg.style.minWidth = '0';
  svg.style.maxHeight = z === 'fit' ? '' : 'none';
  wrap.classList.toggle('zpan', z !== 'fit');
  const zv = document.getElementById('zval'); if (zv) zv.textContent = `${Math.round(zoomNow() * 100)} %`;
  document.querySelectorAll('[data-zoom]').forEach(b => { const v = (b as HTMLElement).dataset.zoom!; if (['fit', 'width', '1'].includes(v)) b.setAttribute('aria-pressed', String(String(z) === v)); });
}
/** set a numeric scale keeping the drawing point under (cx, cy) in place */
function zoomTo(f: number, cx?: number, cy?: number): void {
  const wrap = document.getElementById('zwrap'); if (!wrap) return;
  const old = zoomNow(), nz = Math.min(ZMAX, Math.max(ZMIN, f)), rc = wrap.getBoundingClientRect();
  const px = (cx ?? rc.left + rc.width / 2) - rc.left, py = (cy ?? rc.top + rc.height / 2) - rc.top;
  const ux = (wrap.scrollLeft + px) / old, uy = (wrap.scrollTop + py) / old;
  st.zoom = nz; applyZoom();
  wrap.scrollLeft = ux * nz - px; wrap.scrollTop = uy * nz - py; save();
}

function tabScheme(r: Result): string {
  const chip = (cls: string, k: string) => `<span class="chip"><i class="${cls}"></i>${t(k)}</span>`;
  return zoomBox(scheme(st.inp, r)) + `<div class="legend">${chip('l-hp', 's.legend.hp')}${chip('l-mp', 's.legend.mp')}${r.two || !r.par ? chip('l-mt', r.mt2 ? 's.legend.mt1' : 's.legend.mt') : ''}${r.mt2 ? chip('l-mt2', 's.legend.mt2') : ''}${chip('l-lp', r.lt2 ? 's.legend.lp1' : 's.legend.lp')}${r.lt2 ? chip('l-lp2', 's.legend.lp2') : ''}${chip('l-w', 's.legend.w')}${info(t('s.full'))}</div>`;
}
/** the main circuit as a sequence of points: compression, gas coolers, [IHX-2], HPV, receiver liquid, IHX-1, LT
 *  evaporator, suction side */
function cyclePath(r: Result): PtId[] {
  // LP -> parallel: the LT gas is compressed by the LP stage and then by the parallel compressor
  const hdr = r.par || (r.lt2 && !r.two), lp: PtId[] = r.lt2 ? ['i1', 'ix'] : ['i1'];
  const comp: PtId[] = r.lpp ? ['1', ...lp, 'i2', 'pm', 'p2'] : r.two ? ['1', ...lp, 'i2', 'i3', r.par ? 'c2' : '2'] : ['1', hdr ? 'c2' : '2'];
  return [...comp, ...(hdr ? ['2' as PtId] : []), '2x', 'a', 'b', 'c', '3', ...(r.Qsc > 0 ? ['3s' as PtId] : []), ...(r.ihx2 ? ['3x' as PtId] : []), ...(r.ac.on ? ['r0' as PtId] : []), 'r', ...(r.x > 0 ? ['L' as PtId] : []), ...(r.msc.on ? ['k1' as PtId] : []), 'Lx', ...(r.lt2 ? ['Ly' as PtId] : []), '5', '6',
    ...(r.sys === 's1' ? ['7' as PtId] : []), '1x', '1'];
}
/** side branches drawn dashed: the flash gas and the MT evaporator */
function flashPath(r: Result): PtId[] {
  if (r.mf <= 0) return [];
  if (r.sys === 's1') return ['r', 'V', 'F', '7'];
  if (r.sys === 's2') return ['r', 'V', 'F', 'Fx', 'i3'];
  if (r.lpp) return ['r', 'V', 'Fx', 'pm'];
  return ['r', 'V', 'Fx', 'p2', '2'];
}
/** MT evaporator branch; with LP -> parallel it continues through the HP compressor to the discharge header */
function mtPath(r: Result, second = false): PtId[] {
  // the MT liquid is taken after the last IHX; the MT gas goes through its suction line / regulator to the HP suction
  const Lq: PtId = r.lt2 ? 'Ly' : 'Lx';
  if (second) return [Lq, 'n5', 'n6', 'n1', 'n2', '2'];     // MT-2 on its own compressor into the header
  return r.lpp ? [Lq, 'm5', 'm6', 'i3', 'c2', '2'] : [Lq, 'm5', 'm6', 'i3'];
}
/** the liquid that feeds the injection and the cold side of the MT-suction subcooler: after that subcooler when it is on */
const liqOut = (r: Result): PtId => (r.msc.on ? 'k1' : r.x > 0 ? 'L' : 'r');
/** cold side of the MT-suction subcooler: liquid - EEV - boiling and superheating - suction */
const mscPath = (r: Result): PtId[] => ['k1', 'k2', 'k3', r.two ? 'i3' : '1'];
/** LT-2 line: liquid - EEV - evaporator - IHX-3 - suction line - compressor - (LP mixing or discharge header) */
function lt2Path(r: Result): PtId[] { return ['Ly', 'b5', 'b6', 'b1x', 'b1', 'b2', r.two ? 'ix' : '2']; }
function tabPh(r: Result): string {
  const pn = pointNumbers(r);
  const P = r.pt, xy = (ids: PtId[]) => ({ x: ids.map(i => kJ(P[i].h)), y: ids.map(i => b(P[i].p)) });
  const curves: Curve[] = BG.isotherms.map(i => ({ x: i.h.map(kJ), y: i.p.map(b), cls: 'c-iso' }));
  const hTop = Math.max(P['2'].h, r.par ? P.p2.h : 0, P.c2.h, r.lt2 ? P.b2.h : 0);
  const xmax = Math.max(560, Math.ceil(kJ(hTop) / 50) * 50 + 50);
  const notes: Note[] = BG.isotherms.map(i => ({ x: kJ(i.h[0]), y: b(i.p[0]), text: i.T + '°', cls: 'isol', anchor: 'middle' as const, dy: 13 })).filter(q => q.x < xmax - 10 && q.x > 235)
    .filter((_, k) => plotSize.w >= 600 || k % 2 === 0);   // a narrow chart labels every other isotherm
  curves.push({ x: [...SAT.hl, ...[...SAT.hv].reverse()].map(kJ), y: [...SAT.p, ...[...SAT.p].reverse()].map(b), cls: 'c-dome' });
  if (r.two) curves.push({ ...xy(['1', 'i1s']), cls: 'c-aux', dash: true }, { ...xy(['i3', '2s']), cls: 'c-aux', dash: true });
  else curves.push({ ...xy(['1', '2s']), cls: 'c-aux', dash: true });
  if (r.par && (r.mf > 0 || r.lpp)) curves.push({ ...xy([r.lpp ? 'pm' : 'Fx', 'p2s']), cls: 'c-aux', dash: true });
  curves.push({ ...xy(cyclePath(r)), cls: 'c-cycle' });
  const fp = flashPath(r);
  if (fp.length) curves.push({ ...xy(fp), cls: 'c-flash', dash: true });
  if (r.two && st.inp.Q0MT > 0) curves.push({ ...xy(mtPath(r)), cls: 'c-mt', dash: true });
  if (r.mt2 && r.Q0MT2 > 0) curves.push({ ...xy(mtPath(r, true)), cls: 'c-mt2', dash: true });
  if (r.lt2 && r.Q0LT2 > 0) curves.push({ ...xy(lt2Path(r)), cls: 'c-lt2', dash: true });
  const injd = r.two && r.inj.on && r.inj.m > 0;
  if (injd) curves.push({ ...xy([liqOut(r), 'j', 'i3']), cls: 'c-inj', dash: true });
  if (r.msc.act) curves.push({ ...xy(mscPath(r)), cls: 'c-msc', dash: true });
  const at = (id: PtId, dx: number, dy: number): Mark => ({ x: kJ(P[id].h), y: b(P[id].p), label: pn[id] ?? '', dx, dy });
  const marks: Mark[] = [at('1', 8, 16), at('2', 8, -8), at('a', -4, -10), at('b', -4, -10), at('3', -16, -8), at('r', 6, 16), at('Lx', -20, 14), at('5', -16, 16), at('6', -2, 18)];
  if (r.ihx2) marks.push(at('3x', -24, 16));
  if (r.sys === 's1') marks.push(at('7', -16, 18));
  if (r.two) marks.push(at('i1', 8, -6), at('i2', -18, -6), ...(r.lpp ? [at('pm', 6, 14)] : [at('i3', 6, 14)]));
  if (r.two && st.inp.Q0MT > 0) marks.push(at('m5', -18, 14), at('m6', 6, 14));
  if (r.mf > 0) marks.push(at('L', -16, -8), at('V', 8, -8));
  if (r.mf > 0 && r.ihx2) marks.push(at('Fx', 8, -8));
  if (r.par) marks.push(at('c2', -22, -8), ...(r.mf > 0 || r.lpp ? [at('p2', 8, -8)] : []));
  if (r.lt2) marks.push(at('Ly', -20, 14), at('b5', -18, 14), at('b6', -2, 18), at('b2', 8, -8));
  if (r.mt2 && r.Q0MT2 > 0) marks.push(at('n5', -18, 14), at('n6', 6, 14), at('n2', 8, -8));
  if (r.Qsc > 0) marks.push(at('3s', -18, 16));
  if (injd) marks.push(at('j', -18, 14));
  if (r.msc.act) marks.push(at('k1', -18, -8), at('k3', 8, -8));
  return plot({
    x: { min: 100, max: xmax, label: t('ax.h') }, y: { min: 8, max: 200, log: true, ticks: [8, 10, 15, 20, 30, 40, 50, 70, 100, 150, 200], label: t('ax.p') },
    curves, marks, notes, legend: [{ label: t('c.cycle'), cls: 'c-cycle' }, { label: t('c.isen'), cls: 'c-aux', dash: true }, { label: t('c.flash'), cls: 'c-flash', dash: true }, ...(r.two ? [{ label: t(r.mt2 ? 'c.mt1' : 'c.mt'), cls: 'c-mt', dash: true }] : []), ...(r.mt2 ? [{ label: t('c.mt2'), cls: 'c-mt2', dash: true }] : []), ...(r.lt2 ? [{ label: t('c.lt2'), cls: 'c-lt2', dash: true }] : []), ...(injd ? [{ label: t('c.inj'), cls: 'c-inj', dash: true }] : []), ...(r.msc.act ? [{ label: t('s.msc'), cls: 'c-msc', dash: true }] : [])],
  }) + infoRow(getLang() === 'uk' ? 'Сірі лінії — ізотерми, підписи в °C.' : 'Grey lines are isotherms, labels in °C.');
}
/** T-s polyline of an isobar between two enthalpies */
function isoSeg(p: number, h0: number, h1: number, n = 24): { s: number[]; T: number[] } { return isoSeg2(p, h0, p, h1, n); }
/** T-s polyline between (p0, h0) and (p1, h1) with the pressure linear in the enthalpy */
function isoSeg2(p0: number, h0: number, p1: number, h1: number, n = 24): { s: number[]; T: number[] } {
  const s: number[] = [], T: number[] = [];
  for (let i = 0; i <= n; i++) { const f = i / n, h = h0 + f * (h1 - h0), p = p0 + f * (p1 - p0); s.push(sph(p, h) / 1e3); T.push(Tph(p, h)); }
  return { s, T };
}
function tabTs(r: Result): string {
  const pn = pointNumbers(r);
  const P = r.pt, kS = (s: number) => s / 1e3;
  const ymin = Math.floor((Math.min(st.inp.Te, r.lt2 ? st.inp.Te2 : 0, -20) - 10) / 20) * 20, ymax = Math.max(140, Math.ceil(r.T2max / 20) * 20 + 20);
  const xmin = 0.8, xmax = Math.max(2.2, Math.ceil(Math.max(kS(P['2'].s), kS(P.c2.s), r.par ? kS(P.p2.s) : 0) * 10 + 1) / 10);
  const curves: Curve[] = BG.isobars.map(i => ({ x: i.s.map(kS), y: i.T, cls: 'c-iso' }));
  const notes: Note[] = BG.isobars.map(i => { let k = 0; for (let j = 0; j < i.T.length; j++) if (i.T[j] <= ymax - 8 && i.s[j] / 1e3 <= xmax - 0.02) k = j; return { x: kS(i.s[k]), y: i.T[k], text: String(i.p / 1e5), cls: 'isol', anchor: 'end' as const, dx: -4, dy: -3 }; });
  curves.push({ x: [...SAT.sl, ...[...SAT.sv].reverse()].map(kS), y: [...SAT.T, ...[...SAT.T].reverse()], cls: 'c-dome' });
  const join = (parts: { s: number[]; T: number[] }[]) => ({ x: parts.flatMap(q => q.s), y: parts.flatMap(q => q.T) });
  const pr = P.r.p;
  const line = (a: PtId, c: PtId) => ({ s: [kS(P[a].s), kS(P[c].s)], T: [P[a].T, P[c].T] });
  // between two points the pressure changes linearly with the enthalpy (pressure drop in a heat exchanger)
  const path = (a: PtId, c: PtId, n = 24) => isoSeg2(P[a].p, P[a].h, P[c].p, P[c].h, n);
  // solid: compression, discharge line, gas coolers, IHX-2; receiver liquid, IHX-1, evaporator, suction side
  const hdr = r.par || (r.lt2 && !r.two), hpOut: PtId = hdr ? 'c2' : '2', ic0: PtId = r.lt2 ? 'ix' : 'i1';
  const lpc = r.lt2 ? [line('1', 'i1'), line('i1', 'ix')] : [line('1', 'i1')];
  const comp = r.lpp ? [...lpc, path(ic0, 'i2', 20), line('i2', 'pm'), line('pm', 'p2')] : r.two ? [...lpc, path(ic0, 'i2', 20), line('i2', 'i3'), line('i3', hpOut)] : [line('1', hpOut)];
  const hot: PtId = r.Qsc > 0 ? '3s' : '3';
  curves.push({ ...join([...comp, ...(hdr ? [line(r.lpp ? 'p2' : 'c2', '2')] : []), line('2', '2x'), path('2x', 'a', 40), path('a', 'b', 40), path('b', 'c', 30), path('c', '3', 20), ...(r.Qsc > 0 ? [path('3', '3s', 10)] : []), ...(r.ihx2 ? [path(hot, '3x', 8)] : [])]), cls: 'c-cycle' });
  const Lin: PtId = r.x > 0 ? 'L' : 'r';
  if (r.x > 0) curves.push({ ...join([isoSeg(pr, P.r.h, P.L.h, 4)]), cls: 'c-cycle' });
  curves.push({ ...join([...(r.msc.on ? [path(Lin, 'k1', 6), path('k1', 'Lx', 6)] : [path(Lin, 'Lx', 6)]), ...(r.lt2 ? [path('Lx', 'Ly', 6)] : [])]), cls: 'c-cycle' });
  curves.push({ ...join([path('5', '6', 40), ...(r.sys === 's1' ? [path('6', '7', 6), path('7', '1x', 10)] : [path('6', '1x', 10)]), line('1x', '1')]), cls: 'c-cycle' });
  if (r.ac.on) curves.push({ ...join([path('r0', 'r', 12)]), cls: 'c-cycle' });
  const Lq: PtId = r.lt2 ? 'Ly' : 'Lx';
  curves.push({ ...join([line(r.ihx2 ? '3x' : hot, r.ac.on ? 'r0' : 'r')]), cls: 'c-cycle', dash: true }, { ...join([line(Lq, '5')]), cls: 'c-cycle', dash: true });
  // flash gas: receiver vapour - (bypass valve) - (IHX-2) - mixing or parallel compressor
  if (r.mf > 0) {
    const fl = r.sys === 's1' ? [isoSeg(pr, P.r.h, P.V.h, 4), line('V', 'F'), line('F', '7')] : r.sys === 's2' ? [isoSeg(pr, P.r.h, P.V.h, 4), line('V', 'F'), path('F', 'Fx', 8), line('Fx', 'i3')]
      : r.lpp ? [isoSeg(pr, P.r.h, P.V.h, 4), path('V', 'Fx', 8), line('Fx', 'pm')] : [isoSeg(pr, P.r.h, P.V.h, 4), path('V', 'Fx', 8), line('Fx', 'p2'), line('p2', '2')];
    curves.push({ ...join(fl), cls: 'c-flash', dash: true });
  }
  // MT evaporator
  const mtc = (a: PtId, b: PtId) => join([line(Lq, a), path(a, b, 30), ...(r.lpp ? [line(b, 'i3'), line('i3', 'c2'), line('c2', '2')] : [line(b, 'i3')])]);
  if (r.two && st.inp.Q0MT > 0) curves.push({ ...mtc('m5', 'm6'), cls: 'c-mt', dash: true });
  if (r.mt2 && r.Q0MT2 > 0) curves.push({ ...join([line(Lq, 'n5'), path('n5', 'n6', 30), line('n6', 'n1'), line('n1', 'n2'), line('n2', '2')]), cls: 'c-mt2', dash: true });
  // LT-2 line
  if (r.lt2 && r.Q0LT2 > 0) curves.push({ ...join([line('Ly', 'b5'), path('b5', 'b6', 30), path('b6', 'b1x', 10), line('b1x', 'b1'), line('b1', 'b2'), line('b2', r.two ? 'ix' : '2')]), cls: 'c-lt2', dash: true });
  // liquid injection: receiver liquid throttled to the MT pressure, mixed at the HP suction
  const injd = r.two && r.inj.on && r.inj.m > 0;
  if (injd) curves.push({ ...join([line(liqOut(r), 'j'), line('j', 'i3')]), cls: 'c-inj', dash: true });
  if (r.msc.act) curves.push({ ...join([line('k1', 'k2'), path('k2', 'k3', 30), line('k3', r.two ? 'i3' : '1')]), cls: 'c-msc', dash: true });
  // intercooler water along the CO2 entropy
  if (r.two && r.ic.on && !r.ic.air) { const seg = path('i2', ic0, 12); curves.push({ x: seg.s, y: seg.s.map((_, i) => st.inp.wici + i / 12 * (st.inp.wico - st.inp.wici)), cls: 'c-water' }); }
  // water of every gas cooler along the CO2 entropy of its stage
  for (const S of r.st) if (S.on) {
    const hIn = P['3'].h + S.q1 * (P['2'].h - P['3'].h), hOut = P['3'].h + S.q0 * (P['2'].h - P['3'].h), seg = isoSeg2(S.pout, hOut, S.pin, hIn, 12);
    const k = r.st.indexOf(S), wi = [st.inp.w1i, st.inp.w2i, st.inp.w3i][k], wo = [st.inp.w1o, st.inp.w2o, st.inp.w3o][k];
    curves.push({ x: seg.s, y: seg.s.map((_, i) => wi + i / 12 * (wo - wi)), cls: 'c-water' });
  }
  const at = (id: PtId, dx: number, dy: number): Mark => ({ x: kS(P[id].s), y: P[id].T, label: pn[id] ?? '', dx, dy });
  const marks: Mark[] = [at('1', 8, 14), at('2', 8, -6), at('a', -14, -6), at('b', -14, -6), at('3', -16, -6), at('5', -6, 18), at('6', 6, 16), at('r', 6, -6), at('Lx', -20, 4)];
  if (r.sys === 's1') marks.push(at('7', -20, 14));
  if (r.two) marks.push(at('i1', 8, -6), at('i2', -18, 14), r.lpp ? at('pm', 8, 12) : at('i3', 8, 12));
  if (r.two && st.inp.Q0MT > 0) marks.push(at('m6', 8, 14));
  if (r.ihx2) marks.push(at('3x', -24, 4));
  if (r.par && (r.mf > 0 || r.lpp)) marks.push(at('p2', 8, -6));
  if (r.lt2) marks.push(at('b6', 6, 16), at('b2', 8, -6));
  if (r.mt2 && r.Q0MT2 > 0) marks.push(at('n6', 8, 14));
  if (r.Qsc > 0) marks.push(at('3s', -20, 4));
  if (injd) marks.push(at('j', -18, 14));
  if (r.msc.act) marks.push(at('k1', -18, -8), at('k3', 8, -8));
  return plot({
    x: { min: xmin, max: xmax, label: t('ax.s'), fmt: v => num(v, 1) }, y: { min: ymin, max: ymax, label: t('ax.T') }, curves, marks, notes,
    legend: [{ label: t('c.cycle'), cls: 'c-cycle' }, { label: t('s.legend.w'), cls: 'c-water' }, { label: t('c.flash'), cls: 'c-flash', dash: true }, ...(r.two ? [{ label: t(r.mt2 ? 'c.mt1' : 'c.mt'), cls: 'c-mt', dash: true }] : []), ...(r.mt2 ? [{ label: t('c.mt2'), cls: 'c-mt2', dash: true }] : []), ...(r.lt2 ? [{ label: t('c.lt2'), cls: 'c-lt2', dash: true }] : []), ...(injd ? [{ label: t('c.inj'), cls: 'c-inj', dash: true }] : []), ...(r.msc.act ? [{ label: t('s.msc'), cls: 'c-msc', dash: true }] : [])],
  }) + infoRow(getLang() === 'uk' ? 'Числа біля ізобар — тиск, бар.' : 'Numbers at the isobars are pressures in bar.');
}
function tabEx(r: Result): string {
  const max = Math.max(...r.edKeys.map(k => r.ED[k]));
  const rows = r.edKeys.map(k => `<tr><th scope="row">${t(edKey(r, k))}</th><td class="barc"><span class="barx" style="width:${Math.max(0.5, r.ED[k] / max * 100).toFixed(1)}%"></span></td><td class="n">${num(r.ED[k] / 1e3, 2)} ${t('u.kW')}</td><td class="n">${num(r.ED[k] / r.EDtot * 100, 1)} %</td></tr>`).join('');
  const card = (l: string, v: string, sub = '') => `<div class="card"><span class="kl">${l}</span><span class="cv">${v}</span>${sub ? `<span class="cs">${sub}</span>` : ''}</div>`;
  return `<div class="cards">${card(t('e.fuel'), `${num(r.W / 1e3, 2)} ${t('u.kW')}`, t(r.Wp > 0 ? 'e.fuel.np' : 'e.fuel.n'))}${card(t('e.prod'), `${num((r.Ecold + r.Ewat) / 1e3, 2)} ${t('u.kW')}`, `${num(r.Ecold / 1e3, 2)} ${t('e.cold')} + ${num(r.Ewat / 1e3, 2)} ${t('e.wat')}`)}${card(t('e.loss'), `${num(r.EDtot / 1e3, 2)} ${t('u.kW')}`)}${card(t('k.ex'), num(r.etaEx, 3))}</div>` +
    `<h3>${t('e.title')}</h3><div class="tw"><table class="ext"><tbody>${rows}</tbody></table></div><h3 class="mt">${t('fl.title')}</h3>${exergyFlow(r)}<p class="foot">T₀ = ${num(st.inp.T0, 0)} °C; ${t('e.tm')} ${num(r.Tm, 1)} °C</p>`;
}
function tabGc(r: Result): string {
  const ws = r.prof.w.flatMap(w => w.T), lo = Math.floor((Math.min(...ws, st.inp.T3) - 5) / 10) * 10, hi = Math.ceil((Math.max(...r.prof.T) + 5) / 10) * 10;
  const curves: Curve[] = [{ x: r.prof.q, y: r.prof.T, cls: 'c-cycle' }, ...r.prof.w.filter(w => w.q.length).map(w => ({ x: w.q, y: w.T, cls: 'c-water' }))];
  const marks: Mark[] = [], vlines = [];
  r.st.forEach((S, k) => {
    if (!S.on) return;
    curves.push({ x: [S.q, S.q], y: [S.Tw, S.T], cls: 'c-pinch' });
    const edge = S.q > 0.8;
    marks.push({ x: S.q, y: S.Tw, r: 3.5 }, { x: S.q, y: S.T, r: 3.5, label: `${t('s.gc' + (k + 1))}: ${num(S.dT, 1)} K`, anchor: edge ? 'end' : 'start', dx: edge ? -9 : 9, dy: -10 });
  });
  // boundaries between the stages; after the last water GC comes GC-4 (air)
  for (const k of [0, 1, 2]) { const nx = [1, 2].find(j => j > k && r.st[j].en) ?? (r.air.on ? 3 : undefined); if (r.st[k].on && nx !== undefined && r.st[k].q0 > 0.002) vlines.push({ x: r.st[k].q0, label: `${t('s.gc' + (nx + 1))} | ${t('s.gc' + (k + 1))}`, top: false }); }
  const rows = r.st.map((S, k) => `<tr><th scope="row">${t('s.gc' + (k + 1))}</th><td class="n">${!S.en ? t('r.gcoff') : S.on ? num(S.Q / 1e3, 2) : '—'}</td><td class="n">${S.on ? num(S.mw * 3600, 0) : '—'}</td><td class="n">${S.on ? `${num(S.Tin, 1)} → ${num(S.Tout, 1)}` : '—'}</td><td class="n">${S.on ? num(S.dT, 2) : '—'}</td></tr>`).join('');
  const airRow = `<tr><th scope="row">${t('s.gc4')} (${t('s.air')})</th><td class="n">${r.air.on ? num(r.Qair / 1e3, 2) : '—'}</td><td class="n">—</td><td class="n">${r.air.on ? `${num(r.air.Tin, 1)} → ${num(r.air.Tout, 1)}` : '—'}</td><td class="n">—</td></tr>`;
  const icRow = r.two ? `<tr><th scope="row">${t('s.ic')}</th><td class="n">${r.ic.on ? num(r.Qic / 1e3, 2) : '—'}</td><td class="n">${r.ic.on && !r.ic.air ? num(r.ic.mw * 3600, 0) : '—'}</td><td class="n">${num(r.ic.Tin, 1)} → ${num(r.ic.Tout, 1)}</td><td class="n">${r.ic.on && !r.ic.air ? num(r.ic.dT, 2) : '—'}</td></tr>` : '';
  return plot({
    x: { min: 0, max: 1, label: t('ax.q'), fmt: v => num(v, 1) }, y: { min: lo, max: hi, label: t('ax.T') }, curves, vlines, marks,
    legend: [{ label: t('c.co2'), cls: 'c-cycle' }, { label: t('s.legend.w'), cls: 'c-water' }],
  }) + `<div class="tw"><table class="pts"><thead><tr><th></th><th>${t('p.gcq')}, ${t('u.kW')}</th><th>${t('p.gcw')}, ${t('u.kgh')}</th><th>${t('p.gct')}, °C</th><th>${t('c.pinch')}, K</th></tr></thead><tbody>${rows}${airRow}${icRow}</tbody></table></div>`;
}
/** the map gas-cooler pressure x receiver pressure: colour bands of EER (or total COP), the best and the present point */
const VIR = ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'];
/** EER (or total COP) over the receiver pressure at the set gas-cooler pressure: its limits, optimum and present point */
function recBox(r: Result | null, given?: RecRow[] | null): string {
  if (noReceiver(st.inp)) return '';
  const by = optBy(), lab = by === 'COPt' ? 'COP' : 'EER';
  const head = `<div class="mapb"><h3>${t('rc.title').replace('{p}', num(st.inp.pgc, 1))}</h3>`;
  if (given === null) return head + `<p class="info">${t('x.calc')}</p></div>`;
  const rows = given ?? recSweep(st.inp);
  if (!rows.length) return '';
  const [lo, hi] = recLimits(st.inp), inn = rows.filter(q => q.r >= lo - 1e-9 && q.r <= hi + 1e-9);
  const best = inn.length ? inn.reduce((a, b) => (b[by] > a[by] ? b : a)) : null;
  const ys = rows.map(q => q[by]), y0 = Math.floor(Math.min(...ys) * 10) / 10 - 0.1, y1 = Math.ceil(Math.max(...ys) * 10) / 10 + 0.1;
  const marks: Mark[] = [];
  if (best) marks.push({ x: best.r, y: best[by], label: `${t('c.opt')} ${num(best.r, 1)} ${t('u.bar')}`, dx: 10, dy: -10, cls: 'pt opt' });
  if (r && r.ok) marks.push({ x: st.inp.prec, y: r[by], label: '', cls: 'pt now' });
  const x0 = rows[0].r, x1 = rows[rows.length - 1].r;
  return head + plot({
    x: { min: x0, max: x1, label: t('mp.prec') }, y: { min: Math.max(0, y0), max: y1, label: lab, fmt: v => num(v, 2) },
    curves: [{ x: rows.map(q => q.r), y: rows.map(q => q[by]), cls: by === 'COPt' ? 'c-water' : 'c-cycle' }],
    vlines: [{ x: lo, cls: 'vcrit', label: t('rc.lo') }, { x: hi, cls: 'vcrit', label: t('rc.hi') }, { x: st.inp.prec, label: t('c.now'), top: false }], marks,
  }) + infoRow(t('rc.note').replace('{lo}', num(lo, 1)).replace('{hi}', num(hi, 1))) + '</div>';
}
function mapBox(r: Result | null): string {
  const by = optBy(), lab = by === 'COPt' ? 'COP' : 'EER';
  let h = `<div class="mapb"><h3>${t('mp.title')}${info(t('mp.note').replace('{v}', lab))}</h3>`;
  const fresh = pmapRes && pmapRes.key === mapKey();
  if (mapReq) return h + `<p class="info">${t('x.calc')}</p></div>`;
  if (!pmapRes || pmapRes.map.by !== by) return h + `<button type="button" class="apkgo" id="btn-map">${t('mp.build')}</button></div>`;
  const m = pmapRes.map, all = m.z.flat().filter(v => isFinite(v));
  if (!all.length || !m.best) return h + `<p class="msg">${t('err.noopt')}</p><button type="button" class="apkgo" id="btn-map">${t('mp.build')}</button></div>`;
  const vmax = m.best.v, vmin = Math.max(Math.min(...all), vmax * 0.6), nb = VIR.length;
  const W = 760, H = 440, L = 58, R = 18, T = 16, B = 46, dx = (W - L - R) / m.ps.length, dy = (H - T - B) / m.rs.length;   // the frame of plot()
  const sx = (p: number) => L + (p - m.ps[0]) / (m.ps[m.ps.length - 1] - m.ps[0] + (m.ps[1] - m.ps[0])) * (W - L - R) + dx / 2;
  const sy = (q: number) => H - B - (q - m.rs[0]) / (m.rs[m.rs.length - 1] - m.rs[0] + (m.rs[1] - m.rs[0])) * (H - T - B) - dy / 2;
  let s = '';
  m.z.forEach((row, i) => row.forEach((v, j) => {
    const x = L + j * dx, y = H - B - (i + 1) * dy;
    if (!isFinite(v)) { s += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(dx + 0.3).toFixed(1)}" height="${(dy + 0.3).toFixed(1)}" class="mp-off"/>`; return; }
    const k = Math.max(0, Math.min(nb - 1, Math.floor((v - vmin) / (vmax - vmin + 1e-12) * nb)));
    s += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(dx + 0.3).toFixed(1)}" height="${(dy + 0.3).toFixed(1)}" fill="${VIR[k]}"><title>${num(m.ps[j], 0)} / ${num(m.rs[i], 0)} ${t('u.bar')}: ${lab} ${num(v, 3)}</title></rect>`;
  }));
  for (const p of [60, 80, 100, 120, 140]) if (p >= m.ps[0] && p <= m.ps[m.ps.length - 1]) s += `<text class="tick" x="${sx(p)}" y="${H - B + 16}" text-anchor="middle">${p}</text>`;
  for (const q of [25, 30, 35, 40, 45, 50, 55, 60, 65]) if (q >= m.rs[0] && q <= m.rs[m.rs.length - 1]) s += `<text class="tick" x="${L - 7}" y="${sy(q) + 4}" text-anchor="end">${q}</text>`;
  s += `<rect class="frame" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="none"/>`;
  s += `<line class="mp-crit" x1="${sx(73.8)}" x2="${sx(73.8)}" y1="${T}" y2="${H - B}"/>`;
  s += `<text class="axis" x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle">${t('ax.pgc')}</text><text class="axis" transform="translate(16 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${t('mp.prec')}</text>`;
  const bx = sx(m.best.p), byy = sy(m.best.r);
  s += `<circle cx="${bx}" cy="${byy}" r="7" class="mp-best"/><text class="mp-lbl" x="${bx + 10}" y="${byy - 8}">${t('c.opt')}</text>`;
  if (r && r.ok && st.inp.pgc >= m.ps[0] && st.inp.pgc <= m.ps[m.ps.length - 1] && st.inp.prec >= m.rs[0] && st.inp.prec <= m.rs[m.rs.length - 1])
    s += `<circle cx="${sx(st.inp.pgc)}" cy="${sy(st.inp.prec)}" r="6" class="mp-now"/><text class="mp-lbl" x="${sx(st.inp.pgc) + 9}" y="${sy(st.inp.prec) + 16}">${t('c.now')}</text>`;
  const leg = VIR.map((c, k) => `<span class="mp-sw" style="background:${c}"></span><span>${num(vmin + (vmax - vmin) * k / nb, 2)}</span>`).join('');
  const cur = r && r.ok ? r[by] : NaN;
  h += `<svg xmlns="http://www.w3.org/2000/svg" class="plot" viewBox="0 0 ${W} ${H}" role="img">${s}</svg><div class="mp-leg">${lab}: ${leg}<span class="mp-sw mp-offsw"></span><span>${t('mp.off')}</span></div>`
    + `<p class="ro">${t('mp.best')}: ${t('mp.gc')} <b>${num(m.best.p, 1)}</b> ${t('u.bar')}, ${t('mp.rec')} <b>${num(m.best.r, 1)}</b> ${t('u.bar')} · ${lab} <b>${num(m.best.v, 3)}</b>`
    + (isFinite(cur) ? ` · ${t('mp.cur')} ${num(cur, 3)} (${m.best.v > cur ? '+' : ''}${num((m.best.v / cur - 1) * 100, 1)} %)` : '')
    + ` <button type="button" class="link" id="btn-mapset">${t('mp.set')}</button></p>`
    + (fresh ? '' : `<p class="ro wr">${t('mp.stale')}</p>`) + `<button type="button" class="addb" id="btn-map">${t('mp.rebuild')}</button>`;
  return h + '</div>';
}
/** why there is no optimum: nothing feasible at all, or everything over 0.9 PS of the HP lines */
/** ...and what stops it: the error over most of the pressure range, leaving out the ones that only tell the pressure
 *  is too low or too high for the point (they always cover a part of the range) */
const PRESSURE_ERRS = new Set(['err.sub', 'err.prange', 'err.prec', 'err.pmid', 'err.t3']);
let noOptMemo: { key: string; text: string } | null = null;
function noOptText(i: Inputs): string {
  const key = JSON.stringify(i) + getLang();
  if (noOptMemo?.key === key) return noOptMemo.text;
  let text: string;
  if (i.pdLim && optimum({ ...i, pdLim: undefined }, optBy())) text = t('err.nooptps').replace('{p}', num(st.pipes.ps?.hp ?? PIPE_DEFAULT.ps.hp, 0));
  else {
    const n: Record<string, number> = {};
    for (let p = P_MIN; p <= P_MAX; p += 5) { const r = solve({ ...i, pgc: p }); if (!r.ok && r.err) n[r.err] = (n[r.err] ?? 0) + 1; }
    const all = Object.entries(n).sort((a, b) => b[1] - a[1]), main = all.find(([e]) => !PRESSURE_ERRS.has(e)) ?? all[0];
    text = t('err.noopt').replace('{lo}', String(P_MIN)).replace('{hi}', String(P_MAX)) + (main ? ' ' + t('err.nooptwhy').replace('{e}', t(main[0])) : '');
  }
  noOptMemo = { key, text };
  return text;
}
function tabPres(r: Result | null, opt: Opt, given?: SweepRow[] | null): string {
  if (given === null) return `<p class="info">${t('x.calc')}</p>`;
  const rows = given ?? sweep(st.inp, 1);
  if (!rows.length) return `<p class="msg">${esc(noOptText(st.inp))}</p>`;
  const ys = [...rows.map(q => q.EER), ...rows.map(q => q.COPt)], hi = Math.ceil(Math.max(...ys) + 0.5);
  const marks: Mark[] = [];
  if (opt) marks.push({ x: opt.p, y: opt[opt.by], label: `${t(opt.by === 'COPt' ? 'r.optcop' : 'r.opteer')} ${num(opt.p, 2)} ${t('u.bar')}`, dx: 10, dy: -10, cls: 'pt opt' });
  if (r && r.ok) marks.push({ x: st.inp.pgc, y: r.EER, label: '', cls: 'pt now' });
  return plot({
    x: { min: Math.max(P_MIN, Math.floor(rows[0].p / 5) * 5 - 5), max: Math.min(P_MAX, Math.ceil(rows[rows.length - 1].p / 5) * 5 + 5), label: t('ax.pgc') }, y: { min: 0, max: hi, label: 'EER, COP', fmt: v => num(v, 1) },
    curves: [{ x: rows.map(q => q.p), y: rows.map(q => q.EER), cls: 'c-cycle' }, { x: rows.map(q => q.p), y: rows.map(q => q.COPt), cls: 'c-water' }],
    vlines: [{ x: st.inp.pgc, label: t('c.now'), top: false }, { x: CRIT.p / 1e5, cls: 'vcrit', label: plotSize.w >= 600 ? t('c.crit') : '' },
      ...(r && isFinite(pgcLim(st.inp, r)) && pgcLim(st.inp, r) < P_MAX ? [{ x: pgcLim(st.inp, r), cls: 'vlim', label: `0,9·PS ${t('pp.g.hp')}` }] : [])], marks,
    legend: [{ label: t('k.EER'), cls: 'c-cycle' }, { label: t('k.COPt'), cls: 'c-water' }],
  }) + infoRow(getLang() === 'uk' ? 'Пунктир — критичний тиск CO₂, 73,8 бар; червона лінія — межа 0,9·PS ліній ВТ (тиск нагнітання), вище неї режими не розглядаються. COP сумарний = (Q₀ + теплота водяних ГО-1…3) / N, без десуперхітера.' : 'Dashed line: critical pressure of CO₂, 73.8 bar; red line: the 0.9·PS limit of the HP lines (discharge pressure), no operating points above it. Total COP = (Q₀ + heat of the water GC-1…3) / N, without the desuperheater.');
}
function tabPts(r: Result): string {
  const P = r.pt, pn = pointNumbers(r);
  let rows = '';
  for (const id of orderedIds(r)) {
    const q = P[id];
    const x = ptX(q), note = isWet(x) ? `; ${t('p.x')} ${num(x, 3)}` : '';
    rows += `<tr><th scope="row">${pn[id] ?? id}</th><td class="n">${num(q.p / 1e5, 2)}</td><td class="n">${num(q.T, 1)}</td><td class="n">${num(q.h / 1e3, 1)}</td><td class="n">${num(q.s / 1e3, 4)}</td><td>${t(ptKey(r, id))}${note}</td></tr>`;
  }
  const kv = (l: string, v: string) => `<tr><th scope="row">${l}</th><td class="n">${v}</td></tr>`, kg = (m: number) => `${num(m * 3600, 1)} ${t('u.kgh')}`, kw = (w: number) => `${num(w / 1e3, 2)} ${t('u.kW')}`, m3 = (v: number) => `${num(v, 2)} ${t('u.m3h')}`;
  const flows = kv(t('p.flow.m'), kg(r.m)) + kv(t('p.flow.e'), kg(r.me)) + (r.lt2 ? kv(t('p.flow.lt2'), kg(r.me2)) : '') + (r.two ? kv(t('p.flow.mt'), kg(r.mMT1)) + (r.mt2 ? kv(t('p.flow.mt2'), kg(r.mMT2)) : '') + kv(t('p.flow.hp'), kg(r.mHP)) : '') + kv(t('p.flow.f'), kg(r.mf))
    + r.st.map((S, k) => kv(`${t('p.gcw')} ${t('s.gc' + (k + 1))}`, `${num(S.mw * 3600, 0)} ${t('u.kgh')}`)).join('') + (r.two && !r.ic.air ? kv(`${t('p.gcw')} ${t('s.ic')}`, `${num(r.ic.mw * 3600, 0)} ${t('u.kgh')}`) : '');
  const main = kv(r.two ? t('p.cmlp') : t('p.cm'), `PR ${num(r.PR1, 2)} · η ${num(r.eta, 3)} · ${kw(r.W1)}`) + kv(t('p.vol'), m3(r.Vact))
    + (r.two ? kv(t('p.cmhp'), `PR ${num(r.PR2, 2)} · η ${num(r.eta2, 3)} · ${kw(r.W2)}`) + kv(t('p.volhp'), m3(r.VactHP)) + kv(t('p.shhp'), isFinite(r.shHP) ? `${num(r.shHP, 1)} K` : '—') + kv(t('p.icq'), kw(r.Qic)) + (r.inj.on ? kv(t('p.inj'), `${kg(r.inj.m)} · ${num(r.inj.T2a, 1)} → ${num(r.inj.T2, 1)} °C`) : '') : '')
    + (r.par ? kv(t('p.cmp'), `PR ${num(r.PR3, 2)} · η ${num(r.eta3, 3)} · ${kw(r.W3)}`) + kv(t('p.volp'), m3(r.VactP)) : '')
    + (r.mt2 ? kv(t('p.cm5'), `PR ${num(r.PR5, 2)} · η ${num(r.eta5, 3)} · ${kw(r.W5)}`) + kv(t('p.vol5'), m3(r.VactMT2)) : '')
    + (r.lt2 ? kv(t('p.cm4'), `PR ${num(r.PR4, 2)} · η ${num(r.eta4, 3)} · ${kw(r.W4)}`) + kv(t('p.vol4'), m3(r.VactLT2)) : '')
    + (r.msc.on ? kv(t('p.msc'), r.msc.act ? `${kw(r.msc.Q)} · ${kg(r.msc.m)}` : t('r.off')) : '') + kv(t('p.ihx1'), kw(r.Qx)) + (r.lt2 ? kv(t('s.ihx3'), kw(r.Qx3)) : '') + (r.ihx2 ? kv(t('p.ihx2'), kw(r.Qx2)) : '') + (r.Qsc > 0 ? kv(t('e.SC'), kw(r.Qsc)) : '');
  return `<div class="tw"><table class="pts"><thead><tr><th>${t('p.point')}</th><th>p, ${t('u.bar')}</th><th>T, °C</th><th>h, ${getLang() === 'uk' ? 'кДж/кг' : 'kJ/kg'}</th><th>s, ${getLang() === 'uk' ? 'кДж/(кг·К)' : 'kJ/(kg·K)'}</th><th>${t('p.state')}</th></tr></thead><tbody>${rows}</tbody></table></div>` +
    `<div class="two"><div><h3>${t('p.flows')}</h3><table class="kvt"><tbody>${flows}</tbody></table></div><div><h3>${t('p.comp')}</h3><table class="kvt"><tbody>${main}</tbody></table></div></div>`;
}

// ---------- export
const svgOf = (html: string) => { const i = html.indexOf('<svg'), j = html.lastIndexOf('</svg>'); return i >= 0 && j > i ? html.slice(i, j + 6) : ''; };
function chartCss(): string {
  let css = '';
  for (const sh of Array.from(document.styleSheets)) {
    try { for (const rule of Array.from(sh.cssRules)) { const sel = (rule as CSSStyleRule).selectorText || ''; if (sel.startsWith('.plot') || sel.startsWith('.scheme') || sel.startsWith('svg.env') || sel.startsWith('.dot') || sel.startsWith('circle.c-')) css += rule.cssText; } } catch { /* foreign stylesheet */ }
  }
  return css;
}
/** inputs that do not take part in the current modes are left out of the report */
function offFields(i: Inputs): Set<string> {
  const off = new Set<string>();
  for (const n of [1, 2, 3, 4]) if ((i as unknown as Record<string, string>)['gc' + n] === 'off') ['w' + n + 'i', 'w' + n + 'o', 'd' + n, 'dp' + n].forEach(k => off.add(k));
  if (i.acMode !== 'on') ['Qac', 'aci', 'aco', 'dac', 'dpac'].forEach(k => off.add(k));
  if (i.ihxMode === 'off') ['eps', 'dpxh', 'dpxc'].forEach(k => off.add(k));
  if (i.lt2Mode !== 'on') ['Te2', 'SH2', 'Q0LT2', 'dts2', 'eta4'].forEach(k => off.add(k));
  if (i.mt2Mode !== 'on') ['TeMT2', 'SHMT2', 'Q0MT2', 'dtsMT2', 'eta5'].forEach(k => off.add(k));
  if (!man(i)) ['eta', 'eta2', 'eta3', 'eta4', 'eta5'].forEach(k => off.add(k));
  if (i.ihx3Mode === 'off') off.add('eps3');
  if (i.scMode !== 'on') ['Tsc', 'dpsc'].forEach(k => off.add(k));
  if (i.mscMode !== 'on' || !mscAvail(i)) ['mscDT', 'mscSH', 'dpmh', 'dpmc'].forEach(k => off.add(k));
  if (i.ihx2Mode === 'off') ['eps2', 'dpx2h', 'dpx2c'].forEach(k => off.add(k));
  if (i.injMode !== 'on') ['injT2', 'injSH'].forEach(k => off.add(k));
  return off;
}
function reportData(): ReportData | null {
  const r = solve(st.inp);
  if (!r.ok) return null;
  const opt = optimum(st.inp, optBy()), off = offFields(st.inp);
  const inputs: [string, Cell, string][] = [[`${t('g.sys')}: ${t('sys.' + st.inp.sys)}`, '', '']];
  if (st.inp.sys === 's2p') inputs.push([`${t('f.lpTo')}: ${t('lp.' + st.inp.lpTo)}`, '', '']);
  if (noReceiver(st.inp)) inputs.push([t(isTwo(st.inp) ? 'x.nr2' : 'x.nr1'), '', '']);
  const cr = cmpReport(st.inp, r);
  if (cr) for (const s of cr.inputs) inputs.push([s, '', '']);
  for (const g of GROUPS) {
    if (g.when && !g.when(st.inp)) continue;
    if (g.chk) inputs.push([`${t(g.g)}: ${t(st.inp[g.chk] !== 'off' ? 'm.gcon' : 'm.gcoff')}`, '', '']);
    if (g.seg) inputs.push([`${t(g.g)} — ${t('x.mode')}: ${t(g.seg.opts.find(o => o[0] === segVal(g.seg!.key))![1])}`, '', '']);
    for (const f of g.items) if (!off.has(f.k) && (!f.when || f.when(st.inp))) inputs.push([`${t(g.g)}: ${t(f.label)}`, val(f), unit(f.unit)]);
  }
  const wr = winNow(), win = wr && wr.r.ok ? winTables(st.inp, r, wr, winCheck(st.inp, r, wr, st.pipes)) : undefined;
  const rows = pipeRows(r, st.pipes), notes = [...r.warn.map(w => warnText(st.inp, w)), ...pipeNotes(rows, r, st.inp)];
  if (opt && optLimited(st.inp, opt.by, opt.p)) notes.push(`${t(opt.by === 'COPt' ? 'r.optcop' : 'r.opteer')} ${num(opt.p, 2)} ${t('u.bar')} ${t('r.optlim').replace('{p}', num(st.pipes.ps?.hp ?? PIPE_DEFAULT.ps.hp, 0))}`);
  if (win) { const c = winCheck(st.inp, r, wr!, st.pipes); if (c.issues) notes.push(`${t('t.win')}: ${c.issues} ${t('w.issues')}`); }
  return { inputs, r, opt, win, notes, cmp: cr ?? undefined, pipes: pipeTable(pipeRows(r, st.pipes), r), cb: cbRows(r, st.pipes, st.inp.fMin, st.inp.fMax).length ? cbTable(cbRows(r, st.pipes, st.inp.fMin, st.inp.fMax), k => stageName(st.inp, k), r) : undefined, sweep: sweep(st.inp, 1), T0: st.inp.T0, css: chartCss(),
    svg: { scheme: scheme(st.inp, r), pipes: scheme(st.inp, r, Object.fromEntries(pipeRows(r, st.pipes).map(q => [q.key, q.tname]))), ph: svgOf(tabPh(r)), ts: svgOf(tabTs(r)), gc: svgOf(tabGc(r)), pres: svgOf(tabPres(r, opt)), flow: exergyFlow(r) } };
}
let toastTimer = 0;
function toast(msg: string, cls: string): void {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
  el.className = 'toast ' + cls; el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { el!.hidden = true; }, cls === 'err' ? 8000 : 4000);
}
async function doExport(kind: 'pdf' | 'xlsx'): Promise<void> {
  // export messages go to a toast of their own: the status line keeps the warnings of the calculation
  const say = (k: string, cls: string) => toast(t(k), cls);
  const d = printPlots(reportData);
  if (!d) { say('x.noresult', 'err'); return; }
  say('x.work', 'ok');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');
  try {
    let res: string;
    if (kind === 'xlsx') res = await saveFile(`CO2-calculation-tool-${stamp}.xlsx`, buildXlsx(sheets(d)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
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
      res = await saveFile(`CO2-calculation-tool-${stamp}.pdf`, await buildVectorPdf(ops), 'application/pdf');
    }
    say('x.' + res, res === 'saved' ? 'ok' : 'warn');
  } catch { say('x.unavailable', 'err'); }
}

// ---------- recalculation
type Opt = { p: number; EER: number; COPt: number; by: OptBy } | null;
const optBy = (): OptBy => (st.pMode === 'optcop' ? 'COPt' : 'EER');
type RecOpt = { p: number; r: number; EER: number; COPt: number } | null;
let worker: Worker | null = null, reqId = 0, lastOpt: Opt = null, timer = 0;
let lastR: Result | null = null;          // the result on the screen (state of a point under the pointer)
// map gas-cooler x receiver pressure: the last one with the inputs it was made for, the request under way
let pmapRes: { key: string; map: PMap } | null = null, mapReq = '';
// winter check: the last winter operating point with the inputs it was made for, the request under way
let winRes: { key: string; res: WinRes | null } | null = null, winReq = '';
const winKey = () => JSON.stringify(st.inp);
const winNow = (): WinRes | null => (winRes?.key === winKey() ? winRes.res : winter(st.inp));
const mapKey = () => JSON.stringify({ ...st.inp, pgc: 0, prec: 0, by: optBy() });
function buildMap(): void {
  const key = mapKey(); mapReq = key;
  if (worker) worker.postMessage({ kind: 'map', key, inp: st.inp, by: optBy() });
  else { pmapRes = { key, map: pmap(st.inp, optBy()) }; mapReq = ''; }
  update();
}
/** the optimum and the pressure sweep run in the background worker; the operating point itself is calculated at once */
function schedule(): void { clearTimeout(timer); timer = setTimeout(() => update(), 40) as unknown as number; }
/** state of a cycle point shown over the scheme while the pointer is on its number */
function pointTip(id: string): string {
  const r = lastR; if (!r) return '';
  const q = r.pt[id as PtId]; if (!q) return '';
  const uk = getLang() === 'uk', x = ptX(q);
  const row = (l: string, v: string, u = '') => `<tr><th>${l}</th><td>${v}</td><td class="u">${u}</td></tr>`;
  return `<div class="ptt">${esc(pointNumbers(r)[id] ?? id)} · ${esc(t(ptKey(r, id)))}</div><table>`
    + row('p', num(q.p / 1e5, 2), t('u.bar')) + row('T', num(q.T, 1), '°C')
    + row('h', num(q.h / 1e3, 1), uk ? 'кДж/кг' : 'kJ/kg') + row('s', num(q.s / 1e3, 4), uk ? 'кДж/(кг·К)' : 'kJ/(kg·K)')
    + (isFinite(x) ? row('x', num(x, 3), t('u.xq')) : '') + (r.pm?.[id as PtId]! > 0 ? row('G', num(r.pm[id as PtId]! * 3600, 1), t('u.kgh')) : '') + '</table>';
}
function showTip(id: string, cx: number, cy: number): void {
  const html = pointTip(id); if (!html) return hideTip();
  let tip = document.getElementById('ptip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'ptip'; tip.className = 'ptip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(4, Math.min(cx + 14, innerWidth - w - 4))}px`;
  tip.style.top = `${cy + 16 + h > innerHeight ? Math.max(4, cy - h - 10) : cy + 16}px`;
}
function hideTip(): void { const tip = document.getElementById('ptip'); if (tip) tip.hidden = true; }

let reopt = 0;
const postOpt = () => worker!.postMessage({ kind: 'opt', id: ++reqId, inp: st.inp, by: optBy(), pOpt: st.pMode !== 'fixed', sweep: st.tab === 'pres' });
function update(heavy?: { opt: Opt; sweep: SweepRow[] | null; rec?: RecOpt; recRows?: RecRow[] | null }): void {
  setMainMT(isMT1(st.inp)); setNoMT(isLTB(st.inp));
  let opt: Opt, rows: SweepRow[] | null | undefined, pending = false, rec: RecOpt = null, recRows: RecRow[] | null | undefined;
  const recOn = st.inp.recMode === 'opt' && !noReceiver(st.inp);
  // the optimum stays within the design pressures of the pipework: 0.9 PS (the high-pressure cut-out limit by EN 378-2,
  // the relief valve is set at PS), gauge -> absolute
  st.inp.pdLim = 0.9 * (st.pipes.ps?.hp ?? PIPE_DEFAULT.ps.hp) + P_ATM; st.inp.prLim = 0.9 * (st.pipes.ps?.rec ?? PIPE_DEFAULT.ps.rec) + P_ATM;
  if (heavy) { opt = heavy.opt; rows = heavy.sweep ?? undefined; rec = heavy.rec ?? null; recRows = heavy.recRows ?? undefined; }
  else if (worker) { pending = true; opt = lastOpt; rows = null; recRows = null; reopt = 0; postOpt(); }
  else { rec = recOn ? optBoth(st.inp, optBy(), st.pMode !== 'fixed', true) : null; opt = optimum(rec ? { ...st.inp, prec: rec.r } : st.inp, optBy()); }
  if (!pending) lastOpt = opt;
  if (recOn && rec && !pending) { st.inp.prec = Math.round(rec.r * 100) / 100; syncField(field('prec')); }
  if (st.pMode !== 'fixed' && opt && !pending && opt.by === optBy()) { st.inp.pgc = Math.round(opt.p * 100) / 100; syncField(field('pgc')); }
  document.documentElement.dataset.brand = st.inp.cmpSrc || 'eta';   // interface colour of the compressor data
  const cmp0 = JSON.stringify(st.inp.cmp);
  autoStages();
  // the selection changed the compressor sets after a new optimum: the optimum belongs to the old sets, ask again
  // (at most twice per change, so that two sets cannot take turns forever)
  if (heavy && worker && reopt < 2 && JSON.stringify(st.inp.cmp) !== cmp0 && (st.pMode !== 'fixed' || recOn)) { reopt++; pending = true; postOpt(); }
  const r = solve(st.inp);
  lastR = r.ok ? r : null; hideTip();
  const ok = r.ok, i = st.inp;
  const set = (id: string, v: string) => { $(id).textContent = v; };
  const kw = (w: number) => (ok ? `${num(w / 1e3, 2)} ${t('u.kW')}` : '—');
  const show = (id: string, on: boolean) => { const el = document.getElementById(id)?.parentElement; if (el) el.hidden = !on; };
  set('k-eer', ok ? num(r.EER, 2) : '—'); set('m-eer', ok ? num(r.EER, 2) : '—'); set('r-eer', ok ? num(r.EER, 2) : '—'); set('m-n', kw(r.W)); set('k-q0', kw(r.Q0)); set('k-q0mt', kw(r.Q0MT)); set('k-qac', kw(r.Qac));
  set('k-q0lt2', kw(r.Q0LT2)); set('k-q0mt2', kw(r.Q0MT2)); set('k-n4', kw(r.W4)); set('k-n5', kw(r.W5)); show('k-n5', hasMT2(i)); show('k-q0lt2', i.lt2Mode === 'on'); show('k-n4', i.lt2Mode === 'on'); show('k-q0mt2', hasMT2(i));
  set('k-n1', kw(r.W1)); set('k-np', kw(r.Wp)); show('k-np', ok && r.Wp > 0); set('k-n2', kw(r.W2)); set('k-n3', kw(r.W3)); set('k-qgc', kw(r.Qgc + (r.ok && r.ic.air ? 0 : r.Qic))); set('k-qair', kw(r.Qair + (r.ok && r.ic.air ? r.Qic : 0))); set('k-coph', ok ? num(r.COPh, 2) : '—');
  show('k-q0mt', isTwo(i) && !isLTB(i)); show('k-qac', i.acMode === 'on'); show('k-n2', isTwo(i)); show('k-n3', isPar(i));
  // the labels follow the system: LT / main compressor
  { const l = document.querySelector('label[for="n-T3"]'); if (l) l.textContent = t(i.gc4 === 'off' ? 'f.T3w' : 'f.T3'); }
  { const l = document.querySelector('#k-n1')?.previousElementSibling; if (l) l.textContent = t(isTwo(i) ? 'ks.n1lp' : 'ks.n1'); }
  { const l = document.querySelector('#k-q0')?.previousElementSibling; if (l) l.textContent = t(i.lt2Mode === 'on' || (isMT1(i) && hasMT2(i)) ? 'ks.q0lt1' : isTwo(i) || isMT1(i) ? 'ks.q0lt' : 'ks.q0'); }
  { const l = document.querySelector('#k-q0mt')?.previousElementSibling; if (l) l.textContent = t(i.mt2Mode === 'on' ? 'ks.q0mt1' : 'ks.q0mt'); }
  const status = $('status');
  // the cycle warnings, then the pipework findings
  const notes = ok ? [...r.warn.map(w => warnText(i, w)), ...pipeNotes(pipeRows(r, st.pipes), r, i)] : [];
  status.className = 'status ' + (ok ? (notes.length ? 'warn' : 'ok') : 'err');
  const stText = ok ? (notes.length ? notes.join(' ') : t('ok')) : st.pMode !== 'fixed' && !opt && !pending ? noOptText(i) : t(r.err!);
  // the warnings: a heading with their number and a button that folds them to that one line (remembered)
  if (ok && notes.length) {
    const hid = !!st.notesHidden;
    status.innerHTML = `<div class="sth"><span>⚠ ${esc(t('st.notes'))}: ${notes.length}</span><button type="button" class="link" id="btn-notes" aria-expanded="${!hid}">${t(hid ? 'st.show' : 'st.hide')}</button></div>`
      + (hid ? '' : `<ul class="stl">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>`);
    status.classList.toggle('folded', hid);
  } else status.textContent = stText;
  { const m = $('m-st'); m.className = 'mst ' + (ok ? (notes.length ? 'warn' : 'ok') : 'err'); m.textContent = ok ? (notes.length ? `⚠ ${notes.length}` : '✓') : '✕'; m.title = stText; }
  // a pumped line: circulation flow and power of its pump
  const pumpRo = (k: number) => { const q = ok ? r.pu[k] : null; return q ? ` · ${t('r.pump')}: G ${num(q.mc * 3600, 0)} ${t('u.kgh')}, N ${num(q.W / 1e3, 2)} ${t('u.kW')}` : ''; };
  set('ro-evap', ok ? `${t('r.te')} ${num(r.pe / 1e5, 2)} ${t('u.bar')} · G ${num(r.me * 3600, 1)} ${t('u.kgh')}` + pumpRo(0) : '');
  set('ro-rec', ok ? `${num(r.pt.L.T, 1)} °C · x ${num(r.x, 3)}` + (i.recMode === 'opt' ? (() => { const [lo, hi] = recLimits(i); return ` · ${t('r.ropt')} ${num(lo, 1)}…${num(hi, 1)} ${t('u.bar')}`; })() : '') : '');
  set('ro-ac', ok && r.ac.on ? `${t('r.tboil')} ${num(r.ac.Tout, 1)} °C · ${num(r.ac.mw * 3600, 0)} ${t('u.kgh')} · ${t('r.pinch')} ${num(r.ac.dT, 2)} K` : ok ? t('r.off') : '');
  // compressor models: the types of every suction line; the group title and the tab follow the source
  $('cmpbox').innerHTML = cmpBox(i, r);
  { const sp = document.querySelector('#grp-comp > summary span'); if (sp) sp.textContent = man(i) ? t('g.comp') : `${t('g.compm')}: ${srcName(i.cmpSrc)}`; }
  { const tb = document.getElementById('tab-cmp'); if (tb) tb.hidden = man(i); if (man(i) && st.tab === 'cmp') st.tab = 'scheme'; }
  set('ro-comp', (!man(i) ? '' : ok ? (r.two ? `${t('r.lpst')}: PR ${num(r.PR1, 2)}, ${num(r.W1 / 1e3, 2)} ${t('u.kW')} · ${t('r.hpst')}: PR ${num(r.PR2, 2)}, ${num(r.W2 / 1e3, 2)} ${t('u.kW')}` : `PR ${num(r.PR, 2)}, ${num(r.W1 / 1e3, 2)} ${t('u.kW')}`)
    + (r.par ? ` · ${t('r.par')}: PR ${num(r.PR3, 2)}, ${num(r.W3 / 1e3, 2)} ${t('u.kW')}` : '') : '')
    + (ok && r.Qloss > 1 ? `${man(i) ? ' · ' : ''}${t('r.qloss')} ${num(r.Qloss / 1e3, 2)} ${t('u.kW')}` : ''));
  set('ro-gc', ok ? (!r.air.en ? t('r.gcoff') : r.air.on ? `${num(r.Qair / 1e3, 2)} ${t('u.kW')} · ${num(r.air.Tin, 1)} → ${num(r.air.Tout, 1)} °C` : t('r.off')) + ` · T ${num(r.pt['2'].T, 1)} → ` + r.st.filter(S => S.en).map(S => `${t('s.gc' + (r.st.indexOf(S) + 1))} ${num(S.Tout, 1)} → `).join('') + `${t('s.gc4')} ${num(r.air.Tout, 1)} °C` : '');
  r.ok && [0, 1, 2].forEach(k => { const S = r.st[k]; set('ro-w' + (k + 1), !S.en ? t('r.gcoff') : S.on ? `${num(S.Q / 1e3, 2)} ${t('u.kW')} · ${num(S.mw * 3600, 0)} ${t('u.kgh')} · ${t('r.pinch')} ${num(S.dT, 2)} K` : t('r.off')); });
  if (!ok) [1, 2, 3].forEach(k => set('ro-w' + k, ''));
  set('ro-lt2', ok && r.lt2 ? `p ${num(r.pt.b6.p / 1e5, 2)} ${t('u.bar')} · G ${num(r.me2 * 3600, 1)} ${t('u.kgh')} · N ${num(r.W4 / 1e3, 2)} ${t('u.kW')} · PR ${num(r.PR4, 2)}` + pumpRo(1) : ok ? t('r.off') : '');
  set('ro-mt2', ok && r.mt2 ? `p ${num(r.pMT2 / 1e5, 2)} ${t('u.bar')} · G ${num(r.mMT2 * 3600, 1)} ${t('u.kgh')}` + pumpRo(3) : ok && isTwo(i) ? t('r.off') : '');
  set('ro-ihx3', ok && r.lt2 ? (i.ihx3Mode === 'off' ? t('r.off') : `Q ${num(r.Qx3 / 1e3, 2)} ${t('u.kW')} · ${t('r.liq')} ${num(r.pt.Lx.T, 1)} → ${num(r.pt.Ly.T, 1)} °C · ${t('r.suc')} ${num(r.pt.b1x.T, 1)} °C`) : '');
  set('ro-msc', ok && r.msc.on ? (r.msc.act ? `Q ${num(r.msc.Q / 1e3, 2)} ${t('u.kW')} · ${t('r.liq')} ${num(r.pt[r.x > 0 ? 'L' : 'r'].T, 1)} → ${num(r.pt.k1.T, 1)} °C · ${t('r.boil')} ${num(r.msc.Te, 1)} °C · ${t('s.sh')} ${num(r.msc.SH, 1)} K · ${num(r.msc.m * 3600, 1)} ${t('u.kgh')}` : t('r.mscidle')) : ok ? t('r.off') : '');
  set('ro-sc', ok && i.scMode === 'on' ? `Q ${num(r.Qsc / 1e3, 2)} ${t('u.kW')} · ${num(i.T3, 1)} → ${num(i.Tsc, 1)} °C` : ok ? t('r.off') : '');
  set('ro-mt', ok && r.two ? (r.noMT ? '' : `p ${num(r.pMT1 / 1e5, 2)} ${t('u.bar')} · G ${num(r.mMT1 * 3600, 1)} ${t('u.kgh')} · `) + `${t('r.hpsuc')} ${num(r.pMT / 1e5, 2)} · ${t('r.pmid')} ${num(r.pmid / 1e5, 2)} ${t('u.bar')}` + pumpRo(2) : '');
  set('ro-inj', ok && r.two ? (r.inj.on ? (r.inj.m > 0 ? `${num(r.inj.m * 3600, 1)} ${t('u.kgh')} · ${t('r.t2')} ${num(r.inj.T2a, 1)} → ${num(r.inj.T2, 1)} °C · ${t('r.shhp')} ${num(r.inj.sha, 1)} → ${num(r.inj.sh, 1)} K` : `${t('r.noinj')} · ${t('r.t2')} ${num(r.inj.T2, 1)} °C`) + (r.inj.lim ? ` · ${t('r.injlim')}` : '') : t('r.off')) : '');
  set('ro-ic', ok && r.two ? (r.ic.on ? `${num(r.Qic / 1e3, 2)} ${t('u.kW')} · ` + (r.ic.air ? `${num(r.ic.Tin, 1)} → ${num(r.ic.Tout, 1)} °C` : `${num(r.ic.mw * 3600, 0)} ${t('u.kgh')} · ${num(r.ic.Tin, 1)} → ${num(r.ic.Tout, 1)} °C · ${t('r.pinch')} ${num(r.ic.dT, 2)} K`) : t('r.off')) + (isFinite(r.shHP) ? ` · ${t('r.shhp')} ${num(r.shHP, 1)} K` : '') : '');
  set('ro-dp', ok ? `${t('r.pd')} ${num(r.pD / 1e5, 2)} · ${t('r.ps')} ${num(r.pS / 1e5, 2)} ${t('u.bar')} · PR ${num(r.PR, 2)}` : '');
  set('ro-ihx', ok && i.ihxMode === 'off' ? t('r.off') : ok ? `Q ${num(r.Qx / 1e3, 2)} ${t('u.kW')} · ${t('r.liq')} ${num(r.pt[r.x > 0 ? 'L' : 'r'].T, 1)} → ${num(r.pt.Lx.T, 1)} °C · ${t('r.suc')} ${num(r.pt['1x'].T, 1)} °C` : '');
  set('ro-ihx2', ok && i.ihx2Mode === 'off' ? t('r.off') : ok && r.ihx2 ? `Q ${num(r.Qx2 / 1e3, 2)} ${t('u.kW')} · ${t('r.flash')} ${r.mf > 0 ? `${num(r.pt.Fx.T, 1)} °C` : '—'} · ${t('r.gas')} ${num(r.pt['3x'].T, 1)} °C` : '');
  if (pending) $('ro-opt').textContent = t('x.calc');
  else $('ro-opt').innerHTML = opt ? `${t(opt.by === 'COPt' ? 'r.optcop' : 'r.opteer')} ${num(opt.p, 2)} ${t('u.bar')} · ` + (opt.by === 'COPt' ? `COP ${num(opt.COPt, 3)} · EER ${num(opt.EER, 3)}` : `EER ${num(opt.EER, 3)} · COP ${num(opt.COPt, 3)}`)
    + (optLimited(i, opt.by, opt.p) ? ` <span class="warnx">${esc(t('r.optlim').replace('{p}', num(st.pipes.ps?.hp ?? PIPE_DEFAULT.ps.hp, 0)))}</span>` : '')
    + (st.pMode === 'fixed' ? ` <button type="button" class="link" id="btn-setopt">${t('r.set')}</button>` : '') : esc(noOptText(i));
  const off = offFields(i);
  for (const f of FIELDS()) { const dis = off.has(f.k) || (f.k === 'pgc' && st.pMode !== 'fixed') || (f.k === 'prec' && i.recMode === 'opt'); (document.getElementById('n-' + f.k) as HTMLInputElement).disabled = dis; }
  // only the groups and fields of the chosen system type are shown
  for (const g of GROUPS) { const el = document.getElementById('grp-' + g.g.slice(2)); if (el) el.hidden = !!g.when && !g.when(i);
    const sb = g.seg && document.getElementById('segbox-' + g.seg.key); if (sb) sb.hidden = !!g.seg!.when && !g.seg!.when(i); }
  { const lb = document.getElementById('lpbox'); if (lb) lb.hidden = i.sys !== 's2p' || isLTB(i); const l2 = document.getElementById('lbl-mt2'); if (l2) l2.hidden = !mt2Avail(i); }
  for (const f of FIELDS()) { const el = document.getElementById('fld-' + f.k); if (el) el.hidden = !!f.when && !f.when(i); }
  const pane = $('pane');
  fitPlots(pane);
  const zw = document.getElementById('zwrap'), zs = zw ? [zw.scrollLeft, zw.scrollTop] : null;
  if (st.tab === 'set') pane.innerHTML = tabSet(i);
  else if (st.tab === 'pres') pane.innerHTML = `<div class="presw">${tabPres(r, opt, rows)}${recBox(r, recRows)}${mapBox(r)}</div>`;
  else if (st.tab === 'pipes') pane.innerHTML = ok ? zoomBox(scheme(st.inp, r, Object.fromEntries(pipeRows(r, st.pipes).map(q => [q.key, q.tname])))) + pipeTab(r, st.pipes, st.inp) + cbTab(r, st.pipes, st.inp.fMin, st.inp.fMax, k => stageName(st.inp, k)) : `<p class="msg">${esc(stText)}</p>`;
  else if (!ok) pane.innerHTML = `<p class="msg">${esc(stText)}</p>`;
  else if (st.tab === 'win') {
    // the winter operating point runs in the background worker (gas-cooler pressure scan)
    const key = winKey(); let pend = false;
    if (winRes?.key !== key) {
      if (worker) { pend = true; if (winReq !== key) { winReq = key; worker.postMessage({ kind: 'win', key, inp: st.inp }); } }
      else winRes = { key, res: winter(st.inp) };
    }
    const w = winRes?.key === key ? winRes.res : null, c = w && w.r.ok ? winCheck(i, r, w, st.pipes) : null;
    pane.innerHTML = tabWin(i, r, w, c, pend);
    const tb = document.getElementById('tab-win'); if (tb && !pend) tb.textContent = t('t.win') + (c?.issues ? ` ⚠ ${c.issues}` : '');
  }
  else pane.innerHTML = st.tab === 'scheme' ? tabScheme(r) : st.tab === 'ph' ? tabPh(r) : st.tab === 'ts' ? tabTs(r) : st.tab === 'ex' ? tabEx(r) : st.tab === 'gc' ? tabGc(r) : st.tab === 'cmp' ? tabCmp(i, r) : tabPts(r);
  applyZoom();
  { const w = document.getElementById('zwrap'); if (w && zs) { w.scrollLeft = zs[0]; w.scrollTop = zs[1]; } }
  stickHeads();
  save();
}
/** the auto-theme icon: a circle half filled */
const THEME_AUTO = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" style="vertical-align:-2px"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1.8a6.2 6.2 0 0 1 0 12.4z" fill="currentColor"/></svg>';
/** charts on a phone are drawn at the width of the pane (labels at their real size), on a wider window and in the
 *  report at the usual size */
function fitPlots(pane: HTMLElement): void {
  const w = pane.clientWidth - 26;
  if (innerWidth < 600 && w > 0) { plotSize.w = Math.max(320, Math.min(760, w)); plotSize.h = Math.round(plotSize.w * 0.92); }
  else { plotSize.w = 760; plotSize.h = 440; }
}
function printPlots<T>(f: () => T): T {
  const o = { ...plotSize }; plotSize.w = 760; plotSize.h = 440;
  try { return f(); } finally { Object.assign(plotSize, o); }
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
/** the header rows of the tables stay at the top of the box that scrolls them (the tab pane on a desktop window, the
 *  page on a narrow screen) while the table is in view; the tables have no vertical scroll box of their own */
function scrollTop(el: Element): number {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const oy = getComputedStyle(e).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 1) return Math.max(0, e.getBoundingClientRect().top + e.clientTop);
  }
  // the page scrolls: below the compact bar that stays at the top on a narrow screen
  const mb = document.querySelector('.mbar') as HTMLElement | null;
  return mb && mb.offsetParent ? mb.getBoundingClientRect().bottom : 0;
}
function stickHeads(): void {
  for (const tb of Array.from(document.querySelectorAll<HTMLTableElement>('#pane table'))) {
    const hd = tb.tHead; if (!hd) continue;
    const top = scrollTop(tb), b = tb.getBoundingClientRect(), off = Math.max(0, Math.min(top - b.top, b.height - 2 * hd.offsetHeight));
    tb.style.setProperty('--sh', `${off}px`);
    tb.classList.toggle('stuck', off > 0);
  }
}
let stickRaf = 0;
const stickSoon = () => { if (!stickRaf) stickRaf = requestAnimationFrame(() => { stickRaf = 0; stickHeads(); }); };

/** the compressor types of a suction line */
function setCmp(k: StageKey, l: CmpType[]): void { st.inp.cmp = { ...st.inp.cmp, [k]: l }; update(); }
/** own set selection settings of a suction line; the line follows the selection again */
function setAuto(k: StageKey, a: Partial<AutoSet>): void {
  st.inp.auto = { ...st.inp.auto, [k]: { ...autoSet(st.inp, k), ...a } };
  st.inp.cmpMan = { ...st.inp.cmpMan, [k]: false }; delete apkKey[k]; update();
}
/** the set selection of a suction line: the variants, the best one in each series; apply: the best becomes the set */
const apkKey: Partial<Record<StageKey, string>> = {};
function pickStage(k: StageKey, apply: boolean): void {
  const i = st.inp, r0 = solve(i), s = r0.ok ? r0.cs[k] : undefined;
  if (!s) { delete APK[k]; return; }
  const set = autoSet(i, k), kind = kindOf(i, k), phys = i.cmpPhys === 'phys';
  const v = autoSelect(k, s, i.cmpSrc, kind, set, i.fMin, i.fMax, phys, 5, autoSer(i, k));
  const ser = bySeries(k, s, i.cmpSrc, kind, set, i.fMin, i.fMax, phys);
  if (apply) {
    if (v.length) i.cmp = { ...i.cmp, [k]: v[0].types };
    else if (!(i.cmp[k] ?? []).some(x => models(i.cmpSrc).some(c => c.m === x.model))) i.cmp = { ...i.cmp, [k]: autoPick(i, r0, k) };
  }
  const r1 = apply ? solve(i) : r0;
  APK[k] = { m: r1.ok && r1.cs[k] ? r1.cs[k]!.m : s.m, v, ser };
}
/** every suction line not edited by hand follows the selection when its operating point or settings change */
function autoStages(): void {
  const i = st.inp; if (man(i)) return;
  for (const k of stagesOf(i)) {
    if (i.cmpMan?.[k]) continue;
    const r0 = solve(i), s = r0.ok ? r0.cs[k] : undefined; if (!s || !(s.m > 0)) continue;
    const key = JSON.stringify([i.cmpSrc, kindOf(i, k), Math.round(Math.log(s.m) * 100), Math.round(s.pin / 1e4), Math.round(s.pout / 1e4), Math.round(s.hin / 1e3), autoSet(i, k), autoSer(i, k) ?? null, i.fMin, i.fMax, i.cmpPhys]);
    if (apkKey[k] === key) continue;
    apkKey[k] = key; pickStage(k, true);
  }
}
const markMan = (k: StageKey) => { st.inp.cmpMan = { ...st.inp.cmpMan, [k]: true }; };
/** with compressor models a stage that appears (system type, second lines) gets a starting choice */
function fillStages(): void {
  if (man(st.inp)) return;
  const empty = stagesOf(st.inp).filter(k => !(st.inp.cmp[k] ?? []).length); if (!empty.length) return;
  const r0 = solve({ ...st.inp, cmpSrc: 'eta' }), cmp = { ...st.inp.cmp };
  for (const k of empty) cmp[k] = autoPick(st.inp, r0, k);
  st.inp.cmp = cmp;
}
/** source of the compressor data; a stage without types gets a starting choice for its flow */
function setSrc(src: CmpSrc): void {
  const r0 = solve({ ...st.inp, cmpSrc: 'eta' });
  st.inp.cmpSrc = src; st.inp.cmpMan = {}; for (const k of Object.keys(apkKey)) delete apkKey[k as StageKey];
  if (src !== 'eta') {
    const cmp = { ...st.inp.cmp };
    for (const k of stagesOf(st.inp)) if (!(cmp[k] ?? []).length || !(cmp[k] ?? []).some(x => models(src).some(c => c.m === x.model))) cmp[k] = autoPick(st.inp, r0, k);
    st.inp.cmp = cmp;
  }
  update();
}
/** compressor models from the user's files: added (a source with the same id is replaced), kept in the browser and
 *  passed to the worker; the first new source is chosen */
async function loadCmpFiles(files: File[]): Promise<void> {
  const msg: string[] = [], added: CmpSource[] = [];
  let skipped = 0;
  for (const f of files) {
    try { const r = parseCmpFile(await f.text(), f.name); added.push(...r.sources); skipped += r.skipped; }
    catch (e) { msg.push(t('set.err.' + ((e as Error).message === 'json' ? 'json' : (e as Error).message === 'empty' ? 'empty' : 'format')).replace('{f}', f.name)); }
  }
  if (added.length) {
    addSources(added);
    const ids = new Set(added.map(s => s.id));
    cmpStored = [...cmpStored.filter(s => !ids.has(s.id)), ...added.filter(s => CMP_HAS[s.id])];
    msg.unshift(t('set.ok').replace('{s}', added.filter(s => CMP_HAS[s.id]).map(s => srcName(s.id)).join(', ')));
    if (skipped) msg.push(t('set.skip').replace('{n}', String(skipped)));
    if (!saveCmp()) msg.push(t('set.nostore'));
    worker?.postMessage({ kind: 'db', sources: cmpStored });
  }
  setLoadMsg(msg.join(' · '));
  const first = added.find(s => CMP_HAS[s.id]);
  if (first) setSrc(first.id); else update();
}
/** loaded compressor models taken away: one source or all of them */
function dropCmp(id?: string): void {
  for (const s of id ? [id] : CMP_SRC.filter(x => x !== 'eta')) removeSource(s);
  cmpStored = id ? cmpStored.filter(s => s.id !== id) : [];
  saveCmp(); worker?.postMessage({ kind: 'db', sources: cmpStored }); setLoadMsg('');
  if (!CMP_HAS[st.inp.cmpSrc]) setSrc('eta'); else update();
}
/** light / dark colour scheme set by hand, or the system one */
function applyTheme(): void {
  const v = st.theme ?? 'auto';
  if (v === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
}
function init(): void {
  setLang(st.lang); document.documentElement.lang = st.lang; applyTheme();
  if (st.pMode !== 'opt' && st.pMode !== 'optcop') st.pMode = 'fixed';
  // single stage on LT evaporators (before LT became always a booster): a cold one -> LT booster, a warm one -> MT plant
  { const i = st.inp; if ((i.sys === 's1' || i.sys === 's1p') && !i.mainMT) {
    if (i.Te <= -20) { i.sys = i.sys === 's1p' ? 's2p' : 's2'; i.noMT = true; if (!(i.TeMT > i.Te + 2)) i.TeMT = DEFAULTS.TeMT; } else i.mainMT = true; } }
  if (!TABS.includes(st.tab)) st.tab = 'scheme';
  if (!CMP_HAS[st.inp.cmpSrc]) st.inp.cmpSrc = 'eta';   // its compressor models are not loaded (any more): manual efficiencies
  for (const f of FIELDS()) setVal(f, clamp(f, val(f)));
  shell(); update();
}
// The page starts a background worker from its own script text: the worker runs the same bundle, sees no
// document and only answers calculation requests, so the property tables are not shipped twice.
const SCRIPT_SRC = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null)?.textContent ?? '' : '';
function workerMain(): void {
  const ctx = self as unknown as { onmessage: (e: MessageEvent) => void; postMessage: (m: unknown) => void };
  // requests that arrive while a calculation runs are only stored: after it, the latest request of each kind runs
  // and the outdated ones are dropped
  const latest: Record<string, any> = {}; let queued = false;
  const run = () => {
    queued = false;
    for (const kind of ['opt', 'win', 'map']) {
      const d = latest[kind]; if (!d) continue; delete latest[kind];
      if (kind === 'opt') {
        const rec = d.inp.recMode === 'opt' && !noReceiver(d.inp) ? optBoth(d.inp, d.by, d.pOpt, true) : null;
        const inp = rec ? { ...d.inp, prec: rec.r } : d.inp;
        // optBoth with the gas-cooler optimum already ends on it: no second scan
        const opt = rec && d.pOpt ? { p: rec.p, EER: rec.EER, COPt: rec.COPt, by: d.by } : optimum(inp, d.by);
        ctx.postMessage({ kind: 'opt', id: d.id, opt, rec, sweep: d.sweep ? sweep(inp, 1) : null, recRows: d.sweep && !noReceiver(inp) ? recSweep(inp) : null });
      }
      if (kind === 'map') ctx.postMessage({ kind: 'map', key: d.key, map: pmap(d.inp, d.by) });
      if (kind === 'win') ctx.postMessage({ kind: 'win', key: d.key, res: winter(d.inp) });
    }
    if (Object.keys(latest).length && !queued) { queued = true; setTimeout(run, 0); }
  };
  ctx.onmessage = e => {
    // the compressor models loaded in the page: taken at once, before the requests that follow
    if (e.data.kind === 'db') { for (const s of CMP_SRC.filter(x => x !== 'eta')) removeSource(s); addSources(e.data.sources); return; }
    latest[e.data.kind] = e.data; if (!queued) { queued = true; setTimeout(run, 0); }
  };
}
function startWorker(): void {
  try {
    if (!SCRIPT_SRC || typeof Worker === 'undefined') return;
    const src = URL.createObjectURL(new Blob([SCRIPT_SRC], { type: 'text/javascript' })), w = new Worker(src);
    setTimeout(() => URL.revokeObjectURL(src), 60000);
    w.onmessage = e => {
      const d = e.data;
      if (d.kind === 'opt' && d.id === reqId) update({ opt: d.opt, sweep: d.sweep, rec: d.rec, recRows: d.recRows });
      if (d.kind === 'win' && d.key === winReq) { winRes = { key: d.key, res: d.res }; winReq = ''; if (st.tab === 'win') update(); }
      if (d.kind === 'map' && d.key === mapReq) { pmapRes = { key: d.key, map: d.map }; mapReq = ''; if (st.tab === 'pres') update(); }
    };
    // the worker died: its requests under way are gone, the page calculates by itself from here on
    w.onerror = () => { w.terminate(); worker = null; mapReq = ''; winReq = ''; update(); };
    worker = w;
    if (cmpStored.length) w.postMessage({ kind: 'db', sources: cmpStored });
  } catch { worker = null; }
}
/** splash screen; it closes after a short pause or on a click */
function showSplash(): void {
  const el = document.createElement('div');
  el.id = 'splash'; el.setAttribute('role', 'presentation');
  el.innerHTML = `<div class="sp-card"><strong>CO₂ calculation tool</strong><span>${t('app.sub')}</span><small>v${__APP_VERSION__} · ${t('splash.load')}</small></div>`;
  document.body.appendChild(el);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 450); };
  el.addEventListener('click', close);
  setTimeout(close, 2200);
}
function boot(): void {
  setLang(st.lang);
  showSplash();
  document.addEventListener('input', e => {
    const el = e.target as HTMLInputElement, k = el.dataset?.k;
    if (!k) return;
    const f = field(k), v = parseFloat(el.value);
    if (!isFinite(v)) return;
    const nv = clamp(f, v);
    if (nv !== v) return;
    setVal(f, nv);
    schedule();
  });
  // open / closed state of the parameter groups is remembered
  document.addEventListener('toggle', e => {
    const el = e.target as HTMLElement;
    if (el instanceof HTMLDetailsElement && el.dataset.g) { st.open[el.dataset.g] = el.open; save(); }
  }, true);
  document.addEventListener('change', e => {
    const el = e.target as HTMLInputElement, k = el.dataset?.k;
    if (el.id === 'sel-lp') { st.inp.lpTo = el.value as Inputs['lpTo']; update(); return; }
    if (el.id === 'file-cmp') { const fl = Array.from(el.files ?? []); el.value = ''; if (fl.length) void loadCmpFiles(fl); return; }
    // compressor models: source, converter frequency range, the types of a suction line
    if (el.dataset?.cmpsrc) { setSrc(el.dataset.cmpsrc as CmpSrc); return; }
    if (el.dataset?.cmpphys) { st.inp.cmpPhys = el.dataset.cmpphys === 'phys' ? 'phys' : 'poly'; update(); return; }
    if (el.dataset?.fset) { const v = Math.round(parseFloat(el.value)); const k = el.dataset.fset as 'fMin' | 'fMax'; if (isFinite(v)) { st.inp[k] = k === 'fMin' ? Math.min(Math.max(10, v), st.inp.fMax - 5) : Math.max(Math.min(90, v), st.inp.fMin + 5); } update(); return; }
    if (el.dataset?.apkf) {
      const [k, f] = el.dataset.apkf.split(':') as [StageKey, 'nf' | 'nv' | 'min']; const v = Math.round(parseFloat(el.value));
      const a = autoSet(st.inp, k), lim = { nf: [0, N_MAX - (a.mode === 'n' ? a.nv : 0)], nv: [0, Math.min(NV_MAX, N_MAX - a.nf)], min: [5, 100] }[f];
      if (isFinite(v)) setAuto(k, { [f]: Math.min(lim[1], Math.max(lim[0], v)) }); else update();
      return;
    }
    if (el.dataset?.apmin) { const v = Math.round(parseFloat(el.value)); if (isFinite(v)) st.inp.apMin = Math.min(100, Math.max(5, v)); update(); return; }
    if (el.dataset?.apkser) {
      const k = el.dataset.apkser as StageKey, all = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-apkser="${k}"]`));
      const on = all.filter(x => x.checked).map(x => x.value);
      setAuto(k, { ser: on.length && on.length < all.length ? on : undefined }); return;
    }
    if (el.dataset?.serpref) {
      const kind = el.dataset.serpref as 'S' | 'T', all = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-serpref="${kind}"]`));
      const on = all.filter(x => x.checked).map(x => x.value), src = st.inp.cmpSrc;
      st.inp.serPref = { ...st.inp.serPref, [src]: { ...(st.inp.serPref?.[src] ?? {}), [kind]: on.length && on.length < all.length ? on : undefined } };
      update(); return;
    }
    for (const [a, f] of [['cmpm', 'model'], ['cmpf', 'nf'], ['cmpv', 'nv']] as const) {
      const ref = el.dataset?.[a]; if (!ref) continue;
      const [k, n] = ref.split(':'), l = [...(st.inp.cmp[k as StageKey] ?? [])], x = { ...l[+n] };
      if (f === 'model') x.model = el.value; else { const v = Math.round(parseFloat(el.value)); if (!(v >= 0 && v <= 12)) { update(); return; } x[f] = v; }
      l[+n] = x; markMan(k as StageKey); setCmp(k as StageKey, l); return;
    }
    if (el.dataset?.chk) {
      (st.inp as unknown as Record<string, string>)[el.dataset.chk] = el.checked ? 'on' : 'off'; el.closest('details')?.classList.toggle('goff', !el.checked);
      // the receiver follows the AC exchanger: +2 C with it, +7 C without, unless set to another value by hand
      if (el.dataset.chk === 'acMode') { const from = el.checked ? PREC_DEF : PREC_AC; if (Math.abs(st.inp.prec - from) < 0.05) { st.inp.prec = el.checked ? PREC_AC : PREC_DEF; syncField(field('prec')); } }
      // a second line switched on in the system type box: its parameter group appears open
      const g = { lt2Mode: 'g.lt2', mt2Mode: 'g.mt2' }[el.dataset.chk];
      if (g && el.checked) { st.open[g] = true; (document.getElementById('grp-' + g.slice(2)) as HTMLDetailsElement | null)?.setAttribute('open', ''); }
      fillStages(); update(); return;
    }
    if (el.id === 'chk-lt' || el.id === 'chk-mt' || el.id === 'chk-par') {
      const cl = $('chk-lt') as HTMLInputElement, cm = $('chk-mt') as HTMLInputElement, par = ($('chk-par') as HTMLInputElement).checked;
      if (!cl.checked && !cm.checked) (el.id === 'chk-lt' ? cm : cl).checked = true;   // one kind of evaporators is always there
      // LT evaporators always make a booster (LT only: without MT evaporators); MT only: single stage
      const i = st.inp, wasMT = isMT1(i), mt = !cl.checked;
      i.sys = ((mt ? 's1' : 's2') + (par ? 'p' : '')) as SysType; i.mainMT = mt; i.noMT = !mt && !cm.checked;
      // the main evaporator (Te, SH, Q0, suction loss) changes its role: carry the values over between the LT and MT fields
      const MAIN = [['Te', 'TeMT'], ['SH', 'SHMT'], ['dts', 'dtsMT']] as const, r = i as unknown as Record<string, number>;
      if (!wasMT && mt) { for (const [a, b] of MAIN) r[a] = r[b]; i.Q0 = i.Q0MT; }                   // booster -> MT only
      else if (wasMT && !mt) { for (const [a, b] of MAIN) r[b] = r[a]; i.Q0MT = i.Q0; i.Q0 = DEFAULTS.Q0; }  // MT only -> booster
      // a single-stage evaporation temperature is usually too warm for the LT side of a two-stage system
      if (isTwo(i) && !(i.TeMT > i.Te + 2)) i.Te = Math.min(-30, i.TeMT - 10);
      shell(); fillStages(); update(); return;
    }
    // pipe tab: material, local-resistance allowance and the length of every line
    if (el.dataset?.pipemat) { st.pipes.matBy = { ...(st.pipes.matBy || {}), [el.dataset.pipemat]: el.value as PipeState['mat'] }; update(); return; }
    if (el.dataset?.cb) {
      const key = el.dataset.cb, v = parseFloat(el.value), cb = { ...CB_DEFAULT, ...(st.pipes.cb || {}) };
      if (key === 'hmat') cb.hmat = el.value as PipeState['mat'];
      else if (isFinite(v) && v > 0) (cb as unknown as Record<string, number>)[key] = v;
      st.pipes.cb = cb; update(); return;
    }
    if (el.dataset?.pipe) {
      const key = el.dataset.pipe, v = parseFloat(el.value);
      if (key === 'mat') { st.pipes.mat = el.value as PipeState['mat']; st.pipes.matBy = {}; }   // one material for all lines
      else if (key === 'extra') { if (isFinite(v) && v >= 0) st.pipes.extra = v; }
      else if (key === 'lift') { if (isFinite(v) && v >= 0) st.pipes.lift = Math.min(v, 50); }
      else if (key.startsWith('ps-')) st.pipes.ps = { ...PIPE_DEFAULT.ps, ...(st.pipes.ps || {}), [key.slice(3)]: v };   // design pressure of a line group
      else if (isFinite(v) && v >= 0) st.pipes.len[key] = v;
      update(); return;
    }
    // winter tab: a gas line with or without a riser (oil return check)
    if (el.dataset?.riser) { st.pipes.riser = { ...(st.pipes.riser ?? {}), [el.dataset.riser]: (el as HTMLInputElement).checked }; update(); return; }
    // winter tab: the winter operating point
    if (el.dataset?.win) {
      const key = el.dataset.win, v = parseFloat(el.value), [lo, hi] = winRange(key);
      if (isFinite(v)) (st.inp as unknown as Record<string, number>)[key] = Math.min(hi, Math.max(lo, v));
      update(); return;
    }
    if (!k) return;
    const f = field(k), v = parseFloat(el.value);
    if (isFinite(v) && clamp(f, v) !== val(f)) { setVal(f, clamp(f, v)); schedule(); }
    syncField(f);
  });
  // scheme scale: buttons, Ctrl + wheel, dragging
  // pipe tables: collapse / expand a section, all the sections of a table
  document.addEventListener('click', e => {
    const b = (e.target as Element).closest?.('[data-fold], [data-foldall]') as HTMLElement | null; if (!b) return;
    const f = new Set(st.pipes.fold ?? []);
    if (b.dataset.fold) { const k = b.dataset.fold; if (f.has(k)) f.delete(k); else f.add(k); }
    else { const id = b.dataset.foldall!; for (const s of SEC_ORDER) { if (b.dataset.v === '1') f.add(`${id}:${s}`); else f.delete(`${id}:${s}`); } }
    st.pipes.fold = Array.from(f); update();
  });
  document.addEventListener('click', e => {
    const b = (e.target as Element).closest?.('[data-zoom]') as HTMLElement | null; if (!b) return;
    const v = b.dataset.zoom!;
    if (v === 'in') zoomTo(zoomNow() * 1.25); else if (v === 'out') zoomTo(zoomNow() / 1.25);
    else { st.zoom = v === '1' ? 1 : (v as Zoom); applyZoom(); save(); }
  });
  document.addEventListener('wheel', e => {
    const w = (e.target as Element).closest?.('#zwrap'); if (!w || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); zoomTo(zoomNow() * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  }, { passive: false });
  let drag: { x: number; y: number; l: number; t: number } | null = null;
  document.addEventListener('pointerdown', e => {
    const w = (e.target as Element).closest?.('#zwrap.zpan') as HTMLElement | null;
    if (!w || e.button !== 0 || e.pointerType !== 'mouse' || (e.target as Element).closest('.ptg')) return;
    drag = { x: e.clientX, y: e.clientY, l: w.scrollLeft, t: w.scrollTop }; w.classList.add('drag'); e.preventDefault();
  });
  document.addEventListener('pointermove', e => { const w = document.getElementById('zwrap'); if (drag && w) { w.scrollLeft = drag.l - (e.clientX - drag.x); w.scrollTop = drag.t - (e.clientY - drag.y); } });
  document.addEventListener('pointerup', () => { drag = null; document.getElementById('zwrap')?.classList.remove('drag'); });
  window.addEventListener('resize', () => { applyZoom(); stickSoon(); });
  document.addEventListener('scroll', stickSoon, { capture: true, passive: true });
  // explanations: the "i" in a circle shows its text under the pointer, with the keyboard focus, or after a tap
  const infoOf = (e: Event) => ((e.target as Element | null)?.closest?.('.info') ?? null) as HTMLElement | null;
  let infoPinned: HTMLElement | null = null;
  // on a touch screen the text comes up as a sheet at the bottom; a tap on it closes it and goes no further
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
  document.addEventListener('focusin', e => { const b = infoOf(e); if (b) infoShow(b); });
  document.addEventListener('focusout', e => { if (infoOf(e)) infoHide(); });
  document.addEventListener('click', e => {
    if ((e.target as Element | null)?.closest?.('#itip')) { e.preventDefault(); e.stopImmediatePropagation(); infoHide(); return; }
    const b = infoOf(e); if (b) { e.preventDefault(); if (infoPinned === b) infoHide(); else { infoShow(b); infoPinned = b; } } else if (infoPinned) infoHide(); });
  document.addEventListener('scroll', () => { if (!infoPinned) { const box = document.getElementById('itip'); if (box && !box.hidden && !document.activeElement?.closest?.('.info')) box.hidden = true; } }, { capture: true, passive: true });
  // state of a cycle point under the pointer (scheme); a tap shows it on a touch screen, a tap elsewhere hides it
  const ptg = (e: Event) => ((e.target as Element | null)?.closest?.('#pane .ptg') ?? null) as SVGGElement | null;
  document.addEventListener('pointerover', e => { const g = ptg(e); if (g?.dataset.pt) showTip(g.dataset.pt, e.clientX, e.clientY); });
  document.addEventListener('pointermove', e => { const g = ptg(e); if (g?.dataset.pt && e.pointerType === 'mouse') showTip(g.dataset.pt, e.clientX, e.clientY); });
  document.addEventListener('pointerout', e => { const g = ptg(e); if (g && !g.contains(e.relatedTarget as Node | null) && e.pointerType === 'mouse') hideTip(); });
  document.addEventListener('pointerdown', e => { if (!ptg(e)) hideTip(); });
  document.addEventListener('scroll', hideTip, true);
  // the drawer closes with its backdrop or Escape; the folded menu with a tap elsewhere
  document.addEventListener('click', e => { if ((e.target as Element).id === 'rback') railOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { railOpen(false); menuOpen(false); } });
  document.addEventListener('pointerdown', e => { const m = document.getElementById('menu'); if (m?.classList.contains('open') && !(e.target as Element).closest('#menu, #btn-more')) menuOpen(false); });
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b || b.disabled) return;
    if (b.dataset.tab) { st.tab = b.dataset.tab; document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', String(x === b))); update(); b.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }
    else if (b.id === 'btn-cmpload') (document.getElementById('file-cmp') as HTMLInputElement | null)?.click();
    else if (b.id === 'btn-cmpclear') dropCmp();
    else if (b.dataset.cmpdel) dropCmp(b.dataset.cmpdel);
    else if (b.id === 'btn-rail') railOpen(true);
    else if (b.id === 'btn-notes') { st.notesHidden = !st.notesHidden; save(); update(); }
    else if (b.id === 'btn-rclose') railOpen(false);
    else if (b.id === 'btn-more') menuOpen(!document.getElementById('menu')?.classList.contains('open'));
    else if (b.dataset.lang) { st.lang = b.dataset.lang as Lang; setLoadMsg(''); init(); }
    else if (b.dataset.themeSet) { st.theme = b.dataset.themeSet as Theme; applyTheme(); document.querySelectorAll('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); save(); }
    else if (b.dataset.seg) {
      if (b.dataset.seg === 'pMode') st.pMode = b.dataset.val as PMode;
      else (st.inp as unknown as Record<string, string>)[b.dataset.seg] = b.dataset.val!;
     
      document.querySelectorAll(`[data-seg="${b.dataset.seg}"]`).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      update();
    } else if (b.id === 'btn-reset') { st.inp = JSON.parse(JSON.stringify(DEFAULTS)); st.pMode = 'fixed'; init(); }
    else if (b.dataset.cmpadd) { const k = b.dataset.cmpadd as StageKey; markMan(k); const l = st.inp.cmp[k] ?? []; const r0 = solve(st.inp); setCmp(k, [...l, ...autoPick(st.inp, r0, k).map(x => ({ ...x, nf: 0, nv: 0 }))].slice(0, 3)); }
    else if (b.dataset.apkmode) { const [k, m] = b.dataset.apkmode.split(':'); setAuto(k as StageKey, { mode: m as AutoSet['mode'] }); }
    else if (b.dataset.apkall) { st.inp.cmpMan = {}; for (const k of Object.keys(apkKey)) delete apkKey[k as StageKey]; update(); }
    else if (b.dataset.apk) { const k = b.dataset.apk as StageKey; st.inp.cmpMan = { ...st.inp.cmpMan, [k]: false }; delete apkKey[k]; update(); }
    else if (b.dataset.apkauto) { const k = b.dataset.apkauto as StageKey; st.inp.cmpMan = { ...st.inp.cmpMan, [k]: false }; delete apkKey[k]; update(); }
    else if (b.dataset.apkreset) { const k = b.dataset.apkreset as StageKey; const a = { ...st.inp.auto }; delete a[k]; st.inp.auto = a; st.inp.cmpMan = { ...st.inp.cmpMan, [k]: false }; delete apkKey[k]; update(); }
    else if (b.dataset.apkalt) { const k = b.dataset.apkalt as StageKey; if (APK_ALT.has(k)) APK_ALT.delete(k); else { APK_ALT.add(k); const e = lastR?.cmp.find(x => x.key === k); if (!APK[k] || !e || Math.abs(APK[k]!.m / e.mreq - 1) > 0.03) pickStage(k, false); } update(); }
    else if (b.dataset.apkman) { const k = b.dataset.apkman as StageKey; if (APK_MAN.has(k)) APK_MAN.delete(k); else APK_MAN.add(k); update(); }
    else if (b.dataset.apkuse) {
      const [k, n] = b.dataset.apkuse.split(':'), res = APK[k as StageKey];
      const v = n.startsWith('s') ? res?.ser[+n.slice(1)]?.v : res?.v[+n];
      if (v) { markMan(k as StageKey); setCmp(k as StageKey, v.types); }
    }
    else if (b.dataset.cmpdel) { const [k, n] = b.dataset.cmpdel.split(':'); markMan(k as StageKey); setCmp(k as StageKey, (st.inp.cmp[k as StageKey] ?? []).filter((_, j) => j !== +n)); }
    else if (b.id === 'btn-map') buildMap();
    else if (b.id === 'btn-mapset' && pmapRes?.map.best) { const bm = pmapRes.map.best; st.pMode = 'fixed'; st.inp.recMode = 'fixed'; document.querySelectorAll('[data-seg="recMode"]').forEach(x => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.val === 'fixed'))); st.inp.pgc = Math.round(bm.p * 100) / 100; st.inp.prec = Math.round(bm.r * 100) / 100; for (const k of ['pgc', 'prec']) syncField(field(k)); document.querySelectorAll('[data-seg="pMode"]').forEach(x => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.val === 'fixed'))); update(); }
    else if (b.id === 'btn-pdf') { menuOpen(false); void doExport('pdf'); }
    else if (b.id === 'btn-xlsx') { menuOpen(false); void doExport('xlsx'); }
    else if (b.id === 'btn-setopt') {
      // the optimum rounded to the field step; below the critical pressure it lies at the condensing limit, so the
      // rounded value is taken only when the operating point is still feasible there: nearest, then up, then exact
      const o = lastOpt ?? optimum(st.inp, optBy());
      if (o) {
        const cand = [Math.round(o.p * 2) / 2, Math.ceil(o.p * 2) / 2, Math.round(o.p * 100) / 100].filter(p => p >= P_MIN && p <= P_MAX);
        st.inp.pgc = cand.find(p => solve({ ...st.inp, pgc: p }).ok) ?? Math.round(o.p * 100) / 100;
        syncField(field('pgc')); update();
      }
    }
  });
  startWorker();
  init();
}
if (typeof document === 'undefined') workerMain(); else boot();
