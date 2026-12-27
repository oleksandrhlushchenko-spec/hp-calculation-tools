// Contents of the result tabs.
import { type Piece, type Result, type Section, type Sys } from '../core/calc';
import { curveOf, fanP, Plant, type Curve } from '../core/fan';
import { dewPoint } from '../core/loss';
import { Tree, type Node } from '../core/net';
import type { PairRes, Role } from '../core/pair';
import { sizeText, spec, type Row } from '../core/spec';
import type { Cell, Sheet } from './export';
import { L, num } from './i18n';
import { itemName, kindName, partRows } from './parts';
import { esc, plot } from './plot';

/** a network with its results; all = every network of the project, the supply first */
export interface Ctx { sys: Sys; nodes: Node[]; r: Result; name: string; end: number; role: Role; all: Ctx[]; pair: PairRes | null }
export const netName = (k: Role) => (k === 'sup' ? L('Приплив', 'Supply') : L('Витяжка', 'Exhaust'));
export const MATS: Record<string, [string, string]> = { steel: ['Оцинкована сталь', 'Galvanized steel'], plastic: ['Пластик, гладкий', 'Plastic, smooth'], flex: ['Гнучкий повітровід', 'Flexible duct'], concrete: ['Бетон', 'Concrete'], brick: ['Цегла', 'Brickwork'] };
export const matName = (k: string) => L(...(MATS[k] ?? MATS.steel));
export function endName(c: { r: Result }, n: Node): string {
  if (n.term?.name) return n.term.name; const same = c.r.ends.filter(e => e.side === n.side); return `${n.side === 'D' ? L('Випуск', 'Outlet') : L('Забір', 'Inlet')} ${same.findIndex(e => e.n.id === n.id) + 1}`;
}
const m3h = () => L('м³/год', 'm³/h'), Pa = () => L('Па', 'Pa'), m = () => L('м', 'm'), ms = () => L('м/с', 'm/s');
const row = (c: (string | number)[], cls = '', attr = '') => `<tr${cls ? ` class="${cls}"` : ''}${attr}>${c.map((v, i) => (i ? `<td>${v}</td>` : `<th>${v}</th>`)).join('')}</tr>`;
const table = (h: string[], b: string[], cls = '') => `<div class="tw"><table class="tt ${cls}"><thead><tr>${h.map(v => `<th>${v}</th>`).join('')}</tr></thead><tbody>${b.join('')}</tbody></table></div>`;
const sideName = (s: 'D' | 'S') => (s === 'D' ? L('Нагнітання', 'Discharge') : L('Всмоктування', 'Suction'));
const S = (x: Section, f: (p: Piece) => number) => x.pieces.reduce((a, p) => a + f(p), 0);

// ---------------------------------------------------------------- sections
export function secTab(c: Ctx): string {
  const h = ['№', `Q, ${m3h()}`, `l, ${m()}`, L('Переріз, мм', 'Size, mm'), `v, ${ms()}`, `R, ${Pa()}/${m()}`, `R·l, ${Pa()}`, 'Σζ', `Z, ${Pa()}`, L('Елементи, Па', 'Elements, Pa'), `Σ, ${Pa()}`, L('Від вентилятора, Па', 'From the fan, Pa')], b: string[] = [];
  let sd = '';
  for (const x of c.r.secs) {
    const p = x.pieces[0], last = x.pieces[x.pieces.length - 1], z = S(x, q => q.dpE + (q.n.term?.kind !== 'dp' ? q.dpT : 0)) + c.r.parts.filter(q => q.no === x.no && q.e.mode !== 'dp').reduce((a, q) => a + q.dp, 0), el = S(x, q => q.dpI + q.dpT + q.dpD + q.dpE) - z;
    if (p.side !== sd) { sd = p.side; b.push(`<tr class="psec"><th colspan="${h.length}">${sideName(p.side)}</th></tr>`); }
    b.push(row([x.no, num(p.q, 0), num(x.L, 1), sizeText(p.dims), num(p.v, 2), num(p.R, 2), num(S(x, q => q.dpF), 1), num(p.pd > 0 ? z / p.pd : 0, 2), num(z, 1), Math.abs(el) > 0.05 ? num(el, 1) : '—', `<b>${num(S(x, q => q.dp), 1)}</b>`, num(last.cum, 1)], 'pick' + (x.crit ? ' crit' : ''), ` data-pick="${x.head.id}" tabindex="0"`));
  }
  return `<h3>${L('Ділянки мережі', 'Sections of the network')}</h3>` + table(h, b, 'secs')
    + `<p class="foot">${L('Виділено шлях із найбільшими втратами: за ним підбирається тиск вентилятора. Σζ віднесено до швидкості на ділянці; втрати в трійнику записано на ділянку після нього (на всмоктуванні — перед ним). «Елементи» — решітки, компоненти й регулювання, задані в паскалях; від’ємне число — тиск канального вентилятора. Рядок відкриває ділянку на схемі.', 'The path with the highest loss is highlighted: it sets the fan pressure. Σζ refers to the velocity in the section; the loss of a tee belongs to the section after it (before it on the suction side). "Elements" are grilles, components and balancing given in pascals; a negative number is the pressure of a duct fan. A row opens the section on the scheme.')}</p>`
    + (c.r.parts.length ? `<h3 class="mt">${L('Компоненти', 'Components')}</h3>` + table([L('Назва', 'Name'), L('Ділянка', 'Section'), L('Переріз, мм', 'Size, mm'), `Q, ${m3h()}`, `v, ${ms()}`, `Δp, ${Pa()}`, L('Робота', 'Work')], partRows(c.r).map(({ x, name, work }) => row([esc(name), x.no, sizeText(c.r.by.get(x.n.id)!.dims), num(x.q, 0), num(x.v, 1), num(x.dp, 1), work || '—'], 'pick', ` data-pick="${x.n.id}" data-part="${x.i}" tabindex="0"`)), 'first') : '');
}

