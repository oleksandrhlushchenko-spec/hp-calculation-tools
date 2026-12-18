// Physics of the model checked independently of the reference model: random operating points within what the
// interface can set must satisfy the conservation laws and the second law, whatever the solution steps are.
//  - the set capacities are met, mass is conserved at the discharge header;
//  - energy: the whole unit, the receiver, every internal heat exchanger, the AC exchanger, every water circuit;
//  - second law: no temperature cross in a heat exchanger, the set approaches are kept, no component creates exergy
//    (the points are generated with T3, the subcooler outlet and the heated water not below the ambient T0 and the
//    evaporation below it);
//  - the exergy balance closes; the pipe table is consistent with the flows.
import { solve, DEFAULTS, type Inputs, type Result, type PtId , optBoth, recLimits } from '../src/core/cycle';
import { hWater } from '../src/core/props';
import { pipeRows, PIPE_DEFAULT, P_ATM } from '../src/ui/pipes';

let seed = 20261124;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const U = (a: number, b: number) => a + rnd() * (b - a);
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
const sw = (p: number) => (rnd() < p ? 'on' : 'off') as 'on' | 'off';

function gen(): Inputs {
  const sys = pick(['s1', 's1p', 's2', 's2p'] as const), two = sys[1] === '2';
  const i: Inputs = { ...DEFAULTS, sys }, Te = two ? U(-42, -18) : U(-40, 5), T0 = U(8, 35);
  Object.assign(i, { Te, T0, SH: pick([0, U(1, 15)]), Q0: U(5, 400), dts: pick([0, U(0, 2)]), eta: U(0.5, 0.8), eta2: U(0.5, 0.8), eta3: U(0.5, 0.8), eta4: U(0.5, 0.8), eta5: U(0.5, 0.8),
    pgc: U(55, 130), T3: T0 + U(0, 12), eps: U(0, 0.9), eps2: U(0, 0.9), eps3: U(0, 0.9),
    TeMT: U(-12, 5), SHMT: pick([0, U(0, 12)]), Q0MT: pick([0, U(5, 500)]), dtsMT: pick([0, U(0, 2)]),
    TeMT2: U(-12, 5), SHMT2: U(0, 12), Q0MT2: pick([0, U(5, 300)]), dtsMT2: pick([0, U(0, 2)]),
    Te2: Te - U(0.6, 10), SH2: U(0, 12), Q0LT2: pick([0, U(5, 200)]), dts2: pick([0, U(0, 2)]),
    shHP: pick([10, U(0, 20)]), Qac: pick([0, U(5, 200)]), aci: U(8, 20), dpsc: U(0, 1), prec: U(28, 55), dic: U(1, 6) });
  i.Tsc = i.T0 + U(0, i.T3 - i.T0); i.aco = Math.max(0, i.aci - U(3, 7));
  // heated water not colder than the ambient, so that its exergy grows
  for (const n of [1, 2, 3] as const) { const a = Math.max(T0, U(10, 75)); (i as any)['w' + n + 'i'] = a; (i as any)['w' + n + 'o'] = a + U(4, 20); (i as any)['d' + n] = U(1, 6); }
  i.wici = Math.max(T0, U(10, 30)); i.wico = i.wici + U(3, 25); i.icMode = pick(['air', 'water'] as const); i.icTa = T0 + U(3, 25);
  for (const k of ['dpd', 'dpic', 'dp1', 'dp2', 'dp3', 'dp4', 'dpac', 'dpx2h', 'dpx2c', 'dpxh', 'dpxc', 'dpe'] as const) i[k] = rnd() < 0.5 ? 0 : U(0, 1.5);
  i.cLoss = rnd() < 0.5 ? 0 : U(0, 0.15); i.scMin = rnd() < 0.5 ? 0 : U(0, 5);
  // the winter bypass of LP -> parallel: the LP stage discharging at the receiver pressure into the MT suction
  i._lpRec = i.sys === 's2' && rnd() < 0.3;
  // LT booster without MT evaporators; single stage on MT evaporators
  i.noMT = (i.sys === 's2' || i.sys === 's2p') && rnd() < 0.2; i.mainMT = rnd() < 0.5;
  i.gc1 = sw(0.8); i.gc2 = sw(0.8); i.gc3 = sw(0.8); i.gc4 = sw(0.8); i.ihxMode = sw(0.8); i.ihx2Mode = sw(0.8); i.ihx3Mode = sw(0.8);
  i.scMode = sw(0.25); i.acMode = sw(0.3); i.lt2Mode = sw(0.4); i.mt2Mode = sw(0.4); i.lpTo = pick(['mt', 'par'] as const);
  i.injMode = sw(0.4); i.injT2 = U(70, 160); i.injSH = U(10, 25);
  // pumped lines (circulation receivers), each line on its own; sometimes every line (no receiver without a parallel compressor)
  const allp = rnd() < 0.15;
  for (const [f, n, H, e] of [['feed', 'pn', 'pH', 'pEta'], ['feed2', 'pn2', 'pH2', 'pEta2'], ['feedMT', 'pnMT', 'pHMT', 'pEtaMT'], ['feedMT2', 'pnMT2', 'pHMT2', 'pEtaMT2']])
    if (allp || rnd() < 0.35) Object.assign(i, { [f]: 'pump', [n]: U(1, 6), [H]: U(0, 40), [e]: U(0.2, 0.9) });
  // MT-suction subcooler (drawn last, so that the other inputs keep their random sequence)
  i.mscMode = sw(0.35); i.mscDT = U(0.5, 12); i.mscSH = pick([0, U(0, 25)]); i.dpmh = rnd() < 0.5 ? 0 : U(0, 1); i.dpmc = rnd() < 0.5 ? 0 : U(0, 1);
  return i;
}

