// Checks of the small-tube correlations (about 5 mm): air side of louver, slit and wavy fins, micro-fin tubes; the points
// are printed in the sources themselves. The coils of the energy balances are invented.
import { loadCP } from './node_cp';
import { solveCoil, type CoilInput } from '../src/core/coil';
import { areas, geomErrors, type CoilGeom } from '../src/core/geom';
import { umdCell, umdJF, herrNuCf, smallJF, smallMisfit, CORR } from '../src/core/airsmall';
import { jf } from '../src/core/airside';
import { dpdzDiani, hCavMicro, hCondMicro, microRange, type MicroTube } from '../src/core/refside';
import { microGeom } from '../src/core/shellGeom';
import type { Sat } from '../src/core/fluid';

await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const span = (r: number[]) => `${Math.min(...r).toFixed(3)}…${Math.max(...r).toFixed(3)}`;
const within = (r: number[], lo: number, hi = 1 / lo) => r.every(v => v >= lo && v <= hi);
const K = { kFin: 210, kTube: 390, Nc: 4, L: 0.5, Nt: 24, tw: 0.25e-3 };

// ---- louver and slit fins: Nasuta (2017), sample coils (Tables 9, 10), h of the uncorrected correlation (App. D, E) and
// Δp of the correlation (App. F, G) against Re on the collar. Air of the tests: 1.22 kg/m³, 1.79e-5 Pa·s
const RHO = 1.22, MU = 1.79e-5, CP = 1006, KA = 0.0253, PR = CP * MU / KA;
const lv = (Pl: number, Pt: number, Nr: number, fpi: number, tf: number, Lp: number, Nl: number): CoilGeom => ({ ...K, Do: 5.2e-3, Pl: Pl / 1e3, Pt: Pt / 1e3, Nr, Fp: 0.0254 / fpi, tf: tf / 1e3, fin: 'louver', Lp: Lp / 1e3, Lh: 0.8e-3, Nl });
const sl = (Pl: number, Pt: number, Nr: number, fpi: number, tf: number, Sh: number): CoilGeom => ({ ...K, Do: 5.2e-3, Pl: Pl / 1e3, Pt: Pt / 1e3, Nr, Fp: 0.0254 / fpi, tf: tf / 1e3, fin: 'slit', Sh: Sh / 1e3, Ns: 5 });
type Pub = { g: CoilGeom; h: [number, number][]; dp: [number, number][] };
const LV: Pub[] = [
  { g: lv(16.5, 19.05, 1, 15.1, 0.1, 1.67, 6), h: [[1313.495, 141.679], [2035.89, 171.149]], dp: [[1313.5, 20.457], [2035.89, 42.842]] },
  { g: lv(16.5, 19.05, 2, 15.1, 0.1, 1.67, 6), h: [[1306, 135.8], [2036, 161.3]], dp: [] },
  { g: lv(16.5, 19.05, 1, 20.1, 0.1, 1.67, 6), h: [[1344, 149.8], [2075, 177.0]], dp: [[1344, 27.706]] },
  { g: lv(10.9, 21, 1, 19.1, 0.095, 1.3, 4), h: [[547, 112.2], [1289, 156.6], [1995, 192.0]], dp: [[1289, 19.229]] },
];
const SL: Pub[] = [
  { g: sl(11.6, 19.5, 2, 23.2, 0.105, 0.7), h: [[527.84, 136.65], [1265.69, 195.52], [1954.11, 222.67]], dp: [[1303.16, 67.539], [2017.06, 128.346]] },
  { g: sl(13.86, 16, 1, 22, 0.098, 0.5), h: [[571.37, 137.21], [1392.69, 183.21], [2165.74, 202.09]], dp: [[1390, 31.967]] },
  { g: sl(13.86, 16, 2, 22, 0.098, 0.5), h: [[1349.8, 182.52], [2078.2, 206.07]], dp: [[1394, 61.344]] },
];
for (const [kind, S] of [['louver', LV], ['slit', SL]] as const) {
  const rh: number[] = [], rd: number[] = [], th: number[] = [], td: number[] = [];
  for (const { g, h, dp } of S) {
    const u = umdCell(g), a = areas(g), G = (Re: number) => Re * MU / u.Dc;
    for (const [Re, v] of h) {
      const y = umdJF(kind, Re, g).j * G(Re) * CP / PR ** (2 / 3); rh.push(y / v);
      // the same through the definitions of the coil model: Re on its own section, factor of the tests taken off
      const Rt = Re * u.sigma / a.sigma; th.push(smallJF(Rt, g, a).j * Rt * MU / a.Dc * CP / PR ** (2 / 3) / CORR[kind].h / y);
    }
    for (const [Re, v] of dp) {
      const y = umdJF(kind, Re, g).f * u.A / u.Am * G(Re) ** 2 / (2 * RHO); rd.push(y / v);
      const Rt = Re * u.sigma / a.sigma; td.push(smallJF(Rt, g, a).f * a.Ao / a.Ac * (Rt * MU / a.Dc) ** 2 / (2 * RHO) / CORR[kind].dp / y);
    }
  }
  ok(`${kind}: h of the printed points, ±4 %`, within(rh, 0.96), `ours / printed ${span(rh)} (${rh.length} points)`);
  ok(`${kind}: Δp of the printed points, ±10 % (air density of the tests not given)`, within(rd, 0.9), `ours / printed ${span(rd)} (${rd.length} points)`);
  ok(`${kind}: definitions of the coil model give the same h and Δp`, within([...th, ...td], 0.9999), `${span([...th, ...td])}`);
}

