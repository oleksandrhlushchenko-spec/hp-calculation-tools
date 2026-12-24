// Operations on the network: drawing, splitting, removing; random edits must never break the tree.
import { example, type ExampleId } from '../src/core/examples';
import { retype, add, broken, remove, setLen, setRun, split, tidy, Tree, type Node, type Pt } from '../src/core/net';
import { solve } from '../src/core/calc';
let bad = 0; const ok = (name: string, c: boolean, x: unknown = '') => { if (!c) { bad++; console.log('FAIL', name, x); } };
const X: Pt = { x: 1, y: 0, z: 0 }, Y: Pt = { x: 0, y: 1, z: 0 }, Z: Pt = { x: 0, y: 0, z: 1 }, uk = (a: string) => a;
const n: Node[] = [];
const a = add(n, 0, X, 4, 'D', { q: 500, name: 'A' }); ok('first piece', a === 1 && n[0].term?.q === 500);
const b = add(n, a, Y, 2); ok('the end moves on', n.find(k => k.id === a)!.term === null && n.find(k => k.id === b)!.term?.name === 'A');
ok('not backwards', add(n, b, { x: 0, y: -1, z: 0 }, 1) === 0); ok('one duct on a side of the fan', add(n, 0, Y, 1, 'D') === 0);
const m = split(n, a, 1.5); ok('split', new Tree(n).len(n.find(k => k.id === m)!) === 1.5 && new Tree(n).len(n.find(k => k.id === a)!) === 2.5);
const c = add(n, m, Y, 3); ok('branch', n.filter(k => k.term).length === 2 && !broken(n), broken(n));
setLen(n, m, 2); ok('length moves the rest', n.find(k => k.id === b)!.x === 4.5 && n.find(k => k.id === c)!.x === 2);
setRun(n, c, { d: 315, lock: true }); ok('size of a section', n.find(k => k.id === c)!.d === 315 && n.find(k => k.id === a)!.d !== 315);
remove(n, c); ok('the straight duct is one piece again', n.length === 2 && new Tree(n).len(n.find(k => k.id === a)!) === 4.5 && !broken(n), n.length);
remove(n, a); ok('empty', n.length === 0);
// type of a new piece
{
  const t: Node[] = [], sys = { shape: 'r', mat: 'steel' }, at = (i: number) => t.find(k => k.id === i)!;
  const p = add(t, 0, X, 4, 'D', { q: 500 }), f = add(t, p, Z, 1); retype(t, f, 'r', 'steel', sys); ok('the same type changes nothing', !at(f).brk && at(f).mat === 'sys');
  retype(t, f, '', 'flex', sys); ok('flexible end is a section of its own', at(f).brk && at(f).mat === 'flex' && at(p).mat === 'sys');
  const g = add(t, f, X, 1); retype(t, g, '', 'flex', sys); ok('the next piece stays in it', !at(g).brk && at(g).mat === 'flex');
  const h = add(t, p, Y, 2); at(h).term!.q = 200; retype(t, h, 'q', '', sys); ok('a branch needs no mark', !at(h).brk && at(h).sh === 'q');
  const R = solve(example('empty', uk).sys, t); ok('sections and losses follow the type', !R.err && R.secs.length === 3 && !R.by.get(h)!.dims.round && R.by.get(f)!.lam > 1.5 * R.by.get(p)!.lam, R.err || R.secs.length);
}
// sizes along a branch whose type changes on the way
{
  const p = example('empty', uk), t = p.nodes, sys = { shape: p.sys.shape, mat: p.sys.mat }, m = add(t, 0, X, 3, 'D', { q: 300 }); add(t, m, X, 3);
  const b = add(t, m, Y, 2, 'D', { q: 300 }), d0 = solve(p.sys, t).by.get(b)!.dims.d, f = add(t, b, Y, 1); retype(t, f, '', 'flex', sys);
  let R = solve(p.sys, t); ok('a flexible end does not change the size of the branch', R.by.get(b)!.dims.d === d0 && R.by.get(f)!.dims.d === d0, [d0, R.by.get(b)!.dims.d, R.by.get(f)!.dims.d]);
  retype(t, b, 'q', '', sys); R = solve(p.sys, t); ok('after a change of shape the velocity limit holds', R.by.get(f)!.v <= p.sys.vE, R.by.get(f)!.v);
}
// random edits
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, D: Pt[] = [X, Y, Z, { x: -1, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 1, y: 1, z: 0 }];
let solved = 0;
for (let r = 0; r < 60; r++) {
  const p = example((['office', 'exhaust', 'flat', 'empty'] as ExampleId[])[r % 4], uk), N = p.nodes; p.sys.fit = r % 3 ? 'no' : 'yes'; p.sys.shape = r % 2 ? 'r' : 'q';
  for (let k = 0; k < 40; k++) {
    const id = N.length ? N[Math.floor(rnd() * N.length)].id : 0, x = rnd(), before = JSON.stringify(N);
    if (x < 0.45) { const g = add(N, id, D[Math.floor(rnd() * D.length)], 0.5 + Math.round(rnd() * 50) / 10); if (g) { const e = N.find(q => q.id === g)!; if (e.term && !e.term.q) e.term.q = 100 + Math.round(rnd() * 500); } }
    else if (x < 0.65) split(N, id, 0.7); else if (x < 0.8) remove(N, id); else if (x < 0.9) setLen(N, id, 1 + rnd() * 3); else tidy(N);
    const e = broken(N); if (e) { ok(`edit ${r}/${k}: ${e}`, false, before.length); break; }
  }
  if (N.length) {
    const R = solve(p.sys, N);
    if (!R.err) { solved++; ok('every piece has finite numbers', R.pieces.every(q => [q.v, q.dp, q.need, q.ps, q.t2, q.excess].every(Number.isFinite) && q.v > 0)); ok('all pieces are in a section', R.secs.reduce((t, x) => t + x.pieces.length, 0) === N.length); }
  }
}
ok('most random networks solved', solved > 30, solved);
console.log(bad ? `${bad} failed` : `editing holds, ${solved} random networks solved`); if (bad) process.exit(1);
