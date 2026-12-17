#!/usr/bin/env python3
"""Compressor models files for the CO2 calculation tool and the HTHP Calculation tool, made from your own table of
EN 12900 polynomials (see README.md in this folder).

    python make_compressor_files.py my_compressors.xlsx            # a workbook with the sheets models, polynomials, envelope
    python make_compressor_files.py my_folder/                     # or a folder with models.csv, polynomials.csv, envelope.csv
    python make_compressor_files.py my_compressors.xlsx -o out/    # where to write the two files (default: here)

Writes
  co2-tool-compressors.json   R744 models rated at 10 K suction superheat: the polynomials and limits as they are
  hthp-tool-compressors.json  every model with a displacement: volumetric and isentropic efficiency maps fitted to the
                              polynomials over the application limits on the rating fluid (CoolProp)

Needs Python 3.9+, numpy and CoolProp (pip install numpy CoolProp); openpyxl for .xlsx (pip install openpyxl).
MIT licence, part of https://github.com/oleksandrhlushchenko-spec/hp-calculation-tools
"""
import argparse, csv, json, math, os, re, sys
from collections import OrderedDict

try:
    import numpy as np
    import CoolProp.CoolProp as CP
except ImportError:
    sys.exit('This script needs numpy and CoolProp: pip install numpy CoolProp')

KINDS = {'T', 'S'}
QTY = {'m_kg_h', 'Q_W', 'P_W'}


# ------------------------------------------------------------------ reading the table
def num(v):
    """a number from a cell: empty -> None; decimal comma accepted"""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace('\u00a0', '').replace(' ', '')
    if not s:
        return None
    s = s.replace(',', '.')
    try:
        return float(s)
    except ValueError:
        raise ValueError(f'not a number: {v!r}')


def txt(v):
    return '' if v is None else str(v).strip()


def read_csv(path):
    with open(path, encoding='utf-8-sig', newline='') as f:
        head = f.read(4096); f.seek(0)
        delim = ';' if head.count(';') > head.count(',') else ','
        rows = list(csv.reader(f, delimiter=delim))
    return rows


def read_xlsx(path, sheet):
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    if sheet not in wb.sheetnames:
        sys.exit(f'{path}: no sheet "{sheet}"')
    return [list(r) for r in wb[sheet].iter_rows(values_only=True)]


def table(src, name):
    """rows of one table as dicts (header in the first row; empty rows and rows starting with # skipped), with the
    row number for messages"""
    if os.path.isdir(src):
        p = os.path.join(src, name + '.csv')
        if not os.path.exists(p):
            sys.exit(f'{src}: no {name}.csv')
        rows = read_csv(p)
    else:
        rows = read_xlsx(src, name)
    if not rows:
        return []
    head = [txt(h) for h in rows[0]]
    out = []
    for n, r in enumerate(rows[1:], start=2):
        vals = [x for x in r if txt(x)]
        if not vals or txt(r[0]).startswith('#'):
            continue
        out.append((n, {h: (r[k] if k < len(r) else None) for k, h in enumerate(head) if h}))
    return out


# ------------------------------------------------------------------ properties
def cpn(rf):
    return 'CO2' if rf.upper() in ('R744', 'CO2') else rf


def psat(fl, t, q=1):
    return CP.PropsSI('P', 'T', t + 273.15, 'Q', q, fl)


def tsat(fl, p, q=1):
    return CP.PropsSI('T', 'P', p, 'Q', q, fl) - 273.15


def poly10(c, t, x):
    return (c[0] + c[1] * t + c[2] * x + c[3] * t * t + c[4] * t * x + c[5] * x * x + c[6] * t ** 3
            + c[7] * x * t * t + c[8] * t * x * x + c[9] * x ** 3)


def inside(poly, x, y):
    r = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]; xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            r = not r
        j = i
    return r


def grid(poly, nx, ny):
    xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
    out = []
    for i in range(nx + 1):
        for j in range(ny + 1):
            x = min(xs) + (max(xs) - min(xs)) * i / nx
            y = min(ys) + (max(ys) - min(ys)) * j / ny
            if inside(poly, x, y):
                out.append((x, y))
    return out


