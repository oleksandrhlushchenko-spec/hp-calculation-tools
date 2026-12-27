// Two networks of one building, supply and exhaust, that exchange heat in a recovery unit.
import { COMMON, solve, type Over, type PartRes, type Result, type Sys } from './calc';
import { humidity, pAtm, rhoAir } from './loss';
import { add, FAN, setRun, Tree, type Item, type Node, type Pt } from './net';
import { cooled, part } from './parts';

export type Role = 'sup' | 'exh';
/** at = place of the fan in the space that both networks share, m */
export interface Net { sys: Sys; nodes: Node[]; role: Role; at: Pt }
/** a = supply, b = exhaust stream: flows m³/h, temperatures before and after, °C. etaA, etaB = temperature efficiency of each
 *  stream at these flows, %; heat W; water kg/h condensed in the exhaust air (or in the supply air in summer);
 *  wall = coldest corner of the plates, °C; safe = supply air from which on the wall stays above 0 °C */
export interface PairRes { a: Item; b: Item; qa: number; qb: number; a1: number; a2: number; b1: number; b2: number; etaA: number; etaB: number; heat: number; water: number; wall: number; ice: boolean; safe: number }

/** the heat recovery unit of a network that is open to the other one */
export function linked(nodes: Node[]): { n: Node; i: number; e: Item } | null {
  for (const n of nodes) { const i = n.items.findIndex(e => e.k === 'recup' && e.lk); if (i >= 0) return { n, i, e: n.items[i] }; } return null;
}
/** temperature efficiencies in % of both streams. The efficiency is given for equal flows (EN 308); a counterflow unit with
 *  the same UA works at the real ratio of the flows */
export function efficiency(eta: number, qa: number, qb: number): { a: number; b: number } {
  const e = Math.min(eta, 99) / 100, ntu = e / (1 - e) * qa / Math.min(qa, qb), c = Math.min(qa, qb) / Math.max(qa, qb), x = Math.exp(-ntu * (1 - c));
  const f = c > 0.9999 ? ntu / (1 + ntu) : (1 - x) / (1 - c * x), m = f * Math.min(qa, qb) * 100; return { a: m / qa, b: m / qb };
}
export function solvePair(p: Net, t: Net | null): { r: Result; r2: Result | null; pair: PairRes | null } {
  if (!t) return { r: solve(p.sys, p.nodes), r2: null, pair: null };
  const [A, B] = p.role === 'sup' ? [p, t] : [t, p], la = linked(A.nodes), lb = linked(B.nodes), over: Over = new Map();
  const out = (a: Result, b: Result, pair: PairRes | null) => (p === A ? { r: a, r2: b, pair } : { r: b, r2: a, pair });
  let a = solve(A.sys, A.nodes), b = solve(B.sys, B.nodes); if (!la || !lb || a.err || b.err) return out(a, b, null);
  const find = (r: Result, e: Item): PartRes => r.parts.find(x => x.e === e)!; let x = find(a, la.e), y = find(b, lb.e), eta = efficiency(la.e.eta, x.q, y.q);
  for (let k = 0; k < 20; k++) {
    const o = { a: x.t1, b: y.t1, qa: x.q, qb: y.q }; eta = efficiency(la.e.eta, x.q, y.q);
    over.set(la.e, { tx: y.t1, eta: eta.a }); over.set(lb.e, { tx: x.t1, eta: eta.b });
    const a2 = solve(A.sys, A.nodes, over), b2 = solve(B.sys, B.nodes, over); if (a2.err || b2.err) return out(a2, b2, null);
    a = a2; b = b2; x = find(a, la.e); y = find(b, lb.e);
    if (Math.abs(x.t1 - o.a) + Math.abs(y.t1 - o.b) < 1e-3 && Math.abs(x.q / o.qa - 1) + Math.abs(y.q / o.qb - 1) < 1e-5) break;
  }
  const P = pAtm(B.sys.alt), kg = (q: number) => q / 3600 * rhoAir(20, P), w = (z: PartRes) => Math.max(0, humidity(z.d1, P) - humidity(Math.min(z.d1, z.t2), P)) * kg(z.q) * 3600;
  // plates between the coldest supply air and the leaving exhaust air: about the mean of the two
  const wallAt = (ta: number) => (ta + cooled({ t: y.t1, dew: y.d1 }, y.t1 + eta.b / 100 * (ta - y.t1), P).t) / 2, wall = wallAt(x.t1);
  let lo = -60, hi = Math.max(0, x.t1); for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (wallAt(m) < 0) lo = m; else hi = m; }
  return out(a, b, { a: la.e, b: lb.e, qa: x.q, qb: y.q, a1: x.t1, a2: x.t2, b1: y.t1, b2: y.t2, etaA: eta.a, etaB: eta.b, heat: x.heat, water: w(x) + w(y), wall, ice: wall < 0 && y.d1 > wall && x.t1 < y.t1, safe: hi });
}

