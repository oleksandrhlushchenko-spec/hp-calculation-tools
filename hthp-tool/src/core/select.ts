// Search of the refrigerant for the single-stage cycle: every pure fluid of the list and, on request, the binary
// mixtures of a chosen main component with every other fluid in steps of 10 % by mass; each candidate runs at its
// own optimum high pressure under the current conditions. Ranking by COP; a candidate whose evaporating pressure is
// below the given minimum (vacuum) is shown but not ranked.
import { clearFluids, solve, type Inputs } from './cycle';
import { FLUIDS, CLASSES, flamRank, specName, specSafety, timeLimit, timeLimitHit, type FluidSpec, type SafetyClass } from './fluid';
import { cpHealthy, reloadCP } from './cp';

/** peMin, bar; cls: the safety classes allowed; hc: hydrocarbons only; syn: synthetic only; gwpMax: the highest GWP (null: no limit);
 *  tern: after the binary mixtures, ternary ones of the main component with two of its np best partners */
export interface SelOpts { mix: boolean; main: string; peMin: number; cls: SafetyClass[]; hc: boolean; syn?: boolean; gwpMax: number | null; tern?: boolean; np?: number }
export const SEL_DEFAULT: SelOpts = { mix: false, main: 'R290', peMin: 1, cls: [...CLASSES], hc: false, syn: false, gwpMax: null, tern: false, np: 4 };
export interface SelRow {
  spec: FluidSpec; name: string; ok: boolean; err?: string; pass: boolean; why?: string;
  COP: number; etaEx: number; pc: number; pe: number; T2: number; vs: number; eco: boolean; limited: boolean;
  cls: SafetyClass; gwp: number; est: boolean;
  /** calculation time, ms */
  ms?: number;
  /** a pair without CoolProp data, on the estimated mixing rule */
  bip?: boolean;
}
// the filters of class, kind and GWP leave a candidate out before it is calculated
const filt = (o: SelOpts) => (f: FluidSpec) => { const q = specSafety(f); return (o.cls ?? CLASSES).includes(q.cls) && (!o.hc || q.hc) && (!o.syn || q.syn) && (o.gwpMax == null || q.gwp <= o.gwpMax + 1e-9); };
export function candidates(o: SelOpts): FluidSpec[] {
  const ok = filt(o);
  const out: FluidSpec[] = FLUIDS.map(f => ({ ids: [f.id], w: [1] })).filter(ok);
  if (o.mix && FLUIDS.some(f => f.id === o.main && !f.nomix))
    for (const f of FLUIDS) if (f.id !== o.main && !f.nomix) for (let k = 1; k <= 9; k++) { const s = { ids: [o.main, f.id], w: [1 - k / 10, k / 10] }; if (ok(s)) out.push(s); }
  return out;
}
// ------------------------------------------------------------------ ternary mixtures
// Stage 1: the pure fluids and the binary mixtures (candidates). Stage 2: the np partners whose best binary mixture
// with the main component has the highest COP; every triple main + two of them on a 10 % grid, each at least 10 %.
// Stage 3: the best triple refined on a 5 % grid (its 8 neighbours). Every stage follows from the rows of the one
// before, so the list can be rebuilt from the rows alone (the worker is restarted after a stuck candidate).
export const tern = (o: SelOpts) => !!(o.mix && o.tern);
export const npOf = (o: SelOpts) => Math.max(2, Math.min(8, Math.round(o.np ?? 4)));
export interface SelStages { nb: number; partners: string[]; nt: number; nr: number; best?: SelRow }
const key = (f: FluidSpec) => f.ids.join('|') + ':' + f.w.map(w => Math.round(w * 1000)).join('|');
const good = (r: SelRow) => r.ok && r.pass;
/** the partners: the best binary row of each other component, by COP */
export function partners(o: SelOpts, rows: SelRow[]): string[] {
  const best = new Map<string, number>();
  for (const r of rows) if (good(r) && r.spec.ids.length === 2 && r.spec.ids[0] === o.main) { const id = r.spec.ids[1]; best.set(id, Math.max(best.get(id) ?? -1, r.COP)); }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, npOf(o)).map(e => e[0]);
}
function ternGrid(o: SelOpts, ps: string[]): FluidSpec[] {
  const ok = filt(o), out: FluidSpec[] = [];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++)
    for (let a = 1; a <= 8; a++) for (let b = 1; a + b <= 9; b++) { const s = { ids: [o.main, ps[i], ps[j]], w: [a / 10, b / 10, (10 - a - b) / 10] }; if (ok(s)) out.push(s); }
  return out;
}
function refine(o: SelOpts, rows: SelRow[], done: Set<string>): FluidSpec[] {
  const b0 = rows.filter(r => good(r) && r.spec.ids.length === 3).sort((a, b) => b.COP - a.COP)[0];
  if (!b0) return [];
  const ok = filt(o), w0 = b0.spec.w.map(x => Math.round(x * 20)), out: FluidSpec[] = [];
  for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
    const a = w0[0] + da, b = w0[1] + db, c = 20 - a - b;
    if ((da || db) && a >= 1 && b >= 1 && c >= 1) { const s = { ids: b0.spec.ids, w: [a / 20, b / 20, c / 20] }; if (ok(s) && !done.has(key(s))) out.push(s); }
  }
  return out;
}
/** the list of the search as far as the rows so far define it */
export function selList(o: SelOpts, rows: SelRow[]): FluidSpec[] {
  const base = candidates(o);
  if (!tern(o) || rows.length < base.length) return base;
  const grid = ternGrid(o, partners(o, rows.slice(0, base.length)));
  const l2 = base.concat(grid);
  if (rows.length < l2.length || !grid.length) return l2;
  return l2.concat(refine(o, rows.slice(base.length, l2.length), new Set(l2.map(key))));
}
/** the expected number of candidates before the binary stage has shown the partners */
export function selCount(o: SelOpts): number {
  const n = candidates(o).length;
  if (!tern(o)) return n;
  const p = npOf(o);
  return n + p * (p - 1) / 2 * 36 + 8;
}
/** what each stage holds so far */
export function selStages(o: SelOpts, rows: SelRow[]): SelStages {
  const nb = candidates(o).length, ps = rows.length >= nb ? partners(o, rows.slice(0, nb)) : [];
  const nt = ps.length ? ternGrid(o, ps).length : 0;
  const t = rows.slice(nb).filter(r => good(r) && r.spec.ids.length === 3).sort((a, b) => b.COP - a.COP);
  return { nb, partners: ps, nt, nr: Math.max(0, rows.length - nb - nt), best: t[0] };
}

