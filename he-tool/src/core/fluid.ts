// Fluid inside the tubes through CoolProp: a refrigerant (pure or pseudo-pure, HEOS backend) or a liquid such as
// water or a glycol solution (INCOMP backend). States by pressure and enthalpy; for a two-phase state the transport
// properties of each saturated phase.
import { cp, cpErr, PAIR, cpHealthy, reloadCP, type CPState } from './cp';

export interface Sat {
  p: number; Tl: number; Tv: number; hl: number; hv: number; rhol: number; rhov: number;
  mul: number; muv: number; kl: number; kv: number; cpl: number; cpv: number;
  /** surface tension, N/m (NaN where CoolProp has none, e.g. some mixtures) */
  sigma: number;
  /** temperature glide Tv − Tl, K (0 for a pure fluid) */
  glide: number;
  /** mixtures: T (K) against h (J/kg) at the vapour fractions QS, for the temperature inside the dome */
  tab?: { h: number[]; T: number[] };
}
/** vapour fractions of the dome table of a mixture */
const QS = [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1];
/** step of the pressure grid of the mixture dome tables, in ln p */
const LNP = 0.005;
export interface FState {
  p: number; h: number; T: number;
  /** vapour mass fraction: 0…1 in the dome, <0 liquid, >1 vapour, NaN above the critical pressure or for a liquid */
  x: number;
  /** 'l' liquid, 'v' vapour, 'tp' two-phase, 'sc' supercritical, 'inc' incompressible liquid */
  ph: 'l' | 'v' | 'tp' | 'sc' | 'inc';
  rho: number; mu: number; k: number; cp: number;
  sat?: Sat;
}

export interface FluidSpec {
  /** CoolProp name, e.g. Propane, R410A, CarbonDioxide, Water; for INCOMP the solution name, e.g. MEG */
  name: string;
  /** INCOMP: mass fraction of the solute (0…1) */
  frac?: number;
  incomp?: boolean;
  /** mixture: components (CoolProp names) and their mass fractions (sum 1); name is the names joined by '&' */
  mix?: { ids: string[]; w: number[] };
}

export class Fluid {
  readonly A: CPState;
  readonly incomp: boolean;
  readonly pc: number; readonly Tc: number;
  /** mixture: the pure components, their mole fractions, mass fractions; est: some pair has no CoolProp interaction
   *  parameters and runs on the linear mixing rule */
  readonly mix?: { f: Fluid[]; x: number[]; w: number[]; est: boolean };
  private satCache = new Map<number, Sat>();
  constructor(readonly spec: FluidSpec) {
    this.incomp = !!spec.incomp;
    try {
      if (this.incomp) {
        this.A = cp().factory('INCOMP', spec.name);
        if (spec.frac !== undefined) this.A.set_mass_fractions([spec.frac]);
        this.pc = Infinity; this.Tc = Infinity;
      } else if (spec.mix) {
        const { ids, w } = spec.mix, C = cp(), make = () => { const A = C.factory('HEOS', ids.join('&')); A.set_mass_fractions(w); return A; };
        let A: CPState;
        try { A = make(); } catch (e) {
          if (!/binary pair/i.test(cpErr(e)) || !estimatePairs(ids)) throw e;
          A = make();
        }
        this.A = A;
        const f = ids.map(id => getFluid({ name: id })), n = w.map((wi, k) => wi / f[k].A.molar_mass()), nt = n.reduce((a, b) => a + b, 0);
        const est = ids.some((a, k) => ids.slice(k + 1).some(b => EST.has(pairKey(a, b))));
        this.mix = { f, x: n.map(v => v / nt), w: [...w], est };
        let pc = NaN, Tc = NaN;
        try { Tc = A.T_critical(); pc = A.p_critical(); } catch { /* no critical point found */ }
        // Kay's pseudo-critical point when CoolProp finds none
        if (!(Tc > 0 && pc > 0)) { Tc = 0; pc = 0; f.forEach((fi, k) => { Tc += this.mix!.x[k] * fi.Tc; pc += this.mix!.x[k] * fi.pc; }); }
        this.pc = pc; this.Tc = Tc;
        // a mixture without interaction data fails on its first flash: test it here
        A.update(PAIR.PT, 1e5, 300);
      } else {
        this.A = cp().factory('HEOS', spec.name);
        this.pc = this.A.p_critical(); this.Tc = this.A.T_critical();
      }
    } catch (e) { throw new Error('CoolProp: ' + cpErr(e)); }
  }
  private _tf?: number;
  /** lowest usable temperature of an incompressible liquid, K: freezing point when CoolProp knows it, else the table minimum */
  tFreeze(): number {
    if (this._tf !== undefined) return this._tf;
    let tf = this.A.Tmin();
    try { this.A.update(PAIR.PT, 3e5, tf + 0.01); } catch (e) {
      const m = /freezing point of\s*([-+\d.eE]+)/.exec(cpErr(e)); const x = m ? parseFloat(m[1]) : NaN;
      if (isFinite(x) && x > tf) tf = x;
    }
    return (this._tf = tf);
  }
  /** working range of a liquid of the INCOMP tables, °C, or null for any other fluid */
  liqRange(): { lo: number; hi: number; text: string } | null {
    if (!this.incomp) return null;
    const lo = this.tFreeze() - 273.15, hi = this.A.Tmax() - 273.15;
    return { lo, hi, text: lo.toFixed(1) + ' … ' + hi.toFixed(1) };
  }
  dispose() { try { this.A.delete?.(); } catch { /* ignore */ } }

