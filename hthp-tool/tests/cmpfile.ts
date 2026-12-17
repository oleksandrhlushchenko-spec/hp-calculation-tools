// Loading a user's compressor models file: skipped models, replacing, removing, and the cycle with a loaded model.
import { readFileSync } from 'node:fs';
import { loadCP } from './node_cp';
import { solve, DEFAULTS, cmpOn } from '../src/core/cycle';
import { parseCmpFile, addCmps, clearCmps, cmpFile, CMPS, cmpById, cmpAt } from '../src/core/comp';
await loadCP();

let fail = 0;
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m); } };
const err = (f: () => unknown) => { try { f(); return ''; } catch (e) { return (e as Error).message; } };

const ex = readFileSync('docs/compressor-file-example.json', 'utf8');
const r = parseCmpFile(ex);
ok(r.file.list.length === 1 && r.skipped === 0 && r.file.src['co2:Demo'] !== undefined, 'example file parsed');
const m0 = JSON.parse(ex).list[0];
const bad = [{ ...m0, m: 'NOVOL', vol: 0 }, { ...m0, m: 'NOPH', ph: undefined }, { ...m0, m: 'SHORT', ph: { ...m0.ph, a1: [1] } }, { ...m0, m: 'KIND', ty: 'x' }, { ...m0, m: 'ENV', env: [[1, 2]] }];
const r2 = parseCmpFile(JSON.stringify({ list: [{ ...m0, m: 'DEMO-T30', vol: 30 }, ...bad] }));
ok(r2.file.list.length === 1 && r2.skipped === bad.length, `skipped ${r2.skipped}`);
ok(err(() => parseCmpFile('{')) === 'json' && err(() => parseCmpFile('{"a":1}')) === 'format' && err(() => parseCmpFile(JSON.stringify({ list: bad }))) === 'empty', 'errors');

addCmps(r.file); addCmps(r2.file);
ok(CMPS.length === 2 && !!cmpById('co2t|Demo|DEMO-T20') && !!cmpById('co2t|Demo|DEMO-T30'), 'models added');
addCmps({ src: {}, list: [{ ...m0, vol: 25 }] });
ok(CMPS.length === 2 && cmpById('co2t|Demo|DEMO-T20')!.vol === 25, 'same id replaces');
const f = cmpFile(); ok(f.list.length === 2 && !('id' in f.list[0]), 'stored file');

// the map gives its λ and η; the cycle on R744 (the rating fluid) runs on the model
const c = cmpById('co2t|Demo|DEMO-T20')!, p = cmpAt(c, 0, 35e5, 100e5, 100, 50e3, true), L = Math.log(100 / 35);
ok(Math.abs(p.lam - (1 - 0.12 * L)) < 1e-12 && Math.abs(p.eta - Math.min(0.9, 0.62 + 0.06 * Math.min(1.9, L) - 0.03 * Math.min(1.9, L) ** 2)) < 1e-12, `map ${p.lam} ${p.eta}`);
const inp = { ...DEFAULTS, cmpMode: 'model' as const, cmp: c.id, fluid: { ids: ['R744'], w: [1] }, Twi: 30, Two: 80, Tsi: 20, Tso: 15 };
ok(cmpOn(inp), 'model on');
const s = solve(inp).r;
ok(s.ok && !!s.cmp && s.cmp.id === c.id && Math.abs(s.cmp.eta / s.cmp.lam - 1) > 0, `cycle with the model: ${s.ok ? '' : s.err}`);
clearCmps();
ok(!CMPS.length && !cmpById(c.id) && !cmpOn(inp), 'models removed');

if (fail) { console.log(`${fail} compressor file checks failed`); process.exit(1); }
console.log('compressor file: formats, skipped models, replace / remove, map, cycle with a loaded model - all hold');
