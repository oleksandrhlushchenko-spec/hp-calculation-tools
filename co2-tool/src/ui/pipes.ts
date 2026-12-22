// CO2 pipework: for every line of the chosen system the smallest tube of the series that keeps the velocity within
// the recommended limit, its actual velocity and the pressure drop (Darcy-Weisbach, Churchill friction factor) over
// the set length plus an allowance for fittings. Tube series: Wieland K65 (80 / 120 bar), seamless steel
// ASME B36.10 Sch 80 or seamless stainless steel 1.4404 (AISI 316L) with the wall thickness calculated for the
// design (standstill) pressure of the line group (EN 13480-3, 6.1).
// Flags of a line: operating pressure above the design pressure PS, K65 above its rated temperature, carbon steel
// on a cold line.
import type { Result, PtId } from '../core/cycle';
import { model, type StageKey } from '../core/comp';
import { vph, muph, satP, quality, CRIT, sph, hps, Tph } from '../core/props';
import { t, num } from './i18n';
import { info } from './info';
import { esc } from './plot';
/** atmospheric pressure, bar: PS of the pressure equipment directive is a gauge pressure */
export const P_ATM = 1.013;
import type { Cell } from './export';

export type Mat = 'k65' | 'steel' | 'ss';
export type PsGroup = 'lt' | 'mt' | 'rec' | 'hp';
/** design (standstill) pressure options of every line group, bar */
export const PS_OPTS: Record<PsGroup, number[]> = { lt: [30, 60], mt: [60, 90], rec: [60, 90, 120], hp: [120, 140] };
/** mat: material of all lines unless a line has its own in matBy; ps: design pressure of every line group, bar */
export interface PipeState { mat: Mat; matBy: Record<string, Mat>; extra: number; len: Record<string, number>; ps: Record<PsGroup, number>; cb?: Partial<CbState>;
  fold?: string[];                 // collapsed sections of the tables on screen: 'p:<sec>' lines, 'c:<sec>' compressor pipework
  lift?: number;                   // height the liquid lines rise, m (static head against the subcooling)
  riser?: Record<string, boolean> } // gas lines with a riser (oil carried upwards); default: all but the flash gas
export const PIPE_DEFAULT: PipeState = { mat: 'k65', matBy: {}, extra: 30, len: {}, ps: { lt: 30, mt: 60, rec: 60, hp: 120 } };

interface Tube { name: string; od: number; s: number }   // mm
// Wieland K65, catalogue "K65 - the tube system for high pressure applications"
const K65_120: Tube[] = [['3/8"', 9.52, 0.56], ['1/2"', 12.70, 0.75], ['5/8"', 15.87, 0.93], ['3/4"', 19.05, 1.19], ['7/8"', 22.23, 1.38], ['1 1/8"', 28.57, 1.78], ['1 3/8"', 34.92, 2.17], ['1 5/8"', 41.27, 2.56], ['2 1/8"', 53.97, 3.35]]
  .map(([name, od, s]) => ({ name: name as string, od: od as number, s: s as number }));
const K65_80: Tube[] = [['3/8"', 9.52, 0.56], ['1/2"', 12.70, 0.75], ['5/8"', 15.87, 0.63], ['3/4"', 19.05, 0.76], ['7/8"', 22.23, 0.89], ['1 1/8"', 28.57, 1.2], ['1 3/8"', 34.92, 1.47], ['1 5/8"', 41.27, 1.74], ['2 1/8"', 53.97, 2.27]]
  .map(([name, od, s]) => ({ name: name as string, od: od as number, s: s as number }));
// seamless steel, ASME B36.10 Schedule 80 (XS)
const STEEL: Tube[] = [['DN15', 21.3, 3.73], ['DN20', 26.7, 3.91], ['DN25', 33.4, 4.55], ['DN32', 42.2, 4.85], ['DN40', 48.3, 5.08], ['DN50', 60.3, 5.54], ['DN65', 73.0, 7.01], ['DN80', 88.9, 7.62],
  ['DN100', 114.3, 8.56], ['DN125', 141.3, 9.53], ['DN150', 168.3, 10.97], ['DN200', 219.1, 12.70]].map(([name, od, s]) => ({ name: name as string, od: od as number, s: s as number }));
// seamless stainless steel 1.4404: outside diameters and the wall thickness series, mm (EN ISO 1127)
const SS_OD = [10, 12, 14, 16, 18, 20, 22, 25, 28, 30, 35, 38, 42, 48.3, 54, 60.3, 76.1, 88.9, 101.6, 114.3, 139.7, 168.3, 219.1];
const SS_WALL = [1, 1.2, 1.5, 1.6, 2, 2.3, 2.5, 2.6, 2.9, 3, 3.2, 3.6, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 8.8, 10, 11, 12.5, 14.2, 16, 17.5, 20];
const SS_TOL = 0.125;                                       // minus tolerance of the wall, share of the ordered thickness
/** 1.4404 Rp1.0 at 20, 50, 100 ... 400 C, MPa (EN 10216-5); design stress f = Rp1.0(t) / 1.5 */
const SS_T = [20, 50, 100, 150, 200, 250, 300, 350, 400], SS_RP = [225, 217, 200, 180, 165, 153, 145, 139, 135];
/** P235GH ReH at 20, 100, 150, 200, 250, 300 C, MPa (EN 10216-2); f = min(ReH(t) / 1.5, Rm / 2.4), Rm = 360 MPa */
const CS_T = [20, 100, 150, 200, 250, 300], CS_RE = [235, 198, 187, 170, 150, 132];
const interp = (xs: number[], ys: number[], x: number) => { const v = Math.min(xs[xs.length - 1], Math.max(xs[0], x)); let k = 0; while (k < xs.length - 2 && v > xs[k + 1]) k++; return ys[k] + (v - xs[k]) / (xs[k + 1] - xs[k]) * (ys[k + 1] - ys[k]); };
const fSS = (T: number) => interp(SS_T, SS_RP, T) / 1.5, fCS = (T: number) => Math.min(interp(CS_T, CS_RE, T) / 1.5, 360 / 2.4);
/** wall thickness needed for the pressure p, bar (EN 13480-3, Do/Di <= 1.7, seamless z = 1), mm */
const eReq = (p: number, od: number, f: number) => p / 10 * od / (2 * f + p / 10);
/** allowable pressure of a tube with the ordered wall s and the minus tolerance tol, bar */
const pAllow = (od: number, s: number, tol: number, f: number) => { const e = s * (1 - tol); return 10 * 2 * f * e / (od - e); };
const ROUGH = { k65: 1.5e-6, steel: 45e-6, ss: 15e-6 };     // absolute roughness, m
const K65_TMAX = 150;                                       // the 80 / 120 bar ratings of K65 hold up to this temperature, C
const CS_TMIN = -10;                                        // below it P235GH needs a low-temperature check (EN 13480-2, annex B), C

