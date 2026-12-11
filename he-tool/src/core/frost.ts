// Frost build-up on an air coil (evaporator or liquid cooler) in time, and the defrost it then needs.
//
// Frosting (quasi-steady steps): at each step the coil is solved with the frost layer it has; moisture removed
// from the air on walls below 0 °C deposits as frost in that row (coil.ts). The layer of row r has the mass M_r
// and the mean density of Hayashi et al. (1977), ρ = 650·exp(0.277·T_fs) kg/m³ (T_fs the frost-surface
// temperature, °C; valid −18.6…−5 °C, held at the limits outside; not below 100 kg/m³, our assumption), unless a
// density is given; its thickness is
// δ = M/(ρ·A_r), its conductivity k = 0.132 + 3.13e-4·ρ + 1.6e-7·ρ² W/(m·K) (Lee et al. 1997). The layer narrows
// the air passage (fins thicker by 2δ, collars by 2δ) and adds its conduction resistance δ/k. The air flow is held,
// or follows a fan curve dp = p0·(1 − (V/V0)²) through the clean design point. Defrost is due when the duty falls
// below the given share of the clean duty, or the frost fills the given share of the fin gap.
//
// Defrost energy: frost warmed to 0 °C and melted (c_ice 2.05 kJ/(kg·K), L 333.5 kJ/kg), fins and tubes warmed
// from the wall temperature to the end temperature, and (liquid coils) the liquid in the tubes; divided by the
// defrost efficiency (the share that does that work: the rest warms the room and the frame). Measured efficiencies
// (NREL review, Lu, Huang & Woods 2024): electric about 44–45 %, warm brine 16–45 %, reverse cycle 56–61 %.
// The power is that energy over the defrost time. Electric: per heater, per metre and per cm² of sheath. Warm
// glycol in its own tubes (a second circuit) placed in the pack between the refrigerant tubes (no refrigerant in
// those places while cooling): the flow that delivers the power to the melting frost at 0 °C, ε-NTU with α inside,
// the fin cell each glycol tube heats (Schmidt annular fin) and the frost layer; Δp of straight tubes (no bends).
import { solveCoil, frostRows, type CoilInput, type CoilResult } from './coil';
import { jf, airDp } from './airside';
import * as AIR from './air';
import { getFluid, type FluidSpec } from './fluid';
import { hSingle, fDarcy } from './refside';

export interface DefrostIn {
  method: 'el' | 'gly';
  /** coil temperature at the end of the defrost, °C */ tEnd: number;
  /** defrost time, min */ tMin: number;
  /** defrost efficiency, 0…1 */ eta: number;
  /** specific heats of fin and tube materials, J/(kg·K) */ cFin: number; cTube: number;
  /** electric heaters: count, heated length of one, m, sheath diameter, m */ nHeat: number; lHeat: number; dHeat: number;
  /** glycol circuit: liquid, inlet t (°C), tubes, circuits, tube inside diameter and length (m), pressure (Pa) */
  gly: { fluid: FluidSpec; tIn: number; nTubes: number; nCirc: number; Di: number; L: number; p: number };
}
export interface FrostInput {
  coil: CoilInput;
  /** longest time to simulate, h; step, min */ hours: number; dtMin: number;
  /** fan: static pressure at zero flow, Pa (0: the air flow is held) */ fanP0: number;
  /** defrost when the duty falls to this share of the clean duty, or the frost fills this share of the fin gap */
  stopQ: number; stopBlock: number;
  /** frost density, kg/m³ (0: Hayashi) */ rhoF: number;
  def: DefrostIn;
}
export interface FrostPt { t: number; Q: number; V: number; dpAir: number; mFrost: number; dMax: number; block: number; tAo: number; m: number }
export interface FrostRow { m: number; delta: number; rho: number; k: number; block: number; tFs: number }
export interface DefrostOut {
  M: number; Emelt: number; Emetal: number; Eliq: number; Euse: number; Ein: number; P: number;
  el?: { per: number; perM: number; perCm2: number };
  gly?: { ok: boolean; err?: string; m: number; V: number; tOut: number; v: number; Re: number; dp: number; Q: number;
    /** fin efficiency of the cell a glycol tube heats; coefficient fin -> melting frost, W/(m²K); share of the
     *  resistance on the outside (fin + frost) */ etaF?: number; hs?: number; rOut?: number };
}
export interface FrostResult {
  ok: boolean; err?: string; warn: string[];
  pts: FrostPt[]; tStop: number;
  /** the state at the defrost (interpolated within the last step) */ end: FrostPt; reason: 'q' | 'block' | 'time' | 'fail'; failErr?: string;
  rows: FrostRow[]; Q0: number; Qmean: number; def: DefrostOut;
  /** per cycle (frosting + defrost): mean defrost power, kW, and the share of the cooling lost */
  cyc: { Pmean: number; lost: number; perDay: number; /** a defrost criterion was reached (else the run stopped on time or failed) */ ok?: boolean };
}

