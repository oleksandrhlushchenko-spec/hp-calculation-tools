// The duty of each heat exchanger of a solved cycle, as the HE Calculation tool takes it: the refrigerant (CoolProp
// names, mass fractions), its inlet and outlet states, the flow, the heat, and the other stream (water or humid air:
// inlet and outlet temperature, mass flow, volume flow at the inlet). HE then sizes or checks a real exchanger (plate,
// shell-and-tube or finned coil) for it. Runs in the worker: the saturation temperatures, the water density and the
// air volume need the property calls.
import { FLUIDS, TK } from './fluid';
import { cp, PAIR } from './cp';
import { fluidOf, water, type Inputs, type Result, type Circuit, type HxProf } from './cycle';
import { airSide, airHeat, airRhAt, vAir } from './media';

/** version of the hand-over format (HE reads this one and refuses a newer one). 2: an evaporator may leave wet (xOut),
 *  and side B of the cascade exchanger enters by its enthalpy casc.hIn (a transcritical high circuit); sent only for
 *  such duties, since an HE that knows only v1 would size them wrongly without a word */
export const HE_DUTY_V = 1, HE_DUTY_V_XOUT = 2;
export interface HeFluid { names: string[]; w: number[]; label: string }
export interface HeDuty {
  v: number; key: string;
  /** what HE should calculate: evaporator, condenser, gas cooler, plate cascade (A condenses, B evaporates) */
  kind: 'evap' | 'cond' | 'gc' | 'casc';
  fluid: HeFluid;
  /** refrigerant: flow kg/s, heat W, inlet / outlet pressure Pa, temperature °C, enthalpy J/kg */
  m: number; Q: number;
  pIn: number; pOut: number; tIn: number; tOut: number; hIn: number; hOut: number;
  /** evaporator: dew temperature at the pressure, inlet quality (by enthalpy, hl + x(hv − hl)), superheat, the
   *  liquid before the valve; condenser: dew temperature, bubble temperature, subcooling */
  te?: number; xIn?: number; sh?: number; xOut?: number;   // xOut: quality of a wet evaporator outlet (IHX boils the rest off), sh 0 then
  tLiq?: number; tc?: number; tb?: number; sc?: number;
  /** the other stream; water: pressure Pa that keeps it liquid; air: relative humidity at the inlet 0…1, dry air kg/s */
  sec?: { medium: 'water' | 'air'; tIn: number; tOut: number; m: number; V: number; p?: number; rh?: number };
  /** plate cascade: side B (high circuit, evaporating) */
  casc?: { fluid: HeFluid; te: number; tLiq: number; sh: number; m: number; hIn: number; hOut: number };
}
/** a heat exchanger that HE cannot take, with the reason (a key of the page texts) */
export interface HeNo { key: string; no: string }

const heFluid = (c: Circuit): HeFluid => {
  const names = c.spec.ids.map(id => FLUIDS.find(d => d.id === id)?.cp ?? id);
  return { names, w: c.spec.w.slice(), label: c.fluid };
};
/** the point the throttle valve starts from (the liquid before the evaporator) */
const liqPt = (c: Circuit) => { const s = c.segs.find(x => x.kind === 'v' && x.b === '4'); return s ? c.pts[s.a] : c.pts['3']; };

/** water: saturation pressure, Pa, and density at (p, t), kg/m³ */
function waterAt(): { psat: (t: number) => number; rho: (p: number, t: number) => number; done: () => void } {
  const A = cp().factory('HEOS', 'Water');
  return {
    psat: t => { A.update(PAIR.QT, 0, Math.min(t, 373) + TK); return A.p(); },
    rho: (p, t) => { A.update(PAIR.PT, p, t + TK); return A.rhomass(); },
    done: () => (A as unknown as { delete?: () => void }).delete?.(),
  };
}

export function heDuties(i: Inputs, r: Result): (HeDuty | HeNo)[] {
  if (!r.ok) return [];
  const W = waterAt();
  try { return r.hx.map(x => { try { return one(i, r, x, W); } catch { return { key: x.key, no: 'he.no.calc' }; } }); }
  finally { W.done(); }
}

/** a pure fluid without a viscosity model in CoolProp (R1336mzz(Z), R1234ze(Z), R365MFC): HE cannot size anything */
function noVisc(c: Circuit): boolean {
  if (c.spec.ids.length > 1) return false;
  // a vapour state away from the saturation line (a PT flash on it may fail for other reasons)
  const f = fluidOf(c.spec), p = c.pts['1'];
  return !Number.isFinite(f.mu(p.p, p.T + TK + 5));
}
/** the compression ends in the two-phase region (an overhanging fluid with little superheat): HE takes a condenser
 *  inlet as superheated vapour only */
const wetD = (c: Circuit) => { const x2 = c.pts['2'].x; return x2 !== null && x2 < 1 - 1e-6; };

