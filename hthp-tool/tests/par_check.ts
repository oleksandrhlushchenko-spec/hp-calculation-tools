// Parallel optimizer (NeedBatch / evalPar) against the serial one: the same result, and the number of rounds
import { loadCP } from './node_cp';
import { DEFAULTS, solve, setPar, NeedBatch, evalPar, type Inputs } from '../src/core/cycle';
await loadCP();
let wall = 0, sumE = 0;
function solvePar(inp: Inputs, k: number): { s: ReturnType<typeof solve>; rounds: number; evals: number } {
  const pre = new Map<string, Map<number, unknown>>(); let rounds = 0, evals = 0; wall = 0; sumE = 0;
  for (;;) {
    setPar({ k, pre });
    try { return { s: solve(inp), rounds, evals }; }
    catch (e) {
      if (!(e instanceof NeedBatch)) throw e;
      rounds++; evals += e.ps.length;
      setPar(null);
      const m = pre.get(e.key) ?? new Map<number, unknown>(); pre.set(e.key, m);
      const ts: number[] = [];
      for (const p of e.ps) { const t = Date.now(); m.set(p, structuredClone(evalPar(inp, e.key, p))); ts.push(Date.now() - t); }
      sumE += ts.reduce((x, y) => x + y, 0); wall += Math.max(Math.max(...ts), ts.reduce((x, y) => x + y, 0) / k);
    } finally { setPar(null); }
  }
}
const cases: [string, Partial<Inputs>, number][] = [
  ['R290 single', {}, 2e-5], ['R290 ihx', { ihx: 'on' }, 2e-5], ['R290/R601 90/10', { fluid: { ids: ['R290', 'R601'], w: [0.9, 0.1] } }, 2e-5],
  ['R290/R134a 90/10', { fluid: { ids: ['R290', 'R134a'], w: [0.9, 0.1] } }, 2e-5],
  ['cascade R600/R290', { cyc: 'cascade', fluid: { ids: ['R600'], w: [1] }, Twi: 100, Two: 150 }, 1e-4],
  ['cascade fixed pL', { cyc: 'cascade', fluid: { ids: ['R600'], w: [1] }, Twi: 100, Two: 150, pLMode: 'fixed', pcL: 25 }, 1e-4],
  ['cascade ihx tespy', { cyc: 'cascade', ihx: 'on', eps: 0.5, pMode: 'fixed', pc: 52 }, 1e-4],
  ['R744 p max 150', { fluid: { ids: ['R744'], w: [1] }, Tsi: 20, Tso: 15, Twi: 30, Two: 90, pMax: 150, TdMax: 250 }, 2e-5],
  ['R1233zd 70-175', { fluid: { ids: ['R1233zd(E)'], w: [1] }, Two: 175, dTc: 5, scMin: 20 }, 2e-5],
];
if (process.env.BIG) cases.push(['Alex cascade', { cyc: 'cascade', fluid: { ids: ['R601a', 'R1270'], w: [0.5, 0.5] }, fluidL: { ids: ['R1270', 'R744'], w: [0.25, 0.75] }, srcM: 'air', Tsi: -7, Twi: 100, Two: 175, ihx: 'on', ihxL: 'on' }, 1e-4]);
let bad = 0;
for (const [n, p, tol] of cases) {
  const inp = { ...DEFAULTS, ...p } as Inputs;
  const t0 = Date.now(), a = solve(inp).r, t1 = Date.now();
  const K = +(process.env.K ?? 4), b = solvePar(inp, K), t2 = Date.now();
  const d = a.ok && b.s.r.ok ? Math.abs(b.s.r.COP / a.COP - 1) : NaN;
  // the parallel optimizer tries more pressures and may end on a slightly better optimum
  const ok = (a.ok === b.s.r.ok) && (!a.ok ? a.err === b.s.r.err : d < tol || (b.s.r.COP > a.COP && d < 5 * tol));
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'BAD ', n.padEnd(20), a.ok ? a.COP.toFixed(5) : a.err, b.s.r.ok ? b.s.r.COP.toFixed(5) : b.s.r.err, `d ${d.toExponential(1)}`, `rounds ${b.rounds} evals ${b.evals}`, `serial ${t1 - t0} ms, replay total ${t2 - t1} ms, est. parallel evals ${wall.toFixed(0)} ms (sum ${sumE} ms)`);
}
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
