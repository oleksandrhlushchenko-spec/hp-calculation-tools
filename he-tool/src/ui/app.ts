// Application shell: input rail, KPI strip, tabs. Every change of an input is sent to the calculation worker
// (CoolProp in WebAssembly); the page shows the latest answer. The same script runs as the page and as the worker.
import { solveCoil, type CoilInput, type CoilResult, type Kind } from '../core/coil';
import { initCP } from '../core/cp';
import type { FluidSpec } from '../core/fluid';
import { withCP } from '../core/fluid';
import type { FinType } from '../core/geom';
import { t, num, setLang, type Lang } from './i18n';
import { esc } from './plot';
import { coilSvg, profilePlots } from './draw';
import { info } from './info';
import { solvePlate, type PlateInput, type PlateResult } from '../core/plate';
import { plateSvg, plateTable, plateProfiles, plateGeo, plateMeth, plateCsv } from './plateUi';
import { solveShell, type ShellInput, type ShellResult } from '../core/shell';
import type { Layout } from '../core/shellGeom';
import { shellSvg, shellTable, shellProfiles, shellGeo, shellMeth, shellCsv } from './shellUi';

declare const __APP_VERSION__: string;
type Theme = 'auto' | 'light' | 'dark';
type Tgt = 'm' | 'sh' | 'sc' | 'tout';
type Hx = 'air' | 'plate' | 'shell';
export interface Inputs {
  kind: Kind; fluid: string; glyc: number;
  /** own mixture (fluid = 'mix'): up to three components (CoolProp names, '' unused) and their mass shares, % */
  mixC: string[]; mixW: number[];
  /** values of the duty-specific inputs per duty (restored on a switch of duty) */
  byKind?: Partial<Record<Kind, Pick<Inputs, 'fluid' | 'glyc' | 'tIn' | 'tOut' | 'pIn' | 'tgt' | 'mKgH' | 'sT'>>>;
  te: number; inMode: 'tliq' | 'x'; tLiq: number; xIn: number; tc: number; tIn: number; pIn: number;
  tgt: Tgt; sh: number; sc: number; tOut: number; mKgH: number;
  airT: number; airRH: number; airV: number; pAtm: number;
  preset: string; Do: number; tw: number; Pt: number; Pl: number; Nt: number; Nr: number; L: number; Fp: number; tf: number;
  fin: FinType; Lp: number; Lh: number; Pd: number; Xf: number; finMat: 'al' | 'cu'; tubeMat: 'cu' | 'al' | 'ss'; Nc: number; arr: 'counter' | 'parallel';
  nseg: number; evapCorr: 'shah' | 'gw'; condCorr: 'cav' | 'shah'; kAir: number; kRef: number;
  hx: Hx;
  sFluid: string; sGlyc: number; sT: number; sV: number; sP: number;
  plPre: string; plN: number; plL: number; plW: number; plB: number; plLam: number; plBeta: number; plT: number; plDp: number; plMat: 'ss' | 'ti';
  plArr: 'counter' | 'parallel'; plSeg: number; plCond: 'yan' | 'longo'; plRf: number; plKA: number; plKB: number;
  /** shell-and-tube: preset, shell inside diameter, tube length (mm), tubes, passes, tube outside diameter, wall, pitch (mm),
   *  layout (°), baffle cut (%), central baffle spacing (mm), tube material, enhancements, where side A flows */
  stPre: string; stDs: number; stL: number; stNt: number; stNp: number; stDo: number; stTw: number; stPt: number; stLay: string;
  stBc: number; stLbc: number; stLbb: number; stNss: number; stMat: 'cu' | 'cuni' | 'ss' | 'cs'; stIn: 'smooth' | 'microfin'; stE: number; stNf: number; stApex: number;
  stOut: 'smooth' | 'lowfin'; stFpi: number; stFh: number; stFt: number; stPlace: 'tube' | 'shell'; stArr: 'counter' | 'parallel';
  stSeg: number; stRfi: number; stRfo: number; stKT: number; stKS: number;
}
export const DEFAULTS: Inputs = {
  kind: 'evap', fluid: 'Propane', glyc: 30, mixC: ['Propane', 'IsoButane', ''], mixW: [50, 50, 0],
  te: 5, inMode: 'tliq', tLiq: 40, xIn: 0.25, tc: 45, tIn: 75, pIn: 90,
  tgt: 'sh', sh: 5, sc: 3, tOut: 35, mKgH: 200,
  airT: 27, airRH: 50, airV: 4000, pAtm: 101.325,
  preset: '38', Do: 9.52, tw: 0.35, Pt: 25.4, Pl: 22, Nt: 24, Nr: 4, L: 1000, Fp: 2.1, tf: 0.12,
  fin: 'louver', Lp: 2.4, Lh: 1.4, Pd: 1.08, Xf: 4.58, finMat: 'al', tubeMat: 'cu', Nc: 8, arr: 'counter',
  nseg: 6, evapCorr: 'shah', condCorr: 'cav', kAir: 1, kRef: 1,
  hx: 'air',
  sFluid: 'Water', sGlyc: 30, sT: 12, sV: 1.71, sP: 3,
  plPre: 'p022', plN: 40, plL: 250, plW: 77, plB: 1.7, plLam: 7, plBeta: 60, plT: 0.3, plDp: 16, plMat: 'ss',
  plArr: 'counter', plSeg: 40, plCond: 'yan', plRf: 0, plKA: 1, plKB: 1,
  stPre: 'dx160', stDs: 160, stL: 1843, stNt: 72, stNp: 2, stDo: 9.52, stTw: 0.35, stPt: 14.3, stLay: '30', stBc: 25, stLbc: 71, stLbb: 0, stNss: 0, stMat: 'cu',
  stIn: 'microfin', stE: 0.2, stNf: 60, stApex: 40, stOut: 'smooth', stFpi: 26, stFh: 1.0, stFt: 0.3, stPlace: 'tube', stArr: 'counter',
  stSeg: 0, stRfi: 0, stRfo: 0, stKT: 1, stKS: 1,
};
/** typical shell-and-tube units (generic, sizes of common catalogue units; tube count fits the shell) */
interface StPre { name: string; Ds: number; L: number; Nt: number; Np: number; Do: number; tw: number; Pt: number; lay: string; Bc: number; Lbc: number;
  inner: 'smooth' | 'microfin'; outer: 'smooth' | 'lowfin'; place?: 'tube' | 'shell' }
export const ST_PRESETS: Record<string, StPre> = {
  dx160: { name: 'DX · Ø160 × 1843, 72 × 3/8″ мікроребр., 2 ходи', Ds: 160, L: 1843, Nt: 72, Np: 2, Do: 9.52, tw: 0.35, Pt: 14.3, lay: '30', Bc: 25, Lbc: 71, inner: 'microfin', outer: 'smooth' },
  dx273: { name: 'DX · Ø257 × 2400, 220 × 3/8″ мікроребр., 4 ходи', Ds: 257, L: 2400, Nt: 220, Np: 4, Do: 9.52, tw: 0.35, Pt: 14.3, lay: '30', Bc: 25, Lbc: 120, inner: 'microfin', outer: 'smooth' },
  k150: { name: 'Конд. газ в обичайці · Ø150 × 800, 50 × 1/2″ low-fin', Ds: 150, L: 800, Nt: 50, Np: 2, Do: 12.7, tw: 0.6, Pt: 15.9, lay: '30', Bc: 25, Lbc: 140, inner: 'smooth', outer: 'lowfin', place: 'shell' },
  gc128: { name: 'Газоохолоджувач · Ø128 × 3353, 57 × 3/8″, 1 хід', Ds: 128, L: 3353, Nt: 57, Np: 1, Do: 9.52, tw: 1.0, Pt: 11.9, lay: '30', Bc: 25, Lbc: 152, inner: 'smooth', outer: 'smooth' },
  w200: { name: 'Вода/вода · Ø200 × 2000, 60 × 16 мм, 2 ходи', Ds: 200, L: 2000, Nt: 60, Np: 2, Do: 16, tw: 1.0, Pt: 20, lay: '30', Bc: 25, Lbc: 150, inner: 'smooth', outer: 'smooth' },
};
const ST_K: Record<string, number> = { cu: 380, cuni: 45, ss: 16, cs: 50 };
/** typical brazed plates (generic sizes; channel length and width between the ports, pressing depth, pitch, port) */
const PL_PRESETS: Record<string, { name: string; L: number; W: number; b: number; lam: number; t: number; Dp: number }> = {
  p022: { name: '≈0,022 м² · 250 × 77', L: 250, W: 77, b: 1.7, lam: 7, t: 0.3, Dp: 16 },
  p040: { name: '≈0,04 м² · 400 × 90', L: 400, W: 90, b: 2.0, lam: 7, t: 0.3, Dp: 25 },
  p065: { name: '≈0,065 м² · 470 × 120', L: 470, W: 120, b: 2.0, lam: 8, t: 0.35, Dp: 33 },
  p115: { name: '≈0,12 м² · 520 × 195', L: 520, W: 195, b: 2.2, lam: 8, t: 0.4, Dp: 42 },
  p250: { name: '≈0,25 м² · 800 × 270', L: 800, W: 270, b: 2.4, lam: 9, t: 0.4, Dp: 65 },
};
const PL_K: Record<string, number> = { ss: 16, ti: 21 };
/** typical tube patterns: outer diameter, wall, Pt, Pl, fin thickness */
const PRESETS: Record<string, { name: string; Do: number; tw: number; Pt: number; Pl: number; tf: number }> = {
  '7': { name: '7 мм · 21 × 12,7', Do: 7, tw: 0.27, Pt: 21, Pl: 12.7, tf: 0.1 },
  '38': { name: '3/8″ · 25,4 × 22', Do: 9.52, tw: 0.35, Pt: 25.4, Pl: 22, tf: 0.12 },
  '12': { name: '1/2″ · 31,75 × 27,5', Do: 12.7, tw: 0.41, Pt: 31.75, Pl: 27.5, tf: 0.15 },
  '58': { name: '5/8″ · 38,1 × 33', Do: 15.88, tw: 0.5, Pt: 38.1, Pl: 33, tf: 0.2 },
};
const REFRIGERANTS: [string, string][] = [
  ['Propane', 'R290'], ['Propylene', 'R1270'], ['IsoButane', 'R600a'], ['n-Butane', 'R600'], ['n-Pentane', 'R601'], ['Isopentane', 'R601a'], ['CarbonDioxide', 'R744'], ['Ammonia', 'R717'],
  ['R32', 'R32'], ['R134a', 'R134a'], ['R152A', 'R152a'], ['R1234yf', 'R1234yf'], ['R1234ze(E)', 'R1234ze(E)'], ['R22', 'R22'],
];
/** ready blends as real mixtures of their components (mass %, ASHRAE 34 compositions); CoolProp mixes them with its
 *  interaction parameters, so the glide is that of the blend (not a pseudo-pure fluid) */
