// Search of the refrigerant: every pure fluid of the list and, on request, the binary mixtures of a chosen main
// component with every other fluid in steps of 10 % by mass; each candidate runs at its own optimum high pressure
// under the current conditions. The schemes chosen run one after another: the single-stage cycle and the chains with
// one fluid in every machine, the cascade with a pair of fluids (see the cascade stages below). Ranking by COP over
// all schemes; a candidate whose evaporating pressure is below the given minimum (vacuum) is shown but not ranked.
import { clearFluids, solve, casTable, casCOP, CAS_NT, CAS_SKIP, type CasPt, type CycleType, type Inputs } from './cycle';
import { FLUIDS, CLASSES, flamRank, specName, specSafety, timeLimit, timeLimitHit, type FluidSpec, type SafetyClass } from './fluid';
import { cpHealthy, reloadCP } from './cp';

/** peMin, bar; cls: the safety classes allowed; hc: hydrocarbons only; syn: synthetic only; gwpMax: the highest GWP (null: no limit);
 *  tern: after the binary mixtures, ternary ones of the main component with two of its np best partners */
export interface SelOpts { mix: boolean; main: string; peMin: number; cls: SafetyClass[]; hc: boolean; syn?: boolean; gwpMax: number | null; tern?: boolean; np?: number;
  /** the schemes to search, in this order (none: the single-stage cycle) */
  cycs?: CycleType[] }
export const SEL_DEFAULT: SelOpts = { mix: false, main: 'R290', peMin: 1, cls: [...CLASSES], hc: false, syn: false, gwpMax: null, tern: false, np: 4, cycs: ['single'] };
export const SEL_CYCS: CycleType[] = ['single', 'chainE', 'chainEC', 'chainC', 'cascade'];
/** the schemes of a search in their order */
export const selCycs = (o: SelOpts): CycleType[] => { const c = SEL_CYCS.filter(x => (o.cycs ?? ['single']).includes(x)); return c.length ? c : ['single']; };
/** the stage of a job: b binary (or pure), t ternary grid, r its refinement, e exact pass; cascade: TL / TH tables of
 *  the low / high circuit (the high one on the points CAS_FIRST of the grid), RH the other points of the high tables
 *  that can reach the leading pairs, tL / tH / rH the same for ternary mixtures, c cascades of the leading pairs,
 *  e their exact runs */
