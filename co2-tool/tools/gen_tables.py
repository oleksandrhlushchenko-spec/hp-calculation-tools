"""Property tables for the core of the CO2 calculation tool (CO2 and water), built with CoolProp (HEOS).
Run:  python3 tools/gen_tables.py [NP NH]  ->  src/data/tables.json
The app itself does not need Python or CoolProp: it interpolates these tables."""
import json, base64, os, sys
import numpy as np, CoolProp as CP

TK = 273.15
A = CP.AbstractState('HEOS', 'CO2')
W = CP.AbstractState('HEOS', 'Water')
Tc, pc = A.T_critical() - TK, A.p_critical()
A.update(CP.PT_INPUTS, pc, Tc + TK + 1e-4)
hc, sc = A.hmass(), A.smass()

def q16(a, log=False):
    """16-bit quantisation (linear or in the logarithm)"""
    v = np.log(np.asarray(a, dtype='f8')) if log else np.asarray(a, dtype='f8')
    lo, hi = float(v.min()), float(v.max())
    code = np.round((v - lo) / (hi - lo) * 65535).astype('<u2')
    return dict(b=base64.b64encode(code.tobytes()).decode(), lo=lo, hi=hi, log=log)
def r(a, n=4):
    return [round(float(x), n) for x in a]

# --- saturation line (denser near the critical point)
Ts = np.concatenate([np.arange(-56, 25, 0.5), np.arange(25, 30, 0.1), np.arange(30, Tc - 0.01, 0.01)])
sat = dict(T=[], p=[], hl=[], hv=[], sl=[], sv=[], vl=[], vv=[], ml=[], mv=[])
for t in Ts:
    A.update(CP.QT_INPUTS, 0, t + TK); p, hl, sl, vl, ml = A.p(), A.hmass(), A.smass(), 1 / A.rhomass(), A.viscosity()
    A.update(CP.QT_INPUTS, 1, t + TK); hv, sv, vv, mv = A.hmass(), A.smass(), 1 / A.rhomass(), A.viscosity()
    for k, v in zip(sat, (t, p, hl, hv, sl, sv, vl, vv, ml, mv)): sat[k].append(v)
A.update(CP.PT_INPUTS, pc, Tc + TK + 1e-4); vc, mc_ = 1 / A.rhomass(), A.viscosity()
for k, v in zip(sat, (Tc, pc, hc, hc, sc, sc, vc, vc, mc_, mc_)): sat[k].append(v)

# --- single-phase / two-phase grid T(p,h), s(p,h), v(p,h): p logarithmic, h linear
NP = int(sys.argv[1]) if len(sys.argv) > 1 else 300
NH = int(sys.argv[2]) if len(sys.argv) > 2 else 651
P0, P1, H0, H1 = 6e5, 200e5, 70e3, 760e3
pg = np.exp(np.linspace(np.log(P0), np.log(P1), NP)); hg = np.linspace(H0, H1, NH)
Tg = np.empty((NP, NH)); Sg = np.empty((NP, NH)); Vg = np.empty((NP, NH)); Mg = np.empty((NP, NH))
TMIN = A.Ttriple() + 0.6
for i, p in enumerate(pg):
    # below the triple-point liquid (never used by the cycle) the values are extrapolated with the liquid cp
    A.specify_phase(CP.iphase_liquid); A.update(CP.PT_INPUTS, p, TMIN); A.unspecify_phase()
    hmin, smin, vmin, cpmin, mumin = A.hmass(), A.smass(), 1 / A.rhomass(), A.cpmass(), A.viscosity()
    for j, h in enumerate(hg):
        if h < hmin:
            Tg[i, j] = TMIN - TK + (h - hmin) / cpmin; Sg[i, j] = smin + (h - hmin) / TMIN; Vg[i, j] = vmin; Mg[i, j] = mumin; continue
        try: A.update(CP.HmassP_INPUTS, h, p)
        except ValueError: Tg[i, j] = TMIN - TK + (h - hmin) / cpmin; Sg[i, j] = smin + (h - hmin) / TMIN; Vg[i, j] = vmin; Mg[i, j] = mumin; continue
        Tg[i, j] = A.T() - TK; Sg[i, j] = A.smass(); Vg[i, j] = 1 / A.rhomass()
        try: Mg[i, j] = A.viscosity()
        except ValueError: Mg[i, j] = Mg[i, j - 1] if j else 1e-4

# --- water h(T), s(T) at 10 bar
WT = np.arange(0, 176, 1.0); wh, ws = [], []
for t in WT:
    W.update(CP.PT_INPUTS, 10e5, t + TK); wh.append(W.hmass()); ws.append(W.smass())
water = dict(T0=0.0, dT=1.0, h=r(wh, 2), s=r(ws, 4))

# --- background curves for the diagrams
def isotherm(t):
    pts, psat = [], None
    if t < Tc:
        A.update(CP.QT_INPUTS, 0, t + TK); psat, hl = A.p(), A.hmass()
        A.update(CP.QT_INPUTS, 1, t + TK); hv = A.hmass()
    for p in np.exp(np.linspace(np.log(P1), np.log(P0), 120)):
        if psat is not None and abs(p / psat - 1) < 0.01: continue
        if psat is not None and pts and pts[-1][1] > psat > p: pts += [(hl, psat), (hv, psat)]
        A.update(CP.PT_INPUTS, p, t + TK); h = A.hmass()
        if H0 <= h <= H1: pts.append((h, p))
    return dict(T=t, h=r([a for a, _ in pts], 0), p=r([b for _, b in pts], 0))
def isobar(p):
    S, T = [], []
    for h in np.linspace(90e3, H1, 200):
        try: A.update(CP.HmassP_INPUTS, h, p)
        except ValueError: continue
        if A.T() < TMIN: continue
        S.append(A.smass()); T.append(A.T() - TK)
    return dict(p=p, s=r(S, 1), T=r(T, 2))
bg = dict(isotherms=[isotherm(t) for t in (-40, -20, 0, 20, 31, 40, 60, 80, 100, 120, 140, 160, 180)],
          isobars=[isobar(p * 1e5) for p in (10, 20, 30, 40, 50, 60, 74, 90, 110, 130, 160, 200)])

out = dict(meta=dict(fluid='CO2', source='CoolProp ' + CP.__version__ + ' HEOS', Tc=Tc, pc=pc, hc=hc, sc=sc),
           sat={k: [float('%.5g' % x) for x in v] if k in ('ml', 'mv') else r(v, 6 if k in ('vl', 'vv') else 3 if k in ('T', 'sl', 'sv') else 1) for k, v in sat.items()},
           grid=dict(NP=NP, NH=NH, lnP0=float(np.log(P0)), lnP1=float(np.log(P1)), H0=H0, H1=H1, T=q16(Tg), S=q16(Sg), V=q16(Vg, True), M=q16(Mg, True)),
           water=water, bg=bg)
dst = os.path.join(os.path.dirname(__file__), '..', 'src', 'data', 'tables.json')
os.makedirs(os.path.dirname(dst), exist_ok=True)
json.dump(out, open(dst, 'w'), separators=(',', ':'))
print('written', os.path.getsize(dst) // 1024, 'KB; Tc', round(Tc, 3), 'pc', round(pc / 1e5, 3))
