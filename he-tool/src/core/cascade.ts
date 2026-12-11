// Brazed plate cascade heat exchanger: the low stage condenses on side A, the high stage evaporates on side B,
// counter flow. Both sides are refrigerants and are marched in enthalpy with the plate correlations of the single
// exchanger (side A: Yan / Longo condensation with wet-wall desuperheating; side B: Amalfi / Yan boiling, Martin
// in single phase). Given: A condensing t (dew, inlet), A gas inlet t, A outlet subcooling; B evaporating t (dew,
// outlet), B liquid t before its valve, B outlet superheat. Unknown: both flows (one duty).
// In counter flow side B leaves at z = 0, where side A enters: the march starts from both known states there
// (A inlet; B outlet at its target superheat and pressure) and runs to z = L. The flow ratio mB/mA follows from the
// energy balance at the targets, the A flow from A reaching its subcooling at z = L; side B then arrives at its valve
// enthalpy by the balance. The ratio is refreshed with the outlet pressures (2–3 rounds).
import { plateAreas, plateGeomErrors, sideA, type Ctx, type PlateGeom, type PlateAreas, type PlEvapCorr, type PlCondCorr } from './plate';
import { getFluid, type Fluid, type FluidSpec } from './fluid';
import { rhoCharge } from './refside';

const K = 273.15;
export interface CascInput {
  geom: PlateGeom;
  /** side A, low stage (condensing) */ fluidA: FluidSpec; tc: number; tIn: number; sc: number;
  /** side B, high stage (evaporating) */ fluidB: FluidSpec; te: number; tLiq: number; sh: number;
  /** side B inlet enthalpy, J/kg (liquid at its own pressure, throttled); when given it replaces saturated liquid at tLiq */ hBin?: number;
  nseg?: number; rf?: number; kA?: number; kB?: number; evapCorr?: PlEvapCorr; condCorr?: PlCondCorr; mixCorr?: boolean;
}
export interface CascPt { z: number; TA: number; TB: number; xA: number; xB: number; hA: number; hB: number; U: number; q: number; pA: number; pB: number }
export interface CascSide { /** saturation drop at the same phase (dew at inlet − dew at outlet), K; glide at the inlet, K */ dTsat: number; glide: number; m: number; pIn: number; pOut: number; tIn: number; tOut: number; xIn: number; xOut: number; dp: number; G: number; hMean: number; charge: number; sh: number; sc: number; tSatIn: number; tSatOut: number; vPort: number }
export interface CascResult {
  ok: boolean; err?: string; warn: string[]; a: PlateAreas;
  Q: number; A: CascSide; B: CascSide; U: number; UA: number; lmtd: number; pinch: number; profile: CascPt[]; evals: number;
}