def densify(poly, n=4):
    out = []
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        for k in range(n):
            u = k / n
            out.append((a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u))
    return out


# ------------------------------------------------------------------ one model
class Model:
    def __init__(self, n, r):
        self.row = n
        self.maker = txt(r.get('maker')); self.m = txt(r.get('model')); self.ser = txt(r.get('series'))
        self.kind = txt(r.get('kind')).upper()
        self.rf = txt(r.get('refrigerant')); self.fl = cpn(self.rf) if self.rf else ''
        self.vol = num(r.get('displacement_m3h'))
        self.sh = num(r.get('rating_superheat_K')); self.tg = num(r.get('rating_suction_gas_C'))
        self.sub = num(r.get('rating_subcooling_K')) or 0.0
        self.pmot = num(r.get('motor_max_power_kW'))
        self.f = (num(r.get('f_min_Hz')), num(r.get('f_max_Hz')))
        self.cn = (txt(r.get('suction_connection')), num(r.get('suction_od_mm')), txt(r.get('discharge_connection')), num(r.get('discharge_od_mm')))
        self.source = txt(r.get('source')); self.label = txt(r.get('limits_label'))
        self.polys = {}      # 'tc' / 'pd' -> {'to': [a, b], 'x': [a, b], 'm_kg_h': [...], 'Q_W': [...], 'P_W': [...]}
        self.env = None      # {'x': 'to' | 'ps', 'y': 'tc' | 'pd', 'pts': [(x, y)]}
        if self.sh is None and self.tg is None:
            self.sh = 10.0

    def tin(self, to):
        """suction temperature of the rating, C"""
        return to + self.sh if self.sh is not None else max(self.tg, to + 5)

    def check(self):
        if not self.maker or not self.m:
            return 'maker and model are needed'
        if self.kind not in KINDS:
            return 'kind must be T (transcritical) or S (subcritical)'
        if not self.rf:
            return 'refrigerant is needed'
        try:
            CP.PropsSI('Tcrit', self.fl)
        except Exception:
            return f'CoolProp does not know the refrigerant {self.rf!r}'
        if not self.polys:
            return 'no polynomials'
        for x, p in self.polys.items():
            if 'P_W' not in p or ('m_kg_h' not in p and 'Q_W' not in p):
                return f'polynomial x = {x}: power P_W and mass flow m_kg_h (or capacity Q_W) are needed'
            if 'm_kg_h' not in p and x == 'pd':
                return 'a transcritical polynomial (x = pd) needs the mass flow m_kg_h, not the capacity'
        if not self.env or len(self.env['pts']) < 3:
            return 'no application limits (at least 3 points)'
        return ''

    # mass flow from the capacity polynomial: Q / (h_suction - h_liquid), the liquid at tc - subcooling
    def m_from_q(self, p, to, tc):
        ps = psat(self.fl, to); pc = psat(self.fl, tc, 0)
        hin = CP.PropsSI('H', 'T', self.tin(to) + 273.15, 'P', ps, self.fl)
        hl = CP.PropsSI('H', 'T', tc - self.sub + 273.15, 'P', pc, self.fl) if self.sub > 0 else CP.PropsSI('H', 'P', pc, 'Q', 0, self.fl)
        return poly10(p['Q_W'], to, tc) / (hin - hl) * 3600

    def m_poly(self, x):
        """mass-flow coefficients of the polynomial x: given, or fitted to the capacity polynomial"""
        p = self.polys[x]
        if 'm_kg_h' in p:
            return p['m_kg_h']
        pts = [(to, tc) for to in np.linspace(p['to'][0], p['to'][1], 16) for tc in np.linspace(p['x'][0], p['x'][1], 16) if tc > to + 5]
        A = np.array([[1, t, c, t * t, t * c, c * c, t ** 3, c * t * t, t * c * c, c ** 3] for t, c in pts])
        b = np.array([self.m_from_q(p, t, c) for t, c in pts])
        return [float('%.8g' % v) for v in np.linalg.lstsq(A, b, rcond=None)[0]]

    def point(self, to, ps, pd):
        """mass flow, kg/s, and power, W, from the polynomials at a point (None outside their ranges)"""
        crit = CP.PropsSI('pcrit', self.fl)
        if 'tc' in self.polys and (pd < crit or 'pd' not in self.polys):
            if pd >= crit:
                return None
            x, xx = 'tc', tsat(self.fl, pd, 0)
        elif 'pd' in self.polys:
            x, xx = 'pd', pd / 1e5
        else:
            return None
        p = self.polys[x]
        if not (p['to'][0] - 0.5 <= to <= p['to'][1] + 0.5 and p['x'][0] - 0.5 <= xx <= p['x'][1] + 0.5):
            return None
        m = (poly10(p['m_kg_h'], to, xx) if 'm_kg_h' in p else self.m_from_q(p, to, xx)) / 3600
        return m, poly10(p['P_W'], to, xx)

    def state(self, x, y):
        """suction dew temperature, C, suction and discharge pressure, Pa, of a point of the limits chart"""
        e = self.env
        if e['x'] == 'ps':
            ps = x * 1e5; to = tsat(self.fl, ps)
        else:
            to = x; ps = psat(self.fl, to)
        if e['y'] == 'pd':
            pd = y * 1e5
        else:
            if y >= CP.PropsSI('Tcrit', self.fl) - 273.15:
                return None
            pd = psat(self.fl, y, 0)
        return to, ps, pd

    def env_p(self):
        """the limits in pressures of the rating fluid (suction, discharge), bar a"""
        e = self.env
        if e['x'] == 'ps' and e['y'] == 'pd':
            pts = e['pts']
        else:
            pts = []
            tcr = CP.PropsSI('Tcrit', self.fl) - 273.15
            for x, y in densify(e['pts']):
                ps = x if e['x'] == 'ps' else psat(self.fl, x) / 1e5
                pd = y if e['y'] == 'pd' else (psat(self.fl, y, 0) / 1e5 if y < tcr else y)
                pts.append((ps, pd))
        return [[round(a, 2), round(b, 2)] for a, b in pts]


