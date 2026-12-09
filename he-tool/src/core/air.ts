// Humid air at a given total pressure: humidity ratio, enthalpy, saturation, dew point, transport properties.
// Ideal-gas mixture of dry air and water vapour (ASHRAE Fundamentals, ch. 1 form); saturation pressure by the
// Hyland & Wexler (1983) formulas over water and over ice (ASHRAE Fundamentals). Enthalpies in J/kg dry air, t in °C.

export const TK = 273.15;
export const P_ATM = 101325;
const CPA = 1006, CPV = 1860, HFG0 = 2501e3, RA = 287.055;

/** saturation pressure of water vapour, Pa (over water for t ≥ 0, over ice below), Hyland & Wexler (1983) */
export function pws(t: number): number {
  const T = t + 273.15;
  if (t >= 0) return Math.exp(-5.8002206e3 / T + 1.3914993 - 4.8640239e-2 * T + 4.1764768e-5 * T * T - 1.4452093e-8 * T * T * T + 6.5459673 * Math.log(T));
  return Math.exp(-5.6745359e3 / T + 6.3925247 - 9.677843e-3 * T + 6.2215701e-7 * T * T + 2.0747825e-9 * T ** 3 - 9.484024e-13 * T ** 4 + 4.1635019 * Math.log(T));
}
/** humidity ratio at the vapour partial pressure pv, kg/kg dry air */
export const wOfPv = (pv: number, p = P_ATM) => 0.621945 * pv / (p - pv);
/** saturated humidity ratio at t */
export const wSat = (t: number, p = P_ATM) => wOfPv(pws(t), p);
/** humidity ratio from dry-bulb t and relative humidity rh (0…1) */
export const wOf = (t: number, rh: number, p = P_ATM) => wOfPv(Math.min(1, Math.max(0, rh)) * pws(t), p);
/** enthalpy of humid air, J/kg dry air */
export const hOf = (t: number, w: number) => CPA * t + w * (HFG0 + CPV * t);
/** dry-bulb temperature from enthalpy and humidity ratio */
export const tOfHw = (h: number, w: number) => (h - w * HFG0) / (CPA + w * CPV);
/** humid specific heat per kg dry air, J/(kg·K) */
export const cpOf = (w: number) => CPA + w * CPV;
/** relative humidity (0…1, capped at 1) */
export const rhOf = (t: number, w: number, p = P_ATM) => Math.min(1, (p * w / (0.621945 + w)) / pws(t));
/** specific volume, m³/kg dry air */
export const vOf = (t: number, w: number, p = P_ATM) => RA * (t + TK) * (1 + 1.6078 * w) / p;
/** density of the humid air, kg/m³ of mixture */
export const rhoOf = (t: number, w: number, p = P_ATM) => (1 + w) / vOf(t, w, p);
/** enthalpy of saturated air at t */
export const hSat = (t: number, p = P_ATM) => hOf(t, wSat(t, p));
/** slope of the saturated-air enthalpy line dh_s/dt, J/(kg·K) */
export const bSat = (t: number, p = P_ATM) => (hSat(t + 0.05, p) - hSat(t - 0.05, p)) / 0.1;
/** temperature of saturated air with the enthalpy h (inverse of hSat), °C: Newton from a linear start */
export function tSatOfH(h: number, p = P_ATM): number {
  let t = Math.min(90, Math.max(-50, (h - 9500) / 3000));
  for (let k = 0; k < 30; k++) {
    const f = hSat(t, p) - h;
    const dt = f / bSat(t, p);
    t -= Math.max(-20, Math.min(20, dt));
    if (Math.abs(dt) < 1e-6) break;
  }
  return t;
}
/** dew point of air with the humidity ratio w, °C: Magnus estimate, then Newton steps on pws */
export function tDew(w: number, p = P_ATM): number {
  if (w <= 0) return -100;
  const pv = p * w / (0.621945 + w);
  const g = Math.log(pv / 611.2);
  let t = 243.12 * g / (17.62 - g);
  if (t < 0) t = 272.62 * g / (22.46 - g);
  for (let k = 0; k < 6; k++) {
    const f = Math.log(pws(t) / pv), d = (Math.log(pws(t + 0.01)) - Math.log(pws(t - 0.01))) / 0.02;
    const dt = f / d; t -= dt;
    if (Math.abs(dt) < 1e-7) break;
  }
  return t;
}
/** wet-bulb temperature (psychrometric, adiabatic saturation), °C */
export function tWet(t: number, w: number, p = P_ATM): number {
  let lo = tDew(w, p) - 0.01, hi = t;
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2, ws = wSat(m, p);
    // adiabatic saturation: h(t, w) + (ws - w)·h_water(m) = h(m, ws)
    const f = hOf(t, w) + (ws - w) * 4186 * m - hOf(m, ws);
    if (f > 0) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}
/** dynamic viscosity of air, Pa·s (Sutherland) */
export const muAir = (t: number) => { const T = t + TK; return 1.716e-5 * Math.pow(T / 273.15, 1.5) * (273.15 + 110.4) / (T + 110.4); };
/** thermal conductivity of air, W/(m·K) (Sutherland-type fit, ±1 % at −40…150 °C) */
export const kAir = (t: number) => { const T = t + TK; return 2.334e-3 * Math.pow(T, 1.5) / (T + 164.54); };

export interface AirState { t: number; w: number; h: number; rh: number }
export const airState = (t: number, w: number, p = P_ATM): AirState => ({ t, w, h: hOf(t, w), rh: rhOf(t, w, p) });