type Kind = 'gas' | 'dense' | 'liq' | 'wet';
/** sections of the pipe lists, in the order of the tables: discharge and gas cooler, receiver gas, liquid, pumped
 *  circulation, MT suction, LT suction, LT discharge (intermediate pressure) */
export type Sec = 'dis' | 'rec' | 'liq' | 'pump' | 'smt' | 'slt' | 'dlt';
export const SEC_ORDER: Sec[] = ['dis', 'rec', 'liq', 'pump', 'smt', 'slt', 'dlt'];
const LINE_SEC: Record<string, Sec> = { suc: 'slt', evo: 'slt', evo2: 'slt', suc2: 'slt', lpd: 'dlt', hps: 'smt', mts: 'smt', mts2: 'smt', dis3: 'dis', cdis: 'dis', pdis: 'dis', dis: 'dis', gco: 'dis',
  flash: 'rec', pss: 'rec', liq: 'liq', lliq: 'liq', mtl: 'liq', mtl2: 'liq', lliq2: 'liq', msl: 'liq', msv: 'smt' };
function lineSec(r: Result, key: string): Sec {
  if (key === 'dis2') return r.two ? 'dlt' : 'dis';
  if (key.startsWith('pmp') || key.startsWith('wet')) return 'pump';
  return LINE_SEC[key] ?? 'dis';
}
/** title of a section (a single-stage system has one suction) */
export const secTitle = (r: Result, s: Sec) => t('pp.sec.' + s + (s === 'slt' && !r.two ? '1' : ''));
const bySec = <T extends { sec: Sec }>(rows: T[]) => rows.map((q, i) => [q, i] as [T, number]).sort((a, b) => SEC_ORDER.indexOf(a[0].sec) - SEC_ORDER.indexOf(b[0].sec) || a[1] - b[1]).map(x => x[0]);
// wet return of a pumped evaporator: homogeneous two-phase velocity
const VLIM: Record<Kind, [number, number]> = { gas: [5, 12], dense: [1, 4], liq: [0.3, 1.5], wet: [1, 8] };   // m/s
interface Line { key: string; pt: PtId; m: number; kind: Kind; sat: boolean; grp: PsGroup; label?: string }