def fit_map(rows):
    """volumetric and isentropic efficiency as functions of L = ln(pd/ps) and the dew evaporating temperature to:
    lambda = a0 + a1 L + a2 L^2 + a3 to + a4 to L,  eta = e0 + e1 L + e2 L^2 + e3 to + e4 to L; and of L alone"""
    if len(rows) < 12:
        return None
    R = np.array(rows)
    to, L, rho, m, Wi, P, vol = R.T
    lam = m / (rho * vol / 3600); eta = Wi / P
    A = np.stack([np.ones_like(L), L, L * L, to, to * L], 1)
    a = np.linalg.lstsq(A, lam, rcond=None)[0]
    e = np.linalg.lstsq(A, eta, rcond=None)[0]
    el = np.abs(A @ a - lam) / lam * 100; ee = np.abs(A @ e - eta) / eta * 100
    A1 = np.stack([np.ones_like(L), L, L * L], 1)
    a1 = np.linalg.lstsq(A1, lam, rcond=None)[0]; e1 = np.linalg.lstsq(A1, eta, rcond=None)[0]
    el1 = np.abs(A1 @ a1 - lam) / lam * 100; ee1 = np.abs(A1 @ e1 - eta) / eta * 100
    g = lambda v: [float('%.6g' % x) for x in v]
    return {'a': g(a), 'e': g(e), 'a1': g(a1), 'e1': g(e1), 'err1': [round(float(el1.mean()), 2), round(float(ee1.mean()), 2)],
            'L': [round(float(L.min()), 3), round(float(L.max()), 3)], 'to': [round(float(to.min()), 1), round(float(to.max()), 1)],
            'err': [round(float(el.max()), 2), round(float(el.mean()), 2), round(float(ee.max()), 2), round(float(ee.mean()), 2)]}


