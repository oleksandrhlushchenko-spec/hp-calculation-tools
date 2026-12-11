// Checks of the frost and defrost model: clean coil unchanged, frost mass = moisture taken from the air, fan point,
// defrost energy, glycol circuit balance, errors
import { loadCP } from './node_cp';
import { solveCoil } from '../src/core/coil';
import { solveFrost, kFrost, type FrostInput } from '../src/core/frost';
import { getFluid } from '../src/core/fluid';
await loadCP();
let fails = 0;
const ok = (name: string, cond: boolean, info: string) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!cond) fails++; };
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const geom = { Do: 9.52e-3, tw: 0.35e-3, Pt: 25.4e-3, Pl: 22e-3, Nt: 24, Nr: 4, L: 1.0, Fp: 4e-3, tf: 0.12e-3, fin: 'plain' as const, kFin: 210, kTube: 390, Nc: 8 };
const base: FrostInput = { coil: { geom, air: { t: 2, rh: 0.85, V: 4000 }, fluid: { name: 'Propane' }, kind: 'evap', te: -8, tLiq: 30, target: { by: 'sh', v: 5 }, arrangement: 'counter', nseg: 6 },
  hours: 12, dtMin: 15, fanP0: 0, stopQ: 0.75, stopBlock: 0.5, rhoF: 0,
  def: { method: 'el', tEnd: 10, tMin: 20, eta: 0.45, cFin: 900, cTube: 385, nHeat: 8, lHeat: 2, dHeat: 8.5e-3, gly: { fluid: { name: 'MPG', incomp: true, frac: 0.35 }, tIn: 25, nTubes: 8, nCirc: 2, Di: 8.82e-3, L: 1, p: 3e5 } } };

const c0 = solveCoil(base.coil), c1 = solveCoil({ ...base.coil, frost: { delta: [0, 0, 0, 0], k: [0.2, 0.2, 0.2, 0.2] } });
ok('clean coil unchanged by a zero frost layer', c0.ok && c1.ok && rel(c1.Q, c0.Q) < 1e-9 && rel(c1.air.dp, c0.air.dp) < 1e-9, `${(c0.Q / 1e3).toFixed(3)} / ${(c1.Q / 1e3).toFixed(3)} kW`);
const dmSum = c0.frostRows!.reduce((a, f) => a + f.dm, 0) * 3600;
ok('frost rate = condensate (all walls below 0 °C)', rel(dmSum, c0.cond) < 0.01, `${dmSum.toFixed(3)} vs ${c0.cond.toFixed(3)} kg/h`);
const ck = solveCoil({ ...base.coil, frost: { delta: [1e-3, 1e-3, 1e-3, 1e-3], k: [0.17, 0.17, 0.17, 0.17] } });
ok('1 mm frost: air Δp rises, duty within 15 % (flow held)', ck.ok && ck.air.dp > 4 * c0.air.dp && rel(ck.Q, c0.Q) < 0.15, `dp ${c0.air.dp.toFixed(0)} → ${ck.air.dp.toFixed(0)} Pa, Q ${(c0.Q / 1e3).toFixed(2)} → ${(ck.Q / 1e3).toFixed(2)} kW`);

const r = solveFrost(base);
ok('frosting ends at the gap limit', r.ok && r.reason === 'block' && r.tStop > 0.5 && r.tStop < 1.5, `${r.tStop.toFixed(2)} h, ${r.def.M.toFixed(2)} kg`);
const p1 = r.pts[1];
ok('first step mass = start rate × step', rel(p1.mFrost, dmSum * p1.t) < 1e-6, `${p1.mFrost.toFixed(4)} kg`);
const tW = (() => { let s = 0, w = 0; for (const f of solveCoil({ ...base.coil, air: { ...base.coil.air, V: r.pts[r.pts.length - 1].V } }).frostRows!) { s += f.dm * f.tWall; w += f.dm; } return s / w; })();
ok('melt energy = M·(c·ΔT + L)', rel(r.def.Emelt, r.def.M * (2050 * Math.max(0, -Math.min(0, tW)) + 333.5e3)) < 0.03, `${(r.def.Emelt / 1e3).toFixed(0)} kJ`);
ok('defrost power = energy / efficiency / time', rel(r.def.P, r.def.Euse / 0.45 / 1200) < 1e-9 && rel(r.def.el!.per * 8, r.def.P) < 1e-9, `${(r.def.P / 1e3).toFixed(2)} kW, ${r.def.el!.per.toFixed(0)} W per heater`);
ok('frost conductivity Lee', Math.abs(kFrost(100) - 0.1649) < 1e-4, kFrost(100).toFixed(4));