export function solveCascade(inp: CascInput): CascResult {
  const g = inp.geom, a = plateAreas(g), warn: string[] = [];
  const side0 = {} as CascSide;
  const empty = (err: string): CascResult => ({ ok: false, err, warn, a, Q: 0, A: side0, B: side0, U: 0, UA: 0, lmtd: NaN, pinch: NaN, profile: [], evals: 0 });
  const ge = plateGeomErrors(g);
  if (ge.length) return empty(ge[0]);
  let FA: Fluid, FB: Fluid;
  try { FA = getFluid(inp.fluidA); FB = getFluid(inp.fluidB); } catch { return empty('err.fluid'); }
  if (!(inp.tc + K < FA.Tc - 0.5)) return empty('err.tc');
  if (!(inp.te + K < FB.Tc - 0.5)) return empty('err.te');
  const byH = typeof inp.hBin === 'number' && Number.isFinite(inp.hBin);
  if (!byH && !(inp.tLiq + K < FB.Tc - 0.5)) return empty('err.cs.tliq:' + (FB.Tc - K - 0.5).toFixed(1));
  if (!(inp.te < inp.tc - 0.5)) return empty('err.cs.dt');
  if ((FA.mix && FA.mix.est) || (FB.mix && FB.mix.est)) warn.push('w.bipest');
  const co2low = (F: Fluid, t: number) => !!F.mix && F.mix.f.some(f => f.spec.name === 'CarbonDioxide') && t + K < 225;
  if (co2low(FA, Math.min(inp.tc - inp.sc - 10, inp.te)) || co2low(FB, inp.te)) return empty('err.mixlow');
  try {
    const kA = inp.kA ?? 1, kB = inp.kB ?? 1, Rw = g.t / g.kPlate, rf = inp.rf ?? 0;
    // side A inlet (tc = dew point at the inlet nozzle)
    const pAin = FA.pSat(inp.tc + K, 1), sAin = FA.sat(pAin);
    if (FA.mix && pAin > FA.pMixMax) return empty('err.mixcrit');
    if (!(inp.tIn + K > sAin.Tv)) return empty('err.cdin');
    const hAin = FA.hPT(pAin, inp.tIn + K + 1e-6);
    const hAtgt = (p: number) => FA.hPT(p, FA.sat(p).Tl - Math.max(0.05, inp.sc));
    // side B outlet (te = dew point at the outlet nozzle, its target) and its inlet enthalpy (liquid at the valve)
    const pBout = FB.pSat(inp.te + K, 1), sBout = FB.sat(pBout);
    if (!byH && FB.mix && FB.pSat(inp.tLiq + K, 0) > FB.pMixMax) return empty('err.mixcrit');
    const hBout = FB.hPT(pBout, sBout.Tv + Math.max(0.05, inp.sh));
    const hBin = byH ? inp.hBin! : FB.sat(FB.pSat(inp.tLiq + K, 0)).hl;
    if (!(hBin < sBout.hv)) return empty('err.evin');
    if (inp.te + inp.sh >= inp.tIn) return empty('err.cs.shmax:' + (inp.tIn - inp.te).toFixed(1));
    // the A liquid leaves at its bubble point − sc (a blend's bubble point lies below tc by its glide)
    const tBubA = sAin.Tl - K;
    if (tBubA - inp.sc <= inp.te) return empty('err.cs.scmax:' + (tBubA - inp.te).toFixed(1));
    const rho = (st: ReturnType<Fluid['ph']>) => (st.ph === 'tp' && st.sat ? 1 / (st.x / st.sat.rhov + (1 - st.x) / st.sat.rhol) : st.rho);
    const sA0 = FA.ph(pAin, hAin), sB0 = FB.ph(pBout, hBout);
    // the lowest enthalpies the march may reach: A cooled to the B inlet t, B cooled below its valve liquid
    const hBfloor = hBin - 0.5 * (hBout - hBin);
    let evals = 0;
    type M = { hA: number; pA: number; hB: number; pB: number; Q: number; pts: CascPt[]; chA: number; chB: number; hAs: number; hBs: number; pinch: number; cross: boolean; n: number };
    const march = (n: number, mA: number, mB: number, keep: boolean): M => {
      evals++;
      const base = { inp: { evapCorr: inp.evapCorr, condCorr: inp.condCorr, mixCorr: inp.mixCorr } as unknown as Ctx['inp'], g, a, n };
      const cA = { ...base, F: FA } as unknown as Ctx, cB = { ...base, F: FB } as unknown as Ctx;
      const dA = a.A / n, dz = g.L / n;
      const GA = mA / (a.nA * a.Ach), GB = mB / (a.nB * a.Ach);
      // ports: 0.7 velocity heads each (1.4 for the pair, Shah & Focke 1988): A loses its inlet port before the
      // channels; B's channels end above te's nozzle pressure by its outlet port
      const portA = (r: number) => 0.7 * (mA / a.Aport) ** 2 / (2 * r), portB = (r: number) => 0.7 * (mB / a.Aport) ** 2 / (2 * r);
      let hA = hAin, pA = Math.max(1e3, pAin - portA(rho(sA0))), hB = hBout, pB = pBout + portB(rho(sB0)), Q = 0, chA = 0, chB = 0, hAs = 0, hBs = 0, pinch = Infinity, q = 3000, cross = false;
      let sA = FA.ph(pA, hA), sB = FB.ph(pB, hB);
      const pts: CascPt[] = [];
      for (let i = 0; i < n; i++) {
        // coefficients: A cooled (condensing / desuperheating, wall towards B), B heated (boiling / superheating)
        const bB = sideA(cB, sB, GB, q, true, sA.T, 0);
        const hBc = bB.h * kB, Rb = 1 / hBc + Rw + rf;
        const bA = sideA(cA, sA, GA, q, false, sB.T, Rb);
        const hAc = bA.h * kA;
        const U = 1 / (1 / hAc + Rw + rf + 1 / hBc);
        const dT0 = sA.T - sB.T;
        pinch = Math.min(pinch, dT0);
        if (dT0 <= 0) { cross = true; }
        // the heat of the segment: U·dA·ΔT, but never more than A can give down to the B temperature here or than B
        // can take (so that no state leaves the fluid's range); trapezoid with the end states, cut where they cross
        let cap = Math.max(0, mB * (hB - hBfloor));
        try { cap = Math.min(cap, Math.max(0, mA * (hA - FA.hPT(sA.p, sB.T)))); } catch { /* no cap from A */ }
        const dQ0 = Math.min(Math.max(0, U * dA * dT0), cap);
        const s1A = FA.ph(Math.max(1e3, pA - bA.f * dz / a.Dh * GA * GA / (2 * bA.rho)), hA - dQ0 / mA);
        const s1B = FB.ph(pB + bB.f * dz / a.Dh * GB * GB / (2 * bB.rho), hB - dQ0 / mB);
        const dT1 = s1A.T - s1B.T;
        let dQ = dT1 * dT0 <= 0 ? dQ0 * dT0 / (dT0 - dT1 || 1e-12) : Math.min(cap, U * dA * (dT0 + dT1) / 2);
        dQ = Math.max(0, dQ);
        q = dQ / dA;
        const hAn = hA - dQ / mA, hBn = hB - dQ / mB;
        const mA_ = FA.ph(s1A.p, (hA + hAn) / 2), mB_ = FB.ph(s1B.p, (hB + hBn) / 2);
        const bA2 = sideA(cA, mA_, GA, q, false, sB.T, Rb), bB2 = sideA(cB, mB_, GB, q, true, sA.T, 0);
        const pAn = Math.max(1e3, pA - (bA.f + bA2.f) / 2 * dz / a.Dh * GA * GA / (bA.rho + bA2.rho));
        const pBn = pB + (bB.f + bB2.f) / 2 * dz / a.Dh * GB * GB / (bB.rho + bB2.rho);
        const nA = FA.ph(pAn, hAn), nB = FB.ph(pBn, hBn);
        // acceleration: A decelerates as it condenses (pressure recovery), B accelerates as it boils (towards z = 0)
        const pAe = Math.max(1e3, pAn - GA * GA * (1 / rho(nA) - 1 / rho(sA)));
        const pBe = pBn + GB * GB * (1 / rho(sB) - 1 / rho(nB));
        chA += (mA_.ph === 'tp' && mA_.sat ? rhoCharge(mA_.x, mA_.sat) : mA_.rho) * a.Vch / n * a.nA;
        chB += (mB_.ph === 'tp' && mB_.sat ? rhoCharge(mB_.x, mB_.sat) : mB_.rho) * a.Vch / n * a.nB;
        hAs += hAc; hBs += hBc; Q += dQ;
        if (keep) pts.push({ z: (i + 0.5) * dz, TA: (sA.T + nA.T) / 2 - K, TB: (sB.T + nB.T) / 2 - K, xA: mA_.x, xB: mB_.x, hA: hAc, hB: hBc, U, q, pA: (pA + pAe) / 2, pB: (pB + pBe) / 2 });
        hA = hAn; pA = pAe; hB = hBn; pB = pBe;
        sA = FA.ph(pA, hA); sB = FB.ph(pB, hB);
      }
      pinch = Math.min(pinch, sA.T - sB.T);
      pA = Math.max(1e3, pA - portA(rho(sA)));
      pB = pB + portB(rho(sB));
      return { hA, pA, hB, pB, Q, pts, chA, chB, hAs, hBs, pinch, cross, n };
    };
    // the flow of A for its subcooling at the outlet, with mB = ratio · mA; f rises with the flow (less subcooling).
    // A flow that cannot be marched counts as too little flow (too much cooling).
    const FAILF = -1e9;
    const tolF = Math.max(100, 0.05 * FA.propsPT(pAin, sAin.Tl - Math.max(0.5, inp.sc)).cp);  // 0.05 K of liquid
    let ratio = (hAin - hAtgt(pAin)) / (hBout - hBin);
    const solveFor = (n: number, m0: number): { m: number; r: M; f: number } | null => {
      let mA = m0, M0: M | null = null, fBest = Infinity;
      for (let round = 0; round < 4; round++) {
        const f = (m: number) => { try { const r = march(n, m, ratio * m, false); return { r, f: r.hA - hAtgt(r.pA) }; } catch { return { r: null as unknown as M, f: FAILF }; } };
        let m1 = mA, e1 = f(m1), m2 = e1.f > 0 ? m1 / 2 : m1 * 2, e2 = f(m2);
        for (let k = 0; k < 60 && e1.f * e2.f > 0; k++) { if (e2.f !== FAILF && Math.abs(e2.f) < Math.abs(e1.f)) { m1 = m2; e1 = e2; } m2 = e1.f > 0 ? m1 / 2 : m1 * 2; e2 = f(m2); }
        if (e1.f * e2.f > 0) return null;
        let best = Math.abs(e1.f) < Math.abs(e2.f) ? { m: m1, e: e1 } : { m: m2, e: e2 };
        for (let k = 0; k < 80; k++) {
          const l1 = Math.log(m1), l2 = Math.log(m2);
          let l = e1.f === FAILF || e2.f === FAILF ? (l1 + l2) / 2 : l2 - e2.f * (l2 - l1) / (e2.f - e1.f);
          if (!(l > Math.min(l1, l2) + 0.01 * Math.abs(l2 - l1) && l < Math.max(l1, l2) - 0.01 * Math.abs(l2 - l1))) l = (l1 + l2) / 2;
          const m = Math.exp(l), e = f(m);
          if (e.f !== FAILF && Math.abs(e.f) < Math.abs(best.e.f)) best = { m, e };
          if (e.f * e2.f < 0) { m1 = m2; e1 = e2; } else if (e1.f !== FAILF) e1 = { ...e1, f: e1.f / 2 };
          m2 = m; e2 = e;
          if ((e.f !== FAILF && Math.abs(e.f) < tolF / 4) || Math.abs(l2 - l1) < 1e-9) break;
        }
        if (best.e.f === FAILF) return null;
        mA = best.m; M0 = best.e.r; fBest = best.e.f;
        const rN = (hAin - hAtgt(M0.pA)) / (hBout - hBin);
        if (Math.abs(rN / ratio - 1) < 1e-4) break;
        ratio = rN;
      }
      return M0 ? { m: mA, r: M0, f: fBest } : null;
    };
    // start from a flow for U ≈ 500 W/(m²K) at the mean ΔT of the saturation temperatures
    const m0 = Math.min(50, Math.max(1e-5, 500 * a.A * Math.max(1, inp.tc - inp.te) / (hAin - hAtgt(pAin))));
    // the residual is not smooth where a phase boundary meets a coarse segment: refine the segments until it closes
    let n = Math.max(10, Math.min(200, Math.round(inp.nseg ?? 40))), sol = solveFor(n, m0);
    while ((!sol || Math.abs(sol.f) > tolF) && n < 320) { n = Math.min(320, n * 2); sol = solveFor(n, sol?.m ?? m0); }
    if (!sol) return empty('err.target');
    if (Math.abs(sol.f) > tolF) return empty('err.cs.conv');
    if (n !== Math.round(inp.nseg ?? 40)) warn.push('w.cs.nseg:' + n);
    const mA = sol.m, mB = ratio * mA;
    const R = march(n, mA, mB, true);
    if (R.cross || R.pinch < 0.05) warn.push('w.cs.cross');
    const stAo = FA.ph(R.pA, R.hA), stBi = FB.ph(R.pB, R.hB), stBo = FB.ph(pBout, hBout), stAi = FA.ph(pAin, hAin);
    // side B arrives at the valve enthalpy by the balance: the gap measures the closure
    if (Math.abs(R.hB - hBin) > 0.01 * (hBout - hBin)) warn.push('w.cs.bal:' + ((R.hB - hBin) / (hBout - hBin) * 100).toFixed(1));
    const scA = stAo.ph === 'l' && stAo.sat ? stAo.sat.Tl - stAo.T : NaN;
    const shB = stBo.sat ? stBo.T - stBo.sat.Tv : NaN;
    if (!(stAo.ph === 'l')) warn.push('w.cdnosc');
    const U = R.pts.reduce((s, p) => s + p.U, 0) / R.pts.length;
    const GA = mA / (a.nA * a.Ach), GB = mB / (a.nB * a.Ach);
    // the plate correlations come from G of about 10–100 kg/(m²s) (Yan condensation 60–120)
    if (GA < 10 || GB < 10) warn.push('w.cs.lowG:' + GA.toFixed(1) + ' / ' + GB.toFixed(1));
    const sideOf = (m: number, G: number, si: ReturnType<Fluid['ph']>, so: ReturnType<Fluid['ph']>, pIn: number, pOut: number, hs: number, ch: number, sh: number, sc: number, cond: boolean): CascSide => ({
      dTsat: (() => { const F = cond ? FA : FB; try { return F.sat(pIn).Tv - F.sat(pOut).Tv; } catch { return NaN; } })(),
      glide: (() => { const F = cond ? FA : FB; try { const q = F.sat(pIn); return q.Tv - q.Tl; } catch { return 0; } })(),
      m, pIn, pOut, tIn: si.T - K, tOut: so.T - K, xIn: si.x, xOut: so.x, dp: pIn - pOut, G, hMean: hs / R.n, charge: ch, sh, sc,
      tSatIn: si.sat ? (cond ? si.sat.Tv : si.sat.Tl) - K : NaN, tSatOut: so.sat ? (cond ? so.sat.Tl : so.sat.Tv) - K : NaN,
      vPort: m / a.Aport / Math.min(rho(si), rho(so)),
    });
    return {
      ok: true, warn, a, Q: R.Q, evals,
      A: sideOf(mA, GA, stAi, stAo, pAin, R.pA, R.hAs, R.chA, NaN, scA, true),
      B: sideOf(mB, GB, stBi, stBo, R.pB, pBout, R.hBs, R.chB, shB, NaN, false),
      U, UA: U * a.A, lmtd: R.Q / (U * a.A), pinch: R.pinch, profile: R.pts,
    };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    return empty(msg.startsWith('err.') ? msg : 'err.calc:' + msg);
  }
}
