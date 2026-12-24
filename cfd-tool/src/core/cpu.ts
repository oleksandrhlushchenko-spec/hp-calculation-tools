// The solver on one processor core: the same scheme as gpu.ts, for browsers without WebGPU and for the tests.
import { AVG, C, NU_SPONGE, OPP, SHEET, SOLID, SPONGE, TYPE_BIT, W, links, type Box, type Domain, type Engine } from './lattice';

export class CpuEngine implements Engine {
  kind = 'cpu' as const; label = 'CPU';
  t = 0; ns = 0;
  private f: Float32Array; private h: Float32Array; private fl: Uint32Array; private vel: Float32Array; private sum: Float32Array;
  constructor(private d: Domain) {
    const N = d.mask.length;
    this.f = new Float32Array(19 * N); this.h = new Float32Array(19 * N); this.fl = links(d);
    this.vel = new Float32Array(4 * N); this.sum = new Float32Array(4 * N);
  }
  async run(n: number, ramp: number, avg: boolean): Promise<void> {
    for (let k = 0; k < n; k++) {
      this.step(Math.min(1, this.t / ramp));
      this.t++;
      if (avg && this.t % AVG === 0) { const s = this.sum, v = this.vel; for (let i = 0; i < s.length; i++) s[i] += v[i]; this.ns++; }
    }
  }
  private step(ramp: number): void {
    const { nx, ny, nz, ui, nu, Cs, A0, per } = this.d, nyz = ny * nz, N = nx * nyz;
    const { f, h, fl, vel } = this, g = new Float64Array(19);
    for (let x = 0, i = 0; x < nx; x++) {
      const t0 = 3 * (x >= nx - SPONGE ? NU_SPONGE : nu) + 0.5;
      for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++, i++) {
        const w = fl[i], ty = w >>> TYPE_BIT;
        if (ty === SOLID) continue;
        g[0] = f[i];
        for (let k = 1; k < 19; k++) {
          if (w >>> k & 1) { g[k] = f[OPP[k] * N + i]; continue; }
          const cy = C[k][1];
          let j = i - C[k][0] * nyz - cy * nz - C[k][2];
          if (per) { if (cy === 1 && y === 0) j += nyz; else if (cy === -1 && y === ny - 1) j -= nyz; }
          g[k] = f[k * N + j];
        }
        if (x === 0) {
          const q = 4 * (y * nz + z);
          for (let k = 1; k < 19; k++) if (C[k][0] === 1) g[k] += 6 * W[k] * ramp * (ui[q] + C[k][1] * ui[q + 1] + C[k][2] * ui[q + 2]);
        }
        if (x === nx - 1) {
          let ox = 0, oy = 0, oz = 0;
          for (let k = 1; k < 19; k++) { const e = f[k * N + i]; ox += C[k][0] * e; oy += C[k][1] * e; oz += C[k][2] * e; }
          const o2 = 1.5 * (ox * ox + oy * oy + oz * oz);
          for (let k = 1; k < 19; k++) if (C[k][0] === -1) { const s = -ox + C[k][1] * oy + C[k][2] * oz; g[k] = -g[k] + 2 * W[k] * (4.5 * s * s - o2); }
        }
        const dr = g[0] + g[1] + g[2] + g[3] + g[4] + g[5] + g[6] + g[7] + g[8] + g[9] + g[10] + g[11] + g[12] + g[13] + g[14] + g[15] + g[16] + g[17] + g[18], r = 1 + dr;
        const ux = (g[1] - g[2] + g[7] - g[8] + g[9] - g[10] + g[11] - g[12] + g[13] - g[14]) / r;
        const uy = (g[3] - g[4] + g[7] - g[8] - g[9] + g[10] + g[15] - g[16] + g[17] - g[18]) / r;
        const uz = (g[5] - g[6] + g[11] - g[12] - g[13] + g[14] + g[15] - g[16] - g[17] + g[18]) / r;
        const p = dr / 3;
        const xx = g[1] + g[2] + g[7] + g[8] + g[9] + g[10] + g[11] + g[12] + g[13] + g[14] - p - r * ux * ux;
        const yy = g[3] + g[4] + g[7] + g[8] + g[9] + g[10] + g[15] + g[16] + g[17] + g[18] - p - r * uy * uy;
        const zz = g[5] + g[6] + g[11] + g[12] + g[13] + g[14] + g[15] + g[16] + g[17] + g[18] - p - r * uz * uz;
        const xy = g[7] + g[8] - g[9] - g[10] - r * ux * uy, xz = g[11] + g[12] - g[13] - g[14] - r * ux * uz, yz = g[15] + g[16] - g[17] - g[18] - r * uy * uz;
        const Q = Math.sqrt(xx * xx + yy * yy + zz * zz + 2 * (xy * xy + xz * xz + yz * yz));
        const c = 4.5 * (1 - 1 / (0.5 * (t0 + Math.sqrt(t0 * t0 + 25.4558 * Cs * Cs * Q))));
        const tr = (xx + yy + zz) / 3;
        let ex = ux, ey = uy, ez = uz;
        if (ty === SHEET && A0 > 0) { const A = 0.5 * A0 * Math.sqrt(ux * ux + uy * uy + uz * uz), B = 1.15 + 0.7 * A; ex /= 1 + A; ey /= B; ez /= B; }
        const e2 = 1.5 * (ex * ex + ey * ey + ez * ez);
        for (let k = 0; k < 19; k++) {
          const a = C[k][0], b = C[k][1], q = C[k][2], s = a * ex + b * ey + q * ez;
          h[k * N + i] = W[k] * (dr + r * (3 * s + 4.5 * s * s - e2)
            + c * (a * a * xx + b * b * yy + q * q * zz + 2 * (a * b * xy + a * q * xz + b * q * yz) - (a * a + b * b + q * q) * tr));
        }
        const v = 4 * i;
        vel[v] = ux; vel[v + 1] = uy; vel[v + 2] = uz; vel[v + 3] = p;
      }
    }
    this.f = h; this.h = f;
  }
  async read(b: Box, mean: boolean): Promise<Float32Array> {
    const { ny, nz } = this.d, src = mean ? this.sum : this.vel, k = mean ? 1 / Math.max(1, this.ns) : 1, out = new Float32Array(4 * b.na * b.nb * b.nc);
    let o = 0;
    for (let a = 0; a < b.na; a++) for (let c = 0; c < b.nb; c++) for (let e = 0; e < b.nc; e++) {
      const i = 4 * (((b.x0 + a * b.sx) * ny + b.y0 + c * b.sy) * nz + b.z0 + e * b.sz);
      for (let m = 0; m < 4; m++) out[o++] = src[i + m] * k;
    }
    return out;
  }
  destroy(): void { /* nothing to free */ }
}
