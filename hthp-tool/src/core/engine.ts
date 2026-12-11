// What the calculation worker returns for one set of inputs: the solved cycle and the lines of the diagrams
// (saturation domes of the fluids and the process paths), so the page itself needs no property calls.
import { solve, fluidOf, type Inputs, type Solved, type Circuit } from './cycle';
import { TK, type Fluid } from './fluid';
import { heDuties, type HeDuty, type HeNo } from './heduty';

export interface DPt { p: number; h: number; T: number; s: number }      // T in C
export interface DomeData { fluid: string; bub: DPt[]; dew: DPt[]; crit: DPt | null }
export interface PathData { circuit: string; seg: string; kind: string; pts: DPt[] }
/** an isotherm (kind 'T', value in C) for the p-h diagram or an isobar (kind 'p', value in bar) for the T-s diagram */
export interface IsoLine { fluid: string; kind: 'T' | 'p'; v: number; pts: DPt[] }
export interface DiaData { domes: DomeData[]; paths: PathData[]; iso: IsoLine[] }
/** the state of a refrigerant line for the pipe sizing on the page: its point, flow, density and viscosity, and for a
 *  pressure below the critical one the saturation temperature and its slope (dew for gas, bubble for liquid) */
export interface PipeIn { circuit: string; key: string; pt: string; kind: 'suc' | 'gas' | 'dis' | 'liq' | 'dense'; p: number; T: number; rho: number; mu: number; m: number;
  Tsat: number | null; dpdT: number | null }
/** he: the duty of each heat exchanger (same order as s.r.hx) for the HE Calculation tool */
export interface CalcOut { s: Solved; dia: DiaData; ms: number; pipe: PipeIn[]; psL: Record<string, number>; he: (HeDuty | HeNo)[] }

const DOMES = new Map<string, DomeData>();
function domeOf(f: Fluid): DomeData {
  let d = DOMES.get(f.name);
  if (d) return d;
  const raw = f.dome();
  const map = (a: { p: number; T: number; h: number; s: number }[]) => a.map(q => ({ p: q.p, T: q.T - TK, h: q.h, s: q.s }));
  let crit: DPt | null = null;
  if (Number.isFinite(f.Tc) && Number.isFinite(f.pc)) {
    const q = f.pT(f.pc, f.Tc + 1e-3);
    if (q) crit = { p: f.pc, T: f.Tc - TK, h: q.h, s: q.s };
  }
  d = { fluid: f.name, bub: map(raw.bub), dew: map(raw.dew), crit };
  DOMES.set(f.name, d);
  if (DOMES.size > 10) DOMES.delete(DOMES.keys().next().value!);
  return d;
}
/** state at (p, h) on an isobar of the fluid; the isobar is capped near the temperature it is needed at */
function stateAt(f: Fluid, p: number, h: number, Tcap?: number): DPt {
  const I = f.iso(p, Tcap);
  return { p, h, T: I.Th(h) - TK, s: I.sh(h) };
}
function paths(c: Circuit, f: Fluid): PathData[] {
  const out: PathData[] = [];
  for (const sg of c.segs) {
    const a = c.pts[sg.a], b = c.pts[sg.b];
    if (!a || !b) continue;
    const pts: DPt[] = [];
    if (sg.kind === 'q' && Math.abs(a.p - b.p) < 1) {
      const I = f.iso(a.p);
      for (let k = 0; k <= 30; k++) { const h = a.h + (b.h - a.h) * k / 30; pts.push({ p: a.p, h, T: I.Th(h) - TK, s: I.sh(h) }); }
    } else if (sg.kind === 'v') {
      // throttling: constant enthalpy through falling pressure
      for (let k = 0; k <= 8; k++) {
        const p = a.p * Math.pow(b.p / a.p, k / 8);
        try { pts.push(stateAt(f, p, a.h, Math.max(a.T, b.T) + TK + 10)); } catch { /* skip */ }
      }
    } else {
      pts.push({ p: a.p, h: a.h, T: a.T, s: a.s }, { p: b.p, h: b.h, T: b.T, s: b.s });
    }
    out.push({ circuit: c.key, seg: sg.a + '-' + sg.b, kind: sg.kind, pts });
  }
  return out;
}

