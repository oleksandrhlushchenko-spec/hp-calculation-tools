// The page inputs of the shell-and-tube type: every typical unit with the kinds it is meant for, through toShell
(globalThis as unknown as { self: object }).self = {};
import { loadCP } from './node_cp';
await loadCP();
const app = await import('../src/ui/app');
const { solveShell } = await import('../src/core/shell');
let bad = 0;
const runs: [string, string, Record<string, unknown>][] = [
  ['dx160', 'evap', { fluid: 'Propane', te: 2, tLiq: 40, tgt: 'sh', sh: 5, sT: 12, sV: 8 }],
  ['dx160', 'evap', { fluid: 'R407C', te: 2, tLiq: 40, tgt: 'sh', sh: 5, sT: 12, sV: 8 }],
  ['dx273', 'evap', { fluid: 'R134a', te: 0, tLiq: 40, tgt: 'sh', sh: 5, sT: 12, sV: 25 }],
  ['k150', 'cond', { fluid: 'R134a', tc: 45, tIn: 75, tgt: 'sc', sc: 1, sT: 30, sV: 7, stPlace: 'shell' }],
  ['k150', 'cond', { fluid: 'Propane', tc: 45, tIn: 75, tgt: 'sc', sc: 3, sT: 30, sV: 7, stPlace: 'tube' }],
  ['gc128', 'gc', { fluid: 'CarbonDioxide', pIn: 90, tIn: 110, tgt: 'tout', tOut: 37, sT: 30, sV: 8.67 }],
  ['w200', 'liq', { fluid: 'Water', pIn: 3, tIn: 60, tgt: 'tout', tOut: 45, sT: 30, sV: 6, stPlace: 'tube' }],
  ['w200', 'liq', { fluid: 'MEG', glyc: 30, pIn: 3, tIn: 60, tgt: 'm', mKgH: 4000, sT: 20, sV: 6, stPlace: 'shell' }],
];
for (const [pre, kind, over] of runs) {
  const p = app.ST_PRESETS[pre];
  const i = { ...structuredClone(app.DEFAULTS), hx: 'shell', kind, stPre: pre, stDs: p.Ds, stL: p.L, stNt: p.Nt, stNp: p.Np, stDo: p.Do, stTw: p.tw, stPt: p.Pt, stLay: p.lay, stBc: p.Bc, stLbc: p.Lbc, stIn: p.inner, stOut: p.outer, ...over } as typeof app.DEFAULTS;
  const t0 = performance.now(), si = app.toShell(i), r = solveShell(si);
  const ok = r.ok && !r.warn.includes('w.st.conv');
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', pre, kind, i.fluid, si.placeA, r.err ?? '', (r.Q / 1e3).toFixed(2), 'kW', (r.m * 3600).toFixed(0), 'kg/h', `${(performance.now() - t0).toFixed(0)} ms`, r.warn.join(','));
}
if (bad) { console.log(bad, 'failed'); throw new Error('shell app check'); }
console.log('all preset runs passed');
