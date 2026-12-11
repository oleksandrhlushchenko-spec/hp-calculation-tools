// Air dryer: two air coils in series on one air stream.
//  ref   - evaporator (coil 1: te, superheat, liquid t before the valve; its flow found for the superheat) then a
//          condenser or gas cooler (coil 2) with its own duty: condensing t (or gas-cooler pressure), gas inlet t and
//          its own refrigerant flow. The two coils are rated on their own (no compressor, no cycle balance): the
//          app sizes heat exchangers only.
//  water - liquid cooler (coil 1, cold liquid) then liquid heater (coil 2, warm liquid); the heater flow given, or
//          found for the air outlet temperature.
import { solveCoil, type CoilInput, type CoilResult } from './coil';
import type { CoilGeom } from './geom';
import { getFluid, type FluidSpec } from './fluid';
import * as AIR from './air';

const wMap = (w: string) => (w === 'w.frost' ? 'w.dry.frost' : w);
export interface DryerInput {
  mode: 'ref' | 'water';
  air: CoilInput['air'];
  g1: CoilGeom; g2: CoilGeom;
  /** circuiting of coil 1 and coil 2 (interlaced groups of w rows, 0 = by rows) */
  arrangement: 'counter' | 'parallel'; weave?: number; weave2?: number; nseg?: number; kAir?: number; kRef?: number; evapCorr?: CoilInput['evapCorr']; condCorr?: CoilInput['condCorr'];
  /** coil 1: te (dew at the outlet), superheat, liquid t before the valve (°C); coil 2: condenser (condensing t at
   *  the inlet, dew) or gas cooler (pressure, Pa), gas inlet t (°C), refrigerant flow (kg/s) */
  ref?: { fluid: FluidSpec; te: number; sh: number; tLiq: number; hx?: 'cond' | 'gc'; tc?: number; pgc?: number; tgIn: number; m2: number };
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
  /** refrigerant sides: evaporator flow and pressure; coil 2 flow, inlet pressure, outlet t, subcooling (NaN when the
   *  outlet is not liquid), outlet quality (NaN when single-phase) */
  cyc?: { m: number; pe: number; m2: number; p2: number; tIn2: number; tOut2: number; sc2: number; x2: number; gc: boolean };
  heat?: { m: number; tOut: number };
}

const K = 273.15;
const pt = (t: number, w: number, p: number): AirPt => ({ t, w, rh: AIR.rhOf(t, w, p), h: AIR.hOf(t, w), tDew: AIR.tDew(w, p) });

export function solveDryer(d: DryerInput): DryerResult {
  const warn: string[] = [];
  const p = d.air.p ?? AIR.P_ATM, w0 = AIR.wOf(d.air.t, d.air.rh, p);
  const fail = (err: string, extra: Partial<DryerResult> = {}): DryerResult => ({ ok: false, err, warn, pts: [], water: 0, Q1: 0, Q2: 0, dpAir: 0, ...extra });
  const common = { arrangement: d.arrangement, nseg: d.nseg, kAir: d.kAir, kRef: d.kRef, evapCorr: d.evapCorr, condCorr: d.condCorr };
  const c1o = { ...common, weave: d.weave }, c2o = { ...common, weave: d.weave2 };
  const second = (c1: CoilResult): CoilInput['air'] => ({ t: c1.air.tOut, rh: c1.air.rhOut, V: d.air.V * AIR.vOf(c1.air.tOut, c1.air.wOut, p) / AIR.vOf(d.air.t, w0, p), p });
  if (d.mode === 'water') {
    const W = d.water!;
    // the cooler must be colder than the air, the heater warmer than the cooled air
    if (!(W.cool.tIn < d.air.t - 0.1)) return fail('err.dry.cwarm:' + d.air.t.toFixed(1));
    const c1 = solveCoil({ geom: d.g1, air: d.air, fluid: W.cool.fluid, kind: 'liq', pIn: W.cool.pIn, tIn: W.cool.tIn, target: { by: 'm' }, m: W.cool.m, ...c1o });
    if (!c1.ok) return fail(c1.err!, { c1 });
    if (!(c1.cond > 0)) warn.push('w.dry.nowater');
    const a2 = second(c1);
    const heat = (m: number) => solveCoil({ geom: d.g2, air: a2, fluid: W.heat.fluid, kind: 'liq', pIn: W.heat.pIn, tIn: W.heat.tIn, target: { by: 'm' }, m, ...c2o });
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
  // refrigerant: two coils, each with its own duty
  const R = d.ref!;
  let F;
  try { F = getFluid(R.fluid); } catch { return fail('err.fluid'); }
  if (!(R.te < d.air.t - 1)) return fail('err.dry.te');
  const gc = R.hx === 'gc';
  if (gc) {
    if (F.mix) return fail('err.mixgc');
    if (!(R.pgc! >= F.pc * 1.005)) return fail('err.dry.gcp:' + (F.pc / 1e5).toFixed(1));
  }
  if (!(R.m2 > 0)) return fail('err.m');
  const c1 = solveCoil({ geom: d.g1, air: d.air, fluid: R.fluid, kind: 'evap', te: R.te, tLiq: R.tLiq, target: { by: 'sh', v: R.sh }, ...c1o });
  if (!c1.ok) return fail(c1.err!, { c1 });
  const a2 = second(c1);
  if (!(R.tgIn > a2.t + 0.1)) return fail('err.dry.tgin:' + a2.t.toFixed(1), { c1 });
  const c2 = gc
    ? solveCoil({ geom: d.g2, air: a2, fluid: R.fluid, kind: 'gc', pIn: R.pgc!, tIn: R.tgIn, target: { by: 'm' }, m: R.m2, ...c2o })
    : solveCoil({ geom: d.g2, air: a2, fluid: R.fluid, kind: 'cond', tc: R.tc!, tIn: R.tgIn, target: { by: 'm' }, m: R.m2, ...c2o });
  if (!c2.ok) return fail(c2.err!, { c1, c2 });
  const pts = [pt(d.air.t, w0, p), pt(c1.air.tOut, c1.air.wOut, p), pt(c2.air.tOut, c2.air.wOut, p)];
  if (!(c1.cond > 0)) warn.push('w.dry.nowater');
  const x2 = c2.ref.xOut;
  if (!gc && x2 > 0 && x2 < 1) warn.push('w.dry.x2:' + x2.toFixed(2));
  return {
    ok: true, warn: [...warn, ...c1.warn.map(w => '1|' + wMap(w)), ...c2.warn.map(w => '2|' + wMap(w))], c1, c2, pts, water: c1.cond + c2.cond, Q1: Math.abs(c1.Q), Q2: Math.abs(c2.Q), dpAir: c1.air.dp + c2.air.dp,
    cyc: { m: c1.m, pe: c1.ref.pOut, m2: c2.m, p2: c2.ref.pIn, tIn2: R.tgIn, tOut2: c2.ref.tOut, sc2: c2.ref.sc, x2: x2 > 0 && x2 < 1 ? x2 : NaN, gc },
  };
}
