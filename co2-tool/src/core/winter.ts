// Winter check of the selected compressor sets: the same plant at a winter operating point set by hand (part loads
// of the MT and LT sides, gas temperature after the gas cooler, receiver pressure, lowest gas-cooler pressure). The
// gas-cooler pressure is the one of the best EER not below that limit. The compressor sets are the ones chosen for the
// design point (no selection here): for every stage the check finds how its compressors run on the winter flow and
// whether they can run at all (the smallest flow of one unit, application limits, discharge temperature).
import { solve, inLim, hasMT2, P_MAX, type Inputs, type Result, type OptBy } from './cycle';
import { satT, CRIT } from './props';
import { vfdSet, type StageKey, type StageRes } from './comp';

/** a compressor discharging into the gas cooler below this discharge temperature gets a warning, C */
export const WIN_T2_LOW = 50;
/** with efficiencies set by hand the parallel compressor is taken as stopped below this share of its design flow */
export const WIN_PAR_MIN = 0.25;
/** the winter operating point: the design inputs with the winter loads, gas temperature and receiver pressure;
 *  the air-conditioning exchanger is off, a subcooler that cannot cool below the winter gas temperature is off */
/** the gas temperature after the gas cooler in winter, C: the set one, but at least WIN_DT_TE above the highest
 *  evaporation (with colder outdoor air the head pressure control holds the condensing above it anyway) */
export const WIN_DT_TE = 3;
export function winT3(i: Inputs): number {
  const two = i.sys === 's2' || i.sys === 's2p';
  const te = Math.max(i.Te, two ? i.TeMT : -Infinity, hasMT2(i) ? i.TeMT2 : -Infinity);
  return Math.max(i.wT3, te + WIN_DT_TE);
}
export function winInputs(i: Inputs): Inputs {
  // a single-stage MT plant has one load share for both of its lines
  const lt = i.wLT / 100, mt = (i.sys === 's2' || i.sys === 's2p' ? i.wMT : i.wLT) / 100, T3 = winT3(i);
  const w: Inputs = { ...i, Q0: i.Q0 * lt, Q0LT2: i.Q0LT2 * lt, Q0MT: i.Q0MT * mt, Q0MT2: i.Q0MT2 * mt, T3, prec: i.wPrec, recMode: 'fixed', acMode: 'off' };
  // the air-cooled desuperheater keeps its approach to the outdoor air
  if (i.icMode === 'air') w.icTa = Math.min(i.icTa, T3 + Math.max(0, i.icTa - i.T3));
  if (i.scMode === 'on' && !(i.Tsc < T3)) w.scMode = 'off';
  return w;
}
/** lowest winter gas-cooler pressure, bar: the set limit, above the receiver, and condensing the least subcooling
 *  (scMin, at least 1 K) above the gas temperature after the gas cooler */
export function winPlo(i: Inputs): number {
  const T3 = winT3(i), dT = Math.max(1, i.scMin ?? 0), cond = T3 + dT < CRIT.T - 1 ? satT(T3 + dT).p / 1e5 : 0;
  // and the pressure ratio of the single-stage plant the solver needs (pgc >= 1.3 pe)
  const pr = i.sys === 's1' || i.sys === 's1p' ? 1.3 * satT(i.Te).p / 1e5 + 0.1 : 0;
  return Math.max(i.wPmin, i.wPrec + 1, cond, pr);
}
/** byp: the parallel compressor cannot run in winter (below its smallest flow or outside its limits): the point is
 *  calculated with the flash gas through the bypass valve into the MT suction; par - how the parallel stage would run */
export interface WinRes { p: number; inp: Inputs; r: Result; byp: boolean; par: WinOp | null }
/** the winter operating point at the gas-cooler pressure of the best EER (2 bar scan, then 0.1 bar); with compressor
 *  models a parallel compressor that cannot run is replaced by the flash-gas bypass and the point is found again */