// ---- herringbone: Fernandes Bacellar (2016), Tables 50 and 51: Do, Pl/Do, Pt/Do, N, Fp, tf, tan, σ, Dh, depth (mm), u, Δp, h, Nu
const WV: number[][] = [
  [5, 2.54, 2.94, 2, 1.938, 0.096, 0.089, 0.627, 2.49, 25.45, 2, 11.981, 89.305, 7.762], [5, 2.45, 2.83, 3, 1.158, 0.062, 0.103, 0.612, 1.5, 36.72, 3, 56.105, 117.64, 5.772],
  [5, 3.37, 3.89, 3, 1.783, 0.098, 0.161, 0.702, 2.52, 50.49, 3, 34.51, 99.55, 7.666], [5, 1.98, 2.29, 4, 1.342, 0.094, 0.23, 0.523, 1.5, 39.58, 5, 250.23, 187.39, 9.974],
  [5, 2.72, 4, 2, 1.028, 0.068, 0.088, 0.701, 1.5, 27.2, 3, 29.056, 93.162, 5.447], [5, 3.94, 2.04, 2, 0.985, 0.054, 0.089, 0.482, 1.01, 39.41, 2, 30.678, 75.803, 2.97],
  [5, 3.61, 2.37, 4, 0.58, 0.057, 0.825, 0.521, 0.5, 72.26, 3, 404.03, 43.41, 0.853],
];
{
  const nu: number[] = [], h: number[] = [], dp: number[] = [];
  for (const [Do, pl, pt, Nr, Fp, tf, tan, sg, Dh, dep, u, pDp, pH, pNu] of WV) {
    const g: CoilGeom = { ...K, Do: Do / 1e3, Pl: pl * Do / 1e3, Pt: pt * Do / 1e3, Nr, Fp: Fp / 1e3, tf: tf / 1e3, fin: 'wavy', Pd: tan * 3e-3, Xf: 3e-3 }, a = areas(g);
    const rho = 1.177, mu = 1.86e-5, k = 2.57e-2, cp = 1005, uc = u / sg, r = herrNuCf(rho * uc * Do / 1e3 / mu, g);
    nu.push(r.Nu / pNu); dp.push(r.Cf * 0.5 * rho * uc * uc * 4 * dep / Dh / pDp);
    const Gt = rho * u / a.sigma, s = smallJF(Gt * a.Dc / mu, g, a);
    // h = Nu·k/Dh by the definition (eq. 89); the h column follows it for the designs with Pt/Pl other than 1.155 and
    // is higher by 1/ηo for the equilateral ones, so those are left out here
    if (Math.abs(pt / pl - 1.1547) > 0.01) h.push(s.j * Gt * cp / (cp * mu / k) ** (2 / 3) / pH);
  }
  ok('wavy: Nu of the printed designs, ±1 %', within(nu, 0.99), `ours / printed ${span(nu)} (${nu.length} designs)`);
  ok('wavy: h through the coil model, ±3 %', h.length === 3 && within(h, 0.97), `ours / printed ${span(h)} (${h.length} designs)`);
  ok('wavy: Δp above the printed tables by up to 25 % (known, stated in the methods)', within(dp, 0.98, 1.25), span(dp));
}

