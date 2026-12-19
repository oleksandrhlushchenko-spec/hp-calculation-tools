// Regression tests of the review of 0.1.21: fluid cache (a fluid in use is not dropped; one entry per fluid), time
// limit of the cascade tables (no silently changed point), saturation states of mixtures (no wrong PQ root kept),
// errors other than refusals met by the optimizers (warning), memory budget of the isobars, blended isobars of the
// search mode, the patch of the CoolProp loader.
import { readFileSync } from 'node:fs';
import { loadCP } from './node_cp';
import { DEFAULTS, solve, clearFluids, fluidOf, casTable, evapOpt, type CasPt, type Inputs } from '../src/core/cycle';
import { Isobar, isoMem, timeLimit, blendOpt, type FluidSpec } from '../src/core/fluid';
import { phaseOpt, setTrust, trustOpt } from '../src/core/cp';
await loadCP();
let bad = 0;
const check = (ok: boolean, name: string) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'BAD ', name); };
const pure = (id: string): FluidSpec => ({ ids: [id], w: [1] });

// the loader keeps one method caller per signature (2 MB of heap for every mixture otherwise)
check(readFileSync('vendor/coolprop/coolprop.js', 'utf8').includes('mcMemo'), 'CoolProp loader holds the method-caller patch');

// a cascade whose low-circuit fluid is the oldest of the cache and whose high-circuit fluid is new
{
  const inp = { ...DEFAULTS, cyc: 'cascade', fluidL: pure('R290'), fluid: pure('R1233zd(E)'), Twi: 100, Two: 150, Tsi: 34, Tso: 29, pLMode: 'fixed', pcL: 18.5 } as Inputs;
  clearFluids(); const a = solve(inp).r;
  clearFluids(); for (const id of ['R290', 'R600', 'R600a', 'R601', 'R1270', 'R134a', 'R152a', 'R32']) solve({ ...DEFAULTS, fluid: pure(id), pMode: 'fixed', pc: 30 } as Inputs);
  const b = solve(inp).r;
  check(a.ok && b.ok && Math.abs(a.COP - b.COP) < 1e-9, `cascade after 8 other fluids: ${a.ok ? a.COP.toFixed(5) : a.err} / ${b.ok ? b.COP.toFixed(5) : b.err}`);
}
// one cache entry for a composition and its normalised form (0.2 + 0.7 + 0.1 is not 1 in binary)
{
  clearFluids();
  const f = fluidOf({ ids: ['R290', 'R600', 'R601'], w: [0.2, 0.7, 0.1] });
  check(fluidOf(f.spec) === f && isoMem().fluids === 1, 'one fluid for a composition and its normalised form');
}
// cascade tables under a time limit: a point is the same as without the limit, or reported slow
{
  const inp = { ...DEFAULTS, Twi: 100, Two: 150, pRound: 0, pMode: 'opt', cmpMode: 'eta' } as Inputs;
  for (const [circ, spec] of [['L', { ids: ['R290', 'R1270'], w: [0.5, 0.5] }], ['L', { ids: ['R290', 'R600'], w: [0.5, 0.5] }]] as ['L' | 'H', FluidSpec][]) {
    clearFluids();
    const t0 = Date.now(), clean = casTable(inp, circ, spec), tAll = Date.now() - t0;
    let diff = 0, slow = 0;
    for (const lim of [0.5, 0.35, 0.25, 0.15, 0.1, 0.05].map(k => Math.max(2, Math.round(tAll * k)))) {
      clearFluids();
      casTable(inp, circ, spec, lim).forEach((x, k) => {
        const c = clean[k];
        if (x === 'sel.slowmix') { slow++; return; }
        if (typeof x === 'string' || typeof c === 'string' ? x !== c : Math.abs((x as CasPt).COP / (c as CasPt).COP - 1) > 1e-6) diff++;
      });
    }
    check(diff === 0, `cascade table ${circ} ${spec.ids.join('/')} under time limits: ${diff} points changed without notice (${slow} reported slow)`);
  }
  // a table without a limit after a limited one: its failures are not called slow
  timeLimit(1); for (const t = Date.now(); Date.now() - t < 3;) { /* let the limit pass */ }
  clearFluids(); fluidOf({ ids: ['R290', 'R1270'], w: [0.5, 0.5] }).sat(5e5); timeLimit(Infinity);
  clearFluids();
  check(!casTable(inp, 'L', { ids: ['R290', 'R1270'], w: [0.5, 0.5] }).includes('sel.slowmix'), 'table without a limit after a limited calculation: no point called slow');
}
// saturation lines of mixtures are smooth in ln p (a PQ flash now and then returned a temperature 0.2-4 K off)
{
  let wrong = 0, n = 0;
  for (const [ids, w] of [[['R1270', 'R744'], [0.25, 0.75]], [['R290', 'R134a'], [0.9, 0.1]], [['R290', 'R744'], [0.8, 0.2]]] as [string[], number[]][]) {
    clearFluids();
    const f = fluidOf({ ids, w }), env = f.envelope()!, pTop = Math.max(...env.p);
    const ps: number[] = []; for (let lp = Math.log(Math.max(0.02 * pTop, 0.5e5)); lp < Math.log(0.8 * pTop); lp += 0.005) ps.push(Math.exp(lp));
    const S = ps.map(p => f.sat(p));
    for (let k = 1; k + 1 < ps.length; k++) {
      const a = S[k - 1], b = S[k], c = S[k + 1]; if (!a || !b || !c) continue;
      for (const key of ['Tb', 'Td'] as const) { n++; if (Math.abs(b[key] - (a[key] + c[key]) / 2) > 0.05 && Math.abs(c[key] - a[key]) < 3) wrong++; }
    }
  }
  check(wrong === 0, `saturation states off the smooth line: ${wrong} of ${n}`);
}
// an error that is not a refusal of the cycle, inside the range of the optimum: the result carries a warning
{
  clearFluids();
  const hs = Isobar.prototype.hs;
  Isobar.prototype.hs = function (this: Isobar, s: number) { if (this.p > 45e5 && this.p < 75e5) return (undefined as unknown as { boom: { x: number } }).boom.x; return hs.call(this, s); };
  let r; try { r = solve({ ...DEFAULTS } as Inputs).r; } finally { Isobar.prototype.hs = hs; }
  check(r.ok && r.warn.some(w => w.startsWith('w.calcerr')), `errors swallowed by the optimizer are reported: ${JSON.stringify(r.warn)}`);
  clearFluids();
  const c = solve({ ...DEFAULTS } as Inputs).r;
  check(c.ok && !c.warn.some(w => w.startsWith('w.calcerr')), 'no such warning on the untouched calculation');
}
// blended isobars of the search mode against the exact ones
{
  clearFluids();
  const f = fluidOf({ ids: ['R290', 'R600'], w: [0.5, 0.5] });
  let worst = 0;
  for (const p of [2.37e5, 4.613e5, 8.05e5, 11.9e5]) {
    const E = f.iso(p, 350), B = f.iso(p, 350, true), s = E.sat!;
    for (const h of [s.hb - 30e3, s.hb, s.hb + 0.3 * (s.hd - s.hb), s.hb + 0.9 * (s.hd - s.hb), s.hd, s.hd + 15e3]) worst = Math.max(worst, Math.abs(B.Th(h) - E.Th(h)));
    worst = Math.max(worst, Math.abs(B.sat!.Td - s.Td), Math.abs(B.sat!.Tb - s.Tb));
  }
  check(worst < 5e-3, `blended isobars within ${worst.toExponential(1)} K of the exact ones`);
}
// the CoolProp build takes the key that trusts a conclusive "stable" verdict, and the (p, T) flash gives the same
// state beside the saturation lines with it and without it; the imposed phase reaches 0.97 of the cricondenbar
{
  check(trustOpt.on && trustOpt.bound, 'CoolProp build takes PT_FLASH_TRUST_STABLE_VERDICT');
  let n = 0, worst = 0, tOn = 0, tOff = 0;
  for (const spec of [{ ids: ['R290', 'R601'], w: [0.9, 0.1] }, { ids: ['R601a', 'R1270'], w: [0.5, 0.5] }, { ids: ['R290', 'R600'], w: [0.5, 0.5] }] as FluidSpec[]) {
    const f = fluidOf(spec);
    for (const p of [5e5, 12e5, 25e5]) {
      const sat = f.sat(p); if (!sat) continue;
      for (const T of [sat.Tb - 5, sat.Tb - 1, sat.Tb - 0.2, sat.Tb - 0.05, (sat.Tb + sat.Td) / 2, sat.Td + 0.05, sat.Td + 0.2, sat.Td + 1, sat.Td + 5]) {
        setTrust(false); let t = performance.now(); const a = f.pT(p, T); tOff += performance.now() - t;
        setTrust(true); t = performance.now(); const b = f.pT(p, T); tOn += performance.now() - t;
        n++; worst = Math.max(worst, a && b ? Math.abs(a.h - b.h) : Infinity);
      }
    }
  }
  check(n === 81 && worst < 1e-3, `(p, T) flash beside saturation, ${n} states: the same with the key and without it (max ${worst.toExponential(1)} J/kg; ${tOff.toFixed(0)} -> ${tOn.toFixed(0)} ms)`);
  check(phaseOpt.top === 0.97, 'imposed phase up to 0.97 of the cricondenbar');
  let dT = 0, k = 0;
  for (const spec of [{ ids: ['R290', 'R601'], w: [0.9, 0.1] }, { ids: ['R290', 'R744'], w: [0.8, 0.2] }] as FluidSpec[]) {
    const f = fluidOf(spec) as any, pTop = Math.max(...f.envelope().p);
    for (const x of [0.82, 0.9, 0.96]) {
      phaseOpt.top = 0.8; const A = f.build0(x * pTop, f.Thi); phaseOpt.top = 0.97; const B = f.build0(x * pTop, f.Thi);
      k++; if (A.h.length !== B.h.length) { dT = Infinity; continue; }
      for (let j = 0; j < A.h.length; j++) dT = Math.max(dT, Math.abs(A.T[j] - B.T[j]), Math.abs(A.h[j] - B.h[j]) * 1e-3);
    }
  }
  check(k === 6 && dT < 1e-6, `isobars at 0.82-0.96 of the cricondenbar: imposed phase and unimposed flashes agree (${dT.toExponential(1)} K)`);
}
// the memory budget of the isobars: counted while kept, nothing left after the fluids are dropped
{
  const m = isoMem();
  check(m.nodes > 0 && m.nodes <= m.budget, `isobars kept: ${m.nodes} nodes of ${m.budget}`);
  clearFluids();
  check(isoMem().nodes === 0 && isoMem().fluids === 0, 'no nodes and no fluids left after clearFluids');
}
// the search of the evaporating pressure: CoolProp has no dew point for some mixtures at scattered pressures
// (R290/R152a 50/50: about 4 % of the pressures of the search grid). A bisection that took such a pressure for a
// broken approach ended at a pressure far below the answer (the point at the third cascade temperature: 12.1 bar and
// COP 1.914 between 17.2 and 21.5 bar); the evaporating pressure rises with the cascade temperature
{
  const inp = { ...DEFAULTS, Twi: 100, Two: 150, pRound: 0, pMode: 'opt', cmpMode: 'eta' } as Inputs;
  clearFluids();
  const t = casTable(inp, 'H', { ids: ['R290', 'R152a'], w: [0.5, 0.5] }).filter((x): x is CasPt => typeof x !== 'string');
  const rise = t.every((x, k) => k === 0 || (x.pe > t[k - 1].pe * 1.05 && x.pe < t[k - 1].pe * 1.2 && x.COP > t[k - 1].COP));
  check(t.length >= 6 && rise, `high-circuit table of R290/R152a 50/50: ${t.length} points, the evaporating pressure and COP rise from point to point (${t.map(x => (x.pe / 1e5).toFixed(1)).join(' ')} bar)`);
  // the same answer as the bisection where it meets no such pressure, with the exact isobars
  const spec = { ids: ['R290', 'R600'], w: [0.5, 0.5] }, run = (sec: boolean) => { evapOpt.secant = sec; blendOpt.on = false; clearFluids(); try { return casTable(inp, 'H', spec); } finally { evapOpt.secant = true; blendOpt.on = true; } };
  const a = run(true), b = run(false);
  const same = a.every((x, k) => { const y = b[k]; return typeof x === 'string' ? x === y : typeof y !== 'string' && Math.abs(x.pe / y.pe - 1) < 1e-12 && Math.abs(x.COP / y.COP - 1) < 1e-9; });
  check(same, 'R290/R600 50/50: the search by secant steps gives the pressures of the bisection');
  clearFluids();
}
// saturation states where the flashes of CoolProp give none or a wrong one: around 2.3-2.4 bar the dew point of
// R290/R152a 50/50 fails at most pressures (the QT flash returns hundreds of bar), near 4.42 bar R290/R601a 70/30 kept
// dew temperatures 1.5-2.8 K off. Every pressure has its states and the dew temperature follows a smooth line
{
  clearFluids();
  for (const [spec, pa] of [[{ ids: ['R290', 'R152a'], w: [0.5, 0.5] }, 2.30e5], [{ ids: ['R290', 'R601a'], w: [0.7, 0.3] }, 4.38e5]] as [FluidSpec, number][]) {
    const f = fluidOf(spec), k0 = Math.ceil(Math.log(pa) / 1e-3), S = Array.from({ length: 60 }, (_, j) => f.sat(Math.exp((k0 + j) * 1e-3)));
    let worst = 0, wh = 0;
    for (let j = 1; j + 1 < S.length; j++) { const a = S[j - 1], b = S[j], c = S[j + 1]; if (a && b && c) { worst = Math.max(worst, Math.abs(b.Td - (a.Td + c.Td) / 2), Math.abs(b.Tb - (a.Tb + c.Tb) / 2)); wh = Math.max(wh, Math.abs(b.hd - (a.hd + c.hd) / 2)); } }
    check(S.every(x => !!x) && worst < 2e-3 && wh < 20, `${f.name} at ${(pa / 1e5).toFixed(2)} bar and 6 % above: saturation states at all 60 pressures, off the line of their neighbours by ${worst.toExponential(1)} K, ${wh.toFixed(1)} J/kg`);
  }
  clearFluids();
}
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
