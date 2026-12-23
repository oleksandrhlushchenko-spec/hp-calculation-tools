"""3D incompressible air-flow solver for ducts and plenums: lattice Boltzmann on the GPU (NVIDIA Warp).

Method: D3Q19, projected-regularised collision with fully relaxed bulk modes, Smagorinsky LES,
half-way bounce-back walls, velocity inlet at x = 0, pressure outlet at x = nx - 1 with a viscous
sponge in the last 10 planes, thin porous layer for perforated sheets.

Mask values: 0 = air, 1 = solid, 2 = porous layer. Arrays are ordered (x, y, z).
Units are lattice units; keep the largest velocity below about 0.2.
Pressure in `vel[..., 3]` is kinematic (p / rho).
Without an NVIDIA GPU the same code runs on one CPU core, several hundred times slower.
"""

import numpy as np, warp as wp

wp.config.quiet = True
wp.set_module_options({"enable_backward": False, "max_unroll": 19, "fast_math": False})
C = np.array(
    [
        [0, 0, 0],
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
        [1, 1, 0],
        [-1, -1, 0],
        [1, -1, 0],
        [-1, 1, 0],
        [1, 0, 1],
        [-1, 0, -1],
        [1, 0, -1],
        [-1, 0, 1],
        [0, 1, 1],
        [0, -1, -1],
        [0, 1, -1],
        [0, -1, 1],
    ]
)
OP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17]
WT = [1 / 3] + [1 / 18] * 6 + [1 / 36] * 12
v19 = wp.types.vector(19, wp.float32)
i19 = wp.types.vector(19, wp.int32)
CX = wp.constant(i19(*[int(a) for a in C[:, 0]]))
CY = wp.constant(i19(*[int(a) for a in C[:, 1]]))
CZ = wp.constant(i19(*[int(a) for a in C[:, 2]]))
OPP = wp.constant(i19(*OP))
W = wp.constant(v19(*WT))


@wp.func
def feq(k: int, r: float, u: wp.vec3):
    s = float(CX[k]) * u[0] + float(CY[k]) * u[1] + float(CZ[k]) * u[2]
    return W[k] * r * (1.0 + 3.0 * s + 4.5 * s * s - 1.5 * wp.dot(u, u))


@wp.kernel
def step(
    f: wp.array(dtype=wp.float32),
    h: wp.array(dtype=wp.float32),
    m: wp.array(dtype=wp.uint8),
    ui: wp.array(dtype=wp.vec3),
    vel: wp.array(dtype=wp.vec4),
    nx: int,
    ny: int,
    nz: int,
    nu: float,
    Cs: float,
    ramp: float,
    A0: float,
    per: int,
):
    x, y, z = wp.tid()
    nyz = ny * nz
    N = nx * nyz
    i = x * nyz + y * nz + z
    t = m[i]
    if t == wp.uint8(1):
        return
    g = v19()
    uo = wp.vec3()
    if x == nx - 1:
        for k in range(1, 19):
            e = f[k * N + i]
            uo = uo + wp.vec3(float(CX[k]) * e, float(CY[k]) * e, float(CZ[k]) * e)
    for k in range(19):
        X = x - CX[k]
        Y = y - CY[k]
        Z = z - CZ[k]
        b = OPP[k]
        if per == 1:
            if Y < 0:
                Y = ny - 1
            elif Y >= ny:
                Y = 0
        if X >= nx:
            g[k] = -f[b * N + i] + 2.0 * (
                W[k]
                * (
                    1.0
                    + 4.5 * wp.pow(float(CX[k]) * uo[0] + float(CY[k]) * uo[1] + float(CZ[k]) * uo[2], 2.0)
                    - 1.5 * wp.dot(uo, uo)
                )
            )
        elif X < 0:
            uw = ui[y * nz + z]
            g[k] = (
                f[b * N + i]
                + 6.0 * W[k] * (float(CX[k]) * uw[0] + float(CY[k]) * uw[1] + float(CZ[k]) * uw[2]) * ramp
            )
        elif Y < 0 or Y >= ny or Z < 0 or Z >= nz:
            g[k] = f[b * N + i]
        else:
            j = X * nyz + Y * nz + Z
            if m[j] == wp.uint8(1):
                g[k] = f[b * N + i]
            else:
                g[k] = f[k * N + j]
    r = float(0.0)
    j3 = wp.vec3()
    for k in range(19):
        r = r + g[k]
        j3 = j3 + wp.vec3(float(CX[k]) * g[k], float(CY[k]) * g[k], float(CZ[k]) * g[k])
    u = j3 / r
    xx = float(0.0)
    yy = float(0.0)
    zz = float(0.0)
    xy = float(0.0)
    xz = float(0.0)
    yz = float(0.0)
    for k in range(19):
        d = g[k] - feq(k, r, u)
        a = float(CX[k])
        b2 = float(CY[k])
        c = float(CZ[k])
        xx = xx + a * a * d
        yy = yy + b2 * b2 * d
        zz = zz + c * c * d
        xy = xy + a * b2 * d
        xz = xz + a * c * d
        yz = yz + b2 * c * d
    Q = wp.sqrt(xx * xx + yy * yy + zz * zz + 2.0 * (xy * xy + xz * xz + yz * yz))
    n1 = nu
    if x >= nx - 10:
        n1 = 0.03
    t0 = 3.0 * n1 + 0.5
    om = 1.0 / (0.5 * (t0 + wp.sqrt(t0 * t0 + 25.4558 * Cs * Cs * Q)))
    tr = (xx + yy + zz) / 3.0
    por = float(0.0)
    w3 = u
    if t == wp.uint8(2) and A0 > 0.0:
        A = 0.5 * A0 * wp.length(u)
        B = 1.0 + 0.7 * A + 0.15
        w3 = wp.vec3(u[0] / (1.0 + A), u[1] / B, u[2] / B)
        por = 1.0
    for k in range(19):
        a = float(CX[k])
        b2 = float(CY[k])
        c = float(CZ[k])
        e = feq(k, r, u)
        q = e + (1.0 - om) * 4.5 * W[k] * (
            a * a * xx
            + b2 * b2 * yy
            + c * c * zz
            + 2.0 * (a * b2 * xy + a * c * xz + b2 * c * yz)
            - (a * a + b2 * b2 + c * c) * tr
        )
        if por > 0.5:
            q = q + feq(k, r, w3) - e
        h[k * N + i] = q
    vel[i] = wp.vec4(u[0], u[1], u[2], (r - 1.0) / 3.0)


