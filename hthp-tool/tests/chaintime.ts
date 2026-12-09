import { loadCP } from './node_cp';
import { DEFAULTS, solve } from '../src/core/cycle';
await loadCP();
for (const x of [{ cyc: 'chainEC', fluid: { ids: ['R290', 'R601'], w: [0.9, 0.1] } }, { cyc: 'chainEC', Tso: 5 }, { cyc: 'chainEC', eco: 'on', ihx: 'on', Tso: 5 }]) {
  const t0 = Date.now(); const r = solve({ ...DEFAULTS, ...x } as any).r;
  console.log(JSON.stringify(x).slice(0, 60), r.ok ? r.COP.toFixed(5) : r.err, (r.machines ?? []).map(m => (m.pc / 1e5).toFixed(2)).join('/'), Date.now() - t0, 'ms');
}
