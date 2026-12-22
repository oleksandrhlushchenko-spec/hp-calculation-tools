// Checks of the shell-and-tube model: micro-fin correlations against the NIST examples, the ideal tube bank against
// the VDI (Gnielinski) bank, energy balance, targets, step convergence, arrangement and placement rules.
import { loadCP } from './node_cp';
import { solveShell, type ShellInput } from '../src/core/shell';
import { shellAreas, idealBank, hMicroBoil, type ShellGeom } from '../src/core/shellGeom';
import { getFluid, type Sat } from '../src/core/fluid';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

{ // NIST TN 2224 Fig. 10: the conductivity implied by the plotted h must be the same at every quality
  const pc = 4e6, kl = 0.07, mul = 2e-4, Dh = 5.45e-3, G = 5000 * mul / Dh, hfg = 2e5;
  const s: Sat = { p: 0.2 * pc, Tl: 280, Tv: 280, hl: 0, hv: hfg, rhol: 1200, rhov: 40, mul, muv: 1e-5, kl, kv: 0.01, cpl: 4 * kl / mul, cpv: 1000, sigma: 0, glide: 0 };
  // Bd = g Dh (ρl − ρv) e / (σ nf) = 0.015
  const mf = { e: 0.2e-3, nf: 60, apex: 40 };
  s.sigma = 9.81 * Dh * (s.rhol - s.rhov) * mf.e / (0.015 * mf.nf);
  const q = 1e-4 * G * hfg;
  const read: [number, number][] = [[0.1, 1450], [0.5, 2250], [0.9, 3100]];
  const k = read.map(([x, h]) => h / hMicroBoil(x, G, Dh, s, q, pc, mf) * kl);
  ok('TN 2224 Fig. 10 shape', Math.max(...k) / Math.min(...k) < 1.06 && Math.abs(k[1] - 0.07) < 0.004, k.map(v => v.toFixed(4)).join(' '));
}
{ // NISTIR 6095 test tube: 9.52 mm, wall 0.3 mm, 60 fins 0.2 mm; Ai/L 44.6 mm, Dh 5.45 mm
  const a = shellAreas({ Ds: 0.2, Do: 9.52e-3, tw: 0.3e-3, kTube: 380, L: 1, Nt: 10, Pt: 12e-3, layout: 30, Np: 1, Bc: 0.25, Lbc: 0.2, inner: 'microfin', mf: { e: 0.2e-3, nf: 60, apex: 40 }, outer: 'smooth' });
  ok('micro-fin geometry', rel(a.aiL, 44.6e-3) < 0.02 && rel(a.Dh, 5.45e-3) < 0.02, `Ai/L ${(a.aiL * 1e3).toFixed(2)} mm, Dh ${(a.Dh * 1e3).toFixed(2)} mm`);
}
{ // ideal tube bank (Taborek, Re on the largest velocity and Do) against the VDI Heat Atlas bank of Gnielinski (Re on
  // the streamed length πDo/2 and the velocity in the void, as in ht, MIT): converted to the same basis
  const Pr = 5, Do = 0.019, Pt = 0.025;
  for (const Re of [300, 3000, 30000]) {
    const j = idealBank(Re, 30, Pt / Do).j, NuT = j * Re * Math.cbrt(Pr);
    const a = Pt / Do, b = 0.866 * Pt / Do, psi = 1 - Math.PI / (4 * a);
    const Rel = Re * (1 - 1 / a) * (Math.PI / 2) / psi;
    const lam = 0.664 * Math.sqrt(Rel) * Math.cbrt(Pr), tur = 0.037 * Rel ** 0.8 * Pr / (1 + 2.443 * Rel ** -0.1 * (Pr ** (2 / 3) - 1));
    const NuV = (0.3 + Math.hypot(lam, tur)) * (1 + 2 / (3 * b)) * 2 / Math.PI;
    ok('ideal bank vs VDI, Re ' + Re, rel(NuT, NuV) < 0.25, `Taborek ${NuT.toFixed(1)}, VDI ${NuV.toFixed(1)}`);
  }
}
const water = { name: 'Water' };
const meg = { name: 'MEG', incomp: true, frac: 0.3 };
const base: ShellGeom = { Ds: 0.16, Do: 9.52e-3, tw: 0.35e-3, kTube: 380, L: 1.843, Nt: 72, Pt: 14.3e-3, layout: 30, Np: 2, Bc: 0.25, Lbc: 0.071, inner: 'smooth', outer: 'smooth' };
const mfin = { e: 0.2e-3, nf: 60, apex: 40 };
const g = (o: Partial<ShellGeom>): ShellGeom => ({ ...base, ...o });
const cases: [string, ShellInput][] = [
  ['DX R134a micro-fin', { geom: g({ inner: 'microfin', mf: mfin }), kind: 'evap', placeA: 'tube', fluid: { name: 'R134a' }, te: 2, tLiq: 40, target: { by: 'sh', v: 5 }, sec: { fluid: water, tIn: 12, V: 8.58 }, arrangement: 'counter' }],
  ['DX R290 smooth MEG', { geom: g({ Np: 4, Nt: 76 }), kind: 'evap', placeA: 'tube', fluid: { name: 'Propane' }, te: -8, tLiq: 35, target: { by: 'sh', v: 5 }, sec: { fluid: meg, tIn: 0, V: 6 }, arrangement: 'counter' }],
  ['DX R407C micro-fin', { geom: g({ inner: 'microfin', mf: mfin }), kind: 'evap', placeA: 'tube', fluid: { name: 'R407C', mix: { ids: ['R32', 'R125', 'R134a'], w: [0.23, 0.25, 0.52] } }, te: 2, tLiq: 40, target: { by: 'sh', v: 5 }, sec: { fluid: water, tIn: 12, V: 8.58 }, arrangement: 'counter' }],
  ['cond in tubes R290', { geom: g({ Np: 4, Lbc: 0.15 }), kind: 'cond', placeA: 'tube', fluid: { name: 'Propane' }, tc: 45, tIn: 75, target: { by: 'sc', v: 3 }, sec: { fluid: water, tIn: 30, V: 4 }, arrangement: 'counter' }],
  ['cond in shell R134a', { geom: g({ Ds: 0.15, L: 0.8, Nt: 90, Pt: 12e-3, Np: 2, Lbc: 0.2, inner: 'microfin', mf: mfin }), kind: 'cond', placeA: 'shell', fluid: { name: 'R134a' }, tc: 45, tIn: 75, target: { by: 'sc', v: 1 }, sec: { fluid: water, tIn: 30, V: 7.24 }, arrangement: 'counter' }],
  ['cond in shell low-fin', { geom: g({ Ds: 0.15, L: 0.8, Nt: 60, Do: 12.7e-3, Pt: 15.9e-3, Np: 2, Lbc: 0.2, outer: 'lowfin', lf: { fpm: 1024, h: 1.0e-3, tf: 0.3e-3 } }), kind: 'cond', placeA: 'shell', fluid: { name: 'R134a' }, tc: 45, tIn: 75, target: { by: 'sc', v: 1 }, sec: { fluid: water, tIn: 30, V: 7.24 }, arrangement: 'counter' }],
  ['gc R744', { geom: g({ Ds: 0.128, L: 3.353, Nt: 57, Do: 9.52e-3, tw: 1.0e-3, Pt: 11.9e-3, Np: 1, Lbc: 0.152 }), kind: 'gc', placeA: 'tube', fluid: { name: 'CarbonDioxide' }, pIn: 90e5, tIn: 110, target: { by: 'tout', v: 35 }, sec: { fluid: water, tIn: 30, V: 8.67 }, arrangement: 'counter' }],
  ['water/water', { geom: g({ Np: 2, Lbc: 0.15 }), kind: 'liq', placeA: 'tube', fluid: water, pIn: 3e5, tIn: 60, target: { by: 'tout', v: 45 }, sec: { fluid: water, tIn: 30, V: 4 }, arrangement: 'counter' }],
  ['water/MEG in shell', { geom: g({ Np: 2, Lbc: 0.15 }), kind: 'liq', placeA: 'shell', fluid: water, pIn: 3e5, tIn: 60, target: { by: 'm' }, m: 1.0, sec: { fluid: meg, tIn: 20, V: 3 }, arrangement: 'counter' }],
];
for (const [n, c] of cases) {
  const t0 = performance.now(); const r = solveShell(c); const ms = performance.now() - t0;
  if (!r.ok) { ok(n, false, String(r.err)); continue; }
  const S = getFluid(c.sec.fluid);
  const hb = (T: number) => S.hPT(c.sec.p ?? 3e5, T + 273.15);
  const qA = r.m * (r.ref.hIn - r.ref.hOut), qB = r.sec.m * (hb(r.sec.tOut) - hb(r.sec.tIn));
  ok(n + ' balance', rel(qA, qB) < 0.005 && rel(qA, r.Q) < 1e-6, `A ${(qA / 1e3).toFixed(3)} kW, B ${(qB / 1e3).toFixed(3)} kW, ${ms.toFixed(0)} ms, ${r.marches} marches`);
  ok(n + ' converged', !r.warn.includes('w.st.conv'), r.warn.join(','));
  if (c.target.by !== 'm') {
    const v = c.target.by === 'sh' ? r.ref.sh : c.target.by === 'sc' ? r.ref.sc : r.ref.tOut;
    ok(n + ' target', Math.abs(v - c.target.v) < 0.1, `${v.toFixed(3)} vs ${c.target.v}`);
  }
}
{ // steps per pass: the heat converges
  const c = { ...cases[0][1], target: { by: 'm' as const }, m: 0.3 };
  const q = [12, 24, 48, 96].map(n => solveShell({ ...c, nseg: n }).Q);
  ok('step convergence', rel(q[2], q[3]) < 0.005 && rel(q[1], q[3]) < 0.02, q.map(v => (v / 1e3).toFixed(3)).join(' '));
}
{ // one pass: counterflow gives more heat than parallel flow
  const c = { ...cases[7][1], geom: g({ Np: 1, Lbc: 0.15 }), target: { by: 'm' as const }, m: 1 };
  const qc = solveShell(c).Q, qp = solveShell({ ...c, arrangement: 'parallel' }).Q;
  ok('counter > parallel', qc > qp * 1.01, `${(qc / 1e3).toFixed(2)} vs ${(qp / 1e3).toFixed(2)} kW`);
}
{ // more baffles: higher shell coefficient and pressure drop
  const c = { ...cases[7][1], target: { by: 'm' as const }, m: 1 };
  const r1 = solveShell({ ...c, geom: g({ Np: 2, Lbc: 0.3 }) }), r2 = solveShell({ ...c, geom: g({ Np: 2, Lbc: 0.1 }) });
  ok('baffle spacing', r2.shell.hMean > r1.shell.hMean && r2.shell.dp > r1.shell.dp && r2.Q > r1.Q, `α ${r1.shell.hMean.toFixed(0)} → ${r2.shell.hMean.toFixed(0)}, Δp ${(r1.shell.dp / 1e3).toFixed(2)} → ${(r2.shell.dp / 1e3).toFixed(2)} kPa`);
}
{ // DX evaporator and gas cooler only with side A in the tubes
  const r = solveShell({ ...cases[0][1], placeA: 'shell' });
  ok('evaporator in the shell refused', !r.ok && r.err === 'err.st.place', String(r.err));
}
{ // micro-fin tubes beat smooth tubes in the DX evaporator
  const s = solveShell({ ...cases[0][1], geom: g({}) }), m = solveShell(cases[0][1]);
  ok('micro-fin > smooth (DX)', m.Q < s.Q && m.ref.hMean * m.a.Ai > s.ref.hMean * s.a.Ai, `${(s.Q / 1e3).toFixed(2)} → ${(m.Q / 1e3).toFixed(2)} kW`);
}
// audit 0.1.5: a compartment with a large NTU must not carry the shell fluid past the tube fluid (second law)
{
  const r = solveShell({ geom: g({ Np: 2, L: 6, Lbc: 3 }), kind: 'liq', placeA: 'tube', fluid: water, pIn: 3e5, tIn: 60, target: { by: 'm' }, m: 5, sec: { fluid: water, tIn: 30, V: 0.15 }, arrangement: 'counter' });
  const tMin = Math.min(...r.profile.map(p => p.TT));
  ok('few baffles: shell out below the tube fluid', r.ok && r.sec.tOut <= tMin + 0.2, `shell out ${r.sec.tOut?.toFixed(2)}, tube min ${tMin.toFixed(2)}`);
  const d = solveShell({ geom: g({ inner: 'microfin', mf: mfin, L: 4, Nt: 150, Ds: 0.22, Lbc: 2 }), kind: 'evap', placeA: 'tube', fluid: { name: 'R134a' }, te: 2, tLiq: 40, target: { by: 'm' }, m: 0.3, sec: { fluid: water, tIn: 12, V: 0.5 }, arrangement: 'counter' });
  ok('few baffles: DX water not below te', d.ok && d.sec.tOut >= 2 - 0.05, `water out ${d.sec.tOut?.toFixed(2)} °C`);
}
// audit 0.1.5: a pressure drop past the inlet pressure is an error, not a flashed liquid
{
  const r = solveShell({ geom: g({ Np: 8, L: 3 }), kind: 'liq', placeA: 'tube', fluid: water, pIn: 3e5, tIn: 40, target: { by: 'm' }, m: 3, sec: { fluid: water, tIn: 30, V: 4 }, arrangement: 'counter' });
  ok('huge tube Δp refused', !r.ok && r.err === 'err.dp', String(r.err));
  const d = solveShell({ ...cases[0][1], geom: g({ inner: 'microfin', mf: mfin, Np: 8 }) });
  ok('DX 8 passes: Δp error, no crash', !d.ok && d.err === 'err.dp', String(d.err));
}
// audit 0.1.5: DX at awkward passes and water flows solves or fails cleanly
{
  let bad = 0; const errs: string[] = [];
  for (const [Np, V] of [[6, 8.58], [4, 16], [4, 30], [2, 50], [2, 60]] as const) {
    const r = solveShell({ ...cases[0][1], geom: g({ inner: 'microfin', mf: mfin, Np, Nt: 72 }), sec: { fluid: water, tIn: 12, V } });
    if (!r.ok && !(r.err ?? '').match(/^err\.(dp|target)$/)) { bad++; errs.push(`${Np}/${V}: ${r.err}`); }
    if (r.ok && Math.abs(r.ref.sh - 5) > 0.3) { bad++; errs.push(`${Np}/${V}: sh ${r.ref.sh.toFixed(2)}`); }
  }
  ok('DX sweep without crashes or missed targets', bad === 0, errs.join('; ') || 'clean');
}
// audit 0.1.5: liquid A cooled towards its freezing point: a warning, not a CoolProp crash
{
  const r = solveShell({ geom: g({ Np: 2, Lbc: 0.15 }), kind: 'liq', placeA: 'shell', fluid: water, pIn: 3e5, tIn: 10, target: { by: 'm' }, m: 0.2, sec: { fluid: { name: 'MEG', incomp: true, frac: 0.4 }, tIn: -8, V: 3 }, arrangement: 'counter' });
  ok('liquid A near freezing', r.ok || /^err\.(target|dp)/.test(r.err ?? ''), `${r.ok ? 'ok ' + r.warn.join(',') : r.err}`);
  // the cooling below the freezing point must not change the balance: duty per kelvin as with a tube inlet above it
  const at = (tIn: number) => solveShell({ geom: g({ Np: 2, Lbc: 0.15 }), kind: 'liq', placeA: 'shell', fluid: water, pIn: 3e5, tIn: 10, target: { by: 'm' }, m: 0.2, sec: { fluid: { name: 'MEG', incomp: true, frac: 0.4 }, tIn, V: 3 }, arrangement: 'counter' }).Q / (10 - tIn);
  const k0 = at(0.5), k1 = at(-2), k2 = at(-8);
  ok('duty per kelvin of approach across the freezing point', Math.abs(k1 / k0 - 1) < 0.1 && Math.abs(k2 / k0 - 1) < 0.25, `${k0.toFixed(0)} / ${k1.toFixed(0)} / ${k2.toFixed(0)} W/K at 0.5 / −2 / −8 °C`);
}
if (fails) { console.log(fails + ' FAILED'); process.exit(1); }
console.log('all shell-and-tube checks passed');
