// Operations on the network: drawing, splitting, removing; random edits must never break the tree.
import { example, type ExampleId } from '../src/core/examples';
import { add, broken, remove, setLen, setRun, split, tidy, Tree, type Node, type Pt } from '../src/core/net';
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