// ---------------------------------------------------------------- balancing
export interface Real { damped: { q: number; p: number; qe: number[] } | null; open: { q: number; p: number; qe: number[] } | null; curve: Curve; speed: number; P: Plant }
export function real(c: Ctx): Real {
  const curve = curveOf(c.sys, c.r), P = new Plant(c.sys, c.nodes, c.r, true), O = new Plant(c.sys, c.nodes, c.r, false);
  return { damped: P.point(curve), open: O.point(curve), curve, speed: P.speed(curve, c.r.pNet), P };
}
const dev = (a: number, b: number) => { const v = (a / b - 1) * 100; return `<span class="${Math.abs(v) > 15 ? 'warnc' : ''}">${v > 0 ? '+' : ''}${num(v, 0)} %</span>`; };
export function balTab(c: Ctx, R: Real): string {
  const r = c.r, orf = c.sys.bal === 'orifice', T = new Tree(c.nodes);
  let s = `<h3>${L('Кінцеві пристрої', 'Ends of the network')}</h3>` + table([L('Назва', 'Name'), '№', L('Задано, м³/год', 'Set, m³/h'), L('Втрати шляху, Па', 'Path loss, Pa'), L('Запас, Па', 'Spare, Pa'), L('Нев’язка', 'Imbalance'), L('Без регулювання, м³/год', 'Without balancing, m³/h'), '', L('Після регулювання, м³/год', 'After balancing, m³/h'), ''],
    r.ends.map(e => { const k = R.P.m.ends.findIndex(i => R.P.m.list[i].id === e.n.id), a = R.open?.qe[k] ?? NaN, d = R.damped?.qe[k] ?? NaN; return row([esc(endName(c, e.n)), r.secOf.get(e.n.id)!.no, num(e.q, 0), num(e.loss, 1), num(e.spare, 1), `<span class="${e.pct > c.sys.tol ? 'warnt' : ''}">${num(e.pct, 0)} %</span>`, num(a, 0), dev(a, e.q), num(d, 0), dev(d, e.q)], 'pick' + (e.spare < 0.05 ? ' crit' : ''), ` data-pick="${e.n.id}" tabindex="0"`); }), 'first')
    + `<p class="foot">${L('Останні стовпці — витрати, які встановляться самі з кривою вентилятора: спершу без регулювальних пристроїв, потім із ними. Вентилятор із запасом дає більше за задане, тому відхилення порівнюйте між собою.', 'The last columns are the flows that settle by themselves with the fan curve: first without balancing devices, then with them. A fan with a margin gives more than set, so compare the deviations with each other.')}</p>`;
  s += `<h3 class="mt">${orf ? L('Діафрагми', 'Orifice plates') : L('Регулювальні заслінки', 'Balancing dampers')}</h3>`;
  if (!r.dampers.length) return s + `<p class="foot">${L(`Не потрібні: нев’язка кожного вузла в межах ${num(c.sys.tol, 0)} %.`, `Not needed: the imbalance of every junction is within ${num(c.sys.tol, 0)} %.`)}</p>`;
  s += table([L('Ділянка', 'Section'), L('Веде до', 'Leads to'), L('Переріз, мм', 'Size, mm'), `v, ${ms()}`, L('Погасити, Па', 'To take up, Pa'), 'ζ', orf ? L('Отвір, мм', 'Opening, mm') : L('Кут лопаті, °', 'Blade angle, °')], r.dampers.map(d => {
    const p = r.by.get(d.n.id)!, to = T.sub(d.n).filter(n => n.term).map(n => endName(c, n)), k = Math.sqrt(d.open);
    return row([d.no, esc(to.slice(0, 2).join(', ')) + (to.length > 2 ? ` +${to.length - 2}` : '') + (d.own ? ` · ${esc(itemName(d.own))}` : ''), sizeText(p.dims), num(d.v, 1), num(d.dp, 1), num(d.zeta, 1), orf ? (p.dims.round ? 'Ø' + Math.round(p.dims.d * k) : `${Math.round(p.dims.w * k)}×${Math.round(p.dims.h * k)}`) : '≈ ' + num(d.deg, 0)], 'pick', ` data-pick="${d.n.id}" tabindex="0"`);
  }));
  return s + `<p class="foot">${orf ? L('Діафрагма з гострими крайками, отвір подібний до перерізу. Ставте на прямій ділянці.', 'Sharp-edged plate, the opening has the shape of the duct. Place it in a straight part.') : L('Кут від повністю відкритого положення для однолопатевої заслінки, орієнтир для першого налаштування; остаточно — за вимірами витрат.', 'Angle from the fully open position for a single-blade damper, a first setting; the final one comes from measured flows.')}</p>`;
}