  /** saturation at p (subcritical only), cached by pressure rounded to 1 Pa */
  sat(p: number): Sat {
    const key = Math.round(p);
    const c = this.satCache.get(key); if (c) return c;
    if (this.mix) { const m = this.satMix(key); if (this.satCache.size > 4000) this.satCache.clear(); this.satCache.set(key, m); return m; }
    const A = this.A;
    A.update(PAIR.PQ, key, 0);
    const Tl = A.T(), hl = A.hmass(), rhol = A.rhomass(), mul = A.viscosity(), kl = A.conductivity(), cpl = A.cpmass();
    let sigma = NaN; try { sigma = A.surface_tension?.() ?? NaN; } catch { /* no surface tension model */ }
    A.update(PAIR.PQ, key, 1);
    const s: Sat = { p: key, sigma, glide: 0, Tl, hl, rhol, mul, kl, cpl, Tv: A.T(), hv: A.hmass(), rhov: A.rhomass(), muv: A.viscosity(), kv: A.conductivity(), cpv: A.cpmass() };
    s.glide = s.Tv - s.Tl;
    if (this.satCache.size > 4000) this.satCache.clear();
    this.satCache.set(key, s);
    return s;
  }
  /** largest pressure for the dome of a mixture: CoolProp's two-phase flashes of mixtures near the critical point
   *  are unreliable (and can break its memory) */
  get pMixMax(): number { return 0.85 * this.pc; }
  private gridCache = new Map<number, Sat>();
  private gridFail = new Map<number, unknown>();
  /** mixture dome at p: linear in ln p between two nodes of a grid, each a table T(h) over QS */
  private satMix(p: number): Sat {
    if (p > this.pMixMax) throw new Error('err.mixcrit');
    const u = Math.log(p) / LNP, k = Math.floor(u), w = u - k;
    const s0 = this.gridNode(k), s1 = this.gridNode(k + 1);
    const L = (a: number, b: number) => a + (b - a) * w;
    const r: Sat = { p, Tl: 0, Tv: 0, hl: 0, hv: 0, rhol: 0, rhov: 0, mul: 0, muv: 0, kl: 0, kv: 0, cpl: 0, cpv: 0, sigma: 0, glide: 0 };
    for (const f of ['Tl', 'Tv', 'hl', 'hv', 'rhol', 'rhov', 'mul', 'muv', 'kl', 'kv', 'cpl', 'cpv', 'sigma'] as const) r[f] = L(s0[f], s1[f]);
    r.glide = r.Tv - r.Tl;
    r.tab = { h: s0.tab!.h.map((h, i) => L(h, s1.tab!.h[i])), T: s0.tab!.T.map((T, i) => L(T, s1.tab!.T[i])) };
    return r;
  }
  private gridNode(k: number): Sat {
    const c = this.gridCache.get(k); if (c) return c;
    try { return this.gridNodeSafe(k); } catch (e) {
      // CoolProp's two-phase flashes of some blends fail in a band of pressure (R32/R125 near 26–26.6 bar, R407C
      // bubble line 24.5–27.4 bar): bridge the band by interpolating in ln p between the nearest nodes that solve
      if (String((e as Error)?.message ?? e).startsWith('err.mixcrit')) throw e;
      let lo: Sat | null = null, hi: Sat | null = null, kl = 0, kh = 0;
      for (const d of BRIDGE) { if (lo) break; try { lo = this.gridNodeSafe(k - d); kl = k - d; } catch { /* next */ } }
      for (const d of BRIDGE) { if (hi) break; try { if (Math.exp((k + d) * LNP) > this.pMixMax * 1.05) break; hi = this.gridNodeSafe(k + d); kh = k + d; } catch { /* next */ } }
      if (!lo || !hi) throw e;
      const w = (k - kl) / (kh - kl), L = (x: number, y: number) => x + (y - x) * w;
      const r = { p: Math.exp(k * LNP) } as Sat;
      for (const f of ['Tl', 'Tv', 'hl', 'hv', 'rhol', 'rhov', 'mul', 'muv', 'kl', 'kv', 'cpl', 'cpv', 'sigma'] as const) r[f] = L(lo[f], hi[f]);
      r.glide = r.Tv - r.Tl;
      r.tab = { h: lo.tab!.h.map((h, i) => L(h, hi!.tab!.h[i])), T: lo.tab!.T.map((T, i) => L(T, hi!.tab!.T[i])) };
      this.gridCache.set(k, r);
      return r;
    }
  }
  /** a node by the flashes, once: a node that failed is not tried again (a failed two-phase flash of a mixture
   *  takes long) */
  private gridNodeSafe(k: number): Sat {
    const c = this.gridCache.get(k); if (c) return c;
    if (this.gridFail.has(k)) throw this.gridFail.get(k);
    try { return this.gridNodeRaw(k); } catch (e) {
      this.gridFail.set(k, e);
      throw e;
    }
  }
  private gridNodeRaw(k: number): Sat {
    const c = this.gridCache.get(k); if (c) return c;
    const A = this.A, p = Math.exp(k * LNP);
    const h: number[] = [], T: number[] = [];
    let s = {} as Sat;
    for (const q of QS) {
      A.update(PAIR.PQ, p, q);
      h.push(A.hmass()); T.push(A.T());
      if (q === 0) { s.Tl = A.T(); s.hl = A.hmass(); s.rhol = A.rhomass(); s.cpl = A.cpmass(); const t = this.trans(p, s.Tl, true); s.mul = t.mu; s.kl = t.k; }
      if (q === 1) { s.Tv = A.T(); s.hv = A.hmass(); s.rhov = A.rhomass(); s.cpv = A.cpmass(); const t = this.trans(p, s.Tv, false); s.muv = t.mu; s.kv = t.k; }
    }
    // a PQ flash of a mixture now and then lands on a wrong root: the dome must rise in h and T with q
    for (let i = 1; i < h.length; i++) if (!(h[i] > h[i - 1]) || T[i] < T[i - 1] - 1e-6) throw new Error('err.mixflash');
    s = { ...s, p, glide: s.Tv - s.Tl, sigma: this.sigmaMix(s.Tl), tab: { h, T } };
    this.gridCache.set(k, s);
    return s;
  }
  /** a single-phase mixture state at p, T without CoolProp's p,T flash: its phase stability test breaks the module
   *  for some blends (R407C/F above ~55 °C: "memory access out of bounds"). Secant on the density at T, from rho0
   *  (a density of the same phase close by); leaves the state object at the solution. Throws when it does not
   *  settle on a stable root of that phase. */
  private ptMix(p: number, T: number, rho0: number): void {
    if (!SAFE) try { this.A.update(PAIR.PT, p, T); return; } catch { /* below */ }
    this.ptByRho(p, T, rho0);
  }
  private ptByRho(p: number, T: number, rho0: number): void {
    // p(rho) at T rises through the phase it lands in and is flat (p_sat(T)) inside the dome, so a bracket by
    // steps in rho and regula falsi (Illinois) find the one single-phase root
    const A = this.A, f = (r: number) => { A.update(PAIR.DT, r, T); return A.p() - p; };
    let a = rho0, fa = f(a);
    if (fa === 0) return;
    let b = a, fb = fa, step = 1.02;
    for (let k = 0; k < 120 && Math.sign(fb) === Math.sign(fa); k++) { b = fa < 0 ? b * step : b / step; fb = f(b); step = Math.min(step * 1.15, 1.5); }
    if (Math.sign(fb) === Math.sign(fa)) throw new Error('err.mixflash');
    let side = 0;
    for (let k = 0; k < 80; k++) {
      const c = (a * fb - b * fa) / (fb - fa), fc = f(c);
      if (Math.abs(fc) < 1e-7 * p || Math.abs(b - a) < 1e-11 * c) return;
      if (Math.sign(fc) === Math.sign(fb)) { b = c; fb = fc; if (side === -1) fa /= 2; side = -1; }
      else { a = c; fa = fc; if (side === 1) fb /= 2; side = 1; }
    }
    throw new Error('err.mixflash');
  }
  /** single-phase mixture states by table: a p,T flash of a mixture close to its bubble or dew line takes ~8 ms
   *  (phase stability test), so each node of the pressure grid gets once a run of states below the bubble point and
   *  above the dew point; states between are interpolated linearly in h and in ln p. null outside the runs. */
  private singleMix(p: number, h: number, liquid: boolean): FState | null {
    const u = Math.log(p) / LNP, k = Math.floor(u), w = u - k;
    const a = this.branch(k, liquid), b = this.branch(k + 1, liquid);
    const ra = a && atH(a, h), rb = b && atH(b, h);
    if (!ra || !rb) return null;
    const L = (i: number) => ra[i] + (rb[i] - ra[i]) * w;
    return { p, h, T: L(0), x: NaN, ph: liquid ? 'l' : 'v', rho: L(1), cp: L(2), mu: L(3), k: L(4) };
  }
  private brC = new Map<string, Branch | null>();
  private branch(k: number, liquid: boolean): Branch | null {
    const key = k + (liquid ? 'l' : 'v');
    if (this.brC.has(key)) return this.brC.get(key)!;
    const p = Math.exp(k * LNP), node = this.gridNode(k), A = this.A;
    const br: Branch = { h: [], T: [], rho: [], cp: [], mu: [], k: [] };
    const add = (T: number, h: number, rho: number, cp: number, mu: number, kk: number) => { br.h.push(h); br.T.push(T); br.rho.push(rho); br.cp.push(cp); br.mu.push(mu); br.k.push(kk); };
    const lo = this.mix!.f.some(f => f.spec.name === 'CarbonDioxide') ? 224 : 0;
    // the saturated state opens the run, so that states just off the dome need no flash (CoolProp's p,T flashes of
    // some blends fail there)
    let rhoS = liquid ? node.rhol : node.rhov;
    for (const d of [0.3, 1, 2, 4, 7, 12, 20, 32, 50, 75, 110]) {
      const T = liquid ? node.Tl - d : node.Tv + d;
      if (liquid && T < Math.max(lo, 150)) break;
      try {
        this.ptMix(p, T, rhoS); const B = this.A; rhoS = B.rhomass();
        const hh = B.hmass(), rho = B.rhomass(), c = B.cpmass(), t = this.trans(p, T, liquid);
        if (!(isFinite(hh) && rho > 0 && c > 0 && t.mu > 0 && t.k > 0)) break;
        add(T, hh, rho, c, t.mu, t.k);
      } catch { break; }
    }
    if (liquid) for (const f of ['h', 'T', 'rho', 'cp', 'mu', 'k'] as const) br[f].reverse();
    // a branch must rise in h; a wrong root of a flash ends it
    let n = 1; while (n < br.h.length && br.h[n] > br.h[n - 1]) n++;
    const ok = n >= 2 ? br : null;
    if (ok && n < br.h.length) for (const f of ['h', 'T', 'rho', 'cp', 'mu', 'k'] as const) ok[f] = ok[f].slice(0, n);
    this.brC.set(key, ok);
    return ok;
  }
  /** viscosity and conductivity of the mixture at p, T. Liquid: always from the pure components at T, conductivity
   *  by Filippov (pairwise, mass fractions), viscosity by Arrhenius (ln μ = Σ x ln μ): CoolProp's mixture liquid model
   *  is far off for blends with R32 (R410A conductivity +56 % against the REFPROP-based pseudo-pure fit, R407C
   *  viscosity +34 %), the rules stay within about 10 % for R410A, R407C, R404A, R507A (audit 0.1.5). Vapour: the
   *  CoolProp mixture where it lies near the components (it agrees within a few %), otherwise Wilke and the mole
   *  average. Components without a value at T are left out of the averages. */
  private trans(p: number, T: number, liquid: boolean): { mu: number; k: number } {
    const M = this.mix!, P = M.f.map(f => pureAt(f, p, T, liquid)), x = M.x, w = M.w;
    const okk = P.map(q => q.k > 0 && isFinite(q.k)), okm = P.map(q => q.mu > 0 && isFinite(q.mu));
    const sumW = (f: boolean[], v: number[]) => v.reduce((a, vi, i) => a + (f[i] ? vi : 0), 0);
    if (liquid) {
      const ws = sumW(okk, w), xs = sumW(okm, x);
      let k = 0;
      for (let i = 0; i < P.length; i++) if (okk[i]) k += w[i] / ws * P[i].k;
      for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) if (okk[i] && okk[j]) k -= 0.72 * (w[i] / ws) * (w[j] / ws) * Math.abs(P[i].k - P[j].k);
      const mu = Math.exp(P.reduce((a, q, i) => a + (okm[i] ? x[i] / xs * Math.log(q.mu) : 0), 0));
      return { mu: xs > 0 ? mu : NaN, k: ws > 0 ? k : NaN };
    }
    let mu = NaN, k = NaN;
    try { mu = this.A.viscosity(); } catch { /* no model */ }
    try { k = this.A.conductivity(); } catch { /* no model */ }
    const near = (v: number, f: boolean[], g: (q: { mu: number; k: number }) => number) => {
      const vs = P.filter((_, i) => f[i]).map(g);
      return vs.length > 0 && v > 0 && v >= 0.7 * Math.min(...vs) && v <= 1.3 * Math.max(...vs);
    };
    if (!near(mu, okm, q => q.mu)) {
      // Wilke over the components with a value
      const Mm = M.f.map(f => f.A.molar_mass()), I = P.map((_, i) => i).filter(i => okm[i]);
      const phi = (i: number, j: number) => Math.pow(1 + Math.sqrt(P[i].mu / P[j].mu) * Math.pow(Mm[j] / Mm[i], 0.25), 2) / Math.sqrt(8 * (1 + Mm[i] / Mm[j]));
      mu = I.length ? I.reduce((a, i) => a + x[i] * P[i].mu / I.reduce((b, j) => b + x[j] * phi(i, j), 0), 0) : NaN;
    }
    if (!near(k, okk, q => q.k)) { const xs = sumW(okk, x); k = xs > 0 ? P.reduce((a, q, i) => a + (okk[i] ? x[i] / xs * q.k : 0), 0) : NaN; }
    return { mu, k };
  }
  /** surface tension of the mixture: mole average of the pure components at T (0 above a component's critical T) */
  private sigmaMix(T: number): number {
    const M = this.mix!;
    const one = (f: Fluid) => { if (T >= f.Tc - 0.5) return 0; try { f.A.update(PAIR.QT, 0, T); return f.A.surface_tension?.() ?? NaN; } catch { return NaN; } };
    const v = M.f.reduce((a, f, i) => a + M.x[i] * one(f), 0);
    return v > 0 ? v : NaN;
  }
  /** pressure at the saturation temperature T (K): q = 0 bubble, q = 1 dew */
  pSat(T: number, q: 0 | 1): number {
    if (!this.mix) { this.A.update(PAIR.QT, q, T); return this.A.p(); }
    // a mixture: the QT flash fails now and then inside the normal range (R410A dew at 45 °C) or lands on a wrong
    // root, so it is checked against the dome grid and replaced by the inverse of the grid where needed
    const onDome = (pp: number) => { const st = this.satMix(pp); return q === 1 ? st.Tv : st.Tl; };
    try {
      this.A.update(PAIR.QT, q, T);
      const pp = this.A.p();
      if (pp > 0 && pp <= this.pMixMax && Math.abs(onDome(pp) - T) < 0.3) return pp;
    } catch { /* invert the grid */ }
    // secant on ln p against 1/T (Clausius–Clapeyron), starting from two nodes at moderate pressure; the dome is
    // never evaluated near the critical point (two-phase flashes of a mixture there can break CoolProp's memory)
    const pMax = 0.9 * this.pMixMax;
    let p1 = Math.min(1e5, pMax / 10), p2 = Math.min(1e6, pMax / 2);
    let y1 = 1 / onDome(p1) - 1 / T, y2 = 1 / onDome(p2) - 1 / T;
    for (let k = 0; k < 40; k++) {
      if (Math.abs(y2) < 1e-9) return p2;
      let l = Math.log(p2) - y2 * (Math.log(p2) - Math.log(p1)) / (y2 - y1);
      if (!isFinite(l)) break;
      if (l > Math.log(pMax)) { if (p2 >= pMax * 0.999) throw new Error('err.mixcrit'); l = Math.log(pMax); }
      l = Math.max(Math.log(200), l);
      const pn = Math.exp(l), yn = 1 / onDome(pn) - 1 / T;
      p1 = p2; y1 = y2; p2 = pn; y2 = yn;
    }
    if (Math.abs(y2) * T * T < 0.01) return p2;
    throw new Error('err.mixflash');
  }
  /** enthalpy at p, T (single phase) */
  hPT(p: number, T: number): number {
    if (this.incomp) { this.A.update(PAIR.PT, p, T); return this.A.hmass(); }
    if (this.mix && p < this.pMixMax) { this.mixPT(p, T); return this.A.hmass(); }
    this.A.update(PAIR.PT, p, T); return this.A.hmass();
  }
  /** a mixture state at p, T off the dome, by density from the saturated phase on the same side */
  private mixPT(p: number, T: number): void {
    const s = this.sat(p);
    if (T > s.Tv) this.ptMix(p, T, s.rhov);
    else if (T < s.Tl) this.ptMix(p, T, s.rhol);
    else throw new Error('err.mixflash');
  }
  /** state at p, h */
  ph(p: number, h: number): FState {
    const A = this.A;
    if (this.incomp) {
      // INCOMP: invert h(T) at p by the secant method on the specific heat
      const Tm = A.Tmax();
      A.update(PAIR.PT, p, Tm);
      if (h > A.hmass()) {
        // above the table: properties at its end, the temperature extrapolated. Only for the iterations on the way;
        // the solvers refuse a result up there (liqRange)
        const cpm = A.cpmass();
        return { p, h, T: Tm + (h - A.hmass()) / cpm, x: NaN, ph: 'inc', rho: A.rhomass(), mu: A.viscosity(), k: A.conductivity(), cp: cpm };
      }
      let T = this.lastT ?? 300;
      for (let k = 0; k < 30; k++) {
        A.update(PAIR.PT, p, T);
        const dT = (h - A.hmass()) / A.cpmass();
        T += dT;
        if (Math.abs(dT) < 1e-6) break;
      }
      this.lastT = T;
      A.update(PAIR.PT, p, T);
      return { p, h, T, x: NaN, ph: 'inc', rho: A.rhomass(), mu: A.viscosity(), k: A.conductivity(), cp: A.cpmass() };
    }
    if (this.mix && p >= this.pMixMax) throw new Error('err.mixcrit');
    if (p < this.pc * 0.999) {
      const s = this.sat(p);
      const x = (h - s.hl) / (s.hv - s.hl);
      if (x > 0 && x < 1) {
        const T = s.tab ? interp(s.tab.h, s.tab.T, h) : s.Tl + (s.Tv - s.Tl) * x;
        const rho = 1 / (x / s.rhov + (1 - x) / s.rhol);
        return { p, h, T, x, ph: 'tp', rho, mu: s.mul, k: s.kl, cp: Infinity, sat: s };
      }
      // on the saturation line itself (within round-off): the saturated phase
      if (x > -1e-5 && x <= 0) return { p, h, T: s.Tl, x, ph: 'l', rho: s.rhol, mu: s.mul, k: s.kl, cp: s.cpl, sat: s };
      if (x >= 1 && x < 1 + 1e-5) return { p, h, T: s.Tv, x, ph: 'v', rho: s.rhov, mu: s.muv, k: s.kv, cp: s.cpv, sat: s };
      if (this.mix) {
        const r = this.singleMix(p, h, x <= 0); if (r) { r.x = x; r.sat = s; return r; }
        // beyond the tables: Newton on T over density-temperature states (no p,T or p,h flash of the mixture)
        const liq = x <= 0, Ts = liq ? s.Tl : s.Tv, hs = liq ? s.hl : s.hv;
        let T = Ts + (h - hs) / (liq ? s.cpl : s.cpv), rho = liq ? s.rhol : s.rhov, done = false;
        try {
          for (let k = 0; k < 30 && !done; k++) {
            if (liq ? T >= Ts : T <= Ts) T = liq ? Ts - 0.1 : Ts + 0.1;
            this.ptMix(p, T, rho); rho = this.A.rhomass();
            const dT = (h - this.A.hmass()) / this.A.cpmass();
            if (!isFinite(dT)) break;
            T += Math.max(-30, Math.min(30, dT));
            done = Math.abs(dT) < 1e-4;
          }
        } catch { done = false; }
        if (done && (liq ? T < Ts : T > Ts)) {
          this.ptMix(p, T, rho);
          const t = this.trans(p, T, liq);
          return { p, h, T, x, ph: liq ? 'l' : 'v', rho: this.A.rhomass(), mu: t.mu, k: t.k, cp: this.A.cpmass(), sat: s };
        }
        if (x < -0.3 || x > 1.3) throw new Error('err.mixflash');
        const cps = liq ? s.cpl : s.cpv;
        return { p, h, T: Ts + (h - hs) / cps, x, ph: liq ? 'l' : 'v', rho: liq ? s.rhol : s.rhov, mu: liq ? s.mul : s.muv, k: liq ? s.kl : s.kv, cp: cps, sat: s };
      }
      let T: number;
      try { T = this.tOfPH(p, h, x <= 0 ? s.Tl : s.Tv, x <= 0 ? -1 : 1); } catch (e) {
        // a mixture state the flashes cannot reach, just off the dome: from the saturated phase and its c_p
        if (!this.mix || x < -0.3 || x > 1.3) throw e;
        const liq = x <= 0, Ts = liq ? s.Tl : s.Tv, hs = liq ? s.hl : s.hv, cps = liq ? s.cpl : s.cpv;
        return { p, h, T: Ts + (h - hs) / cps, x, ph: liq ? 'l' : 'v', rho: liq ? s.rhol : s.rhov, mu: liq ? s.mul : s.muv, k: liq ? s.kl : s.kv, cp: cps, sat: s };
      }
      if (this.mix) { const rho = A.rhomass(), cpm = A.cpmass(), t = this.trans(p, T, x <= 0); return { p, h, T, x, ph: x <= 0 ? 'l' : 'v', rho, mu: t.mu, k: t.k, cp: cpm, sat: s }; }
      return { p, h, T, x, ph: x <= 0 ? 'l' : 'v', rho: A.rhomass(), mu: A.viscosity(), k: A.conductivity(), cp: A.cpmass(), sat: s };
    }
    const T = this.tOfPH(p, h, NaN, 0);
    return { p, h, T, x: NaN, ph: 'sc', rho: A.rhomass(), mu: A.viscosity(), k: A.conductivity(), cp: A.cpmass() };
  }
  private hintT = NaN;
  /** temperature at p, h in a single-phase region by Newton steps on p,T states (several times faster than the
   *  p,h flash); leaves the state object at the solution. side: -1 liquid (T below Tb), 1 vapour (above Tb). */
  private tOfPH(p: number, h: number, Tb: number, side: number): number {
    const A = this.A;
    let T = this.hintT;
    if (!isFinite(T) || (side < 0 && T >= Tb) || (side > 0 && T <= Tb)) {
      A.update(PAIR.HP, h, p); this.hintT = A.T(); return this.hintT;
    }
    try { for (let k = 0; k < 12; k++) {
      A.update(PAIR.PT, p, T);
      const dh = h - A.hmass();
      if (Math.abs(dh) < 1e-3 * Math.max(1, Math.abs(h)) * 1e-3 + 1e-3) { this.hintT = T; return T; }
      let dT = dh / A.cpmass();
      if (!isFinite(dT)) break;
      dT = Math.max(-20, Math.min(20, dT));
      let Tn = T + dT;
      if (side < 0 && Tn >= Tb - 1e-3) Tn = Math.max((T + Tb) / 2, T) - 0;
      if (side > 0 && Tn <= Tb + 1e-3) Tn = Math.min((T + Tb) / 2, T);
      if (side !== 0 && Math.abs(Tn - Tb) < 1e-3) break;
      T = Tn;
    } } catch { /* close to the saturation line: the p,h flash below */ }
    A.update(PAIR.HP, h, p); this.hintT = A.T(); return this.hintT;
  }
  /** a temperature close to the coming states (speeds up the next single-phase state) */
  hint(T: number) { this.hintT = T; }
  private lastT: number | undefined;
  /** properties at p, T (single phase), for the wall temperature in supercritical flow */
  propsPT(p: number, T: number): { rho: number; mu: number; k: number; cp: number; h: number } {
    if (this.mix && p < this.pMixMax) this.mixPT(p, T); else this.A.update(PAIR.PT, p, T);
    const A = this.A;
    if (this.mix) { const rho = A.rhomass(), cpm = A.cpmass(), h = A.hmass(), t = this.trans(p, T, T < this.Tc); return { rho, mu: t.mu, k: t.k, cp: cpm, h }; }
    return { rho: A.rhomass(), mu: A.viscosity(), k: A.conductivity(), cp: A.cpmass(), h: A.hmass() };
  }
}

