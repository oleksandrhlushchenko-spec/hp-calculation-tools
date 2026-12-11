// Pages of the plate cascade heat exchanger (low stage condensing on side A, high stage evaporating on side B).
import type { CascResult, CascInput, CascSide } from '../core/cascade';
import { t, num, getLang } from './i18n';
import { plot } from './plot';

const L = (uk: string, en: string) => (getLang() === 'uk' ? uk : en);
const kv = (k: string, v: string) => `<tr><th>${k}</th><td>${v}</td></tr>`;

function sideTable(s: CascSide, cond: boolean): string {
  return `<table class="kvt">`
    + kv(L('Витрата', 'Flow'), `${num(s.m * 3600, s.m * 3600 < 100 ? 1 : 0)} ${t('u.kgh')}`)
    + kv(L('t вхід / вихід', 't in / out'), `${num(s.tIn, 2)} / ${num(s.tOut, 2)} °C`)
    + kv(L('t насичення вхід / вихід', 'Saturation t in / out'), `${num(s.tSatIn, 2)} / ${num(s.tSatOut, 2)} °C`)
    + (cond ? kv(L('Переохолодження на виході', 'Outlet subcooling'), Number.isFinite(s.sc) ? `${num(s.sc, 2)} K` : '—')
      : kv(L('Сухість на вході / перегрів на виході', 'Inlet quality / outlet superheat'), `${s.xIn < 0 ? L('рідина', 'liquid') : num(s.xIn, 3)} / ${num(s.sh, 2)} K`))
    + kv(L('Тиск вхід / вихід', 'Pressure in / out'), `${num(s.pIn / 1e5, 3)} / ${num(s.pOut / 1e5, 3)} ${t('u.bar')}`)
    + kv('Δp', `${num(s.dp / 1e3, 2)} ${t('u.kPa')} · ΔTнас ${num(s.dTsat, 2)} K`)
    + (s.glide > 0.05 ? kv(L('Глайд (роса − кипіння)', 'Glide (dew − bubble)'), `${num(s.glide, 2)} K`) : '')
    + kv(L('Масова швидкість у каналі', 'Channel mass flux'), `${num(s.G, 1)} kg/(m²s)`)
    + kv(L('Швидкість у порту (max)', 'Port velocity (max)'), `${num(s.vPort, 2)} ${t('u.ms')}`)
    + kv(L('α середнє', 'Mean α'), `${num(s.hMean, 0)} W/(m²K)`)
    + kv(L('Заправка', 'Hold-up'), `${num(s.charge, s.charge < 1 ? 3 : 2)} ${t('u.kg')}`)
    + '</table>';
}

/** the main numbers of both stages under the drawing */
export function cascTable(r: CascResult): string {
  const O = `<table class="kvt">`
    + kv(L('Тепловий потік', 'Heat duty'), `${num(r.Q / 1e3, 3)} ${t('u.kW')}`)
    + kv(L('Площа', 'Area'), `${num(r.a.A, 3)} ${t('u.m2')}`)
    + kv('K (U)', `${num(r.U, 0)} W/(m²K)`) + kv('UA', `${num(r.UA, 0)} W/K`)
    + kv(L('Середній ΔT = Q/UA', 'Mean ΔT = Q/UA'), `${num(r.lmtd, 2)} K`)
    + kv(L('Найменший ΔT (пінч)', 'Smallest ΔT (pinch)'), `${num(r.pinch, 2)} K`)
    + kv(L('ΔT насичення: tк A − tв B', 'Saturation ΔT: tc A − te B'), `${num(r.A.tSatIn - r.B.tSatOut, 2)} K`)
    + kv(L('Відношення витрат B / A', 'Flow ratio B / A'), num(r.B.m / r.A.m, 3))
    + '</table>';
  return `<div class="three"><div><h3>${t('cs.A')}</h3>${sideTable(r.A, true)}</div><div><h3>${t('cs.B')}</h3>${sideTable(r.B, false)}</div><div><h3>${L('Разом', 'Overall')}</h3>${O}</div></div>`;
}

