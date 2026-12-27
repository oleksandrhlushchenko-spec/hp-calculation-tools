// The duct network: a tree of straight pieces with the fan at its root. Discharge pieces (side D) carry air away from
// the fan, suction pieces (side S) towards it. A piece is stored in the node at its far end from the fan.
export type Side = 'D' | 'S';
export type Mode = 'z' | 'dp' | 'deg';
/** component inside a duct (kinds in parts.ts): ζ, pressure loss in Pa at the flow qn (m³/h, 0 = design flow) or angle of
 *  the damper blade; len mm; at = place on the piece, 0 at its fan end, 1 at the far end; tx °C and eta % where they apply;
 *  lk: the second stream of a heat recovery unit comes from the other network, if there is one */
export interface Item { k: string; name: string; mode: Mode; v: number; qn: number; len: number; at: number; tx: number; eta: number; lk: boolean }
/** end of the network: q m³/h (0 = the rest of the balance), loss as Pa at the design flow, as ζ, or an open end */
export interface Term { name: string; q: number; kind: 'dp' | 'z' | 'open'; v: number }
export interface Node {
  id: number; up: number; side: Side; x: number; y: number; z: number;
  sh: 'auto' | 'r' | 'q'; lock: boolean; d: number; w: number; h: number;
  mat: string; ins: number; zone: 'a' | 'b'; bend: 'r' | 'm' | 'v'; rd: number; zo: number | null; brk: boolean; nodamp: boolean;
  items: Item[]; term: Term | null;
}
export interface Pt { x: number; y: number; z: number }
export const FAN: Pt = { x: 0, y: 0, z: 0 };

export const blank = (o: Partial<Node> & Pick<Node, 'id' | 'up' | 'side' | 'x' | 'y' | 'z'>): Node => ({
  sh: 'auto', lock: false, d: 200, w: 200, h: 200, mat: 'sys', ins: -1, zone: 'a', bend: 'r', rd: 1, zo: null, brk: false, nodamp: false, items: [], term: null, ...o,
});
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** quick look-ups over a network */
export class Tree {
  by = new Map<number, Node>(); kids = new Map<number, Node[]>();
  /** o = place of the fan */
  constructor(public nodes: Node[], public o: Pt = FAN) {
    for (const n of nodes) { this.by.set(n.id, n); if (!this.kids.has(n.id)) this.kids.set(n.id, []); }
    for (const n of nodes) { if (!this.kids.has(n.up)) this.kids.set(n.up, []); this.kids.get(n.up)!.push(n); }
    if (!this.kids.has(0)) this.kids.set(0, []);
  }
  at(id: number): Pt { return id === 0 ? this.o : this.by.get(id)!; }
  ch(id: number): Node[] { return this.kids.get(id) ?? []; }
  root(s: Side): Node | undefined { return this.ch(0).find(n => n.side === s); }
  len(n: Node): number { const a = this.at(n.up); return Math.hypot(n.x - a.x, n.y - a.y, n.z - a.z); }
  /** unit vector from the fan side to the far end */
  dir(n: Node): Pt { const a = this.at(n.up), l = this.len(n) || 1; return { x: (n.x - a.x) / l, y: (n.y - a.y) / l, z: (n.z - a.z) / l }; }
  /** the node and everything beyond it, upstream nodes first */
  sub(n: Node): Node[] { const o = [n]; for (let k = 0; k < o.length; k++) o.push(...this.ch(o[k].id)); return o; }
  /** starts a new section: at the fan, after a junction, at a mark of the user */
  head(n: Node): boolean { return n.up === 0 || n.brk || this.ch(n.up).length > 1; }
  /** first piece of the section to which the piece belongs */
  first(n: Node): Node { let k = n; while (!this.head(k)) k = this.by.get(k.up)!; return k; }
  /** all pieces of the section that starts with this piece */
  run(n: Node): Node[] { const o = [n]; for (;;) { const c = this.ch(o[o.length - 1].id); if (c.length !== 1 || c[0].brk) return o; o.push(c[0]); } }
}
export const angle = (a: Pt, b: Pt) => Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))) * 180 / Math.PI;

const nextId = (nodes: Node[]) => nodes.reduce((a, n) => Math.max(a, n.id), 0) + 1;
/** the properties that all pieces of a section share */
export const SHARED = ['sh', 'lock', 'd', 'w', 'h', 'mat', 'ins', 'zone'] as const;
export type SharedKey = typeof SHARED[number];

/** new piece of the length L from the node `from` (0 = fan). Extending an end moves the end along; from anywhere else a
 *  branch with a new end appears. Returns the id of the new node, 0 if it cannot be placed. */
