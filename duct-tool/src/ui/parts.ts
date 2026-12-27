// Names and symbols of the components, their card in the panel and the table of all components.
import type { PartRes, Result } from '../core/calc';
import type { Item } from '../core/net';
import type { PairRes, Role } from '../core/pair';
import { PARTS, type Group } from '../core/parts';
import { L, num } from './i18n';
import { esc } from './plot';

const NAMES: Record<string, [string, string]> = {
  damper: ['Заслінка', 'Damper'], gate: ['Шибер', 'Slide gate'], fire: ['Протипожежний клапан', 'Fire damper'], check: ['Зворотний клапан', 'Non-return damper'], vav: ['Регулятор витрати', 'Flow controller'],
  recup: ['Рекуператор', 'Heat recovery'], heater: ['Нагрівач водяний', 'Water heater'], eheater: ['Нагрівач електричний', 'Electric heater'], cooler: ['Охолоджувач', 'Cooler'], filter: ['Фільтр', 'Filter'],
  fan: ['Канальний вентилятор', 'Duct fan'], silencer: ['Шумоглушник', 'Silencer'], flex: ['Гнучка вставка', 'Flexible connector'], other: ['Інший елемент', 'Other element'],
};
export const kindName = (k: string) => L(...(NAMES[k] ?? NAMES.other));
export const itemName = (e: Item) => e.name || kindName(e.k);
const GROUPS: [Group, () => string][] = [['valve', () => L('Клапани', 'Dampers')], ['unit', () => L('Обробка повітря', 'Air treatment')], ['fan', () => L('Вентилятори', 'Fans')], ['mute', () => L('Шум та інше', 'Noise and other')]];
/** options of a list of kinds, by groups */
export const kindOpts = (cur: string) => GROUPS.map(([g, n]) => `<optgroup label="${n()}">${Object.keys(PARTS).filter(k => PARTS[k].g === g).map(k => `<option value="${k}"${k === cur ? ' selected' : ''}>${kindName(k)}</option>`).join('')}</optgroup>`).join('');

/** symbols in a field of ±8, the air goes to the right */
const ICON: Record<string, string> = {
  damper: 'M-7 0H7M-4 5L4 -5', gate: 'M-7 0H-2M2 0H7M0 -6V6', fire: 'M0 -7C4 -3 5 -1 5 2A5 5 0 0 1 -5 2C-5 0 -3 -1 -3 -4C-1 -3 0 -5 0 -7Z', check: 'M-4 -5V5L4 0ZM5 -5V5', vav: 'M-7 0H6M3 -3L6 0L3 3M-3 -5V5',
  recup: 'M-6 -6H6V6H-6ZM-6 -6L6 6M6 -6L-6 6', heater: 'M-5 0H5M0 -5V5', eheater: 'M2 -7L-4 1H0L-2 7L4 -1H0Z', cooler: 'M-6 0H6M-3 -5L3 5M3 -5L-3 5', filter: 'M-3 -7L3 -4L-3 -1L3 2L-3 5L0 7',
  fan: 'M-4 -6L7 0L-4 6Z', silencer: 'M-6 -4H6M-6 0H6M-6 4H6', flex: 'M-7 0L-5 -4L-2 4L1 -4L4 4L7 0', other: 'M-4 -4H4V4H-4Z',
};
const TURNS = new Set(['damper', 'check', 'vav', 'fan', 'silencer', 'filter', 'gate', 'flex']);
/** badge of a component; deg = direction of the air on the screen */
export const badge = (k: string, deg = 0) => `<circle r="11"/><path${TURNS.has(k) && deg ? ` transform="rotate(${deg.toFixed(0)})"` : ''} d="${ICON[k] ?? ICON.other}"/>`;
export const icon = (k: string) => `<svg class="cic g-${(PARTS[k] ?? PARTS.other).g}" viewBox="-12.5 -12.5 25 25" aria-hidden="true"><g class="cmp">${badge(k)}</g></svg>`;

