// Schemes of the cycles as SVG: refrigerant loops with compressor(s), valves, gas cooler / condenser, evaporator,
// IHX, flash tank, cascade exchanger; the chains as block diagrams of the machines with the water temperatures.
import type { Result, Circuit, Inputs } from '../core/cycle';
import { t, num } from './i18n';
import { esc } from './plot';
import { pointNo } from './points';

const T = (x: number, y: number, s: string, cls: string, anchor = 'middle') => `<text class="${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${esc(s)}</text>`;
const L = (d: string, cls: string) => `<path class="${cls}" d="${d}" fill="none"/>`;
/** arrow head at (x, y) pointing in a direction: r right, l left, u up, d down */
function arrow(x: number, y: number, dir: 'r' | 'l' | 'u' | 'd', cls: string): string {
  const s = 6, p = { r: [[x, y], [x - s * 1.6, y - s], [x - s * 1.6, y + s]], l: [[x, y], [x + s * 1.6, y - s], [x + s * 1.6, y + s]], u: [[x, y], [x - s, y + s * 1.6], [x + s, y + s * 1.6]], d: [[x, y], [x - s, y - s * 1.6], [x + s, y - s * 1.6]] }[dir];
  return `<polygon class="${cls}" points="${p.map(q => q.join(',')).join(' ')}"/>`;
}
const box = (x0: number, y0: number, x1: number, y1: number, label: string) => `<rect class="eq" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="4"/>` + (label ? T((x0 + x1) / 2, y0 - 8, label, 'eql') : '');
function comp(x: number, y: number, label: string): string {
  const r = 26;
  return `<circle class="eq" cx="${x}" cy="${y}" r="${r}"/><path class="cmpl" d="M${x - r * 0.8} ${y + r * 0.55} L${x + r * 0.8} ${y + r * 0.28} M${x - r * 0.8} ${y - r * 0.55} L${x + r * 0.8} ${y - r * 0.28}" fill="none"/>` + T(x + r + 6, y + 4, label, 'eqc', 'start');
}
function valve(x: number, y: number, label: string): string {
  const s = 10;
  return `<polygon class="valve" points="${x - s},${y - s} ${x + s},${y - s} ${x - s},${y + s} ${x + s},${y + s}"/>` + T(x - s - 6, y + 4, label, 'eqc', 'end');
}
/** point number badge and, beside it, the state */
function badge(x: number, y: number, c: Circuit, id: string, nos: Record<string, string>, side: 'l' | 'r' = 'r'): string {
  const p = c.pts[id]; if (!p) return '';
  const n = nos[id] ?? id, w = 8 + n.length * 7;
  let s = `<rect class="badge" x="${x - w / 2}" y="${y - 9}" width="${w}" height="18" rx="9"/>` + T(x, y + 4, n, 'badget');
  const v = `${num(p.p / 1e5, 1)} ${t('u.bar')} · ${num(p.T, 1)} °C`;
  s += T(side === 'r' ? x + w / 2 + 5 : x - w / 2 - 5, y + 4, v, 'eqv', side === 'r' ? 'start' : 'end');
  return s;
}

interface LoopOpts { c: Circuit; x0: number; x1: number; xL: number; xR: number; yTop: number; yBot: number; cls: string; ihx: boolean;
  topLabel: string; botLabel: string; cm: string; ev: string; ihxL: string; boxTop: boolean; boxBot: boolean }
/** a single-stage refrigerant loop: the top exchanger (refrigerant right -> left), the compressor on the right,
 *  the valve on the left, the bottom exchanger (refrigerant left -> right); the IHX on the left column */