/** the lines of the chosen system with their state point and mass flow */
function lines(r: Result): Line[] {
  const Lin: PtId = r.x > 0 ? 'L' : 'r', L: Line[] = [
    { key: 'suc', pt: !r.two && r.msc.act ? 'ss' : '1', m: r.mLP, kind: 'gas', sat: true, grp: r.mainMT ? 'mt' : 'lt' },
    { key: 'evo', pt: '6', m: r.me, kind: 'gas', sat: true, grp: r.mainMT ? 'mt' : 'lt' },
  ];
  if (r.two) L.push({ key: 'lpd', pt: 'i1', m: r.me, kind: 'gas', sat: false, grp: r.lpp ? 'rec' : 'mt' });
  if (r.two && !r.lpp) L.push({ key: 'hps', pt: 'i3', m: r.mHP, kind: 'gas', sat: true, grp: 'mt' });   // with LP -> parallel the HP suction is the MT suction line
  if (r.two && r.mMT1 > 0) L.push({ key: 'mts', pt: 'm6', m: r.mMT1, kind: 'gas', sat: true, grp: 'mt' });
  if (r.mt2 && r.mMT2 > 0) L.push({ key: 'mts2', pt: 'n1', m: r.mMT2, kind: 'gas', sat: true, grp: 'mt' }, { key: 'dis3', pt: 'n2', m: r.mMT2, kind: 'gas', sat: false, grp: 'hp' });
  // LT-2: evaporator outlet to its IHX, suction to its compressor, discharge
  if (r.lt2 && r.me2 > 0) L.push({ key: 'evo2', pt: 'b6', m: r.me2, kind: 'gas', sat: true, grp: 'lt' }, { key: 'suc2', pt: 'b1', m: r.me2, kind: 'gas', sat: true, grp: 'lt' },
    { key: 'dis2', pt: 'b2', m: r.me2, kind: 'gas', sat: false, grp: r.two ? (r.lpp ? 'rec' : 'mt') : 'hp' });
  // discharge of the main / HP compressor up to the header when other compressors discharge into it too
  if (r.par || r.mt2 || (r.lt2 && !r.two)) L.push({ key: 'cdis', pt: 'c2', m: r.mHP, kind: 'gas', sat: false, grp: 'hp' });
  if (r.par) L.push({ key: 'pdis', pt: 'p2', m: r.mP, kind: 'gas', sat: false, grp: 'hp' });
  L.push({ key: 'dis', pt: '2', m: r.m, kind: 'gas', sat: false, grp: 'hp' }, { key: 'gco', pt: r.ihx2 ? '3x' : '3', m: r.m, kind: 'dense', sat: false, grp: 'hp' });
  if (r.mf > 0) L.push({ key: 'flash', pt: 'V', m: r.mf, kind: 'gas', sat: false, grp: 'rec' });
  if (r.par) L.push({ key: 'pss', pt: r.lpp ? 'pm' : 'Fx', m: r.mP, kind: 'gas', sat: true, grp: 'rec' });
  L.push({ key: 'liq', pt: Lin, m: r.me + r.me2 + r.mMT1 + r.mMT2 + (r.inj?.m ?? 0) + r.msc.m, kind: 'liq', sat: false, grp: 'rec' }, { key: 'lliq', pt: r.lt2 ? 'Ly' : 'Lx', m: r.me, kind: 'liq', sat: false, grp: 'rec' });
  const Lq: PtId = r.lt2 ? 'Ly' : 'Lx';                     // liquid after the last IHX
  // MT-suction subcooler: liquid taken after it to its expansion valve, its gas to the MT (main) suction
  if (r.msc.act) L.push({ key: 'msl', pt: 'k1', m: r.msc.m, kind: 'liq', sat: false, grp: 'rec' }, { key: 'msv', pt: 'k3', m: r.msc.m, kind: 'gas', sat: true, grp: 'mt' });
  if (r.two && r.mMT1 > 0) L.push({ key: 'mtl', pt: Lq, m: r.mMT1, kind: 'liq', sat: false, grp: 'rec' });
  if (r.mt2 && r.mMT2 > 0) L.push({ key: 'mtl2', pt: Lq, m: r.mMT2, kind: 'liq', sat: false, grp: 'rec' });
  if (r.lt2 && r.me2 > 0) L.push({ key: 'lliq2', pt: Lq, m: r.me2, kind: 'liq', sat: false, grp: 'rec' });
  // pumped lines: pump to the evaporator (liquid) and the wet return to the circulation receiver (two-phase)
  r.pu.forEach((q, k) => {
    if (!q || !(q.mc > 0)) return;
    const c = 'uvyz'[k], grp: PsGroup = k === 1 || (k === 0 && !r.mainMT) ? 'lt' : 'mt';
    L.push({ key: 'pmp' + (k + 1), pt: (c + '2') as PtId, m: q.mc, kind: 'liq', sat: false, grp }, { key: 'wet' + (k + 1), pt: (c + '3') as PtId, m: q.mc, kind: 'wet', sat: true, grp });
  });
  // no receiver: the receiver gas line carries the flash gas and the vapour of the main line (MT-1 / LT-1), the receiver
  // liquid line only the liquid through the IHXs; the main line has no gas line and no feed of its own
  if (r.nr) {
    const drop = r.two ? ['mts', 'mtl'] : ['evo', 'lliq'];
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i];
      if (drop.includes(l.key)) L.splice(i, 1);
      else if (l.key === 'flash') { l.m = r.two ? r.mFx : r.mf + r.me; l.label = r.two ? 'pp.flash.nr2' : 'pp.flash.nr1'; }
      else if (l.key === 'liq') l.m = r.mLh;
    }
  }
  // the evaporator outlet of a pumped line is the gas of its circulation receiver, its liquid goes to the level valve
  const relabel: Record<string, number> = { evo: 0, evo2: 1, mts: 2, mts2: 3, lliq: 0, lliq2: 1 };
  for (const l of L) if (relabel[l.key] !== undefined && r.pu[relabel[l.key]]) l.label = 'pp.' + l.key + '.p';
  return L.filter(l => l.m > 0);
}
/** Churchill (1977) friction factor, valid for laminar, transitional and turbulent flow */
function friction(Re: number, eps: number, d: number): number {
  const A = Math.pow(-2.457 * Math.log(Math.pow(7 / Re, 0.9) + 0.27 * eps / d), 16), B = Math.pow(37530 / Re, 16);
  return 8 * Math.pow(Math.pow(8 / Re, 12) + 1 / Math.pow(A + B, 1.5), 1 / 12);
}
export interface PipeRow { key: string; kind: Kind; sec: Sec; label: string; mat: Mat; tname: string; p: number; T: number; rho: number; m: number; V: number; vmin: number; vmax: number; tube: string; di: number; v: number; Re: number; dp: number; dTs: number; len: number; low: boolean; over: boolean;
  grp: PsGroup; ps: number; pall: number; psx: boolean;
  pover: boolean;                  // the operating pressure is above 0.9 PS of the line group (gauge)
  sub: number; subNeed: number; flash: boolean; satl: boolean;   // liquid lines: subcooling at the start, K; subcooling the pressure drop and the lift take, K; flash gas expected
  hot: boolean; cold: boolean }    // K65 above its rated temperature; carbon steel below its plain range

/** tube of the series for the material, the design pressure PS, bar, and the line temperature, C: the smallest one that keeps
 *  the volume flow Vs, m3/s, at or below vmax, m/s */
function pickTube(mat: Mat, PS: number, T: number, Vs: number, vmax: number) {
  const Td = Math.max(20, T);                                 // strength at the line temperature
  // tube series for the design pressure: K65 by its 80 / 120 bar series, Sch 80 steel tubes that hold PS,
  // stainless tubes with the wall calculated for PS (rounded up to the series, minus tolerance 12.5 %)
  let series: Tube[], psx = false;
  if (mat === 'ss') {
    const f = fSS(Td);
    series = SS_OD.map(od => { const e = eReq(PS, od, f) / (1 - SS_TOL), w = SS_WALL.find(x => x >= e - 1e-9) ?? NaN; return { name: `${num(od, 1)}×${num(w, 1)}`, od, s: w }; })
      .filter(tb => isFinite(tb.s) && tb.od / (tb.od - 2 * tb.s) <= 1.7);
  } else if (mat === 'steel') series = STEEL.filter(tb => pAllow(tb.od, tb.s, 0.125, fCS(Td)) >= PS);
  else { series = PS <= 80 ? K65_80 : K65_120; psx = PS > 120; }
  const di = (tb: Tube) => (tb.od - 2 * tb.s) / 1000, vel = (tb: Tube) => Vs / (Math.PI * di(tb) ** 2 / 4);
  let tb = series.find(x => vel(x) <= vmax);
  const over = !tb; if (!tb) tb = series[series.length - 1];
  const pall = mat === 'ss' ? pAllow(tb.od, tb.s, SS_TOL, fSS(Td)) : mat === 'steel' ? pAllow(tb.od, tb.s, 0.125, fCS(Td)) : series === K65_80 ? 80 : 120;
  const tube = mat === 'ss' ? tb.name : `${tb.name} ${num(tb.od, 2)}×${num(tb.s, 2)}`;
  return { tb, d: di(tb), v: vel(tb), over, psx, pall, tube };
}
/** single-phase pressure drop over the length len, m, with the share extra of fittings, Pa */
const dpLine = (rho: number, mu: number, v: number, d: number, mat: Mat, len: number, extra: number) =>
  friction(rho * v * d / mu, ROUGH[mat], d) * len * (1 + extra) / d * rho * v * v / 2;

