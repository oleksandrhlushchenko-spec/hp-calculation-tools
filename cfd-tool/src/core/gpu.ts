// The solver on the graphics card: WebGPU compute shaders. The WGSL text is written out for the size of the domain, with
// the loop over the 19 directions unrolled. Two copies of the populations take turns as source and target.
import { AVG, C, NU_SPONGE, OPP, SPONGE, TYPE_BIT, W, links, type Box, type Domain, type Engine } from './lattice';

/** bytes per cell: two copies of 19 populations, the link word, velocity + pressure, their sum */
export const BYTES = 2 * 76 + 4 + 16 + 16;
const WG = 64, ROW = 65535;            // workgroup size, most workgroups per dimension
const SLOT = 256, MAXB = 400;          // bytes per step in the uniform buffer, most steps per submit

const fl = (v: number) => { const s = String(Math.fround(v)); return /[.e]/.test(s) ? s : s + '.0'; };
const lin = (c: readonly number[], n: string[]) => c.map((v, a) => (v ? `${v > 0 ? '+' : '-'} ${n[a]}` : '')).filter(Boolean).join(' ').replace(/^\+ /, '') || '0.0';

export function shader(d: Domain): string {
  const { nx, ny, nz, per } = d, nyz = ny * nz, N = nx * nyz, K = [...Array(19).keys()];
  const src = (k: number) => {
    if (!k) return 'let g0 = f[i];';
    const [cx, cy, cz] = C[k], off = -cx * nyz - cy * nz - cz;
    let j = `i ${off < 0 ? '-' : '+'} ${Math.abs(off)}u`;
    // unsigned numbers wrap around, so the order of the additions does not matter
    if (per && cy) j += cy > 0 ? ` + select(0u, ${nyz}u, y == 0u)` : ` - select(0u, ${nyz}u, y == ${ny - 1}u)`;
    return `var g${k} = f[select(${k * N}u + ${j}, ${OPP[k] * N}u + i, (w & ${1 << k}u) != 0u)];`;
  };
  const sum = (sel: (c: readonly number[]) => number) => K.filter(k => sel(C[k])).map((k, n) => `${sel(C[k]) > 0 ? (n ? '+ ' : '') : '- '}g${k}`).join(' ');
  const quad = ([a, b, c]: readonly number[]) => {
    const t: string[] = [];
    if (a) t.push('xx'); if (b) t.push('yy'); if (c) t.push('zz');
    if (a && b) t.push(`${a * b > 0 ? '' : '-'}2.0 * xy`); if (a && c) t.push(`${a * c > 0 ? '' : '-'}2.0 * xz`); if (b && c) t.push(`${b * c > 0 ? '' : '-'}2.0 * yz`);
    const n = a * a + b * b + c * c;
    return t.length ? t.join(' + ') + ` - ${fl(n)} * tr` : '0.0';
  };
  return `
struct Step { ramp: f32, avg: u32 };
@group(0) @binding(0) var<storage, read> f: array<f32>;
@group(0) @binding(1) var<storage, read_write> h: array<f32>;
@group(0) @binding(2) var<storage, read> lk: array<u32>;
@group(0) @binding(3) var<storage, read> ui: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> acc: array<vec4f>;
@group(0) @binding(6) var<uniform> st: Step;
override OUT: bool = false;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x + id.y * ${WG * ROW}u;
  if (i >= ${N}u) { return; }
  let w = lk[i]; let ty = w >> ${TYPE_BIT}u;
  if (ty == 1u) { return; }
  let x = i / ${nyz}u; let yz = i - x * ${nyz}u;${per ? ` let y = yz / ${nz}u;` : ''}
  ${K.map(src).join('\n  ')}
  if (x == 0u) {
    let u0 = ui[yz].xyz * st.ramp;
    ${K.filter(k => C[k][0] === 1).map(k => `g${k} += ${fl(6 * W[k])} * (${lin(C[k], ['u0.x', 'u0.y', 'u0.z'])});`).join(' ')}
  }
  if (x == ${nx - 1}u) {
    ${K.slice(1).map(k => `let e${k} = f[${k * N}u + i];`).join(' ')}
    let o = vec3f(${[0, 1, 2].map(a => K.filter(k => C[k][a]).map(k => `${C[k][a] > 0 ? '+' : '-'} e${k}`).join(' ').replace(/^\+ /, '')).join(', ')});
    let o2 = 1.5 * dot(o, o); var s = 0.0;
    ${K.filter(k => C[k][0] === -1).map(k => `s = ${lin(C[k], ['o.x', 'o.y', 'o.z'])}; g${k} = ${fl(2 * W[k])} * (4.5 * s * s - o2) - g${k};`).join('\n    ')}
  }
  let dr = ${sum(() => 1)}; let r = 1.0 + dr;
  let u = vec3f(${sum(c => c[0])}, ${sum(c => c[1])}, ${sum(c => c[2])}) / r;
  let p = dr / 3.0;
  let xx = ${sum(c => c[0] * c[0])} - p - r * u.x * u.x;
  let yy = ${sum(c => c[1] * c[1])} - p - r * u.y * u.y;
  let zz = ${sum(c => c[2] * c[2])} - p - r * u.z * u.z;
  let xy = ${sum(c => c[0] * c[1])} - r * u.x * u.y;
  let xz = ${sum(c => c[0] * c[2])} - r * u.x * u.z;
  let yzs = ${sum(c => c[1] * c[2])} - r * u.y * u.z;
  let Q = sqrt(xx * xx + yy * yy + zz * zz + 2.0 * (xy * xy + xz * xz + yzs * yzs));
  let t0 = select(${fl(3 * d.nu + 0.5)}, ${fl(3 * NU_SPONGE + 0.5)}, x >= ${nx - SPONGE}u);
  let c = 4.5 * (1.0 - 2.0 / (t0 + sqrt(t0 * t0 + ${fl(25.4558 * d.Cs * d.Cs)} * Q)));
  let tr = (xx + yy + zz) / 3.0;
  var e = u;
  ${d.A0 > 0 ? `if (ty == 2u) { let A = ${fl(0.5 * d.A0)} * length(u); let B = 1.15 + 0.7 * A; e = vec3f(u.x / (1.0 + A), u.y / B, u.z / B); }` : ''}
  let e2 = 1.5 * dot(e, e);
  ${K.map(k => `{ let s = ${lin(C[k], ['e.x', 'e.y', 'e.z'])}; h[${k * N}u + i] = ${fl(W[k])} * (dr + r * (3.0 * s + 4.5 * s * s - e2) + c * (${quad(C[k]).replace(/\byz\b/g, 'yzs')})); }`).join('\n  ')}
  if (OUT) { let v = vec4f(u, p); vel[i] = v; if (st.avg != 0u) { acc[i] += v; } }
}`;
}
const READER = (d: Domain) => `
struct Box { o: vec3u, n: vec3u, s: vec3u };
@group(0) @binding(0) var<storage, read> a: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> b: array<vec4f>;
@group(0) @binding(2) var<uniform> q: Box;
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x + id.y * ${WG * ROW}u;
  if (k >= q.n.x * q.n.y * q.n.z) { return; }
  let l = k / q.n.z; let c = vec3u(l / q.n.y, l % q.n.y, k % q.n.z) * q.s + q.o;
  b[k] = a[(c.x * ${d.ny}u + c.y) * ${d.nz}u + c.z];
}`;