function loop(o: LoopOpts): string {
  const { c, x0, x1, xL, xR, yTop, yBot, cls } = o, nos = pointNo(c), hi = 'l-hp', lo = 'l-lp';
  let s = '';
  if (o.boxTop) s += box(x0, yTop - 26, x1, yTop + 26, o.topLabel);
  if (o.boxBot) s += box(x0, yBot - 26, x1, yBot + 26, o.botLabel);
  const yc = (yTop + yBot) / 2 + 30;    // compressor
  // discharge: compressor top -> up -> into the top exchanger from the right
  s += L(`M${xR} ${yc - 26} V${yTop + 8} H${x1}`, hi) + arrow(x1 + 2, yTop + 8, 'l', 'a-hp');
  // liquid: top exchanger left end -> left column -> valve
  const yV = yBot - 58;
  if (o.ihx) {
    const ix0 = xL - 28, ix1 = xL + 50, iy0 = yc - 40, iy1 = yc + 40;   // IHX level with the compressor: no crossing lines
    s += L(`M${x0} ${yTop + 8} H${xL} V${iy0}`, hi) + `<rect class="eq" x="${ix0}" y="${iy0}" width="${ix1 - ix0}" height="${iy1 - iy0}" rx="4"/>` + T(ix0 - 6, iy0 + 14, o.ihxL, 'eqc', 'end');
    s += L(`M${xL} ${iy0} V${iy1}`, hi + ' thin') + L(`M${xL} ${iy1} V${yV - 10}`, hi);
    s += L(`M${xL} ${yV + 10} V${yBot - 8} H${x0}`, lo) + arrow(x0 - 2, yBot - 8, 'r', 'a-lp');
    // evaporator outlet -> back along the bottom -> IHX cold side (upwards) -> compressor suction
    const xc = xL + 30, yr = iy1 + 18, ys = iy0 - 12;
    s += L(`M${x1} ${yBot - 8} H${xR - 40} V${yr} H${xc} V${iy1}`, lo) + L(`M${xc} ${iy1} V${iy0}`, lo + ' thin') + L(`M${xc} ${iy0} V${ys} H${xR - 60} V${yc} H${xR - 26}`, lo) + arrow(xR - 27, yc, 'r', 'a-lp');
    s += badge(xR - 40, (yBot - 8 + yr) / 2 + 6, c, '1e', nos, 'l') + badge(xR - 60, (ys + yc) / 2, c, '1', nos, 'l') + badge(xL, iy1 + (yV - 10 - iy1) / 2, c, '3x', nos, 'l');
  } else {
    s += L(`M${x0} ${yTop + 8} H${xL} V${yV - 10}`, hi);
    s += L(`M${xL} ${yV + 10} V${yBot - 8} H${x0}`, lo) + arrow(x0 - 2, yBot - 8, 'r', 'a-lp');
    s += L(`M${x1} ${yBot - 8} H${xR} V${yc + 26}`, lo) + arrow(xR, yc + 27, 'u', 'a-lp');
    s += badge(xR, (yBot - 8 + yc + 26) / 2 + 4, c, '1', nos);
  }
  s += valve(xL, yV, t('s.val')) + comp(xR, yc, o.cm);
  s += badge(xR, (yTop + 8 + yc - 26) / 2, c, '2', nos) + badge((x0 + xL) / 2 - 10, yTop + 8 + 30, c, '3', nos, 'r') + badge(xL, yV + 30, c, '4', nos, 'l');
  void cls; void o.ev;
  return s;
}
/** two-stage loop with the flash tank on the left */
function ecoLoop(c: Circuit, x0: number, x1: number, xL: number, xR: number, yTop: number, yBot: number, ihx: boolean): string {
  const nos = pointNo(c), hi = 'l-hp', mp = 'l-mp', lo = 'l-lp';
  let s = '';
  const yHP = yTop + 110, ft0 = yTop + 170, ft1 = yTop + 250, yF = ft0 + 14;      // HP compressor, flash tank, flash gas
  const iy0 = ft1 + 24, iy1 = ft1 + 84, yLP = ihx ? (iy0 + iy1) / 2 : yBot - 110;   // IHX, LP compressor
  // HP discharge
  s += L(`M${xR} ${yHP - 26} V${yTop + 8} H${x1}`, hi) + arrow(x1 + 2, yTop + 8, 'l', 'a-hp');
  // gas cooler outlet -> valve 1 -> flash tank
  const yV1 = yTop + 72;
  s += L(`M${x0} ${yTop + 8} H${xL} V${yV1 - 10}`, hi) + L(`M${xL} ${yV1 + 10} V${ft0}`, mp);
  s += `<rect class="eq" x="${xL - 22}" y="${ft0}" width="44" height="${ft1 - ft0}" rx="14"/>` + T(xL - 28, ft0 + 16, t('s.ft'), 'eqc', 'end');
  // flash gas -> mixing with the LP discharge -> HP suction
  s += L(`M${xL + 22} ${yF} H${xR}`, mp) + `<circle class="node" cx="${xR}" cy="${yF}" r="4"/>`;
  s += L(`M${xR} ${yLP - 26} V${yHP + 26}`, mp) + arrow(xR, yHP + 27, 'u', 'a-mp');
  // liquid from the tank -> (IHX) -> valve 2 -> evaporator
  const yV2 = yBot - 52;
  if (ihx) {
    const xc = xL + 30;
    s += L(`M${xL} ${ft1} V${iy0}`, mp) + `<rect class="eq" x="${xL - 28}" y="${iy0}" width="78" height="${iy1 - iy0}" rx="4"/>` + T(xL - 34, iy0 + 14, t('s.ihx'), 'eqc', 'end');
    s += L(`M${xL} ${iy0} V${iy1}`, mp + ' thin') + L(`M${xL} ${iy1} V${yV2 - 10}`, mp);
    // evaporator outlet -> under the LP compressor -> IHX cold side (upwards) -> LP suction at the IHX level
    const yr = iy1 + 18, ys = iy0 - 12;
    s += L(`M${x1} ${yBot - 8} H${xR - 44} V${yr} H${xc} V${iy1}`, lo) + L(`M${xc} ${iy1} V${iy0}`, lo + ' thin') + L(`M${xc} ${iy0} V${ys} H${xR - 64} V${yLP} H${xR - 26}`, lo) + arrow(xR - 27, yLP, 'r', 'a-lp');
    s += badge(xR - 44, (yBot - 8 + yr) / 2 + 6, c, '1e', nos, 'l') + badge(xR - 64, (ys + yLP) / 2, c, '1', nos, 'l') + badge(xL, (iy1 + yV2 - 10) / 2, c, '6x', nos, 'l');
  } else {
    s += L(`M${xL} ${ft1} V${yV2 - 10}`, mp);
    s += L(`M${x1} ${yBot - 8} H${xR} V${yLP + 26}`, lo) + arrow(xR, yLP + 27, 'u', 'a-lp') + badge(xR, (yBot - 8 + yLP + 26) / 2 + 4, c, '1', nos);
  }
  s += L(`M${xL} ${yV2 + 10} V${yBot - 8} H${x0}`, lo) + arrow(x0 - 2, yBot - 8, 'r', 'a-lp');
  s += valve(xL, yV1, t('s.val1')) + valve(xL, yV2, t('s.val2')) + comp(xR, yHP, t('s.cmhp')) + comp(xR, yLP, t('s.cmlp'));
  s += badge(xR, (yTop + 8 + yHP - 26) / 2, c, '2', nos) + badge(xR, (yF + yHP + 26) / 2, c, 'mx', nos) + badge(xR, (yF + yLP - 26) / 2, c, '2L', nos)
    + badge((x0 + xL) / 2 - 10, yTop + 8 + 30, c, '3', nos) + badge(xL, (yV1 + 10 + ft0) / 2, c, '5', nos, 'l') + badge((xL + xR) / 2, yF - 16, c, '7', nos)
    + badge(xL, yV2 + 28, c, '4', nos, 'l') + (ihx ? '' : badge(xL, ft1 + 16, c, '6', nos, 'l'));
  return s;
}
/** water through an exchanger: in on the left, out on the right (counterflow to the refrigerant of the top box) */
function waterLine(x0: number, x1: number, y: number, tin: number, tout: number, cls: 'w' | 's', rev = false, note = ''): string {
  const a = rev ? x1 + 60 : x0 - 60, b = rev ? x0 - 60 : x1 + 60;
  const lab = cls === 'w' ? 'wv' : 'sv';
  return L(`M${a} ${y} H${b}`, `l-${cls}`) + arrow(b + (rev ? -2 : 2), y, rev ? 'l' : 'r', `a-${cls}`)
    + T(a + (rev ? 4 : -4), y - 8, `${num(tin, 1)} °C`, lab, rev ? 'end' : 'start') + T(b + (rev ? 4 : -4), y - 8, `${num(tout, 1)} °C`, lab, rev ? 'start' : 'end')
    // the medium, beside the outlet end outside the exchanger
    + (note ? T(rev ? b - 6 : b + 14, y + 4, note, lab, rev ? 'end' : 'start') : '');
}
/** the source and sink lines: water, air or steam */
function srcLine(i: Inputs, x0: number, x1: number, y: number): string {
  const air = i.srcM === 'air';
  return waterLine(x0, x1, y, i.Tsi, air ? i.Tsi - i.dTa : i.Tso, 's', true, air ? `${t('s.air')}, φ ${num(i.RH, 0)} %` : '');
}
function sinkLine(i: Inputs, r: Result, x0: number, x1: number, y: number): string {
  if (i.sinkM === 'steam' && r.steam) return waterLine(x0, x1, y, i.Tf, r.steam.Ts, 'w', false, `${t('s.steam')} ${num(i.ps, 2)} ${t('u.bar')}`);
  return waterLine(x0, x1, y, i.Twi, i.Two, 'w', false, i.sinkM === 'air' ? `${t('s.air')}, φ ${num(i.RHs, 0)} %` : '');
}
/** the source and sink names and ranges of a chain: water, air or steam */
const srcO = (i: Inputs) => (i.srcM === 'air' ? i.Tsi - i.dTa : i.Tso);
const srcN = (i: Inputs) => (i.srcM === 'air' ? `${t('s.src')} (${t('s.air')}, φ ${num(i.RH, 0)} %)` : t('s.src'));
const sinkN = (i: Inputs, r: Result) => (i.sinkM === 'steam' && r.steam ? `${t('s.steam')} ${num(i.ps, 2)} ${t('u.bar')}: ${num(i.Tf, 1)} → ${num(r.steam.Ts, 1)} °C`
  : `${i.sinkM === 'air' ? `${t('s.air')} (φ ${num(i.RHs, 0)} %)` : t('s.sink')}: ${num(i.Twi, 1)} → ${num(i.Two, 1)} °C`);