const C_ICE = 2050, L_ICE = 333.5e3;
/** Hayashi et al. (1977) within its range; not below RHO_MIN: colder than about −7 °C it gives very light frost
 *  (4 kg/m³ at −18.6 °C), which does not match the hours-long intervals of freezer coils (densification). The floor
 *  is our assumption: give the density when it is known. */
export const RHO_MIN = 100;
export const hayashi = (tFs: number) => Math.max(RHO_MIN, 650 * Math.exp(0.277 * Math.min(-5, Math.max(-18.6, tFs))));
export const kFrost = (rho: number) => 0.132 + 3.13e-4 * rho + 1.6e-7 * rho * rho;

/** air pressure drop of the coil with the frost layer at the volume flow V (m³/h at the inlet) */
function dpAt(inp: CoilInput, fr: ReturnType<typeof frostRows>, V: number, tOut: number, wOut: number): number {
  const p = inp.air.p ?? AIR.P_ATM, wIn = AIR.wOf(inp.air.t, inp.air.rh, p);
  const mTot = V / 3600 / AIR.vOf(inp.air.t, wIn, p) * (1 + wIn);
  const rhoIn = AIR.rhoOf(inp.air.t, wIn, p), rhoOut = AIR.rhoOf(tOut, wOut, p), mu = AIR.muAir((inp.air.t + tOut) / 2);
  const a = fr[0].a0;
  return fr.reduce((acc, f) => { const G = mTot / f.a.Ac; return acc + airDp(G, jf(G * a.Dc / mu, inp.geom, a).f, { ...a, Ac: f.a.Ac, sigma: f.a.sigma }, rhoIn, rhoOut); }, 0) / fr.length;
}

