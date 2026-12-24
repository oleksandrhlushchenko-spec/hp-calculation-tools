// The D3Q19 lattice and the per-cell link words shared by the GPU and the CPU solver.
// Populations are stored as deviations from the weights (f − w): the fluid at rest is all zeros and small pressure
// differences keep their digits in 32-bit numbers.
export const C: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, -1, 0], [1, -1, 0],
  [-1, 1, 0], [1, 0, 1], [-1, 0, -1], [1, 0, -1], [-1, 0, 1], [0, 1, 1], [0, -1, -1], [0, 1, -1], [0, -1, 1],
];
export const OPP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17] as const;
export const W = [1 / 3, ...Array(6).fill(1 / 18), ...Array(12).fill(1 / 36)] as number[];
/** planes at the outlet with raised viscosity, which damps the waves; results are read before them */
export const SPONGE = 10;
export const NU_SPONGE = 0.03;
export const AIR = 0, SOLID = 1, SHEET = 2;
/** cell type = link word >> TYPE_BIT; bits 1…18: the population of this direction comes back from a wall */
export const TYPE_BIT = 20;

/** everything a solver needs; arrays are ordered (x, y, z), z runs fastest; lattice units */
export interface Domain {
  nx: number; ny: number; nz: number;
  mask: Uint8Array;
  /** inlet velocities of the plane x = 0: ny·nz·4 numbers (ux, uy, uz, 0) */
  ui: Float32Array;
  nu: number; Cs: number;
  /** loss coefficient of the perforated sheet per layer of cells */
  A0: number;
  /** the domain repeats itself across y (the check case) */
  per: boolean;
}

export function links(d: Domain): Uint32Array<ArrayBuffer> {
  const { nx, ny, nz, mask, per } = d, nyz = ny * nz, out = new Uint32Array(mask.length);
  for (let x = 0, i = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++, i++) {
    let w = mask[i] << TYPE_BIT;
    if (mask[i] !== SOLID) for (let k = 1; k < 19; k++) {
      const X = x - C[k][0], Z = z - C[k][2];
      let Y = y - C[k][1];
      if (per) Y = (Y + ny) % ny;
      if (X < 0 || X >= nx || Y < 0 || Y >= ny || Z < 0 || Z >= nz || mask[X * nyz + Y * nz + Z] === SOLID) w |= 1 << k;
    }
    out[i] = w;
  }
  return out;
}

/** a box of cells to read: start, count and stride along x, y, z */
export interface Box { x0: number; y0: number; z0: number; na: number; nb: number; nc: number; sx: number; sy: number; sz: number }
export const planeBox = (d: { nx: number; ny: number; nz: number }, axis: 'x' | 'y' | 'z', at: number): Box => ({
  x0: axis === 'x' ? at : 0, y0: axis === 'y' ? at : 0, z0: axis === 'z' ? at : 0,
  na: axis === 'x' ? 1 : d.nx, nb: axis === 'y' ? 1 : d.ny, nc: axis === 'z' ? 1 : d.nz, sx: 1, sy: 1, sz: 1,
});
export const viewBox = (d: { nx: number; ny: number; nz: number }, s: number): Box => {
  const o = s >> 1, n = (v: number) => Math.max(1, Math.floor((v - o - 1) / s) + 1);
  return { x0: Math.min(o, d.nx - 1), y0: Math.min(o, d.ny - 1), z0: Math.min(o, d.nz - 1), na: n(d.nx), nb: n(d.ny), nc: n(d.nz), sx: s, sy: s, sz: s };
};

export interface Engine {
  kind: 'gpu' | 'cpu';
  label: string;
  /** steps done and samples in the average */
  t: number; ns: number;
  /** n steps; the inlet velocity grows over the first `ramp` steps; every AVG-th step is added to the average if `avg` */
  run(n: number, ramp: number, avg: boolean): Promise<void>;
  /** (ux, uy, uz, p/ρ) of the cells of the box, of the last step or averaged; the last step of run() is a sample */
  read(b: Box, mean: boolean): Promise<Float32Array>;
  destroy(): void;
}
/** a sample is taken every AVG steps; run() takes multiples of it */
export const AVG = 10;
