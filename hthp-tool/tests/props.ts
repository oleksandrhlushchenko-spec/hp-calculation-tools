// Isobar interpolation against direct CoolProp flashes
import { loadCP } from './node_cp';
import { Fluid, TK } from '../src/core/fluid';
import { cp, PAIR } from '../src/core/cp';
await loadCP();
function check(ids: string[], w: number[], ps: number[]) {
  const f = new Fluid({ ids, w });
  const names = ids.map(id => ({ R290: 'Propane', R601: 'n-Pentane', R717: 'Ammonia', R134a: 'R134a', R600: 'n-Butane', R744: 'CarbonDioxide' } as any)[id]).join('&');
  const A = cp().factory('HEOS', names); if (ids.length > 1) A.set_mass_fractions(w);
  let worstT = 0, worstS = 0, worstH = 0, n = 0;
  const t0 = performance.now();
  for (const p of ps) {
    const I = f.iso(p);
    for (let k = 0; k < 60; k++) {
      const h = I.hMin + (I.hMax - I.hMin) * (k + 0.37) / 60;
      try { A.update(PAIR.HP, h, p); } catch { continue; }
      const dT = Math.abs(I.Th(h) - A.T()), dS = Math.abs(I.sh(h) - A.smass());
      const dH = Math.abs(I.hs(A.smass()) - h);
      if (dT > worstT) worstT = dT; if (dS > worstS) worstS = dS; if (dH > worstH) worstH = dH; n++;
    }
  }
  console.log(f.name, 'Tc', (f.Tc - TK).toFixed(2), 'pc', (f.pc / 1e5).toFixed(2), `| ${n} pts: max dT ${worstT.toFixed(4)} K, ds ${worstS.toFixed(3)} J/kgK, dh(s) ${worstH.toFixed(1)} J/kg | ${(performance.now() - t0).toFixed(0)} ms, ${f.flashes} flashes`);
}
check(['R290'], [1], [8e5, 20e5, 40e5, 42e5, 43e5, 45e5, 50e5, 60e5, 80e5]);
check(['R717'], [1], [10e5, 40e5, 100e5, 120e5]);
check(['R134a'], [1], [5e5, 30e5, 45e5]);
check(['R744'], [1], [40e5, 80e5, 120e5]);
check(['R290', 'R601'], [0.85, 0.15], [8e5, 20e5, 40e5, 55e5]);
check(['R290', 'R600'], [0.7, 0.3], [8e5, 25e5, 45e5]);