@wp.kernel
def init(f: wp.array(dtype=wp.float32), N: int):
    k, i = wp.tid()
    f[k * N + i] = W[k]


@wp.kernel
def acc(vel: wp.array(dtype=wp.vec4), s: wp.array(dtype=wp.vec4)):
    i = wp.tid()
    s[i] = s[i] + vel[i]


@wp.func
def at(vel: wp.array(dtype=wp.vec4), x: int, y: int, z: int, nx: int, ny: int, nz: int):
    q = vel[wp.clamp(x, 0, nx - 1) * ny * nz + wp.clamp(y, 0, ny - 1) * nz + wp.clamp(z, 0, nz - 1)]
    return wp.vec3(q[0], q[1], q[2])


@wp.kernel
def move(
    p: wp.array(dtype=wp.vec3),
    vp: wp.array(dtype=wp.vec3),
    age: wp.array(dtype=wp.float32),
    src: wp.array(dtype=wp.vec3),
    ns: int,
    vel: wp.array(dtype=wp.vec4),
    m: wp.array(dtype=wp.uint8),
    nx: int,
    ny: int,
    nz: int,
    dt: float,
    seed: int,
    life: float,
):
    n = wp.tid()
    q = p[n]
    a = q - wp.vec3(0.5, 0.5, 0.5)
    X = int(wp.floor(a[0]))
    Y = int(wp.floor(a[1]))
    Z = int(wp.floor(a[2]))
    fx = a[0] - float(X)
    fy = a[1] - float(Y)
    fz = a[2] - float(Z)
    u = wp.vec3()
    for i in range(2):
        for j in range(2):
            for k in range(2):
                u = u + at(vel, X + i, Y + j, Z + k, nx, ny, nz) * (
                    (1.0 - fx) * (1.0 - float(i)) + fx * float(i)
                ) * ((1.0 - fy) * (1.0 - float(j)) + fy * float(j)) * (
                    (1.0 - fz) * (1.0 - float(k)) + fz * float(k)
                )
    q = q + u * dt
    age[n] = age[n] + dt
    bad = (
        q[0] >= float(nx - 11)
        or q[0] < 0.0
        or q[1] < 0.0
        or q[1] >= float(ny)
        or q[2] < 0.0
        or q[2] >= float(nz)
        or age[n] > life
    )
    if not bad:
        bad = m[int(q[0]) * ny * nz + int(q[1]) * nz + int(q[2])] == wp.uint8(1)
    if bad:
        s = wp.rand_init(seed, n)
        q = src[wp.randi(s, 0, ns)] + wp.vec3(wp.randf(s) * 0.5, wp.randf(s) - 0.5, wp.randf(s) - 0.5)
        age[n] = 0.0
    p[n] = q
    vp[n] = u


class LBM:
    def __init__(s, m, ui, nu=0.0005, Cs=0.1, K=0.0, layers=1, device=None, per=0):
        s.per = per
        s.dev = wp.get_device(device)
        s.nx, s.ny, s.nz = m.shape
        s.N = m.size
        s.nu, s.Cs, s.K, s.layers = nu, Cs, K, layers
        s.t = 0
        s.m = wp.array(m.astype(np.uint8).ravel(), dtype=wp.uint8, device=s.dev)
        s.ui = wp.array(np.moveaxis(ui, 0, -1).reshape(-1, 3).astype(np.float32), dtype=wp.vec3, device=s.dev)
        s.f = wp.empty(19 * s.N, dtype=wp.float32, device=s.dev)
        s.h = wp.empty(19 * s.N, dtype=wp.float32, device=s.dev)
        s.vel = wp.zeros(s.N, dtype=wp.vec4, device=s.dev)
        s.s = None
        for a in (s.f, s.h):
            wp.launch(init, dim=(19, s.N), inputs=[a, s.N], device=s.dev)

    def run(s, n, ramp=2000, avg=0):
        for _ in range(n):
            wp.launch(
                step,
                dim=(s.nx, s.ny, s.nz),
                inputs=[
                    s.f,
                    s.h,
                    s.m,
                    s.ui,
                    s.vel,
                    s.nx,
                    s.ny,
                    s.nz,
                    s.nu,
                    s.Cs,
                    min(1.0, s.t / ramp),
                    s.K / s.layers,
                    s.per,
                ],
                device=s.dev,
            )
            s.f, s.h = s.h, s.f
            s.t += 1
            if avg and s.t % avg == 0:
                if s.s is None:
                    s.s = wp.zeros(s.N, dtype=wp.vec4, device=s.dev)
                    s.ns = 0
                wp.launch(acc, dim=s.N, inputs=[s.vel, s.s], device=s.dev)
                s.ns += 1

    def field(s, mean=False):
        a = s.s.numpy() / s.ns if mean else s.vel.numpy()
        return a.reshape(s.nx, s.ny, s.nz, 4)