export function cascProfiles(r: CascResult, inp: CascInput): string {
  const P = r.profile; if (!P.length) return '';
  const z = P.map(p => p.z * 1e3), Lmax = inp.geom.L * 1e3, fx = (v: number) => num(v, 0);
  const TA = P.map(p => p.TA), TB = P.map(p => p.TB), all = [...TA, ...TB];
  const lo = Math.min(...all), hi = Math.max(...all), pad = Math.max(0.5, (hi - lo) * 0.08);
  let s = plot({ h: 360, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: lo - pad, max: hi + pad, label: t('p.T'), fmt: v => num(v, hi - lo < 5 ? 1 : 0) },
    curves: [{ x: z, y: TA, cls: 'c-cycle' }, { x: z, y: TB, cls: 'c-water' }],
    legend: [{ label: t('cs.A'), cls: 'c-cycle' }, { label: t('cs.B'), cls: 'c-water' }] });
  const c = (v: number) => Math.min(1.05, Math.max(-0.05, v));
  s += plot({ h: 240, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: -0.05, max: 1.05, label: t('p.x'), fmt: v => num(v, 1) },
    curves: [{ x: z, y: P.map(p => c(p.xA)), cls: 'c-cycle' }, { x: z, y: P.map(p => c(p.xB)), cls: 'c-water' }],
    legend: [{ label: 'x A', cls: 'c-cycle' }, { label: 'x B', cls: 'c-water' }] });
  const hA = P.map(p => p.hA), hB = P.map(p => p.hB), U = P.map(p => p.U), hmax = Math.max(...hA, ...hB);
  s += plot({ h: 280, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: 0, max: hmax * 1.1, label: t('pl.h'), fmt: v => num(v, 0) },
    curves: [{ x: z, y: hA, cls: 'c-cycle' }, { x: z, y: hB, cls: 'c-water' }, { x: z, y: U, cls: 'c-aux' }],
    legend: [{ label: 'α A', cls: 'c-cycle' }, { label: 'α B', cls: 'c-water' }, { label: 'K', cls: 'c-aux' }] });
  return s;
}

