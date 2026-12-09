import { loadCP } from './node_cp';
import { DEFAULTS } from '../src/core/cycle';
import { compute } from '../src/core/engine';
await loadCP();
const cases: [string[], number[], object?][] = [
  [['R290'], [1]], [['R290', 'R601'], [0.98, 0.02]], [['R290', 'R601'], [0.8, 0.2]], [['R290', 'R601'], [0.6, 0.4]],
  [['R290', 'R600'], [0.5, 0.5]], [['R290', 'R600a'], [0.7, 0.3]], [['R170', 'R290', 'R601'], [0.05, 0.9, 0.05]],
  [['R744', 'R290'], [0.1, 0.9]], [['R290', 'R601a'], [0.75, 0.25], { Two: 150, Twi: 100, Tsi: 60, Tso: 40 }],
  [['R290', 'R1270'], [0.5, 0.5]], [['R290', 'R601'], [0.8, 0.2], { eco: 'on', ihx: 'on' }], [['R290', 'R601'], [0.9, 0.1], { cyc: 'chainEC' }],
  [['R290'], [1], { cyc: 'cascade', fluidL: { ids: ['R290', 'R600'], w: [0.7, 0.3] }, fluid: { ids: ['R600', 'R601'], w: [0.8, 0.2] }, Two: 150, Twi: 100 }],
  [['R290', 'R601'], [0.8, 0.2]], [['R134a'], [1]],
];
for (const [ids, w, x] of cases) {
  const t0 = Date.now();
  try { const o = compute({ ...DEFAULTS, fluid: { ids, w }, ...(x ?? {}) } as any), r = o.s.r; console.log(ids.join('/'), w.join('/'), JSON.stringify(x ?? {}).slice(0, 40), r.ok ? r.COP.toFixed(4) : r.err, 'domes', o.dia.domes.map(d => d.bub.length + '/' + d.dew.length).join(' '), Date.now() - t0, 'ms'); }
  catch (e) { console.log(ids.join('/'), 'THROW', String(e).slice(0, 150)); }
}