export type SelSt = 'b' | 't' | 'r' | 'e' | 'TL' | 'TH' | 'RH' | 'tL' | 'tH' | 'rH' | 'c';
/** a job whose result is a table of one circuit */
export const isTabSt = (x?: string) => x === 'TL' || x === 'TH' || x === 'RH' || x === 'tL' || x === 'tH' || x === 'rH';
export interface SelRow {
  spec: FluidSpec; name: string; ok: boolean; err?: string; pass: boolean; why?: string;
  COP: number; etaEx: number; pc: number; pe: number; T2: number; vs: number; eco: boolean; limited: boolean;
  cls: SafetyClass; gwp: number; est: boolean;
  /** calculation time, ms */
  ms?: number;
  /** a pair without CoolProp data, on the estimated mixing rule */
  bip?: boolean;
  /** a mixture from the pressure-grid search only (its optimum not polished); ex: the exact run of a leading mixture */
  rough?: boolean; ex?: boolean;
  /** the scheme (none: single-stage) and the stage of the job; a cascade: the low-circuit fluid (spec is the high one) */
  cyc?: CycleType; st?: SelSt; specL?: FluidSpec;
  /** a table of one circuit over the grid of cascade temperatures (not shown in the results) */
  tab?: (CasPt | string)[];
}
/** a row of the results (not a table of a cascade circuit) */
export const shown = (r: SelRow) => !r.tab;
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
// with the main component has the highest COP; every triple main + two of them on a 10 % grid, each at least 10 %,
// and (single-stage cycle and chains) the binary mixtures of every two partners, the side of the triangle without the
// main component.
// Stage 3: the best triple refined on a 5 % grid (its 8 neighbours). Every stage follows from the rows of the one
// before, so the list can be rebuilt from the rows alone (the worker is restarted after a stuck candidate).
export const tern = (o: SelOpts) => !!(o.mix && o.tern);
export const npOf = (o: SelOpts) => Math.max(2, Math.min(8, Math.round(o.np ?? 4)));
export interface SelStages { nb: number; partners: string[]; nt: number; nr: number; ne: number; best?: SelRow }
const key = (f: FluidSpec) => f.ids.join('|') + ':' + f.w.map(w => Math.round(w * 1000)).join('|');
// ------------------------------------------------------------------ exact pass
// Every candidate runs first on the pressure grid of the search mode alone; a mixture would then have its optimum
// polished exactly, which costs about a fifth of the search. The polish runs only for the mixtures that lead: the
// EXACT_TOP best rows that pass and every row within EXACT_TOL of the last of them (a pure fluid is exact already).
// On the binary search of R290 (162 candidates) the exact top 20 lay within the top 22 of the grid results and the grid
// COP was within 0.45 % of the exact one.
export const EXACT_TOP = 25, EXACT_TOL = 0.01;
/** a candidate of the exact pass: the same fluid, marked */
export type SelSpec = FluidSpec & { ex?: boolean; cyc?: CycleType; st?: SelSt; L?: FluidSpec };
/** the identity of a result: scheme, fluid and (cascade) low-circuit fluid */
const rkey = (r: SelRow) => (r.cyc ?? 'single') + '#' + key(r.spec) + (r.specL ? '>' + key(r.specL) : '');
function exactList(rows: SelRow[], cyc: CycleType): SelSpec[] {
  const g = rows.filter(good).sort((a, b) => b.COP - a.COP || rkey(a).localeCompare(rkey(b)));
  if (!g.length) return [];
  const lim = g[Math.min(EXACT_TOP, g.length) - 1].COP * (1 - EXACT_TOL);
  return g.filter((r, k) => (k < EXACT_TOP || r.COP >= lim) && r.spec.ids.length > 1 && r.rough).map(r => ({ ids: [...r.spec.ids], w: [...r.spec.w], ex: true, cyc, st: 'e' as const }));
}
/** the rows as shown: the exact run of a mixture takes the place of its grid row */
export function mergeRows(rows: SelRow[]): SelRow[] {
  const vis = rows.filter(shown), ex = new Set<string>();
  for (const r of vis) if (r.ex) ex.add(rkey(r));
  if (!ex.size) return vis;
  return vis.filter(r => r.ex || !ex.has(rkey(r)));
}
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
/** the binary mixtures of two partners on the 10 % grid: the side of the composition triangle without the main
 *  component, so that the triangle of a triple is calculated over the whole of it (the optimum can lie next to that
 *  side: R1270 / R600 / R600a 5/85/10) */
function ternEdge(o: SelOpts, ps: string[]): FluidSpec[] {
  const ok = filt(o), out: FluidSpec[] = [];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++)
    for (let a = 1; a <= 9; a++) { const s = { ids: [ps[i], ps[j]], w: [a / 10, (10 - a) / 10] }; if (ok(s)) out.push(s); }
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
const ofSt = (rows: SelRow[], ...sts: SelSt[]) => rows.filter(r => sts.includes(r.st ?? 'b'));
const mk = (cyc: CycleType, st: SelSt) => (f: FluidSpec): SelSpec => ({ ids: f.ids, w: f.w, cyc, st });
/** one scheme with one fluid (single-stage, chains): the grid stages, then the exact pass of the leading mixtures;
 *  the list as far as the rows so far define it, and whether the scheme is complete */