interface Branch { h: number[]; T: number[]; rho: number[]; cp: number[]; mu: number[]; k: number[] }
/** T, rho, cp, mu, k at h on a branch, or null outside it */
function atH(b: Branch, h: number): number[] | null {
  const xs = b.h, n = xs.length;
  if (h < xs[0] || h > xs[n - 1]) return null;
  let i = 1; while (i < n - 1 && xs[i] < h) i++;
  const w = (h - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return [b.T, b.rho, b.cp, b.mu, b.k].map(y => y[i - 1] + (y[i] - y[i - 1]) * w);
}
/** linear interpolation of y(x) on increasing x, clamped */
function interp(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 1; while (xs[i] < x) i++;
  return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
}
/** transport properties of a pure component at T as the liquid or the vapour (saturated where the pure fluid at p
 *  would be in the other phase) */
function pureAt(f: Fluid, p: number, T: number, liquid: boolean): { mu: number; k: number } {
  const A = f.A;
  try {
    if (T >= f.Tc - 0.5) { A.update(PAIR.PT, p, T); }
    else {
      const ps = f.pSat(T, liquid ? 0 : 1);
      if (liquid ? p > ps * 1.001 : p < ps * 0.999) A.update(PAIR.PT, p, T);
      else A.update(PAIR.QT, liquid ? 0 : 1, T);
    }
    return { mu: A.viscosity(), k: A.conductivity() };
  } catch { return { mu: NaN, k: NaN }; }
}

/** pairs without CoolProp interaction parameters that now run on the linear mixing rule (critical temperatures and
 *  volumes linear in composition) */
const EST = new Set<string>();
const pairKey = (a: string, b: string) => [a, b].sort().join('&');
function estimatePairs(ids: string[]): boolean {
  const M = cp();
  if (!M.apply_simple_mixing_rule || !M.get_fluid_param_string) return false;
  let any = false;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    try { M.apply_simple_mixing_rule(M.get_fluid_param_string(ids[i], 'CAS'), M.get_fluid_param_string(ids[j], 'CAS'), 'linear'); EST.add(pairKey(ids[i], ids[j])); any = true; }
    catch { /* the pair has data (or is estimated already) */ }
  }
  return any || ids.some((a, k) => ids.slice(k + 1).some(b => EST.has(pairKey(a, b))));
}

