// Air dryer: two air coils in series on one air stream.
//  ref   - evaporator (coil 1) then condenser (coil 2) of one refrigerant circuit: the air is cooled below its dew
//          point, then reheated by the condensing heat. The compressor: isentropic efficiency on the evaporator
//          outlet state (dew + superheat) to the condensing pressure. A share φ of the refrigerant flow condenses in
//          the air coil (the rest in an outside condenser, φ < 1, when less reheat is wanted). The condensing
//          temperature is found from the balance: the flow the air condenser takes at the given subcooling equals
//          φ × the evaporator flow (the evaporator's liquid before the valve at tc − subcooling).
//          gc: coil 2 is a gas cooler (any pure refrigerant above its critical pressure): the gas pressure and inlet
//          temperature are given (no compressor model, no COP); the gas-cooler flow is φ × the evaporator flow, the
//          evaporator gets the gas-cooler outlet enthalpy (root on that enthalpy).
//  water - liquid cooler (coil 1, cold liquid) then liquid heater (coil 2, warm liquid); the heater flow given, or
//          found for the air outlet temperature.
import { solveCoil, type CoilInput, type CoilResult } from './coil';
import type { CoilGeom } from './geom';
import { getFluid, type FluidSpec } from './fluid';
import { PAIR } from './cp';
import * as AIR from './air';

/** the bracket marker of a condenser whose subcooling cannot be reached at that tc (too low) */
const SCMAX = -1e9;
const wMap = (w: string) => (w === 'w.frost' ? 'w.dry.frost' : w);
export interface DryerInput {
  mode: 'ref' | 'water';
  air: CoilInput['air'];
  g1: CoilGeom; g2: CoilGeom;
  arrangement: 'counter' | 'parallel'; nseg?: number; kAir?: number; kRef?: number; evapCorr?: CoilInput['evapCorr']; condCorr?: CoilInput['condCorr'];
  ref?: { fluid: FluidSpec; te: number; sh: number; sc: number; eta: number; phi: number;
    /** coil 2: condenser (default) or gas cooler; gas cooler: gas pressure, Pa, and inlet temperature, °C */
    hx?: 'cond' | 'gc'; pgc?: number; tgIn?: number };
  water?: {
    cool: { fluid: FluidSpec; pIn: number; tIn: number; m: number };
    heat: { fluid: FluidSpec; pIn: number; tIn: number; by: 'm' | 'air'; m: number; tAir: number };
  };
}
export interface AirPt { t: number; w: number; rh: number; h: number; tDew: number }
export interface DryerResult {
  ok: boolean; err?: string; warn: string[];
  c1?: CoilResult; c2?: CoilResult;
  pts: AirPt[];
  /** water taken from the air, kg/h */ water: number;
  Q1: number; Q2: number; dpAir: number;
  cyc?: { tc: number; m: number; P: number; t2: number; COP: number; SMER: number; Qout: number; pe: number; pc: number; /** gas cooler: outlet t, °C */ tGc?: number };
  heat?: { m: number; tOut: number };
}

const K = 273.15;
const pt = (t: number, w: number, p: number): AirPt => ({ t, w, rh: AIR.rhOf(t, w, p), h: AIR.hOf(t, w), tDew: AIR.tDew(w, p) });

