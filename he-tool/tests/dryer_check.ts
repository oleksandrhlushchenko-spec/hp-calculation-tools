// Checks of the air dryer: refrigerant circuit closes (Q1 + P = Q2 + Qout, liquid line, flows), water taken = air
// moisture change, heater-by-air hits its target, errors
import { loadCP } from './node_cp';
import { solveDryer, type DryerInput } from '../src/core/dryer';
import { getFluid } from '../src/core/fluid';
import { PAIR } from '../src/core/cp';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const g = (Nr: number, Nc: number) => ({ Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 16, Nr, L: 0.6, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc });
const base: DryerInput = { mode: 'ref', air: { t: 27, rh: 0.6, V: 1000 }, g1: g(3, 4), g2: g(2, 4), arrangement: 'counter', nseg: 6,
  ref: { fluid: { name: 'Propane' }, te: 5, sh: 5, sc: 3, eta: 0.65, phi: 0.6 } };

const r = solveDryer(base);
if (!r.ok || !r.cyc || !r.c1 || !r.c2) { console.log('FAIL ref dryer', r.err); process.exit(1); }
const c = r.cyc;
ok('energy balance Q1 + P = Q2 + Qout', Math.abs(r.Q1 + c.P - r.Q2 - c.Qout) < 0.003 * (r.Q1 + c.P), `${((r.Q1 + c.P) / 1e3).toFixed(3)} vs ${((r.Q2 + c.Qout) / 1e3).toFixed(3)} kW`);
ok('air condenser takes φ of the flow', Math.abs(r.c2.m - 0.6 * c.m) < 0.005 * c.m, `${(r.c2.m * 3600).toFixed(1)} of ${(c.m * 3600).toFixed(1)} kg/h`);
ok('liquid line: evaporator inlet = condenser outlet', Math.abs(r.c1.ref.hIn - r.c2.ref.hOut) < 500, `${(r.c1.ref.hIn / 1e3).toFixed(2)} vs ${(r.c2.ref.hOut / 1e3).toFixed(2)} kJ/kg`);
const ma = r.c1.air.mDry;
ok('water = air moisture change', Math.abs(r.water - ma * (r.pts[0].w - r.pts[1].w) * 3600) < 0.005 * r.water && Math.abs(r.pts[2].w - r.pts[1].w) < 1e-9, `${r.water.toFixed(3)} kg/h`);
ok('reheat: air leaves warmer and drier than it came', r.pts[2].t > r.pts[0].t && r.pts[2].rh < r.pts[0].rh && r.pts[1].rh > 0.9, r.pts.map(p => `${p.t.toFixed(1)}/${(p.rh * 100).toFixed(0)}%`).join(' → '));
ok('condensing t in a sane band, COP = Q1/P', c.tc > 40 && c.tc < 55 && Math.abs(c.COP - r.Q1 / c.P) < 1e-9 && !r.warn.includes('w.dry.bal'), `tc ${c.tc.toFixed(2)}, COP ${c.COP.toFixed(2)}, SMER ${c.SMER.toFixed(2)}`);

const r1 = solveDryer({ ...base, ref: { ...base.ref!, phi: 1 } });
ok('small air condenser, all heat to air: honest error', !r1.ok && /^err\.dry\.tc:/.test(r1.err ?? ''), String(r1.err));
const rt = solveDryer({ ...base, ref: { ...base.ref!, te: 28 } });
ok('te above the air: error', !rt.ok && rt.err === 'err.dry.te', String(rt.err));

const water: DryerInput = { mode: 'water', air: { t: 27, rh: 0.6, V: 1000 }, g1: g(4, 4), g2: g(2, 4), arrangement: 'counter', nseg: 6,
  water: { cool: { fluid: { name: 'Water' }, pIn: 3e5, tIn: 7, m: 0.25 }, heat: { fluid: { name: 'Water' }, pIn: 3e5, tIn: 45, by: 'air', m: 0.1, tAir: 25 } } };