const POOL = new Map<string, Fluid>();
/** steps (grid nodes) to the nodes that bridge a band of failed flashes */
const BRIDGE = [1, 2, 3, 5, 8, 12, 16, 22, 30, 40, 55, 70, 90];
/** a calculation with one retry on a fresh CoolProp module: some mixture flashes make the module write outside its
 *  memory ("memory access out of bounds", or wrong numbers afterwards); the fluids made on the broken module are
 *  dropped. A failure that is not CoolProp's is returned as it is. */
export async function withCP<T extends { ok: boolean; err?: string }>(f: () => T): Promise<T> {
  let r: T | undefined, thrown: unknown;
  try { r = f(); } catch (e) { thrown = e; }
  const broken = (thrown !== undefined && /memory access|unreachable|RuntimeError|abort/i.test(String((thrown as Error)?.message ?? thrown)))
    || (r && !r.ok && /memory access|unreachable|RuntimeError|abort/i.test(r.err ?? '')) || !cpHealthy();
  if (!broken) { if (thrown !== undefined) throw thrown; return r!; }
  if (!(await reloadCP())) { if (thrown !== undefined) throw thrown; return r!; }
  for (const fl of POOL.values()) fl.dispose();
  POOL.clear();
  // the same flashes would break it again: this time single-phase mixture states without CoolProp's p,T flash
  SAFE = true;
  try { return f(); } finally { SAFE = false; for (const fl of POOL.values()) fl.dispose(); POOL.clear(); }
}
/** retry after a broken module: single-phase mixture states by density (slower, no p,T flash) */
let SAFE = false;
/** a fluid object, kept for later calculations (making a CoolProp state for a fluid the first time is slow) */
export function getFluid(spec: FluidSpec): Fluid {
  const key = (spec.incomp ? 'INCOMP::' : '') + spec.name + '|' + (spec.frac ?? '') + (spec.mix ? '|' + spec.mix.w.map(v => +v.toFixed(6)).join('/') : '');
  let f = POOL.get(key);
  if (!f) { f = new Fluid(spec); POOL.set(key, f); }
  return f;
}
/** tests: single-phase mixture states by density only */
export function safeMixStates(on: boolean): void { SAFE = on; }
/** molar mass, g/mol; 0 for an incompressible liquid (mass-based in CoolProp) */
export function molarMass(F: Fluid): number {
  try { return F.A.molar_mass() * 1e3; } catch { return 0; }
}