def hthp_model(c):
    """the HTHP Calculation tool entry of a model: efficiency maps over the limits on the rating fluid"""
    rows, pmax = [], 0.0
    n = 26 if c.fl == 'CO2' else 30
    for x, y in grid(c.env['pts'], n, n):
        s = c.state(x, y)
        if not s:
            continue
        to, ps, pd = s
        if pd <= ps * 1.05:
            continue
        r = c.point(to, ps, pd)
        if not r:
            continue
        m, P = r
        if m <= 0 or P <= 0:
            continue
        pmax = max(pmax, P)
        tin = c.tin(to) + 273.15
        hin = CP.PropsSI('H', 'T', tin, 'P', ps, c.fl); sin = CP.PropsSI('S', 'T', tin, 'P', ps, c.fl)
        rho = CP.PropsSI('D', 'T', tin, 'P', ps, c.fl); h2s = CP.PropsSI('H', 'P', pd, 'S', sin, c.fl)
        rows.append((to, math.log(pd / ps), rho, m, m * (h2s - hin), P, c.vol))
    ph = fit_map(rows)
    if not ph:
        return None, 'too few points inside the limits and the polynomial ranges'
    co2 = c.fl == 'CO2'
    e = {'m': c.m, 'mk': c.maker, 'ty': ('co2t' if c.kind == 'T' else 'co2s') if co2 else 'fr', 'ser': c.ser, 'vol': c.vol,
         'ph': ph, 'env': c.env_p(), 'pmax': round(c.pmot * 1000 if c.pmot else pmax), 'rf': 'R744' if co2 else c.rf,
         'pm': 'mot' if c.pmot else 'env'}
    if c.f[0] and c.f[1]:
        e['f'] = [c.f[0], c.f[1]]
    return e, ''