// ---------------------------------------------------------------- fan
const fmt = (v: number) => num(v, Math.abs(v) < 10 && v % 1 ? 1 : 0);
export const legend = (l: [string, string][]) => `<div class="legend">${l.map(([c, n]) => `<span class="chip"><i class="${c}"></i>${n}</span>`).join('')}</div>`;
export function fanTab(c: Ctx, R: Real, edit = true): string {
  const { r, sys } = c, Q = r.qFan, own = sys.curve === 'own', xs: number[] = [], net: number[] = [], qe = R.P.start(), top = Math.max(Q * 1.45, own ? Math.max(...R.curve.q) : 0, (R.open?.q ?? 0) * 1.1);
  for (let k = 0; k <= 24; k++) { const q = top * Math.max(0.02, k / 24); xs.push(q); net.push(R.P.need(q, qe)); }
  const cq = Array.from({ length: 40 }, (_, k) => R.curve.q[0] + (R.curve.q[R.curve.q.length - 1] - R.curve.q[0]) * k / 39), pts = own ? R.curve.q : cq, ymax = Math.max(...R.curve.p, r.pFan) * 1.15;
  const line = (a: string, b: string) => `<tr><th>${a}</th><td>${b}</td></tr>`;
  let s = `<h3>${L('Вентилятор і мережа', 'Fan and network')}</h3>` + plot({ x: { min: 0, max: top, label: `Q, ${m3h()}`, fmt }, y: { min: 0, max: ymax, label: `p, ${Pa()}`, fmt }, curves: [{ x: xs, y: net, cls: 'c-lp' }, { x: pts, y: pts.map(q => fanP(R.curve, q)), cls: 'c-hp' }],
    marks: [{ x: Q, y: r.pNet, label: L('потрібно', 'required'), cls: 'pt opt', dx: -10, dy: 18, anchor: 'end' }, ...(R.damped ? [{ x: R.damped.q, y: R.damped.p, label: L('робоча точка', 'operating point'), cls: 'pt now' }] : [])] })
    + legend([['c-hp', own ? L('вентилятор, ваша крива', 'fan, your curve') : L('вентилятор, типова форма кривої', 'fan, typical shape of the curve')], ['c-lp', L('мережа з регулюванням', 'network with balancing')]]);
  s += '<div class="cols"><table class="tt kv"><tbody>' + line(L('Втрати на нагнітанні', 'Loss on the discharge side'), `${num(r.pD, 0)} ${Pa()}`) + line(L('Втрати на всмоктуванні', 'Loss on the suction side'), `${num(r.pS, 0)} ${Pa()}`) + line(L('Опір обладнання установки', 'Loss inside the unit'), `${num(sys.ahu, 0)} ${Pa()}`) + line(L(`Запас ${num(sys.mar, 0)} %`, `Margin ${num(sys.mar, 0)} %`), `${num(r.pFan - r.pNet, 0)} ${Pa()}`) + line(`<b>${L('Повний тиск вентилятора', 'Fan total pressure')}</b>`, `<b>${num(r.pFan, 0)} ${Pa()}</b>`)
    + line(L('Витрата з витоками', 'Flow with leakage'), `${num(r.qFan, 0)} ${m3h()}`) + line(L('Витоки', 'Leakage'), `${num(r.leakD + r.leakS, 0)} ${m3h()} (${num((r.leakD + r.leakS) / Q * 100, 1)} %)`) + line(L('Електрична потужність', 'Electric power'), `${num(r.power, 0)} ${L('Вт', 'W')}`) + (r.pParts ? line(L('… канальних вентиляторів', '… of the duct fans'), `${num(r.pParts, 0)} ${L('Вт', 'W')}`) : '') + line('SFP', `${num(r.sfp, 0)} ${L('Вт/(м³/с)', 'W/(m³/s)')}, SFP ${r.sfpClass}`)
    + (R.damped ? line(L('Робоча точка', 'Operating point'), `${num(R.damped.q, 0)} ${m3h()}, ${num(R.damped.p, 0)} ${Pa()}`) : line(L('Робоча точка', 'Operating point'), L('немає: вентилятор заслабкий', 'none: the fan is too weak'))) + (R.open ? line(L('… без регулювання', '… without balancing'), `${num(R.open.q, 0)} ${m3h()}, ${num(R.open.p, 0)} ${Pa()}`) : '') + line(L('Оберти для заданої витрати', 'Speed for the set flow'), Number.isFinite(R.speed) ? `${num(R.speed * 100, 0)} %` : '—') + '</tbody></table>';
  if (edit) s += `<div class="own"><div class="seg" role="group"><button type="button" data-seg="curve" data-val="typ" aria-pressed="${!own}">${L('Типова крива', 'Typical curve')}</button><button type="button" data-seg="curve" data-val="own" aria-pressed="${own}">${L('Крива з каталогу', 'Catalogue curve')}</button></div>`
    + (own ? `<table class="rows"><thead><tr><th></th><th>Q, ${m3h()}</th><th>p, ${Pa()}</th><th></th></tr></thead><tbody>${sys.pts.map((p, i) => `<tr><th>${i + 1}</th><td><input type="number" data-pt="${i}" data-f="q" value="${p.q}" aria-label="Q ${i + 1}"></td><td><input type="number" data-pt="${i}" data-f="p" value="${p.p}" aria-label="p ${i + 1}"></td><td><button type="button" class="xb" data-delpt="${i}" aria-label="${L('Видалити', 'Delete')} ${i + 1}">×</button></td></tr>`).join('')}</tbody></table><button type="button" class="link addr" id="btn-addpt">${L('+ додати точку', '+ add a point')}</button><p class="ro">${L('Повний тиск вентилятора або установки за вирахуванням її внутрішнього опору. Якщо внутрішній опір уже врахований у кривій, поставте «Опір обладнання» 0.', 'Total pressure of the fan. If the catalogue curve already has the losses inside the unit taken off, set "Loss inside the unit" to 0.')}</p>` : `<p class="ro">${L('Форма кривої відцентрового вентилятора, проведена через розрахункову точку із запасом. Для справжньої робочої точки введіть точки з каталогу.', 'The shape of a centrifugal fan curve through the design point with the margin. For the real operating point enter the points from the catalogue.')}</p>`) + '</div>';
  return s + '</div>';
}