const Pa = () => L('Па', 'Pa'), m3h = () => L('м³/год', 'm³/h');
const kW = (w: number) => `${num(Math.abs(w) / 1000, Math.abs(w) < 9950 ? 2 : 1)} ${L('кВт', 'kW')}`;
/** what a component does to the air, in one line */
export function effect(x: PartRes): string {
  const t = `${num(x.t1, 1)} → ${num(x.t2, 1)} °C`;
  if (x.e.k === 'fan') return `+${num(Math.max(0, -x.dp), 0)} ${Pa()}, ${num(x.power, 0)} ${L('Вт', 'W')}`;
  if (x.e.k === 'heater' || x.e.k === 'eheater' || x.e.k === 'cooler' || x.e.k === 'recup') return `${t}, ${kW(x.heat)}`;
  return '';
}
const opt = (v: string, t: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
const kv = (a: string, b: string) => `<div><dt>${a}</dt><dd>${b}</dd></div>`;
/** what the heat recovery unit does between the two networks */
export const pairList = (p: PairRes) => '<dl class="kvl one">' + kv(L('Припливне повітря', 'Supply air'), `${num(p.a1, 1)} → ${num(p.a2, 1)} °C`) + kv(L('Витяжне повітря', 'Exhaust air'), `${num(p.b1, 1)} → ${num(p.b2, 1)} °C`) + kv(L('Дійсна ефективність', 'Actual efficiency'), `${num(p.etaA, 0)} %`) + kv(L('Тепло', 'Heat'), kW(p.heat)) + (p.water > 0.05 ? kv(L('Конденсат', 'Condensate'), `${num(p.water, 1)} ${L('кг/год', 'kg/h')}`) : '') + '</dl>';
/** list of the components of a piece; the open one shows its fields. net = the other network, if there is one: its role and
 *  the common work of the two heat recovery units */
export function cards(items: Item[], open: number, len: number, find: (i: number) => PartRes | undefined, net: { role: Role; pair: PairRes | null } | null = null): string {
  const f = (i: number, k: string, label: string, v: number | string, u: string, lim: string) => `<div class="fld"><label for="c-${k}">${label}</label><input type="number" id="c-${k}" data-ci="${i}" data-cf="${k}" value="${v}" ${lim}><span class="un">${u}</span></div>`;
  return items.map((e, i) => {
    const x = find(i), on = i === open, d = Math.abs(x?.dp ?? 0);
    let h = `<div class="cmpc${on ? ' on' : ''}"><button type="button" class="cmph" data-cmp="${i}" aria-expanded="${on}">${icon(e.k)}<span>${esc(itemName(e))}</span><b>${x ? `${x.dp < 0 ? '+' : '−'}${num(d, d < 10 ? 1 : 0)} ${Pa()}` : ''}</b></button>`;
    if (on) {
      const both = net && e.k === 'recup' && e.lk, common = both && net.pair && (net.pair.a === e || net.pair.b === e) ? net.pair : null, fx = x && !common ? effect(x) : ''; h += '<div class="cmpb">' + (fx ? `<p class="ro">${fx}</p>` : '');
      h += `<input type="text" class="txt" id="c-name" data-ci="${i}" data-cf="name" maxlength="60" placeholder="${kindName(e.k)}" aria-label="${L('Назва або марка', 'Name or model')}" value="${esc(e.name).replace(/"/g, '&quot;')}">`;
      if (e.k === 'fan') h += f(i, 'v', L('Тиск', 'Pressure'), e.v, Pa(), 'min="0" max="5000" step="10"') + f(i, 'qn', L('за витрати (порожньо — розрахункова)', 'at the flow (empty = design)'), e.qn || '', m3h(), `min="0" max="500000" step="10" placeholder="${x ? num(x.q, 0) : ''}"`) + f(i, 'eta', L('Повний ККД', 'Overall efficiency'), e.eta, '%', 'min="1" max="95" step="1"');
      else {
        h += `<div class="fld two"><label for="c-mode">${L('Втрати', 'Loss')}</label><select id="c-mode" data-ci="${i}" data-cf="mode">${opt('dp', L('у паскалях', 'in pascals'), e.mode)}${opt('z', L('коефіцієнт ζ', 'coefficient ζ'), e.mode)}${e.k === 'damper' ? opt('deg', L('кут лопаті', 'blade angle'), e.mode) : ''}</select></div>`;
        h += e.mode === 'z' ? f(i, 'v', 'ζ', e.v, '', 'min="0" max="5000" step="0.1"') : e.mode === 'deg' ? f(i, 'v', L('Кут від відкритого', 'Angle from open'), e.v, '°', 'min="0" max="70" step="5"') : f(i, 'v', L('Втрата тиску', 'Pressure loss'), e.v, Pa(), 'min="0" max="5000" step="5"') + f(i, 'qn', L('за витрати (порожньо — розрахункова)', 'at the flow (empty = design)'), e.qn || '', m3h(), `min="0" max="500000" step="10" placeholder="${x ? num(x.q, 0) : ''}"`);
      }
      if (e.k === 'recup' && net) h += `<div class="fld two"><label for="c-lk">${L('Другий потік', 'Second stream')}</label><select id="c-lk" data-ci="${i}" data-cf="lk">${opt('1', net.role === 'exh' ? L('витяжна мережа', 'exhaust network') : L('припливна мережа', 'supply network'), e.lk ? '1' : '')}${opt('', L('задати температуру', 'given temperature'), e.lk ? '1' : '')}</select></div>`;
      if (common) h += pairList(common) + (net!.role === 'sup' ? `<p class="ro">${L('Ефективність задано в рекуператорі припливної мережі.', 'The efficiency is set in the unit of the supply network.')}</p>` : f(i, 'eta', L('Ефективність за рівних витрат', 'Efficiency at equal flows'), e.eta, '%', 'min="0" max="95" step="1"'));
      else if (both) h += `<p class="ro">${L('У другій мережі немає рекуператора. Поставте його там, і потоки зв’яжуться.', 'There is no heat recovery unit in the other network. Place one there and the streams will be linked.')}</p>`;
      if (e.k === 'recup' && !common) h += f(i, 'eta', L('Ефективність за температурою', 'Temperature efficiency'), e.eta, '%', 'min="0" max="100" step="1"') + f(i, 'tx', L('Другий потік на вході', 'Second stream, inlet'), e.tx, '°C', 'min="-60" max="200" step="1"');
      if (e.k === 'heater' || e.k === 'eheater') h += f(i, 'tx', L('Нагріти до', 'Heat to'), e.tx, '°C', 'min="-60" max="200" step="1"');
      if (e.k === 'cooler') h += f(i, 'tx', L('Охолодити до', 'Cool to'), e.tx, '°C', 'min="-60" max="200" step="1"');
      h += f(i, 'len', L('Довжина', 'Length'), e.len, L('мм', 'mm'), 'min="0" max="10000" step="50"') + f(i, 'at', L('Відстань від початку відрізка', 'Distance from the start of the part'), +(e.at * len).toFixed(2), L('м', 'm'), `min="0" max="${len.toFixed(2)}" step="0.1"`);
      h += `<button type="button" class="link" data-delit="${i}">${L('Видалити компонент', 'Delete the component')}</button></div>`;
    }
    return h + '</div>';
  }).join('');
}
/** rows of the table of components */
export const partRows = (r: Result) => r.parts.map(x => ({ x, name: itemName(x.e) + (x.e.name ? ` (${kindName(x.e.k).toLowerCase()})` : ''), work: effect(x) }));
