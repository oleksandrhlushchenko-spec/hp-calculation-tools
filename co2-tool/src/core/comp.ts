// Compressor models from the manufacturers' EN 12900 polynomials (mass flow and power as functions of the dew
// evaporating temperature and the discharge pressure / dew condensing temperature, at 10 K suction superheat, 50 Hz).
// The isentropic efficiency of a model at its rating point carries over to the actual suction state; the mass flow
// scales with the suction density; mass flow and power are proportional to the frequency of a frequency converter.
// Public (MIT) edition: the manufacturers' compressor data are not distributed (no licence to redistribute them).
// Users can load their own file of compressor models (parseCmpFile, format in docs/compressor-file.md); it stays in
// their browser. Without one only the manual isentropic efficiency ('eta') is offered.
import { CRIT, satP, hpT, hps, sph, vph, Tph } from './props';

/** 'eta' - manual efficiencies; any other value - the id of a loaded source of compressor models */
export type CmpSrc = string;
/** sources: 'eta' and the loaded ones, in the order they were loaded */
export const CMP_SRC: CmpSrc[] = ['eta'];
/** sources that have data */
export const CMP_HAS: Record<CmpSrc, boolean> = { eta: true };
/** compressor stages: LT-1 (main / LP), HP (two-stage), parallel, LT-2, MT-2 */
export type StageKey = 'CM' | 'HP' | 'PAR' | 'LT2' | 'MT2';
export const STAGES: StageKey[] = ['CM', 'HP', 'PAR', 'LT2', 'MT2'];
/** one compressor type on a suction line: model, number on start / stop (50 Hz), number with a frequency converter */
export interface CmpType { model: string; nf: number; nv: number }
export type CmpSel = Record<StageKey, CmpType[]>;
export const MAX_TYPES = 3;

interface Poly { to: [number, number]; x: [number, number]; P: number[]; m: number[]; I?: number[] }
export interface CmpModel {
  m: string; k: 'T' | 'S'; ser: string;            // model, transcritical / subcritical, series
  t?: Poly; S?: Poly; U?: Poly;                     // polynomials: t - transcritical (x = p, bar a), S - subcritical (x = tc, C),
                                                    // U - one for both modes (x = discharge pressure, bar a)
  env: { ax: 'p' | 't' | 'tp'; poly: [number, number][]; mot?: string };   // application limits: po-pc, bar; to-tc, C; to, C - pc, bar
  cn?: [string, number, string, number];
  vol?: number;                                     // displacement at 50 Hz, m3/h
  ph?: { a: number[]; b: number[]; L: [number, number]; to: [number, number]; e: number[] };   // physical model fitted to the polynomials          // service valve connections: suction label, OD mm, discharge label, OD mm
  mk: CmpSrc;
}
const DB: CmpModel[] = [];
/** where the data of every source come from (the 'src' line of the file) */
export const CMP_SRC_NOTE: Partial<Record<CmpSrc, string>> = {};
/** name and description of every loaded source, [Ukrainian, English] */
export const CMP_SRC_TEXT: Record<CmpSrc, { name: [string, string]; desc: [string, string]; n: number }> = {};

