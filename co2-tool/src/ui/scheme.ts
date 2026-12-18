// Scheme of the unit (SVG) grouped by circuits, each in its own zone: compressors (left column, discharge header on
// the far left), gas cooling (top row: GC-1..4, subcooler), receiver (IHX-2, HPV, AC exchanger, receiver; right),
// MT circuit (middle, two-stage only) and LT circuit (bottom: IHX-1, IHX-3, EEVs, evaporators). The flash gas runs
// along the band between the gas coolers and the zones below.
// Lines are drawn first so that the equipment boxes cover them.
import type { Inputs, Result, PtId } from '../core/cycle';
import { t, num } from './i18n';
import { esc } from './plot';
import { pointNumbers, ptX, isWet } from './points';

const bar = (p: number) => num(p / 1e5, 2) + ' ' + t('u.bar');
const deg = (T: number) => num(T, 1) + ' °C';
const kW = (q: number) => num(q / 1e3, 2) + ' ' + t('u.kW');

/** vapour quality written next to the number of a wet point (two-phase, not saturated), on the side of the number
 *  away from the point itself (dot at x, number at px, py) */
function xTag(r: Result, id: string, x: number, px: number, py: number, label: string): string {
  const q = r.pt[id as PtId]; if (!q) return '';
  const v = ptX(q); if (!isWet(v)) return '';
  const w = Math.max(20, label.length * 8 + 10), left = px < x - 4;
  return `<text class="xq" x="${left ? px - w / 2 - 3 : px + w / 2 + 3}" y="${py + 4}"${left ? ' text-anchor="end"' : ''}>x ${num(v, 2)}</text>`;
}
const dot = (x: number, y: number) => `<circle class="node" cx="${x}" cy="${y}" r="4"/>`;
function arrow(x: number, y: number, dir: 'l' | 'r' | 'u' | 'd', cls: string): string {
  const a = 6, p = { r: [[-a, -a], [a, 0], [-a, a]], l: [[a, -a], [-a, 0], [a, a]], d: [[-a, -a], [0, a], [a, -a]], u: [[-a, a], [0, -a], [a, a]] }[dir];
  return `<polygon class="${cls}" points="${p.map(q => `${x + q[0]},${y + q[1]}`).join(' ')}"/>`;
}
const line = (cls: string, d: string) => `<path class="${cls}" d="${d}" fill="none"/>`;
/** valve on a horizontal / vertical line */
const valve = (x: number, y: number) => `<polygon class="valve" points="${x - 13},${y - 11} ${x - 13},${y + 11} ${x},${y} ${x + 13},${y + 11} ${x + 13},${y - 11} ${x},${y}"/>`;
const vvalve = (x: number, y: number) => `<polygon class="valve" points="${x - 11},${y - 13} ${x + 11},${y - 13} ${x},${y} ${x + 11},${y + 13} ${x - 11},${y + 13} ${x},${y}"/>`;
const box = (x: number, y: number, w: number, h: number, lines: [string, string][], dy = 22) =>
  `<rect class="eq" x="${x}" y="${y}" width="${w}" height="${h}" rx="6"/>` + lines.map(([c, l], i) => `<text class="${c}" x="${x + w / 2}" y="${y + dy + i * 17}" text-anchor="middle">${esc(l)}</text>`).join('');
/** compressor: the usual circle with two chords narrowing towards the discharge (upwards here) */
function comp(x: number, y: number, rad: number, label: string): string {
  const c = 0.866 * rad, h = 0.5 * rad;
  return `<circle class="eq" cx="${x}" cy="${y}" r="${rad}"/>`
    + `<path class="cmpl" d="M${x - c} ${y + h}L${x - h} ${y - c}M${x + c} ${y + h}L${x + h} ${y - c}" fill="none"/>`
    + `<text class="${rad < 24 ? 'eqc' : 'eqt'}" x="${x}" y="${y + (rad < 24 ? 8 : 9)}" text-anchor="middle">${esc(label)}</text>`;
}

// ---- layout (viewBox 1075 x 735)
const ZC = [15, 168, 240, 560], ZG = [275, 8, 785, 140], ZM = [275, 168, 310, 262], ZR = [605, 168, 455, 262], ZL = [275, 450, 785, 278];
const HW = 90, HH = 58;                                        // every heat exchanger (GC-1..4, subcooler, IHX-1..3, AC, desuperheater)
const EW = 150, EH = 58;                                       // every evaporator
const RC = 24;                                                 // every compressor (radius)
const GX = [300, 420, 540, 660];                               // gas coolers: left edges (centre line y = 90)
const HX = 40;                                                 // discharge header
const CXc = 140;                                               // compressor column
const YPK = 200, YHP = 262, YM2 = 322, YL1 = 460, YL2 = 568;   // compressors: parallel, HP, MT-2, LT-1 (main), LT-2
const XD = 200, YDS = 380;                                     // desuperheater / HP suction mixing column
const YB = 156;                                                // flash-gas band
const XHP = 950, XFL = 870;                                    // HP down to the receiver; flash gas up from it
const XL = 770, YT = 624;                                      // liquid column under the receiver; liquid distribution
const XMR = 595;                                               // MT liquid riser
const YMT1 = 225;                                              // MT-1 evaporator (MT-2 one is level with its compressor)
const XE2 = 925, YE = 690;                                     // LT-2 evaporator column; LT evaporators centre line

/** subcooler points: liquid after it, its cold inlet and outlet, the evaporator gas before the mixing (single stage) */
function mscPts(r: Result, at: (x: number, y: number, id: string, px: number, py: number) => string, yS: number): string {
  return at(MSH, 410, 'k1', MSH - 24, 410) + at(MSC, 392, 'k2', MSC - 22, 400) + at(MSC, 300, 'k3', MSC + 22, 300) + (r.two ? '' : at(330, yS, 'ss', 345, yS - 16));
}
/** tube sizes of the subcooler lines */
const mscPipeAt = (r: Result): Record<string, [number, number]> => (r.msc?.on ? { msl: [MSC + 25, 440], msv: [450, MSV] } : {});
/** where the tube size of every pipe line is written on the scheme (pipework tab) */
function pipeAt(r: Result): Record<string, [number, number]> {
  const s1 = r.sys === 's1';
  return {
    suc: [420, YL1], evo: [656, 600], lpd: [172, 420], hps: [XD + 2, 300], mts: [300, 244], mts2: [260, YM2], dis3: [HX + 40, YM2 - 36],
    cdis: [HX + 40, r.two ? YHP - 36 : YL1 - 36], pdis: [HX + 40, YPK - 36], dis: [170, 90], gco: [XHP, 140],
    flash: s1 ? [1052, 470] : [600, YB], pss: [245, 182], liq: [XL, 438], lliq: [XL + 40, YT], mtl: [XMR, 470], mtl2: [XMR, 290],
    suc2: [420, YL2], evo2: [1036, 620], lliq2: [860, YT], dis2: r.two ? [90, 480] : [HX + 40, YL2 - 36],
    ...mscPipeAt(r),
  };
}

/** pipes: tube size of every line (pipework tab); the point numbers are left out then */
/** liquid injection: from the liquid column under the receiver (before IHX-1) along y = 424 (gap at the MT riser),
 *  injection valve, up into the MT suction line just before the HP suction node */
function injLine(r: Result, yHP: number, X = 280, Y = 424, yv = 340, yJ = yHP, x0 = XL): string {
  if (!(r.two && r.inj?.on && r.inj.m > 0)) return '';
  return line('l-mp', `M${x0} ${Y}H${XMR + 6}M${XMR - 6} ${Y}H${X}V${yv + 13}`) + line('l-mt', `M${X} ${yv - 13}V${yJ}`)
    + dot(x0, Y) + dot(X, yJ) + arrow(480, Y, 'l', 'a-mp') + arrow(X, yv - 44, 'u', 'a-mt')
    + vvalve(X, yv) + `<text class="eql" x="${X + 16}" y="${yv + 4}">${t('s.inj')}</text>`;
}
/** MT-suction subcooler (ПО-СТ) left of the receiver: the receiver liquid enters at its right (y MSL), leaves at its
 *  bottom (x MSH) down to the liquid line y MSY2 running right to the liquid column; its expansion valve (x MSC) takes
 *  liquid from that line to the left, the cold side goes up through it and along y MSV to the MT suction corner at x 300, then to
 *  the suction it feeds: up to the HP suction (two-stage; on to the desuperheater outlet in an LT booster) or down to
 *  the main suction (single-stage MT plant). Gaps where it crosses the MT riser and the MT-2 line. */