export interface GpuInfo { label: string; maxCells: number; soft: boolean }
export async function gpuAdapter(): Promise<GPUAdapter | null> {
  const g = typeof navigator !== 'undefined' ? navigator.gpu : undefined;
  if (!g) return null;
  try { return await g.requestAdapter({ powerPreference: 'high-performance' }); } catch { return null; }
}
export function gpuInfo(a: GPUAdapter): GpuInfo {
  const i = a.info, label = i.description || [i.vendor, i.architecture].filter(Boolean).join(' ') || 'GPU';
  return { label, maxCells: Math.floor(Math.min(a.limits.maxStorageBufferBindingSize, a.limits.maxBufferSize) / 76), soft: /swiftshader|llvmpipe|basic render/i.test(label) };
}

export class GpuEngine implements Engine {
  kind = 'gpu' as const; t = 0; ns = 0; label = '';
  private lost = '';
  private constructor(private dev: GPUDevice, private d: Domain, private N: number, private plain: GPUComputePipeline, private out: GPUComputePipeline, private reader: GPUComputePipeline,
    private groups: GPUBindGroup[], private stepBuf: GPUBuffer, private boxBuf: GPUBuffer, private vel: GPUBuffer, private acc: GPUBuffer) {
    void dev.lost.then(i => { this.lost = i.message || i.reason || 'device lost'; });
  }
  static async make(d: Domain): Promise<GpuEngine> {
    const ad = await gpuAdapter();
    if (!ad) throw new Error('gpu.none');
    const N = d.mask.length, info = gpuInfo(ad);
    if (N > info.maxCells) throw new Error('gpu.size');
    const dev = await ad.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: ad.limits.maxStorageBufferBindingSize, maxBufferSize: ad.limits.maxBufferSize } });
    try {
      dev.pushErrorScope('out-of-memory'); dev.pushErrorScope('validation');
      const S = GPUBufferUsage.STORAGE, D = GPUBufferUsage.COPY_DST, U = GPUBufferUsage.UNIFORM;
      const buf = (size: number, usage: number) => dev.createBuffer({ size, usage });
      const f = buf(76 * N, S), h = buf(76 * N, S), lk = buf(4 * N, S | D), ui = buf(d.ui.byteLength, S | D), vel = buf(16 * N, S), acc = buf(16 * N, S);
      const stepBuf = buf(SLOT * MAXB, U | D), boxBuf = buf(48, U | D);
      const words = links(d);
      for (let o = 0, B = 1 << 24; o < N; o += B) dev.queue.writeBuffer(lk, 4 * o, words, o, Math.min(B, N - o));
      dev.queue.writeBuffer(ui, 0, d.ui as Float32Array<ArrayBuffer>);
      const lay = dev.createBindGroupLayout({ entries: [...['read-only-storage', 'storage', 'read-only-storage', 'read-only-storage', 'storage', 'storage'].map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: type as GPUBufferBindingType } })),
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 8 } }] });
      const layout = dev.createPipelineLayout({ bindGroupLayouts: [lay] }), module = dev.createShaderModule({ code: shader(d) });
      const pipe = (OUT: number) => dev.createComputePipelineAsync({ layout, compute: { module, entryPoint: 'main', constants: { OUT } } });
      const [plain, out, reader] = await Promise.all([pipe(0), pipe(1), dev.createComputePipelineAsync({ layout: 'auto', compute: { module: dev.createShaderModule({ code: READER(d) }), entryPoint: 'main' } })]);
      const group = (a: GPUBuffer, b: GPUBuffer) => dev.createBindGroup({ layout: lay, entries: [a, b, lk, ui, vel, acc].map((buffer, binding) => ({ binding, resource: { buffer } })).concat([{ binding: 6, resource: { buffer: stepBuf, size: 8 } as GPUBufferBinding }]) });
      const groups = [group(f, h), group(h, f)];
      const bad = await dev.popErrorScope(), oom = await dev.popErrorScope();
      if (oom) throw new Error('gpu.mem');
      if (bad) throw new Error('GPU: ' + bad.message);
      const e = new GpuEngine(dev, d, N, plain, out, reader, groups, stepBuf, boxBuf, vel, acc);
      e.label = info.label;
      return e;
    } catch (e) { dev.destroy(); throw e; }
  }
  async run(n: number, ramp: number, avg: boolean): Promise<void> {
    const wx = Math.min(ROW, Math.ceil(this.N / WG)), wy = Math.ceil(this.N / (WG * ROW));
    while (n > 0) {
      const m = Math.min(n, MAXB), par = new ArrayBuffer(SLOT * m), F = new Float32Array(par), I = new Uint32Array(par);
      const enc = this.dev.createCommandEncoder(), ps = enc.beginComputePass();
      for (let k = 0; k < m; k++) {
        F[k * SLOT / 4] = Math.min(1, this.t / ramp);
        this.t++;
        const sample = this.t % AVG === 0, add = sample && avg;
        I[k * SLOT / 4 + 1] = add ? 1 : 0;
        if (add) this.ns++;
        ps.setPipeline(sample ? this.out : this.plain);
        ps.setBindGroup(0, this.groups[(this.t - 1) % 2], [k * SLOT]);
        ps.dispatchWorkgroups(wx, wy);
      }
      ps.end();
      this.dev.queue.writeBuffer(this.stepBuf, 0, par);
      this.dev.queue.submit([enc.finish()]);
      n -= m;
      await this.dev.queue.onSubmittedWorkDone();
      if (this.lost) throw new Error('gpu.lost');
    }
  }
  async read(b: Box, mean: boolean): Promise<Float32Array> {
    if (this.lost) throw new Error('gpu.lost');
    const cells = b.na * b.nb * b.nc, size = 16 * cells, dev = this.dev;
    const st = dev.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), rd = dev.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      dev.queue.writeBuffer(this.boxBuf, 0, new Uint32Array([b.x0, b.y0, b.z0, 0, b.na, b.nb, b.nc, 0, b.sx, b.sy, b.sz, 0]));
      const enc = dev.createCommandEncoder(), ps = enc.beginComputePass();
      ps.setPipeline(this.reader);
      ps.setBindGroup(0, dev.createBindGroup({ layout: this.reader.getBindGroupLayout(0), entries: [mean ? this.acc : this.vel, st, this.boxBuf].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
      ps.dispatchWorkgroups(Math.min(ROW, Math.ceil(cells / WG)), Math.ceil(cells / (WG * ROW)));
      ps.end(); enc.copyBufferToBuffer(st, 0, rd, 0, size);
      dev.queue.submit([enc.finish()]);
      await rd.mapAsync(GPUMapMode.READ);
      const out = new Float32Array(rd.getMappedRange().slice(0));
      if (mean) { const k = 1 / Math.max(1, this.ns); for (let i = 0; i < out.length; i++) out[i] *= k; }
      return out;
    } finally { st.destroy(); rd.destroy(); }
  }
  destroy(): void { this.dev.destroy(); }
}
