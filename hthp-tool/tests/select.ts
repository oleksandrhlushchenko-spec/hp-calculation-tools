import { loadCP } from './node_cp';
import { DEFAULTS } from '../src/core/cycle';
import { candidates, evalSafe, rank, type SelRow, SEL_DEFAULT } from '../src/core/select';
await loadCP();
const mix = process.env.MIX === '1', list = candidates({ ...SEL_DEFAULT, mix }), rows: SelRow[] = [];
const t0 = Date.now(); let slow = '';
for (const spec of list.slice(+(process.env.START ?? 0))) { const t1 = Date.now(); rows.push(await evalSafe({ ...DEFAULTS, ...JSON.parse(process.env.INP ?? '{}') }, spec, 1)); const dt = Date.now() - t1; if (process.env.TRACE) console.log(rows.length, rows[rows.length - 1].name, rows[rows.length - 1].err ?? rows[rows.length - 1].COP.toFixed(3), dt); if (dt > 2500) slow += ` ${rows[rows.length - 1].name}:${dt}`; }
console.log('n', list.length, 'total', Date.now() - t0, 'ms', 'slow:', slow);
for (const r of rank(rows).slice(0, mix ? 25 : 13)) console.log(r.name.padEnd(24), r.ok ? `COP ${r.COP.toFixed(3)} pc ${(r.pc / 1e5).toFixed(1)} pe ${(r.pe / 1e5).toFixed(2)} T2 ${r.T2.toFixed(0)} vs ${r.vs.toFixed(3)} ${r.pass ? '' : r.why} ${r.limited ? 'LIM' : ''}` : r.err);
console.log('errors', rows.filter(r => !r.ok).map(r => r.name + ' ' + r.err).slice(0, 30).join('\n'));
