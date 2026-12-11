// Checks of the air dryer: each coil on its own duty (evaporator for its superheat; condenser / gas cooler at its
// own flow), water taken = air moisture change, coil 2 sees the air leaving coil 1, heater-by-air hits its target,
// errors
import { loadCP } from './node_cp';
import { solveDryer, type DryerInput } from '../src/core/dryer';
import { solveCoil } from '../src/core/coil';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const g = (Nr: number, Nc: number) => ({ Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 16, Nr, L: 0.6, Fp: 2.1e-3, tf: 0.12e-3, fin: 'louver' as const, Lp: 2.4e-3, Lh: 1.4e-3, kFin: 210, kTube: 390, Nc });
const base: DryerInput = { mode: 'ref', air: { t: 27, rh: 0.6, V: 1000 }, g1: g(3, 4), g2: g(3, 4), arrangement: 'counter', nseg: 6,
  ref: { fluid: { name: 'Propane' }, te: 5, sh: 5, tLiq: 40, hx: 'cond', tc: 45, tgIn: 70, m2: 90 / 3600 } };

const r = solveDryer(base);
if (!r.ok || !r.cyc || !r.c1 || !r.c2) { console.log('FAIL ref dryer', r.err); process.exit(1); }
const c = r.cyc;
// the same coils alone: coil 1 on the inlet air, coil 2 on the air leaving coil 1
const e1 = solveCoil({ geom: base.g1, air: base.air, fluid: { name: 'Propane' }, kind: 'evap', te: 5, tLiq: 40, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 6 });
ok('coil 1 = the evaporator alone (te, SH, liquid t)', e1.ok && Math.abs(e1.Q - r.c1.Q) < 1e-6 * Math.abs(e1.Q) && Math.abs(r.c1.ref.sh - 5) < 0.05, `${(Math.abs(r.Q1) / 1e3).toFixed(3)} kW, ${(c.m * 3600).toFixed(1)} kg/h`);
ok('coil 2 at its own flow and tc; air from coil 1', Math.abs(c.m2 - 90 / 3600) < 1e-9 && Math.abs(r.c2.air.tIn - r.c1.air.tOut) < 1e-9 && Math.abs(r.c2.ref.tIn - 70) < 1e-6 && Number.isFinite(c.sc2), `Q2 ${(r.Q2 / 1e3).toFixed(2)} kW, out ${c.tOut2.toFixed(2)} °C, sc ${c.sc2.toFixed(2)} K`);
const ma = r.c1.air.mDry;
ok('water = air moisture change', Math.abs(r.water - ma * (r.pts[0].w - r.pts[2].w) * 3600) < 0.005 * r.water && Math.abs(r.pts[2].w - r.pts[1].w) < 1e-9, `${r.water.toFixed(3)} kg/h`);
ok('reheat: air leaves warmer and drier than it came', r.pts[2].t > r.pts[0].t && r.pts[2].rh < r.pts[0].rh && r.pts[1].rh > 0.9, r.pts.map(p => `${p.t.toFixed(1)}/${(p.rh * 100).toFixed(0)}%`).join(' → '));
const rb = solveDryer({ ...base, ref: { ...base.ref!, m2: 300 / 3600 } });
ok('more flow in coil 2: more heat, outlet two-phase reported', rb.ok && rb.Q2 > r.Q2 && Number.isFinite(rb.cyc!.x2) && rb.warn.some(w => w.startsWith('w.dry.x2')), rb.ok ? `${(rb.Q2 / 1e3).toFixed(2)} kW, x ${rb.cyc!.x2.toFixed(3)}` : String(rb.err));
const rt = solveDryer({ ...base, ref: { ...base.ref!, te: 28 } });
ok('te above the air: error', !rt.ok && rt.err === 'err.dry.te', String(rt.err));
const rg = solveDryer({ ...base, ref: { ...base.ref!, fluid: { name: 'CarbonDioxide' }, tLiq: 20, hx: 'gc', pgc: 100e5, tgIn: 90, m2: 120 / 3600 } });
ok('CO2 gas cooler at its own pressure, inlet t and flow', rg.ok && rg.cyc!.gc && Math.abs(rg.c2!.ref.pIn - 100e5) < 1 && rg.cyc!.tOut2 > rg.pts[1].t && rg.cyc!.tOut2 < 90, rg.ok ? `out ${rg.cyc!.tOut2.toFixed(2)} °C, Q2 ${(rg.Q2 / 1e3).toFixed(2)} kW` : String(rg.err));
const rp = solveDryer({ ...base, ref: { ...base.ref!, fluid: { name: 'CarbonDioxide' }, hx: 'gc', pgc: 60e5, tgIn: 90, m2: 0.03 } });
ok('gas cooler below the critical pressure: error', !rp.ok && /^err\.dry\.gcp/.test(rp.err ?? ''), String(rp.err));
const rc = solveDryer({ ...base, ref: { ...base.ref!, tgIn: 10 } });
ok('gas colder than the air after coil 1: error', !rc.ok && /^err\.dry\.tgin/.test(rc.err ?? ''), String(rc.err));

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
ok('R407C (glide) solves', r7.ok, r7.ok ? `Q1 ${(r7.Q1 / 1e3).toFixed(2)} Q2 ${(r7.Q2 / 1e3).toFixed(2)} kW` : String(r7.err));

if (fails) { console.log(fails + ' dryer check(s) failed'); process.exit(1); }
console.log('dryer checks passed');
