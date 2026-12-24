// Geometry: the mask against the Python example cell by cell (SHA-256), free sections, scales, refusals.
import { createHash } from 'node:crypto';
import { DEFAULTS, build, faults, sheetK, sizeOf, type Inputs } from '../src/core/geom';
import { AIR, SHEET, SOLID, links } from '../src/core/lattice';
import ref from './ref.json';
let bad = 0;
const ok = (name: string, c: boolean, s = '') => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${s ? ': ' + s : ''}`); };
const mk = (p: Partial<Inputs>): Inputs => ({ ...DEFAULTS, ...p });
const near = (a: number, b: number, tol: number) => Math.abs(a / b - 1) <= tol;

for (const [dx, r] of Object.entries(ref.mask)) {
  const c = build(mk({ dx: +dx, sheet: 'yes', shMode: 'K', shK: 4 }));
  ok(`mask ${dx} mm = Python`, createHash('sha256').update(c.dom.mask).digest('hex') === r.sha256 && String([c.nx, c.ny, c.nz]) === String(r.shape), `${c.nx}×${c.ny}×${c.nz}`);
  ok(`inlet and pipes ${dx} mm`, c.dom.ui.filter((v, k) => k % 4 === 0 && v > 0).length === r.inlet && String(r.ports) === String(r.ports.map((_, n) => c.port.filter(p => p === n).length)));
}
ok('sheet K: 50 % free = 4.0', near(sheetK(0.5), 4, 0.001), sheetK(0.5).toFixed(3));
{
  const c = build(mk({ dx: 10 })), a = 1e-4;
  let q = 0; for (let k = 0; k < c.dom.ui.length; k += 4) q += c.dom.ui[k] * c.cu * a * 3600;
  ok('inlet carries the flow', near(q, 3000, 1e-5), q.toFixed(2));
  ok('no lattice inlet above U', Math.max(...c.dom.ui) <= DEFAULTS.U * 1.0001);
  const w = build(mk({ dx: 10, wins: [{ y: -300, z: 0, w: 300, h: 240, q: 30 }, { y: 200, z: 0, w: 300, h: 240, q: 70 }] })).dom.ui.filter((v, k) => k % 4 === 0 && v > 0);
  ok('window shares 30/70', near(Math.max(...w) / Math.min(...w), 7 / 3, 1e-4));
}
{
  const c = build(mk({ kind: 'duct', dx: 10, sec: 'rect', off: 100 }));
  const area = (x: number) => { let n = 0; for (let k = 0; k < c.ny * c.nz; k++) if (c.dom.mask[x * c.ny * c.nz + k] !== SOLID) n++; return n * 1e-4; };
  ok('duct sections', near(area(0), 0.1, 0.01) && near(area(c.nx - 1), 0.175, 0.01), `${area(0).toFixed(4)} ${area(c.nx - 1).toFixed(4)} m²`);
  const r = build(mk({ kind: 'duct', dx: 10, sec: 'round', aW: 300, bW: 500, skew: 20 }));
  const n = r.dom.mask.subarray(0, r.ny * r.nz).filter(v => v === AIR).length * 1e-4;
  ok('round duct inlet', near(n, Math.PI * 0.09 / 4, 0.02), n.toFixed(4));
}
{
  const c = build(mk({ dx: 20, sheet: 'yes' })), l = links(c.dom);
  let s = 0; for (let i = 0; i < l.length; i++) if (l[i] >>> 20 !== c.dom.mask[i]) s++;
  ok('cell type in the link word', s === 0 && c.dom.mask.includes(SHEET));
  ok('steps', sizeOf(mk({ dx: 20 })).steps === 7920);
}
const f = (p: Partial<Inputs>) => faults(mk(p))?.[0] ?? '';
ok('refusals', f({}) === '' && f({ dP: 260 }) === 'bad.cross' && f({ pitch: 300 }) === 'bad.pipe' && f({ wins: [] }) === 'bad.nowin' && f({ pipeL: 100 }) === 'bad.tail' && f({ sheet: 'yes', shX: 355 }) === 'bad.sheet' && f({ taper: 500 }) === 'bad.taper' && f({ kind: 'check' }) === '');
if (bad) process.exit(1);