const BLENDS: { id: string; c: string[]; w: number[] }[] = [
  { id: 'R404A', c: ['R125', 'R143a', 'R134a'], w: [44, 52, 4] }, { id: 'R407A', c: ['R32', 'R125', 'R134a'], w: [20, 40, 40] },
  { id: 'R407C', c: ['R32', 'R125', 'R134a'], w: [23, 25, 52] }, { id: 'R407F', c: ['R32', 'R125', 'R134a'], w: [30, 30, 40] },
  { id: 'R410A', c: ['R32', 'R125'], w: [50, 50] }, { id: 'R507A', c: ['R125', 'R143a'], w: [50, 50] },
  { id: 'R448A', c: ['R32', 'R125', 'R1234yf', 'R134a', 'R1234ze(E)'], w: [26, 26, 20, 21, 7] }, { id: 'R449A', c: ['R32', 'R125', 'R1234yf', 'R134a'], w: [24.3, 24.7, 25.3, 25.7] },
  { id: 'R450A', c: ['R134a', 'R1234ze(E)'], w: [42, 58] }, { id: 'R452A', c: ['R1234yf', 'R32', 'R125'], w: [30, 11, 59] },
  { id: 'R452B', c: ['R32', 'R125', 'R1234yf'], w: [67, 7, 26] }, { id: 'R454A', c: ['R32', 'R1234yf'], w: [35, 65] },
  { id: 'R454B', c: ['R32', 'R1234yf'], w: [68.9, 31.1] }, { id: 'R454C', c: ['R32', 'R1234yf'], w: [21.5, 78.5] },
  { id: 'R455A', c: ['CarbonDioxide', 'R32', 'R1234yf'], w: [3, 21.5, 75.5] }, { id: 'R513A', c: ['R1234yf', 'R134a'], w: [56, 44] },
  { id: 'R433A', c: ['Propylene', 'Propane'], w: [30, 70] }, { id: 'R436A', c: ['Propane', 'IsoButane'], w: [56, 44] },
  { id: 'R436B', c: ['Propane', 'IsoButane'], w: [52, 48] }, { id: 'R441A', c: ['Ethane', 'Propane', 'IsoButane', 'n-Butane'], w: [3.1, 54.8, 6, 36.1] },
  { id: 'R443A', c: ['Propylene', 'Propane', 'IsoButane'], w: [55, 40, 5] }, { id: 'R510A', c: ['DimethylEther', 'IsoButane'], w: [88, 12] },
  { id: 'R511A', c: ['Propane', 'DimethylEther'], w: [95, 5] },
];
/** components of an own mixture (hydrocarbons first; no ammonia) */
const MIXC: [string, string][] = [
  ['Propane', 'R290'], ['Propylene', 'R1270'], ['Ethane', 'R170'], ['IsoButane', 'R600a'], ['n-Butane', 'R600'], ['n-Pentane', 'R601'], ['Isopentane', 'R601a'],
  ['DimethylEther', 'RE170'], ['CarbonDioxide', 'R744'], ['R32', 'R32'], ['R125', 'R125'], ['R134a', 'R134a'], ['R143a', 'R143a'], ['R152A', 'R152a'],
  ['R1234yf', 'R1234yf'], ['R1234ze(E)', 'R1234ze(E)'],
];
const mixName = (c: string[], w: number[]) => {
  const k = c.map((x, n) => [x, w[n]] as const).filter(([x, v]) => x && v > 0);
  return k.map(([x]) => MIXC.find(m => m[0] === x)?.[1] ?? x).join('/') + ' ' + k.map(([, v]) => +v.toFixed(1)).join('/') + ' %';
};
/** the refrigerant of the page inputs as a core spec */
function refSpec(i: Inputs): FluidSpec {
  const b = BLENDS.find(x => x.id === i.fluid);
  if (b) return { name: b.c.join('&'), mix: { ids: b.c, w: b.w.map(v => v / 100) } };
  if (i.fluid === 'mix') {
    const k = i.mixC.map((x, n) => [x, i.mixW[n]] as const).filter(([x, v]) => x && v > 0), tot = k.reduce((a, [, v]) => a + v, 0) || 1;
    if (k.length === 1) return { name: k[0][0] };
    return { name: k.map(([x]) => x).join('&'), mix: { ids: k.map(([x]) => x), w: k.map(([, v]) => v / tot) } };
  }
  return { name: i.fluid };
}
/** the own mixture is calculated only when every chosen component has a share and the shares make 100 % */
const mixSum = (i: Inputs) => i.mixC.reduce((a, x, n) => a + (x ? i.mixW[n] || 0 : 0), 0);
const mixReady = (i: Inputs) => i.fluid !== 'mix' || (i.mixC.some((x, n) => x && i.mixW[n] > 0) && Math.abs(mixSum(i) - 100) < 0.01);
const refName = (i: Inputs) => BLENDS.some(b => b.id === i.fluid) ? i.fluid : i.fluid === 'mix' ? mixName(i.mixC, i.mixW) : REFRIGERANTS.find(r => r[0] === i.fluid)?.[1] ?? i.fluid;
/** liquids of CoolProp INCOMP (SecCool data, Melinder): solutions with a mass fraction (min, max, default %) and ready brines */
interface Liq { v: string; l: string; grp: number; frac?: [number, number, number] }
const LIQ: Liq[] = [
  { v: 'Water', l: 'Вода / Water', grp: 0 },
  { v: 'MEG', l: 'Етиленгліколь / MEG', grp: 0, frac: [5, 60, 30] }, { v: 'MPG', l: 'Пропіленгліколь / MPG', grp: 0, frac: [5, 60, 30] },
  { v: 'MEA', l: 'Етанол / ethanol', grp: 0, frac: [5, 60, 30] }, { v: 'MMA', l: 'Метанол / methanol', grp: 0, frac: [5, 60, 25] }, { v: 'MGL', l: 'Гліцерин / glycerol', grp: 0, frac: [5, 60, 40] },
  { v: 'MAM', l: 'Аміак / ammonia (aq)', grp: 0, frac: [5, 30, 15] },
  { v: 'FRE', l: 'Freezium (форміат калію)', grp: 1, frac: [19, 50, 40] },
  { v: 'TY10', l: 'Tyfoxit 1.10 (−10 °C)', grp: 1 }, { v: 'TY15', l: 'Tyfoxit 1.15 (−20 °C)', grp: 1 }, { v: 'TY20', l: 'Tyfoxit 1.20 (−40 °C)', grp: 1 }, { v: 'TY24', l: 'Tyfoxit 1.24 (−55 °C)', grp: 1 },
  { v: 'ZS10', l: 'Zitrec S-10', grp: 1 }, { v: 'ZS25', l: 'Zitrec S-25', grp: 1 }, { v: 'ZS40', l: 'Zitrec S-40', grp: 1 }, { v: 'ZS45', l: 'Zitrec S-45', grp: 1 }, { v: 'ZS55', l: 'Zitrec S-55', grp: 1 },
  { v: 'AS10', l: 'Temper −10', grp: 1 }, { v: 'AS20', l: 'Temper −20', grp: 1 }, { v: 'AS30', l: 'Temper −30', grp: 1 }, { v: 'AS40', l: 'Temper −40', grp: 1 }, { v: 'AS55', l: 'Temper −55', grp: 1 },
  { v: 'HC10', l: 'Dynalene HC-10', grp: 1 }, { v: 'HC20', l: 'Dynalene HC-20', grp: 1 }, { v: 'HC30', l: 'Dynalene HC-30', grp: 1 }, { v: 'HC40', l: 'Dynalene HC-40', grp: 1 }, { v: 'HC50', l: 'Dynalene HC-50', grp: 1 },
  { v: 'MKF', l: 'Форміат калію / K formate', grp: 2, frac: [5, 48, 40] }, { v: 'MKA', l: 'Ацетат калію / K acetate', grp: 2, frac: [5, 45, 35] },
  { v: 'MCA', l: 'Хлорид кальцію / CaCl₂', grp: 2, frac: [5, 30, 25] }, { v: 'MMG', l: 'Хлорид магнію / MgCl₂', grp: 2, frac: [5, 30, 20] },
  { v: 'MNA', l: 'Хлорид натрію / NaCl', grp: 2, frac: [5, 23, 20] }, { v: 'MKC', l: 'Карбонат калію / K₂CO₃', grp: 2, frac: [5, 40, 30] },
  { v: 'XLT', l: 'Syltherm XLT', grp: 3 }, { v: 'DowJ', l: 'Dowtherm J', grp: 3 }, { v: 'S800', l: 'Syltherm 800', grp: 3 },
];
const LIQ_GRP = ['lg.sol', 'lg.brand', 'lg.salt', 'lg.oil'];
const LIQUIDS: [string, string][] = LIQ.map(l => [l.v, l.l]);
const liqOf = (v: string) => LIQ.find(l => l.v === v);
const liqSpec = (v: string, pct: number) => { const l = liqOf(v); return v === 'Water' ? { name: 'Water' } : l?.frac ? { name: v, incomp: true, frac: pct / 100 } : { name: v, incomp: true }; };
function liqOptions(sel: string): string {
  return LIQ_GRP.map((g, k) => `<optgroup label="${esc(t(g))}">` + LIQ.filter(l => l.grp === k).map(l => `<option value="${l.v}"${l.v === sel ? ' selected' : ''}>${esc(l.l)}</option>`).join('') + '</optgroup>').join('');
}
const KINDS: Kind[] = ['evap', 'cond', 'gc', 'liq'];
const TGTS: Record<Kind, Tgt[]> = { evap: ['sh', 'm'], cond: ['sc', 'm'], gc: ['tout', 'm'], liq: ['m', 'tout'] };
const K_MAT: Record<string, number> = { al: 210, cu: 390, ss: 16 };
const RHO_MAT: Record<string, number> = { al: 2700, cu: 8930, ss: 7900 };

interface State { inp: Inputs; tab: string; lang: Lang; open: Record<string, boolean>; theme?: Theme }
const KEY = 'aircoil.v1';
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const st: State = { inp: clone(DEFAULTS), tab: 'scheme', lang: 'uk', open: { 'g.kind': true, 'g.fluid': true, 'g.side': true, 'g.air': true, 'g.geom': true, 'g.calc': false, 'g.sec': true, 'g.shell': true } };
try {
  const saved = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(KEY) || 'null') : null;
  if (saved?.inp) { st.inp = { ...clone(DEFAULTS), ...saved.inp }; st.tab = saved.tab ?? st.tab; st.lang = saved.lang ?? st.lang; st.open = { ...st.open, ...(saved.open ?? {}) }; st.theme = saved.theme; }
} catch { /* fresh start */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } };

/** inputs of the core from the page inputs (units of the page: mm, °C, %, kg/h, m³/h, bar, kPa) */
export function toCore(i: Inputs): CoilInput {
  const liq = i.kind === 'liq';
  const fluid = liq ? liqSpec(i.fluid, i.glyc) : refSpec(i);
  const target = i.tgt === 'm' ? { by: 'm' as const } : i.tgt === 'sh' ? { by: 'sh' as const, v: i.sh } : i.tgt === 'sc' ? { by: 'sc' as const, v: i.sc } : { by: 'tout' as const, v: i.tOut };
  return {
    geom: { Do: i.Do / 1e3, tw: i.tw / 1e3, Pt: i.Pt / 1e3, Pl: i.Pl / 1e3, Nt: i.Nt, Nr: i.Nr, L: i.L / 1e3, Fp: i.Fp / 1e3, tf: i.tf / 1e3, fin: i.fin,
      Lp: i.Lp / 1e3, Lh: i.Lh / 1e3, Pd: i.Pd / 1e3, Xf: i.Xf / 1e3, kFin: K_MAT[i.finMat], kTube: K_MAT[i.tubeMat], rhoFin: RHO_MAT[i.finMat], rhoTube: RHO_MAT[i.tubeMat], Nc: i.Nc },
    air: { t: i.airT, rh: i.airRH / 100, V: i.airV, p: i.pAtm * 1e3 },
    fluid, kind: i.kind, te: i.te, tLiq: i.inMode === 'tliq' ? i.tLiq : undefined, xIn: i.xIn, tc: i.tc, tIn: i.tIn, pIn: i.pIn * 1e5,
    m: i.mKgH / 3600, target, arrangement: i.arr, nseg: i.nseg, evapCorr: i.evapCorr, condCorr: i.condCorr, kAir: i.kAir, kRef: i.kRef,
  };
}

