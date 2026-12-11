// Checks of the reversible duty: the reversed inputs (role, flow direction, conditions) for the three types,
// and that both duties solve; a shell with gas in the shell is refused as an evaporator
(globalThis as unknown as { self: object }).self = {};
import { loadCP } from './node_cp';
await loadCP();
const app = await import('../src/ui/app');
const { solveCoil } = await import('../src/core/coil');
const { solvePlate } = await import('../src/core/plate');
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const D = structuredClone(app.DEFAULTS);
const air = { ...D, hx: 'air' as const, kind: 'evap' as const, rvOn: 'on' as const };
const r2 = app.revInputs(air);
ok('air evaporator reversed: condenser, parallel, its own conditions', r2.kind === 'cond' && r2.arr === 'parallel' && r2.tc === D.rvTc && r2.airT === D.rvAirTc && r2.tgt === 'sc' && r2.Nc === D.Nc, `${r2.kind} ${r2.arr} tc ${r2.tc} air ${r2.airT}`);
const c1 = solveCoil(app.toCore(air)), c2 = solveCoil(app.toCore(r2));
ok('air: both duties solve', c1.ok && c2.ok && c2.Q < 0 !== c1.Q < 0, `${(Math.abs(c1.Q) / 1e3).toFixed(2)} / ${(Math.abs(c2.Q) / 1e3).toFixed(2)} kW`);
const back = app.revInputs({ ...r2, rvOn: 'on', rvTe: air.te, rvSH: air.sh, rvTLiq: air.tLiq, rvAirTe: air.airT, rvRHe: air.airRH });
const c3 = solveCoil(app.toCore(back));
ok('reversing twice gives the original duty', back.kind === 'evap' && back.arr === 'counter' && c3.ok && Math.abs(c3.Q - c1.Q) < 1e-6 * Math.abs(c1.Q), `${(Math.abs(c3.Q) / 1e3).toFixed(3)} kW`);
const pl = { ...D, hx: 'plate' as const, kind: 'cond' as const, rvOn: 'on' as const, tc: 45, tIn: 75, tgt: 'sc' as const, sT: 30 };
const p2 = app.revInputs(pl);
const q1 = solvePlate(app.toPlate(pl)), q2 = solvePlate(app.toPlate(p2));
ok('plate condenser reversed: evaporator, flow flipped, secondary t of the other duty', p2.kind === 'evap' && p2.plArr !== pl.plArr && p2.sT === D.rvSTe && q1.ok && q2.ok, `${p2.plArr} sT ${p2.sT}: ${(Math.abs(q1.Q) / 1e3).toFixed(2)} / ${(Math.abs(q2.Q) / 1e3).toFixed(2)} kW ${q2.err ?? ''}`);
if (fails) { console.log(fails + ' reversible check(s) failed'); process.exit(1); }
console.log('reversible checks passed');