const MSX = 660, MSY = 362, MSL = 378, MSH = 690, MSC = 640, MSY2 = 424, MSV = 280;
function mscLines(r: Result, yS: number, riser: boolean, yGap: number[]): string {
  if (!r.msc?.on) return '';
  const c = r.two ? 'mt' : 'lp';
  let v = `M300 ${MSV}`;
  for (const g of yGap.filter(g => (g - MSV) * (g - yS) < 0).sort((a, b) => (yS > MSV ? a - b : b - a))) v += `V${g + (yS > MSV ? -6 : 6)}M300 ${g + (yS > MSV ? 6 : -6)}`;
  v += `V${yS}` + (r.two && r.noMT ? `H${XD}` : '');
  let o = mscHot(r);
  if (r.msc.act) o += line('l-' + c, `M${MSC} 394V${MSY + HH / 2}M${MSC} ${MSY - HH / 2}V${MSV}H${riser ? `${XMR + 6}M${XMR - 6} ${MSV}H` : ''}300` + v.slice(`M300 ${MSV}`.length))
    + arrow(MSC, 312, 'u', 'a-' + c) + arrow(450, MSV, 'l', 'a-' + c) + (r.two && r.noMT ? '' : dot(300, yS));
  return o;
}
/** hot side of the subcooler and its expansion valve take-off */
function mscHot(r: Result): string {
  let o = line('l-mp', `M720 ${MSL}H${MSX + HW / 2}M${MSH} ${MSY + HH / 2}V${MSY2}H${XL}`) + arrow(740, MSY2, 'r', 'a-mp');
  if (r.msc.act) o += line('l-mp', `M${MSH} ${MSY2}H${MSC}V420`) + dot(MSH, MSY2);
  return o;
}
function mscEquip(inp: Inputs, r: Result, hx: (cx: number, cy: number, lines: [string, string][], off?: boolean) => string): string {
  if (!r.msc?.on) return '';
  return hx(MSX, MSY, [['eqt', t('s.msc')], ['eqv', r.msc.act ? kW(r.msc.Q) : t('r.off')], ['eql', `ΔT ${num(inp.mscDT, 1)} K`]], !r.msc.act)
    + (r.msc.act ? vvalve(MSC, 407) : '');
}
export function scheme(inp: Inputs, r: Result, pipes?: Record<string, string>): string {
  if (r.pu?.some(q => q)) return schemeTall(inp, r, pipes);   // pumped lines: the tall layout
  const two = r.two, par = r.par, s1 = r.sys === 's1', lt2 = r.lt2, mt2 = r.mt2;
  const sc = r.Qsc > 0 || inp.scMode === 'on';
  // heat exchanger / evaporator of the standard size, centred on (cx, cy); off = greyed out
  const std = (w: number, h: number) => (cx: number, cy: number, lines: [string, string][], off = false) => {
    const b = box(cx - w / 2, cy - h / 2, w, h, lines, lines.length >= 3 ? 18 : lines.length === 2 ? 26 : 34);
    return off ? b.replace('<rect class="eq"', '<rect class="eq off"') : b;
  };
  const hx = std(HW, HH), ev = std(EW, EH);
  let s = `<svg class="scheme" viewBox="0 0 1075 735" role="img">`;
  // ---- zones (drawn first, everything else lies on top)
  const zone = (z: number[], label: string, bottom = false) => `<rect class="zone" x="${z[0]}" y="${z[1]}" width="${z[2]}" height="${z[3]}" rx="10"/><text class="zl" x="${z[0] + 10}" y="${bottom ? z[1] + z[3] - 8 : z[1] + 16}">${esc(label)}</text>`;
  s += zone(ZC, t('z.comp'), true) + zone(ZG, t('z.gc'), true) + zone(ZR, t('z.rec')) + zone(ZL, t('z.lt'), true);
  if (two && !r.noMT) s += zone(ZM, t('z.mt'));
  else if (!two && mt2) s += zone(ZM, t('z.mt2'));                // single-stage MT plant: its second MT line

  // ---- gas coolers: water in at the right (cold CO2 end), out at the left (counter-flow)
  const GT = 90 - HH / 2;
  const wio = [[inp.w1i, inp.w1o], [inp.w2i, inp.w2o], [inp.w3i, inp.w3o]];
  GX.slice(0, 3).forEach((x0, k) => {
    if (!r.st[k].en) return;
    const xi = x0 + HW - 18, xo = x0 + 18;
    s += line('l-w', `M${xi} 22V${GT}M${xo} ${GT}V36`) + arrow(xi, 46, 'd', 'a-w') + arrow(xo, 46, 'u', 'a-w');
    s += `<text class="wv" x="${xi}" y="18" text-anchor="middle">${deg(wio[k][0])}</text><text class="wv" x="${xo}" y="32" text-anchor="middle">${deg(wio[k][1])}</text>`;
  });
  if (r.air.en) { const fx = GX[3] + HW / 2, fy = 34;
    s += line('l-a', `M${fx - 30} ${GT}V22M${fx + 30} ${GT}V22`) + arrow(fx - 30, 28, 'u', 'a-a') + arrow(fx + 30, 28, 'u', 'a-a');
    s += `<circle class="fan" cx="${fx}" cy="${fy}" r="14"/>` + [0, 120, 240].map(a => {
        const pts = [[0, 0], [-4, -6], [-1.5, -11], [2.5, -10], [3, -5]].map(([u, v]) => { const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180); return `${(fx + u * c - v * sn).toFixed(1)},${(fy + u * sn + v * c).toFixed(1)}`; });
        return `<polygon class="fanb" points="${pts.join(' ')}"/>`; }).join(''); }

  // ---- discharge: compressors - header (far left) - GC-1..4 - (subcooler) - down to the receiver zone
  const disc: number[] = [];                                     // y of the compressors discharging into the header
  if (par) disc.push(YPK);
  if (two) disc.push(YHP); else disc.push(YL1);
  if (mt2) disc.push(YM2);
  if (lt2 && !two) disc.push(YL2);
  const yLow = Math.max(...disc);
  s += line('l-hp', `M${HX} ${yLow - RC - 12}V90H${XHP}V350`)
    + arrow(HX, 140, 'u', 'a-hp') + arrow(270, 90, 'r', 'a-hp') + arrow(XHP - 30, 90, 'r', 'a-hp') + arrow(XHP, 150, 'd', 'a-hp');
  for (const y of disc) s += line('l-hp', `M${CXc} ${y - RC}V${y - RC - 12}H${HX}`) + dot(HX, y - RC - 12);

  // ---- receiver zone: (IHX-2 hot side) - HPV - (AC exchanger) - receiver; flash gas up through IHX-2 cold side
  if (r.ac.on) {
    s += line('l-w', `M${XHP + HW / 2} 304H1024M1024 322H${XHP + HW / 2}`) + arrow(1010, 304, 'l', 'a-w') + arrow(1008, 322, 'r', 'a-w');
    s += `<text class="wv" x="1000" y="296">${deg(inp.aci)}</text><text class="wv" x="1000" y="338">${deg(inp.aco)}</text>`;
  }
  if (s1) {
    // receiver - bypass valve - down the right side - joins the LT-1 evaporator outlet before IHX-1
    s += line('l-mp', `M980 380H997`) + line('l-lp', `M1023 380H1052V724H656V${YE}`) + arrow(1052, 520, 'd', 'a-lp') + arrow(860, 724, 'l', 'a-lp') + arrow(656, 710, 'u', 'a-lp') + dot(656, YE);
  } else {
    // receiver - (bypass valve, two-stage) - IHX-2 cold side - band - parallel compressor or HP suction
    const fc = par ? 'mp' : 'mt', end = par ? (r.lpp ? `V${YPK}H${XD}` : `V${YPK}H${CXc + RC}`) : `V${YHP}H${XD}`;
    s += (par ? line('l-mp', `M${XFL} 350V${YB}`) : line('l-mp', `M${XFL} 350V317`) + line('l-mt', `M${XFL} 291V${YB}`))
      + line('l-' + fc, `M${XFL} ${YB}H245${end}`) + arrow(XFL, 250, 'u', 'a-' + fc) + arrow(600, YB, 'l', 'a-' + fc) + arrow(245, 182, 'd', 'a-' + fc) + (par ? '' : dot(245, YHP));
  }

  // ---- LT circuit: liquid down through IHX-1 and IHX-3 to the distribution point
  s += line('l-mp', `M${XL} ${r.msc?.on ? MSY2 : 406}V${YT + 9}`) + arrow(XL, 440, 'd', 'a-mp') + dot(XL, YT);
  s += mscLines(r, two ? YHP : YL1, (two && !r.noMT) || mt2, mt2 ? [YM2] : []);
  // LT-1: EEV - evaporator - IHX-1 cold side - suction to the LT-1 (main) compressor
  const E1 = XL - EW / 2;                                          // LT-1 evaporator left edge
  s += line('l-lp', `M${XL} 655V${YE - EH / 2}M${E1} ${YE}H656V536H730V525M730 467V${YL1}H${CXc + RC}`)
    + arrow(682, YE, 'l', 'a-lp') + arrow(656, 600, 'u', 'a-lp') + arrow(420, YL1, 'l', 'a-lp');
  // LT-2: liquid - EEV - evaporator - IHX-3 cold side - its compressor
  if (lt2) {
    s += line('l-mp', `M${XL} ${YT}H${XE2}V629`) + arrow(860, YT, 'r', 'a-mp');
    s += line('l-lp2', `M${XE2} 655V${YE - EH / 2}M${XE2 + EW / 2} ${YE}H1036V${YL2}H${XL + HW / 2 - 20}M${XL - HW / 2 - 20} ${YL2}H${CXc + RC}`) + arrow(1036, 620, 'u', 'a-lp2') + arrow(420, YL2, 'l', 'a-lp2');
    // discharge: before the desuperheater (two-stage) or into the header (single stage)
    if (two) s += line(r.lpp ? 'l-mp' : 'l-mt', `M${CXc} ${YL2 - RC}V${YL2 - RC - 12}H90V420H${CXc}`) + arrow(90, 480, 'u', r.lpp ? 'a-mp' : 'a-mt') + dot(CXc, 420);
  }
  // ---- MT circuit: liquid riser from the distribution point - EEVs - evaporators - HP suction / MT-2 compressor
  const ME = 405;                                                  // MT evaporators centre x
  if (two) {
    // LT booster: no MT evaporator, the HP compressor takes the LT gas alone
    if (!r.noMT) s += line('l-mp', `M${XL} ${YT}H${XMR}V${YMT1}H553`) + line('l-mt', `M527 ${YMT1}H${ME + EW / 2}M${ME - EW / 2} ${YMT1}H300V${YHP}H${XD}`)
      + arrow(680, YT, 'l', 'a-mp') + arrow(XMR, 520, 'u', 'a-mp') + arrow(275, YHP, 'l', 'a-mt');
    if (mt2) s += line('l-mp', `M${XMR} ${YM2}H553`) + line('l-mt2', `M527 ${YM2}H${ME + EW / 2}M${ME - EW / 2} ${YM2}H${CXc + RC}`) + arrow(260, YM2, 'l', 'a-mt2') + dot(XMR, YM2);
    // LT-1 (LP) stage - (LT-2 joins) - desuperheater - HP suction (or the parallel suction with LP -> parallel)
    s += line(r.lpp ? 'l-mp' : 'l-mt', `M${CXc} ${YL1 - RC}V420H${XD}V${YDS + HH / 2}M${XD} ${YDS - HH / 2}V${r.lpp ? YPK : YHP}`) + line('l-mt', `M${XD} ${YHP}H${CXc + RC}`)
      + arrow(XD, 300, 'u', r.lpp ? 'a-mp' : 'a-mt') + (r.lpp ? '' : dot(XD, YHP));
    if (r.lpp) s += line('l-mp', `M${XD} ${YPK}H${CXc + RC}`) + dot(XD, YPK);
    // desuperheater water (from the right)
    const xr = XD + HW / 2;
    if (inp.icMode !== 'air') s += line('l-w', `M${xr + 25} ${YDS - 8}H${xr}M${xr} ${YDS + 8}H${xr + 25}`) + arrow(xr + 12, YDS - 8, 'l', 'a-w') + arrow(xr + 14, YDS + 8, 'r', 'a-w');
    s += `<text class="wv" x="${XD - HW / 2 - 4}" y="${YDS + 4}" text-anchor="end">${inp.icMode === 'air' ? t('sc.icair').replace('{t}', num(inp.icTa, 0)) : `${num(inp.wici, 0)}→${num(inp.wico, 0)} °C`}</text>`;
  }

  // ---- equipment
  GX.slice(0, 3).forEach((x0, k) => {
    const S = r.st[k];
    s += hx(x0 + HW / 2, 90, [['eqt', t('s.gc' + (k + 1))], ['eqv', !S.en ? t('r.gcoff') : S.on ? kW(S.Q) : t('r.off')], ['eql', S.on ? `${num(S.mw * 3600, 0)} ${t('u.kgh')}` : '']], !S.en);
  });
  s += hx(GX[3] + HW / 2, 90, [['eqt', t('s.gc4')], ['eqv', !r.air.en ? t('r.gcoff') : r.air.on ? kW(r.Qair) : t('r.off')], ['eql', t('s.air')]], !r.air.en);
  if (sc) s += hx(835, 90, [['eqt', t('s.sc')], ['eqv', kW(r.Qsc)]]);
  // IHX-2: gas after the GC (hot, down) against the flash gas (cold, up)
  if (two || par) s += hx((XFL + XHP) / 2, 200, [['eqt', t('s.ihx2')], ['eqv', r.ihx2 ? kW(r.Qx2) : t('r.off')], ['eql', r.ihx2 ? `ε ${num(inp.eps2, 2)}` : '']], !r.ihx2);
  s += vvalve(XHP, 247) + `<text class="eql" x="${XHP - 16}" y="251" text-anchor="end">${t('s.hpv')}</text>`;
  if (r.ac.on) s += hx(XHP, 313, [['eqt', t('s.ac')], ['eqv', kW(r.Qac)]]);
  s += box(720, 350, 260, 56, [['eqt', t('s.rec')], ['eql', `${num(r.pt.r.p / 1e5, 1)} ${t('u.bar')} · x ${num(r.x, 3)}`]], 24);
  if (s1) s += valve(1010, 380) + `<text class="eql" x="1010" y="404" text-anchor="middle">${t('s.fgv')}</text>`;
  else if (!par) s += vvalve(XFL, 304) + `<text class="eql" x="${XFL - 16}" y="308" text-anchor="end">${t('s.fgv')}</text>`;
  s += mscEquip(inp, r, hx);
  // LT circuit
  s += hx(750, 496, [['eqt', t('s.ihx')], ['eqv', r.ihx1 ? kW(r.Qx) : t('r.off')], ['eql', r.ihx1 ? `ε ${num(inp.eps, 2)}` : '']], !r.ihx1);
  if (lt2) s += hx(750, YL2, [['eqt', t('s.ihx3')], ['eqv', r.Qx3 > 1 ? kW(r.Qx3) : t('r.off')], ['eql', inp.ihx3Mode === 'off' ? '' : `ε ${num(inp.eps3, 2)}`]], inp.ihx3Mode === 'off');
  s += vvalve(XL, 642) + `<text class="eql" x="${XL - 16}" y="646" text-anchor="end">${t('s.eev')}</text>`;
  s += ev(XL, YE, [['eqt', lt2 || (r.mainMT && mt2) ? t('s.evlt1') : t('s.evlt')], ['eqv', `${kW(r.Q0)} · x ${num(r.x5, 2)}`], ['eql', `${t('s.sh')} ${num(inp.SH, 1)} K`]]);
  if (lt2) {
    s += vvalve(XE2, 642) + `<text class="eql" x="${XE2 - 16}" y="646" text-anchor="end">${t('s.eev2')}</text>`;
    s += ev(XE2, YE, [['eqt', t('s.evlt2')], ['eqv', `${kW(r.Q0LT2)} · x ${num(r.x5LT2, 2)}`], ['eql', `${t('s.sh')} ${num(inp.SH2, 1)} K`]]);
  }
  // single-stage MT plant: the riser goes up to its second MT line only
  if (!two && mt2) s += line('l-mp', `M${XL} ${YT}H${XMR}V${YM2}H553`) + line('l-mt2', `M527 ${YM2}H${ME + EW / 2}M${ME - EW / 2} ${YM2}H${CXc + RC}`)
    + arrow(680, YT, 'l', 'a-mp') + arrow(XMR, 520, 'u', 'a-mp') + arrow(260, YM2, 'l', 'a-mt2');
  // MT circuit
  if (!two && mt2) s += ev(ME, YM2, [['eqt', t('s.evmt2')], ['eqv', `${kW(r.Q0MT2)} · x ${num(r.x5MT2, 2)}`]]) + valve(540, YM2);
  if (two) {
    if (!r.noMT) s += ev(ME, YMT1, [['eqt', mt2 ? t('s.evmt1') : t('s.evmt')], ['eqv', `${kW(r.Q0MT)} · x ${num(r.x5MT, 2)}`]]) + valve(540, YMT1);
    if (mt2) s += ev(ME, YM2, [['eqt', t('s.evmt2')], ['eqv', `${kW(r.Q0MT2)} · x ${num(r.x5MT2, 2)}`]]) + valve(540, YM2);
  }
  // compressors and the desuperheater
  if (par) s += comp(CXc, YPK, RC, t('s.par'));
  if (two) s += comp(CXc, YHP, RC, t('s.hp')) + comp(CXc, YL1, RC, t('s.lp')) + hx(XD, YDS, [['eqt', t('s.ic')]]);
  else s += comp(CXc, YL1, RC, r.mainMT && mt2 ? t('s.hp') : t('s.cm'));   // single-stage MT plant with MT-2: its main compressor is MT-1
  if (mt2) s += comp(CXc, YM2, RC, t('s.cm5'));
  if (lt2) s += comp(CXc, YL2, RC, t('s.cm4'));
  s += injLine(r, YHP, 280, 424, 340, YHP, r.msc?.on ? (r.msc.act ? MSC : MSH) : XL);

  // ---- pipework tab: tube sizes on the lines instead of the point numbers
  if (pipes) {
    const at = pipeAt(r);
    for (const [k, txt] of Object.entries(pipes)) {
      const q = at[k]; if (!q) continue;
      const w = txt.length * 7 + 10;
      s += `<rect class="plab" x="${q[0] - w / 2}" y="${q[1] - 9}" width="${w}" height="18" rx="4"/><text class="plabt" x="${q[0]}" y="${q[1] + 4}" text-anchor="middle">${esc(txt)}</text>`;
    }
    return s + '</svg>';
  }
  // ---- cycle points: only their numbers (the parameters are in the table of points)
  const pn = pointNumbers(r);
  const pin = (x: number, y: number, id: string) => {
    const label = pn[id];
    if (!label) return '';
    const w = Math.max(20, label.length * 8 + 10);
    return `<rect class="badge" x="${x - w / 2}" y="${y - 10}" width="${w}" height="20" rx="10"/><text class="badget" x="${x}" y="${y + 4}" text-anchor="middle">${esc(label)}</text>`;
  };
  // a point and its number form one group: hovering it shows the state of the point (app.ts)
  const at = (x: number, y: number, id: string, px: number, py: number) => (pn[id] ? `<g class="ptg" data-pt="${id}">${dot(x, y)}${pin(px, py, id)}${xTag(r, id, x, px, py, pn[id])}</g>` : '');
  s += at(CXc + RC, YL1, '1', CXc + 40, YL1 + 18);
  s += at(HX, 110, '2', HX + 22, 110);
  if (two) {
    s += at(90, YHP - 36, 'c2', 90, YHP - 20) + at(CXc, 428, 'i1', 103, 450) + at(XD, 342, 'i2', XD + 20, 340);
    if (lt2) s += at(172, 420, 'ix', 178, 436);
    s += r.lpp ? at(XD, YPK, 'pm', XD + 18, YPK - 16) : at(XD, YHP, 'i3', XD + 18, YHP + 16);
    if (!r.noMT) s += at(ME - EW / 2, YMT1, 'm6', ME - EW / 2 - 14, YMT1 - 16) + at(510, YMT1, 'm5', 510, YMT1 + 18) + at(300, 248, 'ms', r.inj?.m > 0 ? 318 : 284, 248);
    s += at(280, 315, 'j', 302, 315);
    if (mt2) s += at(ME - EW / 2, YM2, 'n6', ME - EW / 2 - 14, YM2 - 16) + at(185, YM2, 'n1', 185, YM2 - 16) + at(90, YM2 - 36, 'n2', 90, YM2 - 20) + at(510, YM2, 'n5', 510, YM2 + 18);
  } else if (lt2 || par || mt2) s += at(90, YL1 - 36, 'c2', 90, YL1 - 20);
  if (!two && mt2) s += at(ME - EW / 2, YM2, 'n6', ME - EW / 2 - 14, YM2 - 16) + at(185, YM2, 'n1', 185, YM2 - 16) + at(90, YM2 - 36, 'n2', 90, YM2 - 20) + at(510, YM2, 'n5', 510, YM2 + 18);
  if (par) s += at(90, YPK - 36, 'p2', 90, YPK - 20);
  if (lt2) {
    s += at(XE2 + EW / 2, YE, 'b6', XE2 + EW / 2 + 16, YE + 18) + at(XL - HW / 2 - 20, YL2, 'b1x', XL - HW / 2 - 34, YL2 - 16) + at(CXc + 40, YL2, 'b1', CXc + 40, YL2 + 18) + at(XE2, 658, 'b5', XE2 + 27, 650);
    s += two ? at(90, 500, 'b2', 70, 500) : at(90, YL2 - 36, 'b2', 90, YL2 - 20);
    s += at(XL, 611, 'Ly', XL + 42, 609);
  }
  if (r.st[1].en) s += at(GX[1] - 15, 90, 'a', GX[1] - 15, 110);
  if (r.st[2].en) s += at(GX[2] - 15, 90, 'b', GX[2] - 15, 110);
  if (r.air.en) s += at(GX[3] - 15, 90, 'c', GX[3] - 15, 110);
  s += at(sc ? 770 : XHP - 40, 90, '3', sc ? 770 : XHP - 40, 110);
  if (sc) s += at(905, 90, '3s', 905, 110);
  s += at(XHP, 233, '3x', XHP + 26, 231) + at(XHP, 270, 'r0', XHP + 26, 270) + at(XHP, 350, 'r', XHP + 44, 356);
  s += (r.msc?.on ? at(720, MSL, 'L', 742, 338) + mscPts(r, at, two ? YHP : YL1) : at(XL, 414, 'L', XL + 22, 418)) + at(XL, 532, 'Lx', XL + 42, 532) + at(XL, 658, '5', XL + 26, 650) + at(E1, YE, '6', 676, YE - 16);
  s += at(656, YE, '7', 636, YE + 18) + at(730, YL1, '1x', 744, 446);
  if (s1) s += at(980, 380, 'V', 980, 418) + at(1052, 402, 'F', 1034, 418);
  else s += at(XFL, 350, 'V', XFL - 22, 336) + at(XFL, 276, 'F', XFL - 22, 272) + at(XFL, 164, 'Fx', XFL + 22, 160);
  return s + '</svg>';
}

