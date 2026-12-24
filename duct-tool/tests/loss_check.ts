// Loss coefficients against the package fluids and against values worked out by hand from the formulas.
import { bendMitre, bendSmooth, bladeAngle, conBranch, conRun, conSplit, contraction, dewPoint, divBranch, divRun, expansion, lambda, muAir, orifice, orificeFor, pAtm, rhoAir } from '../src/core/loss';
import ref from './ref_fluids.json';
let bad = 0;
const near = (name: string, a: number, b: number, tol = 1e-6) => { if (!(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)))) { bad++; console.log('FAIL', name, a, 'expected', b); } };
for (const [Re, e, f] of ref.lambda) near(`lambda ${Re} ${e}`, lambda(Re, e), f, 1e-5);
for (const [f, a, l, k] of ref.con) near(`contraction ${f} ${a}`, contraction(f, a, l), k);
for (const [f, a, l, k] of ref.exp) near(`expansion ${f} ${a}`, expansion(f, a, l), k);
// Crane tabulates 2·cos α as 1.74 and 1.41
for (const [q, f, a, k] of ref.cb) near(`merging branch ${q} ${f} ${a}`, conBranch(q, f, a), k, 0.02);
for (const [q, f, a, k] of ref.cr) near(`merging run ${q} ${f} ${a}`, conRun(q, f, a), k, 0.02);
for (const [q, f, a, k] of ref.db) near(`dividing branch ${q} ${f} ${a}`, divBranch(q, f, a), k);
for (const [q, f, k] of ref.dr) near(`dividing run ${q} ${f}`, divRun(q, f), k);
near('laminar', lambda(1000, 0.001), 0.064); near('air 20 °C', rhoAir(20, 101325), 1.2041, 1e-3); near('viscosity 20 °C', muAir(20) * 1e5, 1.813, 5e-3); near('1000 m', pAtm(1000), 89874, 1e-3);
near('dew point 20/50', dewPoint(20, 50), 9.26, 0.01);
// Idelchik diagram 6-1, R/D = 1.5, 90°, Re above 3e5: 0.21/sqrt(1.5) = 0.171
near('bend 1.5D', bendSmooth(90, 1.5, 1, 1e6), 0.1715, 0.02); near('bend at Re 5e4', bendSmooth(90, 1, 1, 5e4) / bendSmooth(90, 1, 1, 1e6), 11.5 / 5e4 ** 0.19, 1e-3);
near('mitre 90°', bendMitre(90, 1), 1.306, 2e-3);
// equal halves of a symmetrical tee, all ducts of one size: 1.25 merging, 1.3·… dividing at half the velocity
near('symmetrical tee', conSplit(0.5, 1, 90, 0), 1.25);
near('orifice there and back', orifice(orificeFor(12)), 12, 1e-6); near('blade 40°', bladeAngle(10.8, true), 40, 1e-9);
console.log(bad ? `${bad} failed` : 'coefficients agree'); if (bad) process.exit(1);
