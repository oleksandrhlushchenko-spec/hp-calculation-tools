// Frost and defrost tab of the air coil: frosting in time, the frost per row, the defrost energy and power.
import type { FrostResult } from '../core/frost';
import { t, num, getLang } from './i18n';
import { plot } from './plot';

const kv = (k: string, v: string) => `<tr><th>${t(k)}</th><td>${v}</td></tr>`;
const hm = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)} ${t('u.h')} ${String(m % 60).padStart(2, '0')} ${t('u.min')}`; };
const kWs = (w: number) => `${num(w / 1e3, Math.abs(w) < 1e4 ? 2 : 1)} ${t('u.kW')}`;

export function frostPane(r: FrostResult, ms: number, errText: (e: string) => string, warnList: (w: string[]) => string[]): string {
  if (!r.ok) return `<p class="msg">${errText(r.err ?? 'err.calc')}</p>`;
  const uk = getLang() === 'uk', L = (a: string, b: string) => (uk ? a : b);
  const P = r.pts, p0 = P[0], pe = r.reason === 'time' || r.reason === 'fail' ? P[P.length - 1] : r.end;
  const warn = warnList(r.warn);
  const fan = P.some(p => Math.abs(p.V - p0.V) > 0.5);
  let s = `<div class="meth"><p class="note">${t('fr.time')} ${num(ms / 1000, 1)} s · ${P.length - 1} ${t('fr.steps')}</p>`;
  if (warn.length) s += `<div class="status warn"><ul class="stl">${warn.map(w => `<li>${w}</li>`).join('')}</ul></div>`;
  if (r.reason === 'fail') s += `<div class="status err"><div class="sth">${t('fr.r.fail')}: ${errText(r.failErr ?? 'err.calc')}</div></div>`;
  // summary
  const sum = `<table class="kvt">`
    + kv('fr.tStop', `<b>${hm(r.tStop)}</b> · ${t('fr.r.' + r.reason)}`)
    + kv('fr.M', `${num(r.def.M, 2)} ${t('u.kg')} · ${num(P.length > 1 ? (P[1].mFrost / P[1].t) : 0, 2)} ${t('u.kgh')} ${t('fr.atStart')}`)
    + kv('fr.dmax', `${num(pe.dMax * 1e3, 2)} ${t('u.mm')} · ${num(pe.block * 100, 0)} % ${t('fr.ofGap')}`)
    + kv('fr.Q', `${kWs(r.Q0)} → ${kWs(pe.Q)} · ${t('fr.mean')} ${kWs(r.Qmean)}`)
    + (fan ? kv('fr.V', `${num(p0.V, 0)} → ${num(pe.V, 0)} ${t('u.m3h')}`) : '')
    + kv('fr.dp', `${num(p0.dpAir, 0)} → ${num(pe.dpAir, 0)} ${t('u.Pa')}`)
    + kv('fr.tAo', `${num(p0.tAo, 1)} → ${num(pe.tAo, 1)} °C`)
    + '</table>';
  // defrost
  const d = r.def, kJ = (j: number) => `${num(j / 1e3, 0)} kJ (${num(j / 3.6e6, 3)} ${t('u.kWh')})`;
  let df = `<table class="kvt">` + kv('df.melt', kJ(d.Emelt)) + kv('df.metal', kJ(d.Emetal)) + (d.Eliq > 0 ? kv('df.liq', kJ(d.Eliq)) : '')
    + kv('df.use', kJ(d.Euse)) + kv('df.in', kJ(d.Ein)) + kv('df.P', `<b>${kWs(d.P)}</b>`);
  if (d.el) df += kv('df.per', `${num(d.el.per, 0)} W · ${num(d.el.perM, 0)} W/m · ${num(d.el.perCm2, 2)} W/cm²`);
  if (d.gly) {
    if (d.gly.ok) df += kv('df.gm', `${num(d.gly.m * 3600, 0)} ${t('u.kgh')} · ${num(d.gly.V, 3)} ${t('u.m3h')}`)
      + kv('df.gt', `${num(d.gly.tOut, 1)} °C`) + kv('df.gv', `${num(d.gly.v, 2)} ${t('u.ms')} · Re ${num(d.gly.Re, 0)}`) + kv('df.gdp', `${num(d.gly.dp / 1e3, 1)} ${t('u.kPa')}`)
      + (d.gly.etaF !== undefined ? kv('df.gfin', `${num(d.gly.etaF, 3)} · ${num(d.gly.hs!, 0)} W/(m²K)`) + kv('df.grout', `${num(d.gly.rOut! * 100, 0)} %`) : '');
    else df += kv('df.gm', errText(d.gly.err!));
  }
  df += r.cyc.ok === false ? kv('df.cyc', t('df.nocyc')) + '</table>' : kv('df.cyc', `${num(r.cyc.perDay, 1)} · ${t('df.pmean')} ${num(r.cyc.Pmean, 0)} W`) + kv('df.lost', `${num(r.cyc.lost * 100, 1)} %`) + '</table>';
  s += `<div class="two"><div><h3>${t('fr.h')}</h3>${sum}</div><div><h3>${t('df.h')}</h3>${df}</div></div>`;
  // charts
  const tx = P.map(p => p.t), tMax = Math.max(r.tStop, P[P.length - 1].t) || 1, fx = (v: number) => num(v, tMax < 3 ? 1 : 0);
  const vl = [{ x: r.tStop, cls: 'vline', label: t('fr.def') }];
  const qs = P.map(p => p.Q / 1e3), qmax = Math.max(...qs) * 1.1;
  s += plot({ h: 260, x: { min: 0, max: tMax, label: t('fr.t'), fmt: fx }, y: { min: 0, max: qmax, label: t('fr.qk'), fmt: v => num(v, qmax < 10 ? 1 : 0) }, vlines: vl,
    curves: [{ x: tx, y: qs, cls: 'c-cycle' }] });
  const ms2 = P.map(p => p.mFrost), mmax = Math.max(...ms2, 0.01) * 1.1;
  s += plot({ h: 220, x: { min: 0, max: tMax, label: t('fr.t'), fmt: fx }, y: { min: 0, max: mmax, label: t('fr.mk'), fmt: v => num(v, mmax < 2 ? 2 : 1) }, vlines: vl,
    curves: [{ x: tx, y: ms2, cls: 'c-water' }] });
  const dps = P.map(p => p.dpAir), dmax = Math.max(...dps) * 1.1;
  s += plot({ h: 220, x: { min: 0, max: tMax, label: t('fr.t'), fmt: fx }, y: { min: 0, max: dmax, label: t('fr.dpk'), fmt: v => num(v, 0) }, vlines: vl,
    curves: [{ x: tx, y: dps, cls: 'c-aux' }] });
  if (fan) {
    const vs = P.map(p => p.V);
    s += plot({ h: 220, x: { min: 0, max: tMax, label: t('fr.t'), fmt: fx }, y: { min: 0, max: Math.max(...vs) * 1.1, label: t('fr.vk'), fmt: v => num(v, 0) }, vlines: vl, curves: [{ x: tx, y: vs, cls: 'c-src' }] });
  }
  // rows
  s += `<h3>${t('fr.rows')}</h3><div class="tw"><table class="tt"><thead><tr><th>${t('tb.row')}</th><th>${t('fr.rm')}, ${t('u.kg')}</th><th>δ, ${t('u.mm')}</th><th>ρ, ${t('u.kgm3')}</th><th>k, W/(m·K)</th><th>${t('fr.rb')}</th><th>${t('fr.rt')}, °C</th></tr></thead><tbody>`
    + r.rows.map((w, k) => `<tr><td>${k + 1}</td><td>${num(w.m, 3)}</td><td>${num(w.delta * 1e3, 2)}</td><td>${num(w.rho, 0)}</td><td>${num(w.k, 3)}</td><td>${num(w.block * 100, 0)} %</td><td>${num(w.tFs, 1)}</td></tr>`).join('')
    + `</tbody></table></div><p class="note">${t('fr.rnote')}</p>`;
  s += `<h3>${L('Як рахується', 'How it is calculated')}</h3>`
    + `<p>${L('Кроки в часі. На кожному кроці теплообмінник рахується з тим інеєм, що вже наріс: волога, яку повітря віддає на стінці нижче 0 °C, осідає інеєм у своєму ряду. Щільність шару — Hayashi et al. (1977) за температурою поверхні інею, ρ = 650·exp(0,277·T), у межах −18,6…−5 °C, але не менше 100 кг/м³ (наше припущення: нижче ≈ −7 °C Hayashi дає дуже легкий іній, до 4 кг/м³, що не відповідає багатогодинним інтервалам морозильних випарників), або задана; теплопровідність — Lee et al. (1997). Шар звужує прохід (ребра й колірці товщі на 2δ): повітря прискорюється (j і f — для чистої геометрії при більшій швидкості) і додається опір шару δ/k. Витрата повітря стала або за кривою вентилятора dp = p0·(1 − (V/V0)²) через робочу точку чистого апарата.', 'Time steps. At each step the coil is solved with the frost it has: moisture the air gives up on a wall below 0 °C deposits as frost in its row. Layer density: Hayashi et al. (1977) by the frost-surface temperature, ρ = 650·exp(0.277·T), held within −18.6…−5 °C but not below 100 kg/m³ (our assumption: colder than about −7 °C Hayashi gives very light frost, down to 4 kg/m³, which does not match the hours-long intervals of freezer coils), or given; conductivity: Lee et al. (1997). The layer narrows the passage (fins and collars thicker by 2δ): the air speeds up (j and f of the clean geometry at the higher velocity) and the layer adds its resistance δ/k. The air flow is held, or follows the fan curve dp = p0·(1 − (V/V0)²) through the clean design point.')}</p>`
    + `<p>${L('Відтавання: іній нагріти до 0 °C і розтопити (2,05 кДж/(кг·K), 333,5 кДж/кг), ребра й труби нагріти від температури стінки до кінцевої, для охолоджувача рідини — ще й рідину в трубах; поділити на ККД відтавання (решта гріє камеру й корпус). Виміряні ККД (огляд NREL, Lu, Huang, Woods 2024): електричне ≈ 44–45 %, теплий розсіл 16–45 %, реверс циклу 56–61 %. Гліколевий контур: його трубки стоять у пакеті рівномірно між трубками холодоагенту (у режимі охолодження вони порожні, тож охолодження рахується без них). Тепло: гліколь → α всередині → ребро (кожна гліколева трубка гріє свою частку листа ребра; ККД кільцевого ребра такої ж площі за Schmidt) → шар інею до льоду при 0 °C (α = k / (δ/2): у середньому тепло проходить половину шару, поки фронт танення рухається від ребра; δ і k — на момент зупинки). ε-NTU по ходу, Δp прямих труб без калачів. Холодоагент у випарнику, піддон і корпус не враховано.', 'Defrost: frost warmed to 0 °C and melted (2.05 kJ/(kg·K), 333.5 kJ/kg), fins and tubes warmed from the wall temperature to the end temperature, and for a liquid cooler the liquid in the tubes; divided by the defrost efficiency (the rest warms the room and the casing). Measured efficiencies (NREL review, Lu, Huang, Woods 2024): electric ≈ 44–45 %, warm brine 16–45 %, reverse cycle 56–61 %. Glycol circuit: its tubes sit in the pack evenly between the refrigerant tubes (empty while cooling, so the cooling is computed without them). Heat path: glycol → inside α → fin (each glycol tube heats its share of the fin sheet; efficiency of an annular fin of the same area, Schmidt) → frost layer to ice at 0 °C (α = k / (δ/2): on average the heat crosses half the layer while the melt front moves out from the fin; δ and k at the stop). ε-NTU along the circuit, Δp of straight tubes without bends. Refrigerant in the evaporator, drain pan and casing not counted.')}</p></div>`;
  return s;
}

export function frostCsv(r: FrostResult): string[][] {
  const rows = [['t_h', 'Q_W', 'V_m3h', 'dp_air_Pa', 'frost_kg', 'delta_max_mm', 'gap_blocked', 't_air_out_C', 'm_kgh']];
  for (const p of r.pts) rows.push([p.t, p.Q, p.V, p.dpAir, p.mFrost, p.dMax * 1e3, p.block, p.tAo, p.m * 3600].map(v => String(+v.toPrecision(6))));
  return rows;
}
