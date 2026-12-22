// Steady state of the transcritical CO2 refrigeration unit with energy and exergy balances, for four system types:
// single stage, single stage + parallel compressor, two-stage (booster) with MT evaporators, two-stage + parallel.
// Gas coolers GC-1..3 (each with its own water circuit) -> [IHX-2 hot side] -> high-pressure valve (HPV) -> receiver.
// Receiver liquid -> [MT-suction subcooler hot side] -> IHX-1 hot side -> expansion valve -> LT evaporator -> IHX-1 cold
// side -> LP / main compressor.
// Flash gas: bypass valve to the LP suction (single stage) or to the intermediate pressure (two-stage), or the
// parallel compressor; with IHX-2 it is heated by the gas after the gas cooler.
// Checked against the CoolProp model tools/ref.py (tests/check.ts).
import { TK, CRIT, LIMITS, satT, satP, Tph, sph, vph, hpT, hps, quality, hWater, sWater, TWater } from './props';
import { evalStage, STAGES, type CmpSrc, type CmpSel, type StageKey, type StageState, type StageRes } from './comp';
import type { AutoSet } from './autopick';

/** s1 - single stage; s1p - single stage + parallel compressor; s2 - two-stage (booster) with MT evaporators at the
 *  HP suction; s2p - two-stage + parallel compressor */
export type SysType = 's1' | 's1p' | 's2' | 's2p';
/** a two-stage plant (LP and HP compressors) */
export const isTwo = (i: { sys: SysType }) => i.sys === 's2' || i.sys === 's2p';
/** a plant with a parallel compressor for the flash gas */
export const isPar = (i: { sys: SysType }) => i.sys === 's1p' || i.sys === 's2p';
export interface Inputs {
  sys: SysType;
  Te: number; SH: number;          // LT evaporation temperature, C; superheat at the evaporator outlet, K
  prec: number;                    // receiver pressure, bar
  eta: number;                     // isentropic efficiency of the main (LP) compressor
  Q0: number;                      // set LT cooling capacity, kW
  pgc: number;                     // gas-cooler pressure, bar (GC-4 outlet)
  T3: number;                      // CO2 temperature at the GC-4 (air) outlet, C
  w1i: number; w1o: number; d1: number; // GC-1 water in / out, C, and the minimum temperature difference, K
  w2i: number; w2o: number; d2: number;
  w3i: number; w3o: number; d3: number;
  gc1: 'on' | 'off'; gc2: 'on' | 'off'; gc3: 'on' | 'off'; gc4: 'on' | 'off'; // each water GC can be switched off; GC-1..3 (water, heat recovery) take what
                                   // their pinch allows, GC-4 (air) brings CO2 to T3
  eps: number;                     // IHX-1 effectiveness (receiver liquid against the LP suction gas), 0..1
  T0: number;                      // ambient (reference) temperature, C
  // pressure drops, bar: discharge line, each gas cooler, IHX-1 liquid and suction side, every evaporator.
  // Te and the superheat refer to the evaporator outlet, pgc and T3 to the GC-4 outlet.
  dpd: number; dp1: number; dp2: number; dp3: number; dp4: number; dpxh: number; dpxc: number; dpe: number;
  // two-stage: MT evaporators at the HP suction (evaporation temperature sets the intermediate pressure), HP stage
  // efficiency, water intercooler (in / out, C; minimum approach, K; pressure drop, bar), minimum HP suction superheat
  TeMT: number; SHMT: number; Q0MT: number; eta2: number; wici: number; wico: number; dic: number; dpic: number; shHP: number;
  icMode: 'air' | 'water'; icTa: number;
  // receiver pressure set by hand or chosen for the best EER / total COP between its limits: the highest evaporation
  // fed from it plus the least pressure difference its expansion valves need, bar, and the highest allowed, bar
  recMode: 'fixed' | 'opt'; recDp: number; recMax: number;   // desuperheater: air-cooled (gas outlet temperature, C) or water-cooled (wici / wico / dic)
  eta3: number;                    // parallel compressor efficiency
  // AC heat exchanger (air-conditioning chiller) between the HPV and the receiver: on/off, duty, kW, AC water in /
  // out, C, minimum temperature difference, K, CO2 pressure drop, bar
  ihxMode: 'on' | 'off'; ihx2Mode: 'on' | 'off'; // IHX-1 / IHX-2 switched on or off
  // second LT line: boils below the LT-1 line, its own IHX (all the liquid after IHX-1, hot side, against its suction
  // gas) and its own compressor (discharge where the LT-1 compressor discharges)
  scMode: 'on' | 'off'; Tsc: number; dpsc: number; // external subcooler after GC-4: outlet T, C, pressure drop, bar
  lt2Mode: 'on' | 'off'; Te2: number; SH2: number; Q0LT2: number; ihx3Mode: 'on' | 'off'; eps3: number; eta4: number;
  // second MT line (two-stage): its own evaporation and its own compressor (discharge into the header)
  mt2Mode: 'on' | 'off'; TeMT2: number; SHMT2: number; Q0MT2: number; eta5: number;
  // suction line losses as the loss of saturation temperature, K: LT-1, LT-2, MT-1, MT-2
  dts: number; dts2: number; dtsMT: number; dtsMT2: number;
  acMode: 'on' | 'off'; Qac: number; aci: number; aco: number; dac: number; dpac: number;
  lpTo: 'mt' | 'par';              // two-stage + parallel: the LP stage discharges to the HP (MT) or the parallel compressor
  eps2: number; dpx2h: number; dpx2c: number; // IHX-2: flash gas (cold) against the gas after the gas cooler (hot)
  // liquid feed of every evaporator line: direct expansion (dx) or pumped from its own circulation receiver (pump):
  // the liquid after the IHXs is fed through a level valve into the circulation receiver at the evaporation pressure,
  // a pump circulates its liquid through the evaporator with the circulation ratio n, the wet return goes back to the
  // receiver and only its saturated gas goes to the suction (the IHX of the line then superheats it).
  // n - circulation ratio, H - pump head, m, pEta - pump efficiency; LT-1, LT-2, MT-1, MT-2
  feed: Feed; feed2: Feed; feedMT: Feed; feedMT2: Feed;
  pn: number; pH: number; pEta: number; pn2: number; pH2: number; pEta2: number;
  pnMT: number; pHMT: number; pEtaMT: number; pnMT2: number; pHMT2: number; pEtaMT2: number;
  // compressors: manual isentropic efficiencies ('eta') or the models of a manufacturer, up to three types on every
  // suction line (start / stop and frequency-converter units); frequency range of the converters, Hz
  cmpSrc: CmpSrc; cmp: CmpSel; fMin: number; fMax: number; cmpPhys: 'poly' | 'phys';
  auto?: Partial<Record<StageKey, AutoSet>>;   // own set selection settings of a suction line (none: the common ones)
  apMin?: number;                                // common minimum capacity of the set selection, % of the operating load
  serPref?: Partial<Record<CmpSrc, { S?: string[]; T?: string[] }>>;   // preferred series of every manufacturer (none: all)
  cmpMan?: Partial<Record<StageKey, boolean>>;  // suction lines with a set edited by hand (others follow the selection)
  // two-stage: liquid injection into the MT (HP stage) suction header, liquid taken after the receiver (after the MT-suction subcooler when it is on): as much as keeps
  // the HP discharge at injT2, C, but the suction superheat not below injSH, K (never below INJ_SH_MIN)
  injMode: 'on' | 'off'; injT2: number; injSH: number;
  _inj?: number;                                 // internal: injected flow of the current iteration, kg/s
  mainMT?: boolean;                              // single-stage plant (s1 / s1p): its evaporators are MT ones (labels, pipe pressure groups)
  noMT?: boolean;                                // two-stage plant (s2 / s2p) with LT evaporators only: an LT booster, TeMT sets the intermediate pressure
  _lpRec?: boolean;                              // internal: LP stage discharging at the receiver pressure without the parallel compressor (winter bypass)
  // winter check of the selected compressors (core/winter.ts): MT and LT loads, % of the design ones; gas temperature
  // after the gas cooler, C; receiver pressure, bar; lowest gas-cooler pressure, bar
  wMT: number; wLT: number; wT3: number; wPrec: number; wPmin: number;
  pdLim?: number; prLim?: number;                // highest discharge / receiver pressure the optimum may choose, bar a (from the
                                                 // design pressures PS of the pipework: 0.9 PS); absent - no limit
  cLoss: number;                                 // share of the compressor power lost as heat from the shell to the room (the gas
                                                 // gets 1 - cLoss of the work: lower discharge temperature and heat to the GCs)
  scMin: number;                                 // least subcooling after the gas cooler in subcritical operation, K (stable HPV control)
  // liquid subcooler from the MT suction (two-stage plants and single-stage MT plants): all the receiver liquid is its
  // hot side, before IHX-1; part of the liquid after it goes through its own expansion valve to the cold side, boils
  // at the pressure of the MT suction header (the HP suction, or the main suction of a single-stage MT plant) plus its
  // cold-side drop, leaves superheated by mscSH and mixes at that suction. The liquid leaves mscDT above the boiling
  // temperature at the cold inlet (pinch at the cold end); mscDT, mscSH, K; dpmh / dpmc - hot / cold side drops, bar
  mscMode: 'on' | 'off'; mscDT: number; mscSH: number; dpmh: number; dpmc: number;
}
export type Feed = 'dx' | 'pump';
/** receiver pressure by default, bar: +7 C saturation, +2 C with the AC exchanger (its water leaves at 7 C) */
export const PREC_DEF = 41.8, PREC_AC = 36.7;
export const DEFAULTS: Inputs = {
  sys: 's2p', Te: -30, SH: 5, prec: PREC_DEF, eta: 0.65, Q0: 15, pgc: 90, T3: 39,
  w1i: 60, w1o: 70, d1: 5, w2i: 40, w2o: 50, d2: 5, w3i: 15, w3o: 40, d3: 5, gc1: 'on', gc2: 'off', gc3: 'off', gc4: 'on', eps: 0.3, T0: 20,
  dpd: 0, dp1: 0.5, dp2: 0.5, dp3: 0.5, dp4: 1, dpxh: 0.1, dpxc: 0.1, dpe: 0,
  TeMT: -10, SHMT: 5, Q0MT: 100, eta2: 0.65, wici: 30, wico: 35, dic: 5, dpic: 0.5, shHP: 5, icMode: 'air', icTa: 40, recMode: 'fixed', recDp: 5, recMax: 50,
  eta3: 0.65, eps2: 0.3, dpx2h: 0.1, dpx2c: 0.1, lpTo: 'mt',
  ihxMode: 'on', ihx2Mode: 'on',
  scMode: 'off', Tsc: 15, dpsc: 0,
  lt2Mode: 'off', Te2: -42, SH2: 5, Q0LT2: 20, ihx3Mode: 'on', eps3: 0.3, eta4: 0.65,
  mt2Mode: 'off', TeMT2: -5, SHMT2: 5, Q0MT2: 20, eta5: 0.65,
  dts: 1, dts2: 1, dtsMT: 1, dtsMT2: 1,
  acMode: 'off', Qac: 30, aci: 12, aco: 7, dac: 5, dpac: 0,
  feed: 'dx', feed2: 'dx', feedMT: 'dx', feedMT2: 'dx',
  pn: 2, pH: 15, pEta: 0.5, pn2: 2, pH2: 15, pEta2: 0.5, pnMT: 2, pHMT: 15, pEtaMT: 0.5, pnMT2: 2, pHMT2: 15, pEtaMT2: 0.5,
  cmpSrc: 'eta', cmp: { CM: [], HP: [], PAR: [], LT2: [], MT2: [] }, fMin: 30, fMax: 60, cmpPhys: 'poly',
  injMode: 'off', injT2: 125, injSH: 10,
  wMT: 25, wLT: 50, wT3: 5, wPrec: 35, wPmin: 45, scMin: 2, cLoss: 0.05,
  mscMode: 'off', mscDT: 5, mscSH: 5, dpmh: 0.1, dpmc: 0.1,
};
/** liquid injection never brings the HP suction superheat below this, K */
export const INJ_SH_MIN = 10;
/** a warning is given when the gas at a compressor suction is superheated by less than this, K */
export const SH_MIN = 0.5;
const G = 9.80665;
/** pumped line: k - pump power per W of cooling; hl - circulation-receiver liquid, hp - after the pump, ho - evaporator
 *  outlet (quality 1 / n), pp - pump outlet pressure */
