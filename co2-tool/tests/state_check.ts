// What a reload of the page must keep, the efficiencies of the parallel stages in the result, and the optimum pressure
// of a plant whose calculable range is narrower than the first step of the search.
import { solve, optimum, DEFAULTS, type Inputs } from '../src/core/cycle';
import { restoreInputs } from '../src/ui/state';
import { exergyFlow } from '../src/ui/flow';
import { scheme } from '../src/ui/scheme';
let bad = 0;
const check = (ok: boolean, text: string) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + text); };
// a plant with low-temperature consumers only: the switch has no default, but it must survive the reload
const lt = { ...DEFAULTS, sys: 's2p', noMT: true, Te: -30 } as Inputs;
const back = restoreInputs(JSON.parse(JSON.stringify(lt)));
const a = solve(lt), b = solve(back);
check(back.noMT === true && a.ok && b.ok && a.EER === b.EER, `low-temperature plant after a reload: EER ${a.EER?.toFixed(4)} / ${b.EER?.toFixed(4)}`);
check(JSON.stringify(restoreInputs(JSON.parse(JSON.stringify(DEFAULTS)))) === JSON.stringify(DEFAULTS), 'the default inputs come back unchanged');
const odd = restoreInputs({ Te: -12, unknown: 1, noMT: null }) as unknown as Record<string, unknown>;
check(odd.Te === -12 && !('unknown' in odd) && !('noMT' in odd) && odd.SH === DEFAULTS.SH, 'unknown keys are dropped, missing ones take their defaults');
// the second groups have their own efficiencies: the result names them
const r = solve({ ...DEFAULTS, sys: 's2p', lt2Mode: 'on', mt2Mode: 'on', eta4: 0.58, eta5: 0.71 } as Inputs);
check(r.ok && r.eta4 === 0.58 && r.eta5 === 0.71, `efficiencies of the second groups: ${r.eta4} / ${r.eta5}`);
check(r.ok && r.kq > 0.5 && r.kq <= 1, `share of the work left in the gas: ${r.kq}`);
// a receiver just under the discharge limit: the feasible gas-cooler pressures lie between two points of the coarse scan
const o = optimum({ ...DEFAULTS, prec: 70, pdLim: 73, T3: 20 } as Inputs);
check(!!o && o.p > 70 && o.p < 73, `optimum in a window of 1.5 bar: ${o ? o.p.toFixed(2) + ' bar' : 'none'}`);
// every loss a plant can have is drawn in the exergy flow (a loss without a short name broke the tab and the reports)
let drawn = 0; const broken = new Set<string>();
for (const sys of ['s1', 's1p', 's2', 's2p'] as const) for (let k = 0; k < 256; k++) {
  const on = (n: number) => (k >> n & 1 ? 'on' : 'off') as 'on' | 'off', two = sys.startsWith('s2');
  const i = { ...DEFAULTS, sys, prec: 40, mainMT: !two, Te: two ? -30 : -8, mscMode: on(0), injMode: on(1), injT2: 100, lt2Mode: on(2), Te2: -38, mt2Mode: on(3), TeMT2: -6, acMode: on(4), scMode: on(5), ihxMode: on(6), ihx2Mode: on(7) } as Inputs;
  const q = solve(i); if (!q.ok) continue;
  try { exergyFlow(q); scheme(i, q); drawn++; } catch (e) { broken.add(`${sys}: ${q.edKeys.join(' ')}`); }
}
check(drawn > 300 && !broken.size, `exergy flow and scheme drawn for ${drawn} plants, ${broken.size} kinds of plants broken`);
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
