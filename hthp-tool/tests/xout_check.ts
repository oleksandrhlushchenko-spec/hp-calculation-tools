// Evaporator outlet given as a vapour quality in a circuit with an IHX: the IHX boils the rest off and the compressor
// takes vapour; the quality 1 is the saturated outlet (superheat 0); without an IHX the quality is not used
import { loadCP } from './node_cp';
import { solve, DEFAULTS, type Inputs, type Result } from '../src/core/cycle';
import { compute } from '../src/core/engine';
import type { HeDuty } from '../src/core/heduty';
await loadCP();
let fails = 0;
const ok = (name: string, c: boolean, info = '') => { console.log((c ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!c) fails++; };
const run = (c: Partial<Inputs>) => solve({ ...DEFAULTS, ...c } as Inputs);
const bal = (r: Result) => Math.abs((r.Qe + r.W - r.Qh) / r.Qh);
/** the circuit leaves the evaporator wet at x and enters the compressor as vapour; the IHX streams do not cross */
function wetOk(r: Result, key: string, x: number): string {
  const c = r.circuits.find(q => q.key === key)!, e = c.pts['1e'], s = c.pts['1'], ihx = r.hx.find(h => h.key === (key === 'A' ? 'IHX' : key + '.IHX'));
  const errs: string[] = [];
  if (!e || e.x === null || Math.abs(e.x - x) > 1e-6) errs.push(`x1e ${e?.x}`);
  if (s.x !== null && s.x < 1 - 1e-6) errs.push(`suction x ${s.x}`);
  if (c.te === undefined || s.T < c.te - 1e-6) errs.push(`suction T ${s.T} < te ${c.te}`);
  if (!ihx || ihx.pinch < -1e-6) errs.push(`IHX pinch ${ihx?.pinch}`);
  return errs.join(', ');
}
{
  const a = run({ ihx: 'on', SH: 0 }), b = run({ ihx: 'on', evOut: 'x', xOut: 1 });
  ok('x = 1 is superheat 0', a.r.ok && b.r.ok && Math.abs(a.r.COP - b.r.COP) < 1e-9, `${a.r.COP} ${b.r.COP}`);
  const c = run({ evOut: 'x', xOut: 0.8 }), d = run({});
  ok('without an IHX the quality is not used', c.r.ok && Math.abs(c.r.COP - d.r.COP) < 1e-12);
}
for (const [name, p, key] of [
  ['single R290 x 0.9', { ihx: 'on', evOut: 'x', xOut: 0.9 }, 'A'],
  ['single R290 x 0.8 eps 0.8', { ihx: 'on', evOut: 'x', xOut: 0.8, eps: 0.8 }, 'A'],
  ['economizer x 0.9', { ihx: 'on', eco: 'on', evOut: 'x', xOut: 0.9 }, 'A'],
  ['cascade high x 0.9', { cyc: 'cascade', ihx: 'on', evOut: 'x', xOut: 0.9, fluid: { ids: ['R600'], w: [1] } }, 'H'],
  ['cascade low x 0.9', { cyc: 'cascade', ihxL: 'on', evOut: 'x', xOut: 0.9, fluid: { ids: ['R600'], w: [1] } }, 'L'],
  ['mixture R290/R601 x 0.95', { ihx: 'on', evOut: 'x', xOut: 0.95, fluid: { ids: ['R290', 'R601'], w: [0.8, 0.2] } }, 'A'],
] as [string, Partial<Inputs>, string][]) {
  const s = run(p), r = s.r;
  if (!r.ok) { ok(name, false, r.err); continue; }
  const w = wetOk(r, key, p.xOut!), sh = run({ ...p, evOut: 'sh' }).r;
  ok(name, !w && bal(r) < 1e-5, `${w} bal ${bal(r).toExponential(1)} COP ${r.COP.toFixed(4)} (superheat ${sh.ok ? sh.COP.toFixed(4) : sh.err}) suction SH ${(r.circuits.find(q => q.key === key)!.pts['1'].T - r.circuits.find(q => q.key === key)!.te!).toFixed(2)} K`);
}
{
  const r = run({ ihx: 'on', evOut: 'x', xOut: 0.85, eps: 0.05 }).r;
  ok('IHX too small to boil off the rest: err.ihxwet', !r.ok && /ihxwet/.test(r.err ?? ''), r.err);
  const c = run({ cyc: 'chainE', ihx: 'on', evOut: 'x', xOut: 0.9 }).r;
  ok('chain with wet outlets', c.ok && c.circuits.every(q => q.pts['1e']?.x !== null && Math.abs(q.pts['1e'].x! - 0.9) < 1e-6 && (q.pts['1'].x === null || q.pts['1'].x >= 1 - 1e-6)) && bal(c) < 1e-6, c.ok ? `COP ${c.COP.toFixed(4)}` : c.err);
}
{
  const o = compute({ ...DEFAULTS, ihx: 'on', evOut: 'x', xOut: 0.9 } as Inputs), ev = o.he[o.s.r.hx.findIndex(h => h.key === 'EVAP')] as HeDuty;
  ok('HE duty: wet outlet as xOut, superheat 0', !!ev && Math.abs((ev.xOut ?? 0) - 0.9) < 1e-6 && ev.sh === 0, `xOut ${ev?.xOut} sh ${ev?.sh}`);
}
// audit 0.1.20pre: the mixture keeps its evaporator approach; low qualities and chains solve instead of a false
// "already vapour after the valve"; the optimum intermediate pressure of the economizer; the IHX drying is the reason
{
  const m = run({ ihx: 'on', evOut: 'x', xOut: 0.9, fluid: { ids: ['R290', 'R601'], w: [0.8, 0.2] } }).r;
  ok('mixture x 0.9: evaporator approach = dTe', m.ok && Math.abs(m.pinchE - 5) < 0.02, m.ok ? `pinch ${m.pinchE.toFixed(3)} COP ${m.COP.toFixed(4)}` : m.err);
  for (const [n, p] of [['single x 0.6 eps 1', { ihx: 'on', evOut: 'x', xOut: 0.6, eps: 1 }], ['chainC x 0.9', { cyc: 'chainC', ihx: 'on', evOut: 'x', xOut: 0.9 }],
    ['chainEC x 0.9', { cyc: 'chainEC', ihx: 'on', evOut: 'x', xOut: 0.9 }], ['fixed 60 bar x 0.9', { ihx: 'on', evOut: 'x', xOut: 0.9, Twi: 100, Two: 130, pMode: 'fixed', pc: 60 }],
    ['economizer optimum pm x 0.8', { ihx: 'on', eco: 'on', pmMode: 'opt', evOut: 'x', xOut: 0.8 }]] as [string, Partial<Inputs>][]) {
    const r = run(p).r;
    ok(n, r.ok && bal(r) < 1e-5 && r.circuits.every(c => c.pts['1'].x === null || c.pts['1'].x >= 0.99999), r.ok ? `COP ${r.COP.toFixed(4)}` : r.err);
  }
  for (const [n, p] of [['x 0.5 eps 0.5', { ihx: 'on', evOut: 'x', xOut: 0.5 }], ['cascade high x 0.8', { cyc: 'cascade', ihx: 'on', evOut: 'x', xOut: 0.8, fluid: { ids: ['R600'], w: [1] } }]] as [string, Partial<Inputs>][]) {
    const r = run(p).r;
    ok(`${n}: err.ihxwet`, !r.ok && /ihxwet/.test(r.err ?? ''), r.err);
  }
}
console.log(fails ? `${fails} FAILED` : 'all ok');
if (fails) process.exit(1);