export interface PumpRes { on: boolean; n: number; H: number; eta: number; k: number; hl: number; hp: number; ho: number; pp: number; mc: number; W: number }
function pumpLine(on: boolean, p: number, n: number, H: number, eta: number): PumpRes | null | 'bad' {
  if (!on) return null;
  if (!(n >= 1 && n <= 20) || !(H >= 0 && H <= 100) || !(eta > 0.05 && eta <= 1)) return 'bad';
  const sp = satP(p), dhp = G * H / eta, ho = sp.hl + (sp.hv - sp.hl) / n, hp = sp.hl + dhp;
  if (!(ho - hp > 1)) return 'bad';
  return { on, n, H, eta, k: dhp / (ho - hp), hl: sp.hl, hp, ho, pp: p + G * H / sp.vl, mc: 0, W: 0 };
}
/** lowest LT-2 evaporation temperature the property tables cover with a margin, C */
export const TE2_MIN = -51;
/** a compressor discharge temperature above this gives a warning, C */
export const T2_HIGH = 150;

export interface Point { p: number; T: number; h: number; s: number }
export type PtId = '1' | 'i1' | 'ix' | 'i1s' | 'i2' | 'pm' | 'i3' | 'b1' | 'b1x' | 'b2' | 'b5' | 'b6' | 'Ly' | 'n5' | 'n6' | 'n1' | 'n2' | 'ms' | 'c2' | '2s' | 'p2' | 'p2s' | '2' | '2x' | 'a' | 'b' | 'c' | '3' | '3s' | '3x' | 'r0' | 'r' | 'L' | 'Lx' | 'V' | 'F' | 'Fx' | '5' | '6' | '7' | '1x' | 'm5' | 'm6' | 'i3a' | 'j'
  | 'u1' | 'u2' | 'u3' | 'v1' | 'v2' | 'v3' | 'y1' | 'y2' | 'y3' | 'z1' | 'z2' | 'z3'
  | 'k1' | 'k2' | 'k3' | 'ss';   // MT-suction subcooler: liquid after it, cold inlet, cold outlet; single stage: evaporator gas at the suction before the mixing   // pumped lines: circulation-receiver liquid, after the pump, evaporator outlet (LT-1, LT-2, MT-1, MT-2)
export const PT_IDS: PtId[] = ['1', 'i1', 'b6', 'b1x', 'b1', 'b2', 'ix', 'i1s', 'i2', 'pm', 'ms', 'i3a', 'j', 'i3', 'c2', '2s', 'p2', 'p2s', '2', '2x', 'a', 'b', 'c', '3', '3s', '3x', 'r0', 'r', 'L', 'Lx', 'V', 'F', 'Fx', '5', '6', '7', '1x', 'Ly', 'b5', 'm5', 'm6', 'n5', 'n6', 'n1', 'n2', 'u1', 'u2', 'u3', 'v1', 'v2', 'v3', 'y1', 'y2', 'y3', 'z1', 'z2', 'z3', 'k1', 'k2', 'k3', 'ss'];
/** AC exchanger between the HPV and the receiver; dT is the smallest water - CO2 temperature difference */
export interface AcHx { on: boolean; Q: number; mw: number; dT: number; Tin: number; Tout: number }
/** GC-4: air-cooled, brings the gas to T3; q1 is its share of the whole gas-cooler load (from the cold end) */
export interface AirGc { on: boolean; en: boolean; Q: number; Tin: number; Tout: number; pin: number; pout: number; q0: number; q1: number }
/** the narrowest place of a gas-cooler stage; q is the share of the whole gas-cooler load counted from the cold end */
export interface Stage { en: boolean; last: boolean; Q: number; mw: number; dT: number; q: number; T: number; Tw: number; on: boolean; q0: number; q1: number; Tin: number; Tout: number; pin: number; pout: number }
export const ED_KEYS = ['CM', 'IC', 'CM2', 'CMP', 'DMIX', 'DL', 'GC1', 'GC2', 'GC3', 'GC4', 'SC', 'IHX2', 'HPV', 'AC', 'FGV', 'MIX', 'IHX', 'IHX3', 'EEV', 'EEV2', 'EEVMT', 'EPR', 'PU1', 'CR1', 'PU2', 'CR2', 'PU3', 'CR3', 'PU4', 'CR4', 'SL', 'SL2', 'SL3', 'CM4', 'CM5', 'LMIX', 'INJ', 'MSC', 'EEVSC', 'SCMIX'] as const;
export type EdKey = typeof ED_KEYS[number];
export interface Result {
  ok: boolean; err?: string; warn: string[];
  sys: SysType; two: boolean; par: boolean; ihx1: boolean; ihx2: boolean;
  mainMT: boolean;                 // single-stage plant with MT evaporators
  noMT: boolean;                   // LT booster without MT evaporators
  ids: PtId[];                     // the points that exist in this scheme
  pt: Record<PtId, Point>;
  pm: Partial<Record<PtId, number>>; // mass flow through every point, kg/s
  pe: number; pS: number; pD: number; pMT: number; pmid: number;
  PR: number; PR1: number; PR2: number; PR3: number;
  eta: number; eta2: number; eta3: number; eta4: number; eta5: number;   // isentropic efficiencies in use (manual or of the compressor models)
  kq: number;                      // share of the compressor work that stays in the gas, 1 - cLoss
  Vact: number; VactHP: number; VactP: number; VactLT2: number; PR4: number; PR5: number; VactMT2: number; // suction volume flows, m3/h
  x: number;                       // vapour quality after the HPV (flash-gas share of the GC flow)
  x5: number; x5MT: number;        // vapour quality at the LT / MT evaporator inlet
  m: number; me: number; mf: number; mMT: number; mLP: number; mHP: number; mP: number; // kg/s: GC, LT, flash gas, MT, main (LP), HP and parallel compressor
  lpp: boolean; pLo: number;       // s2p with the LP stage discharging to the parallel compressor; IC outlet pressure, Pa
  Qsc: number; Q0: number; Q0MT: number; Q0LT2: number; Q0MT2: number; Q0tot: number; W4: number; W5: number; me2: number; mMT1: number; mMT2: number; lt2: boolean; mt2: boolean;
  x5LT2: number; x5MT2: number; Tm2: number; TmMT2: number; Qx3: number; pS2: number; pMT1: number; pMT2: number; Qgc: number; Qair: number; Qloss: number; air: AirGc; Qac: number; ac: AcHx; Qx: number; Qx2: number; Qic: number;
  W: number; W1: number; W2: number; W3: number; EER: number; COPh: number; COPt: number; T2max: number;
  shHP: number;                    // actual superheat at the HP stage suction, K
  // liquid injection: flow, kg/s; HP discharge and suction superheat without / with it; need - the flow the targets
  // call for (the fixed point of solveCycle); lim - the superheat limit stops it above the discharge target
  inj: { on: boolean; m: number; need: number; T2a: number; T2: number; sha: number; sh: number; lim: boolean };
  ic: { on: boolean; air: boolean; mw: number; dT: number; Tin: number; Tout: number };
  st: [Stage, Stage, Stage];
  prof: { q: number[]; T: number[]; w: { q: number[]; T: number[] }[] };
  ED: Record<EdKey, number>; edKeys: EdKey[];
  Tm: number; TmMT: number;        // thermodynamic mean temperature of CO2 in the LT / MT evaporator, C
  EDtot: number; Ecold: number; Ewat: number; etaEx: number;
  pu: (PumpRes | null)[]; Wp: number;
  cs: Partial<Record<StageKey, StageState>>;   // state of every compressor stage (suction, discharge, mass flow)
  cmp: StageRes[];                 // compressor models: allocation of every stage (empty with manual efficiencies)
  // MT-suction subcooler: on (switched on and possible in this plant), working (it cools the liquid), cold-side flow,
  // kg/s, duty, W, smallest temperature difference, K, boiling temperature at the cold inlet, C
  msc: { on: boolean; act: boolean; m: number; Q: number; dT: number; Te: number; SH: number };   // SH - superheat reached, K
  nr: boolean; mLh: number; mFx: number;   // no receiver; liquid through the IHXs; IHX-2 cold (flash) flow, kg/s   // pumped lines LT-1, LT-2, MT-1, MT-2 (null: direct expansion); power of all the pumps, W
}

const N_PROF = 60;
/** minimum temperature difference along a counter-flow stage: CO2 h_out..h_in (pressure linear in the heat load
 *  from pOut to pIn) against water Twi..Two */
function dmin(pIn: number, pOut: number, hOut: number, hIn: number, Twi: number, Two: number): { d: number; f: number } {
  const a = hWater(Twi), b = hWater(Two);
  let d = Infinity, pos = 0;
  for (let i = 0; i < N_PROF; i++) {
    const f = i / (N_PROF - 1), x = Tph(pOut + f * (pIn - pOut), hOut + f * (hIn - hOut)) - TWater(a + f * (b - a));
    if (x < d) { d = x; pos = f; }
  }
  return { d, f: pos };
}
/** lowest CO2 outlet enthalpy (not below hLo) that keeps the minimum temperature difference;
 *  hIn when the stage cannot take any heat */
function stageOut(pIn: number, pOut: number, hIn: number, hLo: number, Twi: number, Two: number, pin: number): number {
  if (Tph(pIn, hIn) - Two < pin) return hIn;
  if (dmin(pIn, pOut, hLo, hIn, Twi, Two).d >= pin) return hLo;
  let lo = hLo, hi = hIn;
  for (let k = 0; k < 40; k++) { const m = 0.5 * (lo + hi); if (dmin(pIn, pOut, m, hIn, Twi, Two).d >= pin) hi = m; else lo = m; }
  return hi;
}

/** the MT-suction subcooler: two-stage or single-stage MT plant with a receiver, every evaporator line direct
 *  expansion (with a pumped line the subcooled liquid would only feed a circulation receiver) */
export function mscAvail(i: Inputs): boolean {
  const two = isTwo(i);
  const pumped = i.feed === 'pump' || (i.lt2Mode === 'on' && i.feed2 === 'pump') || (two && !i.noMT && i.feedMT === 'pump') || (hasMT2(i) && i.feedMT2 === 'pump');
  return (two || !!i.mainMT) && !pumped;
}
/** the system has no receiver (see solveCycle0) */
export function noReceiver(i: Inputs): boolean {
  const two = isTwo(i), par = isPar(i);
  return !par && i.feed === 'pump' && (i.lt2Mode !== 'on' || i.feed2 === 'pump') && (!two || (i.feedMT === 'pump' && (i.mt2Mode !== 'on' || i.feedMT2 === 'pump')));
}
/** the second MT line (own compressor): in a booster with MT evaporators, or beside the main line of a single-stage
 *  MT plant */
export const hasMT2 = (i: Inputs) => i.mt2Mode === 'on' && (isTwo(i) ? !i.noMT : !!i.mainMT);
/** the cycle; with compressor models the efficiency of every stage comes from its compressors at the operating
 *  point, found by a fixed point (the efficiencies change the discharge states and through them the flows) */
