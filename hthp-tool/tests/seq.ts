import { loadCP } from './node_cp';
import { DEFAULTS } from '../src/core/cycle';
import { compute } from '../src/core/engine';
await loadCP();
// compositions in the order a user types them: the module must survive every change (memory corruption check)
for (const w of [[1, 0], [0.98, 0.02], [0.8, 0.2], [0.975, 0.025], [0.6, 0.4], [0.9, 0.1], [0.8, 0.2]]) {
  const ids = w[1] ? ['R290', 'R601'] : ['R290'], o = compute({ ...DEFAULTS, fluid: { ids, w: w[1] ? w : [1] } });
  console.log(w.join('/'), o.s.r.ok ? o.s.r.COP.toFixed(4) : o.s.r.err, o.dia.domes.map(d => d.bub.length + '/' + d.dew.length).join(' '), o.ms, 'ms');
}
