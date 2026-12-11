// The duties handed to the HE Calculation tool ("Size in HE"): kinds, states and the water / air side of each heat
// exchanger agree with the cycle
import { loadCP } from './node_cp';
import { compute } from '../src/core/engine';
import { DEFAULTS, type Inputs } from '../src/core/cycle';
import type { HeDuty, HeNo } from '../src/core/heduty';
await loadCP();
let fails = 0;
const ok = (name: string, c: boolean, info = '') => { console.log((c ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!c) fails++; };
const run = (c: Partial<Inputs>) => compute({ ...DEFAULTS, ...c } as Inputs);
const isD = (x: HeDuty | HeNo): x is HeDuty => !('no' in x);
{
  const o = run({}), [gc, ev] = o.he, r = o.s.r;
  ok('single: gas cooler and evaporator', isD(gc) && gc.kind === 'gc' && isD(ev) && ev.kind === 'evap');
  if (isD(gc) && isD(ev)) {
    ok('gas cooler: Q, flow, states of points 2 and 3', Math.abs(gc.Q - r.Qh) < 1 && Math.abs(gc.m - r.circuits[0].m) < 1e-9 && gc.tIn === r.circuits[0].pts['2'].T && gc.tOut === r.circuits[0].pts['3'].T);
    ok('gas cooler: water 70 -> 130, flow of the cycle', gc.sec!.medium === 'water' && Math.abs(gc.sec!.tIn - 70) < 1e-6 && Math.abs(gc.sec!.tOut - 130) < 1e-6 && Math.abs(gc.sec!.m / r.mw - 1) < 1e-6 && gc.sec!.p! >= 4e5, `p ${gc.sec!.p}`);
    ok('evaporator: dew te, quality, superheat', Math.abs(ev.te! - 20) < 0.01 && ev.xIn! > 0 && ev.xIn! < 1 && Math.abs(ev.sh! - 10) < 0.01 && Math.abs(ev.sec!.m / r.ms - 1) < 1e-6, `te ${ev.te} x ${ev.xIn}`);
  }
}
{
  const o = run({ ihx: 'on', srcM: 'air', Tsi: 10 }), ev = o.he[1];
  ok('IHX: not for HE', o.he.some((x, k) => o.s.r.hx[k].key === 'IHX' && !isD(x) && x.no === 'he.no.ihx'));
  ok('air source: inlet RH and volume of the cycle', isD(ev) && ev.sec!.medium === 'air' && Math.abs(ev.sec!.rh! - 0.8) < 1e-6 && Math.abs(ev.sec!.V / o.s.r.air!.V - 1) < 1e-6);
}
{
  const o = run({ fluid: { ids: ['R600'], w: [1] }, Twi: 50, Two: 90 }), gc = o.he[0];
  ok('subcritical: condenser with dew tc and subcooling', isD(gc) && gc.kind === 'cond' && gc.tc! > gc.tOut && Math.abs(gc.sc! - (gc.tb! - gc.tOut)) < 1e-9 && gc.fluid.names[0] === 'n-Butane');
}
{
  const o = run({ cyc: 'cascade', fluidL: { ids: ['R290'], w: [1] }, fluid: { ids: ['R600'], w: [1] }, Twi: 90, Two: 150 });
  const k = o.s.r.hx.findIndex(x => x.key === 'CAS'), c = o.he[k];
  ok('cascade exchanger: R290 condenses, R600 evaporates', isD(c) && c.kind === 'casc' && c.casc!.fluid.names[0] === 'n-Butane' && Math.abs(c.Q - o.s.r.hx[k].Q) < 1e-6);
}
{
  const o = run({ fluid: { ids: ['R290', 'R601'], w: [0.8, 0.2] } }), ev = o.he[1];
  ok('mixture: CoolProp names and mass fractions', isD(ev) && ev.fluid.names.join('&') === 'Propane&n-Pentane' && Math.abs(ev.fluid.w[0] - 0.8) < 1e-9);
}
console.log(fails ? `${fails} FAILED` : 'all ok');
if (fails) process.exit(1);
