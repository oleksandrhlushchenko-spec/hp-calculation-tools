// Compressor models (tools/gen_comp.py → src/data/comp.json). For every model the volumetric and the isentropic
// efficiency are fitted, on its rating fluid (R744 for CO2 compressors, R134a or R404A for freon ones) over its
// application limits, as functions of L = ln(pd / ps) and the dew evaporating temperature to, C:
//   lambda = a0 + a1 L + a2 L^2 + a3 to + a4 to L,   eta = e0 + e1 L + e2 L^2 + e3 to + e4 to L
// These pressure-ratio characteristics carry over to another fluid: its suction density gives the mass flow
// (m = rho_in V lambda) and its isentropic work the power (P = m (h2s - h_in) / eta). Mass flow and power are
// proportional to the frequency, the efficiencies do not change with it. The application limits are pressures
// (suction, discharge) of the rating fluid: the mechanical limits carry over to another fluid. The largest power of a
// compressor at 50 Hz: motor input at the maximum running current (freon models with motor data), else the largest
// polynomial power inside the application limits; with a frequency converter it scales with the frequency (constant
// torque).
// Public (MIT) edition: the manufacturers' compressor data are not distributed (no licence to redistribute them),
// so the model list is empty and the compressor is always given by its isentropic efficiency.
const data: { list: unknown[]; src: Record<string, string> } = { list: [], src: {} };

export type CmpKind = 'fr' | 'co2s' | 'co2t';
export const CMP_KINDS: CmpKind[] = ['fr', 'co2s', 'co2t'];
export interface Cmp {
  id: string; m: string; mk: string; ty: CmpKind; ser: string;
  vol: number;                                   // displacement at 50 Hz, m3/h
  ph: { a: number[]; e: number[]; a1: number[]; e1: number[]; L: [number, number]; to: [number, number]; err: number[]; err1: number[] };
  env: [number, number][];                       // application limits: suction, discharge pressure, bar a
  pmax: number; pm: 'mot' | 'env';               // largest power at 50 Hz, W, and where it comes from
  rf: string;                                    // rating fluid of the data
  f?: [number, number];                          // frequency range of a frequency converter, Hz (where known)
  hp?: number;
}
type Raw = Omit<Cmp, 'id'>;
export const CMPS: Cmp[] = (data.list as unknown as Raw[]).map(c => ({ ...c, id: `${c.ty}|${c.mk}|${c.m}` }));
export const CMP_SRC: Record<string, string> = data.src as Record<string, string>;
const BY = new Map(CMPS.map(c => [c.id, c]));
export const cmpById = (id: string | undefined) => (id ? BY.get(id) : undefined);
export const cmpMakers = (ty: CmpKind) => [...new Set(CMPS.filter(c => c.ty === ty).map(c => c.mk))];
export const cmpList = (ty: CmpKind, mk?: string) => CMPS.filter(c => c.ty === ty && (!mk || c.mk === mk));
/** the first model of a kind and a maker (a sensible default: middle of the list by displacement) */
export function cmpDefault(ty: CmpKind, mk?: string): Cmp | undefined {
  const l = cmpList(ty, mk).slice().sort((a, b) => a.vol - b.vol);
  return l[Math.floor(l.length / 2)];
}

export function inPoly(poly: [number, number][], x: number, y: number): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** one compressor at 50 Hz: volumetric efficiency, mass flow, kg/s, power, W, isentropic efficiency. On the rating
 *  fluid of the data the map in L and to applies (to held at the ends of its range); on another fluid the map in L
 *  alone (the dew temperature of another fluid says nothing about the state in the rating fluid's map). The volumetric
 *  efficiency follows the pressure ratio beyond the data, the isentropic efficiency is held at the end of the ratio
 *  range (a quadratic runs away outside it). */
export interface CmpPt { lam: number; m: number; P: number; eta: number; fit: boolean }
export function cmpAt(c: Cmp, to: number, ps: number, pd: number, rhoIn: number, dhs: number, own: boolean): CmpPt {
  const h = c.ph, L = Math.log(pd / ps), Lc = Math.min(h.L[1], Math.max(h.L[0], L));
  const fit = L >= h.L[0] - 0.03 && L <= h.L[1] + 0.03 && (!own || (to >= h.to[0] - 2 && to <= h.to[1] + 2));
  let lam: number, eta: number;
  if (own) {
    const a = h.a, e = h.e, tc = Math.min(h.to[1], Math.max(h.to[0], to));
    lam = a[0] + a[1] * L + a[2] * L * L + a[3] * tc + a[4] * tc * L;
    eta = e[0] + e[1] * Lc + e[2] * Lc * Lc + e[3] * tc + e[4] * tc * Lc;
  } else {
    const a = h.a1, e = h.e1;
    lam = a[0] + a[1] * L + a[2] * L * L;
    eta = e[0] + e[1] * Lc + e[2] * Lc * Lc;
  }
  lam = Math.max(0.02, lam); eta = Math.min(0.9, Math.max(0.15, eta));
  const m = rhoIn * c.vol / 3600 * lam;
  return { lam, m, P: m * dhs / eta, eta, fit };
}
/** the fluid of the cycle is the rating fluid of the data */
export const cmpOwn = (c: Cmp, fluidId: string | null) => fluidId === c.rf;
export const inEnv = (c: Cmp, ps: number, pd: number) => inPoly(c.env, ps / 1e5, pd / 1e5);