/** inputs of the plate model from the page inputs */
export function toPlate(i: Inputs): PlateInput {
  const c = toCore(i);
  const sec = liqSpec(i.sFluid, i.sGlyc);
  return {
    geom: { N: Math.round(i.plN), L: i.plL / 1e3, W: i.plW / 1e3, b: i.plB / 1e3, lam: i.plLam / 1e3, beta: i.plBeta, t: i.plT / 1e3, kPlate: PL_K[i.plMat] ?? 16, Dp: i.plDp / 1e3 },
    kind: c.kind, fluid: c.fluid, te: c.te, xIn: c.xIn, tLiq: c.tLiq, tc: c.tc, pIn: c.pIn, tIn: c.tIn, m: c.m, target: c.target,
    sec: { fluid: sec, tIn: i.sT, V: i.sV, p: i.sP * 1e5 }, arrangement: i.plArr, nseg: i.plSeg, condCorr: i.plCond,
    rf: i.plRf / 1e3, kA: i.plKA, kB: i.plKB,
  };
}

/** inputs of the shell-and-tube model from the page inputs; a DX evaporator and a gas cooler have side A in the tubes */
export function toShell(i: Inputs): ShellInput {
  const c = toCore(i);
  const place = i.kind === 'cond' || i.kind === 'liq' ? i.stPlace : 'tube';
  return {
    geom: { Ds: i.stDs / 1e3, Do: i.stDo / 1e3, tw: i.stTw / 1e3, kTube: ST_K[i.stMat] ?? 380, L: i.stL / 1e3, Nt: Math.round(i.stNt), Pt: i.stPt / 1e3,
      layout: +i.stLay as Layout, Np: Math.round(i.stNp), Bc: i.stBc / 100, Lbc: i.stLbc / 1e3, Lbb: i.stLbb > 0 ? i.stLbb / 1e3 : undefined, Nss: Math.round(i.stNss),
      inner: i.stIn, mf: i.stIn === 'microfin' ? { e: i.stE / 1e3, nf: Math.round(i.stNf), apex: i.stApex } : undefined,
      outer: i.stOut, lf: i.stOut === 'lowfin' ? { fpm: i.stFpi / 0.0254, h: i.stFh / 1e3, tf: i.stFt / 1e3 } : undefined },
    kind: c.kind, placeA: place, fluid: c.fluid, te: c.te, xIn: c.xIn, tLiq: c.tLiq, tc: c.tc, pIn: c.pIn, tIn: c.tIn, m: c.m, target: c.target,
    sec: { fluid: liqSpec(i.sFluid, i.sGlyc), tIn: i.sT, V: i.sV, p: i.sP * 1e5 }, arrangement: i.stArr, nseg: i.stSeg > 0 ? Math.round(i.stSeg) : undefined,
    rfi: i.stRfi / 1e3, rfo: i.stRfo / 1e3, kT: i.stKT, kS: i.stKS, evapCorr: i.evapCorr, condCorr: i.condCorr,
  };
}

