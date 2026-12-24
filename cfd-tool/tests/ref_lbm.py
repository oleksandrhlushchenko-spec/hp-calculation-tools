"""Reference numbers for cpu_check.ts and geom_check.ts from the Python solver (../lbm-gpu): pip install warp-lang numpy,
then python tests/ref_lbm.py. Writes tests/ref.json."""

import hashlib
import json
import pathlib
import sys

here = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent.parent / "lbm-gpu"))
import example_plenum as E  # noqa: E402
from lbm import LBM, np  # noqa: E402

out = {"mask": {}, "runs": []}
for dx in (10.0, 20.0, 25.0):
    m, ui, p, layers = E.geometry(dx)
    out["mask"][str(int(dx))] = {
        "shape": m.shape, "sheet": layers, "inlet": int((ui[0] > 0).sum()), "ports": [int((p == i).sum()) for i in range(5)],
        "sha256": hashlib.sha256(m.tobytes()).hexdigest(),
    }
E.PIPE_LEN = 600.0  # on 25 mm cells the outlets are read 14 planes before the end
for K in (0.0, 4.0):
    m, ui, p, layers = E.geometry(25.0)
    if K == 0:
        m[m == 2] = 0
    s = LBM(m, ui, K=K, layers=layers, device="cpu")
    s.run(400, ramp=1000)
    a = s.field()
    probes = [[x, y, z] for x in (3, 10, 20) for y in (12, 20, 33) for z in (3, 6)]
    vals = [[float(v) for v in a[x, y, z]] for x, y, z in probes]
    s.run(800, ramp=1000)
    s.run(600, ramp=1000, avg=10)
    q = s.field(True)[-14][..., 0]
    q = np.array([q[p == i].sum() for i in range(5)])
    out["runs"].append({"K": K, "probes": probes, "vals": vals, "flows": [float(v) for v in q / q.sum() * E.FLOW]})
(here / "ref.json").write_text(json.dumps(out))
