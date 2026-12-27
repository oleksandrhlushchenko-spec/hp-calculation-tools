// Application shell: parameters on the left, readings, tabs. The network is recalculated after every change.
import { numbers, SYS, type Result, type Sys } from '../core/calc';
import { example, type ExampleId, type Project } from '../core/examples';
import { add, blank, broken, FAN, remove, retype, setLen, setRun, split, Tree, type Item as Comp, type Node, type Pt, type Term } from '../core/net';
import { beside, mate, share, solvePair, type Net, type PairRes, type Role } from '../core/pair';
import { part, PARTS } from '../core/parts';
import { sizeText } from '../core/spec';
import { dxf } from './dxf';
import { buildXlsx, saveFile } from './export';
import { L, num, setLang, type Lang } from './i18n';
import { methTab } from './meth';
import { cards, kindName, kindOpts } from './parts';
import { esc, plotSize } from './plot';
import { balTab, endName, fanTab, heatTab, matName, MATS, netName, pressTab, real, secTab, sheets, specTab, type Ctx, type Real } from './tabs';
import { aim, along, draw, fit, ghost, project, VIEWS, type Cam, type Colour, type Far, type Label, type P2, type Paint } from './view';

declare const __APP_VERSION__: string;
type Theme = 'auto' | 'light' | 'dark';
type Tab = 'scheme' | 'secs' | 'bal' | 'fan' | 'press' | 'heat' | 'spec' | 'meth';
const TABS: Tab[] = ['scheme', 'secs', 'bal', 'fan', 'press', 'heat', 'spec', 'meth'];
interface State { p: Project; lang: Lang; theme: Theme; tab: Tab; open: Record<string, boolean>; view: string; colour: Colour; label: Label; step: number }
const KEY = 'duct-calculation-tool';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const $ = (id: string) => document.getElementById(id)!;

// ---------------------------------------------------------------- parameters
interface Field { k: keyof Sys; label: () => string; unit: () => string; min: number; max: number; step: number; when?: (s: Sys) => boolean }
const F = (k: keyof Sys, uk: string, en: string, unit: [string, string], min: number, max: number, step: number, when?: Field['when']): Field => ({ k, label: () => L(uk, en), unit: () => L(...unit), min, max, step, when });
interface Pick { pick: keyof Sys; label?: () => string; opts: [string, () => string][]; list?: boolean; when?: (s: Sys) => boolean }
interface Text { text: 'dias' | 'sides'; label: () => string }
interface Html { html: () => string; when?: (s: Sys) => boolean }
type Item = Field | Pick | Text | Html;
const U = { mm: ['мм', 'mm'], ms: ['м/с', 'm/s'], pa: ['Па', 'Pa'], pam: ['Па/м', 'Pa/m'], c: ['°C', '°C'], pc: ['%', '%'], m: ['м', 'm'], no: ['', ''], deg: ['°', '°'] } as Record<string, [string, string]>;
const byV = (s: Sys) => s.method === 'v';
const GROUPS: { id: string; name: () => string; items: Item[] }[] = [
  { id: 'air', name: () => L('Повітря', 'Air'), items: [{ pick: 'tLink', list: true, label: () => L('Повітря нагнітання', 'Discharge air'), opts: [['set', () => L('задати', 'given')], ['suc', () => L('за всмоктуванням', 'from the suction')]] }, F('tD', 'Нагнітання, температура', 'Discharge, temperature', U.c, -40, 120, 1, s => s.tLink === 'set'), F('rhD', 'Нагнітання, вологість', 'Discharge, humidity', U.pc, 1, 100, 1, s => s.tLink === 'set'), F('tS', 'Всмоктування, температура', 'Suction, temperature', U.c, -40, 120, 1), F('rhS', 'Всмоктування, вологість', 'Suction, humidity', U.pc, 1, 100, 1), F('alt', 'Висота над морем', 'Altitude', U.m, 0, 4000, 50)] },
  { id: 'size', name: () => L('Підбір перерізів', 'Sizing'), items: [
    { pick: 'shape', opts: [['r', () => L('Круглі', 'Round')], ['q', () => L('Прямокутні', 'Rectangular')]] },
    { pick: 'method', opts: [['v', () => L('За швидкістю', 'By velocity')], ['pm', () => L('За Па/м', 'By Pa/m')]] },
    { html: () => `<div class="lpbox"><span class="sl">${L('Типові швидкості', 'Typical velocities')}</span><div class="seg" role="group">${PRESETS.map((p, i) => `<button type="button" data-preset="${i}" aria-pressed="${st.p.sys.vT === p.v[0] && st.p.sys.vB === p.v[1] && st.p.sys.vE === p.v[2]}">${p.name()}</button>`).join('')}</div></div>` },
    F('pm', 'Питомі втрати, до', 'Friction, up to', U.pam, 0.1, 20, 0.1, s => !byV(s)), F('vT', 'Магістраль, до', 'Main duct, up to', U.ms, 0.5, 30, 0.5), F('vB', 'Відгалуження, до', 'Branches, up to', U.ms, 0.5, 30, 0.5), F('vE', 'До решіток, до', 'To the ends, up to', U.ms, 0.5, 30, 0.5),
    F('hmax', 'Висота каналу, до', 'Duct height, up to', U.mm, 50, 3000, 50), F('ar', 'Відношення сторін, до', 'Aspect ratio, up to', U.no, 1, 10, 0.5),
    { pick: 'mat', list: true, label: () => L('Матеріал', 'Material'), opts: Object.keys(MATS).map(k => [k, () => matName(k)]) },
    { text: 'dias', label: () => L('Ряд діаметрів, мм', 'Diameters, mm') }, { text: 'sides', label: () => L('Ряд сторін, мм', 'Sides, mm') }] },
  { id: 'bal', name: () => L('Ув’язка', 'Balancing'), items: [F('tol', 'Допустима нев’язка', 'Allowed imbalance', U.pc, 0, 50, 1), { pick: 'bal', opts: [['damper', () => L('Заслінки', 'Dampers')], ['orifice', () => L('Діафрагми', 'Orifices')]] },
    { pick: 'fit', label: () => L('Спершу ув’язати перерізами', 'Balance by sizes first'), opts: [['no', () => L('Ні', 'No')], ['yes', () => L('Так', 'Yes')]] }, F('vFit', 'при цьому до', 'then up to', U.ms, 1, 30, 0.5, s => s.fit === 'yes'), F('theta', 'Кут переходів', 'Angle of transitions', U.deg, 5, 180, 5)] },
  { id: 'fan', name: () => L('Вентилятор', 'Fan'), items: [F('ahu', 'Опір обладнання', 'Loss inside the unit', U.pa, 0, 3000, 10), F('mar', 'Запас тиску', 'Pressure margin', U.pc, 0, 50, 1), F('eta', 'Повний ККД', 'Overall efficiency', U.pc, 5, 95, 1),
    { pick: 'leak', list: true, label: () => L('Клас щільності', 'Tightness class'), opts: [['no', () => L('без витоків', 'no leakage')], ...['A', 'B', 'C', 'D'].map((k): [string, () => string] => [k, () => k])] }] },
  { id: 'ins', name: () => L('Ізоляція і довкілля', 'Insulation, surroundings'), items: [F('ins', 'Ізоляція', 'Insulation', U.mm, 0, 300, 5), F('lamI', 'Теплопровідність', 'Conductivity', ['Вт/мК', 'W/mK'], 0.01, 1, 0.005), F('tA', 'У приміщенні', 'Indoors', U.c, -40, 60, 1), F('rhA', 'вологість', 'humidity', U.pc, 1, 100, 1), F('tB', 'Зовні', 'Outdoors', U.c, -40, 60, 1), F('rhB', 'вологість', 'humidity', U.pc, 1, 100, 1)] },
];
const PRESETS: { name: () => string; v: [number, number, number] }[] = [{ name: () => L('Житло', 'Homes'), v: [4, 3, 2.5] }, { name: () => L('Офіс', 'Offices'), v: [6, 5, 3] }, { name: () => L('Цех', 'Industry'), v: [10, 8, 5] }];
const FIELD: Record<string, Field> = {}, OPTS: Record<string, string[]> = { curve: ['typ', 'own'] };
for (const g of GROUPS) for (const i of g.items) { if ('k' in i) FIELD[i.k] = i; else if ('pick' in i) OPTS[i.pick] = i.opts.map(o => o[0]); }

