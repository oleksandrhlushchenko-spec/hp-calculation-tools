# Writes tests/ref_fluids.json: reference values from the package fluids 1.3 (C. Bell, MIT): python ref_fluids.py > ref_fluids.json
import json, math
from fluids.fittings import *
from fluids.friction import Colebrook
o={'lambda':[],'con':[],'exp':[],'cb':[],'cr':[],'db':[],'dr':[]}
for Re in (5e3,3e4,2e5,2e6):
  for e in (1e-5,4e-4,1e-3,2e-2): o['lambda'].append([Re,e,Colebrook(Re,e)])
for f in (0.2,0.5,0.8):
  for a in (15,30,45,90): 
    o['con'].append([f,a,0.02,contraction_conical(1,math.sqrt(f),fd=0.02,angle=a,method='Rennels')])
    o['exp'].append([f,a,0.02,diffuser_conical(math.sqrt(f),1,fd=0.02,angle=a,method='Rennels')])
for d in (0.5,0.62,0.7,0.8,0.9,1.0):
  for q in (0.1,0.35,0.5,0.8):
    for a in (30,45,60,90):
      o['cb'].append([q,d*d,a,K_branch_converging_Crane(1,d,1-q,q,a)])
      o['cr'].append([q,d*d,a,K_run_converging_Crane(1,d,1-q,q,a)])
      if a!=60: o['db'].append([q,d*d,a,K_branch_diverging_Crane(1,d,1-q,q,a)])
      o['dr'].append([q,d*d,K_run_diverging_Crane(1,d,1-q,q,a)])
print(json.dumps(o))
