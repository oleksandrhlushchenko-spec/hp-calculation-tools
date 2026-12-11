// Checks of the evaporator with a fixed outlet quality (no superheat): air coil, brazed plate, shell-and-tube
import { loadCP } from './node_cp';
import { solveCoil, type CoilInput } from '../src/core/coil';
import { solvePlate, type PlateInput, type PlateGeom } from '../src/core/plate';
import { solveShell, type ShellInput } from '../src/core/shell';
import type { ShellGeom } from '../src/core/shellGeom';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const kw = (q: number) => (Math.abs(q) / 1e3).toFixed(2);
// air coil
const geom = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc: 8 };
const c: CoilInput = { geom, air: { t: 27, rh: 0.5, V: 4000 }, fluid: { name: 'Propane' }, kind: 'evap', te: 5, tLiq: 40, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 6 };
const sh = solveCoil(c), x9 = solveCoil({ ...c, target: { by: 'x', v: 0.9 } }), x1 = solveCoil({ ...c, target: { by: 'x', v: 1 } }), x7 = solveCoil({ ...c, target: { by: 'x', v: 0.7 } });
ok('coil x 0.9: outlet quality hit, no superheat', x9.ok && Math.abs(x9.ref.xOut - 0.9) < 0.005 && !Number.isFinite(x9.ref.sh), `x ${x9.ref.xOut?.toFixed(4)} t ${x9.ref.tOut?.toFixed(2)}`);
// lower outlet quality: more flow; the duty rises while the superheat zone goes, then falls as the flow's Δp lifts
// the inlet saturation t (te is held at the outlet)
ok('coil: flow rises as x falls, x 1 beats SH 5, Δp rises with the flow', x7.ok && x1.ok && sh.ok && x1.Q > sh.Q && x7.m > x9.m && x9.m > x1.m && x1.m > sh.m && x7.ref.dp > x9.ref.dp && x7.ref.tSatIn > x9.ref.tSatIn,
  `Q ${kw(x7.Q)} / ${kw(x9.Q)} / ${kw(x1.Q)} / ${kw(sh.Q)} kW, m ${(x7.m * 3600).toFixed(0)} / ${(x9.m * 3600).toFixed(0)} / ${(x1.m * 3600).toFixed(0)} / ${(sh.m * 3600).toFixed(0)} kg/h, Δp ${(x7.ref.dp / 1e3).toFixed(0)} / ${(x9.ref.dp / 1e3).toFixed(0)} kPa`);
const qr = x9.m * (x9.ref.hOut - x9.ref.hIn) - (x9.Qfus ?? 0), qa = x9.air.mDry * (x9.air.hIn - x9.air.hOut);
ok('coil x 0.9: refrigerant = air side', Math.abs(qr - qa) < 0.003 * qr, `${kw(qr)} / ${kw(qa)}`);
const xm = solveCoil({ ...c, fluid: { name: 'R32&R125&R134a', mix: { ids: ['R32', 'R125', 'R134a'], w: [0.23, 0.25, 0.52] } } as CoilInput['fluid'], target: { by: 'x', v: 0.9 } });
ok('coil R407C x 0.9 (enthalpy quality)', xm.ok && Math.abs(xm.ref.xOut - 0.9) < 0.005, `${xm.err ?? ''} x ${xm.ref.xOut?.toFixed(4)} Q ${kw(xm.Q)}`);
ok('condenser with an outlet quality: error', solveCoil({ ...c, kind: 'cond', tc: 45, tIn: 75, target: { by: 'x', v: 0.5 } }).err === 'err.xout', 'err.xout');
// brazed plate
const g = (N: number): PlateGeom => ({ N, L: 0.25, W: 0.076, b: 2.0e-3, lam: 7e-3, beta: 60, t: 0.3e-3, kPlate: 16, Dp: 16e-3 });
const p: PlateInput = { geom: g(40), kind: 'evap', fluid: { name: 'Propane' }, te: 2, tLiq: 40, target: { by: 'x', v: 0.9 }, sec: { fluid: { name: 'Water' }, tIn: 12, V: 1.71 }, arrangement: 'counter' };
const p9 = solvePlate(p), ps = solvePlate({ ...p, target: { by: 'sh', v: 5 } });
ok('plate x 0.9', p9.ok && Math.abs(p9.ref.xOut - 0.9) < 0.005 && Math.abs(p9.Q) > Math.abs(ps.Q), `${p9.err ?? ''} x ${p9.ref?.xOut?.toFixed(4)} Q ${kw(p9.Q)} vs SH 5 ${kw(ps.Q)} kW`);
// shell-and-tube DX
const sg: ShellGeom = { Ds: 0.16, Do: 9.52e-3, tw: 0.35e-3, kTube: 380, L: 1.843, Nt: 72, Pt: 14.3e-3, layout: 30, Np: 2, Bc: 0.25, Lbc: 0.071, inner: 'smooth', outer: 'smooth' };
const s: ShellInput = { geom: sg, kind: 'evap', placeA: 'tube', fluid: { name: 'Propane' }, te: 2, tLiq: 40, target: { by: 'x', v: 0.9 }, sec: { fluid: { name: 'Water' }, tIn: 12, V: 8.58 }, arrangement: 'counter' };
const s9 = solveShell(s), ss = solveShell({ ...s, target: { by: 'sh', v: 5 } });
ok('shell x 0.9', s9.ok && Math.abs(s9.ref.xOut - 0.9) < 0.02 && Math.abs(s9.Q) > Math.abs(ss.Q), `${s9.err ?? ''} x ${s9.ref?.xOut?.toFixed(4)} Q ${kw(s9.Q)} vs SH 5 ${kw(ss.Q)} kW`);
if (fails) { console.log(fails + ' outlet-quality check(s) failed'); process.exit(1); }
console.log('outlet-quality checks passed');
