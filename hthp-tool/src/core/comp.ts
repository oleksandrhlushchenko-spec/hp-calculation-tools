// Compressor models (tools/gen_comp.py → src/data/comp.json). For every model the volumetric and the isentropic
// efficiency are fitted, on its rating fluid (R744 for CO2 compressors, R134a or R404A for freon ones) over its
// application limits, as functions of L = ln(pd / ps) and the dew evaporating temperature to, C:
//   lambda = a0 + a1 L + a2 L^2 + a3 to + a4 to L,   eta = e0 + e1 L + e2 L^2 + e3 to + e4 to L
// These pressure-ratio characteristics carry over to another fluid: its suction density gives the mass flow
// (m = rho_in V lambda) and its isentropic work the power (P = m (h2s - h_in) / eta). Mass flow and power are
// proportional to the frequency, the efficiencies do not change with it. The application limits are pressures
// (suction, discharge) of the rating fluid: the mechanical limits carry over to another fluid. The largest power of a
// compressor at 50 Hz: motor input at the maximum running current (freon models with motor data), else the largest
// polynomial power inside the application limits; with a frequency converter it scales with the frequency (constant
// torque).
// Public (MIT) edition: the manufacturers' compressor data are not distributed (no licence to redistribute them).
// Users can load their own file of compressor models (parseCmpFile, format in docs/compressor-file.md); it stays in
// their browser. Without one the compressor is given by its isentropic efficiency.

export type CmpKind = 'fr' | 'co2s' | 'co2t';
export const CMP_KINDS: CmpKind[] = ['fr', 'co2s', 'co2t'];
export interface Cmp {
  id: string; m: string; mk: string; ty: CmpKind; ser: string;
  vol: number;                                   // displacement at 50 Hz, m3/h
  ph: { a: number[]; e: number[]; a1: number[]; e1: number[]; L: [number, number]; to: [number, number]; err: number[]; err1: number[] };
  env: [number, number][];                       // application limits: suction, discharge pressure, bar a
  pmax: number; pm: 'mot' | 'env';               // largest power at 50 Hz, W, and where it comes from
  rf: string;                                    // rating fluid of the data
  f?: [number, number];                          // frequency range of a frequency converter, Hz (where known)
  hp?: number;
}
type Raw = Omit<Cmp, 'id'>;
/** the loaded models and where their data come from ('co2:Maker' / 'fr:Maker' -> text) */
export const CMPS: Cmp[] = [];
export const CMP_SRC: Record<string, string> = {};
const BY = new Map<string, Cmp>();

