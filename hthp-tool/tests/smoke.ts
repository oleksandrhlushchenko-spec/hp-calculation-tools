import { loadCP } from './node_cp';
import { solve, DEFAULTS, type Inputs } from '../src/core/cycle';
await loadCP();
function run(name: string, i: Partial<Inputs>) {
  const t0 = performance.now();
  const s = solve({ ...DEFAULTS, ...i }), r = s.r;
  const dt = performance.now() - t0;
  if (!r.ok) { console.log(name, 'FAIL', r.err, dt.toFixed(0) + ' ms'); return; }
  const bal = (r.W + r.ExSrc - r.ExSink - r.EDtot) / r.W;
  console.log(name, 'COP', r.COP.toFixed(4), 'pc', r.circuits.map(c => (c.pc / 1e5).toFixed(2)).join('/'), 'pe', r.circuits.map(c => (c.pe / 1e5).toFixed(3)).join('/'), 'T2', r.T2max.toFixed(1),
    'pinch E/C', r.pinchE.toFixed(3), r.pinchC.toFixed(3), 'etaEx', r.etaEx.toFixed(4), 'ex bal', bal.toExponential(1), 'warn', r.warn.join(','), dt.toFixed(0) + ' ms');
}
run('R290 opt', {});
run('R290 opt ihx', { ihx: 'on' });
run('R290 fixed 60', { pMode: 'fixed', pc: 60 });
run('R290 eco geo', { eco: 'on' });
run('R290 eco opt', { eco: 'on', pmMode: 'opt' });
run('R290 eco opt ihx', { eco: 'on', pmMode: 'opt', ihx: 'on' });
run('R600 70/110 sub', { fluid: { ids: ['R600'], w: [1] }, Two: 110 });
run('R717', { fluid: { ids: ['R717'], w: [1] } });
run('R134a', { fluid: { ids: ['R134a'], w: [1] } });
run('R290/R601 90/10', { fluid: { ids: ['R290', 'R601'], w: [0.9, 0.1] } });
run('cascade R290/R600', { cyc: 'cascade', fluidL: { ids: ['R290'], w: [1] }, fluid: { ids: ['R600'], w: [1] }, Two: 150, Twi: 100 });
run('chainE 3', { cyc: 'chainE', Tso: 5, Tsi: 35 });
run('chainEC 3', { cyc: 'chainEC', Tso: 5, Tsi: 35 });
