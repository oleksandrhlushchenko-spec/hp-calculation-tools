"""Example: supply plenum with invented dimensions, two fan windows, five round pipes, optional perforated sheet.

python example_plenum.py [cell size in mm, default 6] [K of the sheet, default 4, 0 = no sheet]
"""

import sys
import time

from lbm import LBM, np

WIDTH, WIDTH_IN, HEIGHT = 1300.0, 1000.0, 300.0  # mm: at the pipes, at the unit, height
LENGTH, PIPE_LEN, PIPE_D, PITCH, PIPES = 360.0, 300.0, 197.0, 250.0, 5
WINDOWS = [(-300.0, 300.0), (200.0, 300.0)]  # centre and width of each fan window, mm
SHEET_AT, FLOW = 200.0, 3000.0  # mm from the unit, m3/h
U = 0.05  # inlet velocity in lattice units


def geometry(dx):
    ny, nz = round(WIDTH / dx), round(HEIGHT / dx)
    n1 = round(LENGTH / dx)
    nx = n1 + round(PIPE_LEN / dx)
    y = (np.arange(ny) - (ny - 1) / 2) * dx
    z = (np.arange(nz) - (nz - 1) / 2) * dx
    yy, zz = np.meshgrid(y, z, indexing="ij")
    mask = np.zeros((nx, ny, nz), np.uint8)
    for i in range(n1):
        half = np.interp((i + 0.5) * dx, [0, LENGTH], [WIDTH_IN / 2, WIDTH / 2])
        mask[i][np.abs(y) > half] = 1
    layers = max(2, round(12 / dx))
    k = round(SHEET_AT / dx)
    sheet = mask[k : k + layers]
    sheet[sheet == 0] = 2
    port = np.full((ny, nz), -1)
    for i in range(PIPES):
        port[np.hypot(yy - PITCH * (i - (PIPES - 1) / 2), zz) < PIPE_D / 2] = i
    mask[n1:][:, port < 0] = 1
    ui = np.zeros((3, ny, nz), np.float32)
    for centre, width in WINDOWS:
        ui[0][(np.abs(yy - centre) < width / 2) & (np.abs(zz) < 0.4 * HEIGHT)] = U
    return mask, ui, port, layers


if __name__ == "__main__":
    dx = float(sys.argv[1]) if len(sys.argv) > 1 else 6.0
    K = float(sys.argv[2]) if len(sys.argv) > 2 else 4.0
    mask, ui, port, layers = geometry(dx)
    sim = LBM(mask, ui, K=K, layers=layers)
    steps = int(12 * mask.shape[0] / U)
    start = time.time()
    sim.run(steps // 2)
    sim.run(steps // 2, avg=10)
    plane = sim.field(mean=True)[-14][..., 0]  # just before the sponge
    q = np.array([plane[port == i].sum() for i in range(PIPES)])
    print(sim.dev, f"{sim.N / 1e6:.2f} M cells, {steps} steps, {time.time() - start:.0f} s")
    print("m3/h per pipe:", np.round(q / q.sum() * FLOW).astype(int))
