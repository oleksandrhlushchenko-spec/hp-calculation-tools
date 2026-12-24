# Independent calculation of the critical discharge path of the office example (rectangular trunk, no leakage), written
# apart from the program: fluids 1.3 for friction, transitions and tees, Idelchik's bend by hand. Prints tests/ref_path.json
import json, math
from fluids.friction import Colebrook
from fluids.fittings import contraction_conical, diffuser_conical, K_branch_diverging_Crane, K_run_diverging_Crane
T = 18 + 273.15; rho = 101325 / (287.05 * T); mu = 1.716e-5 * (T / 273.15) ** 1.5 * (273.15 + 110.4) / (T + 110.4)
class Duct:
    def __init__(s, Q, w, h=None):
        s.A = w * h if h else math.pi * w * w / 4
        s.D = 2 * w * h / (w + h) if h else w
        s.w, s.h = w, h; s.v = Q / 3600 * T / 293.15 / s.A; s.pd = rho * s.v ** 2 / 2; s.Re = rho * s.v * s.D / mu; s.f = Colebrook(s.Re, 1e-4 / s.D)
    def fr(s, L): return s.f * L / s.D * s.pd
    def bend(s, inplane, across):
        C = 1 if s.h is None else 0.85 + 0.125 / (across / inplane)
        A = 0.9 * math.sin(math.radians(70)) + (0.7 + 0.35 * 100 / 90 - 0.9 * math.sin(math.radians(70))) * 2 / 3   # between 70 and 100 degrees
        return 0.21 * C * A * max(1, 11.5 / s.Re ** 0.19) * s.pd
eq = lambda d: math.sqrt(4 * d.A / math.pi)
s1 = Duct(2800, .5, .3); s2 = Duct(2100, .4, .25); s3 = Duct(350, .25)
r = {}
r['s1'] = s1.fr(7) + 20 + 2 * s1.bend(.3, .5)
q = 700 / 2800; f = s3.A / s1.A; M = 0.4 if f <= 0.4 else 2 * (2 * q - 1)
r['s2'] = s2.fr(4) + M * q * q * s1.pd + contraction_conical(eq(s1), eq(s2), fd=s2.f, angle=30, method='Rennels') * s2.pd
r['s3'] = s3.fr(4.4) + K_branch_diverging_Crane(eq(s2), eq(s3), 1750, 350, 90) * s2.pd + s3.bend(1, 1) + 25
r['sum'] = r['s1'] + r['s2'] + r['s3']; r['v1'] = s1.v; r['R2'] = s2.fr(1)
print(json.dumps(r))