export function solve(inp: Inputs): Result {
  // LT booster: no MT evaporators (no load, no second MT line, nothing pumped there)
  // and the LT stage discharges into the HP suction (into the parallel one the HP stage would be left without gas)
  if (isTwo(inp) && inp.noMT) inp = { ...inp, Q0MT: 0, mt2Mode: 'off', feedMT: 'dx', lpTo: 'mt' };
  if (!inp.cmpSrc || inp.cmpSrc === 'eta') return solveCycle(inp);
  const key: Record<StageKey, 'eta' | 'eta2' | 'eta3' | 'eta4' | 'eta5'> = { CM: 'eta', HP: 'eta2', PAR: 'eta3', LT2: 'eta4', MT2: 'eta5' };
  let i2: Inputs = { ...inp }, r = solveCycle(i2), ev: StageRes[] = [];
  for (let it = 0; it < 30 && r.ok; it++) {
    ev = []; let d = 0; const upd: Partial<Inputs> = {};
    for (const k of STAGES) {
      const s = r.cs[k]; if (!s) continue;
      const e = evalStage(k, s, inp.cmp?.[k] ?? [], inp.fMin, inp.fMax, inp.cmpPhys === 'phys', 1 - Math.min(0.3, Math.max(0, inp.cLoss ?? 0))); if (!e) continue;
      ev.push(e);
      if (isFinite(e.eta) && e.eta > 0.15 && e.eta <= 1) { d = Math.max(d, Math.abs(e.eta - i2[key[k]])); upd[key[k]] = e.eta; }
    }
    if (d < 1e-7) break;
    i2 = { ...i2, ...upd }; r = solveCycle(i2);
  }
  if (!r.ok) return r;
  r.cmp = ev;
  for (const k of STAGES) if (r.cs[k] && r.cs[k]!.m > 1e-9 && !ev.some(e => e.key === k)) r.warn.push('cw.nosel:' + k);
  for (const e of ev) for (const w of e.warn) r.warn.push(w + ':' + e.key);
  for (const e of ev) if (!(e.eta > 0.15 && e.eta <= 1)) r.warn.push('cw.eta:' + e.key);
  return r;
}
/** with liquid injection the injected flow is part of the liquid balance and depends on the cycle: fixed point */
function solveCycle(inp: Inputs): Result {
  const two = isTwo(inp);
  if (inp.injMode !== 'on' || !two) return solveCycle0({ ...inp, _inj: 0 });
  // residual f(g) = need(g) - g is nearly linear: secant steps from g = 0 and g = need(0)
  let g0 = 0, r = solveCycle0({ ...inp, _inj: 0 });
  if (!r.ok || r.inj.need <= 0) return r;
  let f0 = r.inj.need, g1 = f0;
  r = solveCycle0({ ...inp, _inj: g1 });
  for (let it = 0; it < 30 && r.ok; it++) {
    const f1 = r.inj.need - g1;
    if (Math.abs(f1) < 1e-8 * Math.max(1, r.m)) break;
    const g2 = Math.max(0, Math.abs(f1 - f0) > 1e-15 ? g1 - f1 * (g1 - g0) / (f1 - f0) : g1 + f1);
    g0 = g1; f0 = f1; g1 = g2; r = solveCycle0({ ...inp, _inj: g1 });
  }
  return r;
}
/** what a plant consists of at this operating point */
interface Parts {
  sy: SysType; two: boolean; par: boolean; lt2: boolean; mt2: boolean; noMT: boolean;
  /** no receiver at all / in a two-stage plant */ nr: boolean; nr2: boolean;
  /** several compressors on the discharge header; LP gas to the parallel suction */ hdr: boolean; lpp: boolean;
  ihx1: boolean; ihx2: boolean; ihx3: boolean; scOn: boolean; acOn: boolean;
  /** water gas coolers 1..3 and the air one */ gc: boolean[]; airOn: boolean;
  /** the MT-suction subcooler: fitted / working */ mscOn: boolean; mscAct: boolean;
  /** liquid injection: any flow / a flow worth a point */ injOn: boolean; injected: boolean;
  /** pumped lines LT-1, LT-2, MT-1, MT-2 */ pumped: boolean[];
  /** pressure drops of the discharge line and of the MT suction line */ dl: boolean; mtLine: boolean;
  /** flash gas after the HPV */ flash: boolean }
/** the point belongs to this plant */
function pointShown(id: PtId, c: Parts): boolean {
  const { acOn, airOn, dl, flash, gc, hdr, ihx2, injected, lpp, lt2, mscAct, mscOn, mt2, mtLine, noMT, nr, par, pumped, scOn, sy, two } = c;
  if ((id === 'V' || id === 'F' || id === 'Fx') && !flash) return false;
  if (nr && (two ? ['m5', 'm6', 'y1'] : ['5', '6', '7', 'u1']).includes(id)) return false;   // the receiver is the circulation receiver of that line
  if (id === 'i3a') return false;                                // kept for the exergy balance only
  if (id === 'k1') return mscOn;
  if (id === 'k2' || id === 'k3') return mscAct;
  if (id === 'ss') return !two && mscAct;
  if (noMT && two && (id === 'm5' || id === 'm6' || id === 'ms')) return false;   // LT booster: no MT evaporator
  if (id === 'j') return injected;
  if (['i1', 'i1s', 'i2', 'i3', 'm5', 'm6'].includes(id)) return two;
  if (['b6', 'b1x', 'b1', 'b2', 'b5', 'Ly'].includes(id)) return lt2;
  if (id === 'ix') return two && lt2;
  if (id === 'n5' || id === 'n6' || id === 'n1' || id === 'n2') return mt2;
  if (/^[uvyz][123]$/.test(id)) return pumped['uvyz'.indexOf(id[0])];
  if (id === 'ms') return two && mtLine;
  if (id === 'c2') return hdr;
  if (['p2', 'p2s'].includes(id)) return par;
  if (id === 'pm') return lpp;
  if (id === '3x' || id === 'Fx') return ihx2;
  if (id === '3s') return scOn;
  if (id === 'r0') return acOn;
  // a disabled gas cooler or a line without a pressure drop adds no point of its own
  if (id === 'a') return gc[1];
  if (id === 'b') return gc[2];
  if (id === 'c') return airOn;
  if (id === '2x') return dl;
  if (id === 'F') return !par && !nr;
  if (id === '7') return sy === 's1';
  if (id === 'V') return flash;
  return true;
}
/** the exergy loss belongs to this plant */
function lossShown(k: EdKey, c: Parts): boolean {
  const { sy, two, par, nr, nr2, lt2, mt2, hdr, ihx1, ihx2, ihx3, scOn, acOn, airOn, mscOn, mscAct, injOn, gc, pumped, mtLine } = c;
  if (k === 'EEVMT') return (two && !nr2) || mt2;
  if (k === 'IC' || k === 'CM2') return two;
  if (k === 'EPR') return two && mtLine;
  if (k === 'CM4' || k === 'EEV2' || k === 'SL2') return lt2;
  if (k === 'CM5' || k === 'SL3') return mt2;
  if (/^(PU|CR)[1-4]$/.test(k)) return pumped[+k[2] - 1];
  if (k === 'IHX3') return ihx3;
  if (k === 'LMIX') return two && lt2;
  if (k === 'INJ') return injOn;
  if (k === 'MSC') return mscOn;
  if (k === 'EEVSC') return mscAct;
  if (k === 'SCMIX') return !two && mscAct;
  if (k === 'CMP') return par;
  if (k === 'DMIX') return hdr;
  if (k === 'IHX2') return ihx2;
  if (k === 'IHX') return ihx1;
  if (k === 'FGV') return !par && !nr;
  if (k === 'MIX') return sy !== 's1p' && !(nr && !two);
  if (k === 'EEV') return !(nr && !two);
  if (k === 'AC') return acOn;
  if (k === 'GC4') return airOn;
  if (k === 'SC') return scOn;
  if (k === 'GC1') return gc[0];
  if (k === 'GC2') return gc[1];
  if (k === 'GC3') return gc[2];
  return true;
}
/** temperature profile of the whole gas cooler (share of the load from the cold end) and of each water circuit:
 *  hs, ps = states between the stages from the hot end, w = water inlet and outlet of the stages */