// ---------------------------------------------------------------- pressure along a path
export function pressTab(c: Ctx, edit = true): string {
  const { r } = c, T = new Tree(c.nodes), critOf = (sd: 'D' | 'S') => r.ends.find(e => e.side === sd && r.crit.has(e.n.id)), pickE = r.ends.find(e => e.n.id === c.end), ends = (['S', 'D'] as const).map(sd => (pickE?.side === sd ? pickE : critOf(sd)));
  const x: number[] = [], pt: number[] = [], ps: number[] = [], marks: { x: number; label: string }[] = [];
  const path = (n: Node) => { const o: Piece[] = []; for (let k: Node | undefined = n; k; k = T.by.get(k.up)) o.unshift(r.by.get(k.id)!); return o; };
  const at = (X: number, p: number, pd: number) => { x.push(X); pt.push(p); ps.push(p - pd); };
  // friction and components of a piece in their places: [length, loss]
  const steps = (q: Piece) => { const v: [number, number][] = []; let a = 0; for (const e of r.parts.filter(k => k.n.id === q.n.id).sort((a, b) => a.e.at - b.e.at)) { v.push([(e.e.at - a) * q.L, (e.e.at - a) * q.dpF], [0, e.dp]); a = e.e.at; } v.push([(1 - a) * q.L, (1 - a) * q.dpF]); return v; };
  if (ends[0]) {     // suction: from the end to the fan, drawn from the fan backwards
    const P = path(ends[0].n), o: [number, number, number][] = []; let X = 0, p = -r.pS;
    P.forEach(q => { if (r.secOf.get(q.n.id)!.head.id === q.n.id && q.n.up) marks.push({ x: X, label: '' }); o.push([X, p, q.pd]); p += q.dpE + q.dpD; o.push([X, p, q.pd]); steps(q).forEach(([l, d]) => { X -= l; p += d; o.push([X, p, q.pd]); }); }); const l = P[P.length - 1]; o.push([X, p + l.dpT, 0]);
    o.reverse().forEach(v => at(...v));
  }
  if (ends[1]) { let X = 0, p = r.pD; const P = path(ends[1].n); at(0, p, P[0].pd); P.forEach(q => { if (r.secOf.get(q.n.id)!.head.id === q.n.id && q.n.up) marks.push({ x: X, label: '' }); p -= q.dpE + q.dpD; at(X, p, q.pd); steps(q).forEach(([l, d]) => { X += l; p -= d; at(X, p, q.pd); }); }); at(X, p - P[P.length - 1].dpT, 0); }
  const lo = Math.min(...ps, ...pt, 0), hi = Math.max(...pt, ...ps, 0), d = (hi - lo) * 0.08 || 1, sel = edit ? `<label class="inl">${L('Шлях до', 'Path to')} <select id="end-sel">${r.ends.map(e => `<option value="${e.n.id}"${(pickE ?? ends[1] ?? ends[0])?.n.id === e.n.id ? ' selected' : ''}>${esc(endName(c, e.n))}</option>`).join('')}</select></label>` : '';
  return `<h3>${L('Тиск уздовж шляху', 'Pressure along the path')}</h3>${sel}` + plot({ x: { min: Math.min(...x), max: Math.max(...x) || 1, label: L('Відстань від вентилятора, м (ліворуч — всмоктування)', 'Distance from the fan, m (suction to the left)'), fmt }, y: { min: lo - d, max: hi + d, label: `p, ${Pa()}`, fmt }, curves: [{ x, y: pt, cls: 'c-hp' }, { x, y: ps, cls: 'c-lp' }, { x: [Math.min(...x), Math.max(...x)], y: [0, 0], cls: 'c-aux', dash: true, w: 1 }], vlines: marks })
    + legend([['c-hp', L('повний тиск', 'total pressure')], ['c-lp', L('статичний тиск', 'static pressure')]]) + `<p class="foot">${L('Надлишок відносно приміщення. Вертикальні лінії — трійники, стрибок у нулі — вентилятор разом з установкою.', 'Relative to the room. Vertical lines are tees, the step at zero is the fan together with the unit.')}</p>`;
}