const bad: Record<string, { n: number; ex: string }> = {};
const fail = (k: string, i: Inputs, info = '') => { (bad[k] ??= { n: 0, ex: `${info} ${JSON.stringify(i)}`.slice(0, 600) }).n++; };
const worst = { energy: 0, exergy: 0, parts: 0 };

function check(i: Inputs, r: Result): void {
  const P = r.pt, h = (id: PtId) => P[id].h, T = (id: PtId) => P[id].T;
  const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1e3, Math.abs(a), Math.abs(b));
  const part = (k: string, a: number, b: number) => { worst.parts = Math.max(worst.parts, Math.abs(a - b) / Math.max(1e3, Math.abs(b))); if (!near(a, b)) fail(k, i, `${a} vs ${b}`); };
  for (const id of r.ids) if (![P[id].p, P[id].T, P[id].h, P[id].s].every(isFinite)) fail('point is not a number: ' + id, i);
  for (const k of ['EER', 'COPh', 'W', 'Q0tot', 'm', 'EDtot', 'etaEx', 'T2max'] as const) if (!isFinite(r[k])) fail('result is not a number: ' + k, i);
  // set capacities, mass balance
  part('LT capacity', r.Q0, i.Q0 * 1e3);
  if (r.two) part('MT capacity', r.Q0MT, i.noMT ? 0 : i.Q0MT * 1e3);
  if (r.lt2) part('LT-2 capacity', r.Q0LT2, i.Q0LT2 * 1e3);
  if (r.mt2) part('MT-2 capacity', r.Q0MT2, i.Q0MT2 * 1e3);
  const mL = r.me + r.me2 + r.mMT1 + r.mMT2 + (r.inj?.m ?? 0) + r.msc.m;
  // liquid injection: converged flow, mixing at the HP suction, discharge target and the superheat limit
  if (r.two && r.inj.on) {
    if (Math.abs(r.inj.need - r.inj.m) > 1e-6 * Math.max(1, r.m)) fail('injection flow not converged', i, `${r.inj.need} vs ${r.inj.m}`);
    if (r.inj.m > 0) {
      part('HP suction mixing with the injection', r.mHP * h('i3'), (r.mHP - r.inj.m) * P.i3a.h + r.inj.m * h('j'));
      if (r.inj.sh < Math.max(10, i.injSH) - 0.05) fail('injection below the superheat limit', i, String(r.inj.sh));
      if (!r.inj.lim && Math.abs(r.inj.T2 - i.injT2) > 0.05) fail('injection misses the discharge target', i, `${r.inj.T2} vs ${i.injT2}`);
    } else if (!r.inj.lim && r.inj.T2 > i.injT2 + 0.05) fail('no injection above the discharge target', i, String(r.inj.T2));
  }
  part('liquid + flash gas = gas-cooler flow', mL + r.mf, r.m);
  part('compressor flows into the header = gas-cooler flow', r.mHP + (r.par ? r.mP : 0) + (r.lt2 && !r.two ? r.me2 : 0) + r.mMT2, r.m);
  // energy: the whole unit and its parts
  const out = r.Qgc + r.Qair + r.Qic + r.Qsc + r.Qloss, en = (r.Q0tot + r.W - out) / out;
  worst.energy = Math.max(worst.energy, Math.abs(en)); if (Math.abs(en) > 1e-9) fail('energy balance of the unit', i, String(en));
  if (r.x > 0) part('receiver', r.m * h('r'), r.mf * h('V') + mL * h('L'));
  const Lin: PtId = r.x > 0 ? 'L' : 'r', LinX: PtId = r.msc.on ? 'k1' : Lin;
  part('IHX-1', r.mLP * (h('1x') - h(r.sys === 's1' ? '7' : '6')), r.mLh * (h(LinX) - h('Lx')));
  // MT-suction subcooler: its exchanger, the throttling of its cold side, the mixing at the suction it feeds
  if (r.msc.on) {
    part('subcooler', (r.mLh + r.inj.m + r.msc.m) * (h(Lin) - h('k1')), r.msc.act ? r.msc.m * (h('k3') - h('k2')) : 0);
    part('subcooler duty', r.msc.Q, (r.mLh + r.inj.m + r.msc.m) * (h(Lin) - h('k1')));
    if (r.msc.act) {
      part('subcooler valve', h('k2'), h('k1'));
      if (!r.two) part('main suction mixing', r.pm['1']! * h('1'), r.mLP * h('ss') + r.msc.m * h('k3'));
      if (Math.abs(P.k3.p - (r.two ? r.pMT : r.pS)) > 1) fail('subcooler gas not at the suction pressure', i);
      if (r.msc.dT < i.mscDT - 0.05) fail('subcooler pinch below the set one', i, String(r.msc.dT));
      if (Math.abs(T('k1') - (r.msc.Te + i.mscDT)) > 0.02) fail('subcooler liquid not at the boiling + pinch', i, `${T('k1')} vs ${r.msc.Te + i.mscDT}`);
      if (r.msc.SH > i.mscSH + 0.05 || (r.msc.SH < i.mscSH - 0.05 && !r.warn.includes('warn.mscsh'))) fail('subcooler superheat', i, String(r.msc.SH));
      if (T('k3') > T(Lin) + 0.02 || T('k1') < T('k2') - 0.02) fail('temperature cross in the subcooler', i);
    } else if (!r.warn.includes('warn.mscidle')) fail('idle subcooler without a warning', i);
  }
  if (r.lt2) part('IHX LT-2', r.me2 * (h('b1x') - h('b6')), r.mLh * (h('Lx') - h('Ly')));
  if (r.ihx2 && r.x > 0) part('IHX-2', r.mFx * (h('Fx') - h('V')), r.m * (h(r.Qsc > 0 ? '3s' : '3') - h('3x')));
  if (r.ac.on) { part('AC exchanger, CO2', r.m * (h('r') - h('r0')), r.Qac); part('AC exchanger, water', r.ac.mw * (hWater(i.aci) - hWater(i.aco)), r.Qac); }
  const W3w = [[i.w1i, i.w1o], [i.w2i, i.w2o], [i.w3i, i.w3o]];
  r.st.forEach((S, k) => part('GC-' + (k + 1) + ' water', S.mw * (hWater(W3w[k][1]) - hWater(W3w[k][0])), S.Q));
  part('gas coolers, CO2', r.m * (h('2') - h('3')), r.Qgc + r.Qair);
  if (r.two && !r.ic.air) part('desuperheater water', r.ic.mw * (hWater(i.wico) - hWater(i.wici)), r.Qic);
  // air-cooled desuperheater: the gas leaves at the set temperature unless the superheat / inlet limit it, never colder
  if (r.two && r.ic.air && r.ic.on && r.ic.Tout < i.icTa - 0.05 && r.ic.Tout < r.ic.Tin - 0.05 && !(r.shHP <= i.shHP + 0.05)) fail('air desuperheater below its gas outlet temperature', i, `${r.ic.Tout} < ${i.icTa}`);
  // the receiver splits its inlet into liquid and flash gas; the GC flow is the whole flow
  if (r.x > 0 && !r.nr) part('receiver flows', r.pm.r!, r.pm.L! + r.pm.V!);
  part('gas cooler flow', r.pm['2']!, r.m);
  part('power = sum of the compressors and the pumps', r.W1 + r.W2 + r.W3 + r.W4 + r.W5 + r.Wp, r.W);
  // pumped lines: circulation receiver (feed and wet return in, gas and liquid out), evaporator, pump
  ([[r.me, '6', '5', r.Q0], [r.me2, 'b6', 'b5', r.Q0LT2], [r.mMT1, 'm6', 'm5', r.Q0MT], [r.mMT2, 'n6', 'n5', r.Q0MT2]] as [number, PtId, PtId, number][]).forEach(([ml, g, f, Q], k) => {
    const q = r.pu[k]; if (!q) return;
    const c = 'uvyz'[k], l = (c + '1') as PtId, pp = (c + '2') as PtId, o = (c + '3') as PtId;
    part('circulation receiver ' + (k + 1), ml * h(f) + q.mc * h(o), ml * h(g) + q.mc * h(l));
    part('pumped evaporator ' + (k + 1), q.mc * (h(o) - h(pp)), Q);
    part('pump ' + (k + 1), q.mc * (h(pp) - h(l)), q.W);
    if (Math.abs(1 / ((h(o) - h(l)) / (P[g].h - h(l))) - q.n) > 1e-6 * q.n) fail('circulation ratio ' + (k + 1), i);
  });
  // second law
  if (r.ihx1 && r.Qx > 1 && (T('1x') > T(LinX) + 0.02 || T('Lx') < T(r.sys === 's1' ? '7' : '6') - 0.02)) fail('temperature cross in IHX-1', i);
  if (r.lt2 && r.Qx3 > 1 && (T('b1x') > T('Lx') + 0.02 || T('Ly') < T('b6') - 0.02)) fail('temperature cross in IHX LT-2', i);
  if (r.ihx2 && r.Qx2 > 1 && r.x > 0 && (T('Fx') > T(r.Qsc > 0 ? '3s' : '3') + 0.02 || T('3x') < T(r.par ? 'V' : 'F') - 0.02)) fail('temperature cross in IHX-2', i);
  r.st.forEach((S, k) => { if (S.on && !S.last && S.dT < [i.d1, i.d2, i.d3][k] - 0.05) fail('approach of GC-' + (k + 1) + ' below the set one', i, String(S.dT)); if (S.on && S.dT < -0.01) fail('temperature cross in GC-' + (k + 1), i, String(S.dT)); });
  if (r.two && r.ic.on && !r.ic.air && r.ic.dT < i.dic - 0.05) fail('approach of the desuperheater below the set one', i, String(r.ic.dT));
  if (r.ac.on && r.Qac > 1 && r.ac.dT < 0) fail('temperature cross in the AC exchanger', i);
  // tolerance: property-table entropy near the saturated liquid gives up to ~2.5e-4 of N in a throttle
  for (const k of r.edKeys) if (r.ED[k] < -Math.max(1, 3e-4 * r.W)) fail('exergy created in ' + k, i, `${r.ED[k].toFixed(1)} W of ${r.W.toFixed(0)} W`);
  const ex = (r.EDtot + r.Ecold + r.Ewat) / r.W - 1;
  worst.exergy = Math.max(worst.exergy, Math.abs(ex)); if (Math.abs(ex) > 1e-9) fail('exergy balance', i, String(ex));
  if (!(r.etaEx > 0 && r.etaEx < 1)) fail('exergy efficiency outside 0..1', i, String(r.etaEx));
  // a compressor without a flow takes no part in the discharge temperature
  if (r.par && r.mP < 1e-9 && r.T2max === T('p2') && r.T2max !== T('c2')) fail('idle parallel compressor sets T2max', i);
  // pipes
  const rows = pipeRows(r, JSON.parse(JSON.stringify(PIPE_DEFAULT)));
  for (const q of rows) {
    if (![q.v, q.dp, q.di, q.Re, q.pall].every(isFinite)) fail('pipe row is not a number: ' + q.key, i);
    if (q.pover !== q.p / 1e5 - P_ATM > 0.9 * q.ps + 1e-6) fail("pressure-above-0.9-PS flag (gauge)", i, q.key);
  }
  const liq = rows.find(q => q.key === 'liq');
  if (liq) part('receiver liquid line carries all the liquid (without a receiver: the liquid through the IHXs)', liq.m, r.nr ? r.mLh : mL);
  const scv = rows.find(q => q.key === 'msv');
  if (r.msc.act && !(scv && near(scv.m, r.msc.m))) fail('subcooler gas line missing or with a wrong flow', i);
  for (const mat of ['steel', 'ss'] as const) for (const q of pipeRows(r, { ...JSON.parse(JSON.stringify(PIPE_DEFAULT)), mat, ps: { lt: 60, mt: 90, rec: 120, hp: 140 } })) if (![q.v, q.dp, q.di].every(isFinite)) fail(`pipe row (${mat}) is not a number: ${q.key}`, i);
}