function gcProfile(hs: number[], ps: number[], w: number[][], st: Stage[]): Result['prof'] {
  const h3 = hs[4], span = hs[0] - h3, prof: Result['prof'] = { q: [], T: [], w: [] };
  const pAt = (h: number) => { for (let k = 0; k < 4; k++) if (h >= hs[k + 1] - 1e-6 && hs[k] - hs[k + 1] > 1e-9) return ps[k + 1] + (h - hs[k + 1]) / (hs[k] - hs[k + 1]) * (ps[k] - ps[k + 1]); return ps[4]; };
  for (let i = 0; i <= 150; i++) { const f = i / 150, h = h3 + f * span; prof.q.push(f); prof.T.push(Tph(pAt(h), h)); }
  for (let k = 0; k < 3; k++) {
    const q: number[] = [], T: number[] = [];
    if (st[k].on) for (let i = 0; i <= 20; i++) { const f = i / 20; q.push(st[k].q0 + f * (st[k].q1 - st[k].q0)); T.push(w[k][0] + f * (w[k][1] - w[k][0])); }
    prof.w.push({ q, T });
  }
  return prof;
}
/** the cycle at given efficiencies and injected flow */
function solveCycle0(inp: Inputs): Result {
  const bad = (err: string): Result => ({ ok: false, err, warn: [] } as unknown as Result);
  const warn: string[] = [];
  // IHX-1 and IHX-2 can be switched off: no heat exchange and no pressure drop then
  const ihx1 = inp.ihxMode !== 'off';
  const sy = inp.sys, two = isTwo(inp), par = isPar(inp), ihx2 = (two || par) && inp.ihx2Mode !== 'off';
  const { Te, SH } = inp, eps = ihx1 ? Math.min(1, Math.max(0, inp.eps)) : 0, eps2 = Math.min(1, Math.max(0, inp.eps2));
  if (Te < -50 || Te > 20) return bad('err.te');
  // without a parallel compressor and with every evaporator line pumped there is no receiver: the HPV feeds the
  // circulation receiver of the MT-1 line (two-stage) or of the LT-1 line (single stage) directly; its liquid feeds
  // the other lines, its gas (flash gas and the vapour of that line) goes to the suction
  const nr = noReceiver(inp);
  const se = satT(Te), pe = se.p, pg = inp.pgc * 1e5, pr = nr ? (two ? satT(inp.TeMT).p : pe) : inp.prec * 1e5;
  const dp = (v: number) => Math.max(0, v || 0) * 1e5;
  // suction-line loss set as the loss of saturation temperature, K
  const dts = (p: number, dT: number) => (dT > 0 ? satT(Math.max(-55, satP(p).T - dT)).p : p);
  // pressures (Pa): LT evaporator outlet pe, GC-4 outlet pg, receiver pr
  const en = [inp.gc1 !== 'off', inp.gc2 !== 'off', inp.gc3 !== 'off'], airOn = inp.gc4 !== 'off';
  // without GC-4 the last enabled water GC brings the gas to T3
  const last = en[2] ? 2 : en[1] ? 1 : en[0] ? 0 : -1;
  if (!airOn && last < 0) return bad('err.nogc');
  const p5 = pe + (inp.feed === 'pump' ? 0 : dp(inp.dpe)), p1x = pe - (ihx1 ? dp(inp.dpxc) : 0), pS = dts(p1x, inp.dts);
  const pc = pg + (airOn ? dp(inp.dp4) : 0), pb = pc + (en[2] ? dp(inp.dp3) : 0), pa = pb + (en[1] ? dp(inp.dp2) : 0), p2x = pa + (en[0] ? dp(inp.dp1) : 0), pD = p2x + dp(inp.dpd);
  // external subcooler after GC-4: brings the gas to Tsc with its own pressure drop
  const scOn = inp.scMode === 'on', psc = pg - (scOn ? dp(inp.dpsc) : 0);
  // MT-suction subcooler: two-stage plants and single-stage MT plants with a receiver; its hot side comes before IHX-1
  const mscOn = inp.mscMode === 'on' && !nr && mscAvail(inp);
  const plq = pr - (mscOn ? dp(inp.dpmh) : 0), p3x = psc - (ihx2 ? dp(inp.dpx2h) : 0), pl = plq - (ihx1 ? dp(inp.dpxh) : 0);
  if (pD > LIMITS.pMax || pg < pe * 1.3) return bad('err.prange');
  if (pS < LIMITS.pMin * 1.05) return bad('err.dplow');
  if (!(nr && !two) && !(pl > p5 * 1.01) || pr >= Math.min(p3x, CRIT.p - 0.3e5)) return bad('err.prec');
  for (const [i, o] of [[inp.w1i, inp.w1o], [inp.w2i, inp.w2o], [inp.w3i, inp.w3o]]) if (!(o > i)) return bad('err.water');
  if (pg < CRIT.p && inp.T3 > satP(pg).T - Math.max(0.05, inp.scMin ?? 0)) return bad('err.sub');
  if (inp.T3 <= Te) return bad('err.t3');
  // s2p: the intercooled LP gas goes to the HP (MT) compressor suction or joins the flash gas at the parallel suction
  const lpp = sy === 's2p' && inp.lpTo === 'par';
  // second LT line: boils below LT-1, its own suction pressure
  const lt2 = inp.lt2Mode === 'on', eps3 = lt2 && inp.ihx3Mode !== 'off' ? Math.min(1, Math.max(0, inp.eps3)) : 0;
  if (lt2 && !(inp.Te2 < Te - 0.5 && inp.Te2 >= TE2_MIN)) return bad('err.te2');
  const se2 = lt2 ? satT(inp.Te2) : se, pe2 = se2.p, pS2 = lt2 ? dts(pe2, inp.dts2) : NaN;
  const h6b = lt2 ? (inp.SH2 < 0.05 || inp.feed2 === 'pump' ? se2.hv : hpT(pe2, inp.Te2 + inp.SH2)) : NaN;
  if (lt2 && pS2 < LIMITS.pMin * 1.05) return bad('err.dplow');
  // MT lines (two-stage): MT-1 at the HP suction (after its suction line), MT-2 on its own compressor; a single-stage MT
  // plant can have the MT-2 line as well
  const mt2 = hasMT2(inp);
  const injOn = two && inp.injMode === 'on', gInj = injOn ? Math.max(0, inp._inj ?? 0) : 0;
  let pMT = NaN, pmid = NaN, pLo = NaN, smt = se, pMT1 = NaN, pMT2 = NaN, pS5 = NaN;
  if (two) {
    if (!(inp.TeMT > Te + 2 && inp.TeMT < CRIT.T - 1)) return bad('err.temt');
    if (mt2 && !(inp.TeMT2 > Te + 2 && inp.TeMT2 < CRIT.T - 1)) return bad('err.temt');
    pMT1 = satT(inp.TeMT).p; pMT2 = mt2 ? satT(inp.TeMT2).p : NaN;
    // without a receiver the gas of the MT-1 circulation receiver passes IHX-2 before its suction line
    pMT = dts(nr ? pMT1 - (ihx2 ? dp(inp.dpx2c) : 0) : pMT1, inp.dtsMT); smt = satP(pMT); pS5 = mt2 ? dts(pMT2, inp.dtsMT2) : NaN;
    // _lpRec: winter bypass of an s2p plant with LP -> parallel: the LP stage still discharges into the parallel
    // suction header (receiver pressure) and its gas is throttled with the flash gas into the MT suction
    pLo = lpp || inp._lpRec ? pr - (ihx2 ? dp(inp.dpx2c) : 0) : pMT; pmid = pLo + dp(inp.dpic);
    if (!(pS * 1.05 < pmid && pMT * 1.05 < pD && pLo * 1.05 < pD) || (lt2 && !(pS2 * 1.05 < pmid))) return bad('err.pmid');
    if (!(pr > Math.max(nr ? 0 : pMT1, mt2 ? pMT2 : 0) * 1.01)) return bad(nr ? 'err.mt2nr' : 'err.flashmid');
    // the liquid after IHX-1 (its pressure drop taken off) must still be above every MT evaporator inlet
    if (!(pl > Math.max(nr ? 0 : pMT1 + (inp.feedMT === 'pump' ? 0 : dp(inp.dpe)), mt2 ? pMT2 + (inp.feedMT2 === 'pump' ? 0 : dp(inp.dpe)) : 0) * 1.01)) return bad('err.mtliq');
    if (!(inp.wico > inp.wici)) return bad('err.water');
  } else if (mt2) {
    // single-stage MT plant with a second MT line: its own evaporation level, liquid from the receiver
    if (nr) return bad('err.mt2nr');
    if (!(inp.TeMT2 >= TE2_MIN && inp.TeMT2 < CRIT.T - 1)) return bad('err.temt');
    pMT2 = satT(inp.TeMT2).p; pS5 = dts(pMT2, inp.dtsMT2);
    if (!(pS5 > LIMITS.pMin * 1.05 && pS5 * 1.05 < pD)) return bad('err.pmid');
    if (!(pr > pMT2 * 1.01)) return bad('err.flashmid');
    if (!(pl > (pMT2 + (inp.feedMT2 === 'pump' ? 0 : dp(inp.dpe))) * 1.01)) return bad('err.mtliq');
  }
  // subcooler cold side: boils from pci (its drop above the suction header) and leaves at the suction header pco
  // (the HP suction, or the main suction of a single-stage MT plant) superheated by mscSH
  const pco = mscOn ? (two ? pMT : pS) : NaN, pci = pco + (mscOn ? dp(inp.dpmc) : 0);
  if (mscOn && !(inp.mscDT >= 0.5 && inp.mscDT <= 30 && inp.mscSH >= 0 && inp.mscSH <= 40)) return bad('err.mscin');
  if (mscOn && !(plq > pci * 1.01)) return bad('err.mscp');
  const Tmsc = mscOn ? satP(pci).T : NaN, Tco = mscOn ? satP(pco).T : NaN;
  let hmsco = NaN, mscSHe = NaN;                           // cold outlet enthalpy and the superheat reached, K
  // pumped lines (their circulation receivers at the evaporation pressures)
  const puRaw = [pumpLine(inp.feed === 'pump', pe, inp.pn, inp.pH, inp.pEta), pumpLine(lt2 && inp.feed2 === 'pump', pe2, inp.pn2, inp.pH2, inp.pEta2),
    pumpLine(two && inp.feedMT === 'pump', two ? satT(inp.TeMT).p : pe, inp.pnMT, inp.pHMT, inp.pEtaMT), pumpLine(mt2 && inp.feedMT2 === 'pump', mt2 ? satT(inp.TeMT2).p : pe, inp.pnMT2, inp.pHMT2, inp.pEtaMT2)];
  if (puRaw.some(q => q === 'bad')) return bad('err.pump');
  const pu = puRaw as (PumpRes | null)[], kp = pu.map(q => (q ? q.k : 0));
  // the level valve of a pumped line feeds its circulation receiver at the evaporation pressure (the pump head covers
  // the evaporator), a direct-expansion valve feeds the evaporator inlet
  const dpeL = pu.map(q => (q ? 0 : dp(inp.dpe)));
  // flash gas: IHX-2 cold side inlet (after the bypass valve, or at the receiver for the parallel compressor) and outlet
  const pFin = sy === 's1' ? pe : sy === 's2' && !nr ? pMT + (ihx2 ? dp(inp.dpx2c) : 0) : pr, pFout = pFin - (ihx2 ? dp(inp.dpx2c) : 0);
  if (sy === 's2' && !nr && !(pr > pFin * 1.01)) return bad('err.flashmid');
  const rec = satP(pr);
  const h6 = SH < 0.05 || inp.feed === 'pump' ? se.hv : hpT(pe, Te + SH);   // a pumped line: saturated gas of its circulation receiver
  const h3 = hpT(pg, inp.T3);
  if (scOn && !(inp.Tsc < inp.T3 - 0.1 && inp.Tsc > Te)) return bad('err.sc');
  const T3s = scOn ? inp.Tsc : inp.T3, h3s = scOn ? hpT(psc, inp.Tsc) : h3;
  // near the critical point a pressure drop alone can cool the gas below Tsc: the subcooler would have to heat it
  if (scOn && !(h3s < h3)) return bad('err.scheat');
  // AC heat exchanger (air-conditioning chiller) between the HPV and the receiver: it evaporates part of the liquid
  // with the heat of the AC water; its duty per kg of the GC flow (qac) depends on that flow, which depends on the
  // flash-gas share and the liquid states: outer fixed-point iteration on qac
  const acOn = inp.acMode === 'on', Qac = acOn ? Math.max(0, inp.Qac) * 1e3 : 0, pra = pr + (acOn ? dp(inp.dpac) : 0);
  if (acOn && !(inp.aci > inp.aco)) return bad('err.acwater');
  if (acOn && inp.aco < 0) return bad('err.acfrost');          // the water table starts at 0 C
  if (acOn && !(pra < p3x)) return bad('err.prec');
  const rc0 = sy === 's1';
  // MT evaporator outlets (at their own pressures)
  const hMT1 = two ? (inp.SHMT < 0.05 || inp.feedMT === 'pump' ? satP(pMT1).hv : hpT(pMT1, inp.TeMT + inp.SHMT)) : NaN;
  const hMT2 = mt2 ? (inp.SHMT2 < 0.05 || inp.feedMT2 === 'pump' ? satP(pMT2).hv : hpT(pMT2, inp.TeMT2 + inp.SHMT2)) : NaN;
  // gM: MT-1 vapour per kg of the GC flow, which joins the flash gas in IHX-2 when there is no receiver
  const nr2 = nr && two;
  let gM = 0, gMres = Infinity;
  let x = 0, q2 = 0, qac = 0, h3x = h3, hr = h3, hFx = rec.hv, hLin = rec.hl, TLin = rec.T, rc = 1, h7 = h6, T7 = Te;
  let hX = rec.hl, TX = rec.T, mscAct = false, mSC = 0;   // liquid after the subcooler (IHX-1 hot inlet); cold-side flow
  let hLx = rec.hl, hLy = rec.hl, mLh = NaN, q1 = 0, Q3 = 0, h1x = h6, h1b = h6b, me = NaN, me2 = 0, mMT1 = 0, mMT2 = 0, mL = NaN, m = NaN, acQ = 0, acRes = 0;
  for (let o = 0; o < 200; o++) {
    // receiver: flash-gas share x; IHX-2 heats the flash gas with the gas after the gas cooler, its duty q2 per kg
    // of the GC flow depends on x and the other way round: fixed-point iteration
    for (let it = 0; it < 300; it++) {
      x = Math.min(1, Math.max(0, (h3s - q2 + qac - rec.hl) / (rec.hv - rec.hl)));
      let qn = 0;
      const xg = x + (nr2 ? gM : 0);
      if (ihx2 && xg > 0) { const TF = Tph(pFin, rec.hv); qn = T3s > TF ? eps2 * Math.max(0, Math.min(xg * (hpT(pFout, T3s) - rec.hv), h3s - hpT(p3x, TF))) : 0; }
      if (Math.abs(qn - q2) < 1e-7) { q2 = qn; break; }
      q2 = qn;
    }
    h3x = h3s - q2; hr = h3x + qac;
    x = Math.min(1, Math.max(0, (hr - rec.hl) / (rec.hv - rec.hl)));
    if (hr >= rec.hv) return bad(acOn ? 'err.acbig' : 'err.noliq');
    hFx = rec.hv + (x + (nr2 ? gM : 0) > 0 ? q2 / (x + (nr2 ? gM : 0)) : 0); hLin = x > 0 ? rec.hl : hr; TLin = Tph(pr, hLin);
    // subcooler: the liquid leaves mscDT above the boiling at the cold inlet; it idles when the receiver liquid is not
    // warmer than that (or that temperature would not be liquid after its pressure drop)
    hX = hLin; mscAct = false;
    // the superheat cannot exceed what the liquid inlet allows with the pinch at the hot end too (a colder receiver
    // liquid): there it is cut to that and a warning is given
    if (mscOn) {
      const Tq = Tmsc + inp.mscDT;
      if (TLin > Tq + 0.05 && Tq < satP(plq).T - 0.05) {
        hX = hpT(plq, Tq); mscAct = true;
        mscSHe = Math.max(0, Math.min(inp.mscSH, TLin - inp.mscDT - Tco));
        hmsco = mscSHe < 0.05 ? satP(pco).hv : hpT(pco, Tco + mscSHe);
      }
    }
    TX = Tph(plq, hX);
    // IHX-1: all the receiver liquid is the hot side, the LT-1 suction gas the cold side (in s1 the flash gas joins
    // it before); then IHX-3 (LT-2 line): all the liquid after IHX-1 against the LT-2 suction gas. The flows depend on
    // the liquid enthalpy after both and the other way round: fixed-point iteration.
    hLx = hX; hLy = hX; h1x = h6; h1b = h6b;
    // subcooler cold flow per kg of the liquid it cools for the lines and the injection (taken after it):
    // (mLh + gInj + mSC)(hLin - hX) = mSC (hmsco - hX)
    const kSC = mscAct ? (hLin - hX) / (hmsco - hLin) : 0;
    for (let it = 0; it < 300; it++) {
      // line flow = (cooling + pump heat) / enthalpy rise from the liquid after the IHXs to the line outlet
      // without a receiver its own line (MT-1 / LT-1) takes the receiver liquid directly, the others the liquid after the IHXs
      mMT1 = two ? Math.max(0, inp.Q0MT) * 1e3 * (1 + kp[2]) / (hMT1 - (nr2 ? hLin : hLy)) : 0;
      mMT2 = mt2 ? Math.max(0, inp.Q0MT2) * 1e3 * (1 + kp[3]) / (hMT2 - hLy) : 0;
      me2 = lt2 ? Math.max(0, inp.Q0LT2) * 1e3 * (1 + kp[1]) / (h6b - hLy) : 0;
      me = inp.Q0 * 1e3 * (1 + kp[0]) / (h6 - (nr && !two ? hLin : hLy));
      if (!(me > 0) || !isFinite(me)) return bad('err.scale');
      mSC = kSC * (me + me2 + mMT1 + mMT2 + gInj);          // no subcooler without a receiver
      // in s1 the flash gas of all the liquid (LT-2 and MT-2 lines and the subcooler too) joins the LT-1 suction: cold flow per kg of the LT-1 flow
      rc = rc0 ? 1 + x / (1 - x) * (me + me2 + mMT2 + mSC) / me : 1;
      h7 = rc0 ? (h6 + (rc - 1) * rec.hv) / rc : h6; T7 = Tph(pe, h7);
      mL = me + me2 + mMT1 + mMT2 + gInj + mSC;             // all the liquid (the injection taken after the receiver)
      mLh = mL - gInj - mSC - (nr ? (two ? mMT1 : me) : 0); // the liquid through the IHXs
      const Q1 = TX > T7 && mLh > 0 ? eps * Math.max(0, Math.min(me * rc * (hpT(p1x, TX) - h7), mLh * (hX - hpT(pl, T7)))) : 0;
      const hxn = hX - (mLh > 0 ? Q1 / mLh : 0), TLx = Tph(pl, hxn), T6b = lt2 ? Tph(pe2, h6b) : NaN;
      const Q3n = lt2 && TLx > T6b && mLh > 0 ? eps3 * Math.max(0, Math.min(me2 * (hpT(pe2, TLx) - h6b), mLh * (hxn - hpT(pl, T6b)))) : 0;
      const hyn = hxn - (mLh > 0 ? Q3n / mLh : 0), h1n = h7 + Q1 / (me * rc), h1bn = lt2 ? h6b + (me2 > 0 ? Q3n / me2 : 0) : NaN;
      const done = Math.abs(hyn - hLy) < 1e-6 && Math.abs(h1n - h1x) < 1e-6 && Math.abs(hxn - hLx) < 1e-6;
      hLx = hxn; hLy = hyn; h1x = h1n; h1b = h1bn; q1 = Q1 / me; Q3 = Q3n;
      if (done) break;
    }
    m = mL / (1 - x);
    const gMn = nr2 ? mMT1 / m : 0; gMres = Math.abs(gMn - gM); gM = gMn;
    // residual of qac; secant steps after the first plain one (the plain iteration converges slowly at a large x)
    const res = Qac / m - qac;
    if (Math.abs(res) < 1e-9 && gMres < 1e-12) break;
    const qNext = o > 0 && Math.abs(res - acRes) > 1e-15 ? qac - res * (qac - acQ) / (res - acRes) : qac + res;
    acQ = qac; acRes = res; qac = Math.max(0, qNext);
  }
  // MT-1 gas at the HP suction (after its suction line); MT-2 goes to its own compressor
  // without a receiver the MT-1 vapour leaves with the flash gas (through IHX-2) to the HP suction
  const mMT = nr2 ? 0 : mMT1, hMT = hMT1;
  // the main suction of a single-stage MT plant: the evaporator gas mixes with the subcooler gas
  const h5 = nr && !two ? hLin : hLy, h1 = !two && mSC > 0 ? (me * rc * h1x + mSC * hmsco) / (me * rc + mSC) : h1x, v1 = vph(pS, h1);
  // smallest temperature difference of the subcooler (counter-flow; pressure linear in the duty on both sides): the
  // set pinch is at the cold end, the superheat must fit at the hot end
  let mscD = NaN;
  if (mscAct) {
    mscD = Infinity;
    for (let k = 0; k < N_PROF; k++) { const f = k / (N_PROF - 1); mscD = Math.min(mscD, Tph(plq + f * (pr - plq), hX + f * (hLin - hX)) - Tph(pci + f * (pco - pci), hX + f * (hmsco - hX))); }
    if (mscD < inp.mscDT - 0.05) return bad('err.mscsh');
    if (mscSHe < inp.mscSH - 0.05) warn.push('warn.mscsh');
  }
  // AC exchanger: water flow and the smallest temperature difference (CO2 boils from the HPV outlet pressure down to
  // the receiver pressure, the water flows against it)
  let acD = NaN;
  if (acOn && Qac > 1) {
    acD = Infinity;
    const wa = hWater(inp.aco), wb = hWater(inp.aci);
    for (let i = 0; i < N_PROF; i++) { const f = i / (N_PROF - 1); acD = Math.min(acD, TWater(wa + f * (wb - wa)) - Tph(pra + f * (pr - pra), h3x + f * (hr - h3x))); }
  }
  const ac = { on: acOn, Q: Qac, mw: acOn ? Qac / (hWater(inp.aci) - hWater(inp.aco)) : 0, dT: acD, Tin: Tph(pra, h3x), Tout: Tph(pr, hr) };
  if (acOn && Qac > 1 && ac.dT < 0) return bad('err.acpinch');
  const acWarn = acOn && Qac > 1 && ac.dT < inp.dac - 0.05;
  const mf = x * m, mcE = me * rc, mc = mcE + (two ? 0 : mSC);   // evaporator gas through IHX-1; main compressor flow
  // compressors
  const eta = inp.eta, eta2 = two ? inp.eta2 : NaN, eta3 = par ? inp.eta3 : NaN, eta4 = lt2 ? inp.eta4 : NaN;
  if (!(eta > 0.15 && eta <= 1) || (two && !(eta2 > 0.15 && eta2 <= 1)) || (par && !(eta3 > 0.15 && eta3 <= 1)) || (lt2 && !(eta4 > 0.15 && eta4 <= 1))) return bad('err.eta');
  const s1 = sph(pS, h1);
  // LT-2 compressor: to the intermediate pressure (two-stage, joins the LT-1 stage before the desuperheater) or to the
  // discharge header (single stage)
  const pq = two ? pmid : pD, s1b = lt2 ? sph(pS2, h1b) : NaN;
  // the gas gets kq of the compressor work, the rest leaves the shell as heat to the room (cLoss)
  const kq = 1 - Math.min(0.3, Math.max(0, inp.cLoss ?? 0));
  const hq2s = lt2 ? hps(pq, s1b) : NaN, w4 = lt2 ? (hq2s - h1b) / eta4 : 0, hq2 = lt2 ? h1b + kq * w4 : NaN, W4 = me2 * w4;
  // MT-2 compressor: from the end of the MT-2 suction line into the discharge header
  const eta5 = mt2 ? inp.eta5 : NaN;
  if (mt2 && !(eta5 > 0.15 && eta5 <= 1)) return bad('err.eta');
  const hq5s = mt2 ? hps(pD, sph(pS5, hMT2)) : NaN, w5 = mt2 ? (hq5s - hMT2) / eta5 : 0, hq5 = mt2 ? hMT2 + kq * w5 : NaN, W5 = mMT2 * w5;
  let hc2: number, h2s: number, W1: number, W2 = 0, W3 = 0, mHP = mc, hi1 = NaN, hix = NaN, hi1s = NaN, hi2 = NaN, hi3 = NaN, mfm = 0, hp2 = NaN, hp2s = NaN;
  let mP = mf, hPs = hFx, sLo = smt;                       // parallel compressor flow and suction; saturation after the IC
  let mH0 = NaN, hA = NaN, injNeed = 0, injLim = false;     // HP suction before the injection; injected flow needed
  const mLP = me + me2;                                     // LP stages (two-stage)
  const icAir = inp.icMode === 'air';                       // air-cooled desuperheater: the gas leaves at icTa
  if (!two) { h2s = hps(pD, s1); const w = (h2s - h1) / eta; hc2 = h1 + kq * w; W1 = mc * w; }
  else {
    hi1s = hps(pmid, s1); const w1 = (hi1s - h1) / eta; hi1 = h1 + kq * w1; W1 = mc * w1;
    hix = lt2 ? (me * hi1 + me2 * hq2) / mLP : hi1;          // LT-1 and LT-2 stages mixed before the desuperheater
    // the desuperheater cools as far as its minimum approach allows, keeps shHP of superheat at the suction it feeds
    // (after mixing there) and never goes below the dew point
    if (lpp) {
      sLo = satP(pLo); mP = mLP + mf; mHP = mMT + mSC;
      const hTarget = hpT(pLo, sLo.T + Math.max(0, inp.shHP));
      const hLo = Math.min(hix, Math.max(sLo.hv, (mP * hTarget - mf * hFx) / mLP));
      hi2 = icAir ? Math.min(hix, Math.max(hLo, hpT(pLo, inp.icTa))) : stageOut(pmid, pLo, hix, hLo, inp.wici, inp.wico, inp.dic);
      hPs = (mLP * hi2 + mf * hFx) / mP; hi3 = mSC > 0 ? (mMT * hMT + mSC * hmsco) / mHP : hMT;
    } else {
      mfm = sy === 's2' ? mf + (nr2 ? mMT1 : 0) : 0; mHP = mLP + mMT + mfm + mSC;
      const hTarget = hpT(pMT, smt.T + Math.max(0, inp.shHP));
      // the desuperheater works at pLo (= pMT, or the receiver pressure with _lpRec) and never goes below its dew point
      const sI = pLo === pMT ? smt : satP(pLo);
      const hLo = Math.min(hix, Math.max(sI.hv, (mHP * hTarget - mMT * hMT - mfm * hFx - mSC * (mSC > 0 ? hmsco : 0)) / mLP));
      hi2 = icAir ? Math.min(hix, Math.max(hLo, hpT(pLo, inp.icTa))) : stageOut(pmid, pLo, hix, hLo, inp.wici, inp.wico, inp.dic);
      hi3 = (mLP * hi2 + mMT * hMT + mfm * hFx + (mSC > 0 ? mSC * hmsco : 0)) / mHP;
    }
    // liquid injection into the HP suction: the flow needed for the discharge target, then the mixing with the
    // flow of this iteration
    mH0 = mHP; hA = hi3;
    if (injOn) {
      const T2of = (h: number) => Tph(pD, h + kq * (hps(pD, sph(pMT, h)) - h) / eta2);
      const hMin = hpT(pMT, smt.T + Math.max(INJ_SH_MIN, inp.injSH));
      let hN = hA;
      if (T2of(hA) > inp.injT2 && hA > hMin) {
        if (T2of(hMin) >= inp.injT2) { hN = hMin; injLim = true; }
        else { let lo = hMin, hi = hA; for (let k = 0; k < 50; k++) { const mid = 0.5 * (lo + hi); if (T2of(mid) > inp.injT2) hi = mid; else lo = mid; } hN = 0.5 * (lo + hi); }
      } else if (T2of(hA) > inp.injT2) injLim = true;
      injNeed = hN < hA ? mH0 * (hA - hN) / (hN - hX) : 0;   // the liquid after the subcooler (the receiver liquid without it)
      if (gInj > 0) { mHP = mH0 + gInj; hi3 = (mH0 * hA + gInj * hX) / mHP; }
    }
    h2s = hps(pD, sph(pMT, hi3)); const w2 = (h2s - hi3) / eta2; hc2 = hi3 + kq * w2; W2 = mHP * w2;
  }
  if (par) { hp2s = hps(pD, sph(pFout, hPs)); const w3 = (hp2s - hPs) / eta3; hp2 = hPs + kq * w3; W3 = mP * w3; }
  // state of every compressor stage for the compressor models
  const cs: Partial<Record<StageKey, StageState>> = { CM: { pin: pS, hin: h1, pout: two ? pmid : pD, m: mc } };
  if (two) cs.HP = { pin: pMT, hin: hi3, pout: pD, m: mHP };
  if (par) cs.PAR = { pin: pFout, hin: hPs, pout: pD, m: mP };
  if (lt2) cs.LT2 = { pin: pS2, hin: h1b, pout: pq, m: me2 };
  if (mt2) cs.MT2 = { pin: pS5, hin: hMT2, pout: pD, m: mMT2 };
  // a compressor without a flow does not run: the HP one with LP -> parallel and no MT load, the parallel one without
  // flash gas, the LT-2 / MT-2 ones at a zero load
  const hpOn = mHP > 1e-9, parOn = par && mP > 1e-9, lt2On = lt2 && me2 > 1e-9, mt2On = mt2 && mMT2 > 1e-9;
  const lt2h = lt2 && !two;                                  // LT-2 discharges into the header
  const hdr = par || lt2h || mt2;                            // more than one compressor discharges into the header
  const h2 = (mHP * hc2 + (lt2h ? me2 * hq2 : 0) + (par ? mP * hp2 : 0) + (mt2 ? mMT2 * hq5 : 0)) / m;   // discharge header (GC inlet before the discharge line)
  if (Math.max(hc2, par ? hp2 : 0, lt2 ? hq2 : 0, mt2 ? hq5 : 0) > LIMITS.hMax) return bad('err.pr');
  const T2 = Tph(pD, h2), T2max = Math.max(hpOn ? Tph(pD, hc2) : -Infinity, parOn ? Tph(pD, hp2) : -Infinity, lt2h && lt2On ? Tph(pD, hq2) : -Infinity, mt2On ? Tph(pD, hq5) : -Infinity);
  if (T2 <= inp.T3 + 0.1) return bad('err.t3');
  // gas coolers: GC-1..3 (water, heat recovery) each take what their pinch allows but not below T3, a disabled one
  // passes the gas unchanged; GC-4 (air) brings the gas down to T3
  const ps = [p2x, pa, pb, pc, pg], W3w = [[inp.w1i, inp.w1o, inp.d1], [inp.w2i, inp.w2o, inp.d2], [inp.w3i, inp.w3o, inp.d3]], hs = [h2];
  for (let k = 0; k < 3; k++) hs.push(!en[k] ? hs[k] : !airOn && k === last ? h3 : stageOut(ps[k], ps[k + 1], hs[k], h3, W3w[k][0], W3w[k][1], W3w[k][2]));
  hs.push(h3);
  const ha = hs[1], hb = hs[2], hc = hs[3], span = h2 - h3;
  const st = [0, 1, 2].map(k => {
    const [wi, wo] = W3w[k], hin = hs[k], hout = hs[k + 1], pin = ps[k], pout = ps[k + 1], Q = m * (hin - hout), on = hin - hout > 1;
    const dm = on ? dmin(pin, pout, hout, hin, wi, wo) : { d: NaN, f: 0 };
    const hq = hout + dm.f * (hin - hout), pq = pout + dm.f * (pin - pout), hwq = hWater(wi) + dm.f * (hWater(wo) - hWater(wi));
    return { en: en[k], last: !airOn && k === last, Q, mw: Q / (hWater(wo) - hWater(wi)), dT: dm.d, q: (hq - h3) / span, T: Tph(pq, hq), Tw: TWater(hwq), on, q0: (hout - h3) / span, q1: (hin - h3) / span, Tin: Tph(pin, hin), Tout: Tph(pout, hout), pin, pout } as Stage;
  }) as [Stage, Stage, Stage];
  const Qair = m * (hc - h3), air = { on: airOn && Qair > 1, en: airOn, Q: Qair, Tin: Tph(pc, hc), Tout: inp.T3, pin: pc, pout: pg, q0: 0, q1: (hc - h3) / span };
  if (en[0] && !st[0].on) warn.push('warn.gc1');
  if (en[1] && !st[1].on) warn.push('warn.gc2');
  if (en[2] && !st[2].on) warn.push('warn.gc3');
  if (airOn && !air.on) warn.push('warn.airidle');
  if (!airOn) {   // the last water GC is set by T3: its pinch is checked
    const L = st[Math.max(0, last)] as Stage;
    if (L.on && L.dT < 0) return bad('err.gclast' + (last + 1));
    if (L.on && L.dT < W3w[last][2] - 0.05) warn.push('warn.gclast' + (last + 1));
  }
  if (acWarn) warn.push('warn.acpinch');
  if (acOn && Qac > 1 && Tph(pr, hr) < 0) warn.push('warn.acfreeze');   // CO2 boils below 0 C in the AC exchanger
  // too low a discharge temperature of any compressor (main / HP or parallel)
  if (Math.min(hpOn ? Tph(pD, hc2) : Infinity, parOn ? Tph(pD, hp2) : Infinity, lt2h && lt2On ? Tph(pD, hq2) : Infinity, mt2On ? Tph(pD, hq5) : Infinity) < 50) warn.push('warn.t2low');
  // too high a discharge temperature of any running compressor, the LP stages included
  if (Math.max(T2max, two ? Tph(pmid, hi1) : -Infinity, lt2On ? Tph(pq, hq2) : -Infinity) > T2_HIGH) warn.push('warn.t2high');
  if (x === 0) warn.push('warn.sub');
  if (mscOn && !mscAct) warn.push('warn.mscidle');
  if (quality(pS, h1) < 1 - 1e-6 || (lt2 && quality(pS2, h1b) < 1 - 1e-6)) warn.push('warn.wet');
  const PR = pD / pS, PR1 = two ? pmid / pS : PR, PR2 = two ? pD / pMT : NaN, PR3 = par ? pD / pFout : NaN;
  const Qic = two ? mLP * (hix - hi2) : 0;
  // an idle air-cooled desuperheater is normal (the LT gas is already below the air setting); only the water one warns
  if (two && !icAir && Qic < 1) warn.push('warn.icidle');
  const shHPact = !two ? NaN : lpp ? Tph(pLo, hPs) - sLo.T : Tph(pMT, hi3) - smt.T;
  const inj = { on: injOn, m: gInj, need: injNeed, T2a: injOn ? Tph(pD, hA + kq * (hps(pD, sph(pMT, hA)) - hA) / eta2) : NaN, T2: two ? Tph(pD, hc2) : NaN,
    sha: injOn ? Tph(pMT, hA) - smt.T : NaN, sh: injOn ? Tph(pMT, hi3) - smt.T : NaN, lim: injOn && injLim };
  if (inj.lim) warn.push('warn.injlim');
  if (two && shHPact < inp.shHP - 0.05) warn.push('warn.hpsh');
  if (par && parOn && quality(pFout, hPs) < 1 - 1e-6) warn.push('warn.wetpar');
  // no superheat at a compressor suction (pumped lines bring saturated gas; the IHX of the line superheats it)
  const shAt = (p: number, h: number) => (p < CRIT.p ? Tph(p, h) - satP(p).T : Infinity);
  if (shAt(pS, h1) < SH_MIN) warn.push('warn.nosh1');
  if (lt2On && shAt(pS2, h1b) < SH_MIN) warn.push('warn.nosh2');
  if (mt2On && shAt(pS5, hMT2) < SH_MIN) warn.push('warn.nosh5');
  if (two && hpOn && shHPact < SH_MIN) warn.push('warn.nosh3');
  if (parOn && shAt(pFout, hPs) < SH_MIN) warn.push('warn.noshp');
  const icDm = two && !icAir && Qic >= 1 ? dmin(pmid, pLo, hi2, hix, inp.wici, inp.wico) : { d: NaN, f: 0 };
  const icMw = two && !icAir ? Qic / (hWater(inp.wico) - hWater(inp.wici)) : 0;
  const ic = { on: Qic >= 1, air: icAir, mw: icMw, dT: icDm.d, Tin: two ? Tph(pmid, hix) : NaN, Tout: two ? Tph(pLo, hi2) : NaN };
  // points
  const P = (p: number, h: number): Point => ({ p, T: Tph(p, h), h, s: sph(p, h) });
  const p5b = pe2 + dpeL[1], pm5 = pMT1 + dpeL[2], pn5 = pMT2 + dpeL[3];   // LT-2, MT-1, MT-2 evaporator inlets (circulation receivers)
  const nan: Point = { p: NaN, T: NaN, h: NaN, s: NaN };
  const pt = {
    '1': P(pS, h1), i1: two ? P(pmid, hi1) : nan, ix: two ? P(pmid, hix) : nan, i1s: two ? P(pmid, hi1s) : nan, i2: two ? P(pLo, hi2) : nan, pm: lpp ? P(pFout, hPs) : nan, i3: two ? P(pMT, hi3) : nan, i3a: two ? P(pMT, hA) : nan, j: injOn ? P(pMT, hX) : nan,
    ms: two ? P(pMT, nr2 ? hFx : hMT) : nan,
    b6: lt2 ? P(pe2, h6b) : nan, b1x: lt2 ? P(pe2, h1b) : nan, b1: lt2 ? P(pS2, h1b) : nan, b2: lt2 ? P(pq, hq2) : nan, b5: lt2 ? P(p5b, hLy) : nan,
    c2: P(pD, hc2), '2s': P(pD, h2s), p2: par ? P(pD, hp2) : nan, p2s: par ? P(pD, hp2s) : nan, '2': P(pD, h2), '2x': P(p2x, h2),
    a: P(pa, ha), b: P(pb, hb), c: P(pc, hc), '3': P(pg, h3), '3s': scOn ? P(psc, h3s) : nan, '3x': P(p3x, h3x), r0: acOn ? P(pra, h3x) : nan, r: P(pr, hr),
    L: { p: pr, T: rec.T, h: rec.hl, s: rec.sl }, Lx: P(pl, hLx), Ly: P(pl, hLy), V: { p: pr, T: rec.T, h: rec.hv, s: rec.sv },
    F: P(pFin, rec.hv), Fx: P(pFout, hFx), '5': P(p5, h5), '6': P(pe, h6), '7': P(pe, h7), '1x': P(p1x, h1x),
    ...Object.fromEntries((['u', 'v', 'y', 'z'] as const).flatMap((c, k) => { const q = pu[k], pk = [pe, pe2, pMT1, pMT2][k];
      return q ? [[c + '1', P(pk, q.hl)], [c + '2', P(q.pp, q.hp)], [c + '3', P(pk, q.ho)]] : [[c + '1', nan], [c + '2', nan], [c + '3', nan]]; })),
    k1: mscOn ? P(plq, hX) : nan, k2: mscAct ? P(pci, hX) : nan, k3: mscAct ? P(pco, hmsco) : nan, ss: !two && mscAct ? P(pS, h1x) : nan,
    m5: two ? P(pm5, nr2 ? hLin : hLy) : nan, m6: two ? P(pMT1, hMT1) : nan, n5: mt2 ? P(pn5, hLy) : nan, n6: mt2 ? P(pMT2, hMT2) : nan, n1: mt2 ? P(pS5, hMT2) : nan, n2: mt2 ? P(pD, hq5) : nan,
  } as Record<PtId, Point>;
  // mass flow through every point, kg/s
  const pm: Partial<Record<PtId, number>> = {
    '1': mc, '1x': mcE, '7': mcE, ss: mcE, k1: mLh + gInj + mSC, k2: mSC, k3: mSC, '5': me, '6': me, i1: mc, i1s: mc, ix: mLP, i2: mLP, pm: mP, p2: mP, p2s: mP, i3: mHP, i3a: mH0, j: gInj, ms: mMT,
    c2: two ? mHP : mc, '2s': two ? mHP : mc, '2': m, '2x': m, a: m, b: m, c: m, '3': m, '3s': m, '3x': m, r0: m, r: m,
    L: mL, Lx: mLh, Ly: mLh, V: mf, F: mf, Fx: mf + (nr2 ? mMT1 : 0), m5: mMT1, m6: mMT1, n5: mMT2, n6: mMT2, n1: mMT2, n2: mMT2,
    b6: me2, b1x: me2, b1: me2, b2: me2, b5: me2,
  };
  if (two) pt.i1s.s = s1; else pt['2s'].s = s1;
  if (two) pt['2s'].s = pt.i3.s;
  if (par) pt.p2s.s = lpp ? pt.pm.s : pt.Fx.s;
  // what of the plant is there: the points and the losses shown depend on it
  const parts: Parts = { sy, two, par, nr, nr2, lt2, mt2, hdr, lpp, ihx1, ihx2, ihx3: lt2 && eps3 > 0, scOn, acOn, airOn, mscOn, mscAct, injected: injOn && gInj > 1e-9, injOn: injOn && gInj > 0,
    gc: en, pumped: pu.map(q => !!q), dl: inp.dpd > 0, mtLine: inp.dtsMT > 0, noMT: !!inp.noMT, flash: x > 0 };
  const ids = PT_IDS.filter(id => pointShown(id, parts));
  const Q0 = me * (h6 - h5) / (1 + kp[0]), Q0LT2 = lt2 ? me2 * (h6b - hLy) / (1 + kp[1]) : 0, Q0MT = two ? mMT1 * (hMT1 - (nr2 ? hLin : hLy)) / (1 + kp[2]) : 0, Q0MT2 = mt2 ? mMT2 * (hMT2 - hLy) / (1 + kp[3]) : 0;
  // pumps: circulation flow and power of every pumped line
  [Q0, Q0LT2, Q0MT, Q0MT2].forEach((Q, k) => { const q = pu[k]; if (q) { q.mc = Q / (q.ho - q.hp); q.W = q.mc * (q.hp - q.hl); for (const n of [1, 2, 3]) pm[('uvyz'[k] + n) as PtId] = q.mc; } });
  const Wp = pu.reduce((a, q) => a + (q ? q.W : 0), 0);
  const Qsc = scOn ? m * (h3 - h3s) : 0, W = W1 + W2 + W3 + W4 + W5 + Wp, Q0tot = Q0 + Q0LT2 + Q0MT + Q0MT2 + Qac;
  const Qloss = (1 - kq) * (W1 + W2 + W3 + W4 + W5);        // heat of the compressor shells to the room
  const Qgc = m * (h2 - hc), Qx = me * q1, Qx3 = Q3, Qx2 = m * q2;    // Qgc: heat to the water of GC-1..3 (the heating and total COP count only it, not the desuperheater)
  // exergy: fuel is the compressor power; products are the exergy of
  // the cold (each evaporator valued at the thermodynamic mean temperature of its CO2) and of the heated water
  const T0 = TK + inp.T0, s = (id: PtId) => pt[id].s;
  const tm = (Q: number, mm: number, a: PtId, b: PtId) => (Q > 1 ? Q / (mm * (s(b) - s(a))) : NaN);
  // a pumped evaporator: the circulation flow from the pump outlet to the evaporator outlet
  const tmL = (k: number, Q: number, mm: number, a: PtId, b: PtId) => (pu[k] ? tm(Q, pu[k]!.mc, ('uvyz'[k] + '2') as PtId, ('uvyz'[k] + '3') as PtId) : tm(Q, mm, a, b));
  const Tc = pu[0] ? tm(Q0, pu[0].mc, 'u2', 'u3') : Q0 / (me * (s('6') - s('5'))), Tc2 = tmL(1, Q0LT2, me2, 'b5', 'b6'), TcMT = tmL(2, Q0MT, mMT1, 'm5', 'm6'), TcMT2 = tmL(3, Q0MT2, mMT2, 'n5', 'n6');
  const swd = (k: number) => sWater(W3w[k][1]) - sWater(W3w[k][0]), hwd = (k: number) => hWater(W3w[k][1]) - hWater(W3w[k][0]);
  const Lin: PtId = x > 0 ? 'L' : 'r', hpOut: PtId = hdr ? 'c2' : '2', LinX: PtId = mscOn ? 'k1' : Lin;
  const ED: Record<EdKey, number> = {
    CM: two ? W1 - mc * ((hi1 - h1) - T0 * (s('i1') - s('1'))) : W1 - mc * ((hc2 - h1) - T0 * (s(hpOut) - s('1'))),
    CM4: lt2 ? W4 - me2 * ((hq2 - h1b) - T0 * (s('b2') - s('b1'))) : 0,
    LMIX: two && lt2 ? T0 * (mLP * s('ix') - me * s('i1') - me2 * s('b2')) : 0,
    IC: two ? (icAir ? T0 * mLP * (s('i2') - s('ix')) + Qic : T0 * (mLP * (s('i2') - s('ix')) + icMw * (sWater(inp.wico) - sWater(inp.wici)))) : 0,
    CM2: two ? W2 - mHP * ((hc2 - hi3) - T0 * (s(hpOut) - s('i3'))) : 0,
    CMP: par ? W3 - mP * ((hp2 - hPs) - T0 * (s('p2') - (lpp ? s('pm') : s('Fx')))) : 0,
    DMIX: hdr ? T0 * (m * s('2') - mHP * s('c2') - (lt2h ? me2 * s('b2') : 0) - (par ? mP * s('p2') : 0) - (mt2 ? mMT2 * s('n2') : 0)) : 0,
    CM5: mt2 ? W5 - mMT2 * ((hq5 - hMT2) - T0 * (s('n2') - s('n1'))) : 0,
    SL3: mt2 ? T0 * mMT2 * (s('n1') - s('n6')) : 0,
    DL: T0 * m * (s('2x') - s('2')),
    GC1: T0 * (m * (s('a') - s('2x')) + st[0].mw * swd(0)),
    GC2: T0 * (m * (s('b') - s('a')) + st[1].mw * swd(1)),
    GC3: T0 * (m * (s('c') - s('b')) + st[2].mw * swd(2)),
    // GC-4 rejects heat to the ambient: all the exergy given up by the CO2 is lost
    GC4: m * ((hc - h3) - T0 * (s('c') - s('3'))),
    SC: scOn ? m * ((h3 - h3s) - T0 * (s('3') - s('3s'))) : 0,
    IHX2: ihx2 ? T0 * ((mf + (nr2 ? mMT1 : 0)) * (s('Fx') - (par || nr ? s('V') : s('F'))) + m * (s('3x') - s(scOn ? '3s' : '3'))) : 0,
    HPV: T0 * m * (s(acOn ? 'r0' : 'r') - (ihx2 ? s('3x') : s(scOn ? '3s' : '3'))),
    AC: acOn ? T0 * (m * (s('r') - s('r0')) + ac.mw * (sWater(inp.aco) - sWater(inp.aci))) : 0,
    FGV: par ? 0 : T0 * mf * (s('F') - s('V')),
    MIX: sy === 's1' ? T0 * (mcE * s('7') - me * s('6') - mf * s('F')) : lpp ? T0 * (mP * s('pm') - mLP * s('i2') - mf * s('Fx')) + (mscAct ? T0 * (mH0 * s('i3a') - mMT * s('ms') - mSC * s('k3')) : 0)
      : two ? T0 * (mH0 * s('i3a') - mLP * s('i2') - mMT * s('ms') - mfm * s(nr2 ? 'ms' : 'Fx') - (mscAct ? mSC * s('k3') : 0)) : 0,
    // MT-suction subcooler: the exchanger (with its hot-side drop), its expansion valve, the mixing at the main suction
    // of a single-stage plant (two-stage: in MIX)
    MSC: mscOn ? T0 * ((mLh + gInj + mSC) * (s('k1') - s(Lin)) + (mscAct ? mSC * (s('k3') - s('k2')) : 0)) : 0,
    EEVSC: mscAct ? T0 * mSC * (s('k2') - s('k1')) : 0,
    SCMIX: !two && mscAct ? T0 * (mc * s('1') - mcE * s('ss') - mSC * s('k3')) : 0,
    // liquid injection: throttling of the receiver liquid and its mixing at the HP suction
    INJ: injOn && gInj > 0 ? T0 * (mHP * s('i3') - mH0 * s('i3a') - gInj * s(LinX)) : 0,
    IHX: T0 * (mcE * (s('1x') - (sy === 's1' ? s('7') : s('6'))) + mLh * (s('Lx') - s(LinX))),
    IHX3: lt2 ? T0 * (me2 * (s('b1x') - s('b6')) + mLh * (s('Ly') - s('Lx'))) : 0,
    EEV: nr && !two ? 0 : T0 * me * (s('5') - s('Ly')),
    EEV2: lt2 ? T0 * me2 * (s('b5') - s('Ly')) : 0,
    EEVMT: two || mt2 ? T0 * ((!two || nr2 ? 0 : mMT1 * (s('m5') - s('Ly'))) + (mt2 ? mMT2 * (s('n5') - s('Ly')) : 0)) : 0,
    // MT-1 suction line to the HP suction
    EPR: two ? (nr2 ? T0 * mfm * (s('ms') - s('Fx')) : T0 * mMT1 * (s('ms') - s('m6'))) : 0,
    SL: T0 * mcE * (s(!two && mscAct ? 'ss' : '1') - s('1x')),
    SL2: lt2 ? T0 * me2 * (s('b1') - s('b1x')) : 0,
    // pump (with the evaporator circuit) and circulation receiver (feed and wet return in, gas and liquid out) of a pumped line
    PU1: 0, CR1: 0, PU2: 0, CR2: 0, PU3: 0, CR3: 0, PU4: 0, CR4: 0,
  };
  ([[me, '6', '5'], [me2, 'b6', 'b5'], [mMT1, 'm6', 'm5'], [mMT2, 'n6', 'n5']] as [number, PtId, PtId][]).forEach(([ml, g, f], k) => {
    const q = pu[k]; if (!q) return;
    const c = 'uvyz'[k], l = (c + '1') as PtId, pp = (c + '2') as PtId, o = (c + '3') as PtId;
    ED[('PU' + (k + 1)) as EdKey] = T0 * q.mc * (s(pp) - s(l));
    ED[('CR' + (k + 1)) as EdKey] = T0 * (ml * s(g) + q.mc * s(l) - ml * s(f) - q.mc * s(o));
  });
  // cold: each evaporator valued at the mean CO2 temperature, the AC exchanger by the exergy gained by its water
  const Eac = acOn ? ac.mw * ((hWater(inp.aco) - hWater(inp.aci)) - T0 * (sWater(inp.aco) - sWater(inp.aci))) : 0;
  const ec = (Q: number, T: number) => (Q > 1 ? Q * (T0 / T - 1) : 0);
  const Ecold = Q0 * (T0 / Tc - 1) + ec(Q0LT2, Tc2) + ec(Q0MT, TcMT) + ec(Q0MT2, TcMT2) + Eac;
  // the environment colder than a cold source: its cooling has no exergy (negative), the exergy analysis is meaningless
  if ([Tc, Q0LT2 > 1 ? Tc2 : 0, Q0MT > 1 ? TcMT : 0, Q0MT2 > 1 ? TcMT2 : 0].some(x => x > 0 && x >= T0 - 0.5)) warn.push('warn.t0');
  const Ewat = [0, 1, 2].reduce((acc, k) => acc + st[k].mw * (hwd(k) - T0 * swd(k)), 0)
    + (two ? icMw * ((hWater(inp.wico) - hWater(inp.wici)) - T0 * (sWater(inp.wico) - sWater(inp.wici))) : 0);
  const EDtot = ED_KEYS.reduce((acc, k) => acc + ED[k], 0);
  const edKeys = ED_KEYS.filter(k => lossShown(k, parts));
  const prof = gcProfile(hs, ps, W3w, st);
  return {
    ok: true, warn, cs, cmp: [], sys: sy, two, par, ihx1, ihx2, mainMT: !two && !!inp.mainMT, noMT: two && !!inp.noMT, ids, pt, pe, pS, pD, pMT, pmid, PR, PR1, PR2, PR3, eta, eta2, eta3, eta4, eta5, kq,
    Vact: mc * v1 * 3600, VactHP: two ? mHP * vph(pMT, hi3) * 3600 : NaN, VactP: par ? mP * vph(pFout, hPs) * 3600 : NaN, VactLT2: lt2 ? me2 * vph(pS2, h1b) * 3600 : NaN, PR4: lt2 ? pq / pS2 : NaN, PR5: mt2 ? pD / pS5 : NaN, VactMT2: mt2 ? mMT2 * vph(pS5, hMT2) * 3600 : NaN,
    x, x5: quality(p5, h5), x5MT: two ? quality(pm5, hLy) : NaN, m, me, mf, mMT, mLP: mcE, mHP, mP, pS2, pMT1, pMT2, lpp, pLo,
    Q0, Q0MT, Q0LT2, Q0MT2, Q0tot, W4, W5, me2, mMT1, mMT2, lt2, mt2, x5LT2: lt2 ? quality(p5b, hLy) : NaN, x5MT2: mt2 ? quality(pn5, hLy) : NaN, Tm2: Tc2 - TK, TmMT2: TcMT2 - TK, Qx3, Qgc, Qair, air, Qx, Qx2, Qic, W, W1, W2, W3,
    Qsc, Qloss, Qac, ac, EER: Q0tot / W, COPh: Qgc / W, COPt: (Q0tot + Qgc) / W, T2max, shHP: shHPact, inj, ic, st, prof, ED, edKeys,
    pm, Tm: Tc - TK, TmMT: TcMT - TK, EDtot, Ecold, Ewat, etaEx: (Ecold + Ewat) / W, pu, Wp, nr, mLh,
    msc: { on: mscOn, act: mscAct, m: mSC, Q: mscOn ? (mLh + gInj + mSC) * (hLin - hX) : 0, dT: mscD, Te: Tmsc, SH: mscSHe }, mFx: mf + (nr2 ? mMT1 : 0),
  };
}