const w = solveDryer(water);
ok('heater flow found for the outlet air t', w.ok && Math.abs(w.pts[2].t - 25) < 0.05 && w.heat!.m > 0, `${w.pts[2].t.toFixed(2)} °C at ${(w.heat!.m * 3600).toFixed(0)} kg/h`);
ok('cooler/heater balance on the air side', w.ok && Math.abs(w.Q2 - w.c2!.air.mDry * (w.c2!.air.hOut - w.c2!.air.hIn)) < 0.01 * w.Q2, `${(w.Q2 / 1e3).toFixed(2)} kW`);
const wl = solveDryer({ ...water, water: { ...water.water!, heat: { ...water.water!.heat, tAir: 10 } } });
ok('heater target below the cooled air: error', !wl.ok && /^err\.dry\.tlow/.test(wl.err ?? ''), String(wl.err));
const wh = solveDryer({ ...water, water: { ...water.water!, heat: { ...water.water!.heat, tAir: 50 } } });
ok('heater target above its liquid: error', !wh.ok && /^err\.dry\.thigh/.test(wh.err ?? ''), String(wh.err));

const wc = solveDryer({ ...water, water: { ...water.water!, cool: { ...water.water!.cool, tIn: 30 } } });
ok('cooler liquid warmer than the air: error', !wc.ok && /^err\.dry\.cwarm/.test(wc.err ?? ''), String(wc.err));
const wk = solveDryer({ ...water, water: { ...water.water!, heat: { ...water.water!.heat, tIn: 10, by: 'm' } } });
ok('heater liquid colder than the cooled air: error', !wk.ok && /^err\.dry\.hcold/.test(wk.err ?? ''), String(wk.err));
const r7 = solveDryer({ ...base, ref: { ...base.ref!, fluid: { name: 'R32&R125&R134a', mix: { ids: ['R32', 'R125', 'R134a'], w: [0.23, 0.25, 0.52] } } } });
ok('R407C (glide) solves', r7.ok && r7.cyc!.tc > 35 && r7.cyc!.tc < 60, r7.ok ? `tc ${r7.cyc!.tc.toFixed(2)}` : String(r7.err));

const gc: DryerInput = { ...base, ref: { ...base.ref!, fluid: { name: 'CarbonDioxide' }, hx: 'gc', pgc: 100e5, tgIn: 85 } };
const r9 = solveDryer(gc), C9 = r9.cyc;
const hG = (() => { const A = getFluid({ name: 'CarbonDioxide' }).A; A.update(PAIR.PT, 100e5, 85 + 273.15); return A.hmass(); })();
ok('CO2 gas cooler, gas given: loop closes (m(h_in − h_out) = Q2 + Qout, GC outlet = evaporator inlet, flows), no COP', r9.ok && !!C9 && C9.tGc! > r9.pts[1].t && Math.abs(C9.m * (hG - r9.c2!.ref.hOut) - r9.Q2 - C9.Qout) < 0.003 * r9.Q2
  && Math.abs(r9.c1!.ref.hIn - r9.c2!.ref.hOut) < 1e-3 * (r9.c1!.ref.hIn) && Math.abs(r9.c2!.m - 0.6 * C9.m) < 1e-6 * C9.m && !r9.warn.includes('w.dry.bal') && !Number.isFinite(C9.COP) && Math.abs(r9.c2!.ref.tIn - 85) < 0.01,
  r9.ok ? `tGc ${C9!.tGc!.toFixed(2)} °C, Qout ${(C9!.Qout / 1e3).toFixed(2)} kW, m ${(C9!.m * 3600).toFixed(1)} kg/h` : String(r9.err));
const rh = solveDryer({ ...gc, ref: { ...gc.ref!, tgIn: 110 } });
ok('hotter gas: more heat to the air', rh.ok && r9.ok && rh.Q2 > r9.Q2 && rh.pts[2].t > r9.pts[2].t, rh.ok ? `${(r9.Q2 / 1e3).toFixed(2)} -> ${(rh.Q2 / 1e3).toFixed(2)} kW` : String(rh.err));
const rti = solveDryer({ ...gc, ref: { ...gc.ref!, tgIn: 20 } });
ok('gas colder than the air: error', !rti.ok && /^err\.dry\.tgin/.test(rti.err ?? ''), String(rti.err));
const rg1 = solveDryer({ ...gc, ref: { ...gc.ref!, pgc: 90e5, tgIn: 95 } });
ok('90 bar, gas 95 °C: gas cooler outlet runs away, no balance, honest error', !rg1.ok && rg1.err === 'err.dry.gchot', String(rg1.err));
const rg2 = solveDryer({ ...gc, ref: { ...gc.ref!, pgc: 60e5 } });
ok('gas cooler below the critical pressure: error', !rg2.ok && /^err\.dry\.gcp/.test(rg2.err ?? ''), String(rg2.err));

if (fails) { console.log(fails + ' dryer check(s) failed'); process.exit(1); }
console.log('dryer checks passed');
