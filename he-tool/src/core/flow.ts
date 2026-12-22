// Search of the mass flow for a target at the outlet, common to the coil, the plate, the shell-and-tube and the cascade
// models: a bracket on a doubling scale, then a safeguarded secant on ln m (Illinois).

/** one tried flow: its solution and the residual, which falls with the flow; a flow that cannot be solved (the pressure
 *  runs out, side B would freeze, a flash fails) counts as too much flow: f = FAIL */
export interface Trial<S> { s: S | null; f: number }
export interface FlowEnd<S> { m: number; r: Trial<S> }
export const FAIL = -1e9;

/** code of an error met on the way: the codes of the tool as they are, anything else as a calculation error */
export const errCode = (e: string) => (e.startsWith('err.') ? e : 'err.calc:' + e);
export const errText = (e: unknown) => String((e as Error)?.message ?? e);

export interface FlowOpts {
  /** |f| that ends the search */ tol?: number;
  /** the secant may not land closer to an end than this share of the bracket */ edge?: number;
  /** width of the bracket in ln m that ends the search */ wMin?: number;
  /** the first trial, when it is already known */ first?: Trial<unknown> }
export interface FlowRoot<S> {
  /** the flow with the smallest residual */ m: number; r: Trial<S>;
  /** the last bracket */ a: FlowEnd<S>; b: FlowEnd<S> }

/** root of trial(m).f from the start m0; `none` = no change of the sign (`failed`: no flow could be solved at the ends) */
export function flowRoot<S>(trial: (m: number) => Trial<S>, m0: number, o: FlowOpts = {}): FlowRoot<S> | { none: true; failed: boolean } {
  const { tol = 20, edge = 0.02, wMin = 1e-7 } = o;
  let m1 = m0, r1 = (o.first as Trial<S> | undefined) ?? trial(m1);
  // the residual keeps its sign while the bracket walks, and so does the direction. The walk always steps on: on a
  // plateau (outlet at the inlet temperature of the other side) or over failed flows |f| does not fall
  const step = r1.f > 0 ? 2 : 0.5;
  let m2 = m1 * step, r2 = trial(m2);
  for (let k = 0; k < 60 && r1.f * r2.f > 0; k++) { m1 = m2; r1 = r2; m2 = m1 * step; r2 = trial(m2); }
  if (r1.f * r2.f > 0) return { none: true, failed: r1.f === FAIL && r2.f === FAIL };
  let best: FlowEnd<S> = Math.abs(r1.f) < Math.abs(r2.f) ? { m: m1, r: r1 } : { m: m2, r: r2 };
  let same = false;   // the last step kept the end 1
  for (let k = 0; k < 80; k++) {
    const l1 = Math.log(m1), l2 = Math.log(m2), lo = Math.min(l1, l2), w = Math.abs(l2 - l1);
    let l = l2 - r2.f * (l2 - l1) / (r2.f - r1.f);
    // an end that failed has no slope: bisect; also when the secant lands next to an end
    if (r1.f === FAIL || r2.f === FAIL || !(l > lo + edge * w && l < lo + (1 - edge) * w)) { l = (l1 + l2) / 2; same = false; }
    const m = Math.exp(l), r = trial(m);
    if (Math.abs(r.f) < Math.abs(best.r.f)) best = { m, r };
    if (Math.abs(r.f) < tol || w < wMin) break;
    if (r.f * r2.f < 0) { m1 = m2; r1 = r2; same = false; }
    else { if (same && r1.f !== FAIL) r1 = { ...r1, f: r1.f / 2 }; same = true; }
    m2 = m; r2 = r;
  }
  return { ...best, a: { m: m1, r: r1 }, b: { m: m2, r: r2 } };
}