export function pipeRows(r: Result, ps: PipeState): PipeRow[] {
  return bySec(lines(r).map(l => {
    const q = r.pt[l.pt], rho = 1 / vph(q.p, q.h), mu = muph(q.p, q.h), Vs = l.m / rho;             // m3/s
    const mat: Mat = ps.matBy?.[l.key] ?? ps.mat;
    const PS = ps.ps?.[l.grp] ?? PIPE_DEFAULT.ps[l.grp];         // design pressure, bar
    const [vmin, vmax] = VLIM[l.kind];
    const k = pickTube(mat, PS, q.T, Vs, vmax), tb = k.tb, d = k.d, v = k.v, len = ps.len[l.key] ?? 10;
    let Re = rho * v * d / mu, dp = dpLine(rho, mu, v, d, mat, len, ps.extra / 100);   // Pa
    if (l.kind === 'wet') {
      // two-phase: Mueller-Steinhagen and Heck (1986) from the all-liquid and all-gas gradients
      const sp = satP(q.p), x = Math.min(1, Math.max(0, quality(q.p, q.h))), G = l.m / (Math.PI * d * d / 4);
      const grad = (rr: number, mm: number) => { const R = G * d / mm; return friction(R, ROUGH[mat], d) / d * G * G / (2 * rr); };
      const A = grad(1 / sp.vl, sp.ml), B = grad(1 / sp.vv, sp.mv), Lm = A + 2 * (B - A) * x;
      Re = G * d / sp.ml; dp = (Lm * Math.cbrt(1 - x) + B * x ** 3) * len * (1 + ps.extra / 100);
    }
    const dTs = l.sat && q.p < CRIT.p - 1e5 ? satP(q.p).T - satP(Math.max(1e5, q.p - dp)).T : NaN;
    // liquid line: the friction and the static head of the lift lower the pressure; the liquid flashes when its
    // subcooling is smaller than the drop of the saturation temperature they cause. Liquid that leaves the receiver
    // saturated (no subcooling at all) always makes a little vapour in its line - that is the receiver, not the pipe,
    // and the IHX / subcooler after it takes care of it - so such a line is marked as saturated, not flagged
    const liq = l.kind === 'liq' && q.p < CRIT.p - 1e5, dpl = dp + rho * 9.80665 * Math.max(0, ps.lift ?? 0);
    const sub = liq ? satP(q.p).T - q.T : NaN, subNeed = liq ? satP(q.p).T - satP(Math.max(1e5, q.p - dpl)).T : NaN;
    return { key: l.key, kind: l.kind, sec: lineSec(r, l.key), label: t(l.label ?? 'pp.' + l.key), mat, tname: tb.name, p: q.p, T: q.T, rho, m: l.m, V: Vs * 3600, vmin, vmax, tube: k.tube, di: d * 1000, v, Re, dp, dTs, len, low: v < vmin, over: k.over, grp: l.grp, ps: PS, pall: k.pall, psx: k.psx,
      pover: q.p / 1e5 - P_ATM > 0.9 * PS + 1e-6, hot: mat === 'k65' && q.T > K65_TMAX, cold: mat === 'steel' && q.T < CS_TMIN,
      sub, subNeed, flash: liq && sub >= 0.05 && sub < subNeed - 0.01, satl: liq && sub < 0.05 };
  }));
}

/** winter check of the gas lines: the tubes chosen for the design point (r) carry the winter flows (rw); the
 *  velocity against the lowest one that still carries the oil film up a vertical riser (Wallis flooding criterion,
 *  j_g* = v sqrt(rho_g / (g d (rho_oil - rho_g))) >= WALLIS); a line without flow in winter has v = 0 */
export const WALLIS = 0.85, RHO_OIL = 900;   // -, kg/m3 (POE oil)
export const vOil = (rho: number, d: number) => WALLIS * Math.sqrt(9.80665 * d * (RHO_OIL - rho) / rho);
export interface WinPipe { key: string; label: string; tube: string; v: number; vw: number; vmin: number; mw: number; riser: boolean; low: boolean }
/** a gas line with a riser: set by hand, by default every line but the flash gas from the receiver (it leaves the
 *  top of the receiver and carries no oil upwards) */
export const isRiser = (ps: PipeState, key: string) => ps.riser?.[key] ?? key !== 'flash';
/** a line of the design point that the winter point has under another key: with the parallel compressor stopped
 *  there is no common discharge header, the main / HP discharge is the whole discharge line */
const WIN_ALIAS: Record<string, string> = { cdis: 'dis' };
export function winPipes(r: Result, rw: Result, ps: PipeState): WinPipe[] {
  const w = new Map(pipeRows(rw, ps).map(q => [q.key, q]));
  return pipeRows(r, ps).filter(q => q.kind === 'gas').map(q => {
    const x = w.get(q.key) ?? (WIN_ALIAS[q.key] && !w.has('pdis') ? w.get(WIN_ALIAS[q.key]) : undefined);
    const d = q.di / 1000, A = Math.PI * d * d / 4, vw = x ? x.V / 3600 / A : 0, vmin = vOil(x ? x.rho : q.rho, d), riser = isRiser(ps, q.key);
    return { key: q.key, label: q.label, tube: q.tube, v: q.v, vw, vmin, mw: x ? x.m : 0, riser, low: riser && !!x && vw < vmin };
  });
}