/** one source of compressor models as it is kept and loaded */
export interface CmpSource { id: string; name: string | [string, string]; desc?: string | [string, string]; src?: string; list: Omit<CmpModel, 'mk'>[] }
export const CMP_FILE_FORMAT = 'co2-tool-compressors';
const pair = (v: unknown, def: string): [string, string] => Array.isArray(v) && typeof v[0] === 'string' ? [v[0], typeof v[1] === 'string' ? v[1] : v[0]] : typeof v === 'string' ? [v, v] : [def, def];
const nums = (v: unknown, n?: number) => Array.isArray(v) && (n === undefined || v.length === n) && v.every(x => typeof x === 'number' && isFinite(x));
const okPoly = (p: unknown) => { const q = p as Poly | undefined; return !!q && nums(q.P, 10) && nums(q.m, 10) && nums(q.to, 2) && nums(q.x, 2); };
/** a model of the file is taken when it has a name, its kind, a polynomial for its mode and its application limits */
function okModel(c: unknown): c is Omit<CmpModel, 'mk'> {
  const m = c as CmpModel;
  if (!m || typeof m.m !== 'string' || !m.m || (m.k !== 'T' && m.k !== 'S')) return false;
  if (typeof m.ser !== 'string') m.ser = '';
  if (!(m.U ? okPoly(m.U) : m.k === 'T' ? okPoly(m.t) || okPoly(m.S) : okPoly(m.S))) return false;
  if (!m.env || !['p', 't', 'tp'].includes(m.env.ax) || !Array.isArray(m.env.poly) || m.env.poly.length < 3 || !m.env.poly.every(q => nums(q, 2))) return false;
  if (m.ph && !(nums(m.ph.a, 5) && nums(m.ph.b, 7) && nums(m.ph.L, 2) && nums(m.ph.to, 2))) delete m.ph;
  if (m.cn && !(Array.isArray(m.cn) && m.cn.length === 4 && typeof m.cn[0] === 'string' && typeof m.cn[1] === 'number' && typeof m.cn[2] === 'string' && typeof m.cn[3] === 'number')) delete m.cn;
  if (m.vol !== undefined && !(typeof m.vol === 'number' && m.vol > 0)) delete m.vol;
  return true;
}
/** the sources in a compressor file: { format, version, sources: [{ id, name, desc, src, list }] }, or one source
 *  { id?, name?, src, list } (its id from the file name); models without the needed data are skipped */
export function parseCmpFile(text: string, fileName = ''): { sources: CmpSource[]; skipped: number } {
  let d: unknown;
  try { d = JSON.parse(text); } catch { throw new Error('json'); }
  const o = d as { format?: string; sources?: unknown; list?: unknown };
  const raw: Record<string, unknown>[] = Array.isArray(o?.sources) ? o.sources as Record<string, unknown>[] : Array.isArray(o?.list) ? [o as Record<string, unknown>] : [];
  if (!raw.length) throw new Error('format');
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
  let skipped = 0;
  const out: CmpSource[] = [];
  raw.forEach((r, n) => {
    if (!r || !Array.isArray(r.list)) return;
    let id = String(r.id ?? (raw.length === 1 ? base : '')).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!id || id === 'eta') id = `src${n + 1}`;
    const list = (r.list as unknown[]).filter(okModel);
    skipped += (r.list as unknown[]).length - list.length;
    if (!list.length) return;
    const nm = pair(r.name, id);
    out.push({ id, name: nm, desc: r.desc !== undefined ? pair(r.desc, '') : undefined, src: typeof r.src === 'string' ? r.src : undefined, list });
  });
  if (!out.length) throw new Error('empty');
  return { sources: out, skipped };
}
/** puts the sources into the model list: a source with the same id is replaced; a model name already taken by
 *  another source is skipped (models are found by their name) */
export function addSources(list: CmpSource[]): void {
  for (const s of list) {
    removeSource(s.id);
    const taken = new Set(DB.map(c => c.m));
    const mods = s.list.filter(c => !taken.has(c.m)).map(c => ({ ...c, mk: s.id }) as CmpModel);
    if (!mods.length) continue;
    DB.push(...mods);
    CMP_SRC.push(s.id); CMP_HAS[s.id] = true;
    if (s.src) CMP_SRC_NOTE[s.id] = s.src;
    const name = pair(s.name, s.id);
    CMP_SRC_TEXT[s.id] = { name, desc: s.desc !== undefined ? pair(s.desc, '') : ['', ''], n: mods.length };
  }
}
export function removeSource(id: string): void {
  if (id === 'eta') return;
  for (let j = DB.length - 1; j >= 0; j--) if (DB[j].mk === id) DB.splice(j, 1);
  const k = CMP_SRC.indexOf(id); if (k >= 0) CMP_SRC.splice(k, 1);
  delete CMP_HAS[id]; delete CMP_SRC_NOTE[id]; delete CMP_SRC_TEXT[id];
}
export const models = (src: CmpSrc) => DB.filter(c => c.mk === src);
export const model = (name: string) => DB.find(c => c.m === name);

