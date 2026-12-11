// Checks of the coil model: energy balance, segment-count convergence, limits, and the published example results of
// python-hvac (T. Christiaens, MIT licence; notebooks ex02_air_evaporator and ex03_air_condenser).
import { loadCP } from './node_cp';
import { solveCoil, type CoilInput } from '../src/core/coil';
import * as AIR from '../src/core/air';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

// psychrometrics against ASHRAE table values (101.325 kPa): 25 °C saturated W = 0.020170; h(25 °C, sat) = 76.4 kJ/kg
ok('W sat 25 °C', rel(AIR.wSat(25), 0.02017) < 0.01, AIR.wSat(25).toFixed(5));
ok('h sat 25 °C', rel(AIR.hSat(25) / 1e3, 76.44) < 0.01, (AIR.hSat(25) / 1e3).toFixed(2));
ok('dew of 25 °C 50 %', Math.abs(AIR.tDew(AIR.wOf(25, 0.5)) - 13.86) < 0.15, AIR.tDew(AIR.wOf(25, 0.5)).toFixed(2));

const geom = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc: 8 };
const ev: CoilInput = { geom, air: { t: 27, rh: 0.5, V: 4000 }, fluid: { name: 'Propane' }, kind: 'evap', te: 5, tLiq: 40, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 6 };
const cases: [string, CoilInput][] = [
  ['evap R290', ev],
  ['cond R290', { ...ev, kind: 'cond', tc: 45, tIn: 75, air: { t: 32, rh: 0.4, V: 6000 }, target: { by: 'sc', v: 3 }, geom: { ...geom, Nc: 6 } }],
  ['gc R290 50 bar', { ...ev, kind: 'gc', pIn: 50e5, tIn: 110, air: { t: 25, rh: 0.4, V: 5000 }, target: { by: 'tout', v: 35 }, geom: { ...geom, Nc: 4, Nr: 3, fin: 'plain', Fp: 2.5e-3 } }],
  ['gc R744 90 bar', { ...ev, fluid: { name: 'CarbonDioxide' }, kind: 'gc', pIn: 90e5, tIn: 110, air: { t: 25, rh: 0.4, V: 5000 }, target: { by: 'm' }, m: 0.1, geom: { ...geom, Nc: 6, fin: 'plain', Fp: 2.5e-3 } }],
  ['glycol coil', { ...ev, fluid: { name: 'MEG', incomp: true, frac: 0.3 }, kind: 'liq', pIn: 3e5, tIn: 7, target: { by: 'm' }, m: 0.4 }],
  ['wavy evap R134a', { ...ev, fluid: { name: 'R134a' }, geom: { ...geom, fin: 'wavy', Pd: 1.18e-3, Xf: 3.18e-3 } }],
];
for (const [n, c] of cases) {
  const t0 = performance.now(); const r = solveCoil(c); const ms = performance.now() - t0;
  if (!r.ok) { ok(n, false, String(r.err)); continue; }
  const qa = r.air.mDry * (r.air.hIn - r.air.hOut), qr = r.m * (r.ref.hOut - r.ref.hIn) - (r.Qfus ?? 0);
  // the condensate leaves as water: its enthalpy is not in the air balance (≤ 0.3 % here)
  ok(n + ' energy balance', rel(qa, qr) < 0.005, `air ${(qa / 1e3).toFixed(3)} kW, tube ${(qr / 1e3).toFixed(3)} kW, ${ms.toFixed(0)} ms`);
  if (c.target.by !== 'm') {
    const v = c.target.by === 'sh' ? r.ref.sh : c.target.by === 'sc' ? r.ref.sc : r.ref.tOut;
    ok(n + ' target', Math.abs(v - c.target.v) < 0.1, `${v.toFixed(3)} vs ${c.target.v}`);
  }
}
// convergence with the number of segments
{
  const q = [3, 6, 12].map(ns => solveCoil({ ...ev, target: { by: 'm' }, m: 0.11, nseg: ns }).Q);
  ok('segments 6 vs 12', rel(q[1], q[2]) < 0.01, q.map(v => (v / 1e3).toFixed(3)).join(' / '));
}
// python-hvac examples (lumped zones; circuits = tubes of the first row; collar = outer diameter; no tube-side Δp)
{
  const tf = 0.3302e-3;
  const g0 = { Do: 10.2e-3 - 2 * tf, tw: (10.2e-3 - 2 * tf - 8.422e-3) / 2, Pt: 25.4e-3, Pl: 22e-3, Fp: 3.175e-3, tf, fin: 'plain' as const, kFin: 237, kTube: 390 };
  {
    const sc = 13 / (0.334 / 0.0254), mDry = 2694.293 / (1 + AIR.wOf(35, 0.3));
    const r = solveCoil({ geom: { ...g0, Nt: 13, Nr: 5, L: 1.003, Nc: 13 }, air: { t: 35, rh: 0.3, V: mDry * AIR.vOf(35, AIR.wOf(35, 0.3)) * sc }, fluid: { name: 'R134a' }, kind: 'cond', tc: 50, tIn: 80.1, m: 0.142631 / 3.6 * sc, target: { by: 'm' }, arrangement: 'counter', nseg: 8 });
    ok('python-hvac condenser Q', rel(-r.Q / sc, 7635) < 0.05, `${(-r.Q / sc / 1e3).toFixed(3)} kW vs 7.635`);
    ok('python-hvac condenser air out', Math.abs(r.air.tOut - 44.9) < 0.5, `${r.air.tOut.toFixed(2)} °C vs 44.9`);
    ok('python-hvac condenser air dp', rel(r.air.dp, 39.54) < 0.05, `${r.air.dp.toFixed(1)} Pa vs 39.5`);
  }
  {
    const sc = 10 / (0.244 / 0.0254), mDry = 1500 / (1 + AIR.wOf(24, 0.5));
    const base: CoilInput = { geom: { ...g0, Nt: 10, Nr: 6, L: 0.731, Nc: 10 }, air: { t: 24, rh: 0.5, V: mDry * AIR.vOf(24, AIR.wOf(24, 0.5)) * sc }, fluid: { name: 'R134a' }, kind: 'evap', te: 10, tLiq: 45, target: { by: 'm' }, m: 0.142096 / 3.6 * sc, arrangement: 'counter', nseg: 8 };
    const r = solveCoil(base);
    ok('python-hvac evaporator air dp', rel(r.air.dp, 46) < 0.05, `${r.air.dp.toFixed(1)} Pa vs 46`);
    // their evaporator result corresponds to a negligible in-tube resistance in the boiling zone
    const r2 = solveCoil({ ...base, kRef: 100 });
    ok('python-hvac evaporator Q (in-tube resistance off)', rel(r2.Q / sc, 5915) < 0.03, `${(r2.Q / sc / 1e3).toFixed(3)} kW vs 5.915; with in-tube resistance ${(r.Q / sc / 1e3).toFixed(3)}`);
    ok('python-hvac evaporator air out', Math.abs(r2.air.tOut - 13.1) < 0.5 && Math.abs(r2.air.wOut * 1e3 - 8.128) < 0.15, `${r2.air.tOut.toFixed(2)} °C, ${(r2.air.wOut * 1e3).toFixed(3)} g/kg vs 13.1, 8.128`);
  }
}