// ---- tall layout, used when any evaporator line is pumped (circulation receiver ЦР, pump, wet return): compressors
// from the top in the order their suctions arrive (parallel, MT-1, MT-2, desuperheater, LT-1, LT-2), the MT circuit as a
// column of line modules, the LT circuit under the receiver with its line modules side by side and the LT suctions
// along the bottom. A module is drawn as direct expansion (EEV - evaporator) or pumped (level valve - ЦР - pump -
// evaporator - wet return, only the gas of the ЦР goes on).
const T = { YPK: 200, YHP: 262, YM2: 581, YDS: 760, YL1: 880, YL2: 950, YJ: 826, XE2: 955, ME: 405, YMT: [225, 480] };
function pipeAtTall(r: Result): Record<string, [number, number]> {
  const s1 = r.sys === 's1', pu = r.pu, fy = (k: number, yE: number) => (pu[k] ? yE + 185 : yE);
  const f1 = fy(2, T.YMT[0]), f2 = r.mt2 ? fy(3, r.two ? T.YMT[1] : T.YMT[0]) : NaN;
  return {
    suc: [420, T.YL1], suc2: [420, T.YL2], evo: [656, 600], evo2: pu[1] ? [1010, 620] : [1042, 640], lpd: [170, T.YJ], hps: [XD, 680],
    mts: pu[2] ? [255, 322] : [300, 244], mts2: [260, T.YM2], dis3: [HX + 40, T.YM2 - 36], cdis: [HX + 40, r.two ? T.YHP - 36 : T.YL1 - 36], pdis: [HX + 40, T.YPK - 36],
    dis: [170, 90], gco: [XHP, 140], flash: s1 ? [1056, 700] : [600, YB], pss: [245, 182], liq: [XL, 438], lliq: [XL, 614], lliq2: [860, YT],
    mtl: [XMR, f1 + 40], mtl2: [XMR, f2 > YT ? 645 : f2 + 40], dis2: r.two ? [90, 860] : [HX + 40, T.YL2 - 36],
    pmp1: r.nr && !r.two ? [520, 300] : [712, 765], wet1: r.nr && !r.two ? [450, 176] : pu[1] ? [866, 714] : [866, 760], pmp2: [897, 765], wet2: [1042, 740], pmp3: [520, 300], wet3: r.nr ? [450, 176] : [300, 270], pmp4: [520, 560], wet4: [300, 525],
  };
}
function schemeTall(inp: Inputs, r: Result, pipes?: Record<string, string>): string {
  const two = r.two, par = r.par, s1 = r.sys === 's1', lt2 = r.lt2, mt2 = r.mt2, pu = r.pu;
  // no receiver: the HPV feeds the circulation receiver of the main line (MT-1, or LT-1 in single stage), drawn in the
  // place of the receiver; the main line module (pump - evaporator - wet return) sits in the middle zone
  const nr = r.nr, k0 = two ? 2 : 0;
  const sc = r.Qsc > 0 || inp.scMode === 'on';
  const std = (w: number, h: number) => (cx: number, cy: number, lines: [string, string][], off = false) => {
    const b = box(cx - w / 2, cy - h / 2, w, h, lines, lines.length >= 3 ? 18 : lines.length === 2 ? 26 : 34);
    return off ? b.replace('<rect class="eq"', '<rect class="eq off"') : b;
  };
  const hx = std(HW, HH), ev = std(EW, EH);
  const vessel = (cx: number, cy: number, label: string) => `<rect class="eq" x="${cx - 75}" y="${cy - 18}" width="150" height="36" rx="18"/><text class="eqt" x="${cx}" y="${cy + 5}" text-anchor="middle">${esc(label)}</text>`;
  const pump = (x: number, y: number, dir: 'r' | 'd', label: string, lx: number, ly: number) => {
    const tri = dir === 'r' ? `M${x - 7} ${y - 9}L${x + 10} ${y}L${x - 7} ${y + 9}Z` : `M${x - 9} ${y - 7}L${x} ${y + 10}L${x + 9} ${y - 7}Z`;
    return `<circle class="eq" cx="${x}" cy="${y}" r="13"/><path class="cmpl" d="${tri}" fill="none"/><text class="eql" x="${lx}" y="${ly}">${esc(label)}</text>`;
  };
  const evDx = (x: number, y: number, title: string, Q: number, xq: number, sh: number) => ev(x, y, [['eqt', title], ['eqv', `${kW(Q)} · x ${num(xq, 2)}`], ['eql', `${t('s.sh')} ${num(sh, 1)} K`]]);
  const evPu = (x: number, y: number, title: string, Q: number, k: number) => ev(x, y, [['eqt', title], ['eqv', `${kW(Q)} · n ${num(pu[k]!.n, 1)}`], ['eql', `${t('r.pump')} ${num(pu[k]!.W / 1e3, 2)} ${t('u.kW')}`]]);
  const H = 1010;
  let s = `<svg class="scheme" viewBox="0 0 1075 ${H}" role="img">`;
  const zone = (z: number[], label: string, bottom = false) => `<rect class="zone" x="${z[0]}" y="${z[1]}" width="${z[2]}" height="${z[3]}" rx="10"/><text class="zl" x="${z[0] + 10}" y="${bottom ? z[1] + z[3] - 8 : z[1] + 16}">${esc(label)}</text>`;
  s += zone([15, 168, 240, 832], t('z.comp'), true) + zone(ZG, t('z.gc'), true) + zone(ZR, nr ? t('s.cr' + (k0 + 1)) : t('z.rec'), nr);
  if (nr && !two) s += zone([275, 168, 310, 262], t('z.lt1'), true);
  else if (!two && mt2) s += zone([275, 168, 310, 262], t('z.mt2'));
  if (two) s += (r.noMT ? '' : zone([275, 168, 310, 532], t('z.mt'), nr)) + `<path class="zone" d="M605 450H1060V1000H275V720H605Z"/><text class="zl" x="285" y="992">${esc(t('z.lt'))}</text>`;
  else s += zone([275, 450, 785, 550], t('z.lt'), true);

  // gas coolers and the discharge
  const GT = 90 - HH / 2, wio = [[inp.w1i, inp.w1o], [inp.w2i, inp.w2o], [inp.w3i, inp.w3o]];
  GX.slice(0, 3).forEach((x0, k) => {
    if (!r.st[k].en) return;
    const xi = x0 + HW - 18, xo = x0 + 18;
    s += line('l-w', `M${xi} 22V${GT}M${xo} ${GT}V36`) + arrow(xi, 46, 'd', 'a-w') + arrow(xo, 46, 'u', 'a-w');
    s += `<text class="wv" x="${xi}" y="18" text-anchor="middle">${deg(wio[k][0])}</text><text class="wv" x="${xo}" y="32" text-anchor="middle">${deg(wio[k][1])}</text>`;
  });
  if (r.air.en) { const fx = GX[3] + HW / 2, fy = 34;
    s += line('l-a', `M${fx - 30} ${GT}V22M${fx + 30} ${GT}V22`) + arrow(fx - 30, 28, 'u', 'a-a') + arrow(fx + 30, 28, 'u', 'a-a');
    s += `<circle class="fan" cx="${fx}" cy="${fy}" r="14"/>` + [0, 120, 240].map(a => {
        const pts = [[0, 0], [-4, -6], [-1.5, -11], [2.5, -10], [3, -5]].map(([u, v]) => { const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180); return `${(fx + u * c - v * sn).toFixed(1)},${(fy + u * sn + v * c).toFixed(1)}`; });
        return `<polygon class="fanb" points="${pts.join(' ')}"/>`; }).join(''); }
  const disc: number[] = [];
  if (par) disc.push(T.YPK);
  disc.push(two ? T.YHP : T.YL1);
  if (mt2) disc.push(T.YM2);
  if (lt2 && !two) disc.push(T.YL2);
  s += line('l-hp', `M${HX} ${Math.max(...disc) - RC - 12}V90H${XHP}V350`) + arrow(HX, 140, 'u', 'a-hp') + arrow(270, 90, 'r', 'a-hp') + arrow(XHP - 30, 90, 'r', 'a-hp') + arrow(XHP, 150, 'd', 'a-hp');
  for (const y of disc) s += line('l-hp', `M${CXc} ${y - RC}V${y - RC - 12}H${HX}`) + dot(HX, y - RC - 12);

  // receiver zone (as in the plain layout)
  if (r.ac.on) {
    s += line('l-w', `M${XHP + HW / 2} 304H1024M1024 322H${XHP + HW / 2}`) + arrow(1010, 304, 'l', 'a-w') + arrow(1008, 322, 'r', 'a-w');
    s += `<text class="wv" x="1000" y="296">${deg(inp.aci)}</text><text class="wv" x="1000" y="338">${deg(inp.aco)}</text>`;
  }
  const j1 = pu[0] ? 650 : YE;                                      // where the s1 flash gas joins the LT-1 gas
  if (s1 && nr) s += line('l-lp', `M980 380H1056V988H656V536H730V525`) + arrow(1056, 520, 'd', 'a-lp') + arrow(860, 988, 'l', 'a-lp') + arrow(656, 900, 'u', 'a-lp') + arrow(656, 600, 'u', 'a-lp');
  else if (s1) s += line('l-mp', `M980 380H997`) + line('l-lp', `M1023 380H1056V988H656V${j1}`) + arrow(1056, 520, 'd', 'a-lp') + arrow(860, 988, 'l', 'a-lp') + arrow(656, 900, 'u', 'a-lp') + dot(656, j1);
  else if (nr) s += line('l-mt', `M${XFL} 350V${YB}H245V${T.YHP}H${XD}`) + arrow(XFL, 250, 'u', 'a-mt') + arrow(600, YB, 'l', 'a-mt') + arrow(245, 182, 'd', 'a-mt') + dot(245, T.YHP);
  else {
    const fc = par ? 'mp' : 'mt', end = par ? (r.lpp ? `V${T.YPK}H${XD}` : `V${T.YPK}H${CXc + RC}`) : `V${T.YHP}H${XD}`;
    s += (par ? line('l-mp', `M${XFL} 350V${YB}`) : line('l-mp', `M${XFL} 350V317`) + line('l-mt', `M${XFL} 291V${YB}`))
      + line('l-' + fc, `M${XFL} ${YB}H245${end}`) + arrow(XFL, 250, 'u', 'a-' + fc) + arrow(600, YB, 'l', 'a-' + fc) + arrow(245, 182, 'd', 'a-' + fc) + (par ? '' : dot(245, T.YHP));
  }

  // the main line without a receiver: its pump takes the liquid of the receiver (its circulation receiver), the wet
  // return goes back to it along the top
  if (nr) {
    const cls = k0 === 2 ? 'l-mt' : 'l-lp', a = 'a-' + cls.slice(2), ME0 = T.ME, yE = T.YMT[0];
    s += line(cls, `M720 392H573M547 392H520V${yE}H${ME0 + EW / 2}`) + arrow(640, 392, 'l', a) + arrow(520, 300, 'u', a);
    s += line(cls + ' wet', `M${ME0 - EW / 2} ${yE}H300V176H760V350`) + arrow(300, 200, 'u', a) + arrow(600, 176, 'r', a) + arrow(760, 300, 'd', a);
    s += pump(560, 392, 'r', t('s.pu' + (k0 + 1)), 548, 420).replace(`M${560 - 7} ${392 - 9}L${560 + 10} ${392}L${560 - 7} ${392 + 9}Z`, `M${560 + 7} ${392 - 9}L${560 - 10} ${392}L${560 + 7} ${392 + 9}Z`);
    s += evPu(ME0, yE, k0 === 2 ? (mt2 ? t('s.evmt1') : t('s.evmt')) : (lt2 || (r.mainMT && mt2) ? t('s.evlt1') : t('s.evlt')), k0 === 2 ? r.Q0MT : r.Q0, k0);
  }
  // LT circuit: liquid down through IHX-1 and IHX-3 to the distribution point (single stage without a receiver: only for LT-2)
  if (!(nr && !two) || lt2) s += line('l-mp', `M${XL} 406V633`) + arrow(XL, 440, 'd', 'a-mp') + (lt2 || two ? dot(XL, YT) : '');
  // LT-1 module; its gas rises to the IHX-1 cold side, then along the bottom to the LT-1 (main) compressor
  if (nr && !two) { /* LT-1 is the main line: drawn in the middle zone */ }
  else if (pu[0]) {
    s += line('l-lp', `M${XL} 655V668M712 704V725M712 751V776`) + arrow(712, 768, 'd', 'a-lp');
    s += line('l-lp wet', `M845 805H866V686H845`) + arrow(866, 760, 'u', 'a-lp');
    s += line('l-lp', `M700 668V650H656V536H730V525`);
  } else s += line('l-lp', `M${XL} 655V661M695 ${YE}H656V536H730V525`) + arrow(682, YE, 'l', 'a-lp');
  s += line('l-lp', `M730 467V460H620V${T.YL1}H${CXc + RC}`) + arrow(656, 600, 'u', 'a-lp') + arrow(620, 700, 'd', 'a-lp') + arrow(420, T.YL1, 'l', 'a-lp');
  // LT-2 module
  if (lt2) {
    const X2 = T.XE2;
    s += line('l-mp', `M${XL} ${YT}H${X2}V629`) + arrow(870, YT, 'r', 'a-mp');
    if (pu[1]) {
      s += line('l-lp2', `M${X2} 655V668M${X2 - 58} 704V725M${X2 - 58} 751V776`) + arrow(X2 - 58, 768, 'd', 'a-lp2');
      s += line('l-lp2 wet', `M${X2 + 75} 805H1042V686H${X2 + 75}`) + arrow(1042, 760, 'u', 'a-lp2');
      s += line('l-lp2', `M1010 668V${YL2}H795`) + arrow(1010, 610, 'u', 'a-lp2');
    } else s += line('l-lp2', `M${X2} 655V661M${X2 + 75} ${YE}H1042V${YL2}H795`) + arrow(1042, 620, 'u', 'a-lp2');
    s += line('l-lp2', `M705 ${YL2}H640V${T.YL2}H${CXc + RC}`) + arrow(640, 760, 'd', 'a-lp2') + arrow(420, T.YL2, 'l', 'a-lp2');
    if (two) s += line(r.lpp ? 'l-mp' : 'l-mt', `M${CXc} ${T.YL2 - RC}V${T.YL2 - RC - 12}H90V${T.YJ}H${CXc}`) + arrow(90, 880, 'u', r.lpp ? 'a-mp' : 'a-mt') + dot(CXc, T.YJ);
  }
  // MT circuit: riser from the distribution point to the line modules (a single-stage MT plant: its second MT line
  // alone, at the place of the MT-1 one)
  const yM2 = two ? T.YMT[1] : T.YMT[0];
  if (two || mt2) {
    const feedY = [...(!two || nr || r.noMT ? [] : [pu[2] ? T.YMT[0] + 185 : T.YMT[0]]), ...(mt2 ? [pu[3] ? yM2 + 185 : yM2] : [])];
    const top = Math.min(YT, ...feedY), bot = Math.max(YT, ...feedY);
    const up = feedY.filter(y => y < YT), down = feedY.filter(y => y > YT);
    if (feedY.length) s += line('l-mp', `M${XL} ${YT}H${XMR}M${XMR} ${bot}V${top}`) + arrow(680, YT, 'l', 'a-mp')
      + (up.length ? arrow(XMR, (YT + Math.max(...up)) / 2, 'u', 'a-mp') : '') + (down.length && Math.min(...down) - YT > 30 ? arrow(XMR, (YT + Math.min(...down)) / 2, 'd', 'a-mp') : '');
    if (feedY.length) for (const y of [YT, ...feedY]) if (y !== top && y !== bot) s += dot(XMR, y);
    const mod = (k: 2 | 3, yE: number) => {
      const cls = k === 2 ? 'l-mt' : 'l-mt2', a = 'a-' + cls.slice(2), title = k === 2 ? (mt2 ? t('s.evmt1') : t('s.evmt')) : t('s.evmt2');
      let m = '';
      if (pu[k]) {
        const yS = yE + 105, yP = yE + 161, yF = yE + 185;
        m += line('l-mp', `M${XMR} ${yF}H573`) + line(cls, `M547 ${yF}H400V${yS + 18}M450 ${yS + 18}V${yP - 13}M463 ${yP}H520V${yE}H${T.ME + EW / 2}`) + arrow(470, yF, 'l', a) + arrow(520, yE + 75, 'u', a);
        m += line(cls + ' wet', `M${T.ME - EW / 2} ${yE}H300V${yE + 65}H345V${yS - 18}`) + arrow(300, yE + 37, 'd', a);
        // a single-stage MT plant has its MT-2 module higher than the MT-2 compressor
        m += line(cls, k === 2 ? `M330 ${yS - 4}H230V${T.YHP}H${XD}` : two ? `M330 ${yS - 4}H${CXc + RC}` : `M330 ${yS - 4}H300V${T.YM2}H${CXc + RC}`) + arrow(280, yS - 4, 'l', a) + (k === 2 ? dot(230, T.YHP) : '');
        m += vessel(T.ME, yS, t('s.cr' + (k + 1))) + pump(450, yP, 'r', t('s.pu' + (k + 1)), 472, yP + 16) + valve(560, yF) + `<text class="eql" x="560" y="${yF - 14}" text-anchor="middle">${t('s.lv')}</text>`;
        m += evPu(T.ME, yE, title, k === 2 ? r.Q0MT : r.Q0MT2, k);
      } else {
        m += line('l-mp', `M${XMR} ${yE}H553`) + line(cls, `M527 ${yE}H${T.ME + EW / 2}M${T.ME - EW / 2} ${yE}H300V${k === 2 ? T.YHP : T.YM2}H${k === 2 ? XD : CXc + RC}`) + arrow(k === 2 ? 275 : 260, k === 2 ? T.YHP : T.YM2, 'l', a);
        m += valve(540, yE) + evDx(T.ME, yE, title, k === 2 ? r.Q0MT : r.Q0MT2, k === 2 ? r.x5MT : r.x5MT2, k === 2 ? inp.SHMT : inp.SHMT2);
      }
      return m;
    };
    s += (!two || nr || r.noMT ? '' : mod(2, T.YMT[0])) + (mt2 ? mod(3, yM2) : '');
  }
  if (two) {
    // LT-1 (LP) stage - (LT-2 joins) - desuperheater - HP suction (or the parallel suction with LP -> parallel)
    s += line(r.lpp ? 'l-mp' : 'l-mt', `M${CXc} ${T.YL1 - RC}V${T.YJ}H${XD}V${T.YDS + HH / 2}M${XD} ${T.YDS - HH / 2}V${r.lpp ? T.YPK : T.YHP}`) + line('l-mt', `M${XD} ${T.YHP}H${CXc + RC}`)
      + arrow(XD, 700, 'u', r.lpp ? 'a-mp' : 'a-mt') + (r.lpp ? '' : dot(XD, T.YHP));
    if (r.lpp) s += line('l-mp', `M${XD} ${T.YPK}H${CXc + RC}`) + dot(XD, T.YPK);
    const xr = XD + HW / 2;
    if (inp.icMode !== 'air') s += line('l-w', `M${xr + 25} ${T.YDS - 8}H${xr}M${xr} ${T.YDS + 8}H${xr + 25}`) + arrow(xr + 12, T.YDS - 8, 'l', 'a-w') + arrow(xr + 14, T.YDS + 8, 'r', 'a-w');
    s += `<text class="wv" x="${XD - HW / 2 - 4}" y="${T.YDS + 4}" text-anchor="end">${inp.icMode === 'air' ? t('sc.icair').replace('{t}', num(inp.icTa, 0)) : `${num(inp.wici, 0)}→${num(inp.wico, 0)} °C`}</text>`;
  }

  // equipment
  GX.slice(0, 3).forEach((x0, k) => {
    const S = r.st[k];
    s += hx(x0 + HW / 2, 90, [['eqt', t('s.gc' + (k + 1))], ['eqv', !S.en ? t('r.gcoff') : S.on ? kW(S.Q) : t('r.off')], ['eql', S.on ? `${num(S.mw * 3600, 0)} ${t('u.kgh')}` : '']], !S.en);
  });
  s += hx(GX[3] + HW / 2, 90, [['eqt', t('s.gc4')], ['eqv', !r.air.en ? t('r.gcoff') : r.air.on ? kW(r.Qair) : t('r.off')], ['eql', t('s.air')]], !r.air.en);
  if (sc) s += hx(835, 90, [['eqt', t('s.sc')], ['eqv', kW(r.Qsc)]]);
  if (two || par) s += hx((XFL + XHP) / 2, 200, [['eqt', t('s.ihx2')], ['eqv', r.ihx2 ? kW(r.Qx2) : t('r.off')], ['eql', r.ihx2 ? `ε ${num(inp.eps2, 2)}` : '']], !r.ihx2);
  s += vvalve(XHP, 247) + `<text class="eql" x="${XHP - 16}" y="251" text-anchor="end">${t('s.hpv')}</text>`;
  if (r.ac.on) s += hx(XHP, 313, [['eqt', t('s.ac')], ['eqv', kW(r.Qac)]]);
  s += box(720, 350, 260, 56, [['eqt', nr ? t('s.cr' + (k0 + 1)) : t('s.rec')], ['eql', `${num(r.pt.r.p / 1e5, 1)} ${t('u.bar')} · x ${num(r.x, 3)}`]], 24).replace('<rect class="eq"', nr ? '<rect class="eq" rx="28"' : '<rect class="eq"').replace(' rx="6"/>', nr ? '/>' : ' rx="6"/>');
  if (s1 && !nr) s += valve(1010, 380) + `<text class="eql" x="1010" y="404" text-anchor="middle">${t('s.fgv')}</text>`;
  else if (!par && !nr) s += vvalve(XFL, 304) + `<text class="eql" x="${XFL - 16}" y="308" text-anchor="end">${t('s.fgv')}</text>`;
  s += hx(750, 496, [['eqt', t('s.ihx')], ['eqv', r.ihx1 ? kW(r.Qx) : t('r.off')], ['eql', r.ihx1 ? `ε ${num(inp.eps, 2)}` : '']], !r.ihx1);
  if (lt2) s += hx(750, YL2, [['eqt', t('s.ihx3')], ['eqv', r.Qx3 > 1 ? kW(r.Qx3) : t('r.off')], ['eql', inp.ihx3Mode === 'off' ? '' : `ε ${num(inp.eps3, 2)}`]], inp.ihx3Mode === 'off');
  const lt1t = lt2 || (r.mainMT && mt2) ? t('s.evlt1') : t('s.evlt');
  if (!(nr && !two)) s += vvalve(XL, 642) + `<text class="eql" x="${XL - 16}" y="646" text-anchor="end">${pu[0] ? t('s.lv') : t('s.eev')}</text>`;
  if (!(nr && !two)) s += pu[0] ? vessel(XL, 686, t('s.cr1')) + pump(712, 738, 'd', t('s.pu1'), 730, 742) + evPu(XL, 805, lt1t, r.Q0, 0) : evDx(XL, YE, lt1t, r.Q0, r.x5, inp.SH);
  if (lt2) {
    const X2 = T.XE2;
    s += vvalve(X2, 642) + `<text class="eql" x="${X2 - 16}" y="646" text-anchor="end">${pu[1] ? t('s.lv') : t('s.eev2')}</text>`;
    s += pu[1] ? vessel(X2, 686, t('s.cr2')) + pump(X2 - 58, 738, 'd', t('s.pu2'), X2 - 40, 742) + evPu(X2, 805, t('s.evlt2'), r.Q0LT2, 1) : evDx(X2, YE, t('s.evlt2'), r.Q0LT2, r.x5LT2, inp.SH2);
  }
  if (par) s += comp(CXc, T.YPK, RC, t('s.par'));
  if (two) s += comp(CXc, T.YHP, RC, t('s.hp')) + comp(CXc, T.YL1, RC, t('s.lp')) + hx(XD, T.YDS, [['eqt', t('s.ic')]]);
  else s += comp(CXc, T.YL1, RC, r.mainMT && mt2 ? t('s.hp') : t('s.cm'));
  if (mt2) s += comp(CXc, T.YM2, RC, t('s.cm5'));
  if (lt2) s += comp(CXc, T.YL2, RC, t('s.cm4'));
  // pumped MT-1 module: along y = 440 under it, up the gap between the zones into its gas line (y 322)
  s += r.pu[2] && !r.nr ? injLine(r, T.YHP, 265, 440, 390, 322) : injLine(r, T.YHP);

  if (pipes) {
    const at = pipeAtTall(r);
    for (const [k, txt] of Object.entries(pipes)) {
      const q = at[k]; if (!q) continue;
      const w = txt.length * 7 + 10;
      s += `<rect class="plab" x="${q[0] - w / 2}" y="${q[1] - 9}" width="${w}" height="18" rx="4"/><text class="plabt" x="${q[0]}" y="${q[1] + 4}" text-anchor="middle">${esc(txt)}</text>`;
    }
    return s + '</svg>';
  }
  const pn = pointNumbers(r);
  const pin = (x: number, y: number, id: string) => {
    const label = pn[id]; if (!label) return '';
    const w = Math.max(20, label.length * 8 + 10);
    return `<rect class="badge" x="${x - w / 2}" y="${y - 10}" width="${w}" height="20" rx="10"/><text class="badget" x="${x}" y="${y + 4}" text-anchor="middle">${esc(label)}</text>`;
  };
  const at = (x: number, y: number, id: string, px: number, py: number) => (pn[id] ? `<g class="ptg" data-pt="${id}">${dot(x, y)}${pin(px, py, id)}${xTag(r, id, x, px, py, pn[id])}</g>` : '');
  s += at(CXc + RC, T.YL1, '1', CXc + 40, T.YL1 + 18) + at(HX, 110, '2', HX + 22, 110);
  if (two) {
    s += at(90, T.YHP - 36, 'c2', 90, T.YHP - 20) + at(CXc, 841, 'i1', 116, 841) + at(XD, 720, 'i2', XD + 20, 716);
    if (lt2) s += at(172, T.YJ, 'ix', 172, 810);
    s += r.lpp ? at(XD, T.YPK, 'pm', XD + 18, T.YPK - 16) : at(XD, T.YHP, 'i3', XD + 18, T.YHP + 16);
    s += r.pu[2] && !r.nr ? at(265, 356, 'j', 243, 356) : at(280, 315, 'j', 302, 315);
    if (nr) s += at(245, 225, 'ms', 229, 225) + at(520, 330, 'y2', 504, 330) + at(300, 200, 'y3', 284, 205);
    else if (pu[2]) s += at(280, 322, 'ms', 280, 338) + at(500, 410, 'm5', 500, 426) + at(330, 322, 'm6', 316, 306) + at(450, 360, 'y1', 432, 362) + at(500, 386, 'y2', 500, 370) + at(300, 258, 'y3', 284, 258);
    else if (!r.noMT) s += at(300, 248, 'ms', r.inj?.m > 0 ? 318 : 284, 248) + at(510, 225, 'm5', 510, 243) + at(330, 225, 'm6', 316, 209);
    if (mt2) {
      if (pu[3]) s += at(500, 665, 'n5', 500, 681) + at(330, 581, 'n6', 316, 565) + at(450, 615, 'z1', 432, 617) + at(500, 641, 'z2', 500, 625) + at(300, 513, 'z3', 284, 513);
      else s += at(510, 480, 'n5', 510, 498) + at(330, 480, 'n6', 316, 464);
      s += at(185, T.YM2, 'n1', 185, T.YM2 - 16) + at(90, T.YM2 - 36, 'n2', 90, T.YM2 - 20);
    }
  } else if (lt2 || par || mt2) s += at(90, T.YL1 - 36, 'c2', 90, T.YL1 - 20);
  // single-stage MT plant: its second MT line at the place of the MT-1 one
  if (!two && mt2) {
    const dy = T.YMT[0] - T.YMT[1];
    if (pu[3]) s += at(500, 665 + dy, 'n5', 500, 681 + dy) + at(330, 581 + dy, 'n6', 316, 565 + dy) + at(450, 615 + dy, 'z1', 432, 617 + dy) + at(500, 641 + dy, 'z2', 500, 625 + dy) + at(300, 513 + dy, 'z3', 284, 513 + dy);
    else s += at(510, 480 + dy, 'n5', 510, 498 + dy) + at(330, 480 + dy, 'n6', 316, 464 + dy);
    s += at(185, T.YM2, 'n1', 185, T.YM2 - 16) + at(90, T.YM2 - 36, 'n2', 90, T.YM2 - 20);
  }
  if (par) s += at(90, T.YPK - 36, 'p2', 90, T.YPK - 20);
  if (lt2) {
    const X2 = T.XE2;
    s += at(705, YL2, 'b1x', 690, YL2 - 16) + at(CXc + RC, T.YL2, 'b1', CXc + 40, T.YL2 + 18) + at(X2, pu[1] ? 661 : 658, 'b5', X2 + 26, 650) + at(XL, 610, 'Ly', XL + 42, 610);
    s += pu[1] ? at(1010, 668, 'b6', 1030, 652) + at(X2 - 58, 712, 'v1', X2 - 38, 714) + at(X2 - 58, 764, 'v2', X2 - 38, 764) + at(1042, 760, 'v3', 1026, 748) : at(X2 + 75, YE, 'b6', 1016, 738);
    s += two ? at(90, 880, 'b2', 70, 880) : at(90, T.YL2 - 36, 'b2', 90, T.YL2 - 20);
  }
  if (r.st[1].en) s += at(GX[1] - 15, 90, 'a', GX[1] - 15, 110);
  if (r.st[2].en) s += at(GX[2] - 15, 90, 'b', GX[2] - 15, 110);
  if (r.air.en) s += at(GX[3] - 15, 90, 'c', GX[3] - 15, 110);
  s += at(sc ? 770 : XHP - 40, 90, '3', sc ? 770 : XHP - 40, 110);
  if (sc) s += at(905, 90, '3s', 905, 110);
  s += at(XHP, 233, '3x', XHP + 26, 231) + at(XHP, 270, 'r0', XHP + 26, 270) + at(XHP, 350, 'r', XHP + 44, 356);
  s += at(XL, 414, 'L', XL + 22, 418) + at(XL, 532, 'Lx', XL + 42, 546) + at(730, 460, '1x', 744, 446);
  if (nr && !two) s += at(520, 330, 'u2', 504, 330) + at(300, 200, 'u3', 284, 205);
  else s += pu[0] ? at(XL, 661, '5', XL + 26, 652) + at(700, 668, '6', 679, 680) + at(712, 712, 'u1', 732, 714) + at(712, 764, 'u2', 732, 764) + at(866, 760, 'u3', 850, 748)
    : at(XL, 658, '5', XL + 26, 650) + at(695, YE, '6', 676, 674);
  if (s1 && nr) s += at(980, 380, 'V', 980, 418);
  else if (s1) s += at(656, j1, '7', 676, pu[0] ? 634 : 706) + at(980, 380, 'V', 980, 418) + at(1056, 402, 'F', 1038, 418);
  else s += at(XFL, 350, 'V', XFL - 22, 336) + at(XFL, 276, 'F', XFL - 22, 272) + at(XFL, 164, 'Fx', XFL + 22, 160);
  return s + '</svg>';
}