const LIFT = 0.7;
const plus = (a: Pt, u: Pt, k: number): Pt => ({ x: a.x + u.x * k, y: a.y + u.y * k, z: a.z + u.z * k }), up = (u: Pt): Pt => (Math.abs(u.z) > 0.7 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 });
/** place of the recovery unit in the frame of its network and the direction of its duct away from the fan */
function spot(nodes: Node[]): { p: Pt; u: Pt; n: Node } | null { const l = linked(nodes); if (!l) return null; const T = new Tree(nodes), u = T.dir(l.n); return { p: plus(T.at(l.n.up), u, T.len(l.n) * l.e.at), u, n: l.n }; }
/** place of the network's fan that puts its recovery unit beside that of the other network; null if there are not two units */
export function beside(p: Net, t: Net): Pt | null { const a = spot(p.nodes), b = spot(t.nodes); return a && b ? plus(plus(plus(t.at, b.p, 1), up(b.u), LIFT), a.p, -1) : null; }

/** a start of the missing network: its fan beside the present one and one duct on each side. With a recovery unit in the
 *  present network the new one gets its own and is led past it in counterflow */
export function mate(p: Net, names: { room: string; out: string }): Net {
  const role: Role = p.role === 'sup' ? 'exh' : 'sup', sys = JSON.parse(JSON.stringify(p.sys)) as Sys, T = new Tree(p.nodes), s = spot(p.nodes), nodes: Node[] = [];
  const D = T.root('D'), S = T.root('S'), inn: 'D' | 'S' = p.role === 'sup' ? 'D' : 'S', q = p.nodes.reduce((a, n) => a + (n.term && n.side === inn ? n.term.q : 0), 0);
  // direction of the new suction duct: against the duct that leaves the recovery unit away from the fan, or along the present discharge
  const neg = (u: Pt): Pt => plus(FAN, u, -1), dir = s ? (s.n.side === 'S' ? neg(s.u) : s.u) : D ? T.dir(D) : S ? neg(T.dir(S)) : { x: 1, y: 0, z: 0 };
  const own = { q: Math.round(q / 10) * 10 || 300, kind: 'dp' as const, v: 25, name: names.room }, rest = { q: 0, kind: 'dp' as const, v: 30, name: names.out };
  Object.assign(sys, { tLink: 'suc', ahu: 0, curve: 'typ' }, role === 'exh' ? { tS: sys.tA, rhS: 40 } : { tS: sys.tB, rhS: sys.rhB });
  const a = add(nodes, 0, dir, 4, 'S', role === 'exh' ? own : rest), b = add(nodes, 0, neg(dir), 2.5, 'D', role === 'exh' ? rest : own);
  if (s) nodes.find(n => n.id === a)!.items.push(part('recup', { at: 0.3, v: linked(p.nodes)!.e.v }));
  // both ducts beside the unit carry cold air
  if (s || role === 'sup') { setRun(nodes, a, { ins: 50 }); setRun(nodes, b, { ins: 50 }); }
  const n: Net = { sys, nodes, role, at: plus(p.at, up(dir), LIFT) }; n.at = beside(n, p) ?? n.at; return n;
}
/** settings that describe the building and the range of sizes are the same in both networks */
export function share(p: Net, t: Net | null): void { if (t) for (const k of COMMON) (t.sys as unknown as Record<string, unknown>)[k] = p.sys[k]; }