// audit 0.1.5 K5/K7: a long circuit at low pressure (8 rows): the inlet pressure converges (secant), the balance holds
// at any flow, and the superheat target is found (it used to stop at the first flow that failed)
{
  const g8 = { ...geom, Nr: 8 };
  for (const m of [0.13, 0.2]) {
    const r = solveCoil({ ...ev, geom: g8, target: { by: 'm' }, m });
    const qa = r.ok ? r.air.mDry * (r.air.hIn - r.air.hOut) : NaN;
    ok('8 rows m=' + m + ' converged, balanced', r.ok && rel(Math.abs(qa), Math.abs(r.Q)) < 0.005 && Math.abs(r.ref.tSatOut - 5) < 0.05, r.ok ? `air ${(qa / 1e3).toFixed(2)} tube ${(r.Q / 1e3).toFixed(2)} kW, tSat out ${r.ref.tSatOut.toFixed(2)}` : String(r.err));
  }
  const r = solveCoil({ ...ev, geom: g8 });
  ok('8 rows sh 5 found', r.ok && Math.abs(r.ref.sh - 5) < 0.1, r.ok ? 'sh ' + r.ref.sh.toFixed(2) + ', ' + (r.m * 3600).toFixed(0) + ' kg/h' : String(r.err));
}
console.log(fails ? `${fails} FAILED` : 'all passed');
if (fails) process.exit(1);