const ISO = new Map<string, IsoLine[]>();
/** isotherms (p-h, every 5 K) and isobars (T-s, round values) over the range of the cycle points of all circuits of a fluid (the isobars first); at most ~2.5 s, a mixture stops earlier
 *  with fewer lines rather than hold the result */
function isoLines(f: Fluid, pts: DPt[]): IsoLine[] {
  const pl = Math.min(...pts.map(q => q.p)), ph = Math.max(...pts.map(q => q.p)), Tl = Math.min(...pts.map(q => q.T)), Th = Math.max(...pts.map(q => q.T));
  const key = `${f.name}|${Math.round(Math.log(pl) * 20)}|${Math.round(Math.log(ph) * 20)}|${Math.round(Tl / 5)}|${Math.round(Th / 5)}`;
  const hit = ISO.get(key); if (hit) return hit;
  const t0 = Date.now(), late = () => Date.now() - t0 > 2500, cap = Th + TK + 40, out: IsoLine[] = [];
  const isoAt = (p: number) => { try { return f.iso(p, cap); } catch { return null; } };
  // isobars of round values
  const nice = [0.5, 1, 1.5, 2, 3, 4, 5, 7, 10, 15, 20, 30, 40, 50, 60, 70, 80, 100, 120, 150, 200].filter(v => v * 1e5 > pl * 0.6 && v * 1e5 < ph * 1.4);
  for (const v of nice) {
    if (late()) break;
    const I = isoAt(v * 1e5); if (!I) continue;
    const line: DPt[] = [];
    for (let k = 0; k < I.h.length; k++) { const T = I.T[k] - TK; if (T >= Tl - 40 && T <= Th + 40) line.push({ p: I.p, h: I.h[k], T, s: I.s[k] }); }
    const thin = line.length > 90 ? line.filter((_, k) => k % Math.ceil(line.length / 90) === 0 || k === line.length - 1) : line;
    if (thin.length > 2) out.push({ fluid: f.name, kind: 'p', v, pts: thin });
  }
  // isotherms: crossings of the isobars of a log grid, the horizontal part under the dome of a pure fluid
  // every 5 K: each diagram (circuit) takes the ones that suit its own range
  const st = 5;
  const n = f.pure ? 48 : 24, grid = Array.from({ length: n }, (_, k) => pl / 2 * Math.pow(ph * 1.8 / (pl / 2), k / (n - 1)));
  const bars = grid.map(p => (late() ? null : isoAt(p)));
  for (let T = Math.ceil((Tl - 10) / st) * st; T <= Th + 10 && !late(); T += st) {
    const TK_ = T + TK, line: DPt[] = [];
    bars.forEach(I => {
      if (!I || TK_ < I.T[0] || TK_ > I.T[I.T.length - 1]) return;
      if (f.pure && I.sat && Math.abs(TK_ - I.sat.Tb) < 0.05) return;
      try { const h = I.hT(TK_); line.push({ p: I.p, h, T, s: I.sh(h) }); } catch { /* skip */ }
    });
    if (f.pure && Number.isFinite(f.Tc) && TK_ < f.Tc) {
      const ps = f.pDew(TK_), sat = Number.isFinite(ps) ? f.sat(ps) : null;
      if (sat) line.push({ p: ps, h: sat.hb, T, s: sat.sb }, { p: ps, h: sat.hd, T, s: sat.sd });
    }
    line.sort((a, b) => b.p - a.p || a.h - b.h);
    if (line.length > 2) out.push({ fluid: f.name, kind: 'T', v: T, pts: line });
  }
  if (!late()) { ISO.set(key, out); if (ISO.size > 20) ISO.delete(ISO.keys().next().value!); }
  return out;
}

