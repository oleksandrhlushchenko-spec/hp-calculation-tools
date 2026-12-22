// Inputs from the browser storage: only known keys, a missing one takes its default.
import { DEFAULTS, type Inputs } from '../core/cycle';

/** inputs of the user that have no default (absent = off / automatic): they must survive a reload as well */
const OPTIONAL: (keyof Inputs)[] = ['noMT', 'mainMT', 'auto', 'apMin', 'serPref', 'cmpMan'];

export function restoreInputs(saved: Record<string, unknown>): Inputs {
  const out: Record<string, unknown> = {}, def = DEFAULTS as unknown as Record<string, unknown>;
  for (const k of Object.keys(def)) out[k] = saved[k] ?? def[k];
  for (const k of OPTIONAL) if (saved[k] !== undefined && saved[k] !== null) out[k] = saved[k];
  return out as unknown as Inputs;
}