export interface SweepRow { p: number; EER: number; COPt: number; etaEx: number; T2: number; Qgc: number }
export const P_MIN = 30, P_MAX = 200;
/** an operating point the optimum may choose: solved, and the discharge pressure within pdLim */
export const inLim = (inp: Inputs, r: Result) => r.ok && !(inp.pdLim && r.pD / 1e5 > inp.pdLim + 1e-9);
/** EER over the feasible range of the gas-cooler pressure */
export function sweep(inp: Inputs, step = 1): SweepRow[] {
  const rows: SweepRow[] = [];
  for (let p = P_MIN; p <= P_MAX + 1e-9; p += step) {
    const r = solve({ ...inp, pgc: p });
    if (inLim(inp, r)) rows.push({ p, EER: r.EER, COPt: r.COPt, etaEx: r.etaEx, T2: r.T2max, Qgc: r.Qgc });
  }
  return rows;
}
/** what the optimum is sought for: the EER or the total COP */
export type OptBy = 'EER' | 'COPt';
/** gas-cooler pressure of maximum EER (cooling) or of maximum total COP (cooling and recovered heat together):
 *  coarse scan, then a fine scan around the best point */
export function optimum(inp: Inputs, by: OptBy = 'EER'): { p: number; EER: number; COPt: number; by: OptBy } | null {
  let rows = sweep(inp, 2);
  // a feasible window narrower than the coarse step falls between its points
  if (!rows.length) rows = sweep(inp, 0.5);
  if (!rows.length) return null;
  let best = { p: rows[0].p, EER: rows[0].EER, COPt: rows[0].COPt, by };
  for (const r of rows) if (r[by] > best[by]) best = { p: r.p, EER: r.EER, COPt: r.COPt, by };
  for (let p = Math.max(P_MIN, best.p - 2); p <= Math.min(P_MAX, best.p + 2) + 1e-9; p += 0.05) {
    const r = solve({ ...inp, pgc: p });
    if (inLim(inp, r) && r[by] > best[by]) best = { p, EER: r.EER, COPt: r.COPt, by };
  }
  return best;
}

