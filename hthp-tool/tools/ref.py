"""Independent reference for the single-stage cycle (fixed high pressure, optional IHX): CoolProp (p, h) flashes only,
no isobar tables. Same model as src/core/cycle.ts: counterflow evaporator and gas cooler with a minimum approach,
evaporator outlet = dew + SH, gas-cooler outlet = lowest enthalpy that keeps the pinch, IHX eps on the smaller ideal duty.
Usage: python3 tools/ref.py > tests/ref.json"""
import json, sys
import CoolProp.CoolProp as CPm
from CoolProp import AbstractState
import CoolProp as CP
TK = 273.15
W = AbstractState('HEOS', 'Water')
def hw(T): W.update(CP.PT_INPUTS, 20e5, T + TK); return W.hmass()
def Tw(h): W.update(CP.HmassP_INPUTS, h, 20e5); return W.T() - TK
NAMES = {'R290': 'Propane', 'R601': 'n-Pentane', 'R600': 'n-Butane', 'R717': 'Ammonia', 'R134a': 'R134a', 'R1233zd(E)': 'R1233zd(E)'}
def fluid(ids, w):
    A = AbstractState('HEOS', '&'.join(NAMES[i] for i in ids))
    if len(ids) > 1: A.set_mass_fractions(w)
    return A
def T_ph(A, p, h): A.update(CP.HmassP_INPUTS, h, p); return A.T() - TK
def s_ph(A, p, h): A.update(CP.HmassP_INPUTS, h, p); return A.smass()
def h_pT(A, p, T): A.update(CP.PT_INPUTS, p, T + TK); return A.hmass()
def h_ps(A, p, s): A.update(CP.PSmass_INPUTS, p, s); return A.hmass()
def dew(A, p): A.update(CP.PQ_INPUTS, p, 1); return A.T() - TK, A.hmass()
def pdew(A, T): A.update(CP.QT_INPUTS, 1, T + TK); return A.p()
N = 400
def minapp(hot, cold, extra=()):
    xs = [k / N for k in range(N + 1)] + [x for x in extra if 0 < x < 1]
    return min(hot(x) - cold(x) for x in xs)
def satfr(A, p, ha, hb):
    try:
        A.update(CP.PQ_INPUTS, p, 0); b = A.hmass(); A.update(CP.PQ_INPUTS, p, 1); d = A.hmass()
        return [(b - ha) / (hb - ha), (d - ha) / (hb - ha)]
    except Exception: return []