/** a project from a file or an earlier visit: known fields of the right kind only */
function clean(o: unknown): Project {
  const p = o as { name?: unknown; twin?: unknown } | null, a = cleanNet(o), t = p?.twin && typeof p.twin === 'object' ? cleanNet(p.twin) : null;
  if (t) { if (t.role === a.role) t.role = a.role === 'sup' ? 'exh' : 'sup'; share(a, t); } return { ...a, twin: t, name: String(p?.name ?? '').slice(0, 80) };
}
function cleanNet(o: unknown): Net {
  const s = (o ?? {}) as { sys?: Record<string, unknown>; nodes?: unknown[]; role?: unknown; at?: Partial<Pt> }, sys = clone(SYS) as unknown as Record<string, unknown>, src = s.sys ?? {};
  for (const k of Object.keys(sys)) {
    const v = src[k], f = FIELD[k];
    if (k === 'pts') { if (Array.isArray(v) && v.length > 1) sys.pts = v.slice(0, 30).map(p => ({ q: Number((p as { q: unknown })?.q) || 0, p: Number((p as { p: unknown })?.p) || 0 })); }
    else if (typeof sys[k] === 'number') { if (typeof v === 'number' && Number.isFinite(v) && (!f || (v >= f.min && v <= f.max))) sys[k] = v; }
    else if (k === 'dias' || k === 'sides') { if (typeof v === 'string' && numbers(v).length) sys[k] = v.slice(0, 400); }
    else if (typeof v === 'string' && (OPTS[k] ?? []).includes(v)) sys[k] = v;
  }
  const nodes: Node[] = (Array.isArray(s.nodes) ? s.nodes.slice(0, 1000) : []).map(x => {
    const n = (x ?? {}) as Record<string, unknown>, d = (k: string, a: number, b: number, z: number) => { const v = n[k]; return typeof v === 'number' && v >= a && v <= b ? v : z; }, one = <T extends string>(k: string, a: T[], z: T) => (a.includes(n[k] as T) ? n[k] as T : z), t = n.term as Record<string, unknown> | null;
    const e = blank({ id: Math.round(d('id', 1, 1e9, 0)), up: Math.round(d('up', 0, 1e9, 0)), side: one('side', ['D', 'S'], 'D'), x: d('x', -5000, 5000, NaN), y: d('y', -5000, 5000, NaN), z: d('z', -5000, 5000, NaN) });
    Object.assign(e, { sh: one('sh', ['auto', 'r', 'q'], 'auto'), lock: n.lock === true, d: d('d', 20, 5000, 200), w: d('w', 20, 5000, 200), h: d('h', 20, 5000, 200), mat: one('mat', ['sys', ...Object.keys(MATS)], 'sys'), ins: d('ins', -1, 500, -1), zone: one('zone', ['a', 'b'], 'a'), bend: one('bend', ['r', 'm', 'v'], 'r'), rd: d('rd', 0.5, 20, 1), zo: typeof n.zo === 'number' ? d('zo', -10, 1000, 0) : null, brk: n.brk === true, nodamp: n.nodamp === true });
    if (Array.isArray(n.items)) e.items = n.items.slice(0, 20).map((i, j, A): Comp => {
      // files of 0.1.x have only the kind, the unit and the value
      const a = i as Record<string, unknown>, f = (k: string, lo: number, hi: number, z: number) => (typeof a[k] === 'number' && (a[k] as number) >= lo && (a[k] as number) <= hi ? a[k] as number : z), k = typeof a.k === 'string' && Object.hasOwn(PARTS, a.k) ? a.k : 'other', b = part(k);
      return { k, name: String(a.name ?? '').slice(0, 60), mode: a.mode === 'dp' || (a.mode === 'deg' && k === 'damper') ? a.mode : k === 'fan' ? 'dp' : 'z', v: f('v', 0, 5000, 0), qn: f('qn', 0, 500000, 0), len: f('len', 0, 10000, 0), at: f('at', 0, 1, 0.5 + (j - (A.length - 1) / 2) * 0.9 / A.length), tx: f('tx', -60, 200, b.tx), eta: f('eta', 0, 100, b.eta), lk: a.lk === undefined ? b.lk : k === 'recup' && a.lk === true };
    });
    if (t) e.term = { name: String(t.name ?? '').slice(0, 60), q: Math.max(0, Number(t.q) || 0), kind: t.kind === 'open' || t.kind === 'z' ? t.kind : 'dp', v: Math.max(0, Number(t.v) || 0) };
    return e;
  });
  const e = broken(nodes); if (e) throw new Error(e);
  // files before 0.3 do not say what the network is for: more ends on the suction side mean an exhaust network
  const ends = (d: 'D' | 'S') => nodes.filter(n => n.term && n.side === d).length, c = (k: keyof Pt) => { const v = s.at?.[k]; return typeof v === 'number' && Math.abs(v) <= 5000 ? v : 0; };
  return { sys: sys as unknown as Sys, nodes, role: s.role === 'sup' || s.role === 'exh' ? s.role : ends('S') > ends('D') ? 'exh' : 'sup', at: { x: c('x'), y: c('y'), z: c('z') } };
}

let st: State = { p: example('office', L), lang: 'uk', theme: 'auto', tab: 'scheme', open: { ins: false }, view: 'iso', colour: 'side', label: 'v', step: 0.1 };
function load(): void {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<State> | null; if (s) st = { ...st, ...s, p: clean(s.p), tab: TABS.includes(s.tab as Tab) ? s.tab as Tab : 'scheme' }; } catch { /* first visit or a damaged record */ }
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* storage full or closed */ } };

// ---------------------------------------------------------------- state of the page
let r: Result, r2: Result | null = null, pair: PairRes | null = null, sel = 0, drawing = false, anchor: number | null = null, mouse: P2 | null = null, cam: Cam = { az: -35, el: 28, s: 30, x: 0, y: 0 }, camOk = false, endSel = 0, typed = '', selPart = -1, putting = '';
let msg: { cls: string; txt: string } | null = null, realNow: Real | null = null, realFar: Real | null = null;
const past: string[] = [], future: string[] = [], bad = new Map<string, string>();
const snap = () => JSON.stringify(st.p);
let now = snap();
/** the open network with its results; `all` holds both networks, the supply first */
function ctx(): Ctx {
  const one = (n: Net, x: Result, end: number): Ctx => ({ sys: n.sys, nodes: n.nodes, r: x, name: st.p.name, end, role: n.role, all: [], pair }), a = one(st.p, r, endSel), t = st.p.twin, b = t && r2 ? one(t, r2, 0) : null;
  a.all = b ? (a.role === 'sup' ? [a, b] : [b, a]) : [a]; if (b) b.all = a.all; return a;
}
const live = () => (realNow ??= real(ctx())), farLive = (c: Ctx) => (realFar ??= real(c));
function compute(): void { share(st.p, st.p.twin); ({ r, r2, pair } = solvePair(st.p, st.p.twin)); realNow = realFar = null; }
/** after every change of the project: history, calculation, page */
function changed(o: { rail?: boolean; panel?: boolean; keep?: boolean } = {}): void {
  share(st.p, st.p.twin); const s = snap(); if (s !== now) { past.push(now); if (past.length > 100) past.shift(); future.length = 0; now = s; }
  if (!o.keep) msg = null; compute(); save(); if (o.rail) rebuild(); kpis(); netBar(); status(); if (st.tab === 'scheme' && o.panel === false) picture(); else pane(); undoMarks();
}
function travel(from: string[], to: string[]): void {
  const s = from.pop(); if (!s) return; to.push(now); const at = st.p.at, role = st.p.role; st.p = JSON.parse(s) as Project; now = s; selPart = -1; if (role !== st.p.role) sel = 0; reframe(at); if (!st.p.nodes.some(n => n.id === sel)) sel = 0; anchor = null; msg = null; bad.clear(); compute(); save(); rebuild(); all();
}
const undoMarks = () => { ($('btn-undo') as HTMLButtonElement).disabled = !past.length; ($('btn-redo') as HTMLButtonElement).disabled = !future.length; };
const say = (cls: string, txt: string) => { msg = { cls, txt }; status(); };

function errText(r1 = r): string {
  if (r1 === r) for (const v of bad.values()) return v;
  if (!r1.err) return ''; const E: Record<string, string> = {
    empty: L('Мережа порожня. Натисніть «Малювати» і поведіть трасу від вентилятора.', 'The network is empty. Press "Draw" and lead a route from the fan.'),
    noflow: L('Задайте витрату хоча б на одній стороні: кінці з нулем беруть решту балансу, але рахувати її немає від чого.', 'Set the flows on at least one side: ends with zero take the rest of the balance, but there is nothing to take it from.'),
    negflow: L('Кінцю з нульовою витратою нічого не лишається: задані на його стороні витрати більші за баланс.', 'Nothing is left for the end with zero flow: the flows set on its side exceed the balance.'),
    over: L('Канальні вентилятори дають більше тиску, ніж бере мережа: головному вентилятору нічого не лишається. Зменште їхній тиск.', 'The duct fans give more pressure than the network takes: nothing is left for the main fan. Reduce their pressure.'),
    series: L('Ряд діаметрів або сторін порожній, або жодна висота не вкладається в обмеження.', 'The row of diameters or sides is empty, or no height fits the limit.'),
  }; return E[r1.err] ?? r1.err;
}
function warnText(w: Result['warns'][number]): string {
  const v = w.v ?? {}, n = v.n;
  switch (w.k) {
    case 'diff': return L(`Витрати сторін різні: нагнітання ${v.a}, всмоктування ${v.b} м³/год. Вентилятор узято за більшою; поставте на одному кінці 0, щоб він узяв решту.`, `The sides carry different flows: discharge ${v.a}, suction ${v.b} m³/h. The fan takes the larger one; set one end to 0 to let it take the rest.`);
    case 'fast': return L(`Ділянка ${n}: швидкість ${String(v.v).replace('.', ',')} м/с більша за допустиму.`, `Section ${n}: velocity ${v.v} m/s is above the limit.`);
    case 'flat': return L(`Ділянка ${n}: канал надто плаский.`, `Section ${n}: the duct is too flat.`);
    case 'condO': return L(`Ділянка ${n}: конденсат зовні, потрібна ізоляція.`, `Section ${n}: condensation outside, insulation is needed.`);
    case 'condI': return L(`Ділянка ${n}: конденсат усередині каналу.`, `Section ${n}: condensation inside the duct.`);
    case 'shut': return L(`Ділянка ${n}: заслінка майже закрита (${v.a}°), вона шумітиме. Зменште переріз або ввімкніть ув’язку перерізами.`, `Section ${n}: the damper is almost shut (${v.a}°) and will be noisy. Make the duct smaller or turn on balancing by sizes.`);
    case 'long': return L(`Ділянка ${n}: компоненти довші за відрізок, на якому стоять.`, `Section ${n}: the components are longer than the part they stand on.`);
    case 'weak': return L(`Ділянка ${n}: канальний вентилятор за такої витрати вже не дає тиску.`, `Section ${n}: the duct fan gives no pressure at this flow.`);
    case 'nodamp': return L(`Гілка без регулювання отримає зайве повітря: ${v.p} Па нікому погасити.`, `A branch without balancing will take too much air: nothing takes up ${v.p} Pa.`);
  } return w.k;
}