function plainList(o: SelOpts, cyc: CycleType, rows: SelRow[]): { list: SelSpec[]; done: boolean } {
  let list = candidates(o).map(mk(cyc, 'b'));
  if (ofSt(rows, 'b').length < list.length) return { list, done: false };
  if (tern(o)) {
    const ps = partners(o, ofSt(rows, 'b')), grid = [...ternGrid(o, ps), ...ternEdge(o, ps)].map(mk(cyc, 't'));
    list = list.concat(grid);
    if (grid.length) {
      if (ofSt(rows, 't').length < grid.length) return { list, done: false };
      const rf = refine(o, ofSt(rows, 't'), new Set(list.map(key))).map(mk(cyc, 'r'));
      list = list.concat(rf);
      if (ofSt(rows, 'r').length < rf.length) return { list, done: false };
    }
  }
  if (!o.mix) return { list, done: true };
  const ex = exactList(ofSt(rows, 'b', 't', 'r'), cyc);
  return { list: list.concat(ex), done: ofSt(rows, 'e').length >= ex.length };
}
// ------------------------------------------------------------------ cascade
// Every pair of a low and a high fluid would be too many cascades. Each candidate is calculated as the low and as the
// high circuit alone over a grid of cascade temperatures (casTable, one job per candidate and circuit). The COP of
// every pair follows from the two tables at each temperature of the grid; the best temperature gives the pair its
// estimate (on the tables of the defaults within 0.1 % of the full cascade, with mixtures within about 0.5 %).
// The CAS_TOP pairs of the best estimates (and those within CAS_TOL of the last of them, at most CAS_MAX) run as full
// cascades on the pressure grid with isobars rounded to 1 kPa, the CAS_EX best of these exact. Ternary mixtures: the
// np partners of the main component that give each circuit its best pairs, their triples on the 10 % grid as tables.
// The table of a high circuit is most of the work (a mixture about 1 s), so it is made in two passes: all candidates
// on the points CAS_FIRST of the grid, then the points left (stage RH, ternary rH) only for the candidates whose best
// pair on the first points comes within CAS_REF of the last leading pair (CAS_REF_EDGE where the table ends between
// two of the first points), and for those without any point whose
// failures differ along the grid (a window between two failing points is possible). The estimate of a pair varies
// smoothly along the grid, so the points left cannot lift another candidate over that margin; the leading pairs are
// the same as with whole tables for all (R290 binary mixtures, water 100 → 150 °C: 48 of 48 in the same order).
export const CAS_TOP = 30, CAS_TOL = 0.005, CAS_MAX = 60, CAS_EX = 10, CAS_REF = 0.03, CAS_REF_EDGE = 0.08;
/** the points of the grid in the first pass of a high-circuit table */
export const CAS_FIRST = Array.from({ length: CAS_NT }, (_, k) => k).filter(k => k % 3 === 0 || k === CAS_NT - 1);
const CAS_REST = Array.from({ length: CAS_NT }, (_, k) => k).filter(k => !CAS_FIRST.includes(k));
const tabOk = (r: SelRow) => !!r.tab && r.tab.some(x => typeof x !== 'string');
/** the estimate of a pair from the tables: the best COP over the grid, both evaporating pressures at least peMin */
function pairCOP(L: SelRow, H: SelRow, peMin: number): number {
  let best = -1;
  const a = L.tab!, b = H.tab!;
  for (let k = 0; k < Math.min(a.length, b.length); k++) {
    const x = a[k], y = b[k];
    if (typeof x === 'string' || typeof y === 'string' || x.pe < peMin * 1e5 || y.pe < peMin * 1e5) continue;
    const c = casCOP(x, y);
    if (c > best) best = c;
  }
  return best;
}
/** the tables of one circuit, a high one with the points of its second pass (when it had one) */
function tabsOf(rows: SelRow[], c: 'L' | 'H'): SelRow[] {
  const first = rows.filter(r => r.st === 'T' + c || r.st === 't' + c);
  if (c === 'L') return first.filter(tabOk);
  const rest = new Map(rows.filter(r => r.st === 'RH' || r.st === 'rH').map(r => [key(r.spec), r]));
  return first.map(r => {
    const q = rest.get(key(r.spec));
    return q?.tab?.length ? { ...r, tab: (r.tab ?? []).map((x, k) => (x === CAS_SKIP ? q.tab![k] ?? x : x)) } : r;
  }).filter(tabOk);
}
type Pair = { L: SelRow; H: SelRow; c: number; k: string };
function allPairs(o: SelOpts, Ls: SelRow[], Hs: SelRow[]): Pair[] {
  const all: Pair[] = [];
  for (const L of Ls) for (const H of Hs) { const c = pairCOP(L, H, o.peMin); if (c > 0) all.push({ L, H, c, k: key(L.spec) + '>' + key(H.spec) }); }
  return all.sort((a, b) => b.c - a.c || a.k.localeCompare(b.k));
}
function casPairs(o: SelOpts, rows: SelRow[]): Pair[] {
  const all = allPairs(o, tabsOf(rows, 'L'), tabsOf(rows, 'H'));
  if (!all.length) return [];
  const lim = all[Math.min(CAS_TOP, all.length) - 1].c * (1 - CAS_TOL);
  return all.filter((p, k) => k < CAS_MAX && (k < CAS_TOP || p.c >= lim));
}
/** partners of the main component in one circuit: by the best pair its binary mixtures give */
function partnerBest(o: SelOpts, rows: SelRow[], c: 'L' | 'H'): [string, number][] {
  const other = tabsOf(rows, c === 'L' ? 'H' : 'L'), best = new Map<string, number>();
  for (const r of tabsOf(rows, c)) {
    if (r.spec.ids.length !== 2 || r.spec.ids[0] !== o.main) continue;
    let m = -1; for (const q of other) m = Math.max(m, c === 'L' ? pairCOP(r, q, o.peMin) : pairCOP(q, r, o.peMin));
    if (m > 0) best.set(r.spec.ids[1], Math.max(best.get(r.spec.ids[1]) ?? -1, m));
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, npOf(o));
}
const casPartners = (o: SelOpts, rows: SelRow[], c: 'L' | 'H'): string[] => partnerBest(o, rows, c).map(e => e[0]);
/** the high-circuit tables of the stage `st` that need the points left of their grid: `rows` hold the tables so far
 *  (those of `st` on their first points). In the order of the candidates, so the list does not depend on the order
 *  the rows came in. */