// ---------------------------------------------------------------- inputs
interface Field { k: keyof Inputs; label: string; min: number; max: number; step: number; unit: string; dec: number; when?: (i: Inputs) => boolean }
interface Seg { key: keyof Inputs; opts: [string, string][]; label?: string; when?: (i: Inputs) => boolean }
interface Group { g: string; items: (Field | Seg | 'fluid' | 'preset' | 'sfluid' | 'plpre' | 'stpre')[]; hx?: Hx[] }
const isK = (...k: Kind[]) => (i: Inputs) => k.includes(i.kind);
const isSeg = (x: Field | Seg | string): x is Seg => typeof x === 'object' && 'opts' in x;
const GROUPS: Group[] = [
  { g: 'g.fluid', items: ['fluid', { k: 'glyc', label: 'f.glyc', min: 1, max: 60, step: 1, unit: '%', dec: 0, when: i => i.kind === 'liq' && !!liqOf(i.fluid)?.frac }] },
  { g: 'g.side', items: [
    { k: 'te', label: 'f.te', min: -50, max: 60, step: 0.5, unit: '°C', dec: 1, when: isK('evap') },
    { key: 'inMode', opts: [['tliq', 'x.tliq'], ['x', 'x.x']], label: 'x.inl', when: isK('evap') },
    { k: 'tLiq', label: 'f.tLiq', min: -40, max: 90, step: 0.5, unit: '°C', dec: 1, when: i => i.kind === 'evap' && i.inMode === 'tliq' },
    { k: 'xIn', label: 'f.xIn', min: 0, max: 0.95, step: 0.01, unit: '', dec: 2, when: i => i.kind === 'evap' && i.inMode === 'x' },
    { k: 'tc', label: 'f.tc', min: -10, max: 90, step: 0.5, unit: '°C', dec: 1, when: isK('cond') },
    { k: 'pIn', label: 'f.pIn', min: 1, max: 160, step: 0.5, unit: 'u.bar', dec: 1, when: isK('gc', 'liq') },
    { k: 'tIn', label: 'f.tIn', min: -40, max: 200, step: 0.5, unit: '°C', dec: 1, when: isK('cond', 'gc', 'liq') },
    { key: 'tgt', opts: [], label: 'x.tgt' },
    { k: 'sh', label: 'f.sh', min: 0.5, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => i.tgt === 'sh' },
    { k: 'sc', label: 'f.sc', min: 0.5, max: 30, step: 0.5, unit: 'K', dec: 1, when: i => i.tgt === 'sc' },
    { k: 'tOut', label: 'f.tOut', min: -40, max: 200, step: 0.5, unit: '°C', dec: 1, when: i => i.tgt === 'tout' },
    { k: 'mKgH', label: 'f.m', min: 0.1, max: 1e6, step: 1, unit: 'u.kgh', dec: 1, when: i => i.tgt === 'm' },
  ] },
  { g: 'g.air', hx: ['air'], items: [
    { k: 'airT', label: 'f.airT', min: -40, max: 80, step: 0.5, unit: '°C', dec: 1 }, { k: 'airRH', label: 'f.airRH', min: 0, max: 100, step: 1, unit: '%', dec: 0 },
    { k: 'airV', label: 'f.airV', min: 10, max: 1e6, step: 10, unit: 'u.m3h', dec: 0 }, { k: 'pAtm', label: 'f.pAtm', min: 50, max: 110, step: 0.1, unit: 'u.kPa', dec: 2 },
  ] },
  { g: 'g.geom', hx: ['air'], items: ['preset',
    { k: 'Do', label: 'f.Do', min: 3, max: 30, step: 0.01, unit: 'u.mm', dec: 2 }, { k: 'tw', label: 'f.tw', min: 0.1, max: 3, step: 0.01, unit: 'u.mm', dec: 2 },
    { k: 'Pt', label: 'f.Pt', min: 5, max: 80, step: 0.05, unit: 'u.mm', dec: 2 }, { k: 'Pl', label: 'f.Pl', min: 5, max: 80, step: 0.05, unit: 'u.mm', dec: 2 },
    { k: 'Nt', label: 'f.Nt', min: 1, max: 200, step: 1, unit: 'u.pcs', dec: 0 }, { k: 'Nr', label: 'f.Nr', min: 1, max: 20, step: 1, unit: 'u.pcs', dec: 0 },
    { k: 'L', label: 'f.L', min: 50, max: 10000, step: 10, unit: 'u.mm', dec: 0 },
    { key: 'fin', opts: [['plain', 'fin.plain'], ['louver', 'fin.louver'], ['wavy', 'fin.wavy']], label: 'f.fin' },
    { k: 'Fp', label: 'f.Fp', min: 0.8, max: 15, step: 0.05, unit: 'u.mm', dec: 2 }, { k: 'tf', label: 'f.tf', min: 0.05, max: 1, step: 0.01, unit: 'u.mm', dec: 2 },
    { k: 'Lp', label: 'f.Lp', min: 0.5, max: 6, step: 0.05, unit: 'u.mm', dec: 2, when: i => i.fin === 'louver' }, { k: 'Lh', label: 'f.Lh', min: 0.2, max: 3, step: 0.05, unit: 'u.mm', dec: 2, when: i => i.fin === 'louver' },
    { k: 'Pd', label: 'f.Pd', min: 0.2, max: 4, step: 0.02, unit: 'u.mm', dec: 2, when: i => i.fin === 'wavy' }, { k: 'Xf', label: 'f.Xf', min: 1, max: 15, step: 0.05, unit: 'u.mm', dec: 2, when: i => i.fin === 'wavy' },
    { key: 'finMat', opts: [['al', 'mat.al'], ['cu', 'mat.cu']], label: 'f.finMat' }, { key: 'tubeMat', opts: [['cu', 'mat.cu'], ['al', 'mat.al'], ['ss', 'mat.ss']], label: 'f.tubeMat' },
    { k: 'Nc', label: 'f.Nc', min: 1, max: 200, step: 1, unit: 'u.pcs', dec: 0 },
    { key: 'arr', opts: [['counter', 'arr.counter'], ['parallel', 'arr.parallel']], label: 'f.arr' },
  ] },
  { g: 'g.sec', hx: ['plate', 'shell'], items: ['sfluid',
    { k: 'sGlyc', label: 'f.sGlyc', min: 1, max: 60, step: 1, unit: '%', dec: 0, when: i => !!liqOf(i.sFluid)?.frac },
    { k: 'sT', label: 'f.sT', min: -40, max: 130, step: 0.5, unit: '°C', dec: 1 }, { k: 'sV', label: 'f.sV', min: 0.01, max: 1e4, step: 0.01, unit: 'u.m3h', dec: 2 },
    { k: 'sP', label: 'f.sP', min: 1, max: 30, step: 0.5, unit: 'u.bar', dec: 1 },
  ] },
  { g: 'g.plate', hx: ['plate'], items: ['plpre',
    { k: 'plN', label: 'f.plN', min: 4, max: 400, step: 1, unit: 'u.pcs', dec: 0 },
    { k: 'plL', label: 'f.plL', min: 50, max: 3000, step: 1, unit: 'u.mm', dec: 0 }, { k: 'plW', label: 'f.plW', min: 20, max: 1500, step: 1, unit: 'u.mm', dec: 0 },
    { k: 'plB', label: 'f.plB', min: 0.5, max: 8, step: 0.05, unit: 'u.mm', dec: 2 }, { k: 'plLam', label: 'f.plLam', min: 2, max: 30, step: 0.1, unit: 'u.mm', dec: 1 },
    { k: 'plBeta', label: 'f.plBeta', min: 15, max: 75, step: 1, unit: '°', dec: 0 },
    { k: 'plT', label: 'f.plT', min: 0.1, max: 2, step: 0.05, unit: 'u.mm', dec: 2 }, { k: 'plDp', label: 'f.plDp', min: 5, max: 300, step: 1, unit: 'u.mm', dec: 0 },
    { key: 'plMat', opts: [['ss', 'mat.ss316'], ['ti', 'mat.ti']], label: 'f.plMat' },
    { key: 'plArr', opts: [['counter', 'arr.counter'], ['parallel', 'arr.parallel']], label: 'f.arr' },
  ] },
  { g: 'g.pcalc', hx: ['plate'], items: [
    { k: 'plSeg', label: 'f.plSeg', min: 10, max: 200, step: 5, unit: '', dec: 0 },
    { key: 'plCond', opts: [['yan', 'c.yan'], ['longo', 'c.longo']], label: 'f.plCond', when: isK('cond') },
    { k: 'plRf', label: 'f.plRf', min: 0, max: 1, step: 0.005, unit: 'm²K/kW', dec: 3 },
    { k: 'plKA', label: 'f.plKA', min: 0.2, max: 5, step: 0.05, unit: '', dec: 2 }, { k: 'plKB', label: 'f.plKB', min: 0.2, max: 5, step: 0.05, unit: '', dec: 2 },
  ] },
  { g: 'g.shell', hx: ['shell'], items: ['stpre',
    { key: 'stPlace', opts: [['tube', 'st.pt'], ['shell', 'st.ps']], label: 'f.stPlace', when: isK('cond', 'liq') },
    { k: 'stDs', label: 'f.stDs', min: 50, max: 4000, step: 1, unit: 'u.mm', dec: 0 }, { k: 'stL', label: 'f.stL', min: 200, max: 12000, step: 1, unit: 'u.mm', dec: 0 },
    { k: 'stNt', label: 'f.stNt', min: 1, max: 20000, step: 1, unit: 'u.pcs', dec: 0 }, { k: 'stNp', label: 'f.stNp', min: 1, max: 8, step: 1, unit: '', dec: 0 },
    { k: 'stDo', label: 'f.stDo', min: 4, max: 76, step: 0.01, unit: 'u.mm', dec: 2 }, { k: 'stTw', label: 'f.stTw', min: 0.15, max: 6, step: 0.01, unit: 'u.mm', dec: 2 },
    { k: 'stPt', label: 'f.stPt', min: 5, max: 100, step: 0.05, unit: 'u.mm', dec: 2 },
    { key: 'stLay', opts: [['30', 'lay.30'], ['60', 'lay.60'], ['90', 'lay.90'], ['45', 'lay.45']], label: 'f.stLay' },
    { k: 'stBc', label: 'f.stBc', min: 15, max: 45, step: 1, unit: '%', dec: 0 }, { k: 'stLbc', label: 'f.stLbc', min: 20, max: 3000, step: 1, unit: 'u.mm', dec: 0 },
    { k: 'stLbb', label: 'f.stLbb', min: 0, max: 100, step: 0.5, unit: 'u.mm', dec: 1 }, { k: 'stNss', label: 'f.stNss', min: 0, max: 10, step: 1, unit: '', dec: 0 },
    { key: 'stMat', opts: [['cu', 'mat.cu'], ['cuni', 'mat.cuni'], ['ss', 'mat.ss'], ['cs', 'mat.cs']], label: 'f.tubeMat' },
    { key: 'stArr', opts: [['counter', 'arr.counter'], ['parallel', 'arr.parallel']], label: 'f.arr' },
  ] },
  { g: 'g.stube', hx: ['shell'], items: [
    { key: 'stIn', opts: [['smooth', 'st.smooth'], ['microfin', 'st.mf']], label: 'f.stIn' },
    { k: 'stE', label: 'f.stE', min: 0.05, max: 1, step: 0.01, unit: 'u.mm', dec: 2, when: i => i.stIn === 'microfin' },
    { k: 'stNf', label: 'f.stNf', min: 8, max: 120, step: 1, unit: 'u.pcs', dec: 0, when: i => i.stIn === 'microfin' },
    { k: 'stApex', label: 'f.stApex', min: 5, max: 90, step: 1, unit: '°', dec: 0, when: i => i.stIn === 'microfin' },
    { key: 'stOut', opts: [['smooth', 'st.smooth'], ['lowfin', 'st.lf']], label: 'f.stOut' },
    { k: 'stFpi', label: 'f.stFpi', min: 6, max: 60, step: 1, unit: 'fpi', dec: 0, when: i => i.stOut === 'lowfin' },
    { k: 'stFh', label: 'f.stFh', min: 0.3, max: 3, step: 0.05, unit: 'u.mm', dec: 2, when: i => i.stOut === 'lowfin' },
    { k: 'stFt', label: 'f.stFt', min: 0.1, max: 1, step: 0.01, unit: 'u.mm', dec: 2, when: i => i.stOut === 'lowfin' },
  ] },
  { g: 'g.scalc', hx: ['shell'], items: [
    { k: 'stSeg', label: 'f.stSeg', min: 0, max: 120, step: 1, unit: '', dec: 0 },
    { key: 'evapCorr', opts: [['shah', 'c.shah'], ['gw', 'c.gw']], label: 'f.evapCorr', when: i => i.kind === 'evap' && i.stIn === 'smooth' },
    { key: 'condCorr', opts: [['cav', 'c.cav'], ['shah', 'c.shah79']], label: 'f.condCorr', when: i => i.kind === 'cond' && i.stPlace === 'tube' && i.stIn === 'smooth' },
    { k: 'stRfi', label: 'f.stRfi', min: 0, max: 1, step: 0.005, unit: 'm²K/kW', dec: 3 }, { k: 'stRfo', label: 'f.stRfo', min: 0, max: 1, step: 0.005, unit: 'm²K/kW', dec: 3 },
    { k: 'stKT', label: 'f.stKT', min: 0.2, max: 5, step: 0.05, unit: '', dec: 2 }, { k: 'stKS', label: 'f.stKS', min: 0.2, max: 5, step: 0.05, unit: '', dec: 2 },
  ] },
  { g: 'g.calc', hx: ['air'], items: [
    { k: 'nseg', label: 'f.nseg', min: 1, max: 40, step: 1, unit: '', dec: 0 },
    { key: 'evapCorr', opts: [['shah', 'c.shah'], ['gw', 'c.gw']], label: 'f.evapCorr', when: isK('evap') },
    { key: 'condCorr', opts: [['cav', 'c.cav'], ['shah', 'c.shah79']], label: 'f.condCorr', when: isK('cond') },
    { k: 'kAir', label: 'f.kAir', min: 0.2, max: 5, step: 0.05, unit: '', dec: 2 }, { k: 'kRef', label: 'f.kRef', min: 0.2, max: 5, step: 0.05, unit: '', dec: 2 },
  ] },
];
const $ = (id: string) => document.getElementById(id)!;
const unit = (u: string) => (u.startsWith('u.') ? t(u) : u);
const tgtOpts = (i: Inputs): [string, string][] => TGTS[i.kind].map(v => [v, 'tg.' + v]);
function segHtml(s: Seg): string {
  const opts = s.key === 'tgt' ? tgtOpts(st.inp) : s.opts;
  return `<div class="segrow" id="seg-${String(s.key)}"${s.when && !s.when(st.inp) ? ' hidden' : ''}>${s.label ? `<span class="segl">${t(s.label)}</span>` : ''}<div class="seg" role="group">`
    + opts.map(([v, l]) => `<button type="button" data-seg="${String(s.key)}" data-val="${v}" aria-pressed="${String(st.inp[s.key]) === v}">${t(l)}</button>`).join('') + '</div></div>';
}
function fluidHtml(): string {
  const liq = st.inp.kind === 'liq', list = REFRIGERANTS;
  if (liq) return `<div class="fld fldw"><label for="fl">${t('f.fluid')}</label><select id="fl" data-fl="1">${liqOptions(st.inp.fluid)}</select></div>`;
  const o = (v: string, l: string, sel: string) => `<option value="${v}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`;
  const cur = st.inp.fluid;
  let s = `<div class="fld fldw"><label for="fl">${t('f.fluid')}</label><select id="fl" data-fl="1">`
    + `<optgroup label="${esc(t('fg.pure'))}">${list.map(([v, l]) => o(v, l, cur)).join('')}</optgroup>`
    + `<optgroup label="${esc(t('fg.blend'))}">${BLENDS.map(b => o(b.id, b.id, cur)).join('')}</optgroup>`
    + `<optgroup label="${esc(t('fg.own'))}">${o('mix', t('fg.ownmix'), cur)}</optgroup></select></div>`;
  const b = BLENDS.find(x => x.id === cur);
  if (b) s += `<p class="ro small">${b.c.map(x => MIXC.find(m => m[0] === x)?.[1] ?? x).join('/')} ${b.w.join('/')} %</p>`;
  if (cur === 'mix') {
    for (let n = 0; n < 3; n++) {
      const id = st.inp.mixC[n] ?? '';
      s += `<div class="fld flc"><select data-mixc="${n}" aria-label="${t('fg.comp')} ${n + 1}">${n > 0 ? `<option value=""${id ? '' : ' selected'}>—</option>` : ''}${MIXC.map(([v, l]) => o(v, l, id)).join('')}</select>`
        + `<input type="number" data-mixw="${n}" min="0" max="100" step="0.5" value="${id ? +(st.inp.mixW[n] ?? 0).toFixed(2) : 0}" aria-label="${t('fg.share')}"${id ? '' : ' disabled'}><span class="un">${t('fg.massp')}</span></div>`;
    }
    const sum = mixSum(st.inp), ok = mixReady(st.inp);
    s += `<p class="ro warnc" id="mixsum"${ok ? ' hidden' : ''}>${ok ? '' : `${t('fg.sum')} ${num(sum, 1)} % ≠ 100 %`}</p>`;
  }
  return s;
}
/** a share typed in: the other components take the rest to 100 %, the last one first (as in the HTHP tool) */
function mixBalance(n: number): void {
  const i = st.inp, others = [0, 1, 2].filter(k => k !== n && i.mixC[k]).reverse();
  i.mixW[n] = Math.min(100, Math.max(0, i.mixW[n]));
  let need = 100 - i.mixW[n] - others.reduce((a, k) => a + (i.mixW[k] || 0), 0);
  for (const k of others) { const old = i.mixW[k] || 0, nw = Math.min(100, Math.max(0, old + need)); need -= nw - old; i.mixW[k] = +nw.toFixed(2); }
}
function presetHtml(): string {
  return `<div class="fld fldw"><label for="pre">${t('f.preset')}</label><select id="pre" data-pre="1">${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}"${k === st.inp.preset ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="custom"${st.inp.preset === 'custom' ? ' selected' : ''}>${t('pr.custom')}</option></select></div>`;
}
function sfluidHtml(): string {
  return `<div class="fld fldw"><label for="sfl">${t('f.sFluid')}</label><select id="sfl" data-sfl="1">${liqOptions(st.inp.sFluid)}</select></div>`;
}
function plpreHtml(): string {
  return `<div class="fld fldw"><label for="plpre">${t('f.plPre')}</label><select id="plpre" data-plpre="1">${Object.entries(PL_PRESETS).map(([k, p]) => `<option value="${k}"${k === st.inp.plPre ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="custom"${st.inp.plPre === 'custom' ? ' selected' : ''}>${t('pr.custom')}</option></select></div>`;
}
function stpreHtml(): string {
  return `<div class="fld fldw"><label for="stpre">${t('f.stPre')}</label><select id="stpre" data-stpre="1">${Object.entries(ST_PRESETS).map(([k, p]) => `<option value="${k}"${k === st.inp.stPre ? ' selected' : ''}>${esc(st.lang === 'uk' ? p.name : stName(p))}</option>`).join('')}<option value="custom"${st.inp.stPre === 'custom' ? ' selected' : ''}>${t('pr.custom')}</option></select></div>`;
}
/** English name of a shell-and-tube preset */
const stName = (p: StPre) => `${p.place === 'shell' ? 'Cond. gas in shell' : p.Np === 1 && p.Nt === 57 ? 'Gas cooler' : p.inner === 'microfin' ? 'DX' : 'Water/water'} · Ø${p.Ds} × ${p.L}, ${p.Nt} × ${p.Do} mm${p.inner === 'microfin' ? ' micro-fin' : p.outer === 'lowfin' ? ' low-fin' : ''}, ${p.Np} pass${p.Np > 1 ? 'es' : ''}`;
/** label of a group or a tab: a heat-exchanger-specific text (key.pl) for plates and shell-and-tube where there is one */
const lab = (k: string) => (st.inp.hx !== 'air' && t(k + '.pl') !== k + '.pl' ? t(k + '.pl') : t(k));
function rail(): string {
  let s = `<div class="sysbox"><span class="sysh">${t('g.hx')}</span><div class="seg vseg" role="group">` + (['air', 'plate', 'shell'] as const).map(h => `<button type="button" data-hx="${h}" aria-pressed="${st.inp.hx === h}">${t('hx.' + h)}</button>`).join('') + '</div></div>';
  s += `<div class="sysbox"><span class="sysh">${t('g.kind')}</span><div class="seg vseg" role="group">` + KINDS.map(k => `<button type="button" data-kind="${k}" aria-pressed="${st.inp.kind === k}">${t('kind.' + k)}</button>`).join('') + '</div></div>';
  for (const g of GROUPS) {
    if (g.hx && !g.hx.includes(st.inp.hx)) continue;
    const gl = lab(g.g);
    s += `<details class="grp" data-g="${g.g}"${st.open[g.g] ? ' open' : ''}><summary><span>${gl}</span></summary><div class="grp-in">`;
    for (const it of g.items) {
      if (it === 'fluid') s += `<div id="flbox">${fluidHtml()}</div>`;
      else if (it === 'preset') s += presetHtml();
      else if (it === 'sfluid') s += sfluidHtml();
      else if (it === 'plpre') s += plpreHtml();
      else if (it === 'stpre') s += stpreHtml();
      else if (isSeg(it)) s += segHtml(it);
      else { const f = it as Field; s += `<div class="fld" id="fld-${f.k}"${f.when && !f.when(st.inp) ? ' hidden' : ''}><label for="n-${f.k}">${t(f.label)}</label><input type="number" id="n-${f.k}" data-k="${f.k}" min="${f.min}" max="${f.max}" step="${f.step}" value="${+(st.inp[f.k] as number).toFixed(f.dec)}"><span class="un">${unit(f.unit)}</span></div>`; }
    }
    s += '</div></details>';
  }
  return s;
}
const TABS = ['scheme', 'prof', 'geo', 'meth'];
const kpi = (id: string, key: string) => `<div class="kpi" id="kc-${id}" title="${esc(t(key))}"><span class="kl">${t(key)}</span><span class="kv" id="k-${id}">—</span></div>`;
function shell(): void {
  $('app').innerHTML =
    `<header class="bar"><div class="brand"><strong>HE Calculation tool</strong><span class="sub">${t('app.sub')}</span><span class="ver">v${__APP_VERSION__}</span></div>`
    // phone: the menu folds behind the "more" button
    + `<button type="button" class="more" id="btn-more" aria-expanded="false" aria-controls="menu" aria-label="${t('mb.menu')}">⋯</button>`
    + `<nav class="menu" id="menu"><button type="button" id="btn-reset">${t('menu.reset')}</button><button type="button" id="btn-csv">${t('menu.csv')}</button>`
    + `<div class="seg lang" role="group" aria-label="Language"><button type="button" data-lang="uk" aria-pressed="${st.lang === 'uk'}">UK</button><button type="button" data-lang="en" aria-pressed="${st.lang === 'en'}">EN</button></div>`
    + `<div class="seg lang theme" role="group">` + (['auto', 'light', 'dark'] as Theme[]).map(v => `<button type="button" data-theme-set="${v}" title="${t('th.' + v)}" aria-pressed="${(st.theme ?? 'auto') === v}">${{ auto: '◐', light: '☀', dark: '☾' }[v]}</button>`).join('') + '</div></nav></header>'
    + `<div class="work"><aside class="rail" id="rail" aria-label="${t('mb.params')}"><div class="rhead"><b>${t('mb.params')}</b><span class="rh-v">Q <b id="r-q">—</b></span><button type="button" class="rclose" id="btn-rclose">${t('mb.done')}</button></div><div class="rail-in" id="rail-in">${rail()}</div></aside>`
    + `<div class="rback" id="rback"></div><main class="main">`
    // narrow screen: a compact bar at the top with the parameters button and the main readings
    + `<div class="mbar"><button type="button" class="mpar" id="btn-rail" aria-controls="rail" aria-expanded="false">☰ ${t('mb.params')}</button><span class="mv">Q <b id="m-q">—</b></span><span class="mv">${t('mb.out')} <b id="m-out">—</b></span><span class="mst" id="m-st"></span></div>`
    + `<section class="kpis"><div class="kpi lead"><span class="kl">${t('k.Q')}</span><span class="kv" id="k-q">—</span></div>`
    + (st.inp.hx !== 'air'
      ? kpi('m', 'k.mA') + kpi('out', 'k.outA') + kpi('air', 'k.secOut') + kpi('dp', 'k.dpA') + kpi('dpa', 'k.dpB') + kpi('vf', 'k.U') + kpi('ch', 'k.ch') + kpi('cond', 'k.A')
      : kpi('m', 'k.m') + kpi('out', 'k.out') + kpi('air', 'k.air') + kpi('dp', 'k.dp') + kpi('dpa', 'k.dpa') + kpi('vf', 'k.vf') + kpi('ch', 'k.ch') + kpi('cond', 'k.cond')) + '</section>'
    + `<div class="status" id="status" role="status"></div>`
    + `<div class="tabs" role="tablist">` + TABS.map(k => `<button type="button" role="tab" data-tab="${k}" aria-selected="${st.tab === k}">${lab('t.' + k)}</button>`).join('') + '</div>'
    + `<section class="pane" id="pane" role="tabpanel"></section></main></div>`;
}
function refreshRail(): void { bad.clear(); $('rail-in').innerHTML = rail(); }
function applyTheme(): void { const r = document.documentElement; if (!st.theme || st.theme === 'auto') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', st.theme); }

// ---------------------------------------------------------------- calculation (worker)
type AnyRes = CoilResult | PlateResult | ShellResult;
const runAny = (i: Inputs): AnyRes => (i.hx === 'plate' ? solvePlate(toPlate(i)) : i.hx === 'shell' ? solveShell(toShell(i)) : solveCoil(toCore(i)));
let worker: Worker | null = null, reqId = 0, last: AnyRes | null = null, lastInp: Inputs | null = null, timer = 0, t0 = 0;
const SCRIPT_SRC = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null)?.textContent ?? '' : '';
async function wasmBytes(): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === 'undefined') throw new Error(t('err.browser'));
  const b64 = document.getElementById('cpw')!.textContent!.trim(), bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
function workerMain(): void {
  const ctx = self as unknown as { onmessage: (e: MessageEvent) => void; postMessage: (m: unknown) => void };
  let latest: { id: number; inp: Inputs } | null = null, running = false;
  const run = async () => {
    if (!latest) { running = false; return; }
    const d = latest; latest = null; running = true;
    let out: AnyRes | { err: string };
    try { out = await withCP(() => runAny(d.inp)); } catch (e) { out = { err: String((e as Error)?.message ?? e) }; }
    ctx.postMessage({ kind: 'res', id: d.id, out });
    setTimeout(run, 0);
  };
  ctx.onmessage = async e => {
    const d = e.data;
    if (d.kind === 'init') { try { await initCP(d.wasm); ctx.postMessage({ kind: 'ready' }); } catch (err) { ctx.postMessage({ kind: 'fail', err: String(err) }); } }
    else if (d.kind === 'calc') { latest = d; if (!running) { running = true; setTimeout(run, 0); } }
  };
}
async function spawn(): Promise<Worker> {
  if (!SCRIPT_SRC || typeof Worker === 'undefined') throw new Error('no worker');
  const wasm = await wasmBytes();
  return new Promise<Worker>((res, rej) => {
    const w = new Worker(URL.createObjectURL(new Blob([SCRIPT_SRC], { type: 'text/javascript' })));
    w.onmessage = e => {
      const d = e.data;
      if (d.kind === 'ready') { w.onerror = () => restartWorker('err.worker'); res(w); }
      else if (d.kind === 'fail') rej(new Error(d.err));
      else if (d.kind === 'res' && d.id === reqId) {
        // a thrown error carries only its text: shown as a failed result
        got('ok' in d.out ? d.out : { ok: false, err: thrown(d.out.err) } as unknown as AnyRes);
      }
    };
    w.onerror = ev => rej(ev);
    w.onmessageerror = () => restartWorker('err.worker');
    w.postMessage({ kind: 'init', wasm }, [wasm]);
  });
}
let mainThread = false;
async function startEngine(): Promise<void> {
  try { worker = await spawn(); } catch { worker = null; mainThread = true; await initCP(await wasmBytes()); }
}
/** the message for the inputs on screen when there is no valid result (kept for a change of language) */
let errFn: (() => string) | null = null, busy = false, watch = 0;
/** fields holding a value that is not accepted (the inputs keep the last good one): no calculation until fixed */
const bad = new Map<string, () => string>();
const KPI_IDS = ['q', 'm', 'out', 'air', 'dp', 'dpa', 'vf', 'ch', 'cond'];
function showFail(): void {
  if (!errFn) return;
  const m = errFn(); status('err', m);
  const p = document.getElementById('pane'); if (p) p.innerHTML = `<p class="msg">${m}</p>`;
  for (const k of KPI_IDS) setK(k, '—'); setMini('—', '—');
}
/** no valid result: the message, no numbers from before, and a calculation still running is dropped */
function fail(msg: () => string): void {
  last = null; errFn = msg; busy = false; clearTimeout(timer); clearTimeout(watch); reqId++;
  showFail();
}
const thrown = (e: unknown) => { const m = String((e as Error)?.message ?? e); return m.startsWith('err.') ? m : 'err.calc:' + m; };
function got(r: AnyRes): void {
  busy = false; clearTimeout(watch);
  last = r; lastInp = clone(st.inp); errFn = null; render();
}
function calc(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (bad.size) { fail([...bad.values()][0]); return; }
    if (!mixReady(st.inp)) { fail(() => `${t('fg.sum')} ${num(mixSum(st.inp), 1)} % ≠ 100 %`); return; }
    reqId++; t0 = performance.now(); busy = true;
    status('busy', t('st.calc'));
    if (worker) {
      worker.postMessage({ kind: 'calc', id: reqId, inp: st.inp });
      // a calculation that hangs, or a worker that died: start a new one
      clearTimeout(watch); watch = window.setTimeout(() => restartWorker('err.timeout'), 45000);
    } else if (mainThread) { const id = reqId; void withCP(() => runAny(st.inp)).then(r => { if (id === reqId) got(r); }, e => { if (id === reqId) got({ ok: false, err: thrown(e) } as unknown as AnyRes); }); }
  }, 120);
}
function restartWorker(key: string): void {
  try { worker?.terminate(); } catch { /* gone */ }
  worker = null;
  fail(() => t(key));
  spawn().then(w => { worker = w; }, () => { mainThread = true; void wasmBytes().then(b => initCP(b)); });
}
function status(kind: 'ok' | 'busy' | 'err' | 'warn', html: string, list?: string[]): void {
  const el = document.getElementById('status'); if (!el) return;
  el.className = 'status ' + (kind === 'busy' ? 'ok' : kind);
  el.innerHTML = `<div class="sth">${html}</div>` + (list?.length ? `<ul class="stl">${list.map(x => `<li>${x}</li>`).join('')}</ul>` : '');
  const m = document.getElementById('m-st');
  if (m) { m.className = 'mst ' + (kind === 'err' ? 'err' : kind === 'warn' ? 'warn' : kind === 'busy' ? 'busy' : 'ok'); m.textContent = kind === 'err' ? '✕' : kind === 'busy' ? '…' : kind === 'warn' ? '⚠' : '✓'; m.title = el.textContent ?? ''; }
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
/** capacity and outlet temperature in the compact bar and the drawer head */
function setMini(q: string, out: string): void {
  for (const id of ['m-q', 'r-q']) { const e = document.getElementById(id); if (e) e.textContent = q; }
  const o = document.getElementById('m-out'); if (o) o.textContent = out;
}
const errText = (e: string) => {
  const k = e.split(':')[0], arg = e.slice(k.length + 1);
  if (k === 'err.calc') return t(k) + (arg ? ' (' + esc(arg) + ')' : '');
  // plates and shell-and-tube: the limit is side B, not the air
  const kk = lastInp && lastInp.hx !== 'air' && t(k + '.pl') !== k + '.pl' ? k + '.pl' : k;
  return t(kk).replace('{v}', fmtArg(arg));
};

// ---------------------------------------------------------------- results
const kW = (w: number) => `${num(w / 1e3, Math.abs(w) < 1e4 ? 2 : 1)}<span class="ku"> ${t('u.kW')}</span>`;
const ks = (s: string) => `<span class="ks">${s}</span>`;
function setK(id: string, html: string, show = true): void { const e = document.getElementById('k-' + id); if (e) e.innerHTML = html; const c = document.getElementById('kc-' + id); if (c) c.hidden = !show; }
function render(): void {
  const r0 = last;
  if (!r0) { if (errFn) showFail(); else if (busy) status('busy', t('st.calc')); return; }
  if (r0.ok && lastInp?.hx === 'plate') { renderPlate(r0 as PlateResult, lastInp); return; }
  if (r0.ok && lastInp?.hx === 'shell') { renderShell(r0 as ShellResult, lastInp); return; }
  const r = r0 as CoilResult;
  if (!r.ok) { const e = r.err ?? 'err.calc'; errFn = () => errText(e); showFail(); return; }
  const i = lastInp!;
  const Q = Math.abs(r.Q);
  setK('q', kW(Q) + (i.kind === 'evap' || i.kind === 'liq' ? ks(`${t('k.shr')} ${num(r.Qsens / r.Q * 100, 0)} %`) : ''));
  setK('m', `${num(r.m * 3600, r.m * 3600 < 100 ? 1 : 0)}<span class="ku"> ${t('u.kgh')}</span>` + ks(`G ${num(r.ref.G, 0)} kg/(m²s)`));
  const R = r.ref;
  let out = `${num(R.tOut, 1)}<span class="ku"> °C</span>`;
  if (Number.isFinite(R.sh)) out += ks(`${t('k.sh')} ${num(R.sh, 1)} K`);
  else if (Number.isFinite(R.sc)) out += ks(`${t('k.sc')} ${num(R.sc, 1)} K`);
  else if (R.phOut === 'tp') out += ks(`${t('k.x')} ${num(R.xOut, 3)}`);
  setK('out', out);
  setMini(`${num(Q / 1e3, Q < 1e4 ? 2 : 1)} ${t('u.kW')}`, `${num(R.tOut, 1)} °C`);
  setK('air', `${num(r.air.tOut, 1)}<span class="ku"> °C</span>` + ks(`${num(r.air.rhOut * 100, 0)} %`));
  const dts = R.glide > 0.05 ? ks(`${t('k.glide')} ${num(R.glide, 1)} K`) : Number.isFinite(R.tSatIn) && Number.isFinite(R.tSatOut) && i.kind !== 'gc' && i.kind !== 'liq' ? ks(`${t('k.dts')} ${num(Math.abs(R.tSatIn - R.tSatOut), 2)} K`) : '';
  setK('dp', `${num(R.dp / 1e3, 1)}<span class="ku"> ${t('u.kPa')}</span>` + dts);
  setK('dpa', `${num(r.air.dp, 0)}<span class="ku"> ${t('u.Pa')}</span>`);
  setK('vf', `${num(r.air.vFace, 2)}<span class="ku"> ${t('u.ms')}</span>`);
  setK('ch', i.kind === 'liq' ? `${num(r.a.Vi * 1e3, 2)}<span class="ku"> л</span>` + ks(t('k.vol')) : `${num(R.charge, R.charge < 1 ? 3 : 2)}<span class="ku"> ${t('u.kg')}</span>`);
  setK('cond', `${num(r.cond, 2)}<span class="ku"> ${t('u.kgh')}</span>`, i.kind === 'evap' || i.kind === 'liq');
  const list = warnList(r.warn);
  const ms = performance.now() - t0;
  status(list.length ? 'warn' : 'ok', `${t('st.ok')} ${num(ms / 1000, 1)} s` + (list.length ? ` · ${t('st.warn')}` : ''), list);
  pane();
}
/** numbers inside an error/warning argument in the page's number format */
const fmtArg = (a: string) => esc(a).replace(/-?\d+(?:\.\d+)?/g, x => num(parseFloat(x), x.includes('.') ? 1 : 0));
function warnList(warn: string[]): string[] {
  const rng = warn.filter(w => w.startsWith('w.range.')).map(w => w.slice(8));
  const list = warn.filter(w => !w.startsWith('w.range.')).map(w => { const k = w.split(':')[0]; return t(k).replace('{v}', fmtArg(w.slice(k.length + 1))); });
  if (rng.length) list.push(`${t('w.range')}: ${rng.join(', ')}`);
  return list;
}
function renderPlate(r: PlateResult, i: Inputs): void {
  const Q = Math.abs(r.Q), R = r.ref, S = r.sec;
  setK('q', kW(Q));
  setK('m', `${num(r.m * 3600, r.m * 3600 < 100 ? 1 : 0)}<span class="ku"> ${t('u.kgh')}</span>` + ks(`G ${num(R.G, 1)} kg/(m²s)`));
  let out = `${num(R.tOut, 1)}<span class="ku"> °C</span>`;
  if (Number.isFinite(R.sh)) out += ks(`${t('k.sh')} ${num(R.sh, 1)} K`);
  else if (Number.isFinite(R.sc)) out += ks(`${t('k.sc')} ${num(R.sc, 1)} K`);
  else if (R.phOut === 'tp') out += ks(`${t('k.x')} ${num(R.xOut, 3)}`);
  setK('out', out);
  setK('air', `${num(S.tOut, 2)}<span class="ku"> °C</span>` + ks(`${num(S.V, 2)} ${t('u.m3h')}`));
  const dts = R.glide > 0.05 ? ks(`${t('k.glide')} ${num(R.glide, 1)} K`) : Number.isFinite(R.tSatIn) && Number.isFinite(R.tSatOut) && (i.kind === 'evap' || i.kind === 'cond') ? ks(`${t('k.dts')} ${num(Math.abs(R.tSatIn - R.tSatOut), 2)} K`) : '';
  setK('dp', `${num(R.dp / 1e3, 2)}<span class="ku"> ${t('u.kPa')}</span>` + dts);
  setK('dpa', `${num(S.dp / 1e3, 1)}<span class="ku"> ${t('u.kPa')}</span>`);
  setK('vf', `${num(r.U, 0)}<span class="ku"> W/(m²K)</span>` + ks(`ΔT ${num(r.lmtd, 2)} K`));
  setK('ch', i.kind === 'liq' ? `${num(r.a.Vch * r.a.nA * 1e3, 2)}<span class="ku"> л</span>` + ks(t('k.vol')) : `${num(R.charge, R.charge < 1 ? 3 : 2)}<span class="ku"> ${t('u.kg')}</span>`);
  setK('cond', `${num(r.a.A, 2)}<span class="ku"> ${t('u.m2')}</span>` + ks(`${i.plN} ${t('pl.plates')}`));
  setMini(`${num(Q / 1e3, Q < 1e4 ? 2 : 1)} ${t('u.kW')}`, `${num(R.tOut, 1)} °C`);
  const list = warnList(r.warn);
  const ms = performance.now() - t0;
  status(list.length ? 'warn' : 'ok', `${t('st.ok')} ${num(ms / 1000, 1)} s` + (list.length ? ` · ${t('st.warn')}` : ''), list);
  pane();
}
function renderShell(r: ShellResult, i: Inputs): void {
  const Q = Math.abs(r.Q), R = r.ref, S = r.sec;
  setK('q', kW(Q));
  setK('m', `${num(r.m * 3600, r.m * 3600 < 100 ? 1 : 0)}<span class="ku"> ${t('u.kgh')}</span>` + ks(`${num(R.v, 2)} ${t('u.ms')}`));
  let out = `${num(R.tOut, 1)}<span class="ku"> °C</span>`;
  if (Number.isFinite(R.sh)) out += ks(`${t('k.sh')} ${num(R.sh, 1)} K`);
  else if (Number.isFinite(R.sc)) out += ks(`${t('k.sc')} ${num(R.sc, 1)} K`);
  else if (R.phOut === 'tp') out += ks(`${t('k.x')} ${num(R.xOut, 3)}`);
  setK('out', out);
  setK('air', `${num(S.tOut, 2)}<span class="ku"> °C</span>` + ks(`${num(S.V, 2)} ${t('u.m3h')}`));
  const dts = R.glide > 0.05 ? ks(`${t('k.glide')} ${num(R.glide, 1)} K`) : Number.isFinite(R.tSatIn) && Number.isFinite(R.tSatOut) && (i.kind === 'evap' || i.kind === 'cond') ? ks(`${t('k.dts')} ${num(Math.abs(R.tSatIn - R.tSatOut), 2)} K`) : '';
  setK('dp', `${num(R.dp / 1e3, 2)}<span class="ku"> ${t('u.kPa')}</span>` + dts);
  setK('dpa', `${num(S.dp / 1e3, 1)}<span class="ku"> ${t('u.kPa')}</span>` + ks(`${num(S.v, 2)} ${t('u.ms')}`));
  setK('vf', `${num(r.U, 0)}<span class="ku"> W/(m²K)</span>` + ks(`ΔT ${num(r.lmtd, 2)} K`));
  setK('ch', i.kind === 'liq' ? `${num((toShell(i).placeA === 'tube' ? r.a.Vt : r.a.Vs) * 1e3, 1)}<span class="ku"> л</span>` + ks(t('k.vol')) : `${num(R.charge, R.charge < 1 ? 3 : 2)}<span class="ku"> ${t('u.kg')}</span>`);
  setK('cond', `${num(r.a.Ao, 2)}<span class="ku"> ${t('u.m2')}</span>` + ks(`${i.stNt} ${t('st.tubes')} · ${i.stNp} ${t(i.stNp === 1 ? 'st.pass1' : i.stNp < 5 ? 'st.pass2' : 'st.passes')}`));
  setMini(`${num(Q / 1e3, Q < 1e4 ? 2 : 1)} ${t('u.kW')}`, `${num(R.tOut, 1)} °C`);
  const list = warnList(r.warn);
  const ms = performance.now() - t0;
  status(list.length ? 'warn' : 'ok', `${t('st.ok')} ${num(ms / 1000, 1)} s` + (list.length ? ` · ${t('st.warn')}` : ''), list);
  pane();
}
function pane(): void {
  const r0 = last, i = lastInp; const p = $('pane');
  if (!r0 || !i || !r0.ok) return;
  if (i.hx === 'plate') {
    const r = r0 as PlateResult, pi = toPlate(i);
    const nm = (v: string) => [...REFRIGERANTS, ...LIQUIDS].find(x => x[0] === v)?.[1] ?? v;
    const pc = (v: string, p: number) => (liqOf(v)?.frac ? ` ${p} %` : '');
    if (st.tab === 'scheme') p.innerHTML = plateSvg(r, pi, window.matchMedia('(max-width: 600px)').matches, (i.kind === 'liq' ? nm(i.fluid) + pc(i.fluid, i.glyc) : refName(i)), nm(i.sFluid) + pc(i.sFluid, i.sGlyc)) + plateTable(r, pi);
    else if (st.tab === 'prof') p.innerHTML = plateProfiles(r, pi);
    else if (st.tab === 'geo') p.innerHTML = plateGeo(r, pi);
    else p.innerHTML = plateMeth() + licences();
    return;
  }
  if (i.hx === 'shell') {
    const r = r0 as ShellResult, si = toShell(i);
    const nm = (v: string) => [...REFRIGERANTS, ...LIQUIDS].find(x => x[0] === v)?.[1] ?? v;
    const pc = (v: string, q: number) => (liqOf(v)?.frac ? ` ${q} %` : '');
    if (st.tab === 'scheme') p.innerHTML = shellSvg(r, si, window.matchMedia('(max-width: 600px)').matches, (i.kind === 'liq' ? nm(i.fluid) + pc(i.fluid, i.glyc) : refName(i)), nm(i.sFluid) + pc(i.sFluid, i.sGlyc)) + shellTable(r, si);
    else if (st.tab === 'prof') p.innerHTML = shellProfiles(r, si);
    else if (st.tab === 'geo') p.innerHTML = shellGeo(r, si);
    else p.innerHTML = shellMeth() + licences();
    return;
  }
  const r = r0 as CoilResult;
  if (st.tab === 'scheme') p.innerHTML = coilSvg(r, toCore(i), window.matchMedia('(max-width: 600px)').matches) + tubeTable(r, i);
  else if (st.tab === 'prof') p.innerHTML = profilePlots(r, toCore(i));
  else if (st.tab === 'geo') p.innerHTML = geoTab(r, i);
  else p.innerHTML = methTab() + licences();
}
function tubeTable(r: CoilResult, i: Inputs): string {
  const tp = i.kind !== 'liq' && i.kind !== 'gc';
  let s = `<div class="tw"><table class="tt"><thead><tr><th>${t('tb.n')}</th><th>${t('tb.row')}</th><th>${t('tb.tin')}, °C</th><th>${t('tb.tout')}, °C</th>${tp ? `<th>${t('tb.xin')}</th><th>${t('tb.xout')}</th>` : ''}<th>${t('tb.p')}, ${t('u.bar')}</th><th>${t('tb.Q')}, W</th><th>${t('tb.ta')}, °C</th><th>${t('tb.hi')}, W/(m²K)</th>${i.kind === 'evap' || i.kind === 'liq' ? `<th>${t('tb.wet')}</th>` : ''}</tr></thead><tbody>`;
  const xs = (x: number) => (Number.isFinite(x) ? (x <= 0 ? t('s.leg.l') : x >= 1 ? t('s.leg.v') : num(x, 3)) : '—');
  for (const u of r.tubes) s += `<tr><td>${u.idx + 1}</td><td>${u.row + 1}</td><td>${num(u.tIn, 2)}</td><td>${num(u.tOut, 2)}</td>${tp ? `<td>${xs(u.xIn)}</td><td>${xs(u.xOut)}</td>` : ''}<td>${num(u.pOut / 1e5, 3)}</td><td>${num(Math.abs(u.Q), 0)}</td><td>${num(u.tAirIn, 1)} / ${num(u.tAirOut, 1)}</td><td>${num(u.hi, 0)}</td>${i.kind === 'evap' || i.kind === 'liq' ? `<td>${num(u.wetShare * 100, 0)} %</td>` : ''}</tr>`;
  return s + `</tbody></table></div><p class="note">${t('tb.note')}</p>`;
}
const kv = (k: string, v: string) => `<tr><th>${t(k)}</th><td>${v}</td></tr>`;
function geoTab(r: CoilResult, i: Inputs): string {
  const a = r.a, A = r.air, R = r.ref;
  const g = `<table class="kvt">${kv('geo.face', `${num(a.H * 1e3, 0)} × ${num(i.L, 0)} ${t('u.mm')}`)}${kv('geo.depth', `${num(a.depth * 1e3, 1)} ${t('u.mm')}`)}${kv('geo.Afr', `${num(a.Afr, 3)} ${t('u.m2')}`)}`
    + kv('geo.Ao', `${num(a.Ao, 2)} ${t('u.m2')}`) + kv('geo.Af', `${num(a.Af, 2)} ${t('u.m2')} (${num(a.finShare * 100, 1)} %)`) + kv('geo.Ai', `${num(a.Ai, 3)} ${t('u.m2')}`) + kv('geo.ratio', num(a.Ao / a.Ai, 1))
    + kv('geo.Dc', `${num(a.Dc * 1e3, 2)} ${t('u.mm')}`) + kv('geo.Dh', `${num(a.Dh * 1e3, 2)} ${t('u.mm')}`) + kv('geo.sigma', num(a.sigma, 3)) + kv('geo.fpi', num(25.4 / i.Fp, 1))
    + kv('geo.Vi', `${num(a.Vi * 1e3, 2)} л`) + kv('geo.tubes', `${a.tubes} / ${num(a.tubesPerCircuit, 0)}`) + kv('geo.mass', `${num(a.mFin, 1)} / ${num(a.mTube, 1)} ${t('u.kg')}`) + '</table>';
  const air = `<table class="kvt">${kv('air.m', `${num(A.mDry * 3600, 0)} ${t('u.kgh')}`)}${kv('air.vmax', `${num(A.vMax, 2)} ${t('u.ms')}`)}${kv('air.Re', num(A.Re, 0))}${kv('air.j', num(A.j, 4))}${kv('air.f', num(A.f, 4))}`
    + kv('air.ho', `${num(A.ho, 1)} W/(m²K)`) + kv('air.etaF', num(A.etaF, 3)) + kv('air.eta0', num(A.eta0, 3)) + kv('air.dew', `${num(A.tDewIn, 1)} °C`)
    + (i.kind === 'evap' || i.kind === 'liq' ? kv('air.wet', `${num(r.wetShare * 100, 0)} %`) : '') + '</table>';
  const ref = `<table class="kvt">${kv('ref.G', `${num(R.G, 0)} kg/(m²s)`)}${kv('ref.hi', `${num(R.hiMean, 0)} W/(m²K)`)}${kv('k.UA', `${num(r.UA, 0)} W/K`)}`
    + kv('ref.pin', `${num(R.pIn / 1e5, 3)} / ${num(R.pOut / 1e5, 3)} ${t('u.bar')}`)
    + (Number.isFinite(R.tSatIn) ? kv('ref.tsat', `${num(R.tSatIn, 2)} / ${num(R.tSatOut, 2)} °C`) : '')
    + (R.glide > 0.05 ? kv('ref.glide', `${num(R.glide, 2)} K`) : '')
    + kv('ref.hin', `${num(R.hIn / 1e3, 2)} / ${num(R.hOut / 1e3, 2)} kJ/kg`) + '</table>';
  return `<div class="two"><div><h3>${t('geo.h')}</h3>${g}</div><div><h3>${t('geo.air')}</h3>${air}<h3 style="margin-top:14px">${t('geo.ref')}</h3>${ref}</div></div>`;
}
/** the third-party notices carried by the page (CoolProp MIT, its externals, IBM Plex Sans OFL 1.1) */
function licences(): string {
  const txt = typeof document !== 'undefined' ? document.getElementById('notices')?.textContent ?? '' : '';
  if (!txt) return '';
  const L = (u: string, e: string) => (st.lang === 'en' ? e : u);
  return `<div class="meth"><details class="lic"><summary>${L('Ліцензії стороннього ПЗ (CoolProp, шрифт IBM Plex Sans)', 'Third-party licences (CoolProp, IBM Plex Sans font)')}</summary><pre>${esc(txt)}</pre></details></div>`;
}
function methTab(): string {
  const uk = st.lang === 'uk';
  const L = (a: string, b: string) => (uk ? a : b);
  return `<div class="meth">`
    + `<h3>${L('Модель', 'Model')}</h3><p>${L('Розрахунок «труба за трубою»: контури однакові, кожен обслуговує смугу з Nt/Nc труб у кожному ряду й проходить ряди по черзі (протиток: робоче тіло входить у ряд на виході повітря). Кожна труба поділена на ділянки; ділянка — малий перехресний теплообмінник (повітря не змішується, робоче тіло змішується), ε-NTU. Повітря між рядами змішується в межах смуги свого контуру на кожній позиції вздовж труби. Ділянка, де робоче тіло переходить межу фаз, ділиться на межі. Зв’язок рядів і тиск на вході уточнюються проходами до збіжності.', 'Tube-by-tube: identical circuits, each serving a band of Nt/Nc tubes in every row and passing the rows one after another (counter flow: the fluid enters the row at the air outlet). Every tube is cut into segments; a segment is a small cross-flow exchanger (air unmixed, tube fluid mixed), ε-NTU. Air leaving a row mixes within the band of its circuit at each position along the tube. A segment where the fluid crosses a phase boundary is split there. Row coupling and inlet pressure are iterated to convergence.')}</p>`
    + `<p>${L('Мокра поверхня — ентальпійний метод Braun, Klein, Mitchell (1989) з вологим ККД ребра за Threlkeld; ділянка вважається мокрою, якщо так виходить більше тепла, ніж для сухої. Іній, вентилятор, нерівномірність повітря і колектори не моделюються.', 'Wet surface: enthalpy method of Braun, Klein, Mitchell (1989) with Threlkeld wet fin efficiency; a segment is wet when that gives more heat than the dry form. Frost, the fan, air maldistribution and headers are not modelled.')}</p>`
    + `<h3>${L('Повітряна сторона', 'Air side')}</h3><ul>`
    + `<li>${L('Гладке ребро', 'Plain fin')}: Wang C.C., Chi K.Y., Chang C.J. (2000) Int. J. Heat Mass Transfer 43:2693–2700 (j, f).</li>`
    + `<li>${L('Жалюзі', 'Louver')}: Wang C.C., Lee C.J., Chang C.T., Lin S.P. (1999) Int. J. Heat Mass Transfer 42:1945–1956 (j, f).</li>`
    + `<li>${L('Хвиля (ялинка)', 'Wavy (herringbone)')}: Wang C.C., Hwang Y.M., Lin Y.T. (2002) Int. J. Refrigeration 25:673–680 (j, f).</li>`
    + `<li>${L('ККД ребра', 'Fin efficiency')}: Schmidt (1949), ${L('шестикутне ребро шахового пучка', 'hexagonal fin of a staggered bank')}. Δp: Kays &amp; London.</li></ul>`
    + `<h3>${L('Сторона труб (гладка труба)', 'Tube side (smooth tube)')}</h3><ul>`
    + `<li>${L('Одна фаза', 'Single phase')}: Gnielinski (1976), ${L('тертя', 'friction')} Churchill (1977).</li>`
    + `<li>${L('Кипіння', 'Boiling')}: Shah (1982) ${L('або', 'or')} Gungor &amp; Winterton (1987); ${L('після x = 0,9 — лінійно до пари', 'beyond x = 0.9 linear to vapour')}.</li>`
    + `<li>${L('Конденсація', 'Condensation')}: Cavallini ${L('та ін.', 'et al.')} (2006) Heat Transfer Eng. 27(8):31–38 ${L('або', 'or')} Shah (1979).</li>`
    + `<li>${L('Суміші хладагентів (готові й свої): властивості CoolProp як справжньої суміші з параметрами взаємодії (де їх немає — лінійне правило змішування, з попередженням); там, де CoolProp не дає в’язкості чи теплопровідності суміші — з чистих компонентів (Arrhenius, Wilke, Vredeveld), поверхневий натяг — мольне середнє. Глайд знижує α: кипіння — Thome J.R., Shakir S. (1987) AIChE Symp. Ser. 83(257):46–51 (поправка на весь α, обережно); конденсація — Silver (1947), Bell K.J., Ghaly M.A. (1973) AIChE Symp. Ser. 69(131):72–79 (опір парової фази). t кипіння задається як точка роси на виході, t конденсації — точка роси на вході.', 'Refrigerant mixtures (ready blends and own): CoolProp properties of the real mixture with its interaction parameters (where none exist, the linear mixing rule, with a warning); where CoolProp has no mixture viscosity or conductivity, from the pure components (Arrhenius, Wilke, Vredeveld); surface tension mole-averaged. The glide lowers α: boiling by Thome J.R., Shakir S. (1987) AIChE Symp. Ser. 83(257):46–51 (applied to the whole α, conservative); condensation by Silver (1947), Bell K.J., Ghaly M.A. (1973) AIChE Symp. Ser. 69(131):72–79 (vapour-phase resistance). The evaporating t is the dew point at the outlet, the condensing t the dew point at the inlet.')}</li>`
    + `<li>${L('Надкритичне охолодження', 'Supercritical cooling')}: Pitla, Groll, Ramadhyani (2002).</li>`
    + `<li>Δp ${L('двофазний', 'two-phase')}: Müller-Steinhagen &amp; Heck (1986) + ${L('прискорення', 'acceleration')}, ${L('паровміст', 'void fraction')} Zivi (1964); ${L('заправка за Zivi', 'charge by Zivi')}. ${L('Калачі не враховуються.', 'Return bends are not counted.')}</li>`
    + `<li>${L('Властивості', 'Properties')}: CoolProp (MIT). ${L('Вологе повітря', 'Humid air')}: ASHRAE Handbook Fundamentals, Hyland &amp; Wexler (1983).</li></ul>`
    + `<h3>${L('Джерела коду й ліцензії', 'Code sources and licences')}</h3><p>${L('Код написано заново за статтями. Коефіцієнти кореляцій Wang звірено з NIST EVAP-COND (програма NIST, дозволено використовувати з посиланням на NIST) і python-hvac (T. Christiaens, ліцензія MIT). Код ACHP не використано: у нього немає ліцензії.', 'The code is written anew from the papers. Wang correlation coefficients were checked against NIST EVAP-COND (NIST software, use permitted with acknowledgement of NIST) and python-hvac (T. Christiaens, MIT licence). ACHP code is not used: it carries no licence.')}</p>`
    + '</div>';
}
function csv(): void {
  const r0 = last, i = lastInp; if (!r0 || !i || !r0.ok) return;
  if (i.hx === 'plate') { download(plateCsv(r0 as PlateResult), 'plate-profile.csv'); return; }
  if (i.hx === 'shell') { download(shellCsv(r0 as ShellResult), 'shell-tube-profile.csv'); return; }
  const r = r0 as CoilResult;
  const rows = [['n', 'row', 't_in_C', 't_out_C', 'x_in', 'x_out', 'p_out_bar', 'Q_W', 't_air_in_C', 't_air_out_C', 'alpha_in_W_m2K', 'wet_share']];
  for (const u of r.tubes) rows.push([u.idx + 1, u.row + 1, u.tIn, u.tOut, u.xIn, u.xOut, u.pOut / 1e5, u.Q, u.tAirIn, u.tAirOut, u.hi, u.wetShare].map(v => String(typeof v === 'number' ? +v.toPrecision(6) : v)));
  download(rows, 'air-coil-tubes.csv');
}
function download(rows: string[][], name: string): void {
  const blob = new Blob([rows.map(r => r.join(';')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------------------------------------------------------- events
/** the inputs that mean different things for each duty (inlet t of gas or liquid, outlet t, pressure, target, fluid,
 *  side B) are kept per duty: a switch restores what the duty had, or its own defaults the first time */
type KindVals = Pick<Inputs, 'fluid' | 'glyc' | 'tIn' | 'tOut' | 'pIn' | 'tgt' | 'mKgH' | 'sT'>;
const KIND_KEYS: (keyof KindVals)[] = ['fluid', 'glyc', 'tIn', 'tOut', 'pIn', 'tgt', 'mKgH', 'sT'];
function switchKind(k: Kind): void {
  const i = st.inp, mem = (i.byKind ??= {});
  const cur: Record<string, unknown> = {}; for (const key of KIND_KEYS) cur[key] = i[key];
  mem[i.kind] = cur as KindVals;
  i.kind = k;
  const back = mem[k];
  if (back) Object.assign(i, back);
  else {
    const isRef = (f: string) => REFRIGERANTS.some(l => l[0] === f) || BLENDS.some(b => b.id === f) || f === 'mix';
    if (k === 'liq') { if (!LIQUIDS.some(l => l[0] === i.fluid)) { i.fluid = 'MEG'; i.glyc = 30; } i.pIn = 3; i.tIn = 7; i.tOut = 12; i.mKgH = 2000; if (i.sT <= i.tOut + 2) i.sT = 30; }
    else if (!isRef(i.fluid)) i.fluid = 'Propane';
    if (k === 'cond') { i.tIn = Math.max(i.tc + 30, 60); if (i.sT >= i.tc - 5) i.sT = 30; }
    if (k === 'gc') { i.fluid = 'CarbonDioxide'; i.pIn = 90; i.tIn = 110; i.tOut = 35; if (i.sT > 30) i.sT = 25; }
    if (k === 'evap') { if (i.sT <= i.te + 3) i.sT = 12; }
  }
  if (!TGTS[k].includes(i.tgt)) i.tgt = TGTS[k][0];
}
/** the field of a numeric input */
function fieldOf(k: string): Field | undefined {
  for (const g of GROUPS) for (const it of g.items) if (typeof it === 'object' && 'min' in it && it.k === k) return it;
  return undefined;
}
function bind(): void {
  document.addEventListener('click', e => {
    if ((e.target as Element).id === 'rback') { railOpen(false); return; }
    const b = (e.target as HTMLElement).closest('button'); if (!b) return;
    if (b.closest('#menu')) menuOpen(false);
    if (b.id === 'btn-rail') { railOpen(true); return; }
    if (b.id === 'btn-rclose') { railOpen(false); return; }
    if (b.id === 'btn-more') { menuOpen(!document.getElementById('menu')?.classList.contains('open')); return; }
    if (b.dataset.hx) {
      const h = b.dataset.hx as Hx; if (h === st.inp.hx) return;
      st.inp.hx = h; if (st.inp.kind === 'liq' && !LIQUIDS.some(l => l[0] === st.inp.fluid)) st.inp.fluid = 'Water';
      last = null; errFn = null; bad.clear(); shell(); save(); calc(); return;
    }
    if (b.dataset.kind) {
      const k = b.dataset.kind as Kind; if (k === st.inp.kind) return;
      switchKind(k);
      bad.clear(); refreshRail(); save(); calc(); return;
    }
    if (b.dataset.seg) { (st.inp as unknown as Record<string, string>)[b.dataset.seg] = b.dataset.val!; refreshRail(); save(); calc(); return; }
    if (b.dataset.tab) { st.tab = b.dataset.tab; document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', String((x as HTMLElement).dataset.tab === st.tab))); save(); pane(); return; }
    if (b.dataset.lang) { st.lang = b.dataset.lang as Lang; setLang(st.lang); document.documentElement.lang = st.lang; shell(); save(); render(); return; }
    if (b.dataset.themeSet) { st.theme = b.dataset.themeSet as Theme; applyTheme(); document.querySelectorAll('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.themeSet === st.theme))); save(); return; }
    if (b.id === 'btn-reset') { st.inp = clone(DEFAULTS); bad.clear(); last = null; errFn = null; shell(); save(); calc(); return; }
    if (b.id === 'btn-csv') { csv(); return; }
  });
  document.addEventListener('change', e => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el.dataset.k) {
      const k = el.dataset.k as keyof Inputs, v = parseFloat(el.value.replace(',', '.'));
      const f = fieldOf(k);
      const okV = Number.isFinite(v) && (!f || (v >= f.min && v <= f.max && (f.dec > 0 || f.step < 1 || Math.round(v) === v)));
      if (!okV) {
        el.setAttribute('aria-invalid', 'true');
        bad.set(k, () => t('err.field').replace('{f}', f ? t(f.label) : String(k)).replace('{v}', f ? `${num(f.min, f.dec)} … ${num(f.max, f.dec)}${f.unit ? ' ' + f.unit : ''}` : ''));
        fail(bad.get(k)!); return;
      }
      el.removeAttribute('aria-invalid'); bad.delete(k);
      (st.inp as unknown as Record<string, number>)[k] = v;
      if (['plL', 'plW', 'plB', 'plLam', 'plT', 'plDp'].includes(k)) { st.inp.plPre = 'custom'; const s = document.getElementById('plpre') as HTMLSelectElement | null; if (s) s.value = 'custom'; }
      if (['stDs', 'stL', 'stNt', 'stNp', 'stDo', 'stTw', 'stPt', 'stBc', 'stLbc'].includes(k)) { st.inp.stPre = 'custom'; const s = document.getElementById('stpre') as HTMLSelectElement | null; if (s) s.value = 'custom'; }
      if (['Do', 'tw', 'Pt', 'Pl', 'tf'].includes(k)) { st.inp.preset = 'custom'; const s = document.getElementById('pre') as HTMLSelectElement | null; if (s) s.value = 'custom'; }
      save(); calc(); return;
    }
    if (el.dataset.fl) { st.inp.fluid = el.value; { const f = liqOf(el.value)?.frac; if (st.inp.kind === 'liq' && f && (st.inp.glyc < f[0] || st.inp.glyc > f[1])) st.inp.glyc = f[2]; } if (st.inp.kind === 'gc') st.inp.pIn = el.value === 'CarbonDioxide' ? 90 : Math.max(st.inp.pIn, 45); refreshRail(); save(); calc(); return; }
    if (el.dataset.mixc !== undefined) {
      const n = +el.dataset.mixc, i = st.inp;
      i.mixC[n] = el.value;
      if (!el.value) { i.mixW[n] = 0; const rest = [0, 1, 2].filter(k => i.mixC[k]); if (rest.length === 1) i.mixW[rest[0]] = 100; else if (rest.length) mixBalance(rest[0]); }
      else if (!(i.mixW[n] > 0)) { i.mixW[n] = 10; mixBalance(n); }
      refreshRail(); save(); calc(); return;
    }
    if (el.dataset.mixw !== undefined) {
      const n = +el.dataset.mixw, v = parseFloat(el.value.replace(',', '.'));
      if (!Number.isFinite(v)) return;
      st.inp.mixW[n] = v; mixBalance(n);
      refreshRail(); save(); calc(); return;
    }
    if (el.dataset.sfl) {
      st.inp.sFluid = el.value; const f = liqOf(el.value)?.frac;
      if (f && (st.inp.sGlyc < f[0] || st.inp.sGlyc > f[1])) st.inp.sGlyc = f[2];
      refreshRail(); save(); calc(); return;
    }
    if (el.dataset.plpre) {
      st.inp.plPre = el.value; const p = PL_PRESETS[el.value];
      if (p) { st.inp.plL = p.L; st.inp.plW = p.W; st.inp.plB = p.b; st.inp.plLam = p.lam; st.inp.plT = p.t; st.inp.plDp = p.Dp; }
      refreshRail(); save(); calc(); return;
    }
    if (el.dataset.stpre) {
      st.inp.stPre = el.value; const p = ST_PRESETS[el.value], i = st.inp;
      if (p) {
        Object.assign(i, { stDs: p.Ds, stL: p.L, stNt: p.Nt, stNp: p.Np, stDo: p.Do, stTw: p.tw, stPt: p.Pt, stLay: p.lay, stBc: p.Bc, stLbc: p.Lbc, stIn: p.inner, stOut: p.outer });
        if (p.place) i.stPlace = p.place;
      }
      refreshRail(); save(); calc(); return;
    }
    if (el.dataset.pre) {
      st.inp.preset = el.value; const p = PRESETS[el.value];
      if (p) { st.inp.Do = p.Do; st.inp.tw = p.tw; st.inp.Pt = p.Pt; st.inp.Pl = p.Pl; st.inp.tf = p.tf; }
      refreshRail(); save(); calc();
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { railOpen(false); menuOpen(false); } });
  document.addEventListener('pointerdown', e => { const m = document.getElementById('menu'); if (m?.classList.contains('open') && !(e.target as Element).closest('#menu, #btn-more')) menuOpen(false); });
  // the scheme is drawn for the width of the screen: redraw when it crosses the phone width
  const mq = window.matchMedia('(max-width: 600px)'); mq.addEventListener?.('change', () => { if (st.tab === 'scheme') pane(); });
  document.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.dataset?.g) { st.open[d.dataset.g] = d.open; save(); } }, true);
}

// ---------------------------------------------------------------- start
if (typeof document === 'undefined') workerMain();
else {
  setLang(st.lang); document.documentElement.lang = st.lang; applyTheme();
  shell(); bind();
  status('busy', t('st.load'));
  void startEngine().then(calc, err => status('err', esc(String(err))));
}
export { info };
