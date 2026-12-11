// Binary mixtures: energy balance, targets on dew/bubble, glide visible in the profile, glide corrections lower h
import { loadCP } from './node_cp';
import { solvePlate, type PlateInput, type PlateGeom } from '../src/core/plate';
import { solveCoil, type CoilInput } from '../src/core/coil';
import { getFluid } from '../src/core/fluid';
import { cp, PAIR } from '../src/core/cp';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const g = (N: number): PlateGeom => ({ N, L: 0.25, W: 0.076, b: 2.0e-3, lam: 7e-3, beta: 60, t: 0.3e-3, kPlate: 16, Dp: 16e-3 });
const water = { name: 'Water' };
const mixA = { name: 'Propane&IsoButane', mix: { ids: ['Propane', 'IsoButane'], w: [0.5, 0.5] } };
const r454c = { name: 'R32&R1234yf', mix: { ids: ['R32', 'R1234yf'], w: [0.215, 0.785] } };
const cases: [string, PlateInput][] = [
  ['plate evap R290/R600a 50/50', { geom: g(40), kind: 'evap', fluid: mixA, te: 2, tLiq: 35, target: { by: 'sh', v: 5 }, sec: { fluid: water, tIn: 15, V: 1.71 }, arrangement: 'counter' }],
  ['plate cond R290/R600a 50/50', { geom: g(60), kind: 'cond', fluid: mixA, tc: 50, tIn: 75, target: { by: 'sc', v: 3 }, sec: { fluid: water, tIn: 30, V: 2.0 }, arrangement: 'counter' }],
  ['plate evap R454C', { geom: g(40), kind: 'evap', fluid: r454c, te: -5, tLiq: 30, target: { by: 'sh', v: 5 }, sec: { fluid: { name: 'MPG', incomp: true, frac: 0.35 }, tIn: 5, V: 2 }, arrangement: 'counter' }],
];
for (const [n, c] of cases) {
  const t0 = performance.now(); const r = solvePlate(c); const ms = performance.now() - t0;
  if (!r.ok) { ok(n, false, String(r.err)); continue; }
  const S = getFluid(c.sec.fluid);
  const hb = (T: number) => S.hPT(c.sec.p ?? 3e5, T + 273.15);
  const qA = r.m * (r.ref.hIn - r.ref.hOut), qB = r.sec.m * (hb(r.sec.tOut) - hb(r.sec.tIn));
  ok(n + ' balance', rel(qA, qB) < 0.01, `A ${(qA / 1e3).toFixed(3)} kW, B ${(qB / 1e3).toFixed(3)} kW, ${ms.toFixed(0)} ms, ${r.marches} passes, U ${r.U.toFixed(0)}`);
  const sh = (r.ref as any).sh, sc = (r.ref as any).sc;
  ok(n + ' target', Math.abs((c.target as any).v - (c.kind === 'evap' ? sh : sc)) < 0.05, `${(c.kind === 'evap' ? sh : sc)?.toFixed(3)}; tSat in/out ${r.ref.tSatIn?.toFixed(2)} / ${r.ref.tSatOut?.toFixed(2)}`);
  const tp = r.profile.filter(p => p.x > 0.05 && p.x < 0.95).map(p => p.TA);
  ok(n + ' glide in profile', Math.max(...tp) - Math.min(...tp) > 0.5, `TA two-phase ${Math.min(...tp).toFixed(2)} … ${Math.max(...tp).toFixed(2)} °C`);
}
// coil
const geom = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc: 8 };
const ev: CoilInput = { geom, air: { t: 27, rh: 0.5, V: 4000 }, fluid: mixA, kind: 'evap', te: 5, tLiq: 40, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 6 };
for (const [n, c] of [
  ['coil evap R290/R600a', ev],
  ['coil cond R290/R600a', { ...ev, kind: 'cond', tc: 45, tIn: 75, air: { t: 32, rh: 0.4, V: 6000 }, target: { by: 'sc', v: 3 }, geom: { ...geom, Nc: 6 } }],
] as [string, CoilInput][]) {
  const t0 = performance.now(); const r = solveCoil(c); const ms = performance.now() - t0;
  if (!r.ok) { ok(n, false, String(r.err)); continue; }
  const qa = r.air.mDry * (r.air.hIn - r.air.hOut), qr = r.m * (r.ref.hOut - r.ref.hIn) - (r.Qfus ?? 0);
  ok(n + ' balance', rel(qa, qr) < 0.005, `air ${(qa / 1e3).toFixed(3)} kW, tube ${(qr / 1e3).toFixed(3)} kW, ${ms.toFixed(0)} ms`);
  const v = c.target.by === 'sh' ? r.ref.sh : r.ref.sc;
  ok(n + ' target', Math.abs(v - (c.target as any).v) < 0.1, `${v.toFixed(3)}; tSat ${r.ref.tSatIn.toFixed(2)} / ${r.ref.tSatOut.toFixed(2)}`);
}

// audit 0.1.5 K4: every caught CoolProp exception used to leave ~1 kB on the 64 kB wasm stack (after ~55 the module
// broke: "memory access out of bounds"); blends whose bubble flashes fail in a band (R407C/F 24–31 bar) are bridged
{
  const P = cp().factory('HEOS', 'Propane'); let bad = '';
  for (let i = 0; i < 300 && !bad; i++) { try { P.update(PAIR.PQ, 1e9, 0); } catch (e) { const m = String((e as Error).message); if (/memory|Abort|null function/.test(m)) bad = i + ': ' + m; } }
  try { P.update(PAIR.PT, 1e5, 300); } catch (e) { bad = bad || String(e); }
  ok('300 failed flashes keep CoolProp sound', !bad, bad || 'ok');
  const gk = { N: 40, L: 0.25, W: 0.077, b: 1.7e-3, lam: 7e-3, beta: 60, t: 0.3e-3, kPlate: 16, Dp: 0.016 };
  for (const [n, ids, w] of [['R407C', ['R32', 'R125', 'R134a'], [0.23, 0.25, 0.52]], ['R407F', ['R32', 'R125', 'R134a'], [0.3, 0.3, 0.4]], ['R410A', ['R32', 'R125'], [0.5, 0.5]]] as [string, string[], number[]][]) {
    const out: string[] = []; let good = true;
    for (const tc of [45, 55, 60]) {
      const r = solvePlate({ geom: gk, kind: 'cond', fluid: { name: ids.join('&'), mix: { ids, w } }, tc, tIn: tc + 30, target: { by: 'sc', v: 3 }, sec: { fluid: water, tIn: tc - 15, V: 1.5 }, arrangement: 'counter' } as PlateInput);
      good = good && r.ok; out.push(tc + ': ' + (r.ok ? (r.Q / 1e3).toFixed(1) : r.err));
    }
    ok(n + ' condenser 45–60 °C', good, out.join(' | '));
  }
}
console.log(fails ? fails + ' FAILED' : 'all passed');
if (fails) process.exit(1);