function casRefine(o: SelOpts, rows: SelRow[], st: 'TH' | 'tH'): SelSpec[] {
  if (!CAS_REST.length) return [];
  const all = allPairs(o, tabsOf(rows, 'L'), tabsOf(rows, 'H'));
  // the bar: the last leading pair; with ternary mixtures to come, also the last partner of the high circuit
  let bar = all.length ? all[Math.min(CAS_TOP, all.length) - 1].c : Infinity;
  if (st === 'TH' && tern(o)) { const pb = partnerBest(o, rows, 'H'); if (pb.length) bar = Math.min(bar, pb[Math.min(npOf(o), pb.length) - 1][1]); }
  const best = new Map<string, number>();
  for (const p of all) { const k = key(p.H.spec); if (!best.has(k)) best.set(k, p.c); }
  return rows.filter(r => r.st === st).filter(r => {
    const t = r.tab ?? [];
    if (!t.includes(CAS_SKIP)) return false;
    const b = best.get(key(r.spec));
    // a table that fails on some of its first points ends between two of them: the points left may reach further
    // along the grid, so its margin is wider
    if (b !== undefined) return b >= bar * (1 - (t.some(x => typeof x === 'string' && x !== CAS_SKIP) ? CAS_REF_EDGE : CAS_REF));
    // no pair on the first points: a candidate with a point of its own stays out by its pressure or its partners;
    // one without any point may have a window between two different failures
    if (tabOk(r)) return false;
    return new Set(t.filter(x => x !== CAS_SKIP)).size > 1;
  }).map((r): SelSpec => ({ ids: r.spec.ids, w: r.spec.w, cyc: 'cascade', st: st === 'TH' ? 'RH' : 'rH' }));
}
function casList(o: SelOpts, rows: SelRow[]): { list: SelSpec[]; done: boolean } {
  const base = candidates(o);
  let list = [...base.map(mk('cascade', 'TL')), ...base.map(mk('cascade', 'TH'))];
  if (ofSt(rows, 'TL', 'TH').length < list.length) return { list, done: false };
  const r1 = casRefine(o, ofSt(rows, 'TL', 'TH'), 'TH');
  list = list.concat(r1);
  if (ofSt(rows, 'RH').length < r1.length) return { list, done: false };
  if (tern(o)) {
    const bin = ofSt(rows, 'TL', 'TH', 'RH');
    const g = [...ternGrid(o, casPartners(o, bin, 'L')).map(mk('cascade', 'tL')), ...ternGrid(o, casPartners(o, bin, 'H')).map(mk('cascade', 'tH'))];
    list = list.concat(g);
    if (ofSt(rows, 'tL', 'tH').length < g.length) return { list, done: false };
    const r2 = casRefine(o, ofSt(rows, 'TL', 'TH', 'RH', 'tL', 'tH'), 'tH');
    list = list.concat(r2);
    if (ofSt(rows, 'rH').length < r2.length) return { list, done: false };
  }
  const pr = casPairs(o, rows).map((p): SelSpec => ({ ids: p.H.spec.ids, w: p.H.spec.w, L: p.L.spec, cyc: 'cascade', st: 'c' }));
  list = list.concat(pr);
  if (ofSt(rows, 'c').length < pr.length) return { list, done: false };
  const ex = ofSt(rows, 'c').filter(good).sort((a, b) => b.COP - a.COP || rkey(a).localeCompare(rkey(b))).slice(0, CAS_EX)
    .map((r): SelSpec => ({ ids: r.spec.ids, w: r.spec.w, L: r.specL, cyc: 'cascade', st: 'e', ex: true }));
  return { list: list.concat(ex), done: ofSt(rows, 'e').length >= ex.length };
}
/** the list of the search as far as the rows so far define it: the schemes one after another, each with its stages
 *  (a stage starts when the one before it is complete: its list follows from those rows) */
