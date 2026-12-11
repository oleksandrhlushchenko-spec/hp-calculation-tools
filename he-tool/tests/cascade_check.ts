// Checks of the plate cascade heat exchanger (low stage condensing on side A, high stage evaporating on side B)
import { loadCP } from './node_cp';
import { solveCascade, type CascInput } from '../src/core/cascade';
import { getFluid } from '../src/core/fluid';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const K = 273.15;
const g = (N: number) => ({ N, L: 0.25, W: 0.076, b: 2.0e-3, lam: 7e-3, beta: 60, t: 0.3e-3, kPlate: 16, Dp: 16e-3 });
const base: CascInput = { geom: g(40), fluidA: { name: 'CarbonDioxide' }, tc: -5, tIn: 40, sc: 2, fluidB: { name: 'Propane' }, te: -10, tLiq: 35, sh: 5 };
// independent balance: side A from its inlet (tc, tIn) to its outlet state, side B from the liquid at tLiq to its outlet state
function check(name: string, inp: CascInput) {
  const r = solveCascade(inp);
  if (!r.ok) { ok(name, false, r.err ?? ''); return r; }
  const FA = getFluid(inp.fluidA), FB = getFluid(inp.fluidB);
  const pA = FA.pSat(inp.tc + K, 1), hAin = FA.hPT(pA, inp.tIn + K), hAout = FA.hPT(r.A.pOut, r.A.tOut + K);
  const hBin = FB.sat(FB.pSat(inp.tLiq + K, 0)).hl, hBout = FB.hPT(r.B.pOut, r.B.tOut + K);
  const QA = r.A.m * (hAin - hAout), QB = r.B.m * (hBout - hBin);
  ok(name + ': A = B = Q (1 %)', Math.abs(QA / r.Q - 1) < 0.01 && Math.abs(QB / r.Q - 1) < 0.01, `Q ${(r.Q / 1e3).toFixed(3)} A ${(QA / 1e3).toFixed(3)} B ${(QB / 1e3).toFixed(3)} kW`);
  ok(name + ': targets met', Math.abs(r.A.sc - inp.sc) < 0.15 && Math.abs(r.B.sh - inp.sh) < 0.05 && r.B.tSatOut > inp.te - 0.05 && r.B.tSatOut < inp.te + 0.05,
    `sc ${r.A.sc.toFixed(2)} sh ${r.B.sh.toFixed(2)} te ${r.B.tSatOut.toFixed(2)}`);
  ok(name + ': no crossing, Δp > 0, no balance warning', r.pinch > 0 && r.A.dp > 0 && r.B.dp > 0 && !r.warn.some(w => w.startsWith('w.cs.cross') || w.startsWith('w.cs.bal')),
    `pinch ${r.pinch.toFixed(2)} K dpA ${(r.A.dp / 1e3).toFixed(2)} dpB ${(r.B.dp / 1e3).toFixed(2)} kPa warn ${r.warn.join(',')}`);
  return r;
}
const r40 = check('CO2/R290 N40', base);
const r80 = check('CO2/R290 N80', { ...base, geom: g(80) });
// both flows are free and both end states are targets, so the profile shape over Q is fixed: Q scales with the pack
ok('pack ×2: duty ×2 at the same mean ΔT', r40.ok && r80.ok && r80.Q / r40.Q > 1.8 && r80.Q / r40.Q < 2.3 && Math.abs(r80.lmtd - r40.lmtd) < 0.3, `${(r40.Q / 1e3).toFixed(2)} -> ${(r80.Q / 1e3).toFixed(2)} kW, ΔT ${r40.lmtd.toFixed(2)} -> ${r80.lmtd.toFixed(2)} K`);
check('R134a/R134a N60', { ...base, geom: g(60), fluidA: { name: 'R134a' }, tc: 10, tIn: 40, sc: 3, fluidB: { name: 'R134a' }, te: 3, tLiq: 40 });
check('R290/R600 N40', { ...base, fluidA: { name: 'Propane' }, tc: 30, tIn: 60, fluidB: { name: 'Butane' }, te: 25, tLiq: 80 });
const smaller = solveCascade({ ...base, te: -8 }), bigger = solveCascade({ ...base, te: -13 });
ok('wider tc − te: more duty', smaller.ok && bigger.ok && bigger.Q > r40.Q && r40.Q > smaller.Q, `${(smaller.Q / 1e3).toFixed(2)} < ${(r40.Q / 1e3).toFixed(2)} < ${(bigger.Q / 1e3).toFixed(2)} kW`);
ok('A outlet (tc − sc) not above te: error', solveCascade({ ...base, te: -7 }).err?.startsWith('err.cs.scmax') ?? false, String(solveCascade({ ...base, te: -7 }).err));
ok('te above tc − 0.5: error', solveCascade({ ...base, te: -5.2 }).err === 'err.cs.dt', 'err.cs.dt');
ok('gas inlet below the dew point: error', solveCascade({ ...base, tIn: -6 }).err === 'err.cdin', String(solveCascade({ ...base, tIn: -6 }).err));
// audit 0.1.7-pre: coarse segments, small approach, large pack, blends, real shmax case
{ const r = solveCascade({ ...base, nseg: 15 }); ok('coarse segments: subcooling still met', r.ok && Math.abs(r.A.sc - 2) < 0.15, `${r.err ?? ''} sc ${r.A?.sc?.toFixed(2)} warn ${r.warn}`); }
{ const r = solveCascade({ ...base, fluidB: { name: 'R134a' }, tc: -10, tIn: 50, te: -11.75, sc: 1, tLiq: 40, sh: 8, geom: g(10) }); ok('small approach: met or refused, never wrong', !r.ok || Math.abs(r.A.sc - 1) < 0.15, `${r.err ?? ''} sc ${r.A?.sc?.toFixed(2)}`); }
{ // side B inlet by enthalpy: saturated liquid h at tLiq gives the same result; a lower h (liquid at a higher p) more B flow
  const FB = getFluid(base.fluidB), hl = FB.sat(FB.pSat(base.tLiq + 273.15, 0)).hl;
  const a = solveCascade(base), b = solveCascade({ ...base, hBin: hl }), c = solveCascade({ ...base, hBin: hl - 5000, tLiq: 500 });
  ok('B inlet by enthalpy: same as liquid t; lower h, more Q per kg of B', a.ok && b.ok && c.ok && Math.abs(b.B.m / a.B.m - 1) < 1e-6 && c.Q / c.B.m > a.Q / a.B.m + 4000, `${(b.B.m / a.B.m - 1).toExponential(1)} ${c.err ?? ''} ${(c.Q / c.B.m - a.Q / a.B.m).toFixed(0)} J/kg`);
}
{ const r = solveCascade({ ...base, geom: { ...g(300), L: 0.8, W: 0.3, Dp: 0.06 } }); ok('large pack (81 m²) solves', r.ok && Math.abs(r.A.sc - 2) < 0.15, `${r.err ?? ''} Q ${(r.Q / 1e3).toFixed(0)} kW`); }
{ const r = solveCascade({ ...base, fluidA: { name: 'R32&R125&R134a', mix: { ids: ['R32', 'R125', 'R134a'], w: [0.23, 0.25, 0.52] } } }); ok('R407C on side A below reach: scmax by the bubble point', !!r.err?.startsWith('err.cs.scmax'), String(r.err)); }
{ const r = solveCascade({ ...base, tIn: -4, sh: 7 }); ok('superheat above the side A gas inlet: error', !!r.err?.startsWith('err.cs.shmax'), String(r.err)); }
if (fails) { console.log(fails + ' FAILED'); process.exit(1); }
console.log('cascade checks passed');