// lines of a circuit by its points: evaporator outlet (before the IHX), suction, LP discharge and flash gas of the
// economizer, discharge, gas cooler / condenser outlet, liquid after the IHX, liquid of the flash tank
const LINES: [string, string, PipeIn['kind']][] = [['evo', '1e', 'suc'], ['suc', '1', 'suc'], ['lpd', '2L', 'gas'], ['ecog', '7', 'gas'], ['dis', '2', 'dis'],
  ['gco', '3', 'liq'], ['liqx', '3x', 'liq'], ['ftl', '6', 'liq'], ['ftlx', '6x', 'liq']];
function pipeIn(c: Circuit, f: Fluid): PipeIn[] {
  const out: PipeIn[] = [];
  for (const [key, pt, k0] of LINES) {
    const q = c.pts[pt]; if (!q || !(q.m > 0)) continue;
    const sat = f.sat(q.p), liq = k0 === 'liq', kind: PipeIn['kind'] = liq && !sat ? 'dense' : k0;
    let mu = f.mu(q.p, q.T + TK, q.x);
    if (!Number.isFinite(mu)) mu = q.d > 250 ? 1.2e-4 : 1.4e-5;       // no viscosity model: a typical value
    let Tsat: number | null = null, dpdT: number | null = null;
    if (sat) {
      const s2 = f.sat(q.p * 1.02), T0 = liq ? sat.Tb : sat.Td, T1 = s2 ? (liq ? s2.Tb : s2.Td) : NaN;
      Tsat = T0 - TK; if (Number.isFinite(T1) && T1 > T0) dpdT = q.p * 0.02 / (T1 - T0);
    }
    out.push({ circuit: c.key, key, pt, kind, p: q.p, T: q.T, rho: q.d, mu, m: q.m, Tsat, dpdT });
  }
  return out;
}
/** standstill pressure of the low side, Pa: the dew pressure 10 K above the source inlet (the plant warms up to the
 *  source when it stands still), not below 1.3 times the evaporating pressure; for the low circuit of a cascade too */
function standstill(f: Fluid, inp: Inputs, c: Circuit): number {
  const pd = f.pDew(inp.Tsi + 10 + TK);
  return Math.max(Number.isFinite(pd) ? pd : 0, 1.3 * c.pe);
}

export function compute(inp: Inputs): CalcOut {
  const t0 = Date.now();
  const s = solve(inp);
  const dia: DiaData = { domes: [], paths: [], iso: [] };
  if (s.r.ok) {
    const seen = new Set<string>();
    for (const c of s.r.circuits) {
      const f = fluidOf(c.spec);
      if (!seen.has(f.name)) { seen.add(f.name); try { dia.domes.push(domeOf(f)); } catch { /* no dome */ } }
      try { dia.paths.push(...paths(c, f)); } catch { /* no paths */ }
    }
    // isolines of each fluid over the range of all its circuits
    for (const name of seen) {
      const cs = s.r.circuits.filter(c => fluidOf(c.spec).name === name), pts = dia.paths.filter(x => cs.some(c => c.key === x.circuit)).flatMap(x => x.pts);
      if (pts.length) try { dia.iso.push(...isoLines(fluidOf(cs[0].spec), pts)); } catch { /* no isolines */ }
    }
  }
  const pipe: PipeIn[] = [], psL: Record<string, number> = {};
  if (s.r.ok) for (const c of s.r.circuits) {
    try { const f = fluidOf(c.spec); pipe.push(...pipeIn(c, f)); psL[c.key] = standstill(f, inp, c); } catch { /* no pipe data */ }
  }
  let he: (HeDuty | HeNo)[] = [];
  try { he = heDuties(inp, s.r); } catch { /* no duties */ }
  return { s, dia, ms: Date.now() - t0, pipe, psL, he };
}
