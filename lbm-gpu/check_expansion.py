"""Sudden expansion 1:2 between two plates, periodic sideways. Borda-Carnot theory: loss 0.25, pressure rise 0.50.

python check_expansion.py [cells in the inlet height, default 24] [steps, default 14000]
"""

import sys, time
from lbm import LBM, np

h = int(sys.argv[1]) if len(sys.argv) > 1 else 24
T = int(sys.argv[2]) if len(sys.argv) > 2 else 14000
n = 2 * h
up = 2 * h
nx = up + 14 * h
ny = max(8, h // 2)
U = 0.08
m = np.zeros((nx, ny, n), np.uint8)
m[:up, :, : h // 2] = 1
m[:up, :, h // 2 + h :] = 1
ui = np.zeros((3, ny, n), np.float32)
ui[0, :, h // 2 : h // 2 + h] = U
ui[0] *= 1 + 0.02 * np.random.default_rng(0).standard_normal((ny, n))
L = LBM(m, ui, nu=0.0005 * h / 24, per=1)
t = time.time()
L.run(T // 2)
L.run(T - T // 2, avg=5)
q = L.field(True)
f = (
    lambda x: ((q[x][..., 3] + 0.5 * (q[x][..., :3] ** 2).sum(-1)) * q[x][..., 0]).sum()
    / q[x][..., 0].sum()
    / (0.5 * U * U)
)
P = lambda x: float(q[x][..., 3][m[x] == 0].mean() / (0.5 * U * U))
print(L.dev, "MLUPS", round(L.N * T / (time.time() - t) / 1e6, 1))
x0 = up - h // 4
for a in (2, 4, 6, 8, 10, 12):
    print(
        "x/h",
        a,
        "loss",
        round(float(f(x0) - f(up + a * h)), 3),
        "p rise",
        round(P(up + a * h) - P(x0), 3),
        "(theory 0.50)",
    )