// ---------------------------------------------------------------- rail
const opt = (v: string, t: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
function itemHtml(i: Item): string {
  const s = st.p.sys; if ('when' in i && i.when && !i.when(s)) return '';
  if ('html' in i) return i.html();
  if ('text' in i) return `<div class="lpbox"><label class="sl" for="x-${i.text}">${i.label()}</label><textarea id="x-${i.text}" data-text="${i.text}" rows="2" spellcheck="false">${esc(s[i.text])}</textarea></div>`;
  if ('pick' in i) {
    const cur = String(s[i.pick]);
    if (i.list) return `<div class="fld two"><label for="p-${i.pick}">${i.label!()}</label><select id="p-${i.pick}" data-list="${i.pick}">${i.opts.map(([v, t]) => opt(v, t(), cur)).join('')}</select></div>`;
    return `<div class="lpbox">${i.label ? `<span class="sl">${i.label()}</span>` : ''}<div class="seg" role="group">${i.opts.map(([v, t]) => `<button type="button" data-seg="${i.pick}" data-val="${v}" aria-pressed="${cur === v}">${t()}</button>`).join('')}</div></div>`;
  }
  return `<div class="fld"><label for="f-${i.k}">${i.label()}</label><input type="number" id="f-${i.k}" data-k="${i.k}" min="${i.min}" max="${i.max}" step="${i.step}" value="${s[i.k]}"><span class="un">${i.unit()}</span></div>`;
}
const EX: [ExampleId, () => string][] = [['both', () => L('Приплив і витяжка', 'Supply and exhaust')], ['office', () => L('Приплив, офіс', 'Office supply')], ['exhaust', () => L('Витяжка', 'Exhaust')], ['flat', () => L('Квартира', 'Flat')], ['unit', () => L('З рекуперацією', 'Heat recovery')], ['empty', () => L('Порожня', 'Empty')]];
function rail(): string {
  return `<div class="sysbox"><label class="sysh" for="pname">${L('Система', 'System')}</label><input type="text" id="pname" class="txt" maxlength="80" value="${esc(st.p.name).replace(/"/g, '&quot;')}"><span class="sl">${L('Почати з прикладу', 'Start from an example')}</span><div class="seg grid2" role="group">${EX.map(([k, t]) => `<button type="button" data-ex="${k}">${t()}</button>`).join('')}</div></div>`
    + GROUPS.map(g => `<details class="grp" data-g="${g.id}"${st.open[g.id] === false ? '' : ' open'}><summary><span>${g.name()}</span></summary><div class="grp-in">${g.items.map(itemHtml).join('')}</div></details>`).join('');
}
function rebuild(): void { const y = $('rail').scrollTop; $('rail-in').innerHTML = rail(); $('rail').scrollTop = y; }

// ---------------------------------------------------------------- shell
const tabName = (t: Tab) => ({ scheme: L('Схема', 'Scheme'), secs: L('Ділянки', 'Sections'), bal: L('Ув’язка', 'Balancing'), fan: L('Вентилятор', 'Fan'), press: L('Тиск', 'Pressure'), heat: L('Тепло', 'Heat'), spec: L('Специфікація', 'Quantities'), meth: L('Методика', 'Method') })[t];
function shell(): void {
  $('app').innerHTML = `<header class="bar"><div class="brand"><strong>Duct Calculation tool</strong><span class="sub">${L('розрахунок мереж повітроводів', 'calculation of air duct networks')}</span><span class="ver">v${__APP_VERSION__}</span></div>`
    + `<button type="button" class="more" id="btn-more" aria-expanded="false" aria-controls="menu" aria-label="${L('Меню', 'Menu')}">⋯</button>`
    + `<nav class="menu" id="menu"><button type="button" id="btn-save" title="${L('Записати проєкт у файл JSON', 'Write the project to a JSON file')}">${L('Зберегти', 'Save')}</button><button type="button" id="btn-open">${L('Відкрити', 'Open')}</button><button type="button" id="btn-xlsx">Excel</button><button type="button" id="btn-dxf" title="${L('Тривимірна схема для AutoCAD та інших програм', 'Scheme in space for AutoCAD and other programs')}">DXF</button><button type="button" id="btn-print">${L('Друк / PDF', 'Print / PDF')}</button><input type="file" id="file" accept=".json,application/json" hidden>`
    + `<div class="seg lang" role="group" aria-label="Language"><button type="button" data-lang="uk" aria-pressed="${st.lang === 'uk'}">UK</button><button type="button" data-lang="en" aria-pressed="${st.lang === 'en'}">EN</button></div>`
    + '<div class="seg lang theme" role="group">' + (['auto', 'light', 'dark'] as Theme[]).map(v => { const n = { auto: L('Тема системи', 'System theme'), light: L('Світла тема', 'Light theme'), dark: L('Темна тема', 'Dark theme') }[v]; return `<button type="button" data-theme-set="${v}" title="${n}" aria-label="${n}" aria-pressed="${st.theme === v}">${{ auto: '◐', light: '☀', dark: '☾' }[v]}</button>`; }).join('') + '</div></nav></header>'
    + `<div class="work"><aside class="rail" id="rail" aria-label="${L('Параметри', 'Parameters')}"><div class="rhead"><b>${L('Параметри', 'Parameters')}</b><button type="button" class="rclose" id="btn-rclose">${L('Готово', 'Done')}</button></div><div class="rail-in" id="rail-in">${rail()}</div></aside>`
    + `<div class="rback" id="rback"></div><main class="main" id="main"><div class="mbar"><button type="button" class="mpar" id="btn-rail" aria-controls="rail" aria-expanded="false">☰ ${L('Параметри', 'Parameters')}</button><span class="mst" id="m-st"></span></div>`
    + `<div class="nets" id="nets"></div><section class="kpis" id="kpis"></section><div class="status" id="status" role="status"></div>`
    + `<div class="tabs" role="tablist">${TABS.map(k => `<button type="button" role="tab" data-tab="${k}" aria-selected="${st.tab === k}">${tabName(k)}</button>`).join('')}<span class="undo"><button type="button" id="btn-undo" title="${L('Скасувати', 'Undo')} (Ctrl+Z)" aria-label="${L('Скасувати', 'Undo')}">↶</button><button type="button" id="btn-redo" title="${L('Повернути', 'Redo')} (Ctrl+Y)" aria-label="${L('Повернути', 'Redo')}">↷</button></span></div><section class="pane" id="pane" role="tabpanel"></section></main></div>`;
}
function applyTheme(): void { const e = document.documentElement; if (st.theme === 'auto') e.removeAttribute('data-theme'); else e.setAttribute('data-theme', st.theme); }
function kpis(): void {
  const ok = !r.err, d = '—', c = (k: string, v: string, u = '', sub = '', lead = false) => `<div class="kpi${lead ? ' lead' : ''}"><span class="kl" title="${esc(k)}">${k}</span><span class="kv">${ok ? v : d}${ok && u ? ` <small>${u}</small>` : ''}</span><span class="ks">${ok ? sub : ''}</span></div>`, Pa = L('Па', 'Pa');
  const fast = ok ? r.pieces.reduce((a, p) => (p.v > a.v ? p : a)) : null;
  $('kpis').innerHTML = c(L('Витрата', 'Flow'), num(r.qFan, 0), L('м³/год', 'm³/h'), r.leakD + r.leakS > 0.5 ? L(`витоки ${num(r.leakD + r.leakS, 0)}`, `leakage ${num(r.leakD + r.leakS, 0)}`) : '', true) + c(L('Повний тиск', 'Fan pressure'), num(r.pFan, 0), Pa, L(`із запасом ${num(st.p.sys.mar, 0)} %`, `margin ${num(st.p.sys.mar, 0)} %`), true)
    + c(L('Нагнітання', 'Discharge'), num(r.pD, 0), Pa) + c(L('Всмоктування', 'Suction'), num(r.pS, 0), Pa) + c(L('Найб. швидкість', 'Top velocity'), num(r.vMax, 1), L('м/с', 'm/s'), fast ? L(`ділянка ${r.secOf.get(fast.n.id)!.no}`, `section ${r.secOf.get(fast.n.id)!.no}`) : '')
    + c(L('Нев’язка', 'Imbalance'), num(r.imbalance, 0), '%', r.dampers.length ? `${st.p.sys.bal === 'orifice' ? L('діафрагм', 'orifices') : L('заслінок', 'dampers')}: ${r.dampers.length}` : '') + c(L('Потужність', 'Power'), num(r.power + r.pParts, 0), L('Вт', 'W'), `SFP ${r.sfpClass}`) + c(L('Площа металу', 'Duct surface'), num(r.area, 1), L('м²', 'm²'), `${num(r.pieces.reduce((a, p) => a + p.Lf, 0), 1)} ${L('м', 'm')}`);
}
/** switch between the supply and the exhaust network */
function netBar(): void {
  const e = $('nets'), t = st.p.twin; e.hidden = !t; if (!t || !r2) { e.innerHTML = ''; return; }
  const both: [Net, Result, boolean][] = st.p.role === 'sup' ? [[st.p, r, true], [t, r2, false]] : [[t, r2, false], [st.p, r, true]], [A, B] = both.map(x => x[1]), k = !A.err && !B.err ? (A.qFan - B.qFan) / Math.max(A.qFan, B.qFan) * 100 : NaN;
  e.innerHTML = `<div class="seg" role="group" aria-label="${L('Мережа', 'Network')}">${both.map(([n, x, on]) => `<button type="button" data-net="${on ? 0 : 1}" aria-pressed="${on}"><b>${netName(n.role)}</b> ${x.err ? '!' : `<small>${num(x.qFan, 0)} ${L('м³/год', 'm³/h')}, ${num(x.pFan, 0)} ${L('Па', 'Pa')}</small>`}</button>`).join('')}</div>`
    + (Number.isFinite(k) ? `<span class="ro">${Math.abs(k) < 0.5 ? L('витрати рівні', 'equal flows') : k > 0 ? L(`приплив більший на ${num(k, 0)} %`, `supply larger by ${num(k, 0)} %`) : L(`витяжка більша на ${num(-k, 0)} %`, `exhaust larger by ${num(-k, 0)} %`)}${pair ? L(`, рекуперація ${num(pair.heat / 1000, 1)} кВт`, `, heat recovery ${num(pair.heat / 1000, 1)} kW`) : ''}</span>` : '');
}
/** opens the other network; the picture stays where it is */
function swap(): void {
  const t = st.p.twin; if (!t) return; const { sys, nodes, role, at, name } = st.p; st.p = { ...t, name, twin: { sys, nodes, role, at } }; reframe(at);
  sel = 0; selPart = -1; anchor = null; putting = ''; endSel = 0; typed = ''; msg = null; bad.clear(); now = snap(); compute(); save(); rebuild(); all();
}
/** keeps the picture in place when the fan of the open network is not where the former one was */
function reframe(old: Pt): void { const a = st.p.at, d = project({ ...cam, x: 0, y: 0 }, { x: a.x - old.x, y: a.y - old.y, z: a.z - old.z }); cam = { ...cam, x: cam.x + d.x, y: cam.y + d.y }; }
/** the other network in the frame of the open one */
function farOf(n: Net, t: Net | null, x: Result | null): Far | null { if (!t || !x) return null; const d = { x: t.at.x - n.at.x, y: t.at.y - n.at.y, z: t.at.z - n.at.z }; return { nodes: t.nodes.map(k => ({ ...k, x: k.x + d.x, y: k.y + d.y, z: k.z + d.z })), r: x, o: d, role: t.role }; }
const extent = (n: Net, f: Far | null): Pt[] => [...n.nodes, ...(f ? [f.o, ...f.nodes] : [])];
const view = (w: number, h: number, az: number, el: number): Cam => fit(extent(st.p, farOf(st.p, st.p.twin, r2)), w, h, az, el);
const iceText = (pair: PairRes) => L(`Рекуператор: пластини охолоджуються до ${num(pair.wall, 0)} °C, конденсат замерзає. Потрібен захист від обмерзання, наприклад нагрів припливу до ${num(pair.safe, 0)} °C перед рекуператором.`, `Heat recovery: the plates cool down to ${num(pair.wall, 0)} °C and the condensate freezes. Frost protection is needed, for example preheating of the supply air to ${num(pair.safe, 0)} °C before the unit.`);
function status(): void {
  const el = $('status'), m = $('m-st'), e = errText(), w = r.err ? [] : r.warns, t = st.p.twin && r2 ? r2 : null, tn = t ? netName(st.p.twin!.role) : '', far: [string, number][] = !t || e ? [] : t.err ? [[`${tn}: ${errText(t)}`, 0]] : t.warns.map((x): [string, number] => [`${tn}: ${warnText(x)}`, x.id ?? 0]), ice = pair?.ice && !e ? [iceText(pair)] : [], count = w.length + far.length + ice.length, cls = e ? 'err' : msg ? msg.cls : count ? 'warn' : 'ok';
  const head = e || msg?.txt || (count ? L('Розраховано, є зауваження', 'Calculated, with remarks') : L('Розраховано', 'Calculated'));
  el.className = 'status ' + cls; m.className = 'mst ' + cls; m.textContent = e ? '!' : '✓';
  el.innerHTML = `<div class="sth"><span>${esc(head)}</span></div>` + (count && !e ? `<ul class="stl">${ice.map(x => `<li>${esc(x)}</li>`).join('')}${w.slice(0, 12).map(x => `<li>${x.id ? `<button type="button" class="link" data-pick="${x.id}">${esc(warnText(x))}</button>` : esc(warnText(x))}</li>`).join('')}${far.slice(0, 6).map(([x, id]) => `<li><button type="button" class="link" data-net="1" data-pick="${id}">${esc(x)}</button></li>`).join('')}</ul>` : '');
}
const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
function rgb(v: string): [number, number, number] { const c = document.createElement('canvas').getContext('2d')!; c.fillStyle = css(v) || '#888'; const h = c.fillStyle as string; return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]; }
const paint = (): Paint => ({ ink: rgb('--ink'), panel: rgb('--panel'), D: rgb('--lp'), S: rgb('--wat'), X: rgb('--exh'), E: rgb('--ext'), hot: rgb('--hp'), quiet: rgb('--iso') });