// ---------- compressor pipework: a branch to every compressor and the suction / discharge headers of every stage
/** vs, vd: highest velocity in the suction / discharge header, m/s; step: distance between the compressors on the
 *  header, m; blen: length of a branch, m; hmat: material of the headers */
export interface CbState { vs: number; vd: number; step: number; blen: number; hmat: Mat }
export const CB_DEFAULT: CbState = { vs: 6, vd: 12, step: 0.6, blen: 2, hmat: 'ss' };
export interface CbRow {
  stage: StageKey; part: 'bs' | 'bd' | 'hs' | 'hd'; sec: Sec; model: string; n: number; vfd: boolean;
  m: number; mlo: number;          // flow at the highest / lowest speed (one compressor for a branch, all for a header), kg/s
  p: number; T: number; mat: Mat; ps: number; tube: string; tname: string; od: number; di: number;
  v: number; vlo: number; vmax: number; len: number; dp: number; dTs: number;
  over: boolean; psx: boolean; pover: boolean; hot: boolean; cold: boolean;
  cn: string; cnOd: number; cnOk: boolean;   // service valve connection of the compressor and whether the branch matches it
}
/** design pressure group of the suction / discharge of a stage (the same groups as the lines) */
function cbGroup(r: Result, k: StageKey, suc: boolean): PsGroup {
  if (suc) return (k === 'CM' && !r.mainMT) || k === 'LT2' ? 'lt' : k === 'PAR' ? 'rec' : 'mt';
  if (k === 'CM' || k === 'LT2') return r.two ? (r.lpp ? 'rec' : 'mt') : 'hp';
  return 'hp';
}
export function cbRows(r: Result, ps: PipeState, fMin: number, fMax: number): CbRow[] {
  const cb = { ...CB_DEFAULT, ...(ps.cb || {}) }, out: CbRow[] = [];
  for (const e of r.cmp) {
    const st = r.cs[e.key]; if (!st) continue;
    const h2s = hps(st.pout, sph(st.pin, st.hin));
    const types = e.types.filter(x => x.ok && (x.nf > 0 || x.nv > 0));
    if (!types.length) continue;
    const row = (part: CbRow['part'], model: string, n: number, vfd: boolean, m: number, mlo: number, p: number, h: number, mat: Mat, vmax: number, len: number, extra: number, cn?: [string, number]): CbRow => {
      const rho = 1 / vph(p, h), mu = muph(p, h), T = Tph(p, h), grp = cbGroup(r, e.key, part === 'bs' || part === 'hs'), PS = ps.ps?.[grp] ?? PIPE_DEFAULT.ps[grp];
      const k = pickTube(mat, PS, T, m / rho, vmax), A = Math.PI * k.d * k.d / 4;
      const dp = dpLine(rho, mu, k.v, k.d, mat, len, extra);
      const dTs = (part === 'bs' || part === 'hs') && p < CRIT.p - 1e5 ? satP(p).T - satP(Math.max(1e5, p - dp)).T : NaN;
      const suc = part === 'bs' || part === 'hs', sec: Sec = suc ? (e.key === 'CM' || e.key === 'LT2' ? 'slt' : e.key === 'PAR' ? 'rec' : 'smt') : grp === 'hp' ? 'dis' : 'dlt';
      return { stage: e.key, part, sec, model, n, vfd, m, mlo, p, T, mat, ps: PS, tube: k.tube, tname: k.tb.name, od: k.tb.od, di: k.d * 1000, v: k.v, vlo: mlo / rho / A, vmax, len, dp, dTs,
        over: k.over, psx: k.psx, pover: p / 1e5 - P_ATM > 0.9 * PS + 1e-6, hot: mat === 'k65' && T > K65_TMAX, cold: mat === 'steel' && T < CS_TMIN,
        cn: cn ? cn[0] : '', cnOd: cn ? cn[1] : NaN, cnOk: cn ? Math.abs(k.tb.od - cn[1]) <= 1.2 : true };
    };
    let msum = 0, mlo = 0, n = 0, hd = 0, mdh = 0;
    const branches: CbRow[] = [];
    for (const x of types) {
      const c = model(x.model), cn = c?.cn;
      const h2 = st.hin + r.kq * (h2s - st.hin) / x.eta;
      for (const [cnt, vfd] of [[x.nf, false], [x.nv, true]] as [number, boolean][]) {
        if (cnt <= 0) continue;
        const mx = x.m1 * (vfd ? fMax / 50 : 1), mn = vfd ? x.m1 * fMin / 50 : 0;
        branches.push(row('bs', x.model, cnt, vfd, mx, mn, st.pin, st.hin, ps.mat, VLIM.gas[1], cb.blen, ps.extra / 100, cn ? [cn[0], cn[1]] : undefined));
        branches.push(row('bd', x.model, cnt, vfd, mx, mn, st.pout, h2, ps.mat, VLIM.gas[1], cb.blen, ps.extra / 100, cn ? [cn[2], cn[3]] : undefined));
        msum += cnt * mx; mlo += cnt * mn; n += cnt; hd += cnt * mx * h2; mdh += cnt * mx;
      }
    }
    // the headers carry all the compressors of the stage at their highest speed; at the lowest flow only the VFD
    // compressors run at their lowest speed; the pressure drop is taken with the whole flow over the whole length
    // a stage with a single compressor has no headers
    const len = n * cb.step;
    if (n > 1) out.push(row('hs', '', n, false, msum, mlo, st.pin, st.hin, cb.hmat, cb.vs, len, 0));
    out.push(...branches);
    if (n > 1) out.push(row('hd', '', n, false, msum, mlo, st.pout, mdh > 0 ? hd / mdh : st.hin, cb.hmat, cb.vd, len, 0));
  }
  return bySec(out);
}
const cbLabel = (q: CbRow, name: (k: StageKey) => string) => `${name(q.stage).replace(/\s*\(.*\)\s*$/, '')} · ${t('cb.' + q.part)}` + (q.model ? ` · ${q.model} ×${q.n} ${t(q.vfd ? 'cb.vfd' : 'cb.fix')}` : `, ${q.n} ${t('cb.pcs')}`);
const cbCn = (q: CbRow) => q.cn ? (q.cnOk ? `${q.cn} ✓` : `${q.cn} → ${q.tname}`) : '';
/** table rows with a title row before every section */
function withSec<T extends { sec: Sec }>(rows: T[], n: number, row: (q: T) => Cell[], r?: Result): Cell[][] {
  const out: Cell[][] = []; let cur: Sec | null = null;
  for (const q of rows) { if (q.sec !== cur && r) { cur = q.sec; out.push([secTitle(r, cur), ...Array(n - 1).fill('')]); } out.push(row(q)); }
  return out;
}
/** title row of a section in an on-screen table: a button that collapses / expands it, with the number of its rows */
const secRow = (r: Result, id: string, s: Sec, n: number, cnt: number, open: boolean) =>
  `<tr class="psec"><th colspan="${n}" scope="rowgroup"><button type="button" class="sect" data-fold="${id}:${s}" aria-expanded="${open}"><span class="chev" aria-hidden="true">${open ? '▾' : '▸'}</span>${esc(secTitle(r, s))}<span class="cnt">${cnt}</span></button></th></tr>`;