def co2_model(c):
    """the CO2 calculation tool entry of a model: its polynomials and limits"""
    def P(x):
        p = c.polys[x]
        return {'to': p['to'], 'x': p['x'], 'm': c.m_poly(x), 'P': p['P_W']}
    e = {'m': c.m, 'k': c.kind, 'ser': c.ser}
    if 'tc' in c.polys:
        e['S'] = P('tc')
        if 'pd' in c.polys:
            e['t'] = P('pd')
    else:
        e['U'] = P('pd')
    ax = {('ps', 'pd'): 'p', ('to', 'tc'): 't', ('to', 'pd'): 'tp'}.get((c.env['x'], c.env['y']))
    if not ax:
        return None, 'the CO2 tool takes limits as ps-pd, to-tc or to-pd'
    e['env'] = {'ax': ax, 'poly': [[x, y] for x, y in c.env['pts']]}
    if c.label:
        e['env']['mot'] = c.label
    if c.vol:
        e['vol'] = c.vol
    if c.cn[0] and c.cn[1] and c.cn[2] and c.cn[3]:
        e['cn'] = [c.cn[0], c.cn[1], c.cn[2], c.cn[3]]
    return e, ''


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('table', help='workbook .xlsx or a folder with models.csv, polynomials.csv, envelope.csv')
    ap.add_argument('-o', '--out', default='.', help='folder for the two files (default: current folder)')
    a = ap.parse_args()

    msgs = []
    models = OrderedDict()
    for n, r in table(a.table, 'models'):
        try:
            c = Model(n, r)
        except ValueError as e:
            msgs.append(f'models row {n}: {e}'); continue
        if c.m in models:
            msgs.append(f'models row {n}: model {c.m!r} is already on row {models[c.m].row} (names must be unique)'); continue
        models[c.m] = c
    for n, r in table(a.table, 'polynomials'):
        c = models.get(txt(r.get('model')))
        if not c:
            msgs.append(f'polynomials row {n}: model {txt(r.get("model"))!r} is not on the models sheet'); continue
        x, q = txt(r.get('x')).lower(), txt(r.get('quantity'))
        if x not in ('tc', 'pd') or q not in QTY:
            msgs.append(f'polynomials row {n}: x must be tc or pd, quantity one of {", ".join(sorted(QTY))}'); continue
        try:
            co = [num(r.get(f'c{k}')) for k in range(1, 11)]
            rng = [num(r.get(k)) for k in ('to_min', 'to_max', 'x_min', 'x_max')]
        except ValueError as e:
            msgs.append(f'polynomials row {n}: {e}'); continue
        if any(v is None for v in co) or any(v is None for v in rng):
            msgs.append(f'polynomials row {n}: c1…c10 and to_min, to_max, x_min, x_max are needed'); continue
        p = c.polys.setdefault(x, {'to': rng[:2], 'x': rng[2:]})
        if p['to'] != rng[:2] or p['x'] != rng[2:]:
            msgs.append(f'polynomials row {n}: ranges differ from the other rows of {c.m} x = {x}'); continue
        p[q] = co
    for n, r in table(a.table, 'envelope'):
        c = models.get(txt(r.get('model')))
        if not c:
            msgs.append(f'envelope row {n}: model {txt(r.get("model"))!r} is not on the models sheet'); continue
        xa, ya = txt(r.get('x_axis')).lower(), txt(r.get('y_axis')).lower()
        if xa not in ('to', 'ps') or ya not in ('tc', 'pd'):
            msgs.append(f'envelope row {n}: x_axis must be to or ps, y_axis tc or pd'); continue
        try:
            x, y = num(r.get('x')), num(r.get('y'))
        except ValueError as e:
            msgs.append(f'envelope row {n}: {e}'); continue
        if x is None or y is None:
            msgs.append(f'envelope row {n}: x and y are needed'); continue
        if c.env is None:
            c.env = {'x': xa, 'y': ya, 'pts': []}
        elif (c.env['x'], c.env['y']) != (xa, ya):
            msgs.append(f'envelope row {n}: axes differ from the other points of {c.m}'); continue
        c.env['pts'].append((x, y))

    co2, hthp, src_co2, src_hthp = OrderedDict(), [], OrderedDict(), OrderedDict()
    for c in models.values():
        err = c.check()
        if err:
            msgs.append(f'{c.m or "row " + str(c.row)}: skipped, {err}'); continue
        if c.vol:
            e, why = hthp_model(c)
            if e:
                hthp.append(e)
                if c.source:
                    src_hthp.setdefault(('co2:' if c.fl == 'CO2' else 'fr:') + c.maker, c.source)
            else:
                msgs.append(f'{c.m}: not in the HTHP file, {why}')
        else:
            msgs.append(f'{c.m}: not in the HTHP file, displacement_m3h is needed')
        if c.fl == 'CO2':
            if c.sh != 10:
                msgs.append(f'{c.m}: not in the CO2 file, it takes EN 12900 data at 10 K suction superheat only')
            else:
                e, why = co2_model(c)
                if e:
                    co2.setdefault(c.maker, []).append(e)
                    if c.source:
                        src_co2.setdefault(c.maker, c.source)
                else:
                    msgs.append(f'{c.m}: not in the CO2 file, {why}')

    os.makedirs(a.out, exist_ok=True)
    slug = lambda s: re.sub(r'[^a-z0-9_-]+', '-', s.lower()).strip('-')[:40] or 'maker'
    if co2:
        doc = {'format': 'co2-tool-compressors', 'version': 1, 'sources': [
            {'id': slug(mk), 'name': mk, 'desc': [f'моделей: {len(l)}', f'{len(l)} models'], 'src': src_co2.get(mk, ''), 'list': l}
            for mk, l in co2.items()]}
        p = os.path.join(a.out, 'co2-tool-compressors.json')
        json.dump(doc, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print(f'{p}: {sum(len(l) for l in co2.values())} models')
    if hthp:
        p = os.path.join(a.out, 'hthp-tool-compressors.json')
        json.dump({'format': 'hthp-tool-compressors', 'version': 1, 'src': src_hthp, 'list': hthp}, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print(f'{p}: {len(hthp)} models')
        worst = sorted(hthp, key=lambda e: -max(e['ph']['err'][1], e['ph']['err'][3]))[:3]
        print('largest mean fit errors (lambda / eta, %): ' + ', '.join(f"{e['m']} {e['ph']['err'][1]} / {e['ph']['err'][3]}" for e in worst))
    for m in msgs:
        print('  ' + m)
    if not co2 and not hthp:
        sys.exit('no model made it into a file')


if __name__ == '__main__':
    main()
