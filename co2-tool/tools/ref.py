"""Reference model of the transcritical CO2 refrigeration unit computed directly with CoolProp (all system types).
It follows the same scheme and the same solution steps as the TypeScript core, with exact properties instead of the
tables, so tests/check.ts checks the tables and the arithmetic of the core against it. The physics of the model
itself (balances, second law) is checked separately and independently in tests/invariants.ts.
Every case uses only what the interface can set; the switched-off gas coolers and heat exchangers are covered.
python3 tools/ref.py  ->  tests/ref.json"""
import json, os, sys
import numpy as np, CoolProp as CP

TK = 273.15
A = CP.AbstractState('HEOS', 'CO2')
W = CP.AbstractState('HEOS', 'Water')
PC = A.p_critical()
PW = 10e5                      # water circuits, 10 bar

def Tph(p, h): A.update(CP.HmassP_INPUTS, h, p); return A.T() - TK
def sph(p, h): A.update(CP.HmassP_INPUTS, h, p); return A.smass()
def vph(p, h): A.update(CP.HmassP_INPUTS, h, p); return 1 / A.rhomass()
def hps(p, s): A.update(CP.PSmass_INPUTS, p, s); return A.hmass()
def hpT(p, T):
    if p < PC:
        A.update(CP.PQ_INPUTS, p, 0); Ts = A.T() - TK
        if abs(T - Ts) < 1e-6: return A.hmass()
        A.specify_phase(CP.iphase_gas if T > Ts else CP.iphase_liquid)
    A.update(CP.PT_INPUTS, p, T + TK); h = A.hmass(); A.unspecify_phase(); return h
def sat(p=None, T=None):
    if p is None: A.update(CP.QT_INPUTS, 0, T + TK); p = A.p()
    A.update(CP.PQ_INPUTS, p, 0); hl, sl, Ts = A.hmass(), A.smass(), A.T() - TK
    A.update(CP.PQ_INPUTS, p, 1); hv, sv = A.hmass(), A.smass()
    return dict(p=p, T=Ts, hl=hl, hv=hv, sl=sl, sv=sv)
G = 9.80665
def pumpk(on, p, n, H, eta):
    """pumped line: pump power per W of cooling; circulation-receiver liquid, evaporator outlet at quality 1/n"""
    if not on: return 0.0
    s_ = sat(p=p); dhp = G * H / eta; ho = s_['hl'] + (s_['hv'] - s_['hl']) / n
    return dhp / (ho - s_['hl'] - dhp)
def hw(T): W.update(CP.PT_INPUTS, PW, T + TK); return W.hmass()
def Tw(h): W.update(CP.HmassP_INPUTS, h, PW); return W.T() - TK

N_PROF = 120
def dmin(pin_, pout, h_out, h_in, Twi, Two):
    """minimum temperature difference along a counter-flow stage: CO2 h_out..h_in (pressure linear from pout to
    pin_ along the heat load) against water Twi..Two"""
    a, b = hw(Twi), hw(Two)
    return min(Tph(pout + f * (pin_ - pout), h_out + f * (h_in - h_out)) - Tw(a + f * (b - a)) for f in np.linspace(0, 1, N_PROF))

def stage(pin_, pout, h_in, h_lo, Twi, Two, pin):
    """lowest CO2 outlet enthalpy (>= h_lo) that keeps the pinch; h_in when the stage cannot take any heat"""
    if Tph(pin_, h_in) - Two < pin: return h_in
    if dmin(pin_, pout, h_lo, h_in, Twi, Two) >= pin: return h_lo
    lo, hi = h_lo, h_in
    for _ in range(40):
        m = 0.5 * (lo + hi)
        if dmin(pin_, pout, m, h_in, Twi, Two) >= pin: hi = m
        else: lo = m
    return hi

