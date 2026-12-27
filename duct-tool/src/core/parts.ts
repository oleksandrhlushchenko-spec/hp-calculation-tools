// Components built into a duct: dampers, filters, heat exchangers, fans, silencers. Losses, fan gain, air treatment.
import { bladeZeta, humidity } from './loss';
import type { Item, Mode } from './net';

export type Group = 'valve' | 'unit' | 'fan' | 'mute';
/** starting values: loss (ζ, or Pa at the flow qn), length mm; tx = temperature after the coil or of the second stream, eta % */
export interface Part { g: Group; mode: Mode; v: number; len: number; tx?: number; eta?: number }
export const PARTS: Record<string, Part> = {
  damper: { g: 'valve', mode: 'z', v: 0.3, len: 200 }, gate: { g: 'valve', mode: 'z', v: 0.2, len: 100 }, fire: { g: 'valve', mode: 'z', v: 0.5, len: 350 }, check: { g: 'valve', mode: 'z', v: 1.5, len: 150 }, vav: { g: 'valve', mode: 'dp', v: 50, len: 400 },
  recup: { g: 'unit', mode: 'dp', v: 150, len: 900, tx: 20, eta: 70 }, heater: { g: 'unit', mode: 'dp', v: 40, len: 300, tx: 20 }, eheater: { g: 'unit', mode: 'dp', v: 15, len: 400, tx: 20 }, cooler: { g: 'unit', mode: 'dp', v: 60, len: 400, tx: 14 }, filter: { g: 'unit', mode: 'dp', v: 100, len: 300 },
  fan: { g: 'fan', mode: 'dp', v: 150, len: 300, eta: 50 },
  silencer: { g: 'mute', mode: 'dp', v: 20, len: 900 }, flex: { g: 'mute', mode: 'z', v: 0.1, len: 150 }, other: { g: 'mute', mode: 'z', v: 1, len: 200 },
};
/** new component of a kind with its starting values */
export function part(k: string, o: Partial<Item> = {}): Item { const p = PARTS[k] ?? PARTS.other; return { k, name: '', mode: p.mode, v: p.v, qn: 0, len: p.len, at: 0.5, tx: p.tx ?? 0, eta: p.eta ?? 0, lk: k === 'recup', ...o }; }
/** changes the temperature of the air */
export const treats = (e: Item) => e.k === 'recup' || e.k === 'heater' || e.k === 'eheater' || e.k === 'cooler' || e.k === 'fan';
/** can take up the excess pressure of a branch */
export const throttles = (e: Item) => e.k === 'vav' || (e.k === 'damper' && e.mode !== 'deg');

/** state of the air at a component: q m³/h at 20 °C, q0 = design flow, pd Pa, rho kg/m³, exp = volume at the actual temperature / at 20 °C */
export interface Flow { q: number; q0: number; pd: number; rho: number; exp: number; round: boolean }
/** pressure loss of a component, Pa (negative for a fan), and its derivative by the flow, Pa/(m³/h) */
export function lossOf(e: Item, f: Flow): { dp: number; g: number } {
  if (e.k === 'fan') {
    // typical shape through the rated point; without a rated flow the design flow is the rated one
    const x = e.qn > 0 ? f.q * f.exp / e.qn : f.q0 > 0 ? f.q / f.q0 : 1, per = e.qn > 0 ? f.exp / e.qn : f.q0 > 0 ? 1 / f.q0 : 0, k = e.v * f.rho / 1.2;
    return { dp: -k * (1.28 + 0.35 * x - 0.63 * x * x), g: -k * (0.35 - 1.26 * x) * per };
  }
  // catalogue losses are given for air of 1.2 kg/m³
  const dp = e.mode === 'z' ? e.v * f.pd : e.mode === 'deg' ? bladeZeta(e.v, f.round) * f.pd : e.qn > 0 ? e.v * (f.q * f.exp / e.qn) ** 2 * f.rho / 1.2 : f.q0 > 0 ? e.v * (f.q / f.q0) ** 2 : 0;
  return { dp, g: 2 * dp / Math.max(f.q, 1e-3) };
}

export interface Air { t: number; dew: number }
const CP = 1006, LAT = 2.5e6;
/** air after a component. Fan: all the power of its motor stays in the stream. Heat recovery: the efficiency gives the duty
 *  of dry air; where the stream gets below its dew point a part of the duty condenses water and the air stays warmer */
export function treat(e: Item, a: Air, dp: number, rho: number, p: number): Air {
  if (e.k === 'fan') return { t: a.t + Math.max(0, -dp) / (Math.max(1, e.eta) / 100 * rho * CP), dew: a.dew };
  if (e.k === 'heater' || e.k === 'eheater') return { t: Math.max(a.t, e.tx), dew: a.dew };
  if (e.k === 'cooler') { const t = Math.min(a.t, e.tx); return { t, dew: Math.min(a.dew, t) }; }
  if (e.k === 'recup') return cooled(a, a.t + e.eta / 100 * (e.tx - a.t), p);
  return a;
}
/** air after the duty that would bring it to the temperature `dry` without condensation */
export function cooled(a: Air, dry: number, p: number): Air {
  if (dry >= a.dew) return { t: dry, dew: a.dew };
  const w = humidity(a.dew, p); let lo = dry, hi = a.dew;
  for (let i = 0; i < 40; i++) { const t = (lo + hi) / 2; if (CP * (t - dry) > LAT * (w - humidity(t, p))) hi = t; else lo = t; }
  const t = (lo + hi) / 2; return { t, dew: t };
}
/** heat given to the air, W: > 0 heating; condensing water included; mass flow kg/s, p Pa */
export function duty(a: Air, b: Air, mass: number, p: number): number { return mass * (CP * (b.t - a.t) + LAT * (b.dew < a.dew ? humidity(b.dew, p) - humidity(a.dew, p) : 0)); }