export function solveDryer(d: DryerInput): DryerResult {
  const warn: string[] = [];
  const p = d.air.p ?? AIR.P_ATM, w0 = AIR.wOf(d.air.t, d.air.rh, p);
  const fail = (err: string, extra: Partial<DryerResult> = {}): DryerResult => ({ ok: false, err, warn, pts: [], water: 0, Q1: 0, Q2: 0, dpAir: 0, ...extra });
  const common = { arrangement: d.arrangement, nseg: d.nseg, kAir: d.kAir, kRef: d.kRef, evapCorr: d.evapCorr, condCorr: d.condCorr };
  const second = (c1: CoilResult): CoilInput['air'] => ({ t: c1.air.tOut, rh: c1.air.rhOut, V: d.air.V * AIR.vOf(c1.air.tOut, c1.air.wOut, p) / AIR.vOf(d.air.t, w0, p), p });
  if (d.mode === 'water') {
    const W = d.water!;
    // the cooler must be colder than the air, the heater warmer than the cooled air
    if (!(W.cool.tIn < d.air.t - 0.1)) return fail('err.dry.cwarm:' + d.air.t.toFixed(1));
    const c1 = solveCoil({ geom: d.g1, air: d.air, fluid: W.cool.fluid, kind: 'liq', pIn: W.cool.pIn, tIn: W.cool.tIn, target: { by: 'm' }, m: W.cool.m, ...common });
    if (!c1.ok) return fail(c1.err!, { c1 });
    if (!(c1.cond > 0)) warn.push('w.dry.nowater');
    const a2 = second(c1);
    const heat = (m: number) => solveCoil({ geom: d.g2, air: a2, fluid: W.heat.fluid, kind: 'liq', pIn: W.heat.pIn, tIn: W.heat.tIn, target: { by: 'm' }, m, ...common });
    let c2: CoilResult;
    if (!(W.heat.tIn > a2.t + 0.1)) return fail('err.dry.hcold:' + a2.t.toFixed(1), { c1 });
    if (W.heat.by === 'm') c2 = heat(W.heat.m);
    else {
      // the heater flow for the air outlet temperature (the air warms monotonically with the flow)
      if (!(W.heat.tAir > a2.t + 0.1)) return fail('err.dry.tlow:' + a2.t.toFixed(1), { c1 });
      if (!(W.heat.tAir < W.heat.tIn - 0.1)) return fail('err.dry.thigh:' + W.heat.tIn.toFixed(1), { c1 });
      // start from the flow that carries the heat at half the liquid–air difference, double while short of the target;
      // a flow the tubes cannot pass (Δp) before the target means the heater cannot do it
      const ma = c1.air.mDry, cpl = 4000, qN = ma * 1010 * (W.heat.tAir - a2.t);
      let lo = 1e-4, hi = Math.max(2e-3, qN / (cpl * 0.5 * (W.heat.tIn - W.heat.tAir))), rh = heat(hi);
      for (let k = 0; k < 6 && !rh.ok; k++) { hi /= 3; rh = heat(hi); }
      if (!rh.ok) return fail(rh.err!, { c1 });
      for (let k = 0; k < 30 && rh.ok && rh.air.tOut < W.heat.tAir; k++) { lo = hi; hi *= 2; rh = heat(hi); }
      if (!rh.ok || rh.air.tOut < W.heat.tAir) return fail('err.dry.heat', { c1 });
      for (let k = 0; k < 50; k++) { const m = Math.sqrt(lo * hi), r = heat(m); if (r.ok && r.air.tOut < W.heat.tAir) lo = m; else hi = m; if (hi / lo < 1.0005) break; }
      c2 = heat(hi);
    }
    if (!c2.ok) return fail(c2.err!, { c1, c2 });
    const pts = [pt(d.air.t, w0, p), pt(c1.air.tOut, c1.air.wOut, p), pt(c2.air.tOut, c2.air.wOut, p)];
    return { ok: true, warn: [...warn, ...c1.warn.map(w => '1|' + wMap(w)), ...c2.warn.map(w => '2|' + wMap(w))], c1, c2, pts, water: c1.cond + c2.cond, Q1: Math.abs(c1.Q), Q2: Math.abs(c2.Q), dpAir: c1.air.dp + c2.air.dp, heat: { m: c2.m, tOut: c2.ref.tOut } };
  }
  // refrigerant circuit
  const R = d.ref!;
  let F;
  try { F = getFluid(R.fluid); } catch { return fail('err.fluid'); }
  if (F.mix && F.mix.f.some(f => f.spec.name === 'CarbonDioxide')) return fail('err.mixgc');
  if (!(R.te < d.air.t - 1)) return fail('err.dry.te');
  const pe = F.pSat(R.te + K, 1);
  const T1 = F.sat(pe).Tv + Math.max(0.1, R.sh);
  // the compressor outlet at tc
  const discharge = (pc: number): { h1: number; h2: number; T2: number } => {
    const A = F.A;
    A.update(PAIR.PT, pe, T1);
    const s1 = A.smass(), h1 = A.hmass();
    // the isentropic outlet: T at pc with s = s1 (secant on T, PT flashes)
    const sAt = (T: number) => { A.update(PAIR.PT, pc, T); return A.smass(); };
    // (above the critical pressure the floor is the suction temperature: the isentropic outlet is always warmer)
    const Tfl = pc < 0.999 * F.pc ? F.sat(pc).Tv + 0.01 : T1;
    let Ta = Tfl + 1, Tb = Ta + 40, sa = sAt(Ta), sb = sAt(Tb);
    for (let k = 0; k < 40 && Math.abs(Tb - Ta) > 1e-4; k++) { const Tn = Tb + (s1 - sb) * (Tb - Ta) / (sb - sa); Ta = Tb; sa = sb; Tb = Math.max(Tfl, Tn); sb = sAt(Tb); }
    A.update(PAIR.PT, pc, Tb);
    const h2s = A.hmass(), h2 = h1 + (h2s - h1) / Math.max(0.2, Math.min(1, R.eta));
    let T2 = Tb;
    for (let k = 0; k < 30; k++) { A.update(PAIR.PT, pc, T2); const hh = A.hmass(), cp = A.cpmass(); const dT = (h2 - hh) / cp; T2 += dT; if (Math.abs(dT) < 1e-4) break; }
    return { h1, h2, T2 };
  };
  // the evaporator gets the liquid the air condenser delivers: its outlet is below tc − sc by the condenser Δp, so the
  // last condenser's shortfall dh is carried to the next evaluation and closed at the end (Q1 + P = Q2 + Qout)
  let dhLiq = 0;
  const hl = (t: number) => F.sat(F.pSat(t + K, 0)).hl;
  const evap = (tc: number, h?: number) => solveCoil({ geom: d.g1, air: d.air, fluid: R.fluid, kind: 'evap', te: R.te, hLiq: h ?? hl(tc - R.sc) - dhLiq, target: { by: 'sh', v: R.sh }, ...common });
  const cond = (tc: number, c1: CoilResult, T2: number) => solveCoil({ geom: d.g2, air: second(c1), fluid: R.fluid, kind: 'cond', tc, tIn: T2 - K, target: { by: 'sc', v: R.sc }, ...common });
  if (R.hx === 'gc') return gasCooler();
  // residual: air-condenser flow − φ × evaporator flow (rises with tc)
  type Ev = { tc: number; f: number; c1?: CoilResult; c2?: CoilResult; dis?: ReturnType<typeof discharge>; err?: string };
  let nEval = 0;
  const evalAt = (tc: number, h?: number): Ev => {
    nEval++;
    if (!(tc - R.sc + K < F.Tc - 0.5)) return { tc, f: NaN, err: 'err.tliqcrit:' + (F.Tc - K - 0.5).toFixed(1) };
    const c1 = evap(tc, h);
    if (!c1.ok) return { tc, f: NaN, c1, err: c1.err };
    const pc = F.pSat(tc + K, 1);
    if (F.mix && pc > F.pMixMax) return { tc, f: NaN, c1, err: 'err.mixcrit' };
    let dis;
    try { dis = discharge(pc); } catch (e) { return { tc, f: NaN, c1, err: 'err.calc:' + String((e as Error)?.message ?? e) }; }
    const c2 = cond(tc, c1, dis.T2);
    if (!c2.ok) return { tc, f: c2.err?.startsWith('err.scmax') ? SCMAX : NaN, c1, c2, dis, err: c2.err };
    dhLiq = hl(tc - R.sc) - c2.ref.hOut;
    return { tc, f: c2.m - R.phi * c1.m, c1, c2, dis };
  };
  const tcMax = Math.min(F.Tc - K - 3, 75);
  // bracket: from just above the air leaving the evaporator (+ subcooling) upwards
  const c1a = evap(Math.max(d.air.t + 5, R.te + 20));
  if (!c1a.ok) return fail(c1a.err!, { c1: c1a });
  // (a blend condenses down to its bubble point, below tc by the glide)
  const glide = (tc: number) => { try { return F.mix ? tc + K - F.sat(F.pSat(tc + K, 1)).Tl : 0; } catch { return 0; } };
  let lo = Math.max(c1a.air.tOut + R.sc + 1, R.te + 5);
  lo += glide(lo);
  let hi = lo + 5;
  let eLo = evalAt(lo), eHi = evalAt(hi);
  // a low end that cannot be solved at all lies below the reachable range: move it up, not down
  for (let k = 0; k < 10 && Number.isNaN(eLo.f) && lo + 1 < hi; k++) { lo += 1; eLo = evalAt(lo); }
  for (let k = 0; k < 20 && eLo.f >= 0; k++) { lo -= 1; if (lo - glide(lo) <= c1a.air.tOut + R.sc) break; eLo = evalAt(lo); }
  for (let k = 0; k < 30 && !(eHi.f > 0) && hi < tcMax; k++) { hi = Math.min(tcMax, hi + 5); eHi = evalAt(hi); }
  if (!(eHi.f > 0)) return fail(eHi.err && !eHi.err.startsWith('err.scmax') && eHi.err !== 'err.conv' ? eHi.err : 'err.dry.tc:' + tcMax.toFixed(0), { c1: eHi.c1 });
  if (!(eLo.f < 0)) return fail('err.dry.tclo', { c1: eLo.c1 });
  let best = eHi;
  for (let k = 0; k < 50; k++) {
    const tc = Number.isFinite(eLo.f) && Number.isFinite(eHi.f) && eLo.f > SCMAX / 2 ? lo + (hi - lo) * (-eLo.f) / (eHi.f - eLo.f) : (lo + hi) / 2;
    const tm = Math.min(hi - 0.02 * (hi - lo), Math.max(lo + 0.02 * (hi - lo), tc));
    const e = evalAt(tm);
    if (Number.isFinite(e.f) && e.c2 && Math.abs(e.f) < Math.abs(best.f)) best = e;
    if (Number.isFinite(e.f) && e.f > 0) { hi = tm; eHi = e; } else { lo = tm; eLo = e; }
    if (Math.abs(e.f) < 2e-3 * (e.c1?.m ?? 1) || hi - lo < 0.05) { if (e.c2 && Number.isFinite(e.f)) best = e; break; }
  }
  // close the liquid line: the evaporator inlet = the air-condenser outlet (one or two passes at the found tc)
  for (let k = 0; k < 2 && best.c1 && best.c2 && Math.abs(best.c1.ref.hIn - best.c2.ref.hOut) > 2e-3 * Math.abs(best.dis!.h2 - best.c2.ref.hOut); k++) {
    const e = evalAt(best.tc, best.c2.ref.hOut);
    if (!(e.c1?.ok && e.c2?.ok && Number.isFinite(e.f))) break;
    best = e;
  }
  const { c1, c2, dis } = best;
  if (!c1 || !c2 || !dis) return fail('err.conv');
  const m = c1.m, Pw = m * (dis.h2 - dis.h1), Q1 = Math.abs(c1.Q), Q2 = Math.abs(c2.Q);
  // the heat to the outside condenser (φ < 1): the rest of the condensing heat, same liquid state as the air condenser
  const Qout = Math.max(0, m * (dis.h2 - c2.ref.hOut) - Q2);
  if ((globalThis as any).DRYDBG) console.log('evals', nEval, 'bal', ((Q1 + Pw - Q2 - Qout) / (Q1 + Pw)).toExponential(2));
  const pts = [pt(d.air.t, w0, p), pt(c1.air.tOut, c1.air.wOut, p), pt(c2.air.tOut, c2.air.wOut, p)];
  if (!(c1.cond > 0)) warn.push('w.dry.nowater');
  if (Math.abs(c2.m - R.phi * m) > 0.01 * m || Math.abs(Q1 + Pw - Q2 - Qout) > 0.01 * (Q1 + Pw)) warn.push('w.dry.bal');
  if (best.tc > 60) warn.push('w.dry.tchigh:' + best.tc.toFixed(1));
  return {
    ok: true, warn: [...warn, ...c1.warn.map(w => '1|' + wMap(w)), ...c2.warn.map(w => '2|' + wMap(w))], c1, c2, pts, water: c1.cond, Q1, Q2, dpAir: c1.air.dp + c2.air.dp,
    cyc: { tc: best.tc, m, P: Pw, t2: dis.T2 - K, COP: Q1 / Pw, SMER: c1.cond / (Pw / 1e3), Qout, pe, pc: F.pSat(best.tc + K, 1) },
  };

  /** coil 2 as a gas cooler above the critical pressure, gas state at its inlet given: evaporator (inlet h) -> gas
   *  cooler at φ × the evaporator flow -> its outlet h back to the evaporator, until h settles. No compressor. */
  function gasCooler(): DryerResult {
    if (F!.mix) return fail('err.mixgc');
    if (!(R.pgc! >= F!.pc * 1.005)) return fail('err.dry.gcp:' + (F!.pc / 1e5).toFixed(1));
    if (!(R.tgIn! > d.air.t + 1)) return fail('err.dry.tgin:' + d.air.t.toFixed(1));
    const A = F!.A;
    // first guess of the gas-cooler outlet: 5 K above the air leaving the evaporator at the high pressure
    let hGuess: number | undefined;
    type GcEv = { p: number; ok: boolean; err?: string; c1?: CoilResult; c2?: CoilResult; dis?: ReturnType<typeof discharge>; COP: number };
    const at = (pc: number): GcEv => {
      // the given gas at the gas-cooler inlet (h1 unused: no compressor)
      let dis: ReturnType<typeof discharge>;
      try { A.update(PAIR.PT, pc, R.tgIn! + K); dis = { h1: NaN, h2: A.hmass(), T2: R.tgIn! + K }; } catch (e) { return { p: pc, ok: false, err: 'err.calc:' + String((e as Error)?.message ?? e), COP: NaN }; }
      // one loop: evaporator at inlet h -> gas cooler at φ × its flow -> G = gas-cooler outlet h − h
      type Lp = { h: number; G: number; c1: CoilResult; c2?: CoilResult; err?: string };
      const loop = (h: number): Lp => {
        const c1 = evap(0, h);
        if (!c1.ok) return { h, G: NaN, c1, err: c1.err };
        const c2 = solveCoil({ geom: d.g2, air: second(c1), fluid: R.fluid, kind: 'gc', pIn: pc, tIn: dis.T2 - K, target: { by: 'm' }, m: R.phi * c1.m, ...common });
        if (!c2.ok) return { h, G: NaN, c1, c2, err: c2.err };
        if ((globalThis as any).DRYDBG) console.log('gc', (pc / 1e5).toFixed(1), h.toFixed(0), (c2.ref.hOut - h).toFixed(0), c1.m.toFixed(4));
        return { h, G: c2.ref.hOut - h, c1, c2 };
      };
      let h0: number = hGuess ?? NaN;
      if (!Number.isFinite(h0)) {
        const ca = evap(0, hl(Math.min(R.te + 15, F!.Tc - K - 2)));
        if (!ca.ok) return { p: pc, ok: false, err: ca.err, c1: ca, COP: NaN };
        A.update(PAIR.PT, pc, ca.air.tOut + 5 + K); h0 = A.hmass();
      }
      // root of G(h): plain steps h -> outlet h while G shrinks, secant once it shrinks steadily, regula falsi
      // (Illinois) inside a sign change. G growing step after step with no sign change: no balance exists (the
      // outlet runs away to the evaporator dew enthalpy) -> err.dry.gchot
      const tol = 5e-4 * (dis.h2 - h0);
      let a = loop(h0);
      if (a.err) return { p: pc, ok: false, err: a.err, c1: a.c1, c2: a.c2, COP: NaN };
      let b: Lp | undefined, lo: Lp | undefined, hi: Lp | undefined, side = 0, best = a;
      for (let k = 0; k < 40 && Math.abs(best.G) > tol; k++) {
        let hN: number, sec = false;
        if (lo && hi) {
          hN = lo.h + (hi.h - lo.h) * lo.G / (lo.G - hi.G);
        } else if (b && Math.sign(a.G) === Math.sign(b.G) && Math.abs(a.G) < Math.abs(b.G)) {
          // secant while |G| falls (a slow plain step near G' = 1 would crawl); limited to 50 plain steps
          hN = a.h - a.G * (a.h - b.h) / (a.G - b.G); sec = true;
          hN = a.G > 0 ? Math.min(hN, a.h + 50 * a.G) : Math.max(hN, a.h + 50 * a.G);
        } else hN = a.h + a.G;
        let e = loop(hN);
        // a secant step past the evaporator dew enthalpy: back off towards the last point
        for (let q = 0; q < 4 && sec && e.err === 'err.evin'; q++) { hN = a.h + (hN - a.h) / 4; e = loop(hN); }
        if (e.err) {
          if (e.err === 'err.evin' && !(lo && hi)) return { p: pc, ok: false, err: 'err.dry.gchot', c1: a.c1, COP: NaN };
          return { p: pc, ok: false, err: e.err, c1: e.c1, c2: e.c2, COP: NaN };
        }
        if (Math.abs(e.G) < Math.abs(best.G)) best = e;
        // a bracket: G > 0 below the root, G < 0 above it
        if (e.G > 0) { if (side === 1 && hi) hi = { ...hi, G: hi.G / 2 }; lo = e; side = 1; } else { if (side === -1 && lo) lo = { ...lo, G: lo.G / 2 }; hi = e; side = -1; }
        // G growing twice in a row with no sign change: no balance (the outlet runs away)
        if (!(lo && hi) && k >= 2 && b && e.G > 0 && e.G > a.G && a.G > b.G) return { p: pc, ok: false, err: 'err.dry.gchot', c1: e.c1, COP: NaN };
        b = a; a = e;
      }
      if (!(Math.abs(best.G) <= tol)) return { p: pc, ok: false, err: 'err.conv', c1: best.c1, COP: NaN };
      hGuess = best.h;
      const c1 = best.c1, c2 = best.c2!;
      return { p: pc, ok: true, c1, c2, dis, COP: Math.abs(c1.Q) / (c1.m * (dis.h2 - dis.h1)) };
    };
    const best = at(R.pgc!);
    if (!best.ok || !best.c1 || !best.c2 || !best.dis) return fail(best.err ?? 'err.conv', { c1: best.c1 });
    const { c1, c2, dis } = best, m = c1.m, Q1 = Math.abs(c1.Q), Q2 = Math.abs(c2.Q);
    const Qout = Math.max(0, m * (dis.h2 - c2.ref.hOut) - Q2);
    const pts = [pt(d.air.t, w0, p), pt(c1.air.tOut, c1.air.wOut, p), pt(c2.air.tOut, c2.air.wOut, p)];
    if (!(c1.cond > 0)) warn.push('w.dry.nowater');
    if (Math.abs(c1.ref.hIn - c2.ref.hOut) > 2e-3 * (dis.h2 - c2.ref.hOut) || Math.abs(c2.m - R.phi * m) > 0.01 * m) warn.push('w.dry.bal');
    return {
      ok: true, warn: [...warn, ...c1.warn.map(w => '1|' + wMap(w)), ...c2.warn.map(w => '2|' + wMap(w))], c1, c2, pts, water: c1.cond, Q1, Q2, dpAir: c1.air.dp + c2.air.dp,
      cyc: { tc: NaN, m, P: NaN, t2: R.tgIn!, COP: NaN, SMER: NaN, Qout, pe, pc: best.p, tGc: c2.ref.tOut },
    };
  }
}
