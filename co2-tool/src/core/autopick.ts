// Selection of the compressor set of one suction line at the operating point.
// The user gives either the number of start/stop and VFD compressors (the models are chosen),
// or the minimum capacity as a share of the operating load (numbers and models are chosen, up to 12 compressors).
// Conditions: every compressor within its limits; at the operating point all the start/stop compressors run
// and the VFD compressors that run (the fewest needed) are between their min and max frequency, away from the edges; the capacity range is continuous (the VFD span covers a
// start/stop step); with a minimum capacity, one VFD compressor at the min frequency does not exceed it.
// Objective: the least power at the operating point, 1 % per extra compressor in favour of fewer machines.
import { models, evalStage, type CmpSrc, type CmpType, type StageKey, type StageState, type StageRes } from './comp';

export interface AutoSet { mode: 'n' | 'min'; nf: number; nv: number; min: number; ser?: string[] }   // min in % of the operating load; ser: allowed series (none = all)
export const AUTO_DEFAULT: AutoSet = { mode: 'min', nf: 1, nv: 1, min: 25 };
export interface AutoVar { types: CmpType[]; P: number; N: number; minPct: number; gap: boolean; relaxed: boolean; other: boolean; res: StageRes }

const PEN = 0.01;          // per extra compressor
const PEN_F = 0.02;        // per 5 Hz of the VFD frequency into the 5 Hz bands at fMin and fMax
export const N_MAX = 12, NV_MAX = 3;   // compressors of one suction line (serial rack controllers), VFD ones among them
const RATIO = 2;

/** the best sets; series: the preferred ones (none = all). When the preferred series give no set meeting the
 *  conditions, other series of the manufacturer join (the variants are marked); when nothing reaches the
 *  minimum capacity, the sets with the smallest reachable minimum are given (marked too) */