// ---- micro-fin tube: Donno (2021), Univ. of Padova: Ø5 mm, fin tip 4.28 mm, 54 fins 0.15 mm, helix 30°, R515B at 30 °C;
// largest friction gradients (Table 7.3) and mean α on the fin-tip area (Table 7.1), G on the fin-tip section
{
  const D = 4.28e-3, mf = { e: 0.15e-3, nf: 54, apex: 12, helix: 30 }, Di = D + 2 * mf.e, m = microGeom(Di, mf), kG = Math.PI * D * D / 4 / m.Aca;
  const t: MicroTube = { Di, Dh: m.Dh, Aca: m.Aca, ratio: m.aiL / (Math.PI * Di), mf };
  const s = { p: 5.75e5, rhol: 1163.9, rhov: 31.201, kl: 0.071575, mul: 181.3e-6, muv: 12.483e-6, cpl: 1384.6, sigma: 8.0946e-3, hl: 0, hv: 163e3 } as Sat, pc = 36.36e5;
  const dp = [[600, 0.8, 0.4], [400, 0.78, 0.18], [200, 0.75, 0.04]].map(([G, x, e]) => dpdzDiani(x, G * kG, t, s, pc) / 1e5 / e);
  ok('micro-fin Δp (Diani) against measurements in a 5 mm tube, ±12 %', within(dp, 0.88), `ours / measured ${span(dp)}`);
  const xs = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], mean = (f: (x: number, G: number) => number, G: number) => xs.reduce((a, x) => a + f(x, G * kG), 0) / xs.length * m.aiL / (Math.PI * D) / 1e3;
  const pts = [[600, 13.13], [400, 12.34], [200, 9.82], [150, 8.11], [100, 6.72], [75, 5.32]];
  const c = pts.map(([G, e]) => mean((x, g) => hCavMicro(x, g, 2, t, s), G) / e), n = pts.map(([G, e]) => mean((x, g) => hCondMicro(x, g, 2, { ...t, cond: 'nist' }, s, pc), G) / e);
  ok('micro-fin condensation (Cavallini 2009): below the measured α by up to 47 %, never above', within(c, 0.53, 1), `ours / measured ${span(c)} (NISTIR 6095: ${span(n)})`);
  ok('automatic choice under 6.9 mm: Cavallini', hCondMicro(0.5, 200, 2, t, s, pc) === hCavMicro(0.5, 200, 2, t, s), '');
  ok('range of the flow watched', microRange('c', 900 * kG, t, s, pc).length > 0 && !microRange('c', 300 * kG, t, s, pc).length, microRange('c', 900 * kG, t, s, pc).join(', '));
}