def case(c):
    A = fluid(c['ids'], c['w'])
    pc = c['pc'] * 1e5
    hsi, hso, hwi, hwo = hw(c['Tsi']), hw(c['Tso']), hw(c['Twi']), hw(c['Two'])
    src = lambda x: Tw(hso + x * (hsi - hso))
    sink = lambda x: Tw(hwi + x * (hwo - hwi))
    def evap(h4):
        def test(pe):
            Td, hd = dew(A, pe)
            h1e = h_pT(A, pe, Td + c['SH']) if c['SH'] > 0 else hd
            if h1e <= h4: return -1e3
            return minapp(src, lambda x: T_ph(A, pe, h4 + x * (h1e - h4)), satfr(A, pe, h4, h1e)) - c['dTe']
        lo, hi = pdew(A, c['Tso'] - c['dTe'] - 60), pdew(A, c['Tsi'] - c['dTe'] - c['SH'])
        if test(hi) >= 0: lo = hi
        for _ in range(45):
            m = (lo * hi) ** 0.5
            if test(m) >= 0: lo = m
            else: hi = m
        Td, hd = dew(A, lo)
        return lo, (h_pT(A, lo, Td + c['SH']) if c['SH'] > 0 else hd)
    def gc(h2):
        g = lambda h3: minapp(lambda x: T_ph(A, pc, h3 + x * (h2 - h3)), sink, satfr(A, pc, h3, h2)) - c['dTc']
        lo, hi = h_pT(A, pc, c['Twi']), h2 - 1
        if g(lo) >= 0: return lo
        for _ in range(45):
            m = (lo + hi) / 2
            if g(m) >= 0: hi = m
            else: lo = m
        return hi
    eps = c.get('eps', 0)
    h4 = h_pT(A, pc, c['Twi'] + c['dTc']); q = 0
    for it in range(30):
        pe, h1e = evap(h4)
        def F(q):
            h1 = h1e + q
            h2 = h1 + (h_ps(A, pc, s_ph(A, pe, h1)) - h1) / c['eta']
            h3 = gc(h2)
            if eps <= 0: return 0
            T3, T1 = T_ph(A, pc, h3), T_ph(A, pe, h1e)
            return eps * min(h3 - h_pT(A, pc, T1), h_pT(A, pe, T3) - h1e) if T3 > T1 else 0
        conv = False
        for j in range(30):
            qn = F(q)
            if abs(qn - q) < 0.01: q = qn; conv = True; break
            q = qn
        if not conv:
            # below pc the substitution can oscillate between two states: bisection on F(q) - q, which falls with q
            lo, hi = 0.0, F(0.0)
            for _ in range(80):
                m = (lo + hi) / 2
                if F(m) > m: lo = m
                else: hi = m
                if hi - lo < 0.005: break
            q = F(hi)
        h1 = h1e + q; h2 = h1 + (h_ps(A, pc, s_ph(A, pe, h1)) - h1) / c['eta']; h3 = gc(h2)
        h4n = h3 - q
        if abs(h4n - h4) < 0.05: h4 = h4n; break
        h4 = h4n
    return dict(case=c, COP=(h2 - h3) / (h2 - h1), pe=pe / 1e5, T2=T_ph(A, pc, h2), h3=h3)
CASES = [
    dict(ids=['R290'], w=[1], pc=60, Tsi=35, Tso=30, dTe=5, SH=10, Twi=70, Two=130, dTc=3, eta=0.7),
    dict(ids=['R290'], w=[1], pc=50, Tsi=35, Tso=30, dTe=5, SH=10, Twi=70, Two=130, dTc=3, eta=0.7, eps=0.5),
    dict(ids=['R290'], w=[1], pc=35, Tsi=40, Tso=25, dTe=3, SH=5, Twi=50, Two=90, dTc=3, eta=0.65),
    dict(ids=['R600'], w=[1], pc=21, Tsi=35, Tso=30, dTe=5, SH=10, Twi=70, Two=110, dTc=3, eta=0.7),
    dict(ids=['R717'], w=[1], pc=66, Tsi=35, Tso=30, dTe=5, SH=5, Twi=70, Two=120, dTc=3, eta=0.75),
    dict(ids=['R134a'], w=[1], pc=45, Tsi=35, Tso=30, dTe=5, SH=10, Twi=70, Two=130, dTc=3, eta=0.7, eps=0.3),
    dict(ids=['R290', 'R601'], w=[0.9, 0.1], pc=50, Tsi=35, Tso=30, dTe=5, SH=10, Twi=70, Two=130, dTc=3, eta=0.7),
    dict(ids=['R290', 'R600'], w=[0.7, 0.3], pc=40, Tsi=45, Tso=25, dTe=4, SH=8, Twi=60, Two=120, dTc=3, eta=0.7),
    # below pc with the IHX: the plain substitution on the IHX duty oscillates here (bisection takes over)
    dict(ids=['R290'], w=[1], pc=33.65, Tsi=35, Tso=30, dTe=5, SH=5, Twi=40, Two=90, dTc=5, eta=0.7, eps=0.5),
    dict(ids=['R290'], w=[1], pc=32.5, Tsi=35, Tso=30, dTe=5, SH=5, Twi=40, Two=90, dTc=5, eta=0.7, eps=0.5),
]
print(json.dumps([case(c) for c in CASES], indent=1))
