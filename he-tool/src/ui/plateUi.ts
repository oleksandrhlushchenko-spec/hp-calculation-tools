// Pages of the brazed plate heat exchanger: the plate and the pack, profiles along the plate, geometry, methods.
import type { PlateResult, PlateInput } from '../core/plate';
import { t, num, getLang } from './i18n';
import { plot, esc } from './plot';

const L = (uk: string, en: string) => (getLang() === 'uk' ? uk : en);

/** the plate seen from the front (ports, chevrons, flows) and the pack from the side (channels of both sides) */
export function plateSvg(r: PlateResult, inp: PlateInput, narrow = false, nameA = inp.fluid.name, nameB = inp.sec.fluid.name): string {
  const g = inp.geom, a = r.a;
  const W = narrow ? 420 : 760, H = narrow ? 450 : 430;
  // plate front view, scaled to a fixed height
  const ph = 330, pw = Math.max(70, Math.min(210, ph * (g.W + 2 * g.Dp) / (g.L + 2 * g.Dp)));
  const x0 = narrow ? (W - pw) / 2 : 150, y0 = 40;
  const pr = Math.max(8, Math.min(pw * 0.16, ph * 0.06));
  const px1 = x0 + pr + 6, px2 = x0 + pw - pr - 6, py1 = y0 + pr + 6, py2 = y0 + ph - pr - 6;
  let o = `<svg class="scheme plate" viewBox="0 0 ${W} ${H}" role="img">`;
  o += `<rect class="pl" x="${x0}" y="${y0}" width="${pw.toFixed(1)}" height="${ph}" rx="10"/>`;
  // chevrons (herringbone): V lines across the heat transfer area
  const cy1 = py1 + pr + 6, cy2 = py2 - pr - 6, cx = x0 + pw / 2;
  const slope = Math.tan((90 - g.beta) * Math.PI / 180) * 0.6 + 0.15;
  for (let y = cy1; y < cy2; y += 14) o += `<path class="chev" d="M${(x0 + 8).toFixed(1)} ${(y + slope * (pw / 2 - 8)).toFixed(1)}L${cx.toFixed(1)} ${y.toFixed(1)}L${(x0 + pw - 8).toFixed(1)} ${(y + slope * (pw / 2 - 8)).toFixed(1)}"/>`;
  // ports: side A on the left, side B on the right; the direction depends on the duty and the arrangement
  const aDown = inp.kind !== 'evap';           // condensers, gas coolers, liquids: side A enters at the top
  const bDown = inp.arrangement === 'counter' ? !aDown : aDown;
  const ports: [number, number, 'A' | 'B', boolean][] = [
    [px1, aDown ? py1 : py2, 'A', true], [px1, aDown ? py2 : py1, 'A', false],
    [px2, bDown ? py1 : py2, 'B', true], [px2, bDown ? py2 : py1, 'B', false],
  ];
  const f1 = (v: number) => num(v, 1);
  const lbl = (side: 'A' | 'B', inl: boolean) => side === 'A'
    ? `${inl ? t('pl.in') : t('pl.out')} ${f1(inl ? r.ref.tIn : r.ref.tOut)} °C`
    : `${inl ? t('pl.in') : t('pl.out')} ${f1(inl ? r.sec.tIn : r.sec.tOut)} °C`;
  for (const [x, y, side, inl] of ports) {
    o += `<circle class="port p${side}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${pr.toFixed(1)}"/>`;
    const left = side === 'A', xe = left ? x0 - 8 : x0 + pw + 8;
    o += `<line class="iol" x1="${(x + (left ? -pr : pr)).toFixed(1)}" x2="${xe}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
    o += `<text class="io s${side}" x="${left ? xe - 4 : xe + 4}" y="${(y + 4).toFixed(1)}" text-anchor="${left ? 'end' : 'start'}">${esc(lbl(side, inl))}</text>`;
  }
  // flow arrows inside the plate
  const arr = (x: number, down: boolean, cls: string) => {
    const ya = y0 + ph / 2 - 30, yb = y0 + ph / 2 + 30, [s0, s1] = down ? [ya, yb] : [yb, ya];
    return `<line class="${cls}" x1="${x}" x2="${x}" y1="${s0}" y2="${s1}"/><path class="${cls}h" d="M${x - 6} ${s1 + (down ? -9 : 9)}L${x} ${s1}L${x + 6} ${s1 + (down ? -9 : 9)}"/>`;
  };
  o += arr(px1, aDown, 'fa') + arr(px2, bDown, 'fb');
  o += `<text class="lbl" x="${x0 + pw / 2}" y="${y0 + ph + 20}" text-anchor="middle">${num(g.W * 1e3, 0)} × ${num(g.L * 1e3, 0)} ${t('u.mm')} · β ${num(g.beta, 0)}°</text>`;
  // the pack from the side
  if (!narrow) {
    const sx = x0 + pw + 190, sw = Math.min(220, W - sx - 20), sy = y0, sh = ph;
    const nCh = g.N - 1, show = Math.min(nCh, 31);
    const cw = sw / show;
    o += `<rect class="pk" x="${sx}" y="${sy}" width="${sw.toFixed(1)}" height="${sh}"/>`;
    for (let k = 0; k < show; k++) {
      const side = (k % 2 === 0) === !(g.moreB === false) ? 'B' : 'A';
      o += `<rect class="ch c${side}" x="${(sx + k * cw).toFixed(1)}" y="${sy + 1}" width="${cw.toFixed(1)}" height="${sh - 2}"/>`;
    }
    for (let k = 0; k <= show; k++) o += `<line class="plt" x1="${(sx + k * cw).toFixed(1)}" x2="${(sx + k * cw).toFixed(1)}" y1="${sy}" y2="${sy + sh}"/>`;
    if (show < nCh) o += `<text class="lbl" x="${sx + sw / 2}" y="${sy - 8}" text-anchor="middle">${esc(L(`показано ${show} з ${nCh} каналів`, `${show} of ${nCh} channels shown`))}</text>`;
    o += `<text class="lbl" x="${sx + sw / 2}" y="${sy + sh + 20}" text-anchor="middle">${g.N} ${t('pl.plates')} · A ${a.nA} / B ${a.nB} ${t('pl.ch')}</text>`;
  }
  // legend
  const lenA = (t('pl.A') + ': ' + nameA).length, ly = narrow ? H - 30 : H - 14, lx2 = narrow ? 20 : x0 + Math.max(220, 40 + 8 * lenA), ly2 = narrow ? H - 10 : ly, lx1 = narrow ? 20 : x0;
  o += `<rect class="ch cA" x="${lx1}" y="${ly - 9}" width="14" height="10"/><text class="lbl" x="${lx1 + 20}" y="${ly}">${esc(t('pl.A'))}: ${esc(nameA)}</text>`;
  o += `<rect class="ch cB" x="${lx2}" y="${ly2 - 9}" width="14" height="10"/><text class="lbl" x="${lx2 + 20}" y="${ly2}">${esc(t('pl.B'))}: ${esc(nameB)}</text>`;
  return o + '</svg>';
}

const kv = (k: string, v: string) => `<tr><th>${k}</th><td>${v}</td></tr>`;
/** the main numbers of both sides under the drawing */
export function plateTable(r: PlateResult, inp: PlateInput): string {
  const R = r.ref, S = r.sec;
  const tp = inp.kind === 'evap' || inp.kind === 'cond';
  const A = `<table class="kvt">`
    + kv(t('k.mA'), `${num(r.m * 3600, 1)} ${t('u.kgh')}`)
    + kv(L('t вхід / вихід', 't in / out'), `${num(R.tIn, 2)} / ${num(R.tOut, 2)} °C`)
    + (tp ? kv(L('t насичення вхід / вихід', 'Saturation t in / out'), `${num(R.tSatIn, 2)} / ${num(R.tSatOut, 2)} °C`) : '')
    + (R.glide > 0.05 ? kv(L('Глайд (роса − кипіння)', 'Glide (dew − bubble)'), `${num(R.glide, 2)} K`) : '')
    + kv(L('Тиск вхід / вихід', 'Pressure in / out'), `${num(R.pIn / 1e5, 3)} / ${num(R.pOut / 1e5, 3)} ${t('u.bar')}`)
    + kv('Δp', `${num(R.dp / 1e3, 2)} ${t('u.kPa')} (${L('порти', 'ports')} ${num(R.dpPort / 1e3, 2)})`)
    + kv(L('Масова швидкість у каналі', 'Channel mass flux'), `${num(R.G, 1)} kg/(m²s)`)
    + kv(L('Швидкість у порту (max)', 'Port velocity (max)'), `${num(R.vPort, 2)} ${t('u.ms')}`)
    + kv(L('α середнє', 'Mean α'), `${num(R.hMean, 0)} W/(m²K)`)
    + kv(L('Заправка', 'Hold-up'), `${num(R.charge, R.charge < 1 ? 3 : 2)} ${t('u.kg')}`)
    + '</table>';
  const B = `<table class="kvt">`
    + kv(L('Витрата', 'Flow'), `${num(S.V, 2)} ${t('u.m3h')} · ${num(S.m * 3600, 0)} ${t('u.kgh')}`)
    + kv(L('t вхід / вихід', 't in / out'), `${num(S.tIn, 2)} / ${num(S.tOut, 2)} °C`)
    + kv('Δp', `${num(S.dp / 1e3, 2)} ${t('u.kPa')} (${L('порти', 'ports')} ${num(S.dpPort / 1e3, 2)})`)
    + kv(L('Швидкість у каналі / порту', 'Channel / port velocity'), `${num(S.vCh, 3)} / ${num(S.vPort, 2)} ${t('u.ms')}`)
    + kv('Re', num(S.Re, 0))
    + kv(L('α середнє', 'Mean α'), `${num(S.hMean, 0)} W/(m²K)`)
    + '</table>';
  const O = `<table class="kvt">`
    + kv(L('Площа', 'Area'), `${num(r.a.A, 3)} ${t('u.m2')}`)
    + kv('K (U)', `${num(r.U, 0)} W/(m²K)`) + kv('UA', `${num(r.UA, 0)} W/K`)
    + kv(L('Середній ΔT = Q/UA', 'Mean ΔT = Q/UA'), `${num(r.lmtd, 2)} K`)
    + kv(L('Найменший ΔT (пінч)', 'Smallest ΔT (pinch)'), `${num(r.pinch, 2)} K`)
    + (tp ? kv(L('Двофазна частина площі', 'Two-phase share of area'), `${num(r.areaTP * 100, 0)} %`) : '')
    + '</table>';
  return `<div class="three"><div><h3>${t('pl.A')}</h3>${A}</div><div><h3>${t('pl.B')}</h3>${B}</div><div><h3>${L('Разом', 'Overall')}</h3>${O}</div></div>`;
}

export function plateProfiles(r: PlateResult, inp: PlateInput): string {
  const P = r.profile; if (!P.length) return '';
  const z = P.map(p => p.z * 1e3), Lmax = inp.geom.L * 1e3;
  const TA = P.map(p => p.TA), TB = P.map(p => p.TB), all = [...TA, ...TB];
  const lo = Math.min(...all), hi = Math.max(...all), pad = Math.max(0.5, (hi - lo) * 0.08);
  const fx = (v: number) => num(v, 0);
  let s = plot({ h: 360, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: lo - pad, max: hi + pad, label: t('p.T'), fmt: v => num(v, hi - lo < 5 ? 1 : 0) },
    curves: [{ x: z, y: TA, cls: 'c-cycle' }, { x: z, y: TB, cls: 'c-water' }],
    legend: [{ label: t('pl.A'), cls: 'c-cycle' }, { label: t('pl.B'), cls: 'c-water' }] });
  if (inp.kind === 'evap' || inp.kind === 'cond') {
    const x = P.map(p => Math.min(1.05, Math.max(-0.05, p.x)));
    s += plot({ h: 240, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: -0.05, max: 1.05, label: t('p.x'), fmt: v => num(v, 1) }, curves: [{ x: z, y: x, cls: 'c-lp' }] });
  }
  const hA = P.map(p => p.hA), hB = P.map(p => p.hB), U = P.map(p => p.U), hmax = Math.max(...hA, ...hB);
  s += plot({ h: 280, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: 0, max: hmax * 1.1, label: t('pl.h'), fmt: v => num(v, 0) },
    curves: [{ x: z, y: hA, cls: 'c-cycle' }, { x: z, y: hB, cls: 'c-water' }, { x: z, y: U, cls: 'c-aux' }],
    legend: [{ label: 'α A', cls: 'c-cycle' }, { label: 'α B', cls: 'c-water' }, { label: 'K', cls: 'c-aux' }] });
  const p = P.map(q => q.p / 1e5), plo = Math.min(...p), phi = Math.max(...p), pp = Math.max(0.005, (phi - plo) * 0.1);
  s += plot({ h: 220, x: { min: 0, max: Lmax, label: t('pl.z'), fmt: fx }, y: { min: plo - pp, max: phi + pp, label: t('p.p'), fmt: v => num(v, phi - plo < 0.2 ? 3 : 2) }, curves: [{ x: z, y: p, cls: 'c-aux' }] });
  return s;
}

export function plateGeo(r: PlateResult, inp: PlateInput): string {
  const g = inp.geom, a = r.a;
  return `<div class="two"><div><h3>${L('Пластина', 'Plate')}</h3><table class="kvt">`
    + kv(L('Канал L × W', 'Channel L × W'), `${num(g.L * 1e3, 0)} × ${num(g.W * 1e3, 0)} ${t('u.mm')}`)
    + kv(L('Глибина гофра / крок', 'Pressing depth / pitch'), `${num(g.b * 1e3, 2)} / ${num(g.lam * 1e3, 1)} ${t('u.mm')}`)
    + kv(L('Коефіцієнт збільшення площі Φ', 'Enlargement factor Φ'), num(a.phi, 3))
    + kv(L('Гідравлічний діаметр 2b/Φ', 'Hydraulic diameter 2b/Φ'), `${num(a.Dh * 1e3, 2)} ${t('u.mm')}`)
    + kv(L('Площа перерізу каналу', 'Channel flow area'), `${num(a.Ach * 1e6, 1)} мм²`)
    + kv(L('Площа однієї пластини', 'Area of one plate'), `${num(a.Aplate, 4)} ${t('u.m2')}`)
    + kv(L('Порт', 'Port'), `Ø ${num(g.Dp * 1e3, 1)} ${t('u.mm')}, ${num(a.Aport * 1e6, 0)} мм²`)
    + kv(L('Стінка', 'Wall'), `${num(g.t * 1e3, 2)} ${t('u.mm')}, λ ${num(g.kPlate, 0)} W/(m K)`)
    + `</table></div><div><h3>${L('Пакет', 'Pack')}</h3><table class="kvt">`
    + kv(L('Пластин / теплообмінних', 'Plates / heat transfer plates'), `${g.N} / ${g.N - 2}`)
    + kv(L('Каналів A / B', 'Channels A / B'), `${a.nA} / ${a.nB}`)
    + kv(L('Площа теплообміну', 'Heat transfer area'), `${num(a.A, 3)} ${t('u.m2')}`)
    + kv(L('Об’єм сторони A / B', 'Volume of side A / B'), `${num(a.Vch * a.nA * 1e3, 3)} / ${num(a.Vch * a.nB * 1e3, 3)} л`)
    + '</table></div></div>';
}

export function plateMeth(): string {
  return `<div class="meth"><h3>${L('Модель', 'Model')}</h3><p>${L(
    'Паяний пластинчастий теплообмінник, один хід, протиток або прямоток. Пакет з N пластин має N − 1 каналів; сторони A (робоче тіло) і B (вода, гліколь) чергуються, у кожному каналі стороні дістається однакова витрата. Довжина каналу поділена на ділянки; на кожній з місцевих α обох сторін і стінки визначається K і тепло (крок трапецією), ділянка, у якій сторона A змінює фазу, ділиться точно на межі фаз, тиск сторони A падає з тертям і прискоренням. У протитоці температура сторони B на виході знаходиться пристрілкою, тиск на вході — ітераціями, витрата сторони A — за заданим станом на виході. Площа теплообміну: (N − 2)·Φ·L·W.',
    'Brazed plate heat exchanger, single pass, counter or parallel flow. A pack of N plates has N − 1 channels; side A (refrigerant) and side B (water, glycol) alternate and every channel of a side carries the same flow. The channel length is cut into segments; in each, the local α of both sides and the wall give U and the heat (trapezoidal step), a segment where side A changes phase is split exactly at the phase boundary; side A loses pressure by friction and acceleration. In counterflow the side B outlet temperature is found by shooting, the inlet pressure by iteration, the side A flow from the outlet target. Heat transfer area: (N − 2)·Φ·L·W.')}</p>`
    + `<h3>${L('Кореляції', 'Correlations')}</h3><ul>`
    + `<li>${L('Одна фаза (обидві сторони)', 'Single phase (both sides)')}: Martin H. (1996) Chem. Eng. Process. 35:301–310, ${L('у формі VDI Heat Atlas (2010)', 'in the VDI Heat Atlas (2010) form')}: Nu = 0,122 Pr^⅓ (ξ Re² sin 2φ)^0,374; ${L('тертя ξ за Martin', 'friction ξ by Martin')}.</li>`
    + `<li>${L('Кипіння', 'Boiling')}: Amalfi R.L., Vakili-Farahani F., Thome J.R. (2016) Int. J. Refrig. 61:185–203 (α ${L('і тертя', 'and friction')}); ${L('після x = 0,95 — лінійно до пари', 'beyond x = 0.95 linear to vapour')}.</li>`
    + `<li>${L('Конденсація', 'Condensation')}: Yan Y.Y., Lio H.C., Lin T.F. (1999) Int. J. Heat Mass Transfer 42:1137–1146 (${L('типово', 'default')}) ${L('або', 'or')} Longo G.A., Righetti G., Zilio C. (2015) Int. J. Heat Mass Transfer 82:530–536; ${L('тертя — гомогенна модель', 'friction by the homogeneous model')}.</li>`
    + `<li>${L('Зона збиття перегріву: якщо стінка холодніша за насичення, пара конденсується на ній (Webb 1998).', 'Desuperheating zone: if the wall is below saturation, vapour condenses on it (Webb 1998).')}</li>`
    + `<li>${L('Суміші хладагентів (готові й свої): властивості CoolProp як справжньої суміші з параметрами взаємодії (де їх немає — лінійне правило змішування, з попередженням); там, де CoolProp не дає в’язкості чи теплопровідності суміші — з чистих компонентів (Arrhenius, Wilke, Vredeveld), поверхневий натяг — мольне середнє. Глайд знижує α: кипіння — Thome J.R., Shakir S. (1987) AIChE Symp. Ser. 83(257):46–51 (поправка на весь α, обережно); конденсація — Silver (1947), Bell K.J., Ghaly M.A. (1973) AIChE Symp. Ser. 69(131):72–79 (опір парової фази). t кипіння задається як точка роси на виході, t конденсації — точка роси на вході.', 'Refrigerant mixtures (ready blends and own): CoolProp properties of the real mixture with its interaction parameters (where none exist, the linear mixing rule, with a warning); where CoolProp has no mixture viscosity or conductivity, from the pure components (Arrhenius, Wilke, Vredeveld); surface tension mole-averaged. The glide lowers α: boiling by Thome J.R., Shakir S. (1987) AIChE Symp. Ser. 83(257):46–51 (applied to the whole α, conservative); condensation by Silver (1947), Bell K.J., Ghaly M.A. (1973) AIChE Symp. Ser. 69(131):72–79 (vapour-phase resistance). The evaporating t is the dew point at the outlet, the condensing t the dew point at the inlet.')}</li>`
    + `<li>${L('Φ і гідравлічний діаметр', 'Φ and hydraulic diameter')}: Martin (1996). ${L('Втрати в портах', 'Port losses')}: 1,4 ${L('швидкісного напору', 'velocity heads')}, Shah &amp; Focke (1988).</li>`
    + `<li>${L('Не моделюються: розподільник на вході випарника, нерівномірність між каналами, статичний напір.', 'Not modelled: the evaporator inlet distributor, maldistribution between channels, static head.')}</li></ul>`
    + `<h3>${L('Перевірка', 'Verification')}</h3><p>${L(
      'Порівняно з підбором Hexonic CAIRO (5 випадків, геометрія пластин відновлена за швидкостями й Re з його звіту, кут і крок гофра невідомі): потрібна площа на 7–17 % більша, ніж у CAIRO (випарник R290 і конденсатори R290, R134a), тобто модель консервативна. Коефіцієнти тепловіддачі води у CAIRO приблизно в 1,5 раза вищі, ніж за Martin; є множники α для калібрування під конкретні пластини.',
      'Compared with Hexonic CAIRO selections (5 cases; plate geometry rebuilt from the velocities and Re of its report, chevron angle and pitch unknown): the model needs 7–17 % more area than CAIRO (R290 evaporator, R290 and R134a condensers), so it is conservative. CAIRO water-side coefficients are about 1.5 times those of Martin; α multipliers allow calibration to particular plates.')}</p>`
    + `<h3>${L('Джерела коду й ліцензії', 'Code sources and licences')}</h3><p>${L('Код написано заново за статтями. Формули звірено з бібліотеками ht і fluids (C. Bell, ліцензія MIT) та відкритими реалізаціями LaboThapPy (Apache 2.0) і H. Wu (MIT).', 'The code is written anew from the papers. Formulas were checked against the ht and fluids libraries (C. Bell, MIT licence) and the open implementations LaboThapPy (Apache 2.0) and H. Wu (MIT).')}</p></div>`;
}

export function plateCsv(r: PlateResult): string[][] {
  const rows = [['z_mm', 't_A_C', 't_B_C', 'x', 'p_bar', 'alpha_A_W_m2K', 'alpha_B_W_m2K', 'U_W_m2K', 'q_W_m2']];
  for (const p of r.profile) rows.push([p.z * 1e3, p.TA, p.TB, p.x, p.p / 1e5, p.hA, p.hB, p.U, p.q].map(v => String(+v.toPrecision(6))));
  return rows;
}