export function selList(o: SelOpts, rows: SelRow[]): SelSpec[] {
  let out: SelSpec[] = [];
  for (const c of selCycs(o)) {
    const rs = rows.filter(r => (r.cyc ?? 'single') === c), g = c === 'cascade' ? casList(o, rs) : plainList(o, c, rs);
    out = out.concat(g.list);
    if (!g.done) break;
  }
  return out;
}
/** the expected number of jobs before the stages have shown their lists */
export function selCount(o: SelOpts): number {
  const n = candidates(o).length, p = npOf(o), nt = tern(o) ? p * (p - 1) / 2 * 36 : 0;
  const ne = tern(o) ? p * (p - 1) / 2 * 9 : 0;
  return selCycs(o).reduce((s, c) => s + (c === 'cascade' ? 2 * n + Math.ceil(n / 5) + 2 * nt + Math.ceil(nt / 5) + CAS_TOP + CAS_EX : n + (tern(o) ? nt + ne + 8 : 0) + (o.mix ? EXACT_TOP : 0)), 0);
}
/** what each stage of one scheme with one fluid holds so far */
export function selStages(o: SelOpts, rows0: SelRow[], cyc: CycleType = 'single'): SelStages {
  const rows = rows0.filter(r => (r.cyc ?? 'single') === cyc);
  const nb = candidates(o).length, b = ofSt(rows, 'b'), ps = b.length >= nb ? partners(o, b) : [];
  const nt = ps.length ? ternGrid(o, ps).length + ternEdge(o, ps).length : 0;
  const ne = ofSt(rows, 'e').length;
  const t = mergeRows(ofSt(rows, 't', 'r', 'e')).filter(r => good(r) && r.spec.ids.length === 3).sort((a, b) => b.COP - a.COP);
  return { nb, partners: ps, nt, nr: ofSt(rows, 'r').length, ne, best: t[0] };
}

/** time limit for one candidate, ms; a usual mixture takes about 1 s */
export const SEL_LIMIT_MS = 8000;
const worse = (a: SafetyClass, b: SafetyClass) => (flamRank(b) > flamRank(a) ? b : a);
/** the identity and safety of a job's row: a cascade is named low → high, its class the worse and its GWP the higher
 *  of its two fluids */
