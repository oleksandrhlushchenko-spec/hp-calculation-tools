// From the inputs (mm, m³/h) to the lattice: cells, inlet velocities, outlet pipes, scales.
// x runs along the flow from the unit, y across (0 = centre), z up (0 = centre).
import { AIR, SHEET, SOLID, type Domain } from './lattice';

export interface Win { y: number; z: number; w: number; h: number; q: number }
export interface Pipe { y: number; z: number; d: number }
export interface Inputs {
  kind: 'plenum' | 'duct' | 'check';
  flow: number; tAir: number;
  /** plenum: width at the unit and at the pipes, height, length, length of the widening part, length of the pipes */
  wIn: number; wOut: number; h: number; len: number; taper: number; pipeL: number;
  wins: Win[];
  /** pipes in a row (count, diameter, pitch) or each with its own place */
  nP: number; dP: number; pitch: number; own: 'no' | 'yes'; pipes: Pipe[];
  /** duct: section before and after the transition, lengths of the three parts, sideways shift of the outlet, skew of the
   *  inlet velocity across y (%) */
  sec: 'rect' | 'round'; aW: number; aH: number; bW: number; bH: number; l1: number; l2: number; l3: number; off: number; skew: number;
  sheet: 'no' | 'yes'; shX: number; shMode: 'K' | 'free'; shK: number; shF: number;
  /** cell (mm); check case: cells in the inlet height */
  dx: number; chk: number;
  /** velocity of the lattice, its viscosity, Smagorinsky constant, run length in domain passes */
  U: number; nu: number; Cs: number; pass: number;
}
export const DEFAULTS: Inputs = {
  kind: 'plenum', flow: 3000, tAir: 20,
  wIn: 1000, wOut: 1300, h: 300, len: 360, taper: 360, pipeL: 300,
  wins: [{ y: -300, z: 0, w: 300, h: 240, q: 50 }, { y: 200, z: 0, w: 300, h: 240, q: 50 }],
  nP: 5, dP: 197, pitch: 250, own: 'no', pipes: [],
  sec: 'rect', aW: 400, aH: 250, bW: 700, bH: 250, l1: 300, l2: 400, l3: 900, off: 0, skew: 0,
  sheet: 'no', shX: 200, shMode: 'free', shK: 4, shF: 50,
  dx: 8, chk: 16, U: 0.05, nu: 0.0005, Cs: 0.1, pass: 12,
};
/** loss coefficient of a thin sharp-edged perforated sheet with the free area f (0…1), Idelchik */
export const sheetK = (f: number) => ((0.707 * Math.sqrt(1 - f) + 1 - f) / f) ** 2;
export const kOf = (i: Inputs) => (i.sheet === 'no' ? 0 : i.shMode === 'K' ? i.shK : sheetK(i.shF / 100));
export const pipesOf = (i: Inputs): Pipe[] => (i.own === 'yes' ? i.pipes : Array.from({ length: i.nP }, (_, k) => ({ y: i.pitch * (k - (i.nP - 1) / 2), z: 0, d: i.dP })));
export const density = (tAir: number) => 353.05 / (tAir + 273.15);