def solve(i):
    """Steady state of the unit. i['sys']: 's1' single stage, 's1p' single stage + parallel compressor,
    's2' two-stage (booster) with MT evaporators at the HP suction, 's2p' two-stage + parallel compressor.
    IHX-1: receiver liquid (hot) against the LP suction gas (cold). IHX-2 (s1p, s2, s2p): flash gas (cold) against
    the gas after the last gas cooler (hot). Flash gas: s1 - bypass valve to the LP suction before IHX-1;
    s2 - bypass valve to the intermediate pressure (mixes at the HP suction); s1p/s2p - parallel compressor."""
    sy = i.get('sys', 's1'); two = sy.startswith('s2'); par = sy.endswith('p'); ihx2 = (two or par) and i.get('ihx2', True)
    ihx1 = i.get('ihx1', True)                         # a switched-off IHX: no heat exchange and no pressure drop
    Te, SH, eps, eps2 = i['Te'], i['SH'], (i['eps'] if ihx1 else 0.0), i.get('eps2', 0.0)
    s_e = sat(T=Te); pe = s_e['p']; pg = i['pgc'] * 1e5; pr = i['prec'] * 1e5
    d = {k: i.get(k, 0.0) * 1e5 for k in ('dpd', 'dp1', 'dp2', 'dp3', 'dp4', 'dpxh', 'dpxc', 'dpe', 'dpic', 'dpx2h', 'dpx2c')}
    if not ihx1: d['dpxh'] = d['dpxc'] = 0.0
    if not ihx2: d['dpx2h'] = d['dpx2c'] = 0.0
    dts = lambda p, dT: sat(T=sat(p=p)['T'] - dT)['p'] if dT > 0 else p     # suction line loss as a saturation-temperature loss
    pump = [i.get('feed', 'dx') == 'pump', i.get('feed2', 'dx') == 'pump', i.get('feedMT', 'dx') == 'pump', i.get('feedMT2', 'dx') == 'pump']
    p5 = pe + (0.0 if pump[0] else d['dpe']); p1x = pe - d['dpxc']; pS = dts(p1x, i.get('dts', 0.0))
    # second LT line: below LT-1, own IHX and compressor
    lt2 = i.get('lt2', False); mt2 = two and i.get('mt2', False)
    # no receiver (no parallel compressor, every line pumped): the HPV feeds the MT-1 (two-stage) or LT-1 (single stage)
    # circulation receiver; its own line takes its liquid directly, its vapour leaves with the flash gas
    nr = not par and pump[0] and (not lt2 or pump[1]) and (not two or (pump[2] and (not mt2 or pump[3])))
    nr2 = nr and two
    if nr: pr = sat(T=i['TeMT'])['p'] if two else pe
    if lt2:
        if not (i['Te2'] < Te - 0.5 and i['Te2'] >= -51): raise ValueError('LT-2 evaporation')
        s_e2 = sat(T=i['Te2']); pe2 = s_e2['p']; pS2 = dts(pe2, i.get('dts2', 0.0))
        h6b = s_e2['hv'] if i['SH2'] < 0.05 or pump[1] else hpT(pe2, i['Te2'] + i['SH2'])
    en = [i.get('gc1', True), i.get('gc2', True), i.get('gc3', True)]; air = i.get('gc4', True)
    last = 2 if en[2] else 1 if en[1] else 0 if en[0] else -1   # without GC-4 the last enabled water GC brings the gas to T3
    if not air and last < 0: raise ValueError('no gas cooler')
    pc = pg + (d['dp4'] if air else 0)                 # GC-4 (air) inlet = GC-3 outlet
    pb = pc + (d['dp3'] if en[2] else 0); pa = pb + (d['dp2'] if en[1] else 0); p2x = pa + (d['dp1'] if en[0] else 0); pD = p2x + d['dpd']
    sc = i.get('scOn', False); psc = pg - (i.get('dpsc', 0.0) * 1e5 if sc else 0.0)   # external subcooler after GC-4
    p3x = psc - (d['dpx2h'] if ihx2 else 0)            # HPV inlet
    # MT-suction subcooler (two-stage, single-stage MT; needs a receiver, not with any pumped line): all the receiver
    # liquid before IHX-1
    msc = i.get('mscOn', False) and not nr and (two or i.get('mainMT', False)) and not (pump[0] or (lt2 and pump[1]) or (two and pump[2]) or (mt2 and pump[3]))
    plq = pr - (i.get('dpmh', 0.0) * 1e5 if msc else 0.0)
    pl = plq - d['dpxh']                               # LT liquid after IHX-1
    if not ((nr and not two or pl > p5 * 1.01) and pr < min(p3x, PC - 0.3e5)): raise ValueError('receiver pressure')
    # s2p: the LP stage discharges either to the HP (MT) compressor suction or to the parallel compressor suction
    lpp = sy == 's2p' and i.get('lpTo', 'mt') == 'par'
    if two:
        pMT1 = sat(T=i['TeMT'])['p']; pMT2 = sat(T=i['TeMT2'])['p'] if mt2 else float('nan')
        pMT = dts(pMT1 - d['dpx2c'] if nr else pMT1, i.get('dtsMT', 0.0))           # HP suction: end of the MT-1 suction line
        pS5 = dts(pMT2, i.get('dtsMT2', 0.0)) if mt2 else float('nan')   # MT-2 compressor suction
        smt = sat(p=pMT)
        pLo = pr - d['dpx2c'] if lpp else pMT          # where the intercooled LP gas goes
        pmid = pLo + d['dpic']
        if not (pS * 1.05 < pmid and pMT * 1.05 < pD and pLo * 1.05 < pD and pr > max(0 if nr else pMT1, pMT2 if mt2 else 0) * 1.01): raise ValueError('MT pressure')
        if lt2 and not pS2 * 1.05 < pmid: raise ValueError('MT pressure')
        # the liquid after IHX-1 must be above every MT evaporator inlet (evaporation pressure + evaporator drop)
        if not pl > max(0 if nr else pMT1 + (0.0 if pump[2] else d['dpe']), pMT2 + (0.0 if pump[3] else d['dpe']) if mt2 else 0) * 1.01: raise ValueError('MT liquid pressure')
    if msc:   # cold side: boils from its drop above the suction header (HP suction / main suction), leaves there superheated
        pco = pMT if two else pS; pci = pco + i.get('dpmc', 0.0) * 1e5
        if not plq > pci * 1.01: raise ValueError('subcooler pressure')
        Tmsc = sat(p=pci)['T']; Tco = sat(p=pco)['T']
    # flash-gas path: inlet pressure of the IHX-2 cold side (after the bypass valve or at the receiver) and outlet
    pFin = pe if sy == 's1' else (pMT + d['dpx2c'] if sy == 's2' and not nr else pr)
    pFout = pFin - (d['dpx2c'] if ihx2 else 0)
    if sy == 's2' and not nr and not pr > pFin * 1.01: raise ValueError('receiver below the intermediate pressure')
    rec = sat(p=pr)
    h6 = s_e['hv'] if SH < 0.05 or pump[0] else hpT(pe, Te + SH)
    kp = [pumpk(pump[0], pe, i.get('pn', 2), i.get('pH', 15), i.get('pEta', 0.5)), pumpk(pump[1] and lt2, pe2 if lt2 else pe, i.get('pn2', 2), i.get('pH2', 15), i.get('pEta2', 0.5)),
          pumpk(pump[2] and two, sat(T=i['TeMT'])['p'] if two else pe, i.get('pnMT', 2), i.get('pHMT', 15), i.get('pEtaMT', 0.5)), pumpk(pump[3] and mt2, sat(T=i['TeMT2'])['p'] if mt2 else pe, i.get('pnMT2', 2), i.get('pHMT2', 15), i.get('pEtaMT2', 0.5))]
    h3 = hpT(pg, i['T3'])
    T3s = i['Tsc'] if sc else i['T3']; h3s = hpT(psc, T3s) if sc else h3
    if sc and not h3s < h3: raise ValueError('the subcooler would heat the gas')
    # AC exchanger (air-conditioning chiller) between the HPV and the receiver: duty Qac evaporates part of the liquid;
    # its duty per kg of the GC flow depends on that flow: outer fixed-point iteration
    ac = i.get('acOn', False); Qac = i.get('Qac', 0.0) * 1e3 if ac else 0.0; pra = pr + (i.get('dpac', 0.0) * 1e5 if ac else 0.0)
    if ac and not pra < p3x: raise ValueError('receiver pressure')
    if ac and i['aco'] < 0: raise ValueError('AC water below 0 C')
    qac = 0.0; gM = 0.0        # gM: MT-1 vapour per kg of the GC flow joining the flash gas (no receiver)
    for _o in range(200):
        # receiver: flash-gas share x from the HPV inlet; IHX-2 heats the flash gas with the gas after the gas cooler (per kg of the GC flow)
        x, q2 = 0.0, 0.0
        for _ in range(300):
            h3x = h3s - q2
            x = min(1.0, max(0.0, (h3x + qac - rec['hl']) / (rec['hv'] - rec['hl'])))
            xg = x + (gM if nr2 else 0.0)
            if ihx2 and xg > 0:
                TF = Tph(pFin, rec['hv'])
                qn = eps2 * (max(0.0, min(xg * (hpT(pFout, T3s) - rec['hv']), h3s - hpT(p3x, TF))) if T3s > TF else 0.0)
            else: qn = 0.0
            if abs(qn - q2) < 1e-7: q2 = qn; break
            q2 = qn
        h3x = h3s - q2; hr = h3x + qac; x = min(1.0, max(0.0, (hr - rec['hl']) / (rec['hv'] - rec['hl'])))
        if hr >= rec['hv']: raise ValueError('no liquid in the receiver')
        xg = x + (gM if nr2 else 0.0); hFx = rec['hv'] + (q2 / xg if xg > 0 else 0.0)
        hLin = rec['hl'] if x > 0 else hr
        TLin = Tph(pr, hLin)
        # subcooler: liquid out at the cold-inlet boiling + pinch; idle when the liquid is not warmer; the superheat cut
        # to what the pinch at the hot end allows
        hX, act, hmsco, SHe = hLin, False, 0.0, float('nan')
        if msc:
            Tq = Tmsc + i['mscDT']
            if TLin > Tq + 0.05 and Tq < sat(p=plq)['T'] - 0.05:
                hX = hpT(plq, Tq); act = True
                SHe = max(0.0, min(i['mscSH'], TLin - i['mscDT'] - Tco))
                hmsco = sat(p=pco)['hv'] if SHe < 0.05 else hpT(pco, Tco + SHe)
        TX = Tph(plq, hX)
        kSC = (hLin - hX) / (hmsco - hLin) if act else 0.0
        # IHX-1: all the liquid (hot) against the LT-1 suction (cold; in s1 with the flash gas of all the liquid);
        # IHX-3: all the liquid after IHX-1 against the LT-2 suction. Fixed-point iteration on the liquid states.
        if two:
            hMT1 = hpT(pMT1, i['TeMT'] + i['SHMT']) if i['SHMT'] >= 0.05 and not pump[2] else sat(p=pMT1)['hv']
            hMT2 = (hpT(pMT2, i['TeMT2'] + i['SHMT2']) if i['SHMT2'] >= 0.05 and not pump[3] else sat(p=pMT2)['hv']) if mt2 else 0.0
        hLx = hLy = hX; h1x = h6; h1b = h6b if lt2 else 0.0; me = 1.0
        for _ in range(300):
            mMT1 = i.get('Q0MT', 0.0) * 1e3 * (1 + kp[2]) / (hMT1 - (hLin if nr2 else hLy)) if two else 0.0
            mMT2 = i.get('Q0MT2', 0.0) * 1e3 * (1 + kp[3]) / (hMT2 - hLy) if mt2 else 0.0
            me2 = i['Q0LT2'] * 1e3 * (1 + kp[1]) / (h6b - hLy) if lt2 else 0.0
            me = i['Q0'] * 1e3 * (1 + kp[0]) / (h6 - (hLin if nr and not two else hLy))
            if not me > 0: raise ValueError('flows')
            mSC = kSC * (me + me2 + mMT1 + mMT2)                       # subcooler cold side (taken after it)
            rc = 1 + x / (1 - x) * (me + me2 + mSC) / me if sy == 's1' else 1.0   # s1: the flash gas of all the liquid joins the LT-1 suction
            h7 = (h6 + (rc - 1) * rec['hv']) / rc
            T7 = Tph(pe, h7)
            mL = me + me2 + mMT1 + mMT2 + mSC
            mLh = mL - mSC - ((mMT1 if two else me) if nr else 0.0)      # the liquid through the IHXs
            Q1 = eps * (max(0.0, min(me * rc * (hpT(p1x, TX) - h7), mLh * (hX - hpT(pl, T7)))) if TX > T7 and mLh > 0 else 0.0)
            hxn = hX - (Q1 / mLh if mLh > 0 else 0.0); TLx = Tph(pl, hxn)
            Q3 = 0.0
            if lt2:
                T6b = Tph(pe2, h6b)
                Q3 = (i.get('eps3', 0.0) if i.get('ihx3', True) else 0.0) * (max(0.0, min(me2 * (hpT(pe2, TLx) - h6b), mLh * (hxn - hpT(pl, T6b)))) if TLx > T6b and mLh > 0 else 0.0)
            hyn = hxn - (Q3 / mLh if mLh > 0 else 0.0); h1n = h7 + Q1 / (me * rc); h1bn = h6b + Q3 / me2 if lt2 and me2 > 0 else h1b
            done = abs(hyn - hLy) < 1e-7 and abs(h1n - h1x) < 1e-7 and abs(hxn - hLx) < 1e-7
            hLx, hLy, h1x, h1b, q1 = hxn, hyn, h1n, h1bn, Q1 / me
            if done: break
        mMT1 = i.get('Q0MT', 0.0) * 1e3 * (1 + kp[2]) / (hMT1 - (hLin if nr2 else hLy)) if two else 0.0
        mMT2 = i.get('Q0MT2', 0.0) * 1e3 * (1 + kp[3]) / (hMT2 - hLy) if mt2 else 0.0
        mMT = 0.0 if nr2 else mMT1; hMT = hMT1 if two else 0.0          # MT-2 has its own compressor
        h1 = (me * rc * h1x + mSC * hmsco) / (me * rc + mSC) if not two and mSC > 0 else h1x   # single stage: subcooler gas at the main suction
        h5 = hLin if nr and not two else hLy
        m = mL / (1 - x)
        qn = Qac / m; gMn = mMT1 / m if nr2 else 0.0
        if abs(qn - qac) < 1e-7 and abs(gMn - gM) < 1e-12: qac = qn; break
        qac = qn; gM = gMn
    mscD = float('nan')
    if act:   # smallest temperature difference of the subcooler (counter-flow, pressures linear in the duty)
        mscD = min(Tph(plq + f * (pr - plq), hX + f * (hLin - hX)) - Tph(pci + f * (pco - pci), hX + f * (hmsco - hX)) for f in np.linspace(0, 1, N_PROF))
        if mscD < i['mscDT'] - 0.05: raise ValueError('subcooler pinch')
    mf = x * m; mc = me * rc + (0.0 if two else mSC)   # GC flow, flash gas, main (LP) compressor flow
    eta = i['eta']
    s1 = sph(pS, h1)
    hi1 = hi2 = hi3 = hP2 = None; W2 = W3 = W4 = 0.0; mP = mf; hPs = hFx      # parallel compressor flow and suction
    hq2 = None
    if lt2:   # LT-2 compressor to the intermediate pressure (two-stage) or to the discharge header
        pq = pmid if two else pD
        w4 = (hps(pq, sph(pS2, h1b)) - h1b) / i['eta4']; hq2 = h1b + w4; W4 = me2 * w4
    W5 = 0.0; hq5 = None
    if mt2:   # MT-2 compressor into the discharge header
        w5 = (hps(pD, sph(pS5, hMT2)) - hMT2) / i['eta5']; hq5 = hMT2 + w5; W5 = mMT2 * w5
    mLP = me + me2
    if not two:
        w1 = (hps(pD, s1) - h1) / eta; h2 = h1 + w1; W1 = mc * w1; mHP = mc
    else:
        w1 = (hps(pmid, s1) - h1) / eta; hi1 = h1 + w1; W1 = mc * w1
        hix = (me * hi1 + me2 * hq2) / mLP if lt2 else hi1
        if lpp:   # LP gas joins the flash gas at the parallel suction; the HP compressor takes the MT gas only
            slo = sat(p=pLo); mP = mLP + mf; mHP = mMT + mSC
            htarget = hpT(pLo, slo['T'] + i.get('shHP', 10.0))
            hlo = min(hix, max(slo['hv'], (mP * htarget - mf * hFx) / mLP))
            hi2 = stage(pmid, pLo, hix, hlo, *i['wic'])
            hPs = (mLP * hi2 + mf * hFx) / mP; hi3 = (mMT * hMT + mSC * hmsco) / mHP if mSC > 0 else hMT
        else:
            mfm = mf + (mMT1 if nr2 else 0.0) if sy == 's2' else 0.0                       # flash gas mixing at the HP suction
            mHP = mLP + mMT + mfm + mSC
            htarget = hpT(pMT, smt['T'] + i.get('shHP', 10.0))
            hlo = min(hix, max(smt['hv'], (mHP * htarget - mMT * hMT - mfm * hFx - mSC * hmsco) / mLP))   # never below the dew point
            hi2 = stage(pmid, pMT, hix, hlo, *i['wic'])
            hi3 = (mLP * hi2 + mMT * hMT + mfm * hFx + mSC * hmsco) / mHP
        w2 = (hps(pD, sph(pMT, hi3)) - hi3) / i['eta2']; h2 = hi3 + w2; W2 = mHP * w2
    if par:
        w3 = (hps(pD, sph(pFout, hPs)) - hPs) / i['eta3']; hP2 = hPs + w3; W3 = mP * w3
    h2m = (mHP * h2 + (me2 * hq2 if lt2 and not two else 0.0) + (mP * hP2 if par else 0.0) + (mMT2 * hq5 if mt2 else 0.0)) / m
    # gas coolers: GC-1..3 (water, heat recovery) each take what their pinch allows (not below T3), GC-4 (air)
    # brings the gas down to T3
    ps, hs = [p2x, pa, pb, pc, pg], [h2m]
    for k in range(3):
        W_ = i['w%d' % (k + 1)]
        hs.append(hs[k] if not en[k] else h3 if (not air and k == last) else stage(ps[k], ps[k + 1], hs[k], h3, *W_))
    hs.append(h3)
    Q = [m * (hs[k] - hs[k + 1]) for k in range(3)]; Qair = m * (hs[3] - h3)
    # without GC-4 the last water GC is set by T3: its smallest temperature difference (negative = the water is hotter)
    d3 = float('nan')
    if not air and hs[last] - hs[last + 1] > 1: d3 = dmin(ps[last], ps[last + 1], hs[last + 1], hs[last], *i['w%d' % (last + 1)][:2])
    dac = float('nan')
    if ac and Qac > 1:
        wa, wb = hw(i['aco']), hw(i['aci'])
        dac = min(Tw(wa + f * (wb - wa)) - Tph(pra + f * (pr - pra), h3x + f * (hr - h3x)) for f in np.linspace(0, 1, N_PROF))
    Q0 = me * (h6 - h5) / (1 + kp[0]); Q0MT = mMT1 * (hMT1 - (hLin if nr2 else hLy)) / (1 + kp[2]) if two else 0.0; Q0MT2 = mMT2 * (hMT2 - hLy) / (1 + kp[3]) if mt2 else 0.0; Q0LT2 = me2 * (h6b - hLy) / (1 + kp[1]) if lt2 else 0.0
    Wp = Q0 * kp[0] + Q0LT2 * kp[1] + Q0MT * kp[2] + Q0MT2 * kp[3]     # pumps of the pumped lines
    Wel = W1 + W2 + W3 + W4 + W5 + Wp
    Qic = mLP * (hix - hi2) if two else 0.0
    Qsc = m * (h3 - h3s)
    bal = (Q0 + Q0MT + Q0MT2 + Q0LT2 + Qac + Wel - sum(Q) - Qair - Qic - Qsc) / (sum(Q) + Qair)
    return dict(pe=pe, x=x, h1=h1, h2=h2, h2m=h2m, h3=h3, h3x=h3x, h6=h6, h7=h7, ha=hs[1], hb=hs[2], T1=Tph(pS, h1), T2=Tph(pD, h2m),
                Ta=Tph(pa, hs[1]), Tb=Tph(pb, hs[2]), Tc=Tph(pc, hs[3]), Qair=Qair, T3x=Tph(p3x, h3x), TLx=Tph(pl, hLx), TFx=Tph(pFout, hFx), Trec=rec['T'],
                m=m, me=me, mf=mf, mMT=mMT, Q0=Q0, Q0MT=Q0MT, W=Wel, W1=W1, W2=W2, W3=W3, Q1=Q[0], Q2=Q[1], Q3=Q[2],
                Qx=me * q1, Qx2=m * q2, Qx3=Q3, Qic=Qic, last=last, EER=(Q0 + Q0MT + Q0MT2 + Q0LT2 + Qac) / Wel, Qsc=Qsc, Q0MT2=Q0MT2, Q0LT2=Q0LT2, W4=W4, W5=W5, Tq5=Tph(pD, hq5) if mt2 else None, TLy=Tph(pl, hLy), T1b=Tph(pS2, h1b) if lt2 else None, Tq2=Tph(pmid if two else pD, hq2) if lt2 else None, Qac=Qac, dac=dac, Tr=Tph(pr, hr), x_=x, COPh=(sum(Q) + Qic) / Wel, d3=d3, bal=bal,
                Ti1=Tph(pmid, hi1) if two else None, Ti2=Tph(pLo, hi2) if two else None, Ti3=Tph(pMT, hi3) if two else None, Tix=Tph(pmid, hix) if two else None,
                TP2=Tph(pD, hP2) if par else None, TPs=Tph(pFout, hPs) if par else None, mP=mP, Wp=Wp,
                msc_m=mSC, msc_Q=(mLh + mSC) * (hLin - hX) if msc else 0.0, msc_act=act, msc_SH=SHe, msc_dT=mscD, Tk1=TX if msc else None, Tk3=Tph(pco, hmsco) if act else None)