export function add(nodes: Node[], from: number, dir: Pt, L: number, side?: Side, term?: Partial<Term>): number {
  const T = new Tree(nodes), a = T.at(from), l = Math.hypot(dir.x, dir.y, dir.z);
  if (!(L > 0) || !l) return 0;
  const up = T.by.get(from), sd = up ? up.side : side ?? (T.root('D') ? 'S' : 'D');
  if (!up && T.root(sd)) return 0;
  const u = { x: dir.x / l, y: dir.y / l, z: dir.z / l };
  // not back along an existing piece
  if (up && angle(T.dir(up), u) > 179) return 0;
  if (T.ch(from).some(c => angle(T.dir(c), u) < 1)) return 0;
  const n = blank({ id: nextId(nodes), up: from, side: sd, x: r3(a.x + u.x * L), y: r3(a.y + u.y * L), z: r3(a.z + u.z * L) });
  if (up) {
    const end = T.ch(from).length === 0;
    for (const k of SHARED) (n as unknown as Record<string, unknown>)[k] = up[k];
    n.bend = up.bend; n.rd = up.rd;
    if (end) { n.term = up.term; up.term = null; } else n.lock = false;
  }
  if (!n.term) {
    const like = nodes.filter(m => m.term && m.side === sd && m.term.q > 0).pop()?.term;
    n.term = like ? { ...copy(like), name: '' } : { name: '', q: 0, kind: 'dp', v: 20 };
  }
  if (term) Object.assign(n.term, term);
  nodes.push(n); return n.id;
}
/** puts a node into a piece at the distance s from its fan end; returns the node */
export function split(nodes: Node[], id: number, s: number): number {
  const T = new Tree(nodes), n = T.by.get(id), L = n ? T.len(n) : 0;
  if (!n || s < 0.02 || s > L - 0.02) return id;
  const a = T.at(n.up), k = s / L, m = copy(n);
  m.id = nextId(nodes); m.term = null; m.x = r3(a.x + (n.x - a.x) * k); m.y = r3(a.y + (n.y - a.y) * k); m.z = r3(a.z + (n.z - a.z) * k);
  m.items = m.items.filter(e => e.at <= k).map(e => ({ ...e, at: e.at / k })); n.items = n.items.filter(e => e.at > k).map(e => ({ ...e, at: (e.at - k) / (1 - k) }));
  n.up = m.id; n.brk = false; n.zo = null; nodes.push(m); return m.id;
}
/** drops nodes in the middle of a straight duct that no longer mean anything */
export function tidy(nodes: Node[]): void {
  for (;;) {
    const T = new Tree(nodes), n = nodes.find(m => { const c = T.ch(m.id); return c.length === 1 && !c[0].brk && c[0].zo === null && angle(T.dir(m), T.dir(c[0])) < 0.5; });
    if (!n) return;
    const c = T.ch(n.id)[0], a = T.len(n), L = a + T.len(c); c.up = n.up; c.zo = n.zo; c.brk = n.brk; c.bend = n.bend; c.rd = n.rd; c.nodamp = n.nodamp; c.items = [...n.items.map(e => ({ ...e, at: e.at * a / L })), ...c.items.map(e => ({ ...e, at: (a + e.at * (L - a)) / L }))];
    for (const k of SHARED) (c as unknown as Record<string, unknown>)[k] = n[k];
    nodes.splice(nodes.indexOf(n), 1);
  }
}
/** removes the piece with everything beyond it */
export function remove(nodes: Node[], id: number): void {
  const T = new Tree(nodes), n = T.by.get(id); if (!n) return;
  const gone = new Set(T.sub(n).map(m => m.id)), up = T.by.get(n.up);
  if (up && T.ch(up.id).length === 1) up.term = T.sub(n).find(m => m.term)?.term ?? { name: '', q: 0, kind: 'dp', v: 20 };
  for (let k = nodes.length - 1; k >= 0; k--) if (gone.has(nodes[k].id)) nodes.splice(k, 1);
  tidy(nodes);
}
/** changes the length of a piece; everything beyond it moves along */
export function setLen(nodes: Node[], id: number, L: number): void {
  const T = new Tree(nodes), n = T.by.get(id); if (!n || !(L > 0)) return;
  const u = T.dir(n), d = L - T.len(n);
  for (const m of T.sub(n)) { m.x = r3(m.x + u.x * d); m.y = r3(m.y + u.y * d); m.z = r3(m.z + u.z * d); }
}
/** sets a shared property on the whole section */
export function setRun(nodes: Node[], id: number, o: Partial<Pick<Node, SharedKey>>): void {
  const T = new Tree(nodes), n = T.by.get(id); if (n) for (const m of T.run(T.first(n))) Object.assign(m, o);
}
/** gives a new piece its own shape and material ('' = as they are); a change in the middle of a duct starts a new section.
 *  `sys` holds what 'auto' and 'sys' stand for */
export function retype(nodes: Node[], id: number, sh: '' | 'r' | 'q', mat: string, sys: { shape: string; mat: string }): void {
  const T = new Tree(nodes), n = T.by.get(id); if (!n) return;
  const form = sh !== '' && sh !== (n.sh === 'auto' ? sys.shape : n.sh), stuff = mat !== '' && mat !== (n.mat === 'sys' ? sys.mat : n.mat);
  if (!form && !stuff) return;
  if (n.up !== 0 && T.ch(n.up).length === 1) n.brk = true;
  if (form) { n.sh = sh as 'r' | 'q'; n.lock = false; }
  if (stuff) n.mat = mat;
}
/** what is wrong with a network read from a file: '' or the reason */
export function broken(nodes: Node[]): string {
  if (new Set(nodes.map(n => n.id)).size !== nodes.length || nodes.some(n => !(n.id > 0))) return 'id';
  const by = new Map(nodes.map(n => [n.id, n]));
  for (const n of nodes) {
    if (![n.x, n.y, n.z].every(Number.isFinite)) return 'coordinates';
    let k: Node | undefined = n, c = 0;
    while (k && k.up !== 0) { const p = by.get(k.up); if (!p || p.side !== n.side || ++c > nodes.length) return 'tree'; k = p; }
  }
  const T = new Tree(nodes);
  if (T.ch(0).filter(n => n.side === 'D').length > 1 || T.ch(0).filter(n => n.side === 'S').length > 1) return 'fan';
  if (nodes.some(n => T.len(n) < 0.001)) return 'length';
  return nodes.some(n => !T.ch(n.id).length !== !!n.term) ? 'ends' : '';
}
