// Components in ducts: catalogue losses, duct fan, heat recovery and coils, places on a piece.
import { solve, SYS, type Sys } from '../src/core/calc';
import { example } from '../src/core/examples';
import { curveOf, Plant } from '../src/core/fan';
import { bladeAngle, bladeZeta } from '../src/core/loss';
import { add, setLen, setRun, split, tidy, type Node } from '../src/core/net';
import { lossOf, part, PARTS } from '../src/core/parts';
import { spec } from '../src/core/spec';
let bad = 0; const ok = (name: string, c: boolean, x: unknown = '') => { if (!c) { bad++; console.log('FAIL', name, x); } };
const near = (name: string, a: number, b: number, tol: number) => ok(name, Math.abs(a - b) <= tol * Math.max(1e-9, Math.abs(b)), `${a} expected ${b}`);
const uk = (a: string) => a, X = { x: 1, y: 0, z: 0 }, Xm = { x: -1, y: 0, z: 0 }, Y = { x: 0, y: 1, z: 0 }, Ym = { x: 0, y: -1, z: 0 };
const S: Sys = { ...SYS, leak: 'no', mar: 0 };
/** straight Ø250 duct of 10 m, 1000 m³/h, with components */
const duct = (side: 'D' | 'S', ...it: ReturnType<typeof part>[]) => { const n: Node[] = [], a = add(n, 0, side === 'D' ? X : Xm, 10, side, { q: 1000, kind: 'dp', v: 0 }); setRun(n, a, { lock: true, d: 250 }); n[0].items = it; return n; };