// ---------------------------------------------------------------- scheme
function pane(): void {
  const p = $('pane'), narrow = window.innerWidth < 700; plotSize.w = narrow ? 380 : 900; plotSize.h = narrow ? 320 : 420;
  p.className = 'pane t-' + st.tab;
  if (st.tab === 'scheme') { schemeTab(p); return; }
  if (st.tab === 'meth') { p.innerHTML = methTab(); return; }
  if (r.err) { p.innerHTML = `<p class="empty">${esc(errText())}</p>`; return; }
  const c = ctx(); p.innerHTML = st.tab === 'secs' ? secTab(c) : st.tab === 'bal' ? balTab(c, live()) : st.tab === 'fan' ? fanTab(c, live()) : st.tab === 'press' ? pressTab(c) : st.tab === 'heat' ? heatTab(c) : specTab(c);
}
const VN: Record<string, () => string> = { iso: () => L('Аксонометрія', 'Axonometry'), plan: () => L('План', 'Plan'), front: () => L('Спереду', 'Front'), side: () => L('Збоку', 'Side') };
function schemeTab(p: HTMLElement): void {
  const old = document.getElementById('panel')?.scrollTop ?? 0;
  p.innerHTML = `<div class="zbar"><button type="button" id="btn-draw" class="pri" aria-pressed="${drawing}">✎ ${L('Малювати', 'Draw')}</button><span class="seg" role="group">${Object.keys(VIEWS).map(k => `<button type="button" data-view="${k}" aria-pressed="${st.view === k}">${VN[k]()}</button>`).join('')}</span><button type="button" id="btn-left" title="${L('Повернути ліворуч', 'Turn left')}" aria-label="${L('Повернути ліворуч', 'Turn left')}">⟲</button><button type="button" id="btn-right" title="${L('Повернути праворуч', 'Turn right')}" aria-label="${L('Повернути праворуч', 'Turn right')}">⟳</button><button type="button" id="btn-minus" aria-label="${L('Віддалити', 'Zoom out')}">−</button><button type="button" id="btn-plus" aria-label="${L('Наблизити', 'Zoom in')}">+</button><button type="button" id="btn-fit">${L('Уся схема', 'Fit')}</button><label class="inl"><select id="put-sel" class="pri" aria-label="${L('Поставити компонент', 'Place a component')}"><option value="">${L('+ Компонент', '+ Component')}</option>${kindOpts(putting)}</select></label>${st.p.twin ? '' : `<button type="button" id="btn-twin">+ ${st.p.role === 'sup' ? L('Витяжна мережа', 'Exhaust network') : L('Припливна мережа', 'Supply network')}</button>`}`
    + '</div>'
    + `<div class="split"><div class="board${drawing || putting ? ' drawing' : ''}" id="board"><svg id="net" class="net"></svg>${drawing ? `<div class="dopt"><label class="inl">${L('Довжина, м', 'Length, m')} <input type="text" inputmode="decimal" id="dl" size="6" value="${typed}" placeholder="${L('мишею', 'by mouse')}"></label><label class="inl">${L('Крок', 'Step')} <select id="stepsel">${[0.05, 0.1, 0.25, 0.5, 1].map(v => opt(String(v), num(v, 2).replace(/[.,]?0+$/, ''), String(st.step))).join('')}</select></label>`
      + `<label class="inl">${L('Форма', 'Shape')} <select id="k-sh">${opt('', L('як попередній', 'as before'), kind.sh)}${opt('r', L('круглий', 'round'), kind.sh)}${opt('q', L('прямокутний', 'rectangular'), kind.sh)}</select></label>`
      + `<label class="inl">${L('Матеріал', 'Material')} <select id="k-mat">${opt('', L('як попередній', 'as before'), kind.mat)}${Object.keys(MATS).map(k => opt(k, matName(k), kind.mat)).join('')}</select></label></div>` : ''}<div class="vopt"><label class="inl">${L('Підписи', 'Labels')} <select id="labsel">${([['size', L('переріз', 'size')], ['v', L('швидкість', 'velocity')], ['q', L('витрата', 'flow')], ['dp', L('втрати', 'loss')], ['no', L('немає', 'none')]] as const).map(([k, t]) => opt(k, t, st.label)).join('')}</select></label><label class="inl">${L('Колір', 'Colour')} <select id="colsel">${([['side', L('сторона', 'side')], ['v', L('швидкість', 'velocity')], ['R', L('Па/м', 'Pa/m')], ['crit', L('критичний шлях', 'critical path')]] as const).map(([k, t]) => opt(k, t, st.colour)).join('')}</select></label></div><p class="tipline" id="tipline"></p><div id="colleg"></div></div><aside class="panel" id="panel">${panel()}</aside></div>`;
  $('panel').scrollTop = old; picture();
}
function board(): { w: number; h: number } { const b = $('board').getBoundingClientRect(); return { w: Math.max(200, Math.round(b.width)), h: Math.max(200, Math.round(b.height)) }; }
function refit(): void { const { w, h } = board(); cam = view(w, h, cam.az, cam.el); camOk = true; }
const limits = (s = st.p.sys, x = r) => ({ vMax: Math.max(s.vT, s.vB, s.vE), rMax: s.method === 'pm' ? s.pm : Math.max(1, ...x.pieces.map(p => p.R)) });
function picture(): void {
  const e = document.getElementById('net'); if (!e) return; const { w, h } = board(); if (!camOk) refit(); const m = limits();
  e.setAttribute('viewBox', `0 0 ${w} ${h}`); e.setAttribute('width', String(w)); e.setAttribute('height', String(h));
  e.innerHTML = draw(st.p.nodes, r, cam, w, h, { colour: r.err ? 'side' : st.colour, label: st.label, sel, part: selPart, edit: drawing, role: st.p.role, far: farOf(st.p, st.p.twin, r2), ...m }, paint());
  $('colleg').innerHTML = r.err ? '' : st.colour === 'v' || st.colour === 'R' ? `<span class="ramp"><i></i>0 … ${num(st.colour === 'v' ? m.vMax : m.rMax, 1)} ${st.colour === 'v' ? L('м/с', 'm/s') : L('Па/м', 'Pa/m')}<b></b>${L('вище межі', 'above the limit')}</span>` : st.colour === 'side' ? `<span class="ramp">${st.p.twin || st.p.role === 'sup' ? `<b class="d"></b>${st.p.twin ? L('приплив', 'supply') : L('нагнітання', 'discharge')}<b class="s"></b>${st.p.twin ? L('зовнішнє', 'outdoor') : L('всмоктування', 'suction')}` : ''}${st.p.twin || st.p.role === 'exh' ? `<b class="e"></b>${L('витяжка', 'extract')}<b class="x"></b>${L('викид', 'exhaust')}` : ''}</span>` : `<span class="ramp"><b></b>${L('шлях із найбільшими втратами', 'path with the highest loss')}</span>`;
  tipLine(); ghosted();
}
function tipLine(): void {
  $('tipline').textContent = putting ? L(`Натисніть на повітровід там, де стоятиме ${kindName(putting).toLowerCase()}`, `Click the duct where the ${kindName(putting).toLowerCase()} stands`) : !drawing ? (st.p.nodes.length ? '' : L('Натисніть «Малювати», потім на вентилятор', 'Press "Draw", then the fan')) : anchor === null ? L('Натисніть на вентилятор, кінець або будь-яке місце повітроводу', 'Click the fan, an end or any place on a duct') : L('Ведіть до наступної точки; цифри — точна довжина, Enter — додати, Esc — завершити', 'Lead to the next point; digits set the exact length, Enter adds, Esc ends');
}
function aimed(): { dir: Pt; len: number } | null { if (anchor === null || !mouse) return null; const T = new Tree(st.p.nodes), a = T.at(anchor); return a ? aim(cam, a, mouse, st.step) : null; }
const exact = () => { const v = parseFloat(typed.replace(',', '.')); return v > 0 && v < 1000 ? v : 0; };
function ghosted(): void { const e = document.getElementById('ghost'); if (!e) return; if (!drawing || anchor === null) { e.innerHTML = ''; return; } const T = new Tree(st.p.nodes), g = aimed(); e.innerHTML = ghost(cam, T.at(anchor), g, exact() || (g?.len ?? 0)); }
function place(dir: Pt, len: number, from: number, side?: 'D' | 'S'): number {
  const first = !st.p.nodes.some(n => n.term && n.term.q > 0), id = add(st.p.nodes, from, dir, len, side, first ? { q: 300 } : undefined);
  if (!id) { say('warn', from === 0 && new Tree(st.p.nodes).ch(0).length > 1 ? L('Від вентилятора вже йдуть обидві сторони. Відгалужуйтеся від повітроводу.', 'Both sides of the fan are taken. Branch off from a duct.') : L('Тут уже є повітровід у цьому напрямку.', 'There is a duct in this direction already.')); return 0; }
  sel = id; selPart = -1; return id;
}
/** type of the pieces being drawn; '' = as the duct they continue */
const kind: { sh: '' | 'r' | 'q'; mat: string } = { sh: '', mat: '' };
function commit(): void { const g = aimed(); if (!g || anchor === null) return; const id = place(g.dir, exact() || g.len, anchor); if (!id) return; retype(st.p.nodes, id, kind.sh, kind.mat, st.p.sys); anchor = id; typed = ''; const e = document.getElementById('dl') as HTMLInputElement | null; if (e) e.value = ''; changed(); }