DEF = dict(sys='s1', Te=-5.0, SH=5.0, prec=35.0, eta=0.65, eps=0.3, pgc=90.0, T3=25.0, w1=[55.0, 70.0, 5.0], w2=[30.0, 45.0, 3.0], w3=[20.0, 27.0, 3.0],
           Q0=50.0, dpd=0.0, dp1=0.0, dp2=0.0, dp3=0.0, dp4=0.0, dpxh=0.0, dpxc=0.0, dpe=0.0,
           TeMT=-5.0, SHMT=5.0, Q0MT=0.0, eta2=0.65, wic=[20.0, 35.0, 3.0], dpic=0.0, shHP=10.0, eta3=0.65, eps2=0.3, dpx2h=0.0, dpx2c=0.0)

if __name__ == '__main__':
    rng = np.random.default_rng(11)
    cases = [dict(DEF)]
    for k in range(160):
        c = dict(DEF)
        c.update(Te=float(rng.uniform(-35, 10)), SH=float(rng.choice([0.0, rng.uniform(1, 15)])), eps=float(rng.uniform(0, 0.8)),
                 pgc=float(rng.uniform(78, 120)), T3=float(rng.uniform(22, 38)), eta=float(rng.uniform(0.55, 0.75)), Q0=float(rng.uniform(5, 300)))
        c['prec'] = float(rng.uniform(sat(T=c['Te'])['p'] / 1e5 + 3, 55))
        w3i = c['T3'] + float(rng.uniform(-8, 8)); c['w3'] = [w3i, w3i + float(rng.uniform(5, 12)), 2.0]   # GC-4 (air) idle or working
        if k % 2 == 0:   # every other case with pressure drops
            c.update(dpd=float(rng.uniform(0, 1.5)), dp1=float(rng.uniform(0, 2)), dp2=float(rng.uniform(0, 2)), dp3=float(rng.uniform(0, 2)),
                     dpxh=float(rng.uniform(0, 1)), dpxc=float(rng.uniform(0, 1)), dpe=float(rng.uniform(0, 1.5)), dp4=float(rng.uniform(0, 1.5)))
        # switched-off equipment: every gas cooler and every internal heat exchanger
        if k % 4 == 2: c['gc3'] = False
        if k % 5 == 3: c['gc2'] = False
        if k % 7 == 3: c['gc1'] = False
        if k % 5 == 4:   # without GC-4 the last enabled water GC cools to T3: its water is mostly colder than T3, sometimes not
            c['gc4'] = False
            for n in (3, 2, 1):
                if c.get('gc%d' % n, True):
                    wi = c['T3'] - float(rng.uniform(-2, 9)); c['w%d' % n] = [wi, wi + float(rng.uniform(5, 12)), 2.0]; break
        if k % 6 == 2: c['ihx1'] = False
        if k % 9 == 4: c['ihx2'] = False
        c['sys'] = ['s1', 's1p', 's2', 's2p'][k % 4]
        c['eps2'] = float(rng.uniform(0, 0.8)); c['eta3'] = float(rng.uniform(0.55, 0.75))
        if k % 2 == 0: c.update(dpx2h=float(rng.uniform(0, 0.8)), dpx2c=float(rng.uniform(0, 0.5)))
        if c['sys'].startswith('s2'):
            c['Te'] = float(rng.uniform(-40, -15))
            c.update(TeMT=float(rng.uniform(-12, 8)), SHMT=float(rng.uniform(0, 12)), Q0MT=float(rng.choice([0.0, rng.uniform(5, 80)])),
                     eta2=float(rng.uniform(0.55, 0.75)), wic=[float(rng.uniform(12, 30)), 0.0, float(rng.uniform(2, 5))],
                     dpic=float(rng.uniform(0, 0.8)), shHP=float(rng.choice([10.0, rng.uniform(0, 20)])))
            c['wic'][1] = c['wic'][0] + float(rng.uniform(8, 25))
            pmt = sat(T=c['TeMT'])['p'] / 1e5
            c['prec'] = float(rng.uniform(pmt + 2.5, min(70.0, c['pgc'] - 5)))
            if c['sys'] == 's2p' and k % 8 == 3: c['lpTo'] = 'par'
        if k % 6 == 5:   # external subcooler after GC-4
            c.update(scOn=True, Tsc=c['T3'] - float(rng.uniform(2, 10)), dpsc=float(rng.uniform(0, 0.8)))
        if k % 4 == 1:   # suction line losses as saturation-temperature losses, K
            c.update(dts=float(rng.uniform(0, 2)), dtsMT=float(rng.uniform(0, 1.5)))
        if k % 3 == 0:   # second LT line
            c.update(lt2=True, Te2=c['Te'] - float(rng.uniform(3, 12)), SH2=float(rng.uniform(0, 10)), Q0LT2=float(rng.uniform(5, 40)), eps3=float(rng.uniform(0, 0.6)),
                     eta4=float(rng.uniform(0.55, 0.75)), dts2=float(rng.uniform(0, 2)))
            c['Te2'] = max(c['Te2'], -50.0)
            if k % 12 == 6: c['ihx3'] = False
        if c['sys'].startswith('s2') and k % 5 in (1, 2):   # second MT line
            c.update(mt2=True, TeMT2=c['TeMT'] - float(rng.uniform(-6, 6)), SHMT2=float(rng.uniform(0, 10)), Q0MT2=float(rng.uniform(5, 40)), dtsMT2=float(rng.uniform(0, 1.5)), eta5=float(rng.uniform(0.55, 0.75)))
        if k % 4 in (0, 1, 2):   # pumped lines (circulation receivers), each line on its own; every line pumped in a part (no receiver without a parallel compressor)
            allp = k % 8 in (0, 2)
            for key, nk, Hk, ek in (('feed', 'pn', 'pH', 'pEta'), ('feed2', 'pn2', 'pH2', 'pEta2'), ('feedMT', 'pnMT', 'pHMT', 'pEtaMT'), ('feedMT2', 'pnMT2', 'pHMT2', 'pEtaMT2')):
                if allp or rng.uniform() < 0.6: c.update({key: 'pump', nk: float(rng.uniform(1.2, 5)), Hk: float(rng.uniform(3, 40)), ek: float(rng.uniform(0.3, 0.8))})
        if k % 3 == 2:   # AC exchanger before the receiver
            c.update(acOn=True, Qac=float(rng.uniform(5, 60)), dpac=float(rng.uniform(0, 0.5)), aci=float(rng.uniform(10, 20)), aco=0.0)
            c['aco'] = c['aci'] - float(rng.uniform(3, 7))
        cases.append(c)
    # MT-suction subcooler: two-stage plants and single-stage MT plants, with its own random sequence
    rng2 = np.random.default_rng(29)
    for k in range(48):
        c = dict(DEF); sy = ['s2', 's2p', 's1', 's1p'][k % 4]; c['sys'] = sy
        c.update(eps=float(rng2.uniform(0, 0.8)), pgc=float(rng2.uniform(78, 115)), T3=float(rng2.uniform(22, 38)), eta=float(rng2.uniform(0.55, 0.75)), Q0=float(rng2.uniform(10, 150)),
                 eps2=float(rng2.uniform(0, 0.8)), eta3=float(rng2.uniform(0.55, 0.75)), SH=float(rng2.uniform(0, 12)))
        w3i = c['T3'] + float(rng2.uniform(-8, 8)); c['w3'] = [w3i, w3i + float(rng2.uniform(5, 12)), 2.0]
        if sy.startswith('s2'):
            c['Te'] = float(rng2.uniform(-40, -20))
            c.update(TeMT=float(rng2.uniform(-14, 0)), SHMT=float(rng2.uniform(0, 12)), Q0MT=float(rng2.choice([0.0, rng2.uniform(10, 150)])), eta2=float(rng2.uniform(0.55, 0.75)),
                     wic=[float(rng2.uniform(12, 30)), 0.0, float(rng2.uniform(2, 5))], shHP=float(rng2.choice([10.0, rng2.uniform(0, 20)])))
            c['wic'][1] = c['wic'][0] + float(rng2.uniform(8, 25))
            c['prec'] = float(rng2.uniform(sat(T=c['TeMT'])['p'] / 1e5 + 3, min(60.0, c['pgc'] - 5)))
            if sy == 's2p' and k % 3 == 1: c['lpTo'] = 'par'
            if k % 5 == 2: c.update(mt2=True, TeMT2=c['TeMT'] - float(rng2.uniform(-5, 5)), SHMT2=float(rng2.uniform(0, 10)), Q0MT2=float(rng2.uniform(5, 40)), eta5=0.65)
        else:
            c['Te'] = float(rng2.uniform(-15, 0)); c['mainMT'] = True
            c['prec'] = float(rng2.uniform(sat(T=c['Te'])['p'] / 1e5 + 3, 55))
        if k % 3 == 0: c.update(lt2=True, Te2=c['Te'] - float(rng2.uniform(3, 10)), SH2=float(rng2.uniform(0, 10)), Q0LT2=float(rng2.uniform(5, 40)), eps3=float(rng2.uniform(0, 0.6)), eta4=0.65)
        if k % 2 == 0: c.update(dpxh=float(rng2.uniform(0, 1)), dpxc=float(rng2.uniform(0, 1)), dpe=float(rng2.uniform(0, 1)), dts=float(rng2.uniform(0, 2)), dtsMT=float(rng2.uniform(0, 1.5)))
        if k % 7 == 3: c['ihx1'] = False
        c.update(mscOn=True, mscDT=float(rng2.uniform(1, 10)), mscSH=float(rng2.choice([0.0, rng2.uniform(1, 20)])),
                 dpmh=float(rng2.uniform(0, 0.8)) if k % 2 else 0.0, dpmc=float(rng2.uniform(0, 0.8)) if k % 3 else 0.0)
        cases.append(c)
    out = []
    for c in cases:
        try:
            r = solve(c)
            if abs(r['bal']) > 1e-6: print('balance', r['bal'], file=sys.stderr)
            out.append(dict(inp=c, res=r))
        except Exception as e:
            print('skip', e, file=sys.stderr)
    r0 = out[0]['res']
    for sy in ('s1', 's1p', 's2', 's2p'): print(sy, sum(1 for o in out if o['inp']['sys'] == sy), 'cases')
    print('s2p LP -> parallel', sum(1 for o in out if o['inp'].get('lpTo') == 'par'), 'cases')
    print('base: EER %.3f COPh %.3f T2 %.1f x %.3f Q1 %.1f Q2 %.1f Q3 %.1f kW W %.2f kW bal %.1e' % (r0['EER'], r0['COPh'], r0['T2'], r0['x'], r0['Q1'] / 1e3, r0['Q2'] / 1e3, r0['Q3'] / 1e3, r0['W'] / 1e3, r0['bal']))
    print('no receiver in', sum(1 for o in out if o['inp']['sys'] in ('s1', 's2') and all(o['inp'].get(f) == 'pump' for f in ('feed',) + (('feed2',) if o['inp'].get('lt2') else ()) + ((('feedMT',) + (('feedMT2',) if o['inp'].get('mt2') else ())) if o['inp']['sys'] == 's2' else ()))), 'cases')
    print('MT-suction subcooler in', sum(1 for o in out if o['inp'].get('mscOn')), 'cases, working in', sum(1 for o in out if o['res']['msc_act']), ', superheat cut in', sum(1 for o in out if o['res']['msc_act'] and o['res']['msc_SH'] < o['inp']['mscSH'] - 0.05))
    print('pumped lines in', sum(1 for o in out if any(o['inp'].get(f) == 'pump' for f in ('feed', 'feed2', 'feedMT', 'feedMT2'))), 'cases')
    print('LT-2 in', sum(1 for o in out if o['inp'].get('lt2')), 'cases; MT-2 in', sum(1 for o in out if o['inp'].get('mt2')), 'cases; AC exchanger in', sum(1 for o in out if o['inp'].get('acOn')), 'cases')
    print('switched off: GC-1', sum(1 for o in out if o['inp'].get('gc1') is False), 'GC-2', sum(1 for o in out if o['inp'].get('gc2') is False), 'GC-3', sum(1 for o in out if o['inp'].get('gc3') is False),
          'GC-4', sum(1 for o in out if o['inp'].get('gc4') is False), 'IHX-1', sum(1 for o in out if o['inp'].get('ihx1') is False), 'IHX-2', sum(1 for o in out if o['inp'].get('ihx2') is False), 'IHX LT-2', sum(1 for o in out if o['inp'].get('ihx3') is False))
    print('GC-4 working in', sum(1 for o in out if o['res']['Qair'] > 1), 'cases; without GC-4 the last water GC crossed in', sum(1 for o in out if o['res']['d3'] == o['res']['d3'] and o['res']['d3'] < 0), 'cases')
    dst = os.path.join(os.path.dirname(__file__), '..', 'tests', 'ref.json')
    json.dump(json.loads(json.dumps(out).replace('NaN', 'null')), open(dst, 'w')); print(len(out), 'cases ->', dst)
