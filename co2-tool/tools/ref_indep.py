# Independent reference (written separately from tools/ref.py): CO2 cycles A-H straight from CoolProp, no shared
# code with the application. Output -> tests/indep.json (x, m, W, EER, T2 and the EER optimum of case C).
import CoolProp.CoolProp as CP, json
F='CO2'; K=273.15
def h_pT(p,T): return CP.PropsSI('H','P',p,'T',T+K,F)
def s_ph(p,h): return CP.PropsSI('S','P',p,'H',h,F)
def h_ps(p,s): return CP.PropsSI('H','P',p,'S',s,F)
def T_ph(p,h): return CP.PropsSI('T','P',p,'H',h,F)-K
def psat(T): return CP.PropsSI('P','T',T+K,'Q',0,F)
def hl(p): return CP.PropsSI('H','P',p,'Q',0,F)
def hv(p): return CP.PropsSI('H','P',p,'Q',1,F)
def comp(p1,h1,p2,eta):
    h2s=h_ps(p2,s_ph(p1,h1)); return h1+(h2s-h1)/eta
out={}
def ihx_cases(sys,Te,SH,Q0,pgc,T3,prec,eta,TeMT=None,SHMT=None,Q0MT=0,eta2=0.65,eta3=0.65,lpp=False,eps=0,eps2=0):
    pe=psat(Te); pg=pgc*1e5; pr=prec*1e5
    h6=h_pT(pe,Te+SH); h3=h_pT(pg,T3); L=hl(pr); V=hv(pr)
    two = sys in ('s2','s2p'); par = sys in ('s1p','s2p')
    pMT=psat(TeMT) if two else None
    hMT=h_pT(pMT,TeMT+SHMT) if two else None
    pFin = pe if sys=='s1' else (pMT if sys=='s2' else pr)
    # IHX2 fixed point (per kg GC flow)
    q2=0; TF=T_ph(pFin,V)
    for _ in range(200):
        x=(h3-q2-L)/(V-L)
        qn = eps2*max(0,min(x*(h_pT(pFin,T3)-V), h3-h_pT(pg,TF))) if (eps2>0 and T3>TF) else 0
        if abs(qn-q2)<1e-6: q2=qn; break
        q2=qn
    h3x=h3-q2; x=(h3x-L)/(V-L); hFx=V+(q2/x if x>0 else 0)
    # IHX1: liquid L against LT suction gas
    hLx=L; h1=h6
    for _ in range(300):
        me=Q0/(h6-hLx); mMT=Q0MT/(hMT-hLx) if two else 0
        mL=me+mMT
        if sys=='s1': mc=me+x/(1-x)*mL; h7=(me*h6+(mc-me)*V)/mc
        else: mc=me; h7=h6
        T7=T_ph(pe,h7); TL=T_ph(pr,L)
        Q1=eps*max(0,min(mc*(h_pT(pe,TL)-h7), mL*(L-h_pT(pr,T7)))) if eps>0 else 0
        hn=L-Q1/mL; h1=h7+Q1/mc
        if abs(hn-hLx)<1e-7: hLx=hn; break
        hLx=hn
    m=mL/(1-x); mf=x*m
    r=dict(x=x,m=m,me=me,mMT=mMT,mf=mf)
    if not two:
        if par: # s1p
            hc2=comp(pe,h1,pg,eta); W1=me*(hc2-h1); hp2=comp(pr,hFx,pg,eta3); W3=mf*(hp2-hFx); W=W1+W3; h2=(me*hc2+mf*hp2)/m
            r.update(W1=W1,W3=W3,Tc2=T_ph(pg,hc2),Tp2=T_ph(pg,hp2))
        else:
            hc2=comp(pe,h1,pg,eta); W=mc*(hc2-h1); h2=hc2; r.update(W1=W)
    else:
        pmid = pr if lpp else pMT
        hi1=comp(pe,h1,pmid,eta); W1=me*(hi1-h1)
        if lpp:
            mP=me+mf; hPs=(me*hi1+mf*hFx)/mP; mHP=mMT; hi3=hMT
        elif sys=='s2':
            mHP=me+mMT+mf; hi3=(me*hi1+mMT*hMT+mf*hFx)/mHP; mP=0
        else:
            mHP=me+mMT; hi3=(me*hi1+mMT*hMT)/mHP; mP=mf; hPs=hFx
        hc2=comp(pMT,hi3,pg,eta2); W2=mHP*(hc2-hi3)
        W3=0; hp2=None
        if mP>0: hp2=comp(pr,hPs,pg,eta3); W3=mP*(hp2-hPs)
        W=W1+W2+W3; h2=(mHP*hc2+(mP*hp2 if mP>0 else 0))/m
        r.update(W1=W1,W2=W2,W3=W3,Ti1=T_ph(pmid,hi1),Ti3=T_ph(pMT,hi3),Tc2=T_ph(pg,hc2),Tp2=(T_ph(pg,hp2) if hp2 else None),mHP=mHP,mP=mP)
    r.update(W=W,EER=(Q0+Q0MT)/W,T2=T_ph(pg,h2),h3=h3,hL=L,h1=h1)
    return r
C=dict(
 A_s1=dict(sys='s1',Te=-5,SH=5,Q0=100e3,pgc=90,T3=35,prec=40,eta=0.65),
 B_s2=dict(sys='s2',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=30e3,Q0MT=100e3,pgc=95,T3=38,prec=38,eta=0.65),
 C_s2p=dict(sys='s2p',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=30e3,Q0MT=100e3,pgc=85,T3=33,prec=36,eta=0.65),
 D_s2p_crit=dict(sys='s2p',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=30e3,Q0MT=100e3,pgc=75,T3=30,prec=36,eta=0.65),
 E_s2p_sub=dict(sys='s2p',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=30e3,Q0MT=100e3,pgc=70,T3=27,prec=36,eta=0.65),
 F_s2p_win=dict(sys='s2p',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=15e3,Q0MT=25e3,pgc=45,T3=5,prec=35,eta=0.65),
 G_s2p_ihx=dict(sys='s2p',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=30e3,Q0MT=100e3,pgc=90,T3=35,prec=38,eta=0.65,eps=0.3,eps2=0.3),
 H_s2p_lpp=dict(sys='s2p',Te=-30,SH=5,TeMT=-8,SHMT=5,Q0=30e3,Q0MT=100e3,pgc=90,T3=35,prec=38,eta=0.65,lpp=True),
)
for k,c in C.items(): out[k]=ihx_cases(**c)
# optimum for C
best=None
import numpy as np
for p in np.arange(70,110,0.1):
    try:
        r=ihx_cases(**{**C['C_s2p'],'pgc':p})
        if best is None or r['EER']>best[1]: best=(p,r['EER'])
    except Exception as e: pass
out['optC']=best
print(json.dumps(out,indent=1))