// ---------------------------------------------------------------- panel of the selected element
const nf = (id: string, label: string, v: number | string, u: string, o = '') => `<div class="fld"><label for="${id}">${label}</label><input type="number" id="${id}" value="${v}" ${o}><span class="un">${u}</span></div>`;
const DIRS: [string, Pt, () => string][] = [['→', { x: 1, y: 0, z: 0 }, () => L('праворуч', 'right')], ['←', { x: -1, y: 0, z: 0 }, () => L('ліворуч', 'left')], ['↗', { x: 0, y: 1, z: 0 }, () => L('від себе (на плані вгору)', 'away (up in the plan)')], ['↙', { x: 0, y: -1, z: 0 }, () => L('до себе (на плані вниз)', 'towards you (down in the plan)')], ['⤒', { x: 0, y: 0, z: 1 }, () => L('вгору', 'up')], ['⤓', { x: 0, y: 0, z: -1 }, () => L('вниз', 'down')]];
let addLen = 2;
const pad = (h: string) => `<div class="pad"><span class="sl">${h}</span><div class="fld"><label for="addlen">${L('Довжина', 'Length')}</label><input type="number" id="addlen" min="0.1" max="500" step="0.1" value="${addLen}"><span class="un">${L('м', 'm')}</span></div><div class="seg" role="group">${DIRS.map(([a, , n], i) => `<button type="button" data-dir="${i}" title="${n()}" aria-label="${n()}">${a}</button>`).join('')}</div></div>`;
/** place of the fan against the other network */
function twinPanel(): string {
  const t = st.p.twin; if (!t) return ''; const a = st.p.at, o = t.at, v = (k: keyof Pt) => +(a[k] - o[k]).toFixed(2), M = L('м', 'm'), lim = 'min="-500" max="500" step="0.1"';
  return `<div class="sub"><h4>${t.role === 'sup' ? L('Місце відносно вентилятора припливу', 'Place against the supply fan') : L('Місце відносно вентилятора витяжки', 'Place against the exhaust fan')}</h4>${nf('a-x', L('праворуч', 'to the right'), v('x'), M, lim)}${nf('a-y', L('від себе', 'away'), v('y'), M, lim)}${nf('a-z', L('вище', 'above'), v('z'), M, lim)}${pair ? `<button type="button" class="link" id="btn-beside">${L('Поставити рекуператори поруч', 'Put the heat recovery units side by side')}</button>` : ''}</div>`
    + `<button type="button" class="del" id="btn-untwin">${st.p.role === 'sup' ? L('Видалити припливну мережу', 'Delete the supply network') : L('Видалити витяжну мережу', 'Delete the exhaust network')}</button>`;
}
function panel(): string {
  const T = new Tree(st.p.nodes), n = T.by.get(sel), kv = (a: string, b: string) => `<div><dt>${a}</dt><dd>${b}</dd></div>`, Pa = L('Па', 'Pa');
  if (!n) {
    const free = !T.root('D') || !T.root('S'), nx = !T.root('D') ? L('нагнітання', 'discharge') : L('всмоктування', 'suction');
    return `<h3>${L('Вентилятор', 'Fan')}</h3><p class="ro">${L('Натисніть на повітровід, щоб змінити його.', 'Click a duct to change it.')}</p>` + (r.err ? '' : `<dl class="kvl">${kv(L('Витрата', 'Flow'), `${num(r.qFan, 0)} ${L('м³/год', 'm³/h')}`)}${kv(L('Повний тиск', 'Total pressure'), `${num(r.pFan, 0)} ${Pa}`)}</dl>`) + (free ? pad(L(`Почати ${nx}`, `Start the ${nx} side`)) : '') + twinPanel();
  }
  const p = r.err ? null : r.by.get(n.id)!, sec = r.secOf.get(n.id), leaf = !T.ch(n.id).length, inl = T.ch(n.up), s = st.p.sys, sh = n.sh === 'auto' ? s.shape : n.sh, dm = p?.dims, up = T.by.get(n.up);
  const bent = !!up && inl.length === 1 && (p ? p.fit === 'bend' : false);
  let h = `<h3>${sec ? L(`Ділянка ${sec.no}`, `Section ${sec.no}`) : L('Повітровід', 'Duct')}${sec && sec.pieces.length > 1 ? `<small> · ${L('відрізок', 'part')} ${sec.pieces.findIndex(q => q.n.id === n.id) + 1} ${L('з', 'of')} ${sec.pieces.length}</small>` : ''}</h3>`;
  if (p) h += `<dl class="kvl">${kv('Q', `${num(p.q, 0)} ${L('м³/год', 'm³/h')}`)}${kv('v', `${num(p.v, 2)} ${L('м/с', 'm/s')}`)}${kv('R', `${num(p.R, 2)} ${L('Па/м', 'Pa/m')}`)}${kv(L('Втрати відрізка', 'Loss of this part'), `${num(p.dp, 1)} ${Pa}`)}</dl>`;
  // an open component stands first, otherwise the list comes after the duct itself
  const comps = `<div class="sub"><h4>${L('Компоненти', 'Components')}</h4>${cards(n.items, selPart, T.len(n), i => r.parts.find(x => x.n.id === n.id && x.i === i), st.p.twin ? { role: st.p.twin.role, pair } : null)}<select id="it-add" aria-label="${L('Додати компонент', 'Add a component')}"><option value="">${L('+ додати компонент', '+ add a component')}</option>${kindOpts('')}</select></div>`;
  if (selPart >= 0) h += comps;
  if (leaf && n.term) {
    const e = n.term; h += `<div class="sub"><h4>${n.side === 'D' ? L('Випуск', 'Outlet') : L('Забір', 'Inlet')}</h4><input type="text" class="txt" id="t-name" maxlength="60" placeholder="${esc(endName({ r }, n))}" aria-label="${L('Назва', 'Name')}" value="${esc(e.name).replace(/"/g, '&quot;')}">${nf('t-q', L('Витрата (0 — решта балансу)', 'Flow (0 = rest of the balance)'), e.q, L('м³/год', 'm³/h'), 'min="0" max="500000" step="10"')}`
      + `<div class="fld two"><label for="t-kind">${L('Втрати', 'Loss')}</label><select id="t-kind">${opt('dp', L('у паскалях', 'in pascals'), e.kind)}${opt('z', L('коефіцієнт ζ', 'coefficient ζ'), e.kind)}${opt('open', L('відкритий торець, ζ 1', 'open end, ζ 1'), e.kind)}</select></div>${e.kind === 'open' ? '' : nf('t-v', e.kind === 'dp' ? L('за цієї витрати', 'at this flow') : 'ζ', e.v, e.kind === 'dp' ? Pa : '', 'min="0" max="5000" step="1"')}<button type="button" class="link" id="t-all">${L('Такі втрати всім кінцям цієї сторони', 'Give this loss to all ends of the side')}</button></div>`;
  }
  h += `<div class="sub"><h4>${L('Переріз ділянки', 'Size of the section')}</h4><div class="seg" role="group">${([['auto', L('Як у системі', 'As system')], ['r', L('Круглий', 'Round')], ['q', L('Прямокут.', 'Rect.')]] as const).map(([k, t]) => `<button type="button" data-sh="${k}" aria-pressed="${n.sh === k}">${t}</button>`).join('')}</div><label class="chk"><input type="checkbox" id="c-auto"${n.lock ? '' : ' checked'}> ${L('підбирати автоматично', 'size automatically')}${!n.lock && dm ? `: <b>${sizeText(dm)}</b>` : ''}</label>`
    + (n.lock ? (sh === 'r' ? nf('s-d', L('Діаметр', 'Diameter'), n.d, L('мм', 'mm'), 'min="20" max="5000" step="5" list="dl-d"') : nf('s-w', L('Ширина', 'Width'), n.w, L('мм', 'mm'), 'min="20" max="5000" step="50"') + nf('s-h', L('Висота', 'Height'), n.h, L('мм', 'mm'), 'min="20" max="5000" step="50"')) + `<datalist id="dl-d">${numbers(s.dias).map(v => `<option value="${v}">`).join('')}</datalist>` : '')
    + `<div class="fld two"><label for="s-mat">${L('Матеріал', 'Material')}</label><select id="s-mat">${opt('sys', `${L('як у системі', 'as system')} (${matName(s.mat).toLowerCase()})`, n.mat)}${Object.keys(MATS).map(k => opt(k, matName(k), n.mat)).join('')}</select></div><div class="fld two"><label for="s-zone">${L('Навколо', 'Around')}</label><select id="s-zone">${opt('a', L('приміщення', 'indoors'), n.zone)}${opt('b', L('зовні', 'outdoors'), n.zone)}</select></div>${nf('s-ins', L('Ізоляція', 'Insulation'), n.ins < 0 ? '' : n.ins, L('мм', 'mm'), `min="0" max="300" step="5" placeholder="${s.ins}"`)}</div>`;
  h += `<div class="sub"><h4>${L('Відрізок', 'This part')}</h4>${nf('s-len', L('Довжина', 'Length'), +T.len(n).toFixed(3), L('м', 'm'), 'min="0.05" max="1000" step="0.1"')}`;
  if (p?.fit) {
    const nm = { bend: L(`Відвід ${Math.round(p.deg)}°`, `Bend ${Math.round(p.deg)}°`), tran: L('Перехід', 'Transition'), run: L('Трійник, прохід', 'Tee, straight run'), branch: L(`Трійник, відгалуження ${Math.round(p.deg)}°`, `Tee, branch at ${Math.round(p.deg)}°`), split: L('Розгалуження без проходу', 'Split without a straight run'), '': '' }[p.fit];
    h += `<p class="ro">${nm}${p.trans && p.fit !== 'tran' ? L(' з переходом', ' with a transition') : ''}: ζ ${num(p.zE, 2)}, ${num(p.dpE, 1)} ${Pa}</p>`;
    if (bent) h += `<div class="seg" role="group">${([['r', L('плавний', 'smooth')], ['m', L('гострий', 'mitred')], ['v', L('з лопатками', 'vanes')]] as const).map(([k, t]) => `<button type="button" data-bend="${k}" aria-pressed="${n.bend === k}">${t}</button>`).join('')}</div>${n.bend === 'r' ? nf('s-rd', 'R/D (R/b)', n.rd, '', 'min="0.5" max="20" step="0.25"') : ''}`;
    h += nf('s-zo', L('ζ вручну', 'ζ by hand'), n.zo ?? '', '', `min="-10" max="1000" step="0.05" placeholder="${L('авто', 'auto')}"`);
  }
  if (up && inl.length > 1) h += `<label class="chk"><input type="checkbox" id="c-damp"${n.nodamp ? '' : ' checked'}> ${L('можна поставити регулювання', 'balancing may be placed here')}</label>`;
  if (up && inl.length === 1) h += `<label class="chk"><input type="checkbox" id="c-brk"${n.brk ? ' checked' : ''}> ${L('звідси інший переріз', 'another size from here on')}</label>`;
  h += '</div>' + (selPart < 0 ? comps : '');
  return h + pad(leaf ? L('Продовжити звідси', 'Go on from here') : L('Відгалузити від кінця відрізка', 'Branch off at the end of this part')) + `<button type="button" class="del" id="btn-del">${leaf ? L('Видалити відрізок', 'Delete this part') : L('Видалити разом з усім далі', 'Delete with everything beyond')}</button>`;
}
/** puts a component on a piece; a duct fan gets the flow of the duct as its rated flow */
function putPart(n: Node, k: string, at: number): void { const p = r.err ? undefined : r.by.get(n.id); const e = part(k, { at: Math.max(0, Math.min(1, at)) });
  // a new duct fan starts at the flow of its duct and at no more than half of the network's pressure
  if (e.k === 'fan' && p) { e.qn = Math.round(p.q / 10) * 10; e.v = Math.min(e.v, Math.max(5, Math.round(r.pNet / 10) * 5)); }
  n.items.push(e); sel = n.id; selPart = n.items.length - 1; changed(); }
