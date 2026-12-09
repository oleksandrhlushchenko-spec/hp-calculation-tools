// Numbering of the cycle points: along the flow from the compressor (LP compressor) suction; the high circuit of a
// cascade carries primes.
import type { Circuit } from '../core/cycle';

const ORDER = ['1', '2L', 'mx', '2', '3', '3x', '5', '6', '6x', '4', '1e', '7'];
/** ids of the circuit in the order of their numbers */
export function orderedIds(c: Circuit): string[] { return ORDER.filter(id => c.pts[id]); }
export function pointNo(c: Circuit): Record<string, string> {
  const o: Record<string, string> = {}, prime = c.key === 'H' ? '′' : '';
  orderedIds(c).forEach((id, k) => { o[id] = String(k + 1) + prime; });
  return o;
}