const rf = solveFrost({ ...base, fanP0: 150 });
const pe = rf.pts[rf.pts.length - 1], V0 = 4000 / Math.sqrt(1 - rf.pts[0].dpAir / 150);
ok('fan: flow falls, coil Δp on the fan curve', rf.ok && pe.V < 3600 && rel(pe.dpAir, 150 * (1 - (pe.V / V0) ** 2)) < 0.03, `V ${pe.V.toFixed(0)} m³/h, dp ${pe.dpAir.toFixed(1)} vs fan ${(150 * (1 - (pe.V / V0) ** 2)).toFixed(1)} Pa`);

const rg = solveFrost({ ...base, def: { ...base.def, method: 'gly', eta: 0.3 } });
const G = rg.def.gly!, F = getFluid(base.def.gly.fluid), pr = F.propsPT(3e5, (25 + G.tOut) / 2 + 273.15);
ok('glycol circuit delivers the power', rg.ok && G.ok && rel(G.Q, rg.def.P) < 0.01 && rel(G.m * pr.cp * (25 - G.tOut), G.Q) < 0.03, `${(G.m * 3600).toFixed(0)} kg/h, out ${G.tOut.toFixed(1)} °C, ${(G.Q / 1e3).toFixed(2)} kW`);

const rl = solveFrost({ ...base, coil: { ...base.coil, kind: 'liq', fluid: { name: 'MEG', incomp: true, frac: 0.35 }, pIn: 3e5, tIn: -8, target: { by: 'm' }, m: 0.6 } });
ok('liquid cooler frosts, liquid warmed in defrost', rl.ok && rl.def.Eliq > 0 && rl.tStop > 0.5, `${rl.tStop.toFixed(2)} h, liquid ${(rl.def.Eliq / 1e3).toFixed(0)} kJ`);
const rn = solveFrost({ ...base, coil: { ...base.coil, air: { t: 27, rh: 0.5, V: 4000 }, te: 5 } });
ok('no frost above 0 °C', !rn.ok && rn.err === 'err.fr.none', String(rn.err));
const rw = solveFrost({ ...base, fanP0: 15 });
ok('fan weaker than the clean coil', !rw.ok && rw.err!.startsWith('err.fr.fan'), String(rw.err));
const rc = solveFrost({ ...base, coil: { ...base.coil, kind: 'cond', tc: 45, tIn: 75 } });
ok('condenser refused', !rc.ok && rc.err === 'err.fr.kind', String(rc.err));
// glycol tubes in the pack: no refrigerant there while cooling, the air passes them unchanged
const ci0 = solveCoil(base.coil), ci8 = solveCoil({ ...base.coil, idle: 8 });
const qa8 = ci8.ok ? ci8.air.mDry * (ci8.air.hIn - ci8.air.hOut) : NaN;
ok('glycol tubes take places in the pack: fewer refrigerant tubes, less duty, balance closes', ci8.ok && ci8.tubes.length === ci0.tubes.length - 1 && Math.abs(ci8.Q) < Math.abs(ci0.Q) && Math.abs(qa8 - (Math.abs(ci8.Q) - (ci8.Qfus ?? 0))) < 0.003 * Math.abs(ci8.Q),
  `${ci0.tubes.length} -> ${ci8.tubes.length} tubes per circuit, ${(Math.abs(ci0.Q) / 1e3).toFixed(2)} -> ${(Math.abs(ci8.Q) / 1e3).toFixed(2)} kW`);
const ci5 = solveCoil({ ...base.coil, idle: 5 });
ok('glycol tubes not a multiple of the circuits: error', !ci5.ok && ci5.err === 'err.gly.nc:8', String(ci5.err));
const rgi = solveFrost({ ...base, coil: { ...base.coil, idle: 8 }, def: { ...base.def, method: 'gly', gly: { ...base.def.gly, nTubes: 8 } } });
const Gi = rgi.def.gly;
ok('glycol through the fin and the frost: power delivered, fin efficiency and outside share in range', rgi.ok && !!Gi?.ok && rel(Gi!.Q, rgi.def.P) < 0.01 && Gi!.etaF! > 0 && Gi!.etaF! <= 1 && Gi!.rOut! > 0 && Gi!.rOut! < 1,
  Gi?.ok ? `${(Gi.m * 3600).toFixed(0)} kg/h, η fin ${Gi.etaF!.toFixed(3)}, outside ${(Gi.rOut! * 100).toFixed(0)} %` : String(Gi?.err));
const sA = solveFrost({ ...base, hours: 6, dtMin: 2 }), sB = solveFrost({ ...base, hours: 72, dtMin: 60 });
ok('stop time does not depend on horizon or step', sA.ok && sB.ok && Math.abs(sA.tStop - r.tStop) < 0.03 * r.tStop && Math.abs(sB.tStop - r.tStop) < 0.03 * r.tStop, `${sA.tStop.toFixed(3)} / ${r.tStop.toFixed(3)} / ${sB.tStop.toFixed(3)} h`);
console.log(fails ? `${fails} FAILED` : 'all frost checks passed');
if (fails) (globalThis as any).process.exit(1);
