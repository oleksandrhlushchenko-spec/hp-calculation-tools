// Heat source and heat sink streams other than water heated or cooled without phase change:
//  air  - humid air cooled in the evaporator at atmospheric pressure; it cools at constant moisture down to its dew
//         point and then along the saturation line (the condensate leaves at the air outlet temperature). Frost on the
//         fins and the fan are not modelled.
//  heated air - humid air heated at constant moisture (Twi -> Two): its temperature is linear in the duty.
//  steam - water at the steam pressure heated from the feed temperature to saturation and evaporated to dry
//         saturated steam.
// Each stream is given per kg of its own flow (dry air for air): duty dh, entropy change ds (the integral of dh/T, so
// that its exergy follows as dh - T0·ds), and its temperature profile (K) at a fraction of the duty from the cold end.
import { cp, PAIR } from './cp';
import { TK } from './fluid';

/** prof.kx: fractions where the profile has a kink */
export interface Side { dh: number; ds: number; prof: ((x: number) => number) & { kx?: number[] } }

// ---------------------------------------------------------------- humid air
export const P_ATM = 101325;
/** saturation pressure of water vapour over water (t ≥ 0) or ice (t < 0), Pa (Magnus, Sonntag constants) */
export const pws = (t: number) => (t >= 0 ? 611.2 * Math.exp(17.62 * t / (243.12 + t)) : 611.2 * Math.exp(22.46 * t / (272.62 + t)));
/** humidity ratio of air at the vapour pressure pv, kg/kg dry air */
const wOf = (pv: number) => 0.621945 * pv / (P_ATM - pv);
/** enthalpy of humid air, J/kg dry air */
const hAir = (t: number, w: number) => 1006 * t + w * (2501e3 + 1860 * t);
/** specific volume, m3/kg dry air */
export const vAir = (t: number, w: number) => 287.055 * (t + TK) * (1 + 1.6078 * w) / P_ATM;
export interface AirState { t: number; w: number; h: number; rh: number }
export interface AirOut { side: Side; inl: AirState; out: AirState; cond: number /* kg water per kg dry air */; shr: number }
/** relative humidity (0…1) at t of air that entered at t0 with rh0 and was cooled to t (constant moisture down to the
 *  dew point, saturated below it): the inlet of an evaporator after another one in series */
export function airRhAt(t0: number, rh0: number, t: number): number {
  const w = Math.min(wOf(Math.min(1, Math.max(0, rh0)) * pws(t0)), wOf(pws(t)));
  return Math.min(1, (P_ATM * w / (0.621945 + w)) / pws(t));
}
/** air cooled from tIn to tOut at the relative humidity rh (0…1) of the inlet */
export function airSide(tIn: number, tOut: number, rh: number): AirOut {
  const wIn = wOf(Math.min(1, Math.max(0, rh)) * pws(tIn));
  const w = (t: number) => Math.min(wIn, wOf(pws(t)));
  const h = (t: number) => hAir(t, w(t));
  const hIn = h(tIn), hOut = h(tOut), wOut = w(tOut);
  // the condensate leaves as liquid at the outlet temperature
  const dh = hIn - hOut - (wIn - wOut) * 4186 * Math.max(0, tOut);
  const tAt = (hh: number) => { let lo = tOut - 0.01, hi = tIn + 0.01; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (h(m) < hh) lo = m; else hi = m; } return (lo + hi) / 2; };
  const N = 64, T: number[] = [];
  for (let k = 0; k <= N; k++) T.push(tAt(hOut + (hIn - hOut) * k / N) + TK);
  let ds = 0;
  for (let k = 0; k < N; k++) ds += (hIn - hOut) / N / ((T[k] + T[k + 1]) / 2);
  ds *= dh / (hIn - hOut);
  const prof = (x: number) => { const u = Math.min(N, Math.max(0, x * N)), k = Math.min(N - 1, Math.floor(u)); return T[k] + (T[k + 1] - T[k]) * (u - k); };
  // the dew point of the inlet air: kink of the profile
  if (wIn > wOut) { let lo = tOut, hi = tIn; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (wOf(pws(m)) < wIn) lo = m; else hi = m; } (prof as Side['prof']).kx = [(h(hi) - hOut) / (hIn - hOut)]; }
  const sens = 1006 * (tIn - tOut) + wOut * 1860 * (tIn - tOut);
  const st = (t: number, ww: number): AirState => ({ t, w: ww, h: hAir(t, ww), rh: ww / wOf(pws(t)) > 1 ? 1 : (P_ATM * ww / (0.621945 + ww)) / pws(t) });
  return { side: { dh, ds, prof }, inl: st(tIn, wIn), out: st(tOut, wOut), cond: wIn - wOut, shr: Math.min(1, sens / (hIn - hOut)) };
}