const poly = (c: number[], t: number, x: number) => c[0] + c[1] * t + c[2] * x + c[3] * t * t + c[4] * t * x + c[5] * x * x + c[6] * t ** 3 + c[7] * x * t * t + c[8] * t * x * x + c[9] * x ** 3;
function inside(poly: [number, number][], x: number, y: number): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** state of one compressor stage from the cycle: suction pressure, Pa, and enthalpy, J/kg; discharge pressure, Pa;
 *  mass flow, kg/s */
export interface StageState { pin: number; hin: number; pout: number; m: number }
export interface TypeRes {
  model: string; nf: number; nv: number; ok: boolean;
  to: number; x: number; trans: boolean;             // rating point: to, C; p, bar a, or tc, C
  m1: number; P1: number; eta: number;               // one compressor at 50 Hz at the actual suction: kg/s, W; isentropic efficiency
  run: number; nvr: number; f: number; m: number; P: number;   // compressors running on start / stop and on the VFD, VFD frequency, Hz; mass flow, kg/s, power, W of the type
  T2: number; inEnv: boolean; inPoly: boolean;       // discharge temperature, C; inside the application limits / polynomial range
  envX: number; envY: number;                        // the operating point in the coordinates of the limits chart
}
export interface StageRes { key: StageKey; mreq: number; mmax: number; load: number; eta: number; P: number; types: TypeRes[]; warn: string[] }

/** a stage with its compressor types: allocation of the required flow, effective efficiency and power */
/** physical model of a compressor at 50 Hz: volumetric efficiency and power as functions of ln(pd / ps) and to, fitted to
 *  the manufacturer polynomials over the application limits; the actual suction state enters through its density and
 *  the isentropic enthalpy rise:
 *    lambda = a0 + a1 L + a2 L^2 + a3 to + a4 to L,  m = rho_in V lambda
 *    P = b0 + Wi (b1 + b2 L + b3 L^2 + b4 to) + b5 m + b6 m to,  Wi = m (h2s - h_in) */
export function physAt(c: CmpModel, to: number, L: number, rhoIn: number, dhs: number): { m: number; P: number } | null {
  if (!c.ph || !c.vol) return null;
  const a = c.ph.a, b = c.ph.b;
  const lam = Math.max(0.02, a[0] + a[1] * L + a[2] * L * L + a[3] * to + a[4] * to * L);
  const m = rhoIn * c.vol / 3600 * lam, Wi = m * dhs;
  return { m, P: Math.max(1, b[0] + Wi * (b[1] + b[2] * L + b[3] * L * L + b[4] * to) + b[5] * m + b[6] * m * to) };
}

/** the VFD compressors (flows at 50 Hz) that carry the flow m at one frequency: the fewest within fMin..fMax, then
 *  the smallest capacity; when no set runs within the range, the fewest whose capacity at fMax carries it with the
 *  smallest capacity (they run below fMin and cycle); when even all of them at fMax are not enough, all of them (the
 *  caller flags the overload) */
