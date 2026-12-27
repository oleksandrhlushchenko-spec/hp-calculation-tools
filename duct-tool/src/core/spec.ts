// Quantities: ducts, fittings, elements, insulation.
import { areaOf, matOf, perOf, sameDims, type Dims, type Piece, type Result, type Sys } from './calc';
import { Tree, type Item, type Node } from './net';

/** skip = a component that is counted in the other network (the common heat recovery unit) */
export interface Counted { sys: Sys; nodes: Node[]; r: Result; skip?: Item }

export const sizeText = (d: Dims) => (d.round ? 'Ø' + d.d : `${d.w}×${d.h}`);
/** sheet thickness of ordinary galvanized ducts by the diameter or the longer side, mm (values of SNiP 41-01, app. H) */
export function sheet(d: Dims): number {
  if (d.round) return d.d <= 200 ? 0.5 : d.d <= 450 ? 0.6 : d.d <= 800 ? 0.7 : d.d <= 1250 ? 1 : d.d <= 1600 ? 1.2 : 1.4;
  const a = Math.max(d.w, d.h); return a <= 250 ? 0.5 : a <= 1000 ? 0.7 : 0.9;
}
export interface Row { kind: 'duct' | 'bend' | 'tran' | 'tee' | 'item' | 'damper' | 'end' | 'ins'; a: string; b?: string; n: number; unit: 'm' | 'pcs' | 'm2'; area?: number; mass?: number; th?: number; mat?: string; deg?: number; style?: string; side?: 'D' | 'S'; v?: number; e?: Item }
/** quantities of one or more networks together */
export function spec(nets: Counted[]): Row[] {
  const m = new Map<string, Row>(); for (const n of nets) count(n, m);
  const order = ['duct', 'bend', 'tee', 'tran', 'damper', 'item', 'end', 'ins'], big = (x: Row) => parseFloat(x.a.replace('Ø', ''));
  return [...m.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(a.a.includes('Ø')) - Number(b.a.includes('Ø')) || big(b) - big(a));
}
function count({ sys: s, nodes, r, skip }: Counted, m: Map<string, Row>): void {
  const T = new Tree(nodes);
  const put = (key: string, o: Row) => { const e = m.get(key); if (e) { e.n += o.n; if (o.area) e.area = (e.area ?? 0) + o.area; if (o.mass) e.mass = (e.mass ?? 0) + o.mass; } else m.set(key, { ...o }); };
  const size = (p: Piece) => sizeText(p.dims);
  for (const p of r.pieces) {
    const mat = matOf(p.n, s), th = sheet(p.dims), F = p.P * p.Lf;
    put(`duct${mat}${size(p)}`, { kind: 'duct', a: size(p), n: p.Lf, unit: 'm', area: F, mat, ...(mat === 'steel' ? { th, mass: F * th * 7.85 } : {}) });
    const up = r.by.get(p.n.up), K = T.ch(p.n.up);
    if (up && K.length === 1) {
      if (p.fit === 'bend') { const deg = Math.round(p.deg); put(`bend${size(p)}${deg}${p.n.bend}`, { kind: 'bend', a: size(p), n: 1, unit: 'pcs', deg, style: p.n.bend }); }
      if (!sameDims(up.dims, p.dims)) tran(up, p);
    }
    if (up && K.length > 1 && K[0] === p.n) { const c = K.map(k => r.by.get(k.id)!), run = c.find(k => k.fit === 'run'), br = c.filter(k => k !== run).map(size).sort(); if (run && !sameDims(up.dims, run.dims)) tran(up, run); put(`tee${size(up)}${br}${K.length}`, { kind: 'tee', a: size(up), b: br.join(' + '), n: 1, unit: 'pcs', style: K.length > 2 ? 'cross' : 'tee' }); }
    if (p.n.term) put(`end${p.side}${p.n.term.kind}${p.n.term.v}${Math.round(p.q - p.leak)}${size(p)}`, { kind: 'end', a: size(p), n: 1, unit: 'pcs', side: p.side, v: p.q - p.leak });
    if (p.ins > 0) { const x = 2 * p.ins, d: Dims = { ...p.dims, d: p.dims.d + x, w: p.dims.w + x, h: p.dims.h + x }; put(`ins${p.ins}`, { kind: 'ins', a: String(p.ins), n: perOf(d) * p.Lf, unit: 'm2' }); }
  }
  for (const x of r.parts) if (x.e !== skip) { const p = r.by.get(x.n.id)!, e = x.e, kW = ['heater', 'eheater', 'cooler', 'recup'].includes(e.k) ? Math.round(Math.abs(x.heat) / 100) / 10 : 0; put(`item${size(p)}${kW}${JSON.stringify([e.k, e.name, e.mode, e.v, e.qn, e.len, e.tx, e.eta])}${e.k === 'fan' ? Math.round(x.q) : ''}`, { kind: 'item', a: size(p), n: 1, unit: 'pcs', e, v: e.k === 'fan' ? e.qn || x.q : kW }); }
  for (const d of r.dampers) if (!d.own) { const p = r.by.get(d.n.id)!; put(`damper${size(p)}`, { kind: 'damper', a: size(p), n: 1, unit: 'pcs', style: s.bal }); }
  function tran(a: Piece, b: Piece) { const [x, y] = areaOf(a.dims) >= areaOf(b.dims) ? [a, b] : [b, a]; put(`tran${size(x)}${size(y)}`, { kind: 'tran', a: size(x), b: size(y), n: 1, unit: 'pcs' }); }
}
