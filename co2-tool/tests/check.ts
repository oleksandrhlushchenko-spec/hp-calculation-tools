// Calculation core against the CoolProp reference model (tests/ref.json from tools/ref.py), all system types.
// Every reference case uses only what the interface can set; switched-off gas coolers and heat exchangers included.
import { readFileSync } from 'node:fs';
import { solve, DEFAULTS, type Inputs } from '../src/core/cycle';
const ref = JSON.parse(readFileSync('tests/ref.json', 'utf8'));
const sw = (v: unknown) => (v === false ? 'off' : 'on') as 'on' | 'off';
const conv = (c: any): Inputs => ({ ...DEFAULTS, sys: c.sys ?? 's1', Te: c.Te, SH: c.SH, prec: c.prec, eta: c.eta, Q0: c.Q0, pgc: c.pgc, T3: c.T3, eps: c.eps,
  gc1: sw(c.gc1), gc2: sw(c.gc2), gc3: sw(c.gc3), gc4: sw(c.gc4), ihxMode: sw(c.ihx1), ihx2Mode: sw(c.ihx2), ihx3Mode: sw(c.ihx3),
  dpd: c.dpd ?? 0, dp1: c.dp1 ?? 0, dp2: c.dp2 ?? 0, dp3: c.dp3 ?? 0, dp4: c.dp4 ?? 0, dpxh: c.dpxh ?? 0, dpxc: c.dpxc ?? 0, dpe: c.dpe ?? 0,
  TeMT: c.TeMT ?? -5, SHMT: c.SHMT ?? 5, Q0MT: c.Q0MT ?? 0, eta2: c.eta2 ?? 0.65, wici: (c.wic ?? [20])[0], wico: (c.wic ?? [0, 35])[1], dic: (c.wic ?? [0, 0, 3])[2],
  dpic: c.dpic ?? 0, shHP: c.shHP ?? 10, icMode: 'water', eta3: c.eta3 ?? 0.65, eps2: c.eps2 ?? 0, dpx2h: c.dpx2h ?? 0, dpx2c: c.dpx2c ?? 0, lpTo: c.lpTo ?? 'mt',
  lt2Mode: c.lt2 ? 'on' : 'off', Te2: c.Te2 ?? -35, SH2: c.SH2 ?? 5, Q0LT2: c.Q0LT2 ?? 0, eps3: c.eps3 ?? 0, eta4: c.eta4 ?? 0.65,
  mt2Mode: c.mt2 ? 'on' : 'off', TeMT2: c.TeMT2 ?? -5, SHMT2: c.SHMT2 ?? 5, Q0MT2: c.Q0MT2 ?? 0, eta5: c.eta5 ?? 0.65,
  scMode: c.scOn ? 'on' : 'off', Tsc: c.Tsc ?? 15, dpsc: c.dpsc ?? 0, dts: c.dts ?? 0, dts2: c.dts2 ?? 0, dtsMT: c.dtsMT ?? 0, dtsMT2: c.dtsMT2 ?? 0,
  acMode: c.acOn ? 'on' : 'off', Qac: c.Qac ?? 0, aci: c.aci ?? 12, aco: c.aco ?? 7, dac: 3, dpac: c.dpac ?? 0,
  feed: c.feed ?? 'dx', feed2: c.feed2 ?? 'dx', feedMT: c.feedMT ?? 'dx', feedMT2: c.feedMT2 ?? 'dx', pn: c.pn ?? 2, pH: c.pH ?? 15, pEta: c.pEta ?? 0.5, pn2: c.pn2 ?? 2, pH2: c.pH2 ?? 15, pEta2: c.pEta2 ?? 0.5,
  pnMT: c.pnMT ?? 2, pHMT: c.pHMT ?? 15, pEtaMT: c.pEtaMT ?? 0.5, pnMT2: c.pnMT2 ?? 2, pHMT2: c.pHMT2 ?? 15, pEtaMT2: c.pEtaMT2 ?? 0.5,
  mscMode: c.mscOn ? 'on' : 'off', mscDT: c.mscDT ?? 5, mscSH: c.mscSH ?? 5, dpmh: c.dpmh ?? 0, dpmc: c.dpmc ?? 0, mainMT: !!c.mainMT,
  scMin: 0, cLoss: 0, w1i: c.w1[0], w1o: c.w1[1], d1: c.w1[2], w2i: c.w2[0], w2o: c.w2[1], d2: c.w2[2], w3i: c.w3[0], w3o: c.w3[1], d3: c.w3[2] });
