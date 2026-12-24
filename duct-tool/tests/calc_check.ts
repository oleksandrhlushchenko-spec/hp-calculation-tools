// The whole calculation: against an independent one, conservation, balancing, real flows.
import { areaOf, solve, SYS, type Sys } from '../src/core/calc';
import { curveOf, fanP, Plant } from '../src/core/fan';
import { example, type ExampleId } from '../src/core/examples';
import { add, setRun, Tree, type Node } from '../src/core/net';
import ref from './ref_path.json';
let bad = 0; const ok = (name: string, c: boolean, x: unknown = '') => { if (!c) { bad++; console.log('FAIL', name, x); } };
const near = (name: string, a: number, b: number, tol: number) => ok(name, Math.abs(a - b) <= tol * Math.max(1e-9, Math.abs(b)), `${a} expected ${b}`);
const uk = (a: string) => a, X = { x: 1, y: 0, z: 0 }, Xm = { x: -1, y: 0, z: 0 }, Y = { x: 0, y: 1, z: 0 };

// critical path of the office example against tests/ref_path.py
{
  const p = example('office', uk); p.sys.leak = 'no'; const r = solve(p.sys, p.nodes), S = r.secs, sum = (k: number) => S[k].pieces.reduce((a, q) => a + q.dp, 0);
  ok('sizes', S[0].pieces[0].dims.w === 500 && S[1].pieces[0].dims.w === 400 && S[2].pieces[0].dims.d === 250);
  near('section 1', sum(0), ref.s1, 2e-3); near('section 2', sum(1), ref.s2, 2e-3); near('section 3', sum(2), ref.s3, 2e-3);
  near('path', r.pD, ref.sum, 2e-3); near('velocity', S[0].pieces[0].v, ref.v1, 1e-6); near('friction', S[1].pieces[0].R, ref.R2, 1e-5);
}
// a straight duct by hand: 1000 m³/h, Ø250, 10 m, 20 °C: v = 5.659 m/s, pd = 19.28 Pa, R ≈ 1.54 Pa/m
{
  const n: Node[] = [], s: Sys = { ...SYS, leak: 'no' }, a = add(n, 0, X, 10, 'D', { q: 1000, kind: 'open' }); setRun(n, a, { lock: true, d: 250 });
  const r = solve(s, n), q = r.pieces[0]; near('v', q.v, 5.659, 1e-3); near('pd', q.pd, 19.28, 1e-3); near('R', q.R, 1.54, 0.01); near('open end', q.dpT, q.pd, 1e-9);
  s.leak = 'A'; s.ahu = 0; const l = solve(s, n), k = l.pieces[0]; near('leakage by hand', l.leakD, 0.027e-3 * (k.dpF / 2) ** 0.65 * Math.PI * 0.25 * 10 * 3600, 0.02);
  // warm-air duct in the cold: ε-law of the temperature drop
  const h = solve({ ...s, leak: 'no', tD: 40, tA: 0, ins: 50 }, n).pieces[0]; ok('cooling', h.t2 < 40 && h.t2 > 37, h.t2); ok('no condensation outside of a warm duct', h.cond !== 'out');
  const c = solve({ ...s, leak: 'no', tD: 8, tA: 26, rhA: 60 }, n).pieces[0]; ok('cold duct sweats', c.cond === 'out' && c.insNeed > 0, c.cond);
  ok('and does not with the insulation asked for', solve({ ...s, leak: 'no', tD: 8, tA: 26, rhA: 60, ins: c.insNeed }, n).pieces[0].cond === '');
}
for (const id of ['office', 'exhaust', 'flat'] as ExampleId[]) for (const fit of ['no', 'yes'] as const) {
  const p = example(id, uk); p.sys.fit = fit; p.sys.tol = 0; const r = solve(p.sys, p.nodes), T = new Tree(p.nodes), tag = `${id}/${fit}: `;
  ok(tag + 'no error', !r.err, r.err);
  for (const q of r.pieces) { const K = T.ch(q.n.id); if (K.length) near(tag + 'flow balance', q.q, K.reduce((a, k) => a + r.by.get(k.id)!.q, 0) + q.leak, 1e-9); }
  for (const q of r.pieces) if (q.n.up) ok(tag + 'no duct wider than the one before it', q.A <= r.by.get(q.n.up)!.A * 1.001);
  near(tag + 'both sides carry the fan flow', r.qD, r.qS, 1e-3);
  // with every damper in place all paths take the same pressure, so the design flows come out
  const P = new Plant(p.sys, p.nodes, r, true), qe = P.start(), need = P.need(r.qFan, qe);
  near(tag + 'pressure at the design point', need, r.pNet, 2e-3); P.m.ends.forEach((i, k) => near(tag + 'balanced end ' + P.m.list[i].id, qe[k], P.m.q0[i], 0.01));
  // without dampers: flows differ, but the paths still agree and the sum holds; the operating point lies on both curves
  const O = new Plant(p.sys, p.nodes, r, false), c = curveOf(p.sys, r), o = O.point(c); ok(tag + 'operating point', !!o);
  if (o) {
    near(tag + 'on the fan curve', fanP(c, o.q), o.p, 2e-3); const q = O.m.flows(o.qe), dp = O.m.losses(q);
    for (const s of O.sides) { const L = s.ends.map(k => { let v = 0; for (let i = O.m.ends[k]; i >= 0; i = O.m.up[i]) v += dp[i]; return v; }); ok(tag + 'equal paths ' + s.sd, Math.max(...L) - Math.min(...L) < 0.05, L); near(tag + 'sum ' + s.sd, q[O.m.ix.get(O.m.T.root(s.sd)!.id)!], o.q, 1e-3); }
  }
  near(tag + 'typical curve passes through the design point', fanP(curveOf(p.sys, r), r.qFan), r.pFan, 1e-9);
}
// a symmetrical network needs no dampers; an unsymmetrical one gives more to the nearer end
{
  const s: Sys = { ...SYS }, n: Node[] = []; const a = add(n, 0, X, 3, 'D', { q: 300 }); add(n, a, X, 3); add(n, 1, Y, 3); add(n, 1, { x: 0, y: -1, z: 0 }, 3);
  const r = solve(s, n), L = r.ends.filter(e => e.n.y !== 0).map(e => e.loss); near('mirror branches', L[0], L[1], 1e-9);
  const m: Node[] = []; const k = add(m, 0, X, 3, 'D', { q: 300 }); add(m, k, Y, 12); add(m, k, { x: 0, y: -1, z: 0 }, 1); const R = solve(s, m), P = new Plant(s, m, R, false), qe = P.start(); P.need(R.qFan, qe);
  const near1 = P.m.ends.findIndex(i => P.m.list[i].y === -1); ok('nearer end gets more', qe[near1] > 1.02 * qe[1 - near1], qe);
  const z = add(m, 0, Xm, 2, 'S', { q: 0 }); ok('intake takes the balance', Math.abs(solve(s, m).qS - solve(s, m).qD) < 0.5 && z > 0);
}
// sizing keeps the limits
{
  const p = example('office', uk); p.sys.method = 'pm'; p.sys.pm = 0.8; const r = solve(p.sys, p.nodes); ok('friction limit', r.pieces.every(q => q.R <= 0.8 * 1.05), Math.max(...r.pieces.map(q => q.R))); ok('height limit', r.pieces.every(q => q.dims.round || q.dims.h <= p.sys.hmax)); ok('area', r.pieces.every(q => Math.abs(q.A - areaOf(q.dims)) < 1e-12));
}
console.log(bad ? `${bad} failed` : 'network calculation holds'); if (bad) process.exit(1);