// ---- losses
{
  const bare = solve(S, duct('D')).pieces[0], F = (o: object) => solve(S, duct('D', part('filter', { len: 0, ...o }))).pieces[0];
  near('Pa at the design flow', F({ v: 100 }).dpI, 100, 1e-9); near('catalogue point at half the flow', F({ v: 100, qn: 2000 }).dpI, 25 * bare.pd * 2 / bare.v ** 2 / 1.2, 1e-9);
  near('ζ', solve(S, duct('D', part('fire', { v: 0.5, len: 0 }))).pieces[0].dpI, 0.5 * bare.pd, 1e-9);
  near('a component replaces duct', solve(S, duct('D', part('silencer', { len: 2000 }))).pieces[0].dpF, bare.dpF * 0.8, 1e-9);
  for (const g of [7, 20, 33, 52, 66]) for (const c of [true, false]) near(`blade ${g}°`, bladeAngle(bladeZeta(g, c), c), g, g < 10 ? 0.08 : 0.02);
  near('damper at 30° in a round duct', solve(S, duct('D', part('damper', { mode: 'deg', v: 30, len: 0 }))).pieces[0].dpI, 3.91 * bare.pd, 1e-9);
  // slopes for Newton's method against differences
  for (const k of Object.keys(PARTS)) for (const qn of [0, 800]) { const e = part(k, { qn }), f = { q: 700, q0: 900, pd: 0, rho: 1.1, exp: 1.07, round: true }, at = (q: number) => lossOf(e, { ...f, q, pd: 1e-5 * q * q }); near(`slope of ${k}/${qn}`, at(700).g, (at(700.5).dp - at(699.5).dp), 1e-6); }
}
// ---- duct fan: takes its gain off the main fan at the design flow
{
  const a = solve(S, duct('D', part('filter', { v: 200, len: 0 }))), b = solve(S, duct('D', part('filter', { v: 200, len: 0 }), part('fan', { v: 150, qn: 0, len: 0, eta: 50 })));
  near('gain', a.pNet - b.pNet, 150, 0.01); near('power of the duct fan', b.pParts, 150 * 1000 / 3600 / 0.5, 0.01); ok('and it warms the air', b.parts[1].t2 - b.parts[1].t1 > 0.2 && b.parts[1].t2 - b.parts[1].t1 < 0.3, b.parts[1]);
  near('power goes into the air', b.parts[1].heat, b.parts[1].power, 0.01);
  ok('too strong a duct fan is an error', solve(S, duct('D', part('fan', { v: 900 }))).err === 'over');
}
// ---- heat recovery and coils along the flow, by hand
{
  const s: Sys = { ...S, tS: -20, rhS: 80, tLink: 'suc', ahu: 100 }, n = duct('S', part('recup', { at: 0.5, eta: 70, tx: 20, v: 100, len: 0 })); n[0].term!.q = 0; n[0].ins = 300; n[0].zone = 'b'; s.tB = -20;
  const d = add(n, 0, X, 5, 'D', { q: 1000, kind: 'dp', v: 10 }); setRun(n, d, { lock: true, d: 250 }); n.find(k => k.id === d)!.items = [part('heater', { tx: 22, len: 0, at: 0.2 })];
  const r = solve(s, n), R = r.parts.find(p => p.e.k === 'recup')!, H = r.parts.find(p => p.e.k === 'heater')!, m = 1000 / 3600 * 101325 / (287.05 * 293.15);
  near('air after recovery', R.t2, R.t1 + 0.7 * (20 - R.t1), 1e-9); near('entering at the outdoor temperature', R.t1, -20, 1e-3); near('recovered heat', R.heat, m * 1006 * (R.t2 - R.t1), 1e-3);
  ok('fan gets the recovered air', Math.abs(r.tFan - 8) < 0.5, r.tFan); ok('discharge air is a little warmer: the fan', r.tOut > r.tFan && r.tOut < r.tFan + 1, [r.tFan, r.tOut]);
  near('heater', H.t2, 22, 1e-9); near('heater duty', H.heat, m * 1006 * (22 - H.t1), 1e-3);
  const v = r.by.get(1)!; near('the volume follows the temperature', v.tn, (-20 + 8) / 2, 0.02); near('mass holds', v.v * 353.05 / (v.tn + 273.15), 1000 / 3600 / v.A * 353.05 / 293.15, 1e-4);
  const c = solve({ ...S, tD: 30, rhD: 60 }, duct('D', part('cooler', { tx: 12, len: 0 }))).parts[0]; near('cooler', c.t2, 12, 1e-9);
  // 30 °C / 60 %: x = 15.9 g/kg; 12 °C saturated: 8.7 g/kg, so Q = m·(1.006·18 + 2.5·7.2) kW
  near('cooling with drying', -c.heat, m * (1006 * 18 + 2.5e6 * 0.0072), 0.03);
}
// ---- places on a piece stay when it is cut, joined and stretched
{
  const n = duct('D', part('filter', { at: 0.2 }), part('fan', { at: 0.8 })), m = split(n, 1, 5), A = n.find(k => k.id === m)!, B = n.find(k => k.id === 1)!;
  ok('cut', A.items[0].k === 'filter' && B.items[0].k === 'fan' && Math.abs(A.items[0].at - 0.4) < 1e-9 && Math.abs(B.items[0].at - 0.6) < 1e-9, [A.items, B.items]);
  tidy(n); ok('joined', n.length === 1 && Math.abs(n[0].items[0].at - 0.2) < 1e-9 && Math.abs(n[0].items[1].at - 0.8) < 1e-9, n[0].items); setLen(n, 1, 20); ok('stretched', n[0].items.length === 2);
  ok('too long for the duct', solve(S, duct('D', part('recup', { len: 12000 }))).warns.some(w => w.k === 'long'));
}
// ---- real flows with a duct fan in one of two equal branches
{
  const n: Node[] = [], k = add(n, 0, X, 3, 'D', { q: 300 }), a = add(n, k, Y, 5), b = add(n, k, Ym, 5); const at = (i: number) => n.find(q => q.id === i)!; at(b).term!.q = 300;
  at(b).items = [part('fan', { v: 40, qn: 300, len: 0 })]; const s: Sys = { ...SYS }, r = solve(s, n), O = new Plant(s, n, r, false), o = O.point(curveOf(s, r))!, q = O.m.flows(o.qe), dp = O.m.losses(q), i = O.m.ix.get(a)!, j = O.m.ix.get(b)!;
  ok('the branch with the fan gets more', q[j] > 1.1 * q[i], [q[i], q[j]]); ok('both branches take the same pressure', Math.abs(dp[i] - dp[j]) < 0.05, [dp[i], dp[j]]);
  ok('design: the damper stands in it', r.dampers.length === 1 && r.dampers[0].n.id === b && Math.abs(r.dampers[0].dp - 40) < 2, r.dampers);
  at(b).items.push(part('vav', { v: 0 })); const u = solve(s, n); ok('a flow controller takes the excess itself', u.dampers[0].own?.k === 'vav' && !spec([{ sys: s, nodes: n, r: u }]).some(x => x.kind === 'damper'));
}
// ---- the example with a unit made of components
{
  const p = example('unit', uk), r = solve(p.sys, p.nodes); ok('example: solved', !r.err && !r.warns.length, [r.err, r.warns]);
  const P = new Plant(p.sys, p.nodes, r, true), qe = P.start(); near('example: pressure at the design point', P.need(r.qFan, qe), r.pNet, 5e-3); P.m.ends.forEach((i, k) => near('example: balanced end', qe[k], P.m.q0[i], 0.02));
  ok('example: outlets near the heater setting', r.ends.filter(e => e.side === 'D').every(e => Math.abs(r.by.get(e.n.id)!.t2 - 20) < 1), r.ends.map(e => r.by.get(e.n.id)!.t2));
  console.log(`fan ${r.pFan.toFixed(0)} Pa, ${r.tFan.toFixed(1)} °C; ` + r.parts.map(x => `${x.e.k} ${x.dp.toFixed(0)} Pa ${x.t1.toFixed(1)}→${x.t2.toFixed(1)} ${(x.heat / 1000).toFixed(2)} kW`).join('; '));
}
console.log(bad ? `${bad} failed` : 'components hold'); if (bad) process.exit(1);
