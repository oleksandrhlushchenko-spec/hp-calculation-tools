// DXF (R12, text) of the network in space: axes, sizes and duct bodies, millimetres.
import type { Result } from '../core/calc';
import { Tree, type Node, type Pt } from '../core/net';
import { sizeText } from '../core/spec';
import { bodies } from './view';

export function dxf(nodes: Node[], r: Result): string {
  const T = new Tree(nodes), o: (string | number)[] = [], g = (c: number, v: string | number) => o.push(c, v), n = (v: number) => +(v * 1000).toFixed(1);
  const pt = (k: number, p: Pt) => { g(10 + k, n(p.x)); g(20 + k, n(p.y)); g(30 + k, n(p.z)); };
  const layers: [string, number][] = [['AXIS_SUPPLY', 5], ['AXIS_SUCTION', 3], ['SIZES', 7], ['DUCTS_SUPPLY', 150], ['DUCTS_SUCTION', 90]];
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length); for (const [l, c] of layers) { g(0, 'LAYER'); g(2, l); g(70, 0); g(62, c); g(6, 'CONTINUOUS'); } g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const sd = (x: Node) => (x.side === 'D' ? 'SUPPLY' : 'SUCTION');
  for (const x of nodes) { g(0, 'LINE'); g(8, 'AXIS_' + sd(x)); pt(0, T.at(x.up)); pt(1, x); }
  for (const s of r.secs) {
    const p = s.pieces.reduce((a, b) => (b.L > a.L ? b : a)), a = T.at(p.n.up), h = 120, u = T.dir(p.n);
    g(0, 'TEXT'); g(8, 'SIZES'); pt(0, { x: (a.x + p.n.x) / 2, y: (a.y + p.n.y) / 2 + 0.08, z: (a.z + p.n.z) / 2 }); g(40, h); g(1, `${s.no}: ${sizeText(p.dims).replace('Ø', '%%c').replace('×', 'x')} L=${Math.round(p.q)}`); g(50, Math.abs(u.y) > 0.7 ? 90 : 0);
  }
  for (const f of bodies(nodes, id => r.by.get(id)?.dims, 1)) {
    const l = 'DUCTS_' + sd(T.by.get(f.id)!), P = f.p;
    for (let k = 1; k + 1 < P.length; k += 2) { g(0, '3DFACE'); g(8, l); pt(0, P[0]); pt(1, P[k]); pt(2, P[k + 1]); pt(3, P[k + 2] ?? P[k + 1]); }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  const s: string[] = []; for (let k = 0; k < o.length; k += 2) s.push(String(o[k]), String(o[k + 1])); return s.join('\r\n') + '\r\n';
}