/** gas-cooler pressure at which the discharge reaches pdLim (from the point r: pD - pgc), bar; NaN without the limit */
export const pgcLim = (inp: Inputs, r: Result) => (inp.pdLim && r.ok ? inp.pdLim - (r.pD / 1e5 - inp.pgc) : NaN);
/** the optimum at p is held by pdLim: a little higher pressure would be feasible and better, but over the limit */
export function optLimited(inp: Inputs, by: OptBy, p: number): boolean {
  if (!inp.pdLim) return false;
  const a = solve({ ...inp, pgc: p }), b = solve({ ...inp, pgc: p + 0.25 });
  return a.ok && b.ok && !inLim(inp, b) && b[by] > a[by];
}
/** map of the efficiency over the gas-cooler pressure (x) and the receiver pressure (y), bar; z[i][j] at rs[i], ps[j]
 *  (NaN where no feasible operating point); the best point refined on a grid four times finer around it */
export interface PMap { ps: number[]; rs: number[]; z: number[][]; by: OptBy; best: { p: number; r: number; v: number } | null }
export function pmap(inp: Inputs, by: OptBy, px: [number, number, number] = [55, 140, 2], ry: [number, number, number] = [25, 65, 1]): PMap {
  const ax = ([a, b, s]: [number, number, number]) => Array.from({ length: Math.floor((b - a) / s + 1e-9) + 1 }, (_, k) => a + k * s);
  const ps = ax(px), rs = ax(ry);
  let best: PMap['best'] = null;
  const val = (p: number, r: number) => { if (r >= p - 1 || (inp.prLim && r > inp.prLim)) return NaN; const q = solve({ ...inp, pgc: p, prec: r }); return inLim(inp, q) ? q[by] : NaN; };
  const z = rs.map(r => ps.map(p => { const v = val(p, r); if (isFinite(v) && (!best || v > best.v)) best = { p, r, v }; return v; }));
  if (best) {
    const b0 = best as { p: number; r: number; v: number };
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const p = b0.p + i * px[2] / 4, r = b0.r + j * ry[2] / 4, v = val(p, r);
      if (isFinite(v) && v > best!.v) best = { p, r, v };
    }
  }
  return { ps, rs, z, by, best };
}

