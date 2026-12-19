import { cpHealthy } from '../src/core/cp';
// Core against the independent CoolProp reference (tools/ref.py -> tests/ref.json) and the balances
import { loadCP } from './node_cp';
import { solve, DEFAULTS, type Inputs } from '../src/core/cycle';
import ref from './ref.json';
await loadCP();
let bad = 0;
for (const r of ref as any[]) {
  const c = r.case;
  const i: Inputs = { ...DEFAULTS, fluid: { ids: c.ids, w: c.w }, pMode: 'fixed', pc: c.pc, Tsi: c.Tsi, Tso: c.Tso, dTe: c.dTe, SH: c.SH, Twi: c.Twi, Two: c.Two, dTc: c.dTc,
    eta: c.eta, ihx: c.eps ? 'on' : 'off', eps: c.eps ?? 0.5, TdMax: 400, scMode: 'min' };
  const s = solve(i).r;
  if (!s.ok) { console.log('FAIL', c.ids.join('/'), s.err); bad++; continue; }
  const dc = (s.COP / r.COP - 1) * 100, dpe = (s.circuits[0].pe / 1e5 / r.pe - 1) * 100, dT2 = s.T2max - r.T2;
  const ok = Math.abs(dc) < 0.05 && Math.abs(dpe) < 0.05 && Math.abs(dT2) < 0.05;
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'BAD ', c.ids.join('/').padEnd(10), `pc ${c.pc}`, `COP ${s.COP.toFixed(5)} ref ${r.COP.toFixed(5)} (${dc.toFixed(4)} %)`, `pe ${dpe.toFixed(4)} %`, `T2 ${dT2.toFixed(3)} K`);
}
// balances on all cycle types
const cases: [string, Partial<Inputs>][] = [['single', {}], ['ihx', { ihx: 'on' }], ['eco', { eco: 'on' }], ['eco opt ihx', { eco: 'on', pmMode: 'opt', ihx: 'on' }],
  ['cascade', { cyc: 'cascade', fluid: { ids: ['R600'], w: [1] }, Twi: 100, Two: 150 }], ['chainE', { cyc: 'chainE', Tso: 5 }], ['chainEC eco ihx', { cyc: 'chainEC', Tso: 5, eco: 'on', ihx: 'on' }], ['chainC', { cyc: 'chainC' }], ['chainC R600 eco ihx', { cyc: 'chainC', eco: 'on', ihx: 'on', Tso: 20, fluid: { ids: ['R600'], w: [1] } }],
  ['R600 sub water', { fluid: { ids: ['R600'], w: [1] } }], ['R600 sub min', { fluid: { ids: ['R600'], w: [1] }, scMode: 'min' }],
  ['R1233zd 70-175', { fluid: { ids: ['R1233zd(E)'], w: [1] }, Two: 175, dTc: 5, scMin: 20 }], ['R1233zd 70-175 min', { fluid: { ids: ['R1233zd(E)'], w: [1] }, Two: 175, dTc: 5, scMin: 20, scMode: 'min' }],
  ['air', { srcM: 'air', Tsi: 7, dTa: 5, DTa: 12, RH: 80, SH: 5, Twi: 50, Two: 80 }], ['air dry ihx', { srcM: 'air', Tsi: 15, dTa: 6, DTa: 10, RH: 0, SH: 5, ihx: 'on', Twi: 50, Two: 90 }],
  ['air cascade', { cyc: 'cascade', srcM: 'air', Tsi: 10, dTa: 6, DTa: 12, RH: 70, fluid: { ids: ['R1233zd(E)'], w: [1] }, Twi: 80, Two: 120 }],
  ['steam', { sinkM: 'steam', ps: 3, Tf: 90, fluid: { ids: ['R1233zd(E)'], w: [1] }, Tsi: 80, Tso: 70, SH: 5, dTc: 5 }],
  ['R744 p max 150', { fluid: { ids: ['R744'], w: [1] }, Tsi: 20, Tso: 15, Twi: 30, Two: 90, pMax: 150, TdMax: 250 }],
  ['ihx tespy', { ihx: 'on', eps: 0.5 }],
  ['cascade ihx tespy', { cyc: 'cascade', ihx: 'on', eps: 0.5, pMode: 'fixed', pc: 52 }],
  ['air sink', { sinkM: 'air', Twi: 20, Two: 90, RHs: 50, Tsi: 40, Tso: 30 }], ['air sink ihx', { sinkM: 'air', Twi: 10, Two: 120, RHs: 30, ihx: 'on', Tsi: 50, Tso: 40, fluid: { ids: ['R600'], w: [1] } }],
  ['air chainC', { cyc: 'chainC', srcM: 'air', Tsi: 25, dTa: 3, DTa: 6, RH: 80, SH: 5, N: 3, fluid: { ids: ['R1270'], w: [1] } }],
  ['air chainC air sink', { cyc: 'chainC', srcM: 'air', Tsi: 10, dTa: 5, DTa: 10, RH: 70, SH: 3, N: 2, sinkM: 'air', Twi: 20, Two: 80, RHs: 40 }],
  ['air sink chainEC', { cyc: 'chainEC', sinkM: 'air', Twi: 15, Two: 85, RHs: 50, N: 3, Tsi: 50, Tso: 20 }], ['air sink chainE', { cyc: 'chainE', sinkM: 'air', Twi: 15, Two: 85, RHs: 50, N: 2, Tsi: 50, Tso: 30 }],
  ['air chainE', { cyc: 'chainE', srcM: 'air', Tsi: 20, dTa: 12, DTa: 16, RH: 90, SH: 3, N: 3, Twi: 40, Two: 70 }], ['air chainEC air sink', { cyc: 'chainEC', srcM: 'air', Tsi: 25, dTa: 15, DTa: 19, RH: 60, SH: 3, N: 2, sinkM: 'air', Twi: 10, Two: 70, RHs: 60 }],
  ['air sink cascade', { cyc: 'cascade', sinkM: 'air', Twi: 20, Two: 150, RHs: 50, Tsi: 30, Tso: 25, fluid: { ids: ['R1233zd(E)'], w: [1] } }],
  ['steam chainE', { cyc: 'chainE', sinkM: 'steam', ps: 3, Tf: 90, N: 3, fluid: { ids: ['R1233zd(E)'], w: [1] }, Tsi: 90, Tso: 60, SH: 5, dTc: 5 }],
  ['steam chainE air', { cyc: 'chainE', sinkM: 'steam', srcM: 'air', Tsi: 40, dTa: 15, DTa: 19, RH: 50, ps: 2, Tf: 60, N: 2, fluid: { ids: ['R1233zd(E)'], w: [1] }, SH: 3, dTc: 5 }],
  ['steam cascade', { cyc: 'cascade', sinkM: 'steam', ps: 5, Tf: 60, fluid: { ids: ['R1233zd(E)'], w: [1] }, Tsi: 30, Tso: 25 }]];
