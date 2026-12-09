"""Exact CoolProp values on a wide sample of CO2 states for checking the property tables -> out/props_ref.json"""
import json, os, numpy as np, CoolProp as CP
TK = 273.15; A = CP.AbstractState('HEOS', 'CO2'); rng = np.random.default_rng(7)
def state(p, h):
    try: A.update(CP.HmassP_INPUTS, h, p)
    except ValueError: return None
    if A.T() < 218: return None
    two = bool(A.phase() == CP.iphase_twophase)
    if two:
        x = A.Q(); T = A.T() - TK; s_ = A.smass(); v = 1 / A.rhomass()
        A.update(CP.PQ_INPUTS, p, 0); ml = A.viscosity(); A.update(CP.PQ_INPUTS, p, 1); mv = A.viscosity()
        mu = 1 / (x / mv + (1 - x) / ml)
        return dict(p=p, h=h, T=T, s=s_, v=v, mu=mu, two=True)
    return dict(p=p, h=h, T=A.T() - TK, s=A.smass(), v=1 / A.rhomass(), mu=A.viscosity(), two=False)
pts = [state(float(np.exp(rng.uniform(np.log(7e5), np.log(195e5)))), float(rng.uniform(120e3, 740e3))) for _ in range(12000)]
gc = [state(float(rng.uniform(74e5, 190e5)), float(rng.uniform(220e3, 420e3))) for _ in range(6000)]   # gas cooler, near the pseudo-critical line
sat = []
for t in np.linspace(-50, 30.9, 400):
    A.update(CP.QT_INPUTS, 0, t + TK); p, hl, sl = A.p(), A.hmass(), A.smass()
    A.update(CP.QT_INPUTS, 1, t + TK); sat.append(dict(T=float(t), p=p, hl=hl, sl=sl, hv=A.hmass(), sv=A.smass()))
os.makedirs('out', exist_ok=True)
json.dump(dict(pts=[q for q in pts if q], gc=[q for q in gc if q], sat=sat), open('out/props_ref.json', 'w'))
