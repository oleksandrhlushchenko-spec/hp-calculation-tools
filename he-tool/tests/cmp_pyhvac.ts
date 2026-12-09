// Comparison with the published example results of python-hvac (T. Christiaens, MIT), notebooks
// docs/examples/vapor_compression/ex02_air_evaporator.ipynb and ex03_air_condenser.ipynb.
// python-hvac: lumped zones (boiling/superheat or desuperheat/condense/subcool), every tube of the first row is a
// circuit, collar diameter = D_ext, no refrigerant pressure drop. Non-integer tube count there; here the nearest
// integer with the air flow scaled to the same face velocity, results scaled back.
import { loadCP } from './node_cp';
import { solveCoil, type CoilInput } from '../src/core/coil';
import * as AIR from '../src/core/air';
await loadCP();
const tf = 0.3302e-3;
const g0 = { Do: 10.2e-3 - 2 * tf, tw: (10.2e-3 - 2 * tf - 8.422e-3) / 2, Pt: 25.4e-3, Pl: 22e-3, Fp: 3.175e-3, tf, fin: 'plain' as const, kFin: 237, kTube: 390 };
const vol = (t: number, rh: number, mkg: number) => mkg / 3600 * AIR.vOf(t, AIR.wOf(t, rh)) / (1 + AIR.wOf(t, rh)) * 3600 * (1 + 0) ;
// evaporator: 0.731 x 0.244 m, 6 rows, R134a Te 10 °C, inlet from 45 °C liquid, SH 10 K, air 24 °C 50 % 1500 kg/h
{
  const ntReal = 0.244 / 0.0254, Nt = 10, sc = Nt / ntReal;
  const mDry = 1500 / (1 + AIR.wOf(24, 0.5));
  const V = mDry * AIR.vOf(24, AIR.wOf(24, 0.5)) * sc;
  for (const ns of [4, 8, 16]) {
    const r = solveCoil({ geom: { ...g0, Nt, Nr: 6, L: 0.731, Nc: Nt }, air: { t: 24, rh: 0.5, V }, fluid: { name: 'R134a' }, kind: 'evap', te: 10, tLiq: 45, target: { by: 'sh', v: 10 }, arrangement: 'counter', nseg: ns });
    console.log(`EVAP nseg ${ns}: m ${(r.m * 3600 / sc).toFixed(1)} kg/h (ref 142.1)  Q ${(r.Q / sc / 1e3).toFixed(3)} kW (ref 5.915)  air ${r.air.tOut.toFixed(1)} °C ${(r.air.rhOut * 100).toFixed(0)} % (ref 13.1/86)  w ${(r.air.wOut * 1e3).toFixed(3)} g/kg (ref 8.128)  dpAir ${r.air.dp.toFixed(0)} Pa (ref 46)  dpRef ${(r.ref.dp / 1e3).toFixed(1)} kPa  ${r.warn.join(',')}`);
  }
}
// condenser: 1.003 x 0.334 m, 5 rows, R134a in 80.1 °C 13.179 bar (tc 50), 142.631 kg/h, air 35 °C 30 % 2694.3 kg/h
{
  const ntReal = 0.334 / 0.0254, Nt = 13, sc = Nt / ntReal;
  const mDry = 2694.293 / (1 + AIR.wOf(35, 0.3));
  const V = mDry * AIR.vOf(35, AIR.wOf(35, 0.3)) * sc;
  for (const ns of [4, 8, 16]) {
    const r = solveCoil({ geom: { ...g0, Nt, Nr: 5, L: 1.003, Nc: Nt }, air: { t: 35, rh: 0.3, V }, fluid: { name: 'R134a' }, kind: 'cond', tc: 50, tIn: 80.1, m: 0.142631 / 3600 * 1000 * sc, target: { by: 'm' }, arrangement: 'counter', nseg: ns });
    console.log(`COND nseg ${ns}: Q ${(-r.Q / sc / 1e3).toFixed(3)} kW (ref 7.635)  air ${r.air.tOut.toFixed(1)} °C (ref 44.9)  ref out ${r.ref.tOut.toFixed(2)} °C SC ${r.ref.sc.toFixed(2)} K (ref 45.83/4.17)  dpAir ${r.air.dp.toFixed(1)} Pa (ref 39.5)  dpRef ${(r.ref.dp / 1e3).toFixed(1)} kPa`);
  }
}
void vol;
