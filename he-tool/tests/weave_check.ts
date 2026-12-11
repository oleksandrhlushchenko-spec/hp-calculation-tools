// Checks of the interlaced (cross-counterflow) circuiting: tube order, balance, frost spread over the rows
import { loadCP } from './node_cp';
import { solveCoil, circuitOrder, type CoilInput } from '../src/core/coil';
import { solveFrost, type FrostInput } from '../src/core/frost';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const geom = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 4e-3, tf: 0.12e-3, fin: 'plain' as const, kFin: 210, kTube: 390, Nc: 8 };
const o2 = circuitOrder(geom, 'counter', 2), o0 = circuitOrder(geom, 'counter', 0);
ok('interlaced order: zigzag through rows 4–3, then 2–1, every tube once', o2.map(([r]) => r).join('') === '323232101010' && new Set(o2.map(([r, p]) => r + ':' + p)).size === 12, o2.map(([r, p]) => `${r + 1}.${p + 1}`).join(' '));
ok('weave 0 = by rows', JSON.stringify(circuitOrder(geom, 'counter')) === JSON.stringify(o0) && o0.map(([r]) => r).join('') === '333222111000', o0.map(([r]) => r + 1).join(''));
ok('weave = Nr: each height step crosses all rows', circuitOrder(geom, 'counter', 4).map(([r]) => r).join('') === '321032103210', '');
const ev: CoilInput = { geom, air: { t: 2, rh: 0.85, V: 4000 }, fluid: { name: 'Propane' }, kind: 'evap', te: -8, tLiq: 30, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 6 };
const r0 = solveCoil(ev), r2 = solveCoil({ ...ev, weave: 2 });
const qa = r2.air.mDry * (r2.air.hIn - r2.air.hOut), qr = r2.m * (r2.ref.hOut - r2.ref.hIn) - (r2.Qfus ?? 0);
ok('interlaced: refrigerant = air side', r2.ok && Math.abs(qa - qr) < 0.003 * qr, `${(qr / 1e3).toFixed(3)} / ${(qa / 1e3).toFixed(3)} kW`);
const spread = (r: typeof r0) => { const d = r.frostRows!.map(f => f.dm); return Math.max(...d) / Math.min(...d); };
ok('interlaced: frost rate more even over the rows, duty within 1 %', spread(r2) < spread(r0) && Math.abs(r2.Q / r0.Q - 1) < 0.01, `max/min ${spread(r0).toFixed(2)} → ${spread(r2).toFixed(2)}, Q ${(r0.Q / 1e3).toFixed(2)} / ${(r2.Q / 1e3).toFixed(2)} kW`);
const base: FrostInput = { coil: ev, hours: 12, dtMin: 15, fanP0: 0, stopQ: 0.75, stopBlock: 0.5, rhoF: 0,
  def: { method: 'el', tEnd: 10, tMin: 20, eta: 0.45, cFin: 900, cTube: 385, nHeat: 8, lHeat: 2, dHeat: 8.5e-3, gly: { fluid: { name: 'MPG', incomp: true, frac: 0.35 }, tIn: 25, nTubes: 8, nCirc: 2, Di: 8.82e-3, L: 1, p: 3e5 } } };
const f0 = solveFrost(base), f2 = solveFrost({ ...base, coil: { ...ev, weave: 2 } });
ok('interlaced: longer to the gap limit, more frost per cycle', f0.ok && f2.ok && f2.tStop > f0.tStop && f2.def.M > f0.def.M, `${f0.tStop.toFixed(2)} → ${f2.tStop.toFixed(2)} h, ${f0.def.M.toFixed(2)} → ${f2.def.M.toFixed(2)} kg`);
if (fails) { console.log(fails + ' interlaced check(s) failed'); process.exit(1); }
console.log('interlaced checks passed');