/** buttons that collapse / expand all the sections of a table */
const foldAll = (id: string) => `<span class="foldall"><button type="button" data-foldall="${id}" data-v="1">${t('pp.foldall')}</button><button type="button" data-foldall="${id}" data-v="0">${t('pp.unfoldall')}</button></span>`;
const secCount = <T extends { sec: Sec }>(rows: T[]) => rows.reduce((m, q) => m.set(q.sec, (m.get(q.sec) ?? 0) + 1), new Map<Sec, number>());
export function cbTable(rows: CbRow[], name: (k: StageKey) => string, r?: Result): Cell[][] {
  const head = [t('cb.part'), `p, ${t('u.bar')}`, `PS, ${t('u.bar')}`, 'T, °C', `G max, ${t('u.kgh')}`, `L, ${t('u.m')}`, `v max, ${t('u.ms')}`, t('pp.matc'), t('pp.tube'), `d, ${t('u.mm')}`, `v, ${t('u.ms')}`, `v fmin, ${t('u.ms')}`, `Δp, ${t('u.bar')}`, `ΔT ${t('pp.sat')}, K`, t('cb.cn')];
  return [head, ...withSec(rows, head.length, q => [cbLabel(q, name), q.p / 1e5, q.ps, q.T, q.m * 3600, q.len, q.vmax, t('pp.m.' + q.mat), q.tube + (q.over || q.psx || q.pover || q.hot || q.cold ? ' !' : ''), q.di, q.v, q.mlo > 0 ? q.vlo : '', q.dp / 1e5, isFinite(q.dTs) ? q.dTs : '', cbCn(q)] as Cell[], r)];
}
export const CB_DEC = [0, 2, 0, 1, 1, 1, 0, 0, 0, 2, 2, 2, 3, 2, 0];
export function cbTab(r: Result, ps: PipeState, fMin: number, fMax: number, name: (k: StageKey) => string): string {
  const cb = { ...CB_DEFAULT, ...(ps.cb || {}) };
  const set = `<div class="serc">`
    + `<label>${t('cb.vs')}, ${t('u.ms')}<input type="number" data-cb="vs" value="${cb.vs}" min="1" step="0.5"></label>`
    + `<label>${t('cb.vd')}, ${t('u.ms')}<input type="number" data-cb="vd" value="${cb.vd}" min="1" step="0.5"></label>`
    + `<label>${t('cb.step')}, ${t('u.m')}<input type="number" data-cb="step" value="${cb.step}" min="0.1" step="0.1"></label>`
    + `<label>${t('cb.blen')}, ${t('u.m')}<input type="number" data-cb="blen" value="${cb.blen}" min="0" step="0.5"></label>`
    + `<label>${t('cb.hmat')}<select data-cb="hmat">${MATS.map(m => `<option value="${m}"${cb.hmat === m ? ' selected' : ''}>${t('pp.' + m)}</option>`).join('')}</select></label></div>`;
  const rows = cbRows(r, ps, fMin, fMax);
  if (!rows.length) return `<h3 class="cbh">${t('cb.title')}</h3><p class="foot">${t('cb.none')}</p>`;
  let body = '', cur: Sec | null = null;
  const ncol = cbTable([], name)[0].length, cnt = secCount(rows), fold = new Set(ps.fold ?? []);
  for (const q of rows) {
    if (q.sec !== cur) { cur = q.sec; body += secRow(r, 'c', cur, ncol, cnt.get(cur) ?? 0, !fold.has('c:' + cur)); }
    if (fold.has('c:' + q.sec)) continue;
    const hdr = q.part === 'hs' || q.part === 'hd';
    const flags = (q.over ? `<br><span class="bad">${t('pp.over')}</span>` : '') + (q.psx ? `<br><span class="bad">${t('pp.psx')}</span>` : '') + (q.pover ? `<br><span class="bad">${t('pp.pover')}</span>` : '')
      + (q.hot ? `<br><span class="bad">${t('pp.hot')}</span>` : '') + (q.cold ? `<br><span class="warnx">${t('pp.cold')}</span>` : '');
    const cn = q.cn ? (q.cnOk ? `${esc(q.cn)} <span class="okx">✓</span>` : `${esc(q.cn)}<br><span class="warnx">${t('cb.red')} ${esc(q.cn)} → ${esc(q.tname)}</span>`) : (hdr ? '' : '—');
    body += `<tr class="${hdr ? 'cbhd' : ''}"><th scope="row">${esc(cbLabel(q, name))}</th><td class="n">${num(q.p / 1e5, 2)}</td><td class="n">${q.ps}</td><td class="n">${num(q.T, 1)}</td><td class="n">${num(q.m * 3600, 1)}</td><td class="n">${num(q.len, 1)}</td><td class="n">${vr(q.vmax)}</td>`
      + `<td>${t('pp.m.' + q.mat)}</td><td>${esc(q.tube)}${flags}</td><td class="n">${num(q.di, 2)}</td><td class="n">${num(q.v, 2)}</td><td class="n">${q.mlo > 0 ? num(q.vlo, 2) : '—'}</td><td class="n">${num(q.dp / 1e5, 3)}</td><td class="n">${isFinite(q.dTs) ? num(q.dTs, 2) : '—'}</td><td>${cn}</td></tr>`;
  }
  const head = cbTable([], name)[0];
  return `<h3 class="cbh">${t('cb.title')}${info(t('cb.note'))}${foldAll('c')}</h3>` + set
    + `<div class="tw"><table class="pts pipes cbt"><thead><tr>${head.map(c => `<th>${esc(String(c))}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
    + '';
}
export const PIPE_DEC = [0, 2, 0, 1, 1, 1, 2, 0, 1, 0, 0, 0, 1, 2, 2, 3, 2];
const vr = (v: number) => num(v, Number.isInteger(v) ? 0 : 1);
const MATS: Mat[] = ['k65', 'steel', 'ss'];
export function pipeTable(rows: PipeRow[], r?: Result): Cell[][] {
  const head = [t('pp.line'), `p, ${t('u.bar')}`, `PS, ${t('u.bar')}`, 'T, °C', `ρ, ${t('u.kgm3')}`, `G, ${t('u.kgh')}`, `V, ${t('u.m3h')}`, `L, ${t('u.m')}`, `${t('pp.vrec')}, ${t('u.ms')}`, t('pp.matc'), t('pp.tube'),
    `${t('pp.pall')}, ${t('u.bar')}`, `d, ${t('u.mm')}`, `v, ${t('u.ms')}`, `Δp, ${t('u.bar')}`, `ΔT ${t('pp.sat')}, K`];
  return [head, ...withSec(rows, head.length, q => [q.label, q.p / 1e5, q.ps, q.T, q.rho, q.m * 3600, q.V, q.len, `${vr(q.vmin)}…${vr(q.vmax)}`, t('pp.m.' + q.mat), q.tube + (q.over || q.psx || q.pover || q.hot || q.cold ? ' !' : ''),
    Math.round(q.pall), q.di, q.v, q.dp / 1e5, isFinite(q.dTs) ? q.dTs : ''] as Cell[], r)];
}