export interface Size { nx: number; ny: number; nz: number; cells: number; steps: number }
export interface Case extends Size {
  dom: Domain;
  dx: number;
  /** outlet pipe of each cell of the outlet section (ny·nz), −1 = wall; duct and check: one outlet, 0 */
  port: Int16Array; nPort: number;
  /** m/s per lattice unit of velocity; seconds per step; Pa per lattice unit of p/ρ */
  cu: number; dt: number; cp: number;
  /** half of the steps before the average starts */
  warm: number;
  /** plane where the outlets are read (before the damped planes) and the inlet plane of the losses */
  xOut: number; xRef: number;
  /** middle plane of the sheet, −1 without it */
  xSheet: number;
  /** coordinate of the centre of cell 0, mm */
  y0: number; z0: number;
  /** mean real velocities, m/s: largest inlet window, outlets */
  uIn: number; uOut: number;
}
const len = (i: Inputs) => (i.kind === 'plenum' ? i.len + i.pipeL : i.l1 + i.l2 + i.l3);
export function sizeOf(i: Inputs): Size {
  let nx: number, ny: number, nz: number;
  if (i.kind === 'check') { const h = 2 * Math.round(i.chk / 2); nx = 16 * h; ny = Math.max(8, h / 2); nz = 2 * h; } else {
    const w = i.kind === 'plenum' ? Math.max(i.wIn, i.wOut) : Math.max(i.aW, i.bW + 2 * Math.abs(i.off)), h = i.kind === 'plenum' ? i.h : i.sec === 'round' ? w : Math.max(i.aH, i.bH);
    nx = i.kind === 'plenum' ? Math.round(i.len / i.dx) + Math.round(i.pipeL / i.dx) : Math.round(len(i) / i.dx); ny = Math.round(w / i.dx); nz = Math.round(h / i.dx);
  }
  const half = Math.ceil((i.kind === 'check' ? 4 * nx / 0.08 : i.pass * nx / i.U) / 20) * 10;
  return { nx, ny, nz, cells: nx * ny * nz, steps: 2 * half };
}
/** what is wrong with the inputs: message key and numbers, or null */
export function faults(i: Inputs): [string, Record<string, number>] | null {
  if (i.kind === 'check') return null;
  if (i.kind === 'plenum') {
    const p = pipesOf(i), yMax = i.wOut / 2, zMax = i.h / 2;
    if (!i.wins.length) return ['bad.nowin', {}];
    if (!p.length) return ['bad.nopipe', {}];
    if (i.taper > i.len) return ['bad.taper', {}];
    for (let k = 0; k < i.wins.length; k++) { const w = i.wins[k]; if (Math.abs(w.y) + w.w / 2 > i.wIn / 2 + 0.5 || Math.abs(w.z) + w.h / 2 > zMax + 0.5) return ['bad.win', { n: k + 1 }]; }
    for (let k = 0; k < p.length; k++) {
      if (Math.abs(p[k].y) + p[k].d / 2 > yMax + 0.5 || Math.abs(p[k].z) + p[k].d / 2 > zMax + 0.5) return ['bad.pipe', { n: k + 1 }];
      for (let m = 0; m < k; m++) if (Math.hypot(p[k].y - p[m].y, p[k].z - p[m].z) < (p[k].d + p[m].d) / 2 - 0.5) return ['bad.cross', { a: m + 1, b: k + 1 }];
    }
    if (!(i.wins.reduce((a, w) => a + w.q, 0) > 0)) return ['bad.share', {}];
    if (i.sheet === 'yes' && (i.shX < 4 * i.dx || i.shX > i.len - 4 * i.dx)) return ['bad.sheet', {}];
    if (i.pipeL < 20 * i.dx) return ['bad.tail', { l: Math.ceil(20 * i.dx) }];
  } else {
    if (i.sheet === 'yes' && (i.shX < 4 * i.dx || i.shX > len(i) - 30 * i.dx)) return ['bad.sheet', {}];
    if (i.l3 < 20 * i.dx) return ['bad.tail', { l: Math.ceil(20 * i.dx) }];
  }
  const s = sizeOf(i);
  if (Math.min(s.ny, s.nz) < 6 || s.nx < 40) return ['bad.coarse', {}];
  return null;
}

