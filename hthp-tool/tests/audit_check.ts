// Regression tests of the audit of 0.1.24: the approach of the cascade exchanger is held at the condensing kinks of the
// low circuit too, the pressure limit is named in the result itself, the iterations of the machine end settled.
import { loadCP } from './node_cp';
import { DEFAULTS, solve, type Inputs } from '../src/core/cycle';
import type { FluidSpec } from '../src/core/fluid';
await loadCP();
let bad = 0;
const check = (ok: boolean, name: string) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'BAD ', name); };
const pure = (id: string): FluidSpec => ({ ids: [id], w: [1] });
// a superheat of the high circuit larger than the approach puts the pinch at the start of condensation, inside the exchanger
const cas: [string, string, Partial<Inputs>][] = [
  ['R600a', 'R290', { Tsi: 41.3, Tso: 21.1, Twi: 84, Two: 119.2, SH2: 8.26, scMin: 0, ihx: 'on', eps: 0.785, SH: 2.4 }],
  ['R1234ze(E)', 'R600a', { Tsi: 25.75, Tso: 17.77, Twi: 56.53, Two: 103.17, SH2: 9.2, scMin: 2.85, ihx: 'off', SH: 4.28 }],
];
for (const [L, H, q] of cas) {
  const r = solve({ ...DEFAULTS, cyc: 'cascade', fluidL: pure(L), fluid: pure(H), TdMax: 220, ...q } as Inputs).r;
  const x = r.ok ? r.hx.find(h => h.key === 'CAS')! : null;
  check(!!x && x.pinch > DEFAULTS.dTcas - 0.02 && x.pinch < DEFAULTS.dTcas + 0.1, `cascade ${L} / ${H}: approach ${x ? x.pinch.toFixed(3) : r.err} K, set ${DEFAULTS.dTcas} K, COP ${r.ok ? r.COP.toFixed(4) : '-'}`);
}
// an optimum held by the pressure limit says so in the warnings of the result (the page, the report and the export read them)
for (const cyc of ['single', 'cascade'] as const) {
  const inp = { ...DEFAULTS, cyc, fluid: pure('R290'), fluidL: pure('R1234ze(E)'), Twi: 70, Two: 130, pMax: cyc === 'single' ? 50 : 57, TdMax: 220 } as Inputs, s = solve(inp);
  check(s.r.ok && s.limited && s.r.warn.includes('w.plim'), `${cyc}: optimum at the limit of ${inp.pMax} bar is named (${s.r.ok ? s.r.warn.join(', ') : s.r.err})`);
}
console.log(bad ? `${bad} FAILED` : 'all ok');
if (bad) process.exit(1);