/** suction lines whose saturation-temperature loss in the pipework exceeds the one set for the cycle (dts...): the
 *  cycle then evaporates colder than it assumes */
export interface DtsGap { key: string; label: string; pipe: number; cycle: number }
export function dtsGaps(rows: PipeRow[], dts: { dts: number; dts2: number; dtsMT: number; dtsMT2: number }): DtsGap[] {
  const sum = (keys: string[]) => keys.reduce((a, k) => { const q = rows.find(x => x.key === k); return a + (q && isFinite(q.dTs) ? q.dTs : 0); }, 0);
  const has = (k: string) => rows.some(x => x.key === k);
  const L: [string, string[], number][] = [['g.evap', ['evo', 'suc'], dts.dts], ['g.lt2', ['evo2', 'suc2'], dts.dts2], ['g.mt', ['mts'], dts.dtsMT], ['g.mt2', ['mts2'], dts.dtsMT2]];
  return L.filter(([, ks]) => ks.some(has)).map(([lab, ks, c]) => ({ key: ks[0], label: t(lab), pipe: sum(ks), cycle: c })).filter(g => g.pipe > g.cycle + 0.05);
}
/** the discharge lines (main / HP compressor to the gas cooler) against the discharge line loss set in the cycle, bar */
/** pct: the compressor power the missing loss leaves out, % (isothermal-like estimate ln(1 + dp/pD) / ln PR) */
export function dpdGap(rows: PipeRow[], dpd: number, r: Result): { pipe: number; cycle: number; pct: number } | null {
  const pipe = rows.filter(q => q.key === 'cdis' || q.key === 'dis').reduce((a, q) => a + q.dp / 1e5, 0);
  if (!rows.some(q => q.key === 'dis') || !(pipe > dpd + 0.05)) return null;
  const PR = r.two ? r.PR2 : r.PR, pct = 100 * Math.log(1 + (pipe - dpd) * 1e5 / r.pD) / Math.log(PR);
  return { pipe, cycle: dpd, pct };
}
/** the discharge loss gap goes to the status line and the report from this share of the compressor power, % */
export const DPD_PCT = 1.5;
type CycleLoss = { dts: number; dts2: number; dtsMT: number; dtsMT2: number; dpd: number };
/** the pipework findings as sentences (status line, report): pressure over 0.9 PS, wall or temperature of the tube,
 *  flash gas in the liquid lines, suction and discharge losses larger than the ones of the cycle */