// ---------------------------------------------------------------- temperatures
export function heatTab(c: Ctx): string {
  const { r, sys } = c, b = r.secs.map(x => {
    const p = x.pieces[0], l = x.pieces[x.pieces.length - 1], [a, z] = p.side === 'D' ? [p, l] : [l, p], w = x.pieces.find(q => q.cond) ?? p, B = p.n.zone === 'b';
    return row([x.no, sizeText(p.dims), num(x.L, 1), B ? L('зовні', 'outdoors') : L('приміщення', 'indoors'), p.ins ? num(p.ins, 0) : '—', num(a.t1, 1), num(z.t2, 1), num(w.ts, 1), num(w.ti, 1), w.cond === 'out' ? `<b class="warnc">${L('зовні стінки', 'outside')}</b>` : w.cond === 'in' ? `<b class="warnc">${L('усередині', 'inside')}</b>` : L('немає', 'none'), w.cond ? (w.insNeed ? `≥ ${w.insNeed}` : '> 150') : '—'], 'pick' + (x.crit ? ' crit' : ''), ` data-pick="${x.head.id}" tabindex="0"`);
  });
  const dD = num(sys.tLink === 'suc' ? dewPoint(sys.tS, sys.rhS) : dewPoint(sys.tD, sys.rhD), 1), de = r.ends.filter(e => e.side === 'D').map(e => r.by.get(e.n.id)!.t2);
  return `<h3>${L('Температура повітря й конденсат', 'Air temperature and condensation')}</h3>` + table(['№', L('Переріз, мм', 'Size, mm'), `l, ${m()}`, L('Навколо', 'Around'), L('Ізоляція, мм', 'Insulation, mm'), L('Вхід, °C', 'In, °C'), L('Вихід, °C', 'Out, °C'), L('Поверхня зовні, °C', 'Outer surface, °C'), L('Стінка всередині, °C', 'Wall inside, °C'), L('Конденсат', 'Condensation'), L('Потрібна ізоляція, мм', 'Insulation needed, mm')], b)
    + `<p class="foot">${L(`Точка роси: у приміщенні ${num(dewPoint(sys.tA, sys.rhA), 1)} °C, зовні ${num(dewPoint(sys.tB, sys.rhB), 1)} °C, повітря нагнітання ${dD} °C, всмоктування ${num(dewPoint(sys.tS, sys.rhS), 1)} °C.`, `Dew point: indoors ${num(dewPoint(sys.tA, sys.rhA), 1)} °C, outdoors ${num(dewPoint(sys.tB, sys.rhB), 1)} °C, discharge air ${dD} °C, suction air ${num(dewPoint(sys.tS, sys.rhS), 1)} °C.`)}${de.length ? ' ' + L(`На випусках ${num(Math.min(...de), 1)}…${num(Math.max(...de), 1)} °C.`, `At the outlets ${num(Math.min(...de), 1)}…${num(Math.max(...de), 1)} °C.`) : ''}</p>` + (c.pair ? pairTab(c.pair) : '');
}
const pairRows = (p: PairRes): [string, number, number, number, number][] => [[L('Приплив', 'Supply'), p.qa, p.a1, p.a2, p.etaA], [L('Витяжка', 'Exhaust'), p.qb, p.b1, p.b2, p.etaB]];
function pairTab(p: PairRes): string {
  return `<h3 class="mt">${L('Рекуператор між припливом і витяжкою', 'Heat recovery between supply and exhaust')}</h3>` + table([L('Потік', 'Stream'), `Q, ${m3h()}`, L('До, °C', 'Before, °C'), L('Після, °C', 'After, °C'), L('Ефективність за температурою, %', 'Temperature efficiency, %')], pairRows(p).map(([n, q, a, b, e]) => row([n, num(q, 0), num(a, 1), num(b, 1), num(e, 0)])), 'first')
    + `<p class="foot">${L(`Передано ${num(p.heat / 1000, 2)} кВт.`, `Heat transferred: ${num(p.heat / 1000, 2)} kW.`)}${p.water > 0.05 ? ' ' + L(`Конденсату ${num(p.water, 1)} кг/год.`, `Condensate: ${num(p.water, 1)} kg/h.`) : ''} ${L(`Найхолодніше місце пластин близько ${num(p.wall, 1)} °C.`, `Coldest place of the plates: about ${num(p.wall, 1)} °C.`)}${p.ice ? ' ' + L(`Без обмерзання пластинчастий рекуператор працює від ${num(p.safe, 1)} °C припливного повітря на вході.`, `A plate unit stays free of ice from ${num(p.safe, 1)} °C of the entering supply air.`) : ''}</p>`;
}