function rowBase(j: SelSpec): Pick<SelRow, 'spec' | 'name' | 'cls' | 'gwp' | 'est' | 'cyc' | 'st' | 'specL' | 'ex' | 'rough'> {
  const spec: FluidSpec = { ids: j.ids, w: j.w }, cyc = j.cyc ?? 'single', st = j.st ?? 'b', q = specSafety(spec);
  const tab = isTabSt(st), ex = !!j.ex;
  const rough = !tab && !ex && (cyc === 'cascade' ? st === 'c' : spec.ids.length > 1);
  const b = { spec, name: specName(spec), cls: q.cls, gwp: q.gwp, est: q.est, cyc, st, ...(ex ? { ex } : {}), ...(rough ? { rough } : {}) };
  if (!j.L) return b;
  const qL = specSafety(j.L);
  return { ...b, specL: j.L, name: specName(j.L) + ' → ' + specName(spec), cls: worse(q.cls, qL.cls), gwp: Math.max(q.gwp, qL.gwp), est: q.est || qL.est };
}
/** the row of a job that gave no result (also a stuck worker's) */
export function failRow(j: SelSpec, err: string): SelRow {
  const b = rowBase(j);
  return { ...b, ok: false, err, pass: false, COP: NaN, etaEx: NaN, pc: NaN, pe: NaN, T2: NaN, vs: NaN, eco: false, limited: false, ...(isTabSt(b.st) ? { tab: [] } : {}) };
}
/** time limit of a job, ms: a candidate of the single-stage cycle (a usual mixture about 1 s); a chain or cascade
 *  takes several times that; a table, per point of its grid */
const limOf = (j: SelSpec) => {
  const k = (j.ids.length > 2 || (j.L?.ids.length ?? 0) > 2 ? 2 : 1) * SEL_LIMIT_MS;
  return isTabSt(j.st) ? k : (j.cyc ?? 'single') === 'single' ? k : 4 * k;
};
export function evalCandidate(inp: Inputs, j: SelSpec, peMin: number): SelRow {
  const b = rowBase(j), spec = b.spec, cyc = b.cyc!, t0 = Date.now();
  if (isTabSt(b.st)) {
    // a table of one circuit of a cascade: its result is the table (its best COP for the stage display)
    const H = b.st!.endsWith('H'), only = b.st === 'RH' || b.st === 'rH' ? CAS_REST : H ? CAS_FIRST : undefined;
    const tab = casTable({ ...inp, pRound: 0, pMode: 'opt', cmpMode: 'eta', selNoTd: true }, H ? 'H' : 'L', spec, limOf(j), only);
    if (tab.some(x => x === 'sel.slowmix')) clearFluids();
    const ok = tab.filter((x): x is CasPt => typeof x !== 'string');
    return { ...b, ok: ok.length > 0, pass: ok.length > 0, err: ok.length ? undefined : tab.find(x => x !== CAS_SKIP) as string ?? 'err.casL', COP: ok.length ? Math.max(...ok.map(x => x.COP)) : NaN,
      etaEx: NaN, pc: NaN, pe: NaN, T2: NaN, vs: NaN, eco: false, limited: false, tab, ms: Date.now() - t0 };
  }
  const bad = (err: string): SelRow => ({ ...failRow(j, err), ms: Date.now() - t0 });
  let s;
  timeLimit(limOf(j));
  try {
    s = solve({ ...inp, cyc, fluid: spec, ...(j.L ? { fluidL: j.L } : {}), pMode: 'opt', pLMode: 'opt', cmpMode: 'eta', selRough: !!b.rough, selNoTd: true,
      pRound: cyc === 'cascade' && b.rough ? 1000 : 0 });
  } catch (e) { s = String((e as Error)?.message ?? e); }
  finally { timeLimit(Infinity); }
  if (timeLimitHit()) { clearFluids(); return bad('sel.slowmix'); }
  if (typeof s === 'string') return bad('err.calc: ' + s);
  const r = s.r;
  if (!r.ok) return bad(r.err ?? 'err.calc');
  // several circuits (chain, cascade): the lowest evaporating and the highest high pressure, the suction volume of all
  // compressors per kW of heat
  const cs = r.circuits, pe = Math.min(...cs.map(c => c.pe)), pc = Math.max(...cs.map(c => c.pc));
  const vs = cs.reduce((a, c) => { const p1 = c.pts['1']; return a + (p1 && p1.d > 0 ? p1.m / p1.d : NaN); }, 0) * 3600 / (r.Qh / 1e3);
  // a wet compression (an overhanging fluid with too little superheat) is shown but not ranked: its COP is too high
  const wet = r.warn.includes('w.wetd'), pass = pe >= peMin * 1e5 && !wet;
  return { ...b, ok: true, pass, why: pass ? undefined : wet ? 'sel.wet' : 'sel.vac', COP: r.COP, etaEx: r.etaEx, pc, pe, T2: r.T2max, vs, eco: cs.some(c => !!c.pts['mx']), limited: s.limited, bip: r.warn.includes('w.bipest'), ms: Date.now() - t0 };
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
  return mergeRows(rows).sort((a, b) => g(a) - g(b) || by(a, b) || (b.COP || 0) - (a.COP || 0) || a.name.localeCompare(b.name));
}
/** a candidate that failed inside CoolProp rather than on the cycle: a broken module memory or a CoolProp exception */
const CP_FAIL = /memory access|abort|getWasmTableEntry|vector|RuntimeError|unreachable|table index|out of bounds/i;
const cpFailed = (r: SelRow) => { const e = r.err ?? ''; return !r.ok && e !== 'sel.slowmix' && !/binary pair/i.test(e) && (CP_FAIL.test(e) || /^err\.(fluid|calc|cp)\b/.test(e) || !e.startsWith('err.')); };
/** one candidate, then a check of CoolProp. A candidate that fails inside CoolProp, or leaves the module broken, runs
 *  once more on a fresh module: such a failure often comes from the candidates before it in the same module, so the
 *  result does not depend on the order of the search (nor on how the candidates are shared between workers). Only a
 *  candidate that fails on a fresh module too is reported as one CoolProp cannot compute. */
