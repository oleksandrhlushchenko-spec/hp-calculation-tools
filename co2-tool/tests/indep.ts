// Calculation core against an independent CoolProp model (tools/ref_indep.py -> tests/indep.json), written apart
// from the application and from tools/ref.py: eight cycles (s1, s2, s2p, near-critical, subcritical, winter, IHXs,
// LP -> parallel) and the EER optimum of one of them.
import { readFileSync } from 'node:fs';
import { solve, optimum, DEFAULTS, type Inputs } from '../src/core/cycle';
const ref = JSON.parse(readFileSync('tests/indep.json', 'utf8'));
const base: Inputs = { ...DEFAULTS, gc1: 'off', gc2: 'off', gc3: 'off', gc4: 'on', ihxMode: 'off', ihx2Mode: 'off', scMin: 0, cLoss: 0,
  dpd: 0, dp1: 0, dp2: 0, dp3: 0, dp4: 0, dpxh: 0, dpxc: 0, dpe: 0, dpic: 0, dts: 0, dts2: 0, dtsMT: 0, dtsMT2: 0, icMode: 'air', icTa: 200, shHP: 0 };
const two = { Te: -30, SH: 5, TeMT: -8, SHMT: 5, Q0: 30, Q0MT: 100, eta: 0.65, eta2: 0.65, eta3: 0.65 };
const cases: Record<string, Partial<Inputs>> = {
  A_s1: { sys: 's1', Te: -5, SH: 5, pgc: 90, T3: 35, prec: 40, eta: 0.65, Q0: 100 },
  B_s2: { sys: 's2', ...two, pgc: 95, T3: 38, prec: 38 },
  C_s2p: { sys: 's2p', ...two, pgc: 85, T3: 33, prec: 36, lpTo: 'mt' },
  D_s2p_crit: { sys: 's2p', ...two, pgc: 75, T3: 30, prec: 36 },
  E_s2p_sub: { sys: 's2p', ...two, pgc: 70, T3: 27, prec: 36 },
  F_s2p_win: { sys: 's2p', ...two, Q0: 15, Q0MT: 25, pgc: 45, T3: 5, prec: 35 },
  G_s2p_ihx: { sys: 's2p', ...two, pgc: 90, T3: 35, prec: 38, ihxMode: 'on', eps: 0.3, ihx2Mode: 'on', eps2: 0.3, dpx2c: 0, dpx2h: 0 },
  H_s2p_lpp: { sys: 's2p', ...two, pgc: 90, T3: 35, prec: 38, lpTo: 'par' },
};
let fail = 0; const worst = { rel: 0, T: 0 };
for (const [k, c] of Object.entries(cases)) {
  const r = solve({ ...base, ...c } as Inputs), e = ref[k];
  if (!r.ok) { console.log('FAIL', k, r.err); fail++; continue; }
  const got: Record<string, number> = { x: r.x, m: r.m, W: r.W, EER: r.EER };
  for (const q of ['x', 'm', 'W', 'EER']) {
    const d = Math.abs(got[q] / e[q] - 1); worst.rel = Math.max(worst.rel, d);
    if (d > 1.5e-3) { console.log(`FAIL ${k} ${q}: ${got[q]} vs ${e[q]}`); fail++; }
  }
  const dT = Math.abs(r.pt['2'].T - e.T2); worst.T = Math.max(worst.T, dT);
  if (dT > 0.15) { console.log(`FAIL ${k} T2: ${r.pt['2'].T} vs ${e.T2}`); fail++; }
}
const o = optimum({ ...base, ...cases.C_s2p } as Inputs, 'EER');
if (!o || Math.abs(o.p - ref.optC.p) > 0.3 || Math.abs(o.EER / ref.optC.EER - 1) > 1.5e-3) { console.log('FAIL optimum', o, ref.optC); fail++; }
console.log(`independent reference: 8 cycles, worst ${(worst.rel * 100).toFixed(3)} % / T2 ${worst.T.toFixed(3)} K; optimum ${o?.p.toFixed(2)} vs ${ref.optC.p.toFixed(2)} bar`);
if (fail) { console.log(fail, 'failures'); process.exit(1); }