export function scheme(i: Inputs, r: Result): string {
  if (!r.ok) return '';
  if (r.cyc === 'chainE' || r.cyc === 'chainEC' || r.cyc === 'chainC') return chainScheme(i, r);
  if (r.cyc === 'cascade') {
    const [cL, cH] = r.circuits, W = 820, H = 940, x0 = 250, x1 = 540, xL = 130, xR = 660;
    let s = '';
    const yW = 90, yC = 470, yS = 850;
    s += box(x0, yW - 26, x1, yW + 26, t(i.sinkM === 'steam' ? 'hx.GCs' : 's.gc')) + sinkLine(i, r, x0, x1, yW - 12);
    s += box(x0, yC - 26, x1, yC + 26, t('s.cas'));
    s += box(x0, yS - 26, x1, yS + 26, t(i.srcM === 'air' ? 'hx.EVAPa' : 's.evap')) + srcLine(i, x0, x1, yS + 14);
    s += loop({ c: cH, x0, x1, xL, xR, yTop: yW, yBot: yC - 4, cls: 'hp', ihx: i.ihx === 'on', topLabel: '', botLabel: '', cm: t('s.cmH'), ev: '', ihxL: t('s.ihx'), boxTop: false, boxBot: false });
    s += loop({ c: cL, x0, x1, xL, xR, yTop: yC + 4, yBot: yS, cls: 'lp', ihx: i.ihxL === 'on', topLabel: '', botLabel: '', cm: t('s.cmL'), ev: '', ihxL: t('s.ihx'), boxTop: false, boxBot: false });
    // circuit names inside their loops, under the top exchanger
    s += T((x0 + x1) / 2, yW + 70, `${t('s.high')}: ${cH.fluid}`, 'eqt') + T((x0 + x1) / 2, yC + 74, `${t('s.low')}: ${cL.fluid}`, 'eqt');
    return `<svg class="scheme" viewBox="0 0 ${W} ${H}" role="img">${s}</svg>`;
  }
  const c = r.circuits[0], eco = !!c.pts['mx'], W = 820, H = eco ? 640 : 520, x0 = 250, x1 = 540, xL = 130, xR = 660;
  const yTop = 90, yBot = H - 60;
  let s = box(x0, yTop - 26, x1, yTop + 26, t(i.sinkM === 'steam' ? 'hx.GCs' : 's.gc')) + sinkLine(i, r, x0, x1, yTop - 12);
  s += box(x0, yBot - 26, x1, yBot + 26, t(i.srcM === 'air' ? 'hx.EVAPa' : 's.evap')) + srcLine(i, x0, x1, yBot + 14);
  s += eco ? ecoLoop(c, x0, x1, xL, xR, yTop, yBot, !!c.pts['1e'])
    : loop({ c, x0, x1, xL, xR, yTop, yBot, cls: 'hp', ihx: !!c.pts['1e'], topLabel: '', botLabel: '', cm: t('s.cm'), ev: '', ihxL: t('s.ihx'), boxTop: false, boxBot: false });
  s += T((x0 + x1) / 2, H - 10, c.fluid, 'eqt');
  return `<svg class="scheme" viewBox="0 0 ${W} ${H}" role="img">${s}</svg>`;
}

