// Inputs that once gave a wrong refusal, a raw message of the property library or a heat flow against the temperature
// difference (found with random inputs, tests/audit_cases.json): the flow search, the ranges of the liquids, the march
// of the plate model past a phase change, a pressure drop that lifts the inlet saturation temperature above the source.
import { readFileSync } from 'node:fs';
(globalThis as { self?: unknown }).self = {};   // the module of the page looks for a worker scope
import { loadCP } from './node_cp';
await loadCP();
const { DEFAULTS, toCore, toPlate, toShell } = await import('../src/ui/app');
type Inputs = import('../src/ui/app').Inputs;
const { solveCoil } = await import('../src/core/coil');
const { solvePlate } = await import('../src/core/plate');
const { solveShell } = await import('../src/core/shell');
interface Case { inp: Partial<Inputs>; Q?: number; m?: number; tOut?: number; err?: string }
const cases = JSON.parse(readFileSync('tests/audit_cases.json', 'utf8')) as Case[];
let bad = 0;
const check = (ok: boolean, text: string) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + text); };
for (const c of cases) {
  const i = { ...structuredClone(DEFAULTS), ...c.inp } as Inputs;
  const r = i.hx === 'air' ? solveCoil(toCore(i)) : i.hx === 'plate' ? solvePlate(toPlate(i)) : solveShell(toShell(i));
  const name = `${i.hx} ${i.kind} ${i.fluid} by ${i.tgt}`;
  if (c.err) { check(!r.ok && (r.err ?? '').split(':')[0] === c.err, `${name}: refused with ${r.ok ? 'nothing' : (r.err ?? '').slice(0, 60)}, expected ${c.err}`); continue; }
  if (!r.ok) { check(false, `${name}: ${(r.err ?? '').slice(0, 80)}`); continue; }
  const dQ = Math.abs(r.Q / c.Q! - 1), dm = Math.abs(r.m * 3600 / c.m! - 1), dT = Math.abs(r.ref.tOut - c.tOut!);
  check(dQ < 2e-3 && dm < 2e-3 && dT < 0.1, `${name}: Q ${(r.Q / 1e3).toFixed(2)} kW, off by ${dQ.toExponential(1)}; flow by ${dm.toExponential(1)}; outlet by ${dT.toFixed(3)} K`);
}
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