export async function evalSafe(inp: Inputs, spec: SelSpec, peMin: number): Promise<SelRow> {
  let row = evalCandidate(inp, spec, peMin);
  if (cpHealthy() && !cpFailed(row)) return row;
  if (!(await reloadCP())) return { ...row, ok: false, pass: false, err: 'sel.cpfail', COP: NaN };
  row = evalCandidate(inp, spec, peMin);
  if (!cpHealthy()) { row = { ...row, ok: false, pass: false, err: 'sel.cpfail', COP: NaN }; await reloadCP(); }
  return row;
}

/** what each stage of the cascade holds so far: n candidates (tables: 2 n, low and high circuit), the second pass of
 *  the high tables, the partners and ternary tables, the cascades of the leading pairs and their exact runs; a stage's
 *  total is known once the stage before it is complete (undefined until then) */
export interface CasStages { n: number; tab: number; nRH?: number; rh: number; pL: string[]; pH: string[]; nt?: number; t: number; nrH?: number; rH: number; nc?: number; c: number; ne?: number; e: number; best?: SelRow }
export function casStages(o: SelOpts, rows0: SelRow[]): CasStages {
  const rows = rows0.filter(r => r.cyc === 'cascade'), n = candidates(o).length;
  const S: CasStages = { n, tab: ofSt(rows, 'TL', 'TH').length, rh: ofSt(rows, 'RH').length, pL: [], pH: [], t: ofSt(rows, 'tL', 'tH').length, rH: ofSt(rows, 'rH').length, c: ofSt(rows, 'c').length, e: ofSt(rows, 'e').length };
  S.best = mergeRows(ofSt(rows, 'c', 'e')).filter(good).sort((a, b) => b.COP - a.COP)[0];
  if (S.tab < 2 * n) return S;
  S.nRH = casRefine(o, ofSt(rows, 'TL', 'TH'), 'TH').length;
  if (S.rh < S.nRH) return S;
  if (tern(o)) {
    const bin = ofSt(rows, 'TL', 'TH', 'RH');
    S.pL = casPartners(o, bin, 'L'); S.pH = casPartners(o, bin, 'H');
    S.nt = ternGrid(o, S.pL).length + ternGrid(o, S.pH).length;
    if (S.t < S.nt) return S;
    S.nrH = casRefine(o, ofSt(rows, 'TL', 'TH', 'RH', 'tL', 'tH'), 'tH').length;
    if (S.rH < S.nrH) return S;
  }
  S.nc = casPairs(o, rows).length;
  if (S.c < S.nc) return S;
  S.ne = Math.min(CAS_EX, ofSt(rows, 'c').filter(good).length);
  return S;
}