function one(i: Inputs, r: Result, x: HxProf, W: ReturnType<typeof waterAt>): HeDuty | HeNo {
  const base = x.key.includes('.') ? x.key.split('.')[1] : x.key;
  if (base === 'IHX') return { key: x.key, no: 'he.no.ihx' };
  const circ = (k: string) => r.circuits.find(c => c.key === k)!;
  { const cs = base === 'CAS' ? [circ(x.hot0), circ(x.cold0)] : [circ(base === 'GC' ? x.hot0 : x.cold0)]; if (cs.some(noVisc)) return { key: x.key, no: 'he.no.visc' }; }
  if (base === 'CAS') {
    const L = circ(x.hot0), H = circ(x.cold0), fL = fluidOf(L.spec), fH = fluidOf(H.spec);
    const sL = fL.iso(L.pc).sat, sH = fH.iso(H.pe).sat;
    if (!sL) return { key: x.key, no: 'he.no.cassc' };
    if (!fH.pure) return { key: x.key, no: 'he.no.casmix' };
    // a transcritical high circuit has no liquid at tLiq: HE (format 2) takes side B in by its enthalpy casc.hIn;
    // an HE of format 1 took saturated liquid at tLiq, so such a duty is sent as format 2
    const hTr = !fH.iso(H.pc).sat;
    if (wetD(L)) return { key: x.key, no: 'he.no.wetd' };
    const a = L.pts['2'], b = L.pts['3'], e = H.pts['1e'] ?? H.pts['1'], h4 = H.pts['4'];
    // side B leaves wet (its IHX boils the rest off): HE's cascade has no quality target
    if (e.x !== null && e.x < 1 - 1e-6) return { key: x.key, no: 'he.no.casx' };
    return { v: hTr ? HE_DUTY_V_XOUT : HE_DUTY_V, key: x.key, kind: 'casc', fluid: heFluid(L), m: L.m, Q: x.Q, pIn: a.p, pOut: b.p, tIn: a.T, tOut: b.T, hIn: a.h, hOut: b.h,
      tc: sL.Td - TK, tb: sL.Tb - TK, sc: sL.Tb - TK - b.T,
      casc: { fluid: heFluid(H), te: sH!.Td - TK, tLiq: liqPt(H).T, sh: e.T - (sH!.Td - TK), m: H.m, hIn: h4.h, hOut: e.h } };
  }
  const gc = base === 'GC', c = circ(gc ? x.hot0 : x.cold0), f = fluidOf(c.spec);
  if (gc && r.steam) return { key: x.key, no: 'he.no.steam' };
  const sec = secSide(i, r, x, gc, W);
  if (gc) {
    if (wetD(c)) return { key: x.key, no: 'he.no.wetd' };
    const a = c.pts['2'], b = c.pts['3'], s = f.iso(c.pc).sat;
    const d: HeDuty = { v: HE_DUTY_V, key: x.key, kind: s ? 'cond' : 'gc', fluid: heFluid(c), m: c.m, Q: x.Q, pIn: a.p, pOut: b.p, tIn: a.T, tOut: b.T, hIn: a.h, hOut: b.h, sec };
    if (s) { d.tc = s.Td - TK; d.tb = s.Tb - TK; d.sc = s.Tb - TK - b.T; }
    return d;
  }
  // evaporator: 4 -> outlet (before the IHX when there is one)
  const a = c.pts['4'], b = c.pts['1e'] ?? c.pts['1'], s = f.iso(c.pe).sat;
  if (!s) return { key: x.key, no: 'he.no.calc' };
  // the flow through the evaporator (with a flash economizer only the liquid of the flash tank passes it)
  const wetOut = b.h < s.hd - 1;
  return { v: wetOut ? HE_DUTY_V_XOUT : HE_DUTY_V, key: x.key, kind: 'evap', fluid: heFluid(c), m: a.m, Q: x.Q, pIn: a.p, pOut: b.p, tIn: a.T, tOut: b.T, hIn: a.h, hOut: b.h,
    te: s.Td - TK, xIn: (a.h - s.hb) / (s.hd - s.hb), sh: wetOut ? 0 : b.T - (s.Td - TK), tLiq: liqPt(c).T, sec,
    ...(wetOut ? { xOut: (b.h - s.hb) / (s.hd - s.hb) } : {}) };
}
/** the water or air side: the profiles run from the cold end (x = 0), so the sink enters at the cold end of a gas
 *  cooler and the source leaves at the cold end of an evaporator */
function secSide(i: Inputs, r: Result, x: HxProf, gc: boolean, W: ReturnType<typeof waterAt>): HeDuty['sec'] {
  const s = gc ? x.cold.T : x.hot.T, n = s.length - 1;
  const tIn = gc ? s[0] : s[n], tOut = gc ? s[n] : s[0];
  const air = gc ? i.sinkM === 'air' : i.srcM === 'air';
  if (air) {
    if (gc) {
      // heated at the moisture of the whole air stream (a heater in series has the same moisture); heaters in series
      // carry the whole stream (the chain splits the heat on a constant specific heat of the air, so its own flow)
      const ser = r.cyc === 'chainEC' || r.cyc === 'chainC';
      const a = airHeat(tIn, tOut, i.RHs / 100, i.Twi), m = ser ? r.mw : x.Q / a.side.dh;
      return { medium: 'air', tIn, tOut, m, V: m * vAir(a.inl.t, a.inl.w) * 3600, rh: a.inl.rh };
    }
    // cooled: an evaporator after another one in series gets the air at its inlet t, saturated at most
    const rh = airRhAt(i.Tsi, i.RH / 100, tIn), a = airSide(tIn, tOut, rh), m = x.Q / a.side.dh;
    return { medium: 'air', tIn, tOut, m, V: m * vAir(a.inl.t, a.inl.w) * 3600, rh: a.inl.rh };
  }
  const w = water(), m = x.Q / (w.h(Math.max(tIn, tOut)) - w.h(Math.min(tIn, tOut)));
  // a pressure that keeps the water liquid: 3 bar, or 1.5 bar over the saturation at its hottest
  const tMax = Math.max(tIn, tOut), p = Math.min(30e5, Math.max(3e5, Math.ceil((W.psat(tMax) + 1.5e5) / 0.5e5) * 0.5e5));
  return { medium: 'water', tIn, tOut, m, V: m / W.rho(p, tIn) * 3600, p };
}