/** middle of the longest free stretch of a piece */
function gapOf(n: Node): number { const v = [0, ...n.items.map(e => e.at).sort((a, b) => a - b), 1]; let k = 1; for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] > v[k] - v[k - 1] + 1e-9) k = i; return (v[k] + v[k - 1]) / 2; }
function choose(id: number, show = false, part = -1): void { sel = id; selPart = part; if (show && st.tab !== 'scheme') { st.tab = 'scheme'; tabMarks(); save(); pane(); return; } if (st.tab === 'scheme') { $('panel').innerHTML = panel(); $('panel').scrollTop = 0; picture(); } }

// ---------------------------------------------------------------- files
const fileName = (e: string) => (st.p.name.replace(/[\\/:*?"<>|,]+/g, ' ').trim().replace(/\s+/g, '-') || 'duct') + '.' + e;
async function give(ext: string, data: Uint8Array | string, mime: string): Promise<void> { const x = await saveFile(fileName(ext), typeof data === 'string' ? new TextEncoder().encode(data) : data, mime); if (x === 'unavailable') say('warn', L('Тут файли зберегти не можна.', 'Files cannot be saved here.')); }
function report(): void {
  if (r.err) { say('err', errText()); return; }
  let e = document.getElementById('print'); if (!e) { e = document.createElement('div'); e.id = 'print'; document.body.appendChild(e); }
  const list = ctx().all.filter(x => !x.r.err), two = list.length > 1, w = 1000, h = two ? 500 : 560, v = VIEWS[st.view] ?? VIEWS.iso, dark = document.documentElement.getAttribute('data-theme');
  document.documentElement.setAttribute('data-theme', 'light'); plotSize.w = 900; plotSize.h = 380;
  const part = (c: Ctx): string => {
    const x = c.r, mine = x === r, n: Net = mine ? st.p : st.p.twin!, o = mine ? st.p.twin : st.p, R = mine ? live() : farLive(c), far = farOf(n, o, o && (mine ? r2 : r)), s = c.sys;
    const pic = draw(n.nodes, x, fit(extent(n, far), w, h, cam.az ?? v[0], cam.el ?? v[1]), w, h, { colour: 'side', label: st.label === 'no' ? 'size' : st.label, sel: -1, part: -1, edit: false, role: n.role, far, ...limits(s, x) }, paint());
    return (two ? `<h2${c === list[0] ? ' class="first"' : ''}>${n.role === 'sup' ? L('Припливна мережа', 'Supply network') : L('Витяжна мережа', 'Exhaust network')}</h2>` : '') + `<p>${L('Витрата', 'Flow')} <b>${num(x.qFan, 0)} ${L('м³/год', 'm³/h')}</b> · ${L('повний тиск вентилятора', 'fan total pressure')} <b>${num(x.pFan, 0)} ${L('Па', 'Pa')}</b> · ${L('потужність', 'power')} ${num(x.power + x.pParts, 0)} ${L('Вт', 'W')} · SFP ${x.sfpClass} · ${L('повітря', 'air')} ${num(x.tOut, 0)} / ${num(s.tS, 0)} °C · ${matName(s.mat).toLowerCase()} · ${L('клас щільності', 'tightness class')} ${s.leak === 'no' ? '—' : s.leak}</p><svg class="net" viewBox="0 0 ${w} ${h}">${pic}</svg>`
      + x.warns.map(k => `<p class="foot conf">${esc(warnText(k))}</p>`).join('') + secTab(c) + balTab(c, R) + fanTab(c, R, false) + pressTab({ ...c, end: 0 }, false) + (c.pair || x.pieces.some(p => p.ins || p.cond) ? heatTab(c === list[0] ? c : { ...c, pair: null }) : '');
  };
  e.innerHTML = `<h1>${esc(st.p.name || L('Мережа повітроводів', 'Duct network'))}</h1><p>${new Date().toLocaleDateString(st.lang === 'uk' ? 'uk-UA' : 'en-GB')} · Duct Calculation tool ${__APP_VERSION__}</p>` + (pair?.ice ? `<p class="foot conf">${esc(iceText(pair))}</p>` : '') + list.map(part).join('') + specTab(list[0]);
  const done = () => { if (dark) document.documentElement.setAttribute('data-theme', dark); else document.documentElement.removeAttribute('data-theme'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); window.print(); if (!('onafterprint' in window)) done();
}

// ---------------------------------------------------------------- events
function all(): void { kpis(); netBar(); status(); pane(); undoMarks(); }
function tabMarks(): void { document.querySelectorAll<HTMLElement>('.tabs [data-tab]').forEach(x => x.setAttribute('aria-selected', String(x.dataset.tab === st.tab))); }
function railOpen(on: boolean): void { document.body.classList.toggle('rail-on', on); $('btn-rail').setAttribute('aria-expanded', String(on)); }
function menuOpen(on: boolean): void { $('menu').classList.toggle('open', on); $('btn-more').setAttribute('aria-expanded', String(on)); }
function turn(d: number): void { cam.az = ((cam.az + d + 540) % 360) - 180; if (st.view !== 'plan') st.view = ''; refit(); pane(); }
function zoom(k: number, x?: number, y?: number): void { const { w, h } = board(), s = Math.max(1, Math.min(600, cam.s * k)), f = s / cam.s, cx = x ?? w / 2, cy = y ?? h / 2; cam = { ...cam, s, x: cx + (cam.x - cx) * f, y: cy + (cam.y - cy) * f }; picture(); }
function endDraw(): void { if (anchor !== null) { anchor = null; mouse = null; typed = ''; } else drawing = false; pane(); }
function open(p: Project): void { st.p = p; sel = 0; selPart = -1; putting = ''; anchor = null; drawing = !p.nodes.length; if (drawing) anchor = 0; camOk = false; endSel = 0; bad.clear(); changed({ rail: true }); }
const node = () => st.p.nodes.find(n => n.id === sel);
function click(b: HTMLElement): void {
  const d = b.dataset, s = st.p.sys, n = node();
  if (b.closest('#menu')) menuOpen(false);
  switch (b.id) {
    case 'btn-rail': railOpen(true); return; case 'btn-rclose': railOpen(false); return; case 'btn-more': menuOpen(!$('menu').classList.contains('open')); return;
    case 'btn-undo': travel(past, future); return; case 'btn-redo': travel(future, past); return;
    case 'btn-draw': putting = ''; drawing = !drawing; anchor = drawing && !st.p.nodes.length ? 0 : null; typed = ''; msg = null; status(); pane(); return;
    case 'btn-left': turn(-15); return; case 'btn-right': turn(15); return; case 'btn-plus': zoom(1.25); return; case 'btn-minus': zoom(0.8); return; case 'btn-fit': refit(); picture(); return;
    case 'btn-del': if (n) { selPart = -1; remove(st.p.nodes, n.id); sel = st.p.nodes.some(m => m.id === n.up) ? n.up : 0; anchor = null; changed(); } return;
    case 'btn-twin': { const t = mate(st.p, st.p.role === 'sup' ? { room: L('Витяжна решітка', 'Exhaust grille'), out: L('Викид', 'Outlet') } : { room: L('Дифузор', 'Diffuser'), out: L('Зовнішня решітка', 'Outdoor louvre') }); st.p.twin = t; changed(); swap(); refit(); picture(); return; }
    case 'btn-untwin': { const t = st.p.twin, at = st.p.at; if (!t) return; st.p = { ...t, name: st.p.name, twin: null }; reframe(at); sel = 0; selPart = -1; anchor = null; bad.clear(); changed({ rail: true }); return; }
    case 'btn-beside': { const t = st.p.twin, at = t && beside(st.p, t), old = st.p.at; if (at) { st.p.at = { x: +at.x.toFixed(3), y: +at.y.toFixed(3), z: +at.z.toFixed(3) }; reframe(old); changed(); } return; }
    case 't-all': if (n?.term) { for (const m of st.p.nodes) if (m.term && m.side === n.side) { m.term.kind = n.term.kind; m.term.v = n.term.v; } changed(); } return;
    case 'btn-addpt': { const l = s.pts[s.pts.length - 1]; s.pts.push({ q: Math.round((l?.q ?? 0) * 1.2) + 100, p: Math.round((l?.p ?? 100) * 0.7) }); changed(); return; }
    case 'btn-save': void give('json', JSON.stringify({ tool: 'Duct Calculation tool', version: __APP_VERSION__, ...st.p }, null, 1), 'application/json'); return;
    case 'btn-open': ($('file') as HTMLInputElement).click(); return;
    case 'btn-xlsx': if (r.err) say('err', errText()); else void give('xlsx', buildXlsx(sheets(ctx().all.filter(x => !x.r.err).map(c => ({ c, R: c.r === r ? live() : farLive(c) })))), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); return;
    case 'btn-dxf': if (r.err) say('err', errText()); else void give('dxf', dxf(ctx().all.filter(x => !x.r.err).map(c => { const n = c.r === r ? st.p : st.p.twin!; return { nodes: n.nodes.map(k => ({ ...k, x: k.x + n.at.x, y: k.y + n.at.y, z: k.z + n.at.z })), r: c.r, role: n.role, o: n.at }; })), 'application/dxf'); return;
    case 'btn-print': report(); return;
  }
  if (d.net) { if (+d.net) { const id = d.pick; swap(); if (id) choose(+id, true); } return; }
  if (d.ex) { open(example(d.ex as ExampleId, L)); railOpen(false); if (st.tab !== 'scheme') { st.tab = 'scheme'; tabMarks(); pane(); } }
  else if (d.preset) { [s.vT, s.vB, s.vE] = PRESETS[+d.preset].v; for (const k of ['vT', 'vB', 'vE']) bad.delete(k); changed({ rail: true }); }
  else if (d.seg) { (s as unknown as Record<string, string>)[d.seg] = d.val!; if (d.seg === 'curve' && d.val === 'own' && JSON.stringify(s.pts) === JSON.stringify(SYS.pts) && !r.err) s.pts = [0, 0.5, 1, 1.4].map((x, i) => ({ q: Math.round(r.qFan * x / 10) * 10, p: Math.round(r.pFan * [1.28, 1.3, 1, 0.46][i] / 5) * 5 })); changed({ rail: true }); }
  else if (d.tab) { st.tab = d.tab as Tab; tabMarks(); save(); pane(); }
  else if (d.lang) { st.lang = d.lang as Lang; setLang(st.lang); document.documentElement.lang = st.lang; save(); shell(); all(); }
  else if (d.themeSet) { st.theme = d.themeSet as Theme; applyTheme(); document.querySelectorAll<HTMLElement>('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.themeSet === st.theme))); save(); pane(); }
  else if (d.view) { st.view = d.view; [cam.az, cam.el] = VIEWS[d.view]; refit(); save(); pane(); }
  else if (d.pick) choose(+d.pick, true, d.part ? +d.part : -1);
  else if (d.delpt) { if (s.pts.length > 2) s.pts.splice(+d.delpt, 1); changed(); }
  else if (d.dir) { const from = n ? n.id : 0, was = camOk && st.p.nodes.length > 0; if (place(DIRS[+d.dir][1], addLen, from)) { if (!was) camOk = false; changed(); inView(); } }
  else if (n) {
    if (d.sh) { setRun(st.p.nodes, n.id, { sh: d.sh as Node['sh'] }); changed(); }
    else if (d.bend) { n.bend = d.bend as Node['bend']; changed(); }
    else if (d.cmp) { selPart = selPart === +d.cmp ? -1 : +d.cmp; const t = $('panel').scrollTop; $('panel').innerHTML = panel(); $('panel').scrollTop = t; picture(); }
    else if (d.delit) { n.items.splice(+d.delit, 1); selPart = -1; changed(); }
  }
}
/** keeps the end of the selected piece on the screen */
function inView(): void { const n = node(); if (!n || st.tab !== 'scheme') return; const p = project(cam, n), { w, h } = board(); if (p.x < 20 || p.y < 20 || p.x > w - 20 || p.y > h - 20) { refit(); picture(); } }
function check(el: HTMLInputElement, key: string, lo: number, hi: number, name: string, set: (v: number) => void): boolean {
  const v = parseFloat(el.value.replace(',', '.'));
  if (v >= lo && v <= hi) { bad.delete(key); el.removeAttribute('aria-invalid'); set(v); return true; }
  el.setAttribute('aria-invalid', 'true'); bad.set(key, L(`${name}: допустимо ${num(lo, lo % 1 ? 2 : 0)} … ${num(hi, 0)}`, `${name}: allowed ${num(lo, lo % 1 ? 2 : 0)} … ${num(hi, 0)}`)); status(); return false;
}
function change(el: HTMLInputElement & HTMLSelectElement): void {
  const s = st.p.sys, d = el.dataset, n = node(), run = (o: Parameters<typeof setRun>[2]) => { if (n) setRun(st.p.nodes, n.id, o); }, num1 = (lo: number, hi: number, name: string, set: (v: number) => void) => { const ok = check(el, 'panel', lo, hi, name, set); if (ok) changed(); };
  if (el.id === 'file') { const f = el.files?.[0]; el.value = ''; if (f) void f.text().then(t => { const o = JSON.parse(t) as { nodes?: unknown }; if (!Array.isArray(o?.nodes)) throw new Error('nodes'); open(clean(o)); drawing = false; anchor = null; pane(); }).catch(() => say('err', L('Файл не прочитано: це не проєкт цієї програми або його пошкоджено.', 'The file was not read: it is not a project of this program or it is damaged.'))); return; }
  if (d.k) { const f = FIELD[d.k]; if (check(el, d.k, f.min, f.max, f.label(), v => { (s as unknown as Record<string, number>)[d.k!] = v; })) changed({ rail: ['vT', 'vB', 'vE'].includes(d.k) }); return; }
  if (d.list) { (s as unknown as Record<string, string>)[d.list] = el.value; changed({ rail: d.list === 'tLink' }); return; }
  if (d.text) { const v = numbers(el.value); if (v.length) { s[d.text as 'dias'] = v.join(' '); el.value = v.join(' '); } changed({ keep: false }); return; }
  if (d.pt) { check(el, 'pt', 0, 1e6, L('Крива вентилятора', 'Fan curve'), v => { s.pts[+d.pt!][d.f as 'q' | 'p'] = v; }) && changed(); return; }
  if (el.id === 'pname') { st.p.name = el.value.trim(); changed({ panel: false }); return; }
  if (el.id === 'labsel') { st.label = el.value as Label; save(); picture(); return; } if (el.id === 'colsel') { st.colour = el.value as Colour; save(); picture(); return; }
  if (el.id === 'k-sh' || el.id === 'k-mat') { if (el.id === 'k-sh') kind.sh = el.value as typeof kind.sh; else kind.mat = el.value; el.blur(); return; } if (el.id === 'stepsel') { st.step = +el.value; save(); return; } if (el.id === 'end-sel') { endSel = +el.value; pane(); return; }
  if (el.id === 'put-sel') { putting = el.value; if (putting) { drawing = false; anchor = null; } el.blur(); if (putting && !st.p.nodes.length) { putting = ''; say('warn', L('Спершу намалюйте повітровід.', 'Draw a duct first.')); } pane(); return; }
  if (el.id === 'addlen') { check(el, 'panel', 0.05, 1000, L('Довжина', 'Length'), v => { addLen = v; }); status(); return; }
  if (/^a-[xyz]$/.test(el.id)) { const t = st.p.twin, k = el.id[2] as keyof Pt, old = { ...st.p.at }; if (t) num1(-500, 500, el.labels?.[0]?.textContent ?? '', v => { st.p.at[k] = +(t.at[k] + v).toFixed(3); reframe(old); }); return; }
  if (el.id === 'dl' || !n) return;
  const T = (): Term => n.term!;
  switch (el.id) {
    case 't-name': T().name = el.value.trim(); changed(); break; case 't-q': num1(0, 500000, L('Витрата', 'Flow'), v => { T().q = v; }); break;
    case 't-kind': { const k = el.value as Term['kind']; if (k !== T().kind) { T().kind = k; T().v = k === 'dp' ? 20 : 1; } changed(); break; } case 't-v': num1(0, 5000, L('Втрати', 'Loss'), v => { T().v = v; }); break;
    case 'c-auto': { const p = r.by.get(n.id); run({ lock: !el.checked, ...(p && !el.checked ? { d: p.dims.d, w: p.dims.w, h: p.dims.h } : {}) }); changed(); break; }
    case 's-d': num1(20, 5000, L('Діаметр', 'Diameter'), v => run({ d: v })); break; case 's-w': num1(20, 5000, L('Ширина', 'Width'), v => run({ w: v })); break; case 's-h': num1(20, 5000, L('Висота', 'Height'), v => run({ h: v })); break;
    case 's-mat': run({ mat: el.value }); changed(); break; case 's-zone': run({ zone: el.value as 'a' }); changed(); break;
    case 's-ins': if (el.value === '') { bad.delete('panel'); run({ ins: -1 }); changed(); } else num1(0, 300, L('Ізоляція', 'Insulation'), v => run({ ins: v })); break;
    case 's-len': num1(0.05, 1000, L('Довжина', 'Length'), v => setLen(st.p.nodes, n.id, v)); break; case 's-rd': num1(0.5, 20, 'R/D', v => { n.rd = v; }); break;
    case 's-zo': if (el.value === '') { bad.delete('panel'); n.zo = null; changed(); } else num1(-10, 1000, 'ζ', v => { n.zo = v; }); break;
    case 'c-damp': n.nodamp = !el.checked; changed(); break; case 'c-brk': n.brk = el.checked; changed(); break;
    case 'it-add': if (el.value) putPart(n, el.value, gapOf(n)); break;
    default: if (d.ci) {
      const e = n.items[+d.ci], len = new Tree(st.p.nodes).len(n), set = (k: 'v' | 'qn' | 'eta' | 'tx' | 'len', lo: number, hi: number) => num1(lo, hi, el.labels?.[0]?.textContent ?? k, v => { e[k] = v; });
      switch (d.cf) {
        case 'name': e.name = el.value.trim(); changed(); break;
        case 'mode': if (el.value !== e.mode) { e.mode = el.value as Comp['mode']; e.v = e.mode === 'dp' ? 20 : e.mode === 'deg' ? 0 : 1; e.qn = 0; } changed(); break;
        case 'v': set('v', 0, e.mode === 'deg' ? 70 : 5000); break; case 'eta': set('eta', e.k === 'fan' ? 1 : 0, 100); break; case 'tx': set('tx', -60, 200); break; case 'len': set('len', 0, 10000); break;
        case 'lk': e.lk = el.value === '1'; changed(); break;
        case 'qn': if (el.value === '') { bad.delete('panel'); e.qn = 0; changed(); } else set('qn', 0, 500000); break;
        case 'at': num1(0, Math.ceil(len * 100) / 100, el.labels?.[0]?.textContent ?? '', v => { e.at = Math.min(1, v / len); }); break;
      }
    }
  }
}
function pointer(): void {
  const at = (e: { clientX: number; clientY: number }): P2 => { const b = $('board').getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }, pts = new Map<number, P2>();
  let start: P2 | null = null, cam0 = cam, moved = false, gap = 0, orbit = false, hit = -1, grip = -1, other = false;
  /** piece of the open network within reach of the pointer, -1 if none: ends are easy to miss, and the other network may lie over them */
  const nearest = (p: P2): number => {
    const T = new Tree(st.p.nodes); let id = -1, m = 14;
    for (const n of st.p.nodes) { const a = project(cam, T.at(n.up)), b = project(cam, n), k = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1))), d = Math.hypot(p.x - a.x - k * (b.x - a.x), p.y - a.y - k * (b.y - a.y)); if (d < m) { m = d; id = n.id; } }
    return id;
  };
  const inside = (e: Event) => !!(e.target as Element).closest?.('#net');
  document.addEventListener('pointerdown', e => {
    if (!inside(e)) return; const p = at(e); pts.set(e.pointerId, p); start = p; cam0 = cam; moved = false; gap = 0; orbit = e.button === 2 || e.altKey; const h = (e.target as Element).closest<SVGElement>('[data-id]'); hit = h ? +h.dataset.id! : -1; grip = h?.dataset.part ? +h.dataset.part : -1; other = !!h?.dataset.net; if (other) grip = -1; if ((drawing || putting) && (other || !h)) hit = nearest(p);
    $('net').setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', e => {
    if (!document.getElementById('board')) return; const p = at(e);
    if (pts.has(e.pointerId) && start) {
      pts.set(e.pointerId, p);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (gap) zoom(d / gap, (a.x + b.x) / 2, (a.y + b.y) / 2); gap = d; moved = true; return; }
      const dx = p.x - start.x, dy = p.y - start.y; if (!moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 9 : 4)) return; moved = true;
      // a component is dragged along its duct
      if (grip >= 0 && !drawing && !putting && !orbit) { const T = new Tree(st.p.nodes), n = T.by.get(hit); if (n) { n.items[grip].at = along(cam, T, n, p, st.step) / T.len(n); if (sel !== hit || selPart !== grip) { sel = hit; selPart = grip; } picture(); } return; }
      if (orbit) { const { w, h } = board(); st.view = ''; cam = view(w, h, cam0.az + dx * 0.4, Math.max(0, Math.min(90, cam0.el + dy * 0.4))); } else cam = { ...cam0, x: cam0.x + dx, y: cam0.y + dy };
      picture(); return;
    }
    if (drawing && inside(e)) { mouse = p; ghosted(); }
  });
  const up = (e: PointerEvent, ok: boolean) => {
    if (!pts.delete(e.pointerId)) return; if (pts.size) { start = null; return; } const was = moved; start = null; if (orbit && was) { pane(); return; } if (was && grip >= 0 && !drawing && !putting) { changed(); return; } if (was || !ok || orbit) return;
    const p = at(e);
    if (putting) { const T = new Tree(st.p.nodes), n = T.by.get(hit); if (n) { const k = putting; putting = ''; putPart(n, k, along(cam, T, n, p, st.step) / T.len(n)); } return; }
    if (!drawing) { if (hit >= 0) { if (other) swap(); choose(hit, false, grip); } return; }
    if (anchor !== null) { mouse = p; const a = project(cam, new Tree(st.p.nodes).at(anchor)); if (Math.hypot(p.x - a.x, p.y - a.y) < 10) return; commit(); return; }
    if (hit < 0) return;
    const T = new Tree(st.p.nodes), n = T.by.get(hit);
    if (!n) anchor = 0; else { const s = along(cam, T, n, p, st.step), L0 = T.len(n), near = 12 / cam.s; anchor = s > L0 - Math.max(near * 0.6, 0.05) ? n.id : s < Math.max(near * 0.6, 0.05) ? n.up || split(st.p.nodes, n.id, st.step) : split(st.p.nodes, n.id, s); }
    sel = anchor; selPart = -1; mouse = null; compute(); pane();
  };
  document.addEventListener('pointerup', e => up(e, true)); document.addEventListener('pointercancel', e => up(e, false));
  document.addEventListener('contextmenu', e => { if (inside(e)) e.preventDefault(); });
  document.addEventListener('wheel', e => { if (!inside(e)) return; e.preventDefault(); const p = at(e); zoom(Math.exp(-e.deltaY * 0.0012), p.x, p.y); }, { passive: false });
}
function bind(): void {
  pointer();
  document.addEventListener('click', e => { const g = e.target as Element; if (g.id === 'rback') { railOpen(false); return; } if (g.closest('#net')) return; const b = g.closest<HTMLElement>('button, [data-pick]'); if (b) click(b); });
  document.addEventListener('change', e => change(e.target as HTMLInputElement & HTMLSelectElement));
  document.addEventListener('input', e => { const el = e.target as HTMLInputElement; if (el.id === 'dl') { typed = el.value; ghosted(); } });
  document.addEventListener('keydown', e => {
    const el = e.target as HTMLElement, field = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName);
    if (e.key === 'Escape') { if (document.body.classList.contains('rail-on') || $('menu').classList.contains('open')) { railOpen(false); menuOpen(false); } else if (putting) { putting = ''; pane(); } else if (st.tab === 'scheme' && drawing) { el.blur(); endDraw(); } return; }
    if (el.id === 'dl' && e.key === 'Enter') { e.preventDefault(); typed = (el as HTMLInputElement).value; commit(); document.getElementById('dl')?.focus(); return; }
    if (e.key === 'Enter' && el.dataset?.pick) { click(el); return; }
    if (field) return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) travel(future, past); else travel(past, future); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); travel(future, past); return; }
    if (st.tab !== 'scheme' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (drawing && anchor !== null && /^[0-9.,]$/.test(e.key)) { const i = document.getElementById('dl') as HTMLInputElement; e.preventDefault(); typed = (typed + e.key).replace(',', '.'); i.value = typed; i.focus(); ghosted(); return; }
    if (drawing && e.key === 'Enter') { e.preventDefault(); commit(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { const n = node(); if (n) { e.preventDefault(); if (selPart >= 0 && n.items[selPart]) { n.items.splice(selPart, 1); selPart = -1; changed(); } else $('btn-del').click(); } }
  });
  document.addEventListener('pointerdown', e => { if ($('menu').classList.contains('open') && !(e.target as Element).closest('#menu, #btn-more')) menuOpen(false); });
  document.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.dataset?.g) { st.open[d.dataset.g] = d.open; save(); } }, true);
  let rs = 0; window.addEventListener('resize', () => { clearTimeout(rs); rs = window.setTimeout(() => { if (document.activeElement && /^(INPUT|SELECT)$/.test(document.activeElement.tagName) && window.innerWidth < 900) return; camOk = false; pane(); }, 150); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (st.theme === 'auto') pane(); });
}


load(); setLang(st.lang); document.documentElement.lang = st.lang; applyTheme(); [cam.az, cam.el] = VIEWS[st.view] ?? VIEWS.iso; compute(); now = snap(); shell(); bind(); all();