/** a compressor models file: { format?, version?, src: { 'co2:Maker' | 'fr:Maker': text }, list: [models] } */
export const CMP_FILE_FORMAT = 'hthp-tool-compressors';
export interface CmpFile { src: Record<string, string>; list: Raw[] }
const nums = (v: unknown, n?: number) => Array.isArray(v) && (n === undefined || v.length === n) && v.every(x => typeof x === 'number' && isFinite(x));
/** a model of the file is taken when it has its name, maker, kind, displacement, fitted maps, limits and power */
function okModel(c: unknown): c is Raw {
  const m = c as Raw;
  if (!m || typeof m.m !== 'string' || !m.m || typeof m.mk !== 'string' || !m.mk || !CMP_KINDS.includes(m.ty)) return false;
  if (typeof m.ser !== 'string') m.ser = '';
  if (!(typeof m.vol === 'number' && m.vol > 0) || !(typeof m.pmax === 'number' && m.pmax > 0) || typeof m.rf !== 'string') return false;
  if (m.pm !== 'mot' && m.pm !== 'env') m.pm = 'env';
  const h = m.ph;
  if (!h || !nums(h.a, 5) || !nums(h.e, 5) || !nums(h.a1, 3) || !nums(h.e1, 3) || !nums(h.L, 2) || !nums(h.to, 2)) return false;
  if (!nums(h.err)) h.err = []; if (!nums(h.err1)) h.err1 = [];
  if (!Array.isArray(m.env) || m.env.length < 3 || !m.env.every(q => nums(q, 2))) return false;
  if (m.f !== undefined && !nums(m.f, 2)) delete m.f;
  return true;
}
/** the models of a file; those without the needed data are skipped and counted */
export function parseCmpFile(text: string): { file: CmpFile; skipped: number } {
  let d: unknown;
  try { d = JSON.parse(text); } catch { throw new Error('json'); }
  const o = d as { list?: unknown; src?: unknown };
  if (!o || !Array.isArray(o.list)) throw new Error('format');
  const list = (o.list as unknown[]).filter(okModel);
  if (!list.length) throw new Error('empty');
  const src: Record<string, string> = {};
  if (o.src && typeof o.src === 'object') for (const [k, v] of Object.entries(o.src as Record<string, unknown>)) if (typeof v === 'string') src[k] = v;
  return { file: { src, list }, skipped: (o.list as unknown[]).length - list.length };
}
/** puts the models into the list; a model with the same kind, maker and name replaces the loaded one */
export function addCmps(f: CmpFile): void {
  for (const c of f.list) {
    const x: Cmp = { ...c, id: `${c.ty}|${c.mk}|${c.m}` };
    const k = CMPS.findIndex(y => y.id === x.id);
    if (k >= 0) CMPS[k] = x; else CMPS.push(x);
    BY.set(x.id, x);
  }
  Object.assign(CMP_SRC, f.src);
}
/** takes all the loaded models away */
export function clearCmps(): void {
  CMPS.length = 0; BY.clear();
  for (const k of Object.keys(CMP_SRC)) delete CMP_SRC[k];
}
/** the loaded models as a file (to keep them in the browser and pass them to the workers) */
export const cmpFile = (): CmpFile => ({ src: { ...CMP_SRC }, list: CMPS.map(({ id: _id, ...c }) => c) });
export const cmpById = (id: string | undefined) => (id ? BY.get(id) : undefined);
export const cmpMakers = (ty: CmpKind) => [...new Set(CMPS.filter(c => c.ty === ty).map(c => c.mk))];
export const cmpList = (ty: CmpKind, mk?: string) => CMPS.filter(c => c.ty === ty && (!mk || c.mk === mk));
/** the first model of a kind and a maker (a sensible default: middle of the list by displacement) */
export function cmpDefault(ty: CmpKind, mk?: string): Cmp | undefined {
  const l = cmpList(ty, mk).slice().sort((a, b) => a.vol - b.vol);
  return l[Math.floor(l.length / 2)];
}

export function inPoly(poly: [number, number][], x: number, y: number): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** one compressor at 50 Hz: volumetric efficiency, mass flow, kg/s, power, W, isentropic efficiency. On the rating
 *  fluid of the data the map in L and to applies (to held at the ends of its range); on another fluid the map in L
 *  alone (the dew temperature of another fluid says nothing about the state in the rating fluid's map). The volumetric
 *  efficiency follows the pressure ratio beyond the data, the isentropic efficiency is held at the end of the ratio
 *  range (a quadratic runs away outside it). */
export interface CmpPt { lam: number; m: number; P: number; eta: number; fit: boolean }
export function cmpAt(c: Cmp, to: number, ps: number, pd: number, rhoIn: number, dhs: number, own: boolean): CmpPt {
  const h = c.ph, L = Math.log(pd / ps), Lc = Math.min(h.L[1], Math.max(h.L[0], L));
  const fit = L >= h.L[0] - 0.03 && L <= h.L[1] + 0.03 && (!own || (to >= h.to[0] - 2 && to <= h.to[1] + 2));
  let lam: number, eta: number;
  if (own) {
    const a = h.a, e = h.e, tc = Math.min(h.to[1], Math.max(h.to[0], to));
    lam = a[0] + a[1] * L + a[2] * L * L + a[3] * tc + a[4] * tc * L;
    eta = e[0] + e[1] * Lc + e[2] * Lc * Lc + e[3] * tc + e[4] * tc * Lc;
  } else {
    const a = h.a1, e = h.e1;
    lam = a[0] + a[1] * L + a[2] * L * L;
    eta = e[0] + e[1] * Lc + e[2] * Lc * Lc;
  }
  lam = Math.max(0.02, lam); eta = Math.min(0.9, Math.max(0.15, eta));
  const m = rhoIn * c.vol / 3600 * lam;
  return { lam, m, P: m * dhs / eta, eta, fit };
}
/** the fluid of the cycle is the rating fluid of the data */
export const cmpOwn = (c: Cmp, fluidId: string | null) => fluidId === c.rf;
export const inEnv = (c: Cmp, ps: number, pd: number) => inPoly(c.env, ps / 1e5, pd / 1e5);