export function autoSelect(key: StageKey, st: StageState, src: CmpSrc, kind: 'S' | 'T', set: AutoSet,
  fMin: number, fMax: number, phys: boolean, top = 5, series?: string[]): AutoVar[] {
  const pref = series?.length ? series : undefined;
  const run = (ser: string[] | undefined, other: boolean) => {
    const r = select(key, st, src, kind, set, fMin, fMax, phys, top, false, ser, other);
    if (r.length || set.mode !== 'min') return r;
    return select(key, st, src, kind, { ...set, min: 1e9 }, fMin, fMax, phys, top, true, ser, other);
  };
  const a = run(pref, false);
  if (!pref || (a.length && !a[0].relaxed)) return a;
  const b = run(undefined, true);
  return b.length && (!a.length || (!b[0].relaxed && a[0].relaxed) || (b[0].relaxed && a[0].relaxed && b[0].minPct < a[0].minPct - 0.5)) ? b : a;
}
/** the best set within each series of the class alone */
export function bySeries(key: StageKey, st: StageState, src: CmpSrc, kind: 'S' | 'T', set: AutoSet,
  fMin: number, fMax: number, phys: boolean): { ser: string; v: AutoVar | null }[] {
  const sers = [...new Set(models(src).filter(c => c.k === kind).map(c => c.ser))];
  if (sers.length < 2) return [];
  return sers.map(ser => ({ ser, v: select(key, st, src, kind, set, fMin, fMax, phys, 1, false, [ser], false)[0] ?? null }));
}
function select(key: StageKey, st: StageState, src: CmpSrc, kind: 'S' | 'T', set: AutoSet,
  fMin: number, fMax: number, phys: boolean, top: number, relaxed: boolean, ser: string[] | undefined, other: boolean): AutoVar[] {
  if (!(st.m > 1e-9)) return [];
  // every model on its own at 50 Hz in this operating point
  const one = models(src).filter(c => c.k === kind && (!ser || ser.includes(c.ser))).map(c => {
    const e = evalStage(key, st, [{ model: c.m, nf: 1, nv: 0 }], fMin, fMax, phys)?.types[0];
    return e && e.ok && e.inEnv ? { m: c.m, m1: e.m1, eta: e.eta } : null;
  }).filter((x): x is { m: string; m1: number; eta: number } => !!x);
  if (!one.length) return [];
  const req = st.m, kf = fMin / 50, kx = fMax / 50;
  const counts: [number, number][] = set.mode === 'n'
    ? [[Math.max(0, Math.round(set.nf)), Math.max(0, Math.round(set.nv))]]
    : Array.from({ length: NV_MAX }, (_, v) => Array.from({ length: N_MAX - v }, (_, f) => [f, v + 1] as [number, number])).flat();
  const cand: { F: number; V: number; nf: number; nv: number; score: number; P: number; minPct: number; gap: boolean }[] = [];
  for (const [nf, nv] of counts) {
    if (nf + nv === 0) continue;
    const Fl = nf > 0 ? one.map((_, i) => i) : [-1], Vl = nv > 0 ? one.map((_, i) => i) : [-1];
    for (const fi of Fl) for (const vi of Vl) {
      const F = fi >= 0 ? one[fi] : null, V = vi >= 0 ? one[vi] : null;
      const mF = F ? F.m1 : 0, mV = V ? V.m1 : 0;
      if (F && V && (mV > RATIO * mF || mF > RATIO * mV)) continue;  // start/stop and VFD compressors of a comparable size
      // operating point: all start/stop compressors run, the VFD carries the rest within its range
      const rest = req - nf * mF;
      let fRun = 50;                                                    // frequency of the VFD compressors that run
      if (nv > 0) {
        // the fewest VFD compressors run (evalStage / vfdSet): one at fMin is the lower bound
        if (rest < mV * kf - 1e-12 || rest > nv * mV * kx + 1e-12) continue;
        fRun = 50 * rest / (Math.min(nv, Math.ceil(rest / (mV * kx) - 1e-9)) * mV);
        if (nf > 0 && rest + mF <= nv * mV * kx + 1e-12) continue;       // the VFD would carry the load without the last one
      }
      else if (rest > 1e-12 || rest < -mF + 1e-12) continue;           // without a VFD: the last one may cycle
      // the smallest step and the continuity of the capacity range
      const mMin = nv > 0 ? mV * kf : mF;
      const minPct = mMin / req * 100;
      if (set.mode === 'min' && minPct > set.min + 1e-9) continue;
      const gap = nf > 0 && (nv === 0 || nv * mV * kx < mF + mV * kf - 1e-12);
      if (set.mode === 'min' && gap) continue;
      const P = (F ? nf * mF / F.eta : 0) + (V ? rest / V.eta : 0);   // per unit of the isentropic enthalpy rise
      // at the operating point the VFD should keep some room both ways: 2 % per 5 Hz into the edge bands
      const edge = nv > 0 ? Math.max(0, (fMin + 5 - fRun) / 5, (fRun - (fMax - 5)) / 5) : 0;
      cand.push({ F: fi, V: vi, nf, nv, P, score: P * (1 + PEN * (nf + nv - 1)) * (gap ? 1.5 : 1) * (1 + PEN_F * edge), minPct, gap });
    }
  }
  cand.sort(relaxed ? (a, b) => Math.round(a.minPct) - Math.round(b.minPct) || a.score - b.score : (a, b) => a.score - b.score);
  const out: AutoVar[] = [], seen = new Set<string>();
  for (const c of cand) {
    const F = c.F >= 0 ? one[c.F].m : '', V = c.V >= 0 ? one[c.V].m : '';
    const types: CmpType[] = F && F === V ? [{ model: F, nf: c.nf, nv: c.nv }]
      : [...(F ? [{ model: F, nf: c.nf, nv: 0 }] : []), ...(V ? [{ model: V, nf: 0, nv: c.nv }] : [])];
    const id = types.map(x => `${x.model}/${x.nf}/${x.nv}`).join('+');
    if (seen.has(id)) continue; seen.add(id);
    const res = evalStage(key, st, types, fMin, fMax, phys);
    if (!res || res.warn.some(w => w === 'cw.over' || w === 'cw.env')) continue;
    // execution variants of one size (S / SH / ML ...) with the same result: show one
    if (out.some(o => o.N === c.nf + c.nv && Math.abs(o.P / res.P - 1) < 5e-4 && Math.abs(o.minPct - c.minPct) < 0.5)) continue;
    out.push({ types, P: res.P, N: c.nf + c.nv, minPct: c.minPct, gap: c.gap, relaxed, other, res });
    if (out.length >= top) break;
  }
  return out;
}
