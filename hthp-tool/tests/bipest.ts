// a mixture whose pair has no CoolProp data runs on the estimated linear rule and says so
import { loadCP } from './node_cp';
import { solve, DEFAULTS, type Inputs } from '../src/core/cycle';
await loadCP();
for (const ids of [['R1270', 'R601a'], ['R290', 'R601a'], ['R290', 'R365mfc']]) {
  const i: Inputs = { ...DEFAULTS, fluid: { ids, w: [0.75, 0.25] }, Twi: 70, Two: 130, Tsi: 60, Tso: 40 };
  const s = solve(i);
  console.log(ids.join('/'), s.r.ok ? `COP ${s.r.COP.toFixed(3)} pc ${(s.r.circuits[0].pc / 1e5).toFixed(2)}` : s.r.err, s.r.warn.join(','));
}