/** time limit for one candidate, ms; a usual mixture takes about 1 s */
export const SEL_LIMIT_MS = 8000;
export function evalCandidate(inp: Inputs, spec: FluidSpec, peMin: number): SelRow {
  const name = specName(spec), q = specSafety(spec), sf = { cls: q.cls, gwp: q.gwp, est: q.est };
  const bad = (err: string): SelRow => ({ spec, name, ok: false, err, pass: false, COP: NaN, etaEx: NaN, pc: NaN, pe: NaN, T2: NaN, vs: NaN, eco: false, limited: false, ...sf });
  let s; const t0 = Date.now();
  timeLimit(spec.ids.length > 2 ? SEL_LIMIT_MS * 2 : SEL_LIMIT_MS);
  try { s = solve({ ...inp, cyc: 'single', fluid: spec, pMode: 'opt', cmpMode: 'eta' }); } catch (e) { s = String((e as Error)?.message ?? e); }
  finally { timeLimit(Infinity); }
  if (timeLimitHit()) { clearFluids(); return bad('sel.slowmix'); }
  if (typeof s === 'string') return bad('err.calc: ' + s);
  const r = s.r;
  if (!r.ok) return bad(r.err ?? 'err.calc');
  const c = r.circuits[0], p1 = c.pts['1'], vs = p1 && p1.d > 0 ? p1.m / p1.d * 3600 / (r.Qh / 1e3) : NaN;
  // a wet compression (an overhanging fluid with too little superheat) is shown but not ranked: its COP is too high
  const wet = r.warn.includes('w.wetd'), pass = c.pe >= peMin * 1e5 && !wet;
  return { spec, name, ok: true, pass, why: pass ? undefined : wet ? 'sel.wet' : 'sel.vac', COP: r.COP, etaEx: r.etaEx, pc: c.pc, pe: c.pe, T2: r.T2max, vs, eco: !!c.pts['mx'], limited: s.limited, bip: r.warn.includes('w.bipest'), ms: Date.now() - t0, ...sf };
}
/** ranking: candidates that pass by COP, then those below the evaporating pressure, then those without a result */
/** what the table can be ordered by; pr = pressure ratio p_h / p_e */
export type SelKey = 'name' | 'cls' | 'gwp' | 'COP' | 'etaEx' | 'pc' | 'pe' | 'pr' | 'T2' | 'vs';
export interface SelSort { k: SelKey; desc: boolean }
/** the natural direction of each reading: the better one first */
export const SEL_DESC: Record<SelKey, boolean> = { name: false, cls: false, gwp: false, COP: true, etaEx: true, pc: false, pe: true, pr: false, T2: false, vs: false };
export const selVal = (x: SelRow, k: SelKey): number => (k === 'pr' ? x.pc / x.pe : k === 'name' ? 0 : k === 'cls' ? flamRank(x.cls) : x[k]);
/** rows that pass the filter first, then those below the evaporating pressure, then those that failed;
 *  within a group by the chosen reading (COP by default) */
