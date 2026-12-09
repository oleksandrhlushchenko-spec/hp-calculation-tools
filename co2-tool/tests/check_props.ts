// Property tables against exact CoolProp values (out/props_ref.json from tools/ref_props.py)
import { readFileSync } from 'node:fs';
import { Tph, sph, vph, muph, satT, CRIT } from '../src/core/props';
const R = JSON.parse(readFileSync('out/props_ref.json', 'utf8'));
function run(name: string, pts: any[]) {
  let eT = 0, eS = 0, eV = 0, eM = 0, wT: any = null;
  for (const q of pts) {
    if (Math.abs(q.p - CRIT.p) < 0.3e5) continue;
    const dT = Math.abs(Tph(q.p, q.h) - q.T); if (dT > eT) { eT = dT; wT = q; }
    eS = Math.max(eS, Math.abs(sph(q.p, q.h) - q.s)); eV = Math.max(eV, Math.abs(vph(q.p, q.h) / q.v - 1)); eM = Math.max(eM, Math.abs(muph(q.p, q.h) / q.mu - 1));
  }
  console.log(`${name}: ${pts.length} states, T max ${eT.toFixed(3)} K (p ${(wT.p / 1e5).toFixed(2)} bar, h ${(wT.h / 1e3).toFixed(1)}), s max ${eS.toFixed(3)} J/(kg K), v max ${(eV * 100).toFixed(3)} %, viscosity max ${(eM * 100).toFixed(2)} %`);
}
run('all', R.pts); run('gas cooler', R.gc);
let eP = 0, eH = 0;
for (const q of R.sat) { const s = satT(q.T); eP = Math.max(eP, Math.abs(s.p / q.p - 1)); eH = Math.max(eH, Math.abs(s.hl - q.hl), Math.abs(s.hv - q.hv)); }
console.log(`saturation: p max ${(eP * 100).toFixed(4)} %, h max ${eH.toFixed(1)} J/kg`);