const N = 9000; let ok = 0, nnr = 0, nsc = 0, nsci = 0; const by: Record<string, number> = {};
for (let n = 0; n < N; n++) {
  const i = gen();
  let r: Result;
  try { r = solve(i); } catch (e) { fail('exception in solve', i, String(e)); continue; }
  if (!r.ok) continue;
  ok++; by[i.sys] = (by[i.sys] ?? 0) + 1; if (r.nr) nnr++; if (r.msc.act) nsc++; else if (r.msc.on) nsci++;
  if (r.msc.on && r.pu.some(q => q)) fail('MT-suction subcooler with a pumped line', i);
  try { check(i, r); } catch (e) { fail('exception in the checks', i, String(e)); }
}
console.log(`no receiver: ${nnr} points; MT-suction subcooler working in ${nsc} points, idle in ${nsci}`);
console.log(`invariants: ${ok} operating points solved of ${N} random inputs (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')})`);
console.log(`worst: energy balance of the unit ${worst.energy.toExponential(1)}, balances of the parts ${worst.parts.toExponential(1)}, exergy balance ${worst.exergy.toExponential(1)}`);
const keys = Object.keys(bad);
for (const k of keys) console.log(`FAILED ${bad[k].n}x: ${k}\n    ${bad[k].ex}`);
if (!keys.length) console.log('all the conservation and second-law checks hold');
// receiver optimum: within its limits and not worse than the set receiver pressure (EER and total COP)
{
  let nr = 0, worse = 0;
  for (const sys of ['s1p', 's2', 's2p'] as const) for (const T3 of [25, 32, 38]) for (const by of ['EER', 'COPt'] as const) {
    const i = { ...DEFAULTS, sys, T3, Q0: 30, Q0MT: 100, recMode: 'opt' as const };
    const o = optBoth(i, by, false, true), r0 = solve(i); if (!o || !r0.ok) continue;
    nr++; const [lo, hi] = recLimits(i);
    if (o.r < lo - 1e-6 || o.r > hi + 1e-6) { console.log('receiver optimum outside its limits', sys, T3, by, o.r, lo, hi); worse++; }
    if ((by === 'EER' ? o.EER : o.COPt) < r0[by] - 1e-9 && i.prec >= lo && i.prec <= hi) { console.log('receiver optimum worse than the set pressure', sys, T3, by); worse++; }
  }
  console.log(`receiver optimum: ${nr} cases, ${worse} problems`);
  if (worse) process.exit(1);
}
if (keys.length || ok < 2000) process.exit(1);