export function rank(rows: SelRow[], so: SelSort = { k: 'COP', desc: true }): SelRow[] {
  const g = (x: SelRow) => (x.pass ? 0 : x.ok ? 1 : 2);
  const by = (a: SelRow, b: SelRow): number => {
    if (so.k === 'name') return (so.desc ? -1 : 1) * a.name.localeCompare(b.name);
    if (so.k !== 'cls' && so.k !== 'gwp' && (!a.ok || !b.ok)) return 0;
    const d = selVal(a, so.k) - selVal(b, so.k);
    return so.desc ? -d : d;
  };
  return [...rows].sort((a, b) => g(a) - g(b) || by(a, b) || (b.COP || 0) - (a.COP || 0) || a.name.localeCompare(b.name));
}
/** a candidate that failed inside CoolProp rather than on the cycle: a broken module memory or a CoolProp exception */
const CP_FAIL = /memory access|abort|getWasmTableEntry|vector|RuntimeError|unreachable|table index|out of bounds/i;
const cpFailed = (r: SelRow) => { const e = r.err ?? ''; return !r.ok && e !== 'sel.slowmix' && !/binary pair/i.test(e) && (CP_FAIL.test(e) || /^err\.(fluid|calc|cp)\b/.test(e) || !e.startsWith('err.')); };
/** one candidate, then a check of CoolProp. A candidate that fails inside CoolProp, or leaves the module broken, runs
 *  once more on a fresh module: such a failure often comes from the candidates before it in the same module, so the
 *  result does not depend on the order of the search (nor on how the candidates are shared between workers). Only a
 *  candidate that fails on a fresh module too is reported as one CoolProp cannot compute. */
export async function evalSafe(inp: Inputs, spec: FluidSpec, peMin: number): Promise<SelRow> {
  let row = evalCandidate(inp, spec, peMin);
  if (cpHealthy() && !cpFailed(row)) return row;
  if (!(await reloadCP())) return { ...row, ok: false, pass: false, err: 'sel.cpfail', COP: NaN };
  row = evalCandidate(inp, spec, peMin);
  if (!cpHealthy()) { row = { ...row, ok: false, pass: false, err: 'sel.cpfail', COP: NaN }; await reloadCP(); }
  return row;
}