export function build(i: Inputs): Case {
  const s = sizeOf(i), { nx, ny, nz } = s, nyz = ny * nz, dx = i.kind === 'check' ? 1 : i.dx;
  const mask = new Uint8Array(s.cells), ui = new Float32Array(4 * nyz), port = new Int16Array(nyz).fill(-1);
  const y0 = -(ny - 1) / 2 * dx, z0 = -(nz - 1) / 2 * dx, Y = (b: number) => y0 + b * dx, Z = (c: number) => z0 + c * dx;
  const sheetAt = (x: number, layers: number) => { for (let k = x * nyz; k < (x + layers) * nyz; k++) if (mask[k] === AIR) mask[k] = SHEET; };
  let nPort = 1, cu = 1, uIn = 1, uOut = 0.5, xSheet = -1, A0 = 0, nu = i.nu, xRef = 2;
  if (i.kind === 'check') {
    // sudden expansion 1:2 between two plates; the small unevenness of the inlet lets the flow choose its side
    const h = nz / 2, up = 2 * h, U = 0.08;
    let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    for (let x = 0; x < up; x++) for (let k = 0; k < nyz; k++) { const z = k % nz; if (z < h / 2 || z >= h / 2 + h) mask[x * nyz + k] = SOLID; }
    for (let k = 0; k < nyz; k++) { const z = k % nz; port[k] = 0; if (z >= h / 2 && z < h / 2 + h) ui[4 * k] = U * (1 + 0.07 * rnd()); }
    cu = 1 / U; nu = 0.0005 * h / 24; xRef = up - Math.round(h / 4);
  } else {
    const real = new Float64Array(nyz), Q = i.flow / 3600, a = (dx / 1000) ** 2;
    if (i.kind === 'plenum') {
      const n1 = Math.round(i.len / dx), pipes = pipesOf(i), tot = i.wins.reduce((v, w) => v + w.q, 0);
      nPort = pipes.length;
      for (let x = 0; x < n1; x++) {
        const f = i.taper > 0 ? Math.min(1, (x + 0.5) * dx / i.taper) : 1, half = (i.wIn + (i.wOut - i.wIn) * f) / 2;
        for (let b = 0; b < ny; b++) if (Math.abs(Y(b)) > half) mask.fill(SOLID, x * nyz + b * nz, x * nyz + (b + 1) * nz);
      }
      for (let b = 0, k = 0; b < ny; b++) for (let c = 0; c < nz; c++, k++) pipes.forEach((p, n) => { if (Math.hypot(Y(b) - p.y, Z(c) - p.z) < p.d / 2) port[k] = n; });
      for (let x = n1; x < nx; x++) for (let k = 0; k < nyz; k++) if (port[k] < 0) mask[x * nyz + k] = SOLID;
      for (const w of i.wins) {
        const cells: number[] = [];
        for (let b = 0, k = 0; b < ny; b++) for (let c = 0; c < nz; c++, k++) if (Math.abs(Y(b) - w.y) < w.w / 2 && Math.abs(Z(c) - w.z) < w.h / 2 && mask[k] === AIR) cells.push(k);
        for (const k of cells) real[k] += Q * w.q / tot / (cells.length * a);
      }
    } else {
      for (let x = 0; x < nx; x++) {
        const f = Math.min(1, Math.max(0, i.l2 > 0 ? ((x + 0.5) * dx - i.l1) / i.l2 : (x + 0.5) * dx > i.l1 ? 1 : 0));
        const w = i.aW + (i.bW - i.aW) * f, h = i.sec === 'round' ? w : i.aH + (i.bH - i.aH) * f, o = i.off * f;
        for (let b = 0, k = 0; b < ny; b++) for (let c = 0; c < nz; c++, k++) {
          const y = Y(b) - o, z = Z(c), inside = i.sec === 'round' ? Math.hypot(y, z) < w / 2 : Math.abs(y) < w / 2 && Math.abs(z) < h / 2;
          if (!inside) mask[x * nyz + k] = SOLID; else if (x === nx - 1) port[k] = 0;
        }
      }
      let sum = 0;
      for (let b = 0, k = 0; b < ny; b++) for (let c = 0; c < nz; c++, k++) if (mask[k] === AIR) { real[k] = 1 + i.skew / 100 * Y(b) / (i.aW / 2); sum += real[k]; }
      for (let k = 0; k < nyz; k++) real[k] *= Q / (sum * a);
    }
    if (i.sheet === 'yes') {
      const layers = Math.max(2, Math.round(12 / dx)), x = Math.round(i.shX / dx);
      sheetAt(x, layers); A0 = kOf(i) / layers; xSheet = x + (layers >> 1);
    }
    uIn = real.reduce((m, v) => Math.max(m, v), 0);
    uOut = Q / (port.reduce((n, p) => n + (p >= 0 ? 1 : 0), 0) * a);
    // the lattice velocity belongs to the faster of the inlet and the outlets
    cu = Math.max(uIn, uOut) / i.U;
    for (let k = 0; k < nyz; k++) ui[4 * k] = real[k] / cu;
  }
  return {
    ...s, dom: { nx, ny, nz, mask, ui, nu, Cs: i.Cs, A0, per: i.kind === 'check' }, dx, port, nPort, cu, dt: dx / 1000 / cu, cp: density(i.tAir) * cu * cu,
    warm: s.steps / 2, xOut: nx - 14, xRef, xSheet, y0, z0, uIn, uOut,
  };
}