const by: Record<string, number> = {}, cover: Record<string, number> = {}, rejBy: Record<string, number> = {};
const seen = (k: string) => { cover[k] = (cover[k] ?? 0) + 1; };
let npump = 0, wpump = 0, nnr = 0;
let nmsc = 0, nmscCut = 0; const wmsc = { m: 0, Q: 0, T: 0, SH: 0 };
let rej = 0, n = 0, fail = 0, nsh = 0, nlpp = 0, nair = 0, nac = 0, nlt2 = 0, nmt2 = 0, nsc = 0, nlast = 0, shMin = Infinity;
const worst = { EER: 0, Q0: 0, Qgc: 0, T2: 0, x: 0, Ta: 0, W: 0, Tx: 0, Qx: 0, ic: 0, Ti: 0, ex: 0, en: 0, Qair: 0, ac: 0, l2: 0, d3: 0 };
for (const { inp, res } of ref) {
  const r = solve(conv(inp));
  // infeasible points must be rejected: without GC-4 the water of the last GC hotter than CO2, AC water colder than
  // the boiling CO2, discharge colder than the set GC outlet, discharge beyond the property tables (a point may be
  // infeasible for several reasons: any of them is the right answer)
  const expect: string[] = [];
  if (res.d3 !== null && res.d3 < 0) expect.push('err.gclast');
  if (res.dac !== null && res.dac !== undefined && res.dac < 0) expect.push('err.acpinch');
  if (res.T2 <= inp.T3 + 0.1) expect.push('err.t3');
  if (res.h2 > 755e3) expect.push('err.pr');
  if (expect.length) { if (r.ok || !expect.some(e => String(r.err).startsWith(e))) { console.log('should be rejected:', expect.join(' / '), '- got', r.ok ? 'a solution' : r.err); fail++; } else { rej++; rejBy[String(r.err)] = (rejBy[String(r.err)] ?? 0) + 1; } continue; }
  if (!r.ok) { console.log('not solved:', inp.sys, r.err, JSON.stringify(inp).slice(0, 140)); fail++; continue; }
  n++; by[inp.sys] = (by[inp.sys] ?? 0) + 1;
  for (const k of ['gc1', 'gc2', 'gc3', 'gc4', 'ihx1', 'ihx2', 'ihx3']) if (inp[k] === false) seen(k + ' off');
  const rel = (a: number, b: number) => Math.abs(a / b - 1) * 100, relQ = (a: number, b: number) => Math.abs(a - b) / Math.max(1, res.Q0 + res.Q0MT + (res.Q0LT2 ?? 0) + (res.Q0MT2 ?? 0)) * 100;   // % of the whole cooling
  worst.EER = Math.max(worst.EER, rel(r.EER, res.EER)); worst.Q0 = Math.max(worst.Q0, relQ(r.Q0, res.Q0), relQ(r.Q0MT, res.Q0MT));
  worst.Qgc = Math.max(worst.Qgc, relQ(r.Qgc, res.Q1 + res.Q2 + res.Q3)); worst.T2 = Math.max(worst.T2, Math.abs(r.pt['2'].T - res.T2));
  worst.x = Math.max(worst.x, Math.abs(r.x - res.x)); worst.Ta = Math.max(worst.Ta, Math.abs(r.pt.a.T - res.Ta), Math.abs(r.pt.b.T - res.Tb), Math.abs(r.pt.c.T - res.Tc)); worst.Qair = Math.max(worst.Qair, relQ(r.Qair, res.Qair)); if (r.Qair > 1) nair++;
  worst.W = Math.max(worst.W, Math.abs(r.W1 - res.W1) / res.W * 100, Math.abs(r.W2 - res.W2) / res.W * 100, Math.abs(r.W3 - res.W3) / res.W * 100);
  worst.Qx = Math.max(worst.Qx, relQ(r.Qx, res.Qx), relQ(r.Qx2, res.Qx2), relQ(r.Qx3, res.Qx3));
  worst.Tx = Math.max(worst.Tx, Math.abs(r.pt.Lx.T - res.TLx), Math.abs(r.pt['3x'].T - res.T3x), r.ihx2 && r.x > 0 ? Math.abs(r.pt.Fx.T - res.TFx) : 0);
  // without GC-4: the smallest temperature difference of the last water GC
  if (res.d3 !== null) { nlast++; worst.d3 = Math.max(worst.d3, Math.abs(r.st[res.last].dT - res.d3)); }
  if (r.two) {
    worst.ic = Math.max(worst.ic, relQ(r.Qic, res.Qic));
    worst.Ti = Math.max(worst.Ti, Math.abs(r.pt.i1.T - res.Ti1), Math.abs(r.pt.i2.T - res.Ti2), Math.abs(r.pt.i3.T - res.Ti3), Math.abs(r.pt.ix.T - res.Tix));
    if (r.lpp) { nlpp++; worst.Ti = Math.max(worst.Ti, Math.abs(r.pt.pm.T - res.TPs), Math.abs(r.mP / res.mP - 1) * 100); }
    nsh++; const okSh = r.shHP >= (inp.shHP ?? 10) - 0.05 || r.warn.includes('warn.hpsh');
    if (!okSh) { console.log('HP suction superheat below the minimum without a warning', r.shHP); fail++; }
    shMin = Math.min(shMin, r.shHP - (inp.shHP ?? 10));
  }
  if (r.par && r.mP > 1e-9) worst.T2 = Math.max(worst.T2, Math.abs(r.pt.p2.T - res.TP2));
  if (r.lt2) { nlt2++; worst.l2 = Math.max(worst.l2, relQ(r.Q0LT2, res.Q0LT2), Math.abs(r.W4 - res.W4) / res.W * 100, Math.abs(r.pt.Ly.T - res.TLy), Math.abs(r.pt.b1.T - res.T1b), Math.abs(r.pt.b2.T - res.Tq2)); }
  if (r.mt2) { nmt2++; worst.l2 = Math.max(worst.l2, relQ(r.Q0MT2, res.Q0MT2), Math.abs(r.W5 - res.W5) / res.W * 100, Math.abs(r.pt.n2.T - res.Tq5)); }
  if (r.nr) nnr++;
  if (r.Wp > 0) { npump++; wpump = Math.max(wpump, Math.abs(r.Wp - res.Wp) / res.W * 100); }
  if (r.Qsc > 1) { nsc++; worst.l2 = Math.max(worst.l2, relQ(r.Qsc, res.Qsc)); }
  // MT-suction subcooler: cold-side flow, duty, liquid and gas temperatures, the superheat reached
  if (inp.mscOn) {
    if (r.msc.act !== res.msc_act) { console.log('subcooler working / idle differs', r.msc.act, res.msc_act); fail++; }
    else if (r.msc.act) {
      nmsc++; if (res.msc_SH < inp.mscSH - 0.05) nmscCut++;
      wmsc.m = Math.max(wmsc.m, Math.abs(r.msc.m - res.msc_m) / Math.max(1e-9, r.m) * 100); wmsc.Q = Math.max(wmsc.Q, relQ(r.msc.Q, res.msc_Q));
      wmsc.T = Math.max(wmsc.T, Math.abs(r.pt.k1.T - res.Tk1), Math.abs(r.pt.k3.T - res.Tk3)); wmsc.SH = Math.max(wmsc.SH, Math.abs(r.msc.SH - res.msc_SH));
    }
  }
  if (r.ac.on) { nac++; worst.ac = Math.max(worst.ac, Math.abs(r.pt.r.T - res.Tr), Math.abs(r.ac.dT - res.dac)); }
  worst.ex = Math.max(worst.ex, Math.abs((r.EDtot + r.Ecold + r.Ewat) / r.W - 1) * 100);
  worst.en = Math.max(worst.en, Math.abs((r.Q0tot + r.W - r.Qgc - r.Qair - r.Qic - r.Qsc) / (r.Qgc + r.Qair + r.Qic + r.Qsc)) * 100);
}
console.log(`${n} points solved (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')}), ${rej} infeasible points rejected (${Object.entries(rejBy).map(([k, v]) => `${k} ${v}`).join(', ')}), ${fail} failures`);
console.log(`switched off among the solved: ${Object.entries(cover).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`max deviation: EER ${worst.EER.toFixed(3)} %, Q0 ${worst.Q0.toFixed(3)} % of the whole cooling, heat to water ${worst.Qgc.toFixed(3)} % of Q0, compressor powers ${worst.W.toFixed(3)} %, T2 ${worst.T2.toFixed(3)} K, x ${worst.x.toFixed(4)}`);
console.log(`IHX duties ${worst.Qx.toFixed(3)} % of Q0, T after the IHXs ${worst.Tx.toFixed(3)} K, T between GCs ${worst.Ta.toFixed(3)} K, GC-4 (air) heat ${worst.Qair.toFixed(3)} % of Q0 (working in ${nair} points)`);
console.log(`without GC-4: ${nlast} points, approach of the last water GC ${worst.d3.toFixed(3)} K`);
console.log(`two-stage: ${nsh} points (LP -> parallel ${nlpp}), desuperheater heat ${worst.ic.toFixed(3)} % of Q0, interstage T ${worst.Ti.toFixed(3)} K, HP suction superheat margin ${shMin.toFixed(2)} K (negative only with the warning)`);
console.log(`AC exchanger: ${nac} points, receiver inlet T and water-CO2 approach ${worst.ac.toFixed(3)} K`);
console.log(`second lines: LT-2 ${nlt2} points, MT-2 ${nmt2} points, subcooler ${nsc} points, worst ${worst.l2.toFixed(3)} (% of Q0 / % of N / K)`);
console.log(`MT-suction subcooler: ${nmsc} points working (superheat cut in ${nmscCut}): cold flow ${wmsc.m.toFixed(3)} % of the GC flow, duty ${wmsc.Q.toFixed(3)} % of Q0, liquid / gas T ${wmsc.T.toFixed(3)} K, superheat ${wmsc.SH.toFixed(3)} K`);
console.log(`pumped lines: ${npump} points (no receiver ${nnr}), pump power ${wpump.toFixed(4)} % of N`);
console.log(`energy balance ${worst.en.toExponential(1)} %, exergy balance ${worst.ex.toExponential(1)} %`);
for (const k of ['gc1 off', 'gc2 off', 'gc3 off', 'gc4 off', 'ihx1 off', 'ihx2 off', 'ihx3 off']) if (!cover[k]) { console.log('not covered:', k); fail++; }
if (!nlast || rej < 5) { console.log('the reference lacks cases without GC-4 or infeasible cases'); fail++; }
if (nmsc < 20 || !nmscCut) { console.log('the reference lacks working subcoolers or cut superheats'); fail++; }
if (!npump || !nnr) { console.log('the reference lacks pumped lines or systems without a receiver'); fail++; }
if (fail || wpump > 0.3 || worst.EER > 0.3 || worst.Q0 > 0.3 || worst.T2 > 0.3 || worst.d3 > 0.3 || wmsc.m > 0.3 || wmsc.Q > 0.3 || wmsc.T > 0.05 || wmsc.SH > 0.05 || worst.ex > 0.01 || worst.en > 1e-6) process.exit(1);