// ---------------------------------------------------------------- quantities
const STYLE: Record<string, [string, string]> = { r: ['плавний', 'smooth'], m: ['з гострим кутом', 'mitred'], v: ['з напрямними лопатками', 'with turning vanes'] };
export function rowName(x: Row): string {
  if (x.kind === 'duct') return `${L('Повітровід', 'Duct')} ${x.a}, ${matName(x.mat!).toLowerCase()}${x.th ? `, ${num(x.th, 1)} ${L('мм', 'mm')}` : ''}`;
  if (x.kind === 'bend') return `${L('Відвід', 'Bend')} ${x.deg}° ${x.a}, ${L(...STYLE[x.style!])}`;
  if (x.kind === 'tran') return `${L('Перехід', 'Transition')} ${x.a} / ${x.b}`;
  if (x.kind === 'tee') return `${x.style === 'cross' ? L('Хрестовина', 'Cross') : L('Трійник', 'Tee')} ${x.a} / ${x.b}`;
  if (x.kind === 'damper') return `${x.style === 'orifice' ? L('Діафрагма', 'Orifice plate') : L('Заслінка регулювальна', 'Balancing damper')} ${x.a}`;
  if (x.kind === 'item') {
    const e = x.e!, w = [`${e.name ? `${kindName(e.k)} ${e.name}` : kindName(e.k)} ${x.a}`];
    if (e.k === 'fan') w.push(`${num(x.v!, 0)} ${m3h()}`, `${num(e.v, 0)} ${Pa()}`); else if (x.v) w.push(`${num(x.v, 1)} ${L('кВт', 'kW')}`);
    if (e.k === 'recup') w.push(`η ${num(e.eta, 0)} %`); if (e.len && (e.k === 'silencer' || e.k === 'flex')) w.push(`L ${num(e.len, 0)} ${L('мм', 'mm')}`); return w.join(', ');
  }
  if (x.kind === 'end') return `${x.side === 'D' ? L('Випуск', 'Outlet') : L('Забір', 'Inlet')} ${x.a}, ${num(x.v!, 0)} ${m3h()}`;
  return `${L('Ізоляція', 'Insulation')} ${x.a} ${L('мм', 'mm')}`;
}
const unit = (x: Row) => (x.unit === 'm' ? m() : x.unit === 'm2' ? L('м²', 'm²') : L('шт.', 'pcs'));
/** quantities of the whole project; the common heat recovery unit is counted once */
const quantities = (c: Ctx) => spec(c.all.filter(x => !x.r.err).map(x => ({ ...x, skip: x.role === 'exh' ? c.pair?.b : undefined })));
export function specTab(c: Ctx): string {
  const R = quantities(c), D = R.filter(x => x.kind === 'duct'), f = D.reduce((a, x) => a + x.area!, 0), k = D.reduce((a, x) => a + (x.mass ?? 0), 0);
  return `<h3>${c.all.length > 1 ? L('Специфікація, приплив і витяжка разом', 'Quantities, supply and exhaust together') : L('Специфікація', 'Quantities')}</h3>` + table([L('Найменування', 'Item'), L('Од.', 'Unit'), L('Кількість', 'Quantity'), L('Площа, м²', 'Area, m²'), L('Маса, кг', 'Mass, kg')], [...R.map(x => row([esc(rowName(x)), unit(x), num(x.n, x.unit === 'pcs' ? 0 : 1), x.area ? num(x.area, 1) : '', x.mass ? num(x.mass, 0) : ''])), `<tr class="crit"><th>${L('Разом повітроводи', 'Ducts in total')}</th><td>${m()}</td><td>${num(D.reduce((a, x) => a + x.n, 0), 1)}</td><td>${num(f, 1)}</td><td>${k ? num(k, 0) : ''}</td></tr>`], 'first')
    + `<p class="foot">${L('Довжини — по осях, разом із відводами й трійниками, без довжини компонентів і без запасу на відходи. Маса — лише лист, без фланців і кріплень. Товщина сталі — звичайна для загальної вентиляції.', 'Lengths are along the axes, bends and tees included, without the length of components and without allowance for waste. The mass is the sheet alone, without flanges and supports. Steel thickness is the usual one for general ventilation.')}</p>`;
}