// ---- choice of the correlation and the range control, invented 5 mm coil
const g5: CoilGeom = { Do: 5e-3, tw: 0.2e-3, Pt: 19e-3, Pl: 12e-3, Nt: 16, Nr: 2, L: 0.7, Fp: 1.4e-3, tf: 0.1e-3, fin: 'louver', Lp: 1.4e-3, Lh: 0.9e-3, Nl: 4, kFin: 210, kTube: 390, Nc: 8 };
const mf = { e: 0.15e-3, nf: 45, apex: 30, helix: 18 };
const pick = (g: CoilGeom) => { const r = jf(700, g, areas(g)); return r.corr + (r.warn.length ? ':' + r.warn.join(',') : ''); };
const slit: CoilGeom = { ...g5, fin: 'slit', Ns: 4, Sh: 0.65e-3 }, wav: CoilGeom = { ...g5, fin: 'wavy', Pd: 0.8e-3, Xf: 3e-3 };
ok('auto: small-tube correlation, no range warning', [g5, slit, wav].every(g => pick(g) === 'small'), [g5, slit, wav].map(pick).join(' '));
ok('auto: Wang when the geometry misses the new data or the fin is plain', pick({ ...g5, Fp: 2.2e-3 }).startsWith('wang:') && smallMisfit({ ...g5, Fp: 2.2e-3 }).join() === 'Fp' && pick({ ...g5, fin: 'plain' }).startsWith('wang:'), pick({ ...g5, Fp: 2.2e-3 }));
ok('by hand: Wang on 5 mm, small-tube outside its range with a warning', pick({ ...g5, airCorr: 'wang' }).startsWith('wang:') && pick({ ...g5, Fp: 2.2e-3, airCorr: 'small' }) === 'small:s.Fp', pick({ ...g5, Fp: 2.2e-3, airCorr: 'small' }));
ok('slit fin above its tubes: warned', pick({ ...slit, Do: 9.52e-3, Pt: 25.4e-3, Pl: 22e-3 }).startsWith('small:s.Do'), pick({ ...slit, Do: 9.52e-3, Pt: 25.4e-3, Pl: 22e-3 }));
ok('invalid slits and micro-fins refused', geomErrors({ ...slit, Sh: 2e-3 }).includes('err.geom.slit') && geomErrors({ ...g5, inner: 'microfin', mf: { ...mf, e: 1e-3 } }).includes('err.st.mf'), '');

// ---- energy balances
const ev: CoilInput = { geom: { ...g5, inner: 'microfin', mf }, air: { t: 27, rh: 0.5, V: 1000 }, fluid: { name: 'R32' }, kind: 'evap', te: 8, tLiq: 35, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 5 };
const r410: CoilInput['fluid'] = { name: 'R32&R125', mix: { ids: ['R32', 'R125'], w: [0.5, 0.5] } } as CoilInput['fluid'];
const bal = (n: string, c: CoilInput, corr = 'small') => {
  const r = solveCoil(c); if (!r.ok) { ok(n, false, r.err ?? ''); return r; }
  const qr = r.m * (r.ref.hOut - r.ref.hIn), qa = r.air.mDry * (r.air.hIn - r.air.hOut);
  ok(n + ': refrigerant = air', Math.abs(qr - qa) < 0.003 * Math.abs(qr) && r.air.corr === corr, `${(qr / 1e3).toFixed(3)} / ${(qa / 1e3).toFixed(3)} kW, ho ${r.air.ho.toFixed(0)}, hi ${r.ref.hiMean.toFixed(0)}; ${r.warn.join(' ')}`);
  return r;
};
const e1 = bal('louver, R32 evaporator, micro-fin', ev), e0 = bal('the same, smooth tube', { ...ev, geom: g5 });
ok('no range warning on it', !e1.warn.some(w => w.startsWith('w.range') || w.startsWith('w.mf') || w.startsWith('w.air')), e1.warn.join(' '));
ok('micro-fins: more α inside, more duty, more Δp per flow', e1.ref.hiMean > 1.2 * e0.ref.hiMean && e1.Q > e0.Q && e1.ref.dp / e1.m ** 2 > e0.ref.dp / e0.m ** 2, `${(e1.Q / e0.Q).toFixed(3)} of the duty`);
bal('slit, R410A evaporator', { ...ev, fluid: r410, geom: { ...slit, inner: 'microfin', mf } });
bal('wavy, R32 evaporator', { ...ev, geom: { ...wav, inner: 'microfin', mf } });
const cd: CoilInput = { ...ev, kind: 'cond', tc: 45, tIn: 70, te: undefined, tLiq: undefined, air: { t: 33, rh: 0.4, V: 1500 }, target: { by: 'sc', v: 3 }, geom: { ...ev.geom, Nc: 4 } };
bal('louver, R32 condenser, micro-fin', cd); bal('slit, R410A condenser', { ...cd, fluid: r410, geom: { ...slit, inner: 'microfin', mf, Nc: 4 } });

