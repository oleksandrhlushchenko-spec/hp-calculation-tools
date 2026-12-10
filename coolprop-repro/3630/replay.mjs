// Replays a recorded sequence of CoolProp calls (one per line) on one module of the official CoolProp 8.1.0
// JavaScript/WASM build, catching every exception as an application would, then reports the result of each step
// that is marked with "#". Usage: node replay.mjs calls.jsonl.gz
import Module from './coolprop.js';
import { readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
const CP = await Module({ print: () => {}, printErr: () => {} });
const pairs = new Map(Object.keys(CP.input_pairs).map(k => CP.input_pairs[k]).filter(v => v && typeof v === 'object' && 'value' in v).map(v => [v.value, v]));
const arg = x => (x && typeof x === 'object' && 'e' in x ? pairs.get(x.e) : x);
const probe = () => { let B; try { B = CP.factory('HEOS', 'Propane'); B.update(CP.input_pairs.PT_INPUTS, 1e5, 300); return B.hmass(); } catch (e) { return 'EXCEPTION ' + (e?.message ?? e); } finally { try { B?.delete(); } catch {} } };
const raw = readFileSync(process.argv[2]), lines = (process.argv[2].endsWith('.gz') ? gunzipSync(raw) : raw).toString().trim().split('\n');
const obj = new Map(); let caught = 0, calls = 0;
for (const line of lines) {
  const c = JSON.parse(line);
  if (c[0] === '#') { console.log(`step ${c[1]} (${c[2].join('/')} ${c[3].join('/')}): calls so far ${calls}, caught exceptions ${caught}, propane probe ${probe()}`); continue; }
  calls++;
  try {
    if (c[0] === 'F') obj.set(c[1], CP.factory(c[2], c[3]));
    else if (c[0] === 'M') CP[c[1]](...c[2]);
    else { const o = obj.get(c[0]); if (!o) continue; o[c[1]](...c[2].map(arg)); }
  } catch (e) {
    caught++;
    const m = String(e?.message ?? e);
    if (/memory access|RuntimeError|unreachable|table index/i.test(m)) console.log(`  call ${calls}: ${line.slice(0, 120)} -> ${m}`);
  }
}
console.log(`end: calls ${calls}, caught exceptions ${caught}, propane probe ${probe()}`);
// the same last step on a fresh module
const F = await Module({ print: () => {}, printErr: () => {} });
const last = lines.slice(lines.findLastIndex(l => l.startsWith('["#"'))).map(l => JSON.parse(l)).filter(c => c[0] === 'F' || (c[0] !== '#' && c[0] !== 'M'));
const fo = new Map(); let bad = 0;
for (const c of last) {
  try { if (c[0] === 'F') fo.set(c[1], F.factory(c[2], c[3])); else { const o = fo.get(c[0]); if (o) o[c[1]](...c[2].map(x => (x && typeof x === 'object' && 'e' in x ? [...pairs.keys()].includes(x.e) && Object.values(F.input_pairs).find(v => v?.value === x.e) : x))); } }
  catch (e) { const m = String(e?.message ?? e); if (/memory access/i.test(m)) bad++; }
}
const tgt = [...fo.values()][0];
console.log(`fresh module, same last step: ${bad ? bad + ' memory errors' : 'no memory errors'}, T_critical = ${(() => { try { return tgt.T_critical().toFixed(3) + ' K'; } catch (e) { return 'EXCEPTION ' + e.message; } })()}`);