/** chains: the machines as blocks; the source passes their evaporators in series (hottest first), the heated water
 *  passes the gas coolers in parallel or in series */
function chainScheme(i: Inputs, r: Result): string {
  const ms = r.machines!, N = ms.length, bw = 150, gap = 40, W = Math.max(820, 120 + N * (bw + gap)), H = 490;
  const xs = (k: number) => 80 + k * (bw + gap);
  const ySrc = 400, yM0 = 150, yM1 = 330, ySink = 70;
  let s = '';
  ms.forEach((m, k) => {
    const x = xs(k), c = r.circuits[k];
    s += `<rect class="eq" x="${x}" y="${yM0}" width="${bw}" height="${yM1 - yM0}" rx="6"/>` + T(x + bw / 2, yM0 + 24, `${t('s.mach')} ${k + 1}`, 'eqt');
    const lines = [`COP ${num(m.COP, 3)}`, `Qh ${num(m.Qh / 1e3, 1)} ${t('u.kW')}`, `N ${num(m.W / 1e3, 1)} ${t('u.kW')}`, `p ${num(m.pe / 1e5, 1)} / ${num(m.pc / 1e5, 1)} ${t('u.bar')}`, `t₂ ${num(m.T2, 1)} °C`];
    if (c.pm) lines.push(`pm ${num(c.pm / 1e5, 1)} ${t('u.bar')}`);
    lines.forEach((l, j) => { s += T(x + bw / 2, yM0 + 50 + j * 19, l, 'eqv'); });
    // evaporator stub on the source line
    s += L(`M${x + bw / 2} ${yM1} V${ySrc - 10}`, 'l-lp') + `<rect class="eq" x="${x + 20}" y="${ySrc - 12}" width="${bw - 40}" height="24" rx="3"/>` + T(x + bw / 2, ySrc + 26, `${t('s.evs')} ${k + 1}`, 'eqc');
    // gas cooler stub
    s += L(`M${x + bw / 2} ${yM0} V${ySink + 14}`, 'l-hp') + `<rect class="eq" x="${x + 20}" y="${ySink - 12}" width="${bw - 40}" height="24" rx="3"/>` + T(x + bw / 2, ySink + 4, `${t('s.gcs')} ${k + 1}`, 'eqc');
  });
  if (r.cyc === 'chainC') {
    // parallel: a source header under the evaporators, every branch Tsi -> Tso
    s += L(`M40 ${ySrc + 50} H${xs(N - 1) + bw + 40}`, 'l-s') + T(40, ySrc + 70, `${srcN(i)}: ${num(i.Tsi, 1)} → ${num(srcO(i), 1)} °C (${t('s.par')})`, 'sv', 'start');
    ms.forEach((_, k) => { s += L(`M${xs(k) + bw / 2 + 30} ${ySrc + 50} V${ySrc + 12}`, 'l-s'); });
  } else {
    // source: left (hottest) -> right through all evaporators
    s += L(`M40 ${ySrc} H${xs(N - 1) + bw + 40}`, 'l-s') + arrow(xs(N - 1) + bw + 42, ySrc, 'r', 'a-s');
    s += T(40, ySrc + 46, `${t('s.src')} ${num(i.Tsi, 1)} °C`, 'sv', 'start');
    if (i.srcM === 'air') s += T(40, ySrc + 68, `${t('s.air')}, φ ${num(i.RH, 0)} %`, 'sv', 'start');
    ms.forEach((m, k) => { if (k < N - 1) s += T(xs(k) + bw + gap / 2, ySrc + 46, `${num(m.Tso, 1)}`, 'sv'); });
    s += T(xs(N - 1) + bw + 40, ySrc + 46, `${num(srcO(i), 1)} °C`, 'sv', 'end');
  }
  if (r.cyc === 'chainE') {
    // parallel: supply header on top, every branch Twi -> Two
    s += L(`M40 ${ySink - 40} H${xs(N - 1) + bw + 40}`, 'l-w') + T(40, ySink - 48, `${sinkN(i, r)} (${t('s.par')})`, 'wv', 'start');
    ms.forEach((_, k) => { s += L(`M${xs(k) + bw / 2} ${ySink - 40} V${ySink - 12}`, 'l-w'); });
  } else {
    // series: the water passes the gas coolers in the order of its heating
    const order = ms.map((_, k) => k).sort((a, b) => ms[a].Twi - ms[b].Twi);
    s += T(40, ySink - 48, `${sinkN(i, r)} (${t(r.cyc === 'chainC' ? 's.ser' : 's.ser.c')})`, 'wv', 'start');
    // the water runs along the gas cooler row: in at the first, between neighbours, out of the last
    const fwd = order[0] < order[N - 1], dir = fwd ? 'r' : 'l', e0 = (k: number) => fwd ? xs(k) + 20 : xs(k) + bw - 20, e1 = (k: number) => fwd ? xs(k) + bw - 20 : xs(k) + 20;
    const xin = fwd ? 40 : xs(N - 1) + bw + 40, xout = fwd ? xs(N - 1) + bw + 40 : 40;
    s += L(`M${xin} ${ySink} H${e0(order[0])}`, 'l-w') + arrow(e0(order[0]) + (fwd ? -1 : 1), ySink, dir, 'a-w') + T(xin, ySink - 20, `${num(i.Twi, 1)} °C`, 'wv', fwd ? 'start' : 'end');
    order.forEach((k, j) => {
      const nx = j < N - 1 ? e0(order[j + 1]) : xout;
      s += L(`M${e1(k)} ${ySink} H${nx}`, 'l-w') + arrow(nx + (fwd ? -1 : 1), ySink, dir, 'a-w');
      s += j < N - 1 ? T((e1(k) + nx) / 2, ySink - 20, num(ms[k].Two, 1), 'wv') : T(xout, ySink - 20, `${num(i.Two, 1)} °C`, 'wv', fwd ? 'end' : 'start');
    });
  }
  const fr = r.cyc === 'chainC' || i.srcM === 'air';   // the air note takes the left corner
  s += T(fr ? xs(N - 1) + bw + 40 : 40, H - 12, r.circuits[0].fluid, 'eqt', fr ? 'end' : 'start');
  return `<svg class="scheme" viewBox="0 0 ${W} ${H}" role="img">${s}</svg>`;
}
