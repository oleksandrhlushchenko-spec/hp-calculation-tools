// Supply and exhaust networks joined by a heat recovery unit: efficiency, heat balance, condensate, frost, a new network.
import { example } from '../src/core/examples';
import { solve } from '../src/core/calc';
import { humidity, pAtm } from '../src/core/loss';
import { beside, efficiency, linked, mate, share, solvePair, type Net } from '../src/core/pair';
import { broken } from '../src/core/net';
import { spec } from '../src/core/spec';

let bad = 0; const ok = (name: string, c: boolean, v?: unknown) => { if (!c) { bad++; console.log('FAIL', name, v ?? ''); } };
const near = (a: number, b: number, t: number) => Math.abs(a - b) <= t, uk = (a: string) => a, clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
// ---- efficiency at unequal flows, against the counterflow heat exchanger cut into thin slices
function march(eta: number, qa: number, qb: number): number {
  const N = 4000, ntu = eta / (1 - eta), t: number[] = []; let lo = 0, hi = 1;   // supply enters at 0, exhaust at 1; the leaving exhaust temperature is sought
  for (let k = 0; k < 60; k++) { const end = (lo + hi) / 2; let a = 0, b = end; for (let i = 0; i < N; i++) { const d = ntu / N * (b - a), a1 = a + d / 2, b1 = b + d / 2 * qa / qb, e = ntu / N * (b1 - a1); a += e; b += e * qa / qb; } if (b > 1) hi = end; else lo = end; t[0] = a; }
  return t[0] * 100;
}
for (const [e, a, b] of [[75, 1000, 1000], [75, 1000, 700], [75, 1000, 1400], [50, 800, 1000], [85, 1000, 950]]) { const f = efficiency(e, a, b), g = march(e / 100, a, b); ok(`efficiency ${e} at ${a}/${b}`, near(f.a, g, 0.05), [f.a, g]); ok('both streams carry the same heat', near(f.a * a, f.b * b, 1e-6)); }
ok('given efficiency at equal flows', near(efficiency(62, 500, 500).a, 62, 1e-9));
// ---- the example
{
  const p = example('both', uk), { r, r2, pair: x } = solvePair(p, p.twin), e = r2!, cp = 1006, P = pAtm(0);
  ok('solved', !r.err && !e.err && !!x, [r.err, e.err]); if (x) {
    const m = (q: number) => q / 3600 * P / 287.05 / 293.15, Qa = m(x.qa) * cp * (x.a2 - x.a1), y = e.parts.find(k => k.e === x.b)!, w1 = humidity(y.d1, P), w2 = humidity(x.b2, P);
    ok('heat of the supply air', near(Qa, x.heat, x.heat * 0.003), [Qa, x.heat]);
    ok('the exhaust air gives it: sensible and latent', near(m(x.qb) * (cp * (x.b1 - x.b2) + 2.5e6 * (w1 - w2)), x.heat, x.heat * 0.003), [m(x.qb) * (cp * (x.b1 - x.b2) + 2.5e6 * (w1 - w2)), x.heat]);
    ok('condensate', near(x.water, m(x.qb) * (w1 - w2) * 3600, 0.02), x.water); ok('frost is reported', x.ice && x.wall < 0 && x.safe > x.a1, x);
    ok('second streams', near(x.a2, x.a1 + x.etaA / 100 * (x.b1 - x.a1), 0.01), x); ok('the discharge follows the unit', near(r.tOut, x.a2, 3), [r.tOut, x.a2]);
    // just above the safe temperature there is no ice, just below there is
    for (const d of [0.3, -0.3]) { const c = clone(p); c.sys.tS = x.safe + d - (x.a1 - p.sys.tS); ok(`ice at ${d}`, solvePair(c, c.twin).pair!.ice === d < 0); }
  }
  const s = solvePair(p.twin!, p); ok('the same from the other side', near(s.pair!.heat, x!.heat, 1e-6) && near(s.r.pFan, e.pFan, 1e-6));
  const one = (n: Net, q: typeof r, skip?: typeof x) => ({ sys: n.sys, nodes: n.nodes, r: q, skip: skip ? skip.b : undefined });
  const units = spec([one(p, r), one(p.twin!, e, x)]).filter(k => k.e?.k === 'recup'); ok('one unit in the quantities', units.length === 1 && units[0].n === 1, units);
  const dry = clone(p); dry.twin!.sys.rhS = 5; const z = solvePair(dry, dry.twin).pair!; ok('dry air: no water, no ice', z.water === 0 && !z.ice && near(z.b2, z.b1 + z.etaB / 100 * (z.a1 - z.b1), 0.01), z);
  // summer: the supply air is cooled and may condense
  const hot = clone(p); Object.assign(hot.sys, { tS: 34, rhS: 60 }); hot.twin!.sys.tS = 22; const h = solvePair(hot, hot.twin).pair!; ok('summer', h.heat < 0 && h.a2 < h.a1 && h.b2 > h.b1 && !h.ice, h);
  // the link can be cut: each unit then has its own second stream
  const cut = clone(p); linked(cut.twin!.nodes)!.e.lk = false; const c = solvePair(cut, cut.twin); ok('cut link', !c.pair && near(c.r.pFan, solve(cut.sys, cut.nodes).pFan, 1e-9));
  const broke = clone(p); for (const n of broke.twin!.nodes) if (n.term) n.term.q = 0; const g = solvePair(broke, broke.twin); ok('an unsolved network does not stop the other', !g.r.err && g.r2!.err === 'noflow' && !g.pair);
}
// ---- a new network beside every example, there and back
for (const id of ['office', 'exhaust', 'flat', 'unit', 'empty'] as const) {
  const p = example(id, uk), t = mate(p, { room: 'room', out: 'out' }), x = solvePair(p, t); ok(id + ': roles', t.role !== p.role); ok(id + ': sound', broken(t.nodes) === '', broken(t.nodes)); ok(id + ': solved', !x.r2!.err, x.r2!.err);
  ok(id + ': linked when there is a unit', !!x.pair === (id === 'unit')); if (id === 'unit') { const b = beside(t, p)!; ok('units side by side', near(b.x, t.at.x, 1e-9) && near(b.z, t.at.z, 1e-9), [b, t.at]); }
  if (id !== 'empty') { const flow = p.role === 'sup' ? x.r.qD - x.r.leakD : x.r.qS - x.r.leakS; ok(id + ': same flow', near(p.role === 'sup' ? x.r2!.qS - x.r2!.leakS : x.r2!.qD - x.r2!.leakD, flow, 6), flow); }
  p.sys.alt = 700; p.sys.vT = 9; share(p, t); ok(id + ': common settings', t.sys.alt === 700 && t.sys.vT !== 9);
}
if (bad) { console.log(bad + ' failed'); process.exit(1); } console.log('supply and exhaust hold together');