// ---- tubes of 6.9 mm and more: results frozen before the small-tube correlations were added
const g = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc: 8 };
const g7 = { ...g, Do: 7e-3, tw: 0.27e-3, Pt: 21e-3, Pl: 12.7e-3, tf: 0.1e-3, Fp: 1.5e-3, Lp: 1.8e-3, Lh: 1.0e-3, Nr: 2 };
const o: CoilInput = { geom: g, air: { t: 27, rh: 0.5, V: 4000 }, fluid: { name: 'Propane' }, kind: 'evap', te: 5, tLiq: 40, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 4 };
/** Q W, flow kg/h, air Δp Pa, refrigerant Δp Pa, ho, mean hi */
const OLD: [string, CoilInput, number[]][] = [
  ['evap 3/8 louver R290', o, [32348.9995, 412.833761, 59.9641169, 45050.7929, 110.197286, 4142.5715]],
  ['evap 3/8 wavy R134a', { ...o, fluid: { name: 'R134a' }, geom: { ...g, fin: 'wavy', Pd: 1.18e-3, Xf: 3.18e-3 } }, [26587.7652, 639.535403, 49.7624109, 68003.7055, 86.2808543, 3702.54201]],
  ['evap 7 mm plain R32', { ...o, fluid: { name: 'R32' }, air: { t: 27, rh: 0.5, V: 2500 }, geom: { ...g7, fin: 'plain' } }, [14456.5071, 210.856298, 10.7742208, 17126.8302, 65.0575338, 4207.44376]],
  ['evap 7 mm louver R32', { ...o, fluid: { name: 'R32' }, air: { t: 27, rh: 0.5, V: 2500 }, geom: g7 }, [17408.523, 253.910204, 16.6781249, 23480.6985, 104.782373, 4822.48231]],
  ['cond 7 mm louver R32', { ...o, fluid: { name: 'R32' }, kind: 'cond', tc: 45, tIn: 75, air: { t: 32, rh: 0.4, V: 4000 }, target: { by: 'sc', v: 3 }, geom: { ...g7, Nc: 6 } }, [-9539.58417, 122.469801, 36.174668, 3492.72878, 135.379219, 2542.94021]],
  ['gas cooler 3/8 plain R744', { ...o, fluid: { name: 'CarbonDioxide' }, kind: 'gc', pIn: 90e5, tIn: 110, air: { t: 25, rh: 0.4, V: 5000 }, target: { by: 'm' }, m: 0.1, geom: { ...g, Nc: 6, fin: 'plain', Fp: 2.5e-3 } }, [-24052.2312, 360, 41.1306708, 3129.45948, 61.1738192, 2275.29788]],
  ['glycol 3/8 louver', { ...o, fluid: { name: 'MEG', incomp: true, frac: 0.3 }, kind: 'liq', pIn: 3e5, tIn: 7, target: { by: 'm' }, m: 0.4 }, [14409.4446, 1440, 60.9981267, 15873.8001, 110.582749, 888.962208]],
];
for (const [n, c, v] of OLD) {
  const r = solveCoil(c), y = [r.Q, r.m * 3600, r.air.dp, r.ref.dp, r.air.ho, r.ref.hiMean], d = Math.max(...y.map((q, i) => Math.abs(q / v[i] - 1)));
  ok(`unchanged: ${n}`, r.ok && r.air.corr === 'wang' && d < 1e-6, `largest difference ${d.toExponential(1)}`);
}
if (fails) { console.log(fails + ' small-tube check(s) failed'); process.exit(1); }
console.log('small-tube checks passed');
