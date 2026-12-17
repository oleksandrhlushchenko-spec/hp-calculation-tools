// Loading a user's compressor models file: formats, skipped models, ids, replacing and removing a source, and the
// loaded model reproducing its polynomial at the rating suction state.
import { readFileSync } from 'node:fs';
import { parseCmpFile, addSources, removeSource, models, model, evalStage, CMP_SRC, CMP_HAS, CMP_SRC_TEXT } from '../src/core/comp';
import { satT, hpT } from '../src/core/props';

let fail = 0;
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m); } };
const throws = (f: () => unknown, msg: string) => { try { f(); return ''; } catch (e) { return (e as Error).message === msg ? msg : (e as Error).message; } };

const ex = readFileSync('docs/compressor-file-example.json', 'utf8');
const r = parseCmpFile(ex, 'compressor-file-example.json');
ok(r.sources.length === 1 && r.sources[0].id === 'demo' && r.sources[0].list.length === 1 && r.skipped === 0, 'example file parsed');

// a single source without "sources", id from the file name; models without the needed data are skipped
const d = JSON.parse(ex).sources[0];
const bad = [{ m: 'NO-POLY', k: 'T', ser: 'X', env: d.list[0].env }, { m: 'NO-ENV', k: 'T', ser: 'X', U: d.list[0].U }, { m: '', k: 'T', U: d.list[0].U, env: d.list[0].env },
  { m: 'SHORT', k: 'T', ser: 'X', U: { ...d.list[0].U, m: [1, 2] }, env: d.list[0].env }, { m: 'KIND', k: 'Q', ser: 'X', U: d.list[0].U, env: d.list[0].env }];
const one = parseCmpFile(JSON.stringify({ src: 'test', list: [{ ...d.list[0], m: 'DEMO-T2' }, ...bad] }), 'C:\\data\\My Maker.json');
ok(one.sources.length === 1 && one.sources[0].id === 'my-maker' && one.sources[0].list.length === 1 && one.skipped === bad.length, `single source: ${JSON.stringify({ id: one.sources[0].id, n: one.sources[0].list.length, s: one.skipped })}`);
ok(throws(() => parseCmpFile('{', 'a.json'), 'json') === 'json', 'not JSON');
ok(throws(() => parseCmpFile('{"a":1}', 'a.json'), 'format') === 'format', 'no list');
ok(throws(() => parseCmpFile(JSON.stringify({ list: bad }), 'a.json'), 'empty') === 'empty', 'no usable model');
ok(parseCmpFile(JSON.stringify({ sources: [{ id: 'eta', list: d.list }] })).sources[0].id !== 'eta', 'id eta is reserved');

// add, replace, remove
addSources(r.sources);
ok(CMP_SRC.includes('demo') && CMP_HAS.demo && models('demo').length === 1 && CMP_SRC_TEXT.demo.name[1] === 'Demo (made-up data)', 'source added');
addSources(parseCmpFile(ex).sources);
ok(CMP_SRC.filter(s => s === 'demo').length === 1 && models('demo').length === 1, 'same id replaces');
addSources([{ id: 'other', name: 'Other', list: [d.list[0], { ...d.list[0], m: 'DEMO-T3' }] }]);
ok(models('other').length === 1 && models('other')[0].m === 'DEMO-T3', 'a taken model name is skipped');

// the model gives its polynomial flow and power at the rating suction state (dew + 10 K), 50 Hz
const c = model('DEMO-T1')!, P = c.U!;
const poly = (k: number[], t: number, x: number) => k[0] + k[1] * t + k[2] * x + k[3] * t * t + k[4] * t * x + k[5] * x * x + k[6] * t ** 3 + k[7] * x * t * t + k[8] * t * x * x + k[9] * x ** 3;
for (const [to, x] of [[-10, 90], [0, 60], [-5, 100]]) {
  const pin = satT(to).p, e = evalStage('CM', { pin, hin: hpT(pin, to + 10), pout: x * 1e5, m: 0.05 }, [{ model: 'DEMO-T1', nf: 1, nv: 1 }], 30, 60)!;
  const t0 = e.types[0], m = poly(P.m, to, x) / 3600, W = poly(P.P, to, x);
  ok(t0.ok && Math.abs(t0.m1 / m - 1) < 1e-6 && Math.abs(t0.P1 / W - 1) < 1e-6 && Math.abs(e.mreq - 0.05) < 1e-12, `rating point ${to}/${x}: m ${t0.m1} vs ${m}, P ${t0.P1} vs ${W}`);
}
removeSource('demo'); removeSource('other');
ok(!CMP_SRC.includes('demo') && !CMP_HAS.demo && !models('demo').length && !model('DEMO-T1') && CMP_SRC.length === 1, 'sources removed');

if (fail) { console.log(`${fail} compressor file checks failed`); process.exit(1); }
console.log('compressor file: formats, skipped models, ids, replace / remove, rating point - all hold');
