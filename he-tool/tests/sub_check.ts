// Checks of the "k to 1" condenser circuiting (branches merge inside the circuit): balance, target, branch flows,
// merge state, comparison with plain circuiting, errors; and the coil limit cycle at the liquid boundary
import { loadCP } from './node_cp';
import { solveSub } from '../src/core/subcool';
import { solveCoil, type CoilInput } from '../src/core/coil';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const geom = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc: 8 };
const coil: CoilInput = { geom, air: { t: 30, rh: 0.4, V: 4000 }, fluid: { name: 'Propane' }, kind: 'cond', tc: 45, tIn: 75, target: { by: 'sc', v: 5 }, arrangement: 'counter', nseg: 6 };
const show = (n1: number) => { const r = solveSub({ coil, k: 2, n1 }); const S = r.sub, B = S?.base;
  console.log(`n1 ${n1}: ${r.ok ? `Q ${(Math.abs(r.Q) / 1e3).toFixed(2)} vs ${(Math.abs(B!.Q) / 1e3).toFixed(2)} dp ${(r.ref.dp / 1e3).toFixed(1)} vs ${(B!.ref.dp / 1e3).toFixed(1)} merge x ${S!.merge.x.toFixed(3)} G ${S!.Gb.toFixed(0)}→${r.ref.G.toFixed(0)} hi ${r.ref.hiMean.toFixed(0)} vs ${B!.ref.hiMean.toFixed(0)} | Nc/2: Q ${(Math.abs(S!.base2!.Q) / 1e3).toFixed(2)} dp ${(S!.base2!.ref.dp / 1e3).toFixed(1)} warn ${r.warn}` : r.err}`); return r; };
for (const n1 of [4, 6, 8, 9, 10]) show(n1);
const r = solveSub({ coil, k: 2, n1: 8 });
if (!r.ok || !r.sub) { console.log('FAIL k to 1', r.err); process.exit(1); }
const S = r.sub, B = S.base!;
const qa = r.air.mDry * (r.air.hOut - r.air.hIn), qr = r.m * (r.ref.hIn - r.ref.hOut);
ok('air side = refrigerant side', Math.abs(qa - qr) < 0.003 * qr, `${(qa / 1e3).toFixed(3)} / ${(qr / 1e3).toFixed(3)} kW`);
ok('subcooling at the outlet = target', Math.abs(r.ref.sc - 5) < 0.3, `${r.ref.sc.toFixed(2)} K`);
ok('8 inlet circuits → 4 paths, branch mass flux = half the merged one', S.nIn === 8 && S.nOut === 4 && Math.abs(S.Gb * 2 - r.ref.G) < 1e-9 && S.n2 === 24 - 16, `G ${S.Gb.toFixed(0)} → ${r.ref.G.toFixed(0)}, tubes ${S.n1}×2+${S.n2}`);
ok('branches merge in the two-phase zone', S.merge.ph === 'tp', `x ${S.merge.x.toFixed(3)} at ${S.merge.t.toFixed(2)} °C`);
ok('the two branches of a step see the same inlet state', Math.abs(r.tubes[0].tIn - r.tubes[1].tIn) < 1e-9 && Math.abs(r.tubes[0].pIn - r.tubes[1].pIn) < 1e-9, `${r.tubes[0].tIn.toFixed(2)} °C`);
ok('plain circuiting solved at the same subcooling', Math.abs(B.ref.sc - 5) < 0.3 && B.ref.G < r.ref.G, `Q ${(Math.abs(r.Q) / 1e3).toFixed(2)} vs ${(Math.abs(B.Q) / 1e3).toFixed(2)} kW, dp ${(r.ref.dp / 1e3).toFixed(1)} vs ${(B.ref.dp / 1e3).toFixed(1)} kPa`);
ok('k must divide the circuits', solveSub({ coil, k: 3, n1: 4 }).err === 'err.sub.k:8', String(solveSub({ coil, k: 3, n1: 4 }).err));
ok('branches cannot take all the tubes', solveSub({ coil, k: 2, n1: 12 }).err === 'err.sub.n1:11', String(solveSub({ coil, k: 2, n1: 12 }).err));
const late = solveSub({ coil, k: 2, n1: 2 });
ok('merging almost as vapour is warned', late.ok && late.warn.some(w => w.startsWith('w.sub.late')), late.warn.join(' '));
// the coil converges at a flow where the outlet sits at the liquid boundary (limit cycle damped)
const lc = solveCoil({ ...coil, air: { t: 27, rh: 0.5, V: 4000 }, target: { by: 'm' }, m: 204.8 / 3600 });
ok('outlet at the liquid boundary converges', lc.ok, `${lc.err ?? ''} sc ${lc.ok ? lc.ref.sc.toFixed(2) : ''}`);
// page defaults (air 27 °C / 50 %, sc 3): the merged circuit with n1 8 swings between two states at the merge
// (settled limit cycle, w.cyc) and the plain coil meets its target after the final pass
const dc: CoilInput = { ...coil, air: { t: 27, rh: 0.5, V: 4000 }, target: { by: 'sc', v: 3 } };
const d8 = solveSub({ coil: dc, k: 2, n1: 8 }), dp0 = solveCoil(dc);
ok('2 -> 1, n1 8 at sc 3: solves on the target', d8.ok && Math.abs(d8.ref.sc - 3) < 0.05 && Math.abs(d8.Q) > Math.abs(dp0.Q), d8.ok ? `sc ${d8.ref.sc.toFixed(3)}, Q ${(Math.abs(d8.Q) / 1e3).toFixed(2)} vs ${(Math.abs(dp0.Q) / 1e3).toFixed(2)} kW ${d8.warn}` : String(d8.err));
ok('plain coil meets sc to 0.05 K', dp0.ok && Math.abs(dp0.ref.sc - 3) < 0.05, dp0.ok ? `sc ${dp0.ref.sc.toFixed(3)}` : String(dp0.err));
if (fails) { console.log(fails + ' k-to-1 check(s) failed'); process.exit(1); }
console.log('k-to-1 checks passed');