/** limits of the receiver pressure, bar: the highest evaporation fed from the receiver plus the least valve
 *  difference, and the highest allowed (never above the critical pressure less a margin) */
export function recLimits(inp: Inputs): [number, number] {
  const two = isTwo(inp);
  const Ts = [inp.Te, ...(inp.lt2Mode === 'on' ? [inp.Te2] : []), ...(two ? [inp.TeMT] : []), ...(hasMT2(inp) ? [inp.TeMT2] : [])];
  const lo = satT(Math.max(...Ts)).p / 1e5 + inp.recDp, hi = Math.min(inp.recMax, CRIT.p / 1e5 - 3, inp.prLim ?? Infinity);
  return [lo, hi];
}
/** receiver pressure of the best EER / total COP at the given gas-cooler pressure: 1 bar scan, then 0.1 bar */
export function optRec(inp: Inputs, by: OptBy): { r: number; v: number } | null {
  const [lo, hi] = recLimits(inp); if (!(hi > lo)) return null;
  let best: { r: number; v: number } | null = null;
  const tryR = (r: number) => { const q = solve({ ...inp, prec: r }); if (q.ok && (!best || q[by] > best.v)) best = { r, v: q[by] }; };
  for (let r = lo; r <= hi + 1e-9; r += 1) tryR(r);
  tryR(hi);
  if (best) { const b0 = (best as { r: number }).r; for (let r = Math.max(lo, b0 - 1); r <= Math.min(hi, b0 + 1) + 1e-9; r += 0.1) tryR(r); }
  return best;
}
/** the pressures the modes choose: gas cooler (pOpt) and / or receiver (rOpt); both by turns until they settle */
export function optBoth(inp: Inputs, by: OptBy, pOpt: boolean, rOpt: boolean): { p: number; r: number; EER: number; COPt: number } | null {
  let i = { ...inp };
  for (let it = 0; it < (pOpt && rOpt ? 4 : 1); it++) {
    const p0 = i.pgc, r0 = i.prec;
    if (rOpt) { const o = optRec(i, by); if (!o) return null; i = { ...i, prec: Math.round(o.r * 100) / 100 }; }
    if (pOpt) { const o = optimum(i, by); if (!o) return null; i = { ...i, pgc: Math.round(o.p * 100) / 100 }; }
    if (Math.abs(i.pgc - p0) < 0.05 && Math.abs(i.prec - r0) < 0.05) break;
  }
  const q = solve(i); return q.ok ? { p: i.pgc, r: i.prec, EER: q.EER, COPt: q.COPt } : null;
}
/** EER and total COP over the receiver pressure at the set gas-cooler pressure, a little beyond the receiver limits */
export interface RecRow { r: number; EER: number; COPt: number }
export function recSweep(inp: Inputs, step = 1): RecRow[] {
  const [lo, hi] = recLimits(inp), out: RecRow[] = [];
  for (let r = Math.max(15, Math.floor(lo) - 6); r <= Math.min(CRIT.p / 1e5 - 1, Math.ceil(hi) + 8) + 1e-9; r += step) {
    const q = solve({ ...inp, prec: r }); if (q.ok) out.push({ r, EER: q.EER, COPt: q.COPt });
  }
  return out;
}