export function solveFrost(fi: FrostInput): FrostResult {
  const inp = fi.coil, g = inp.geom, warn: string[] = [];
  const fail = (err: string): FrostResult => ({ ok: false, err, warn, pts: [], tStop: 0, end: {} as FrostPt, reason: 'fail', rows: [], Q0: 0, Qmean: 0, def: {} as DefrostOut, cyc: { Pmean: 0, lost: 0, perDay: 0 } });
  if (!(inp.kind === 'evap' || (inp.kind === 'liq' && inp.tIn! < inp.air.t))) return fail('err.fr.kind');
  const r0 = solveCoil(inp);
  if (!r0.ok) return fail(r0.err!);
  if (!r0.frostRows || r0.frostRows.every(f => !(f.dm > 0))) return fail('err.fr.none');
  // the free gap that frost closes first: between the fins, or between the collars of neighbouring tubes
  const Nr = g.Nr, Ar = r0.a.Ao / Nr, gap = Math.min(g.Fp - g.tf, g.Pt - r0.a.Dc);
  const M = new Array(Nr).fill(0), rho = new Array(Nr).fill(fi.rhoF > 0 ? fi.rhoF : 100), delta = new Array(Nr).fill(0);
  let tFs = r0.frostRows.map(f => f.tFs);
  let rates = r0.frostRows.map(f => f.dm);
  // fan curve through the clean design point
  const V1 = inp.air.V;
  let V0 = Infinity;
  if (fi.fanP0 > 0) {
    if (!(fi.fanP0 > r0.air.dp * 1.02)) return fail('err.fr.fan:' + r0.air.dp.toFixed(0));
    V0 = V1 / Math.sqrt(1 - r0.air.dp / fi.fanP0);
  }
  const Q0 = Math.abs(r0.Q);
  const pts: FrostPt[] = [{ t: 0, Q: Q0, V: V1, dpAir: r0.air.dp, mFrost: 0, dMax: 0, block: 0, tAo: r0.air.tOut, m: r0.m }];
  let last: CoilResult = r0, V = V1, reason: FrostResult['reason'] = 'time', tStop = fi.hours, failErr: string | undefined;
  // adaptive step: at most the step given, and at least 20 steps to the gap limit at the current rates (the
  // accuracy rule wins); only a very long horizon with a small step stretches it (at most MAX_STEPS steps)
  const H = fi.hours * 3600, MAX_STEPS = 400, uDt = Math.max(1, fi.dtMin) * 60;
  const stepAt = (n: number, t: number) => {
    let lim = Infinity;
    for (let r = 0; r < Nr; r++) if (rates[r] > 0) {
      const rh = fi.rhoF > 0 ? fi.rhoF : Math.max(rho[r], hayashi(tFs[r]));
      const left = Math.max(0.05 * fi.stopBlock * gap / 2, fi.stopBlock * gap / 2 - delta[r]) * rh * Ar;
      lim = Math.min(lim, Math.max(60, left / rates[r] / 20));
    }
    return Math.min(lim, Math.max(uDt, (H - t) / Math.max(1, MAX_STEPS - n)), H - t);
  };
  let hayOut = false, tNow = 0, melt = false;
  for (let n = 1; n <= MAX_STEPS + 50 && tNow < H - 1; n++) {
    const dt = stepAt(n - 1, tNow);
    for (let r = 0; r < Nr; r++) {
      const dM = Math.max(0, rates[r]) * dt;
      if (fi.rhoF > 0) rho[r] = fi.rhoF;
      else if (isFinite(tFs[r])) {
        if (tFs[r] > -5 || 650 * Math.exp(0.277 * Math.max(-18.6, tFs[r])) < RHO_MIN) hayOut = true;
        // the new layer at its own density (mass-weighted mean, independent of the step)
        const rNew = hayashi(tFs[r]);
        rho[r] = M[r] + dM > 0 ? (M[r] + dM) / (M[r] / (rho[r] || rNew) + dM / rNew) : rNew;
      }
      M[r] += dM;
      delta[r] = Math.min(0.5 * gap * 0.999, M[r] / (rho[r] * Ar));
    }
    tNow += dt;
    const frost = { delta: [...delta], k: rho.map(kFrost) };
    const fr = frostRows(g, frost);
    if (V0 < Infinity) {
      // the fan point: dp of the coil = dp of the fan
      let lo = 0, hi = V0;
      for (let k = 0; k < 50; k++) { const v = (lo + hi) / 2; if (dpAt(inp, fr, v, last.air.tOut, last.air.wOut) > fi.fanP0 * (1 - (v / V0) ** 2)) hi = v; else lo = v; }
      V = (lo + hi) / 2;
    }
    const res = solveCoil({ ...inp, air: { ...inp.air, V }, frost, m: last.m });
    const t = tNow / 3600;
    const block = Math.max(...delta) * 2 / gap;
    if (tFs.some((v, r) => rates[r] > 0 && v > -0.05)) melt = true;
    if (!res.ok) { reason = 'fail'; failErr = res.err; tStop = pts[pts.length - 1].t; break; }
    last = res;
    const Q = Math.abs(res.Q);
    pts.push({ t, Q, V, dpAir: res.air.dp, mFrost: M.reduce((a, b) => a + b, 0), dMax: Math.max(...delta), block, tAo: res.air.tOut, m: res.m });
    if (res.frostRows) { rates = res.frostRows.map(f => f.dm); tFs = res.frostRows.map((f, r) => isFinite(f.tFs) ? f.tFs : tFs[r]); }
    // the criteria, interpolated within the step
    const p0 = pts[pts.length - 2], p1 = pts[pts.length - 1];
    const cross = (a0: number, a1: number, lim: number) => p0.t + (p1.t - p0.t) * Math.min(1, Math.max(0, (lim - a0) / (a1 - a0 || 1e-12)));
    if (Q <= fi.stopQ * Q0) { reason = 'q'; tStop = cross(p0.Q, p1.Q, fi.stopQ * Q0); break; }
    if (block >= fi.stopBlock) { reason = 'block'; tStop = cross(p0.block, p1.block, fi.stopBlock); break; }
  }
  if (hayOut && !(fi.rhoF > 0)) warn.push('w.fr.hay');
  if (melt) warn.push('w.fr.melt');
  if (reason === 'time') warn.push('w.fr.time:' + fi.hours);
  // with the air flow held the narrowing passages speed the air up and the duty hardly falls: the duty criterion
  // acts only with a fan curve
  if (!(fi.fanP0 > 0) && reason !== 'q' && reason !== 'fail') warn.push('w.fr.qflat');
  // frost at the stop: the mass at tStop (linear in the last step)
  const pe = pts[pts.length - 1], pb = pts.length > 1 ? pts[pts.length - 2] : pe;
  const Mstop = reason === 'fail' || pe.t === pb.t ? pe.mFrost : pb.mFrost + (pe.mFrost - pb.mFrost) * (tStop - pb.t) / (pe.t - pb.t);
  const fe = pe.t === pb.t ? 0 : Math.min(1, Math.max(0, (tStop - pb.t) / (pe.t - pb.t)));
  const end = Object.fromEntries(Object.keys(pe).map(k => [k, (pb as any)[k] + ((pe as any)[k] - (pb as any)[k]) * fe])) as unknown as FrostPt;
  // the rows at the stop (scaled back from the end of the last step)
  const fRow = pe.mFrost > 0 ? Math.min(1, Mstop / pe.mFrost) : 1;
  const rows: FrostRow[] = M.map((m, r) => ({ m: m * fRow, delta: delta[r] * fRow, rho: rho[r], k: kFrost(rho[r]), block: 2 * delta[r] * fRow / gap, tFs: tFs[r] }));
  // mean duty over the frosting time (trapezoid up to tStop)
  let qInt = 0;
  for (let k = 1; k < pts.length && pts[k - 1].t < tStop; k++) {
    const ta = pts[k - 1].t, tb = Math.min(pts[k].t, tStop), qb = pts[k - 1].Q + (pts[k].Q - pts[k - 1].Q) * (tb - ta) / (pts[k].t - ta);
    qInt += (pts[k - 1].Q + qb) / 2 * (tb - ta);
  }
  const Qmean = tStop > 0 ? qInt / tStop : Q0;
  // defrost
  const d = fi.def;
  const tWall = (() => { const fr = last.frostRows ?? r0.frostRows!; let s = 0, w = 0; fr.forEach(f => { if (f.dm > 0 && isFinite(f.tWall)) { s += f.dm * f.tWall; w += f.dm; } }); return w > 0 ? s / w : (inp.te ?? 0); })();
  const tFrost = Math.min(0, tWall);
  const Emelt = Mstop * (C_ICE * (0 - tFrost) + L_ICE);
  const dT = Math.max(0, d.tEnd - tWall);
  const Emetal = (r0.a.mFin * d.cFin + r0.a.mTube * d.cTube) * dT;
  let Eliq = 0;
  if (inp.kind === 'liq') { try { const F = getFluid(inp.fluid), pr = F.propsPT(inp.pIn!, (inp.tIn! + d.tEnd) / 2 + 273.15); Eliq = r0.a.Vi * pr.rho * pr.cp * dT; } catch { /* none */ } }
  const Euse = Emelt + Emetal + Eliq, Ein = Euse / Math.min(1, Math.max(0.05, d.eta)), P = Ein / (Math.max(1, d.tMin) * 60);
  const def: DefrostOut = { M: Mstop, Emelt, Emetal, Eliq, Euse, Ein, P };
  if (d.method === 'el' && d.nHeat > 0) {
    const per = P / d.nHeat;
    def.el = { per, perM: per / Math.max(1e-3, d.lHeat), perCm2: per / (Math.PI * Math.max(1e-3, d.dHeat) * Math.max(1e-3, d.lHeat) * 1e4) };
  }
  if (d.method === 'gly') {
    // the frost layer at the stop: the melt front starts at the fin and moves out, so on average half the layer
    // conducts (mass-weighted mean over the rows)
    const mS = rows.reduce((a, q) => a + q.m, 0), dF = mS > 0 ? rows.reduce((a, q) => a + q.m * q.delta, 0) / mS : 0, kF = mS > 0 ? rows.reduce((a, q) => a + q.m * q.k, 0) / mS : 0.15;
    const g = inp.geom, A = r0.a;
    def.gly = glycol(d, P, { Ao: A.Ao, Af: A.Af, Dc: A.Dc, tf: g.tf, kFin: g.kFin, face: g.Nt * g.Pt * g.Nr * g.Pl, nTot: g.Nt * g.Nr, hs: kF / Math.max(dF / 2, 5e-5) });
  }
  if (def.gly && !def.gly.ok) warn.push(def.gly.err!);
  if (def.gly?.ok && def.gly.v > 2.5) warn.push('w.fr.glyv');
  const cycH = tStop + d.tMin / 60;
  const cyc = { Pmean: Ein / (cycH * 3600), lost: cycH > 0 ? 1 - Qmean * tStop / (Q0 * cycH) : 0, perDay: cycH > 0 ? 24 / cycH : 0, ok: reason === 'q' || reason === 'block' };
  return { ok: true, warn, pts, tStop, end, reason, failErr, rows, Q0, Qmean, def, cyc };
}