for (const [n, p] of cases) {
  const r = solve({ ...DEFAULTS, ...p }).r;
  if (!r.ok) { console.log('FAIL', n, r.err); bad++; continue; }
  // energy: Qh = Qe + W; exergy: W + ExSrc = ExSink + sum ED
  const e1 = (r.Qe + r.W - r.Qh) / r.Qh, e2 = (r.W + r.ExSrc - r.ExSink - r.EDtot) / r.W;
  const neg = r.ED.filter(e => e.ed < -1e-6 * r.W);
  let ok = Math.abs(e1) < 1e-6 && Math.abs(e2) < 1e-5 && !neg.length && r.pinchE > (p.cyc || p.srcM === 'air' ? 0 : DEFAULTS.dTe) - 0.02 && r.pinchC > (p.dTc ?? DEFAULTS.dTc) - 0.02;
  if (!ok) bad++;
  // a subcritical condenser that subcools to the water: outlet at the water inlet + approach
  const inp = { ...DEFAULTS, ...p }, c0 = r.circuits[r.circuits.length - 1], sub = r.cyc === 'single' && c0.pts['3'].x === null && c0.pts['3'].T < c0.pts['2'].T && inp.scMode === 'water' && inp.sinkM !== 'steam' && c0.pc < 40e5;
  const t3 = sub ? c0.pts['3'].T - (inp.Twi + inp.dTc) : 0;
  if (Math.abs(t3) > 0.02) { ok = false; bad++; }
  // CoolProp must survive every case (a flash below the CO2 melting line broke its memory)
  if (!cpHealthy()) { ok = false; bad++; console.log('CoolProp broken after', n); }
  if (r.cmp && Math.abs(r.cmp.m1 * r.cmp.n - c0.m) > 1e-9 * c0.m) { ok = false; bad++; }
  // independent TESPy 0.12.2 network (R290, IHX eps 0.5, sectioned GC pinch): optimum COP 2.86209 at 48.39 bar; a lower
  // COP here means the solver rejects feasible pressures again
  if (n === 'ihx tespy' && Math.abs(r.COP - 2.86209) > 2e-5) { ok = false; bad++; console.log('TESPy reference 2.86209, got', r.COP); }
  // TESPy cascade R290/R290 with the IHX in the high circuit at 52 bar: 2.74946 (audit 0.1.12, A9)
  if (n === 'cascade ihx tespy' && Math.abs(r.COP - 2.74946) > 2e-4) { ok = false; bad++; console.log('TESPy reference 2.74946, got', r.COP); }
  console.log(ok ? 'ok  ' : 'BAD ', n.padEnd(16), sub ? `t3-tw ${t3.toFixed(3)}` : '', r.cmp ? `Qh ${(r.Qh / 1e3).toFixed(1)} kW eta ${r.cmp.eta.toFixed(3)}` : '', `pc ${(c0.pc / 1e5).toFixed(2)}`, `COP ${r.COP.toFixed(4)} energy ${e1.toExponential(1)} exergy ${e2.toExponential(1)} pinch ${r.pinchE.toFixed(3)}/${r.pinchC.toFixed(3)}`, neg.map(e => e.key).join(','));
}
// R290/R134a 90/10 under the defaults: the isobar at 8.6613 bar lost its dew point after earlier states of the same
// CoolProp state (flashes there failed) and the exact result fell to COP 2.160; the grid search and the neighbours
// (80/20: 2.624) give ~2.657. Rebuilt on a fresh state since 0.1.21
{
  const r = solve({ ...DEFAULTS, fluid: { ids: ['R290', 'R134a'], w: [0.9, 0.1] } }).r;
  const ok = r.ok && Math.abs(r.COP - 2.6578) < 2e-3;
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'BAD ', 'R290/R134a 90/10 dew-point isobar', r.ok ? r.COP.toFixed(4) : r.err);
}
// rounded isobar pressures (settings): within 5e-5 at 100 Pa and 0.15 % at 1 kPa (R290/R601 90/10: −0.12 %)
{
  const sp = { ids: ['R290', 'R601'], w: [0.9, 0.1] };
  const a = solve({ ...DEFAULTS, fluid: sp }).r, b = solve({ ...DEFAULTS, fluid: sp, pRound: 1000 }).r, c = solve({ ...DEFAULTS, fluid: sp, pRound: 100 }).r;
  const ok = a.ok && b.ok && c.ok && Math.abs(b.COP / a.COP - 1) < 1.5e-3 && Math.abs(c.COP / a.COP - 1) < 5e-5 && b.warn.some(w => w.startsWith('w.pround'));
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'BAD ', 'pRound 100 Pa / 1 kPa', a.ok && a.COP.toFixed(5), c.ok && c.COP.toFixed(5), b.ok && b.COP.toFixed(5));
}
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