export function winter(i: Inputs, by: OptBy = 'EER'): WinRes | null {
  const r0 = winterAt(winInputs(i), winPlo(i), by);
  if (!r0 || !r0.r.ok || !(i.sys === 's1p' || i.sys === 's2p')) return r0 && { ...r0, byp: false, par: null };
  let par: WinOp | null = null, stop: boolean;
  if (i.cmpSrc === 'eta') {
    // efficiencies set by hand: no compressor data, the parallel compressor is taken as unable to run below
    // WIN_PAR_MIN of its design flow (a usual turn-down of one converter-driven unit)
    const d = solve(i);
    stop = !(d.ok && d.mP > 0 && r0.r.mP >= WIN_PAR_MIN * d.mP);
  } else {
    const e = r0.r.cmp.find(x => x.key === 'PAR');
    par = e ? winOp(e, i.fMin, i.fMax, true) : null;
    stop = !!par && (par.flags.includes('cyc') || par.flags.includes('env') || par.flags.includes('stop'));
  }
  if (!stop) return { ...r0, byp: false, par };
  // with LP -> parallel the LP stage still discharges into the parallel suction header at the receiver pressure
  const sys = i.sys === 's2p' ? 's2' : 's1';
  const r1 = winterAt({ ...winInputs(i), sys, lpTo: 'mt', _lpRec: i.sys === 's2p' && i.lpTo === 'par' && !i.noMT }, winPlo(i), by);
  return r1 && r1.r.ok ? { ...r1, byp: true, par } : { ...r0, byp: false, par };
}
function winterAt(w: Inputs, lo: number, by: OptBy): { p: number; inp: Inputs; r: Result } | null {
  const hi = Math.min(P_MAX, lo + 70);
  let best: { p: number; v: number } | null = null;
  const at = (p: number) => { const r = solve({ ...w, pgc: p }); if (inLim(w, r) && (!best || r[by] > best.v)) best = { p, v: r[by] }; };
  for (let p = lo; p <= hi + 1e-9; p += 2) at(p);
  if (!best) return null;
  const b0 = (best as { p: number }).p;
  for (let p = Math.max(lo, b0 - 2); p <= Math.min(hi, b0 + 2) + 1e-9; p += 0.1) at(p);
  const p = Math.max(Math.round((best as { p: number }).p * 100) / 100, Math.ceil(lo * 100 - 1e-6) / 100), wi = { ...w, pgc: p };
  return { p, inp: wi, r: solve(wi) };
}

/** operation of a stage: start / stop units running, units on the converter (sv - their flow at 50 Hz, kg/s) and
 *  their frequency, Hz; mmin - the
 *  smallest flow the stage carries without cycling (one unit at its lowest speed), kg/s; fNeed - the frequency one
 *  converter unit would need when the flow is below it */
export type WinFlag = 'ok' | 'stop' | 'cyc' | 'env' | 't2low' | 'over' | 'nodata';
export interface WinOp { key: StageKey; mreq: number; mmin: number; fix: number; nv: number; sv: number; f: number; fNeed: number; load: number; T2: number; flags: WinFlag[] }
export function winOp(e: StageRes, fMin: number, fMax: number, toGc: boolean): WinOp {
  const ok = e.types.filter(x => x.ok && (x.nf > 0 || x.nv > 0));
  const out: WinOp = { key: e.key, mreq: e.mreq, mmin: NaN, fix: 0, nv: 0, sv: 0, f: 0, fNeed: NaN, load: NaN, T2: NaN, flags: [] };
  if (!ok.length) { out.flags.push('nodata'); return out; }
  const fix = ok.flatMap(x => Array.from({ length: x.nf }, () => x)), vfd = ok.flatMap(x => Array.from({ length: x.nv }, () => x)).sort((a, b) => a.m1 - b.m1);
  const vMax = vfd.reduce((s, x) => s + x.m1, 0) * fMax / 50;
  out.mmin = vfd.length ? vfd[0].m1 * fMin / 50 : fix.length ? Math.min(...fix.map(x => x.m1)) : NaN;
  if (!(e.mreq > 1e-9)) { out.flags.push('stop'); return out; }
  // start / stop units come in only when all the converter units at the highest speed are not enough
  let rest = e.mreq, k = 0;
  while (k < fix.length && rest > vMax + 1e-12) { rest -= fix[k].m1; k++; }
  out.fix = k;
  const run = fix.slice(0, k);
  if (rest > vMax + 1e-9) out.flags.push('over');
  if (vfd.length && rest > 1e-12) {
    // the converter units that run: the fewest that carry the rest inside the frequency range, of them the smallest
    // capacity; when none does, the fewest that can carry it, and they cycle below the lowest frequency
    const pick = vfdSet(vfd.map(x => x.m1), rest, fMin, fMax);
    const sub = pick.idx.map(j => vfd[j]), s = sub.reduce((a, x) => a + x.m1, 0);
    out.nv = sub.length; out.sv = s; out.f = Math.min(fMax, 50 * rest / s); run.push(...sub);
    if (!pick.inRange) { out.flags.push('cyc'); out.fNeed = out.f; }
  } else if (k > 0) {
    // start / stop only, or the converter units are not needed: the last start / stop unit cycles
    const last = fix[k - 1]; out.load = (last.m1 + rest) / last.m1;
    if (rest < -1e-9) out.flags.push('cyc');
  }
  if (run.some(x => !x.inEnv)) out.flags.push('env');
  const T2 = run.map(x => x.T2).filter(isFinite);
  out.T2 = T2.length ? Math.min(...T2) : NaN;
  if (toGc && out.T2 < WIN_T2_LOW) out.flags.push('t2low');
  if (!out.flags.length) out.flags.push('ok');
  return out;
}
/** the stages that discharge into the gas cooler (the LP stages of a two-stage system do not) */
export const toGc = (r: Result, k: StageKey) => !(r.two && (k === 'CM' || k === 'LT2'));
