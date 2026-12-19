// refrigerant search over several schemes: the cascade tables against full cascades, the stages of a small search
import { loadCP } from './node_cp';
import { DEFAULTS, solve, casTable, casGrid, casCOP, fluidOf, type CasPt, type Inputs } from '../src/core/cycle';
import { evalSafe, rank, selList, SEL_DEFAULT, type SelRow } from '../src/core/select';
await loadCP();
let bad = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const base = { ...DEFAULTS, Twi: 100, Two: 150 } as Inputs;
{
  // pure fluids, no IHX: the pair estimate at a grid point is the full cascade at that low pressure
  const T = casGrid(base), L = casTable(base, 'L', { ids: ['R290'], w: [1] }), H = casTable(base, 'H', { ids: ['R600'], w: [1] });
  for (const j of [2, 4]) {
    const l = L[j] as CasPt, h = H[j] as CasPt, est = casCOP(l, h);
    const r = solve({ ...base, cyc: 'cascade', fluid: { ids: ['R600'], w: [1] }, fluidL: { ids: ['R290'], w: [1] }, pLMode: 'fixed', pcL: fluidOf({ ids: ['R290'], w: [1] }).pBub(T[j]) / 1e5 }).r;
    ok(r.ok && Math.abs(est - r.COP) < 2e-3, `cascade table R290 → R600 at ${(T[j] - 273.15).toFixed(1)} °C: ${est.toFixed(4)} vs full ${r.COP.toFixed(4)}`);
  }
}
{
  // hydrocarbons only, single-stage + chain + cascade
  const o = { ...SEL_DEFAULT, hc: true, cycs: ['single', 'chainE', 'cascade'] as const } as typeof SEL_DEFAULT, rows: SelRow[] = [];
  let list = selList(o, rows), k = 0;
  while (true) { if (k >= list.length) list = selList(o, rows); if (k >= list.length) break; rows.push(await evalSafe(DEFAULTS, list[k], 1)); k++; }
  const R = rank(rows).filter(r => r.pass), by = (c: string) => R.filter(r => r.cyc === c);
  ok(by('single').length > 3 && by('chainE').length > 3 && by('cascade').length >= 5, `rows by scheme: single ${by('single').length}, chainE ${by('chainE').length}, cascade ${by('cascade').length}`);
  ok(!rank(rows).some(r => r.tab), 'tables of circuits not among the results');
  const c0 = by('cascade')[0];
  ok(!!c0 && !!c0.ex && !!c0.specL, `best cascade ${c0?.name} exact (${c0?.COP.toFixed(4)})`);
  const s = solve({ ...DEFAULTS, cyc: 'cascade', fluid: c0.spec, fluidL: c0.specL!, pMode: 'opt', pLMode: 'opt' }).r;
  ok(s.ok && Math.abs(s.COP - c0.COP) < 1e-6, `taken cascade calculates the same COP: ${s.COP.toFixed(4)}`);
  const s1 = by('single')[0], r1 = solve({ ...DEFAULTS, fluid: s1.spec }).r;
  ok(Math.abs(r1.COP - s1.COP) < 1e-6, `best single ${s1.name} the same as its calculation`);
}
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
