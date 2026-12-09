// Checks of the plate model: energy balance of both sides, segment convergence, targets, both arrangements
import { loadCP } from './node_cp';
import { solvePlate, type PlateInput, type PlateGeom } from '../src/core/plate';
import { getFluid } from '../src/core/fluid';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const g = (N: number): PlateGeom => ({ N, L: 0.25, W: 0.076, b: 2.0e-3, lam: 7e-3, beta: 60, t: 0.3e-3, kPlate: 16, Dp: 16e-3 });
const water = { name: 'Water' };
const meg = { name: 'MEG', incomp: true, frac: 0.3 };
const cases: [string, PlateInput][] = [
  ['evap R290', { geom: g(40), kind: 'evap', fluid: { name: 'Propane' }, te: 2, tLiq: 40, target: { by: 'sh', v: 5 }, sec: { fluid: water, tIn: 12, V: 1.71 }, arrangement: 'counter' }],
  ['evap R290 MEG parallel', { geom: g(40), kind: 'evap', fluid: { name: 'Propane' }, te: -10, tLiq: 35, target: { by: 'sh', v: 4 }, sec: { fluid: meg, tIn: -2, V: 2 }, arrangement: 'parallel' }],
  ['evap R290 Tyfoxit 1.20', { geom: g(40), kind: 'evap', fluid: { name: 'Propane' }, te: -28, tLiq: 30, target: { by: 'sh', v: 4 }, sec: { fluid: { name: 'TY20', incomp: true }, tIn: -18, V: 2 }, arrangement: 'counter' }],
  ['evap R290 Freezium 40', { geom: g(40), kind: 'evap', fluid: { name: 'Propane' }, te: -30, tLiq: 30, target: { by: 'sh', v: 4 }, sec: { fluid: { name: 'FRE', incomp: true, frac: 0.4 }, tIn: -20, V: 2 }, arrangement: 'counter' }],
  ['cond R134a', { geom: g(60), kind: 'cond', fluid: { name: 'R134a' }, tc: 50, tIn: 85, target: { by: 'sc', v: 3 }, sec: { fluid: water, tIn: 40, V: 2.61 }, arrangement: 'counter' }],
  ['gc R744 90 bar', { geom: g(40), kind: 'gc', fluid: { name: 'CarbonDioxide' }, pIn: 90e5, tIn: 110, target: { by: 'tout', v: 35 }, sec: { fluid: water, tIn: 30, V: 0.5 }, arrangement: 'counter' }],
  ['gc R290 50 bar', { geom: g(40), kind: 'gc', fluid: { name: 'Propane' }, pIn: 50e5, tIn: 120, target: { by: 'tout', v: 75 }, sec: { fluid: water, tIn: 70, V: 0.6 }, arrangement: 'counter' }],
  ['water/water', { geom: g(30), kind: 'liq', fluid: water, pIn: 3e5, tIn: 60, target: { by: 'm' }, m: 0.24, sec: { fluid: water, tIn: 30, V: 0.87 }, arrangement: 'counter' }],
];
{ // brine below its freezing point must be refused with the range
  const r = solvePlate({ geom: g(40), kind: 'evap', fluid: { name: 'Propane' }, te: -30, tLiq: 30, target: { by: 'sh', v: 4 }, sec: { fluid: { name: 'TY10', incomp: true }, tIn: -15, V: 2 }, arrangement: 'counter' });
  ok('Tyfoxit 1.10 at -15 refused', !r.ok && String(r.err).startsWith('err.secT:-10.0'), String(r.err));
}
for (const [n, c] of cases) {
  const t0 = performance.now(); const r = solvePlate(c); const ms = performance.now() - t0;
  if (!r.ok) { ok(n, false, String(r.err)); continue; }
  const S = getFluid(c.sec.fluid);
  const hb = (T: number) => S.hPT(c.sec.p ?? 3e5, T + 273.15);
  const qA = r.m * (r.ref.hIn - r.ref.hOut), qB = r.sec.m * (hb(r.sec.tOut) - hb(r.sec.tIn));
  ok(n + ' balance', rel(qA, qB) < 0.01, `A ${(qA / 1e3).toFixed(3)} kW, B ${(qB / 1e3).toFixed(3)} kW, ${ms.toFixed(0)} ms, ${r.marches} passes`);
  if (c.target.by !== 'm') {
    const v = c.target.by === 'sh' ? r.ref.sh : c.target.by === 'sc' ? r.ref.sc : r.ref.tOut;
    ok(n + ' target', Math.abs(v - c.target.v) < 0.1, `${v.toFixed(3)} vs ${c.target.v}`);
  }
}
{
  const base = { ...cases[0][1], target: { by: 'm' as const }, m: 0.03 };
  const q = [20, 40, 80, 160].map(n => solvePlate({ ...base, nseg: n }).Q);
  ok('segments 40 vs 160', rel(q[1], q[3]) < 0.01, q.map(v => (v / 1e3).toFixed(3)).join(' / '));
  const c = { ...cases.find(x => x[0] === 'cond R134a')![1], target: { by: 'm' as const }, m: 0.08 };
  const q2 = [20, 40, 80, 160].map(n => solvePlate({ ...c, nseg: n }).Q);
  ok('cond segments 40 vs 160', rel(q2[1], q2[3]) < 0.01, q2.map(v => (v / 1e3).toFixed(3)).join(' / '));
}
{
  // water/water against the ε-NTU of a counterflow exchanger with the mean U of the model
  const c = cases.find(x => x[0] === 'water/water')![1], r = solvePlate(c);
  const W = getFluid(water), cpA = W.propsPT(3e5, (60 + 273.15 + r.ref.tOut + 273.15) / 2).cp, cpB = W.propsPT(3e5, (30 + r.sec.tOut) / 2 + 273.15).cp;
  const CA = r.m * cpA, CB = r.sec.m * cpB, Cmin = Math.min(CA, CB), Cr = Cmin / Math.max(CA, CB), NTU = r.UA / Cmin;
  const eps = (1 - Math.exp(-NTU * (1 - Cr))) / (1 - Cr * Math.exp(-NTU * (1 - Cr)));
  const Qe = eps * Cmin * 30;
  ok('water/water vs ε-NTU', rel(r.Q, Qe) < 0.01, `${(r.Q / 1e3).toFixed(3)} vs ${(Qe / 1e3).toFixed(3)} kW`);
}

// audit 0.1.5 K6: side B at its freezing point used to end the shooting at the limit and return a wrong "ok"
for (const [n, te, sec] of [['MEG 30 % in at −14 °C, te −25', -25, { fluid: meg, tIn: -14, V: 2 }], ['water in at 1 °C, te −5', -5, { fluid: water, tIn: 1, V: 2 }]] as [string, number, PlateInput['sec']][]) {
  const r = solvePlate({ geom: g(40), kind: 'evap', fluid: { name: 'R134a' }, te, tLiq: 35, target: { by: 'sh', v: 4 }, sec, arrangement: 'counter' });
  ok(n + ': freezing is an error', !r.ok && String(r.err).startsWith('err.pl.secFreeze'), r.ok ? 'ok, sh ' + r.ref.sh.toFixed(2) + ', B out ' + r.sec.tOut.toFixed(2) : String(r.err));
}
console.log(fails ? `${fails} FAILED` : 'all passed');
if (fails) process.exit(1);