export function vfdSet(m1: number[], m: number, fMin: number, fMax: number): { idx: number[]; inRange: boolean } {
  // units of the same capacity are interchangeable: enumerate how many of each capacity run (any number of units)
  const groups: { m1: number; idx: number[] }[] = [];
  m1.forEach((v, j) => { const g = groups.find(x => Math.abs(x.m1 - v) <= 1e-12 * Math.max(1, v)); if (g) g.idx.push(j); else groups.push({ m1: v, idx: [j] }); });
  let best: { cnt: number[]; n: number; s: number; ok: boolean } | null = null;
  const cnt = groups.map(() => 0);
  const visit = (g: number, n: number, s: number) => {
    if (g === groups.length) {
      if (!n) return;
      const f = 50 * m / s; if (f > fMax + 1e-9) return;
      const ok = f >= fMin - 1e-9;
      if (!best || (ok && !best.ok) || (ok === best.ok && (n < best.n || (n === best.n && s < best.s)))) best = { cnt: [...cnt], n, s, ok };
      return;
    }
    for (let c = 0; c <= groups[g].idx.length; c++) { cnt[g] = c; visit(g + 1, n + c, s + c * groups[g].m1); }
    cnt[g] = 0;
  };
  visit(0, 0, 0);
  if (!best) return { idx: m1.map((_, j) => j), inRange: false };
  const b = best as { cnt: number[]; ok: boolean };
  return { idx: groups.flatMap((g, k) => g.idx.slice(0, b.cnt[k])).sort((x, y) => x - y), inRange: b.ok };
}
/** discharge pressures between which the subcritical and transcritical polynomials are blended, Pa */
export const BLEND: [number, number] = [70e5, 77.5e5];
export function evalStage(key: StageKey, st: StageState, types: CmpType[], fMin: number, fMax: number, phys = false, kq = 1): StageRes | null {
  const sel = types.filter(t => model(t.model) && (t.nf > 0 || t.nv > 0));
  if (!sel.length) return null;
  const warn: string[] = [];
  const ss = satP(st.pin), to = ss.T, so = satP(Math.min(st.pout, CRIT.p * 0.999));
  const trans = st.pout >= CRIT.p;
  const hin = st.hin, sin = sph(st.pin, hin), h2sA = hps(st.pout, sin), vin = vph(st.pin, hin);
  // a polynomial at its rating point (dew suction temperature + 10 K), the isentropic rise taken at the pressure pAt:
  // efficiency and the flow of one compressor at the actual suction density
  const href = hpT(st.pin, to + 10), sref = sph(st.pin, href), vref = vph(st.pin, href);
  const rate = (P: Poly, x: number, pAt: number) => {
    const mr = Math.max(0, poly(P.m, to, x)) / 3600, Pr = Math.max(1, poly(P.P, to, x));
    return { eta: mr * (hps(pAt, sref) - href) / Pr, m1: mr * vref / vin,
      inPoly: to >= P.to[0] - 0.5 && to <= P.to[1] + 0.5 && x >= P.x[0] - 0.5 && x <= P.x[1] + 0.5 };
  };
  const res: TypeRes[] = sel.map(t => {
    const c = model(t.model)!, P = c.U ?? (trans ? c.t : c.S);
    const x = c.U || trans ? st.pout / 1e5 : so.T;
    const envX0 = c.env.ax === 'p' ? st.pin / 1e5 : to, envY0 = c.env.ax === 't' ? so.T : st.pout / 1e5;
    if (phys && c.ph && c.vol) {
      const L = Math.log(st.pout / st.pin), r = physAt(c, to, L, 1 / vin, h2sA - hin)!;
      const eta = r.m * (h2sA - hin) / r.P;
      const inPoly = to >= c.ph.to[0] - 0.5 && to <= c.ph.to[1] + 0.5 && L >= c.ph.L[0] - 0.02 && L <= c.ph.L[1] + 0.02;
      return { model: t.model, nf: t.nf, nv: t.nv, ok: eta > 0.1 && eta < 1 && r.m > 0, to, x, trans, m1: r.m, P1: r.P, eta, run: 0, nvr: 0, f: 0, m: 0, P: 0, T2: NaN, inEnv: inside(c.env.poly, envX0, envY0), inPoly, envX: envX0, envY: envY0 };
    }
    if (!P) return { model: t.model, nf: t.nf, nv: t.nv, ok: false, to, x, trans, m1: 0, P1: 0, eta: NaN, run: 0, nvr: 0, f: 0, m: 0, P: 0, T2: NaN, inEnv: false, inPoly: false, envX: NaN, envY: NaN };
    let { eta, m1, inPoly } = rate(P, x, st.pout);
    // separate subcritical (S) and transcritical (t) polynomials do not meet at the critical pressure (up to ~10 % in
    // efficiency): between BLEND[0] and BLEND[1] the two are blended smoothly, each at its own side of the critical point
    if (!c.U && c.S && c.t && st.pout > BLEND[0] && st.pout < BLEND[1]) {
      const pS = Math.min(st.pout, CRIT.p * 0.999), pT = Math.max(st.pout, CRIT.p);
      const a = rate(c.S, satP(pS).T, pS), b = rate(c.t, pT / 1e5, pT);
      const u = (st.pout - BLEND[0]) / (BLEND[1] - BLEND[0]), w = u * u * (3 - 2 * u);
      eta = (1 - w) * a.eta + w * b.eta; m1 = (1 - w) * a.m1 + w * b.m1; inPoly = a.inPoly || b.inPoly;
    }
    const P1 = m1 * (h2sA - hin) / eta;
    const envX = c.env.ax === 'p' ? st.pin / 1e5 : to, envY = c.env.ax === 't' ? so.T : st.pout / 1e5;
    return { model: t.model, nf: t.nf, nv: t.nv, ok: eta > 0.1 && eta < 1 && m1 > 0, to, x, trans, m1, P1, eta, run: 0, nvr: 0, f: 0, m: 0, P: 0, T2: NaN, inEnv: inside(c.env.poly, envX, envY), inPoly, envX, envY };
  });
  if (res.some(r => !r.ok)) warn.push(trans ? 'cw.notrans' : 'cw.nopoly');
  const ok = res.filter(r => r.ok);
  const mreq = st.m;
  const fix = ok.flatMap(r => Array.from({ length: r.nf }, () => r));   // start / stop compressors, in the order of the types
  const vfdBase = ok.reduce((s, r) => s + r.nv * r.m1, 0);           // all the VFD compressors at 50 Hz
  const mmax = fix.reduce((s, r) => s + r.m1, 0) + vfdBase * fMax / 50;
  // the VFD compressors take what they can; start / stop compressors come in one after another when needed
  let rest = mreq, k = 0;
  while (k < fix.length && rest > vfdBase * fMax / 50 + 1e-12) { rest -= fix[k].m1; k++; }
  for (let i = 0; i < k; i++) fix[i].run++;
  let f = 0;
  if (vfdBase > 0) {
    if (rest > vfdBase * fMax / 50 + 1e-9) { warn.push('cw.over'); f = fMax; for (const r of ok) r.nvr = r.nv; }
    else if (rest > 1e-12) {
      // the VFD compressors that run: the fewest that carry the rest within fMin..fMax (vfdSet), all at one frequency
      const unit = ok.flatMap(r => Array.from({ length: r.nv }, () => r));
      const pick = vfdSet(unit.map(r => r.m1), rest, fMin, fMax);
      for (const j of pick.idx) unit[j].nvr++;
      f = 50 * rest / pick.idx.reduce((a, j) => a + unit[j].m1, 0);
      if (!pick.inRange) warn.push('cw.fmin');
    } else if (mreq > 1e-9) warn.push('cw.fmin');                     // the start / stop ones carry it all: they cycle
  } else if (rest > 1e-9) warn.push('cw.over');
  else if (k > 0 && rest < -1e-9) warn.push('cw.cycle');            // start / stop only: the last one cycles
  // the flow of every type, scaled so that the compressors carry exactly the required flow
  for (const r of ok) { r.f = r.nvr > 0 ? f : 0; r.m = r.run * r.m1 + r.nvr * r.m1 * r.f / 50; }
  const msum = ok.reduce((s, r) => s + r.m, 0);
  const sc = msum > 1e-12 ? mreq / msum : 0;
  for (const r of ok) { r.m *= sc; r.P = r.m * (h2sA - hin) / r.eta; r.T2 = Tph(st.pout, hin + kq * (h2sA - hin) / r.eta); }
  const P = ok.reduce((s, r) => s + r.P, 0);
  const eta = P > 0 ? mreq * (h2sA - hin) / P : ok.length ? ok[0].eta : NaN;
  if (ok.some(r => (r.m > 0 || mreq <= 1e-9) && !r.inEnv)) warn.push('cw.env');
  if (ok.some(r => r.m > 0 && !r.inPoly && r.inEnv)) warn.push('cw.poly');
  return { key, mreq, mmax, load: mmax > 0 ? mreq / mmax : NaN, eta, P, types: res, warn };
}
