// The solver against the Python one (lbm-gpu, NVIDIA Warp): velocities and pressure at points after 400 steps, flow per
// pipe after the average, with and without the sheet; mass balance.
import { CpuEngine } from '../src/core/cpu';
import { DEFAULTS, build } from '../src/core/geom';
import { planeBox, viewBox } from '../src/core/lattice';
import { inFlow, outFlows } from '../src/core/post';
import ref from './ref.json';
let bad = 0;
const ok = (name: string, c: boolean, s = '') => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${s ? ': ' + s : ''}`); };
for (const r of ref.runs) {
  const c = build({ ...DEFAULTS, dx: 25, pipeL: 600, sheet: r.K ? 'yes' : 'no', shMode: 'K', shK: r.K }), e = new CpuEngine(c.dom);
  await e.run(400, 1000, false);
  const a = await e.read(viewBox(c, 1), false);
  let d = 0;
  r.probes.forEach(([x, y, z], n) => { for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(a[4 * ((x * c.ny + y) * c.nz + z) + k] - r.vals[n][k])); });
  ok(`K = ${r.K}: points after 400 steps`, d < 5e-6, `largest difference ${d.toExponential(1)}`);
  await e.run(800, 1000, false); await e.run(600, 1000, true);
  const q = outFlows(c, await e.read(planeBox(c, 'x', c.xOut), true)), s = q.reduce((x, y) => x + y, 0), m = q.map(v => v / s * 3000);
  ok(`K = ${r.K}: flow per pipe`, m.every((v, n) => Math.abs(v - r.flows[n]) < 0.5), m.map(v => v.toFixed(1)).join(' '));
  ok(`K = ${r.K}: mass balance`, Math.abs(s / inFlow(c) - 1) < 0.04, (100 * (s / inFlow(c) - 1)).toFixed(2) + ' %');
}
if (bad) process.exit(1);