/** the warm-glycol circuit: the flow that delivers P to the melting frost at 0 °C. The glycol tubes sit in the pack
 *  between the refrigerant tubes; each heats its share of the fin sheet (an annular fin of the same area, Schmidt)
 *  and the frost on it: glycol -> tube wall (α inside) -> fin (efficiency at hs) -> frost layer (hs = k / (δ/2):
 *  half the layer conducts on average while the melt front moves out) -> ice at 0 °C */
function glycol(d: DefrostIn, P: number, geo: { Ao: number; Af: number; Dc: number; tf: number; kFin: number; face: number; nTot: number; hs: number }): NonNullable<DefrostOut['gly']> {
  const G = d.gly, nc = Math.max(1, Math.round(G.nCirc)), nt = Math.round(G.nTubes);
  const bad = (err: string) => ({ ok: false, err, m: 0, V: 0, tOut: NaN, v: 0, Re: 0, dp: 0, Q: 0 });
  if (!(G.tIn > 1)) return bad('err.fr.glyt');
  if (!(nt >= nc && nt % nc === 0)) return bad('err.fr.glyn');
  let F;
  try { F = getFluid(G.fluid); } catch { return bad('err.fluid'); }
  const Lc = nt / nc * G.L, A = Math.PI * G.Di * G.Di / 4, Qc = P / nc;
  // outside of one glycol tube: its own bare tube, and its share of the fin sheet (fins and the other tubes'
  // bare surface, heated through the fin)
  const r = geo.Dc / 2, rE = Math.max(r * 1.01, Math.sqrt(geo.face / nt / Math.PI)), mF = Math.sqrt(2 * geo.hs / (geo.kFin * geo.tf));
  const phi = (rE / r - 1) * (1 + 0.35 * Math.log(rE / r)), x = mF * r * phi, etaF = x > 1e-9 ? Math.tanh(x) / x : 1;
  const aBare = (geo.Ao - geo.Af) / geo.nTot, aCell = geo.Ao / nt;
  const UAo = geo.hs * (aBare + etaF * (aCell - aBare));
  const props = (T: number) => F.propsPT(G.p, T + 273.15);
  // heat of one circuit at the flow m (kg/s), tubes at 0 °C; the properties at the mean temperature
  const heat = (m: number) => {
    let tm = G.tIn * 0.7, q = 0, pr = props(tm);
    for (let k = 0; k < 4; k++) {
      pr = props(tm);
      const h = hSingle(m / A, G.Di, pr.mu, pr.k, pr.cp, G.L);
      const UAt = 1 / (1 / (h * Math.PI * G.Di * G.L) + 1 / UAo);
      const NTU = UAt * nt / nc / (m * pr.cp);
      q = (1 - Math.exp(-NTU)) * m * pr.cp * G.tIn;
      tm = G.tIn - q / (2 * m * pr.cp);
    }
    return { q, pr };
  };
  // the most a circuit can give at 3 m/s
  const mMax = 3 * A * props(G.tIn).rho;
  if (heat(mMax).q < Qc) return bad('err.fr.glyq');
  let lo = 1e-6, hi = mMax;
  for (let k = 0; k < 60; k++) { const m = Math.sqrt(lo * hi); if (heat(m).q < Qc) lo = m; else hi = m; }
  const m = hi, { q, pr } = heat(m);
  const v = m / (pr.rho * A), Re = m / A * G.Di / pr.mu;
  const dp = fDarcy(Re) * Lc / G.Di * pr.rho * v * v / 2;
  const hIn = hSingle(m / A, G.Di, pr.mu, pr.k, pr.cp, G.L), rIn = 1 / (hIn * Math.PI * G.Di * G.L), rOut = 1 / UAo;
  return { ok: true, m: m * nc, V: m * nc / pr.rho * 3600, tOut: G.tIn - q / (m * pr.cp), v, Re, dp, Q: q * nc, etaF, hs: geo.hs, rOut: rOut / (rIn + rOut) };
}