export function cascMeth(): string {
  return `<div class="meth"><h3>${L('Каскадний теплообмінник', 'Cascade heat exchanger')}</h3><p>${L(
    'Паяний пластинчастий теплообмінник між двома холодильними контурами, протиток. Сторона A — нижній ступінь: пара після компресора входить з заданою t, конденсується при tк (точка роси на вході) і виходить з заданим переохолодженням. Сторона B — верхній ступінь: рідина з заданою t перед вентилем (насичена; ентальпія на вході) або прямо задана ентальпія на вході (так приходить завдання з HTHP: рідина при своєму тиску після дроселювання), кипить при tв (точка роси на виході) і виходить з заданим перегрівом. Обидві витрати невідомі; їх дає одне навантаження. Розрахунок іде по довжині каналу від входу A (там же вихід B), обидві сторони — в ентальпіях, з місцевими α, стінкою, тертям і прискоренням. Відношення витрат B/A — з енергетичного балансу при цільових станах, витрата A — за переохолодженням на виході (корінь за ln m), відношення уточнюється з тисками на виходах. Нев’язка балансу на вході B показується попередженням, якщо більша за 1 %.',
    'Brazed plate heat exchanger between two refrigeration circuits, counterflow. Side A is the low stage: discharge vapour enters at the given t, condenses at tc (dew point at the inlet) and leaves with the given subcooling. Side B is the high stage: liquid at the given t before its valve (saturated; the inlet enthalpy), or the inlet enthalpy given directly (as an HTHP duty brings it: liquid at its own pressure, throttled), boils at te (dew point at the outlet) and leaves with the given superheat. Both flows are unknown; one duty fixes them. The march runs along the channel from the side A inlet (where side B leaves), both sides in enthalpy, with local α, the wall, friction and acceleration. The flow ratio B/A comes from the energy balance at the target states, the side A flow from the outlet subcooling (root in ln m); the ratio is refreshed with the outlet pressures. A balance gap at the side B inlet above 1 % is shown as a warning.')}</p>`
    + `<h3>${L('Кореляції', 'Correlations')}</h3><ul>`
    + `<li>${L('Сторона A: конденсація Yan, Lio, Lin (1999) або Longo et al. (2015), зона збиття перегріву з мокрою стінкою (Webb 1998), одна фаза Martin (1996, VDI).', 'Side A: condensation Yan, Lio, Lin (1999) or Longo et al. (2015), desuperheating with a wet wall (Webb 1998), single phase Martin (1996, VDI).')}</li>`
    + `<li>${L('Сторона B: кипіння Amalfi, Vakili-Farahani, Thome (2016), після x = 0,95 лінійно до пари, перегрів Martin (1996).', 'Side B: boiling Amalfi, Vakili-Farahani, Thome (2016), beyond x = 0.95 linear to vapour, superheat Martin (1996).')}</li>`
    + `<li>${L('На ділянці: α обох сторін і K — на її початку (тепловий потік для кипіння — з попередньої ділянки); тепло — трапецією за різницями температур на кінцях ділянки, не більше, ніж сторона A може віддати до температури B; тертя — за середнім станом ділянки. Якщо невʼязка переохолодження A більша за 0,05 K, число ділянок подвоюється (до 320).', 'Per segment: both α and U at its start (the boiling heat flux from the previous segment); the heat by the trapezoid of the end temperature differences, at most what side A can give down to the B temperature; friction at the segment mean state. If the side A subcooling misses by more than 0.05 K, the segment count is doubled (up to 320).')}</li>`
    + `<li>${L('Порти: 1,4 швидкісного напору на сторону (Shah, Focke 1988), по 0,7 на вхідному й вихідному порту; tк задана на вході A (до порту), tв — на виході B (після порту).', 'Ports: 1.4 velocity heads per side (Shah, Focke 1988), 0.7 at the inlet and 0.7 at the outlet port; tc is at the side A inlet (before its port), te at the side B outlet (after its port).')}</li>`
    + `<li>${L('Обмеження: кореляції пластин отримані при G ≈ 10–100 кг/(м²·с); у малих каскадах G буває 2–5 кг/(м²·с), тоді α кипіння й конденсації менш надійні (зазвичай занижені). Розподіл між каналами не моделюється.', 'Limits: the plate correlations come from G ≈ 10–100 kg/(m²s); small cascades run at 2–5 kg/(m²s), where boiling and condensation α are less reliable (usually low). Maldistribution between channels is not modelled.')}</li></ul></div>`;
}

export function cascCsv(r: CascResult): string[][] {
  const v = (x: number) => String(+x.toPrecision(6)), c = (x: number) => Math.min(1, Math.max(0, x));
  const rows = [['z_mm', 't_A_C', 't_B_C', 'x_A', 'x_B', 'p_A_bar', 'p_B_bar', 'alpha_A_W_m2K', 'alpha_B_W_m2K', 'U_W_m2K', 'q_W_m2']];
  for (const p of r.profile) rows.push([p.z * 1e3, p.TA, p.TB, c(p.xA), c(p.xB), p.pA / 1e5, p.pB / 1e5, p.hA, p.hB, p.U, p.q].map(v));
  rows.push([]);
  rows.push(['Q_W', v(r.Q)], ['U_W_m2K', v(r.U)], ['area_m2', v(r.a.A)], ['pinch_K', v(r.pinch)]);
  for (const [n, s] of [['A', r.A], ['B', r.B]] as const) rows.push([`m_${n}_kg_h`, v(s.m * 3600)], [`t_${n}_in_C`, v(s.tIn)], [`t_${n}_out_C`, v(s.tOut)], [`p_${n}_in_bar`, v(s.pIn / 1e5)], [`p_${n}_out_bar`, v(s.pOut / 1e5)], [`dp_${n}_kPa`, v(s.dp / 1e3)], [`charge_${n}_kg`, v(s.charge)]);
  return rows;
}