/** air heated from tIn to tOut at the relative humidity rh (0…1) of the inlet: constant moisture, so the specific heat
 *  is constant and the temperature linear in the duty */
export interface AirHeatOut { side: Side; inl: AirState; out: AirState }
export function airHeat(tIn: number, tOut: number, rh: number, t0 = tIn): AirHeatOut {
  // rh is given at t0: the inlet of the whole air stream (a heater after another one in series has the same moisture)
  const w = wOf(Math.min(1, Math.max(0, rh)) * pws(t0)), c = 1006 + 1860 * w;
  const st = (t: number): AirState => ({ t, w, h: hAir(t, w), rh: Math.min(1, (P_ATM * w / (0.621945 + w)) / pws(t)) });
  const prof = (x: number) => tIn + TK + x * (tOut - tIn);
  return { side: { dh: c * (tOut - tIn), ds: c * Math.log((tOut + TK) / (tIn + TK)), prof }, inl: st(tIn), out: st(tOut) };
}

// ---------------------------------------------------------------- steam
export interface SteamOut { side: Side; Ts: number; pre: number /* share of the duty that heats the feed water */; hv: number; hf: number }
const STM = new Map<string, SteamOut>();
/** dry saturated steam at ps (Pa) from feed water at tf (C) */
export function steamSide(ps: number, tf: number): SteamOut {
  const key = ps.toFixed(0) + '|' + tf.toFixed(3);
  const c = STM.get(key); if (c) return c;
  const A = cp().factory('HEOS', 'Water');
  try {
    A.update(PAIR.PQ, ps, 0); const Ts = A.T(), hl = A.hmass(), sl = A.smass();
    A.update(PAIR.PQ, ps, 1); const hv = A.hmass(), sv = A.smass();
    if (!(tf + TK < Ts - 0.05)) throw new Error('err.steamf');
    A.update(PAIR.PT, ps, tf + TK); const hf = A.hmass(), sf = A.smass();
    // the liquid part on a table of temperature against enthalpy
    const N = 24, H: number[] = [], T: number[] = [];
    for (let k = 0; k <= N; k++) { const t = tf + TK + (Ts - 0.02 - tf - TK) * k / N; A.update(PAIR.PT, ps, t); H.push(A.hmass()); T.push(t); }
    H[N] = hl; T[N] = Ts;
    const prof = (x: number) => {
      const h = hf + x * (hv - hf);
      if (h >= hl) return Ts;
      let k = 0; while (k < N - 1 && H[k + 1] < h) k++;
      return T[k] + (T[k + 1] - T[k]) * (h - H[k]) / (H[k + 1] - H[k]);
    };
    (prof as Side['prof']).kx = [(hl - hf) / (hv - hf)];
    const out: SteamOut = { side: { dh: hv - hf, ds: sv - sf, prof }, Ts, pre: (hl - hf) / (hv - hf), hv, hf };
    void sl;
    if (STM.size > 16) STM.clear();
    STM.set(key, out);
    return out;
  } finally { (A as unknown as { delete?: () => void }).delete?.(); }
}