export function pipeNotes(rows: PipeRow[], r: Result, c?: CycleLoss): string[] {
  const out: string[] = [], by = (f: (q: PipeRow) => boolean, k: string) => {
    const l = rows.filter(f).map(q => q.label);
    if (l.length) out.push(`${t('pp.notes')} — ${t(k)}: ${l.join(', ')}.`);
  };
  by(q => q.pover, 'pp.pover'); by(q => q.psx, 'pp.psx'); by(q => q.hot, 'pp.hot'); by(q => q.cold, 'pp.cold'); by(q => q.over, 'pp.over'); by(q => q.flash, 'pp.boil');
  if (c) {
    for (const g of dtsGaps(rows, c)) out.push(t('pp.dtsgap').replace('{l}', g.label).replace('{p}', num(g.pipe, 2)).replace('{c}', num(g.cycle, 2)));
    const d = dpdGap(rows, c.dpd, r);
    if (d && d.pct >= DPD_PCT) out.push(dpdText(d));
  }
  return out;
}
const dpdText = (d: { pipe: number; cycle: number; pct: number }) => t('pp.dpdgap').replace('{p}', num(d.pipe, 2)).replace('{c}', num(d.cycle, 2)).replace('{w}', num(d.pct, 1));
export function pipeTab(r: Result, ps: PipeState, dts?: CycleLoss): string {
  const rows = pipeRows(r, ps);
  const gaps = dts ? dtsGaps(rows, dts) : [], dg = dts ? dpdGap(rows, dts.dpd, r) : null;
  let body = '', cur: Sec | null = null;
  const cnt = secCount(rows), fold = new Set(ps.fold ?? []);
  for (const q of rows) {
    if (q.sec !== cur) { cur = q.sec; body += secRow(r, 'p', cur, 13, cnt.get(cur) ?? 0, !fold.has('p:' + cur)); }
    if (fold.has('p:' + q.sec)) continue;
    const flag = q.over ? `<br><span class="bad">${t('pp.over')}</span>` : q.low ? `<br><span class="warnx">${t('pp.low')}</span>` : '';
    body += `<tr><th scope="row">${esc(q.label)}</th><td class="n">${num(q.p / 1e5, 2)}</td><td class="n">${q.ps}${q.pover ? `<br><span class="bad">${t('pp.pover')}</span>` : ''}</td><td class="n">${num(q.T, 1)}</td><td class="n">${num(q.m * 3600, 1)}</td>`
      + `<td class="n"><input type="number" class="len" data-pipe="${q.key}" value="${q.len}" min="0" step="1" aria-label="${esc(q.label)}: L"></td>`
      + `<td class="n">${vr(q.vmin)}…${vr(q.vmax)}</td>`
      + `<td><select class="pmat" data-pipemat="${q.key}" aria-label="${esc(q.label)}: ${esc(t('pp.matc'))}">${MATS.map(m => `<option value="${m}"${q.mat === m ? ' selected' : ''}>${t('pp.m.' + m)}</option>`).join('')}</select></td>`
      + `<td title="${esc(t('pp.pall'))} ${Math.round(q.pall)} ${t('u.bar')}">${esc(q.tube)}${q.psx ? `<br><span class="bad">${t('pp.psx')}</span>` : ''}${q.hot ? `<br><span class="bad">${t('pp.hot')}</span>` : ''}${q.cold ? `<br><span class="warnx">${t('pp.cold')}</span>` : ''}</td><td class="n">${num(q.di, 2)}</td><td class="n">${num(q.v, 2)}${flag}</td><td class="n">${num(q.dp / 1e5, 3)}</td><td class="n">${isFinite(q.dTs) ? num(q.dTs, 2) : q.flash ? `<span class="warnx" title="${esc(t('pp.flasht'))}">${t('pp.boil')}<br>${num(q.sub, 2)} &lt; ${num(q.subNeed, 2)} K</span>` : q.satl ? `<span class="mut" title="${esc(t('pp.satlt'))}">${t('pp.satl')}</span>` : '—'}</td></tr>`;
  }
  // on screen: without the density, the volume flow and the allowable pressure (they stay in the workbook)
  const head = pipeTable([])[0].filter((_, i) => i !== 4 && i !== 6 && i !== 11);
  // the saturation temperature at the design pressure: above it at standstill the line needs a standstill unit or relief
  const tsPS = (g: PsGroup) => { const pa = ((ps.ps?.[g] ?? PIPE_DEFAULT.ps[g]) + P_ATM) * 1e5; return pa < CRIT.p ? `${t('pp.tsat')} ${num(satP(pa).T, 1)} °C` : t('pp.supc'); };
  const psSel = (g: PsGroup) => `<label>PS ${t('pp.g.' + g)}, ${t('u.bar')}<select data-pipe="ps-${g}">${PS_OPTS[g].map(v => `<option value="${v}"${(ps.ps?.[g] ?? PIPE_DEFAULT.ps[g]) === v ? ' selected' : ''}>${v}</option>`).join('')}</select><span class="pst">${tsPS(g)}</span></label>`;
  return `<h3 class="cbh">${t('pp.lines')}${info(t('pp.note'))}${foldAll('p')}</h3><div class="serc"><label>${t('pp.matall')}<select data-pipe="mat">${MATS.map(m => `<option value="${m}"${ps.mat === m ? ' selected' : ''}>${t('pp.' + m)}</option>`).join('')}</select></label>`
    + `<label>${t('pp.extra')}<input type="number" data-pipe="extra" value="${ps.extra}" min="0" step="5"></label>`
    + `<label>${t('pp.lift')}<input type="number" data-pipe="lift" value="${ps.lift ?? 0}" min="0" step="0.5"></label></div>`
    + `<div class="serc"><span class="kl">${t('pp.psh')}${info(t('pp.psnote'))}</span>${(['lt', 'mt', 'rec', 'hp'] as PsGroup[]).map(psSel).join('')}</div>`
    + (gaps.length || dg ? `<p class="warnline">${[...gaps.map(g => t('pp.dtsgap').replace('{l}', g.label).replace('{p}', num(g.pipe, 2)).replace('{c}', num(g.cycle, 2))),
      ...(dg ? [dpdText(dg)] : [])].map(esc).join('<br>')}</p>` : '')
    + `<div class="tw"><table class="pts pipes"><thead><tr>${head.map(c => `<th>${esc(String(c))}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
    + '';
}