// ---------------------------------------------------------------- workbook
export function sheets(nets: { c: Ctx; R: Real }[]): Sheet[] {
  const c = nets[0].c, p = c.pair, two = nets.length > 1, o: Sheet[] = nets.flatMap(x => netSheets(x.c, x.R).map(s => (two ? { ...s, name: `${netName(x.c.role)}. ${s.name}` } : s)));
  if (p) o.push({ name: L('Рекуператор', 'Heat recovery'), rows: [[L('Потік', 'Stream'), `Q, ${m3h()}`, L('До, °C', 'Before, °C'), L('Після, °C', 'After, °C'), L('Ефективність, %', 'Efficiency, %')], ...pairRows(p), [], [L('Тепло, кВт', 'Heat, kW'), p.heat / 1000], [L('Конденсат, кг/год', 'Condensate, kg/h'), p.water], [L('Найхолодніше місце пластин, °C', 'Coldest place of the plates, °C'), p.wall]] });
  o.push({ name: L('Специфікація', 'Quantities'), rows: [[L('Найменування', 'Item'), L('Од.', 'Unit'), L('Кількість', 'Quantity'), L('Площа, м²', 'Area, m²'), L('Маса, кг', 'Mass, kg')], ...quantities(c).map((x): Cell[] => [rowName(x), unit(x), x.n, x.area ?? null, x.mass ?? null])] }); return o;
}
function netSheets(c: Ctx, R: Real): Sheet[] {
  const r = c.r, k3 = (n: Node) => R.P.m.ends.findIndex(i => R.P.m.list[i].id === n.id);
  const sec: Cell[][] = [['№', L('Сторона', 'Side'), `Q, ${m3h()}`, `l, ${m()}`, L('Переріз, мм', 'Size, mm'), `v, ${ms()}`, 'Re', 'λ', `R, ${Pa()}/${m()}`, L('Тертя, Па', 'Friction, Pa'), L('Фасонні, Па', 'Fittings, Pa'), L('Елементи й кінець, Па', 'Elements and end, Pa'), L('Регулювання, Па', 'Balancing, Pa'), L('Разом, Па', 'Total, Pa'), L('Від вентилятора, Па', 'From the fan, Pa'), L('Критичний шлях', 'Critical path')]];
  for (const x of r.secs) { const p = x.pieces[0]; sec.push([x.no, sideName(p.side), p.q, x.L, sizeText(p.dims), p.v, p.Re, p.lam, p.R, S(x, q => q.dpF), S(x, q => q.dpE), S(x, q => q.dpI + q.dpT), S(x, q => q.dpD), S(x, q => q.dp), x.pieces[x.pieces.length - 1].cum, x.crit ? L('так', 'yes') : '']); }
  const end: Cell[][] = [[L('Кінцевий пристрій', 'End'), L('Ділянка', 'Section'), L('Задано, м³/год', 'Set, m³/h'), L('Втрати шляху, Па', 'Path loss, Pa'), L('Запас, Па', 'Spare, Pa'), L('Нев’язка, %', 'Imbalance, %'), L('Без регулювання, м³/год', 'Without balancing, m³/h'), L('Після регулювання, м³/год', 'After balancing, m³/h')], ...r.ends.map((e): Cell[] => [endName(c, e.n), r.secOf.get(e.n.id)!.no, e.q, e.loss, e.spare, e.pct, R.open?.qe[k3(e.n)] ?? null, R.damped?.qe[k3(e.n)] ?? null])];
  const dam: Cell[][] = [[L('Ділянка', 'Section'), L('Переріз, мм', 'Size, mm'), L('Погасити, Па', 'To take up, Pa'), 'ζ', L('Кут лопаті, °', 'Blade angle, °'), L('Частка отвору діафрагми', 'Free area of an orifice plate')], ...r.dampers.map((d): Cell[] => [d.no, sizeText(r.by.get(d.n.id)!.dims), d.dp, d.zeta, d.deg, d.open])];
  const cmp: Cell[][] = [[L('Компонент', 'Component'), L('Ділянка', 'Section'), L('Переріз, мм', 'Size, mm'), `Q, ${m3h()}`, `v, ${ms()}`, `Δp, ${Pa()}`, L('До, °C', 'Before, °C'), L('Після, °C', 'After, °C'), L('Тепло, кВт', 'Heat, kW'), L('Електрична потужність, Вт', 'Electric power, W')], ...partRows(r).map(({ x, name }): Cell[] => [name, x.no, sizeText(r.by.get(x.n.id)!.dims), x.q, x.v, x.dp, x.t1, x.t2, x.heat / 1000, x.power])];
  const sum: Cell[][] = [[L('Показник', 'Quantity'), L('Значення', 'Value'), L('Од.', 'Unit')], [L('Витрата вентилятора', 'Fan flow'), r.qFan, m3h()], [L('Повний тиск вентилятора', 'Fan total pressure'), r.pFan, Pa()], [L('Нагнітання', 'Discharge'), r.pD, Pa()], [L('Всмоктування', 'Suction'), r.pS, Pa()], [L('Обладнання установки', 'Inside the unit'), c.sys.ahu, Pa()], [L('Потужність', 'Power'), r.power, L('Вт', 'W')], ...(r.pParts ? [[L('Канальні вентилятори', 'Duct fans'), r.pParts, L('Вт', 'W')] as Cell[]] : []), ['SFP', r.sfp, L('Вт/(м³/с)', 'W/(m³/s)')], [L('Витоки', 'Leakage'), r.leakD + r.leakS, m3h()]];
  return [{ name: L('Підсумок', 'Summary'), rows: sum }, { name: L('Ділянки', 'Sections'), rows: sec }, { name: L('Кінцеві', 'Ends'), rows: end }, { name: L('Регулювання', 'Balancing'), rows: dam }, ...(r.parts.length ? [{ name: L('Компоненти', 'Components'), rows: cmp }] : [])];
}
