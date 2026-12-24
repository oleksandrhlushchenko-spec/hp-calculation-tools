// The calculation: runs in a worker started from the page's own script, so the page stays responsive.
import { CpuEngine } from '../core/cpu';
import { build, type Case, type Inputs } from '../core/geom';
import { GpuEngine, gpuAdapter, gpuInfo } from '../core/gpu';
import { AVG, SOLID, planeBox, viewBox, type Box, type Engine } from '../core/lattice';
import { broken, inFlow, outFlows, station, stationsAt, summary, type Result, type Station } from '../core/post';

export interface DevInfo { gpu: string; maxCells: number; soft: boolean }
/** what the page needs to know of the case (the arrays stay in the worker) */
export type Meta = Omit<Case, 'dom' | 'port'>;
export type Ask =
  | { t: 'probe' } | { t: 'start'; id: number; inp: Inputs; cpu: boolean } | { t: 'stop' }
  | { t: 'plane'; key: string; axis: 'x' | 'y' | 'z'; at: number; mean: boolean } | { t: 'view'; mean: boolean };
export interface View { na: number; nb: number; nc: number; s: number; data: Float32Array; seeds: Float32Array }
export type Tell =
  | ({ t: 'dev' } & DevInfo)
  | { t: 'begin'; id: number; meta: Meta; engine: string; gpu: boolean }
  | { t: 'prog'; id: number; done: number; steps: number; warm: number; secs: number; mlups: number; shares: number[]; avg: boolean }
  | { t: 'done'; id: number; res: Result } | { t: 'stopped'; id: number } | { t: 'err'; id: number; key: string }
  | { t: 'plane'; key: string; axis: 'x' | 'y' | 'z'; at: number; mean: boolean; data: Float32Array }
  | ({ t: 'view' } & View);

const VIEW_CELLS = 700000;
/** marks the wall cells of a box that goes to the page: their pressure is not a number */
function markWalls(c: Case, b: Box, d: Float32Array): Float32Array<ArrayBuffer> {
  let o = 3;
  for (let a = 0; a < b.na; a++) for (let e = 0; e < b.nb; e++) for (let f = 0; f < b.nc; f++, o += 4) if (c.dom.mask[((b.x0 + a * b.sx) * c.ny + b.y0 + e * b.sy) * c.nz + b.z0 + f * b.sz] === SOLID) d[o] = NaN;
  return d as Float32Array<ArrayBuffer>;
}

export function workerMain(): void {
  const post = (m: Tell, tr: Transferable[] = []) => (self as unknown as Worker).postMessage(m, tr);
  let eng: Engine | null = null, cur: Case | null = null, halt = false, running: Promise<void> = Promise.resolve();
  // lets the messages of the page in between two batches; timers would be slowed down in a hidden tab
  const chan = new MessageChannel(); let go: (() => void) | null = null;
  chan.port1.onmessage = () => { const g = go; go = null; g?.(); };
  const breathe = () => new Promise<void>(r => { go = r; chan.port2.postMessage(0); });

  async function run(id: number, inp: Inputs, cpu: boolean): Promise<void> {
    eng?.destroy(); eng = null; cur = null; halt = false;
    const c = build(inp), gpu = !cpu && !!(await gpuAdapter());
    const e: Engine = gpu ? await GpuEngine.make(c.dom) : new CpuEngine(c.dom);
    eng = e; cur = c;
    const { dom: _d, port: _p, ...meta } = c;
    post({ t: 'begin', id, meta, engine: e.label, gpu });
    const ramp = Math.min(2000, c.warm / 2), half = c.warm + Math.round(c.warm / 2 / AVG) * AVG, target = gpu ? 120 : 250, qIn = inFlow(c);
    const t0 = performance.now(); let batch = AVG, lastPost = 0, m1: number[] = [], n1 = 0;
    while (e.t < c.steps) {
      const stop = e.t < c.warm ? c.warm : e.t < half ? half : c.steps, n = Math.min(batch, stop - e.t), b0 = performance.now();
      await e.run(n, ramp, e.t >= c.warm);
      const ms = performance.now() - b0;
      batch = Math.max(AVG, Math.min(400, Math.round(Math.min(batch * 2, batch * target / Math.max(ms, 1)) / AVG) * AVG));
      if (e.t === half) { m1 = outFlows(c, await e.read(planeBox(c, 'x', c.xOut), true)); n1 = e.ns; }
      const now = performance.now();
      if (now - lastPost > 300 || e.t >= c.steps) {
        lastPost = now;
        const pl = await e.read(planeBox(c, 'x', c.xOut), false);
        if (broken(pl)) throw new Error('gpu.nan');
        const secs = (now - t0) / 1000;
        post({ t: 'prog', id, done: e.t, steps: c.steps, warm: c.warm, secs, mlups: c.cells * e.t / secs / 1e6, shares: outFlows(c, pl).map(q => q / qIn), avg: e.t > c.warm });
      }
      await breathe();
      if (halt) { post({ t: 'stopped', id }); return; }
    }
    const secs = (performance.now() - t0) / 1000, st: Station[] = [];
    let m: number[] = [];
    for (const x of stationsAt(c)) { const pl = await e.read(planeBox(c, 'x', x), true); st.push(station(c, x, pl)); if (x === c.xOut) m = outFlows(c, pl); }
    if (st.some(s => !Number.isFinite(s.pt))) throw new Error('gpu.nan');
    const soft = gpu && /swiftshader|llvmpipe|basic render/i.test(e.label);
    post({ t: 'done', id, res: { engine: e.label, soft, cells: c.cells, steps: c.steps, secs, mlups: c.cells * c.steps / secs / 1e6, ...summary(c, inp.kind === 'check' ? 1 : inp.flow, m1, n1 / e.ns, m, st) } });
  }
  self.onmessage = (ev: MessageEvent<Ask>) => {
    const q = ev.data;
    if (q.t === 'probe') void gpuAdapter().then(a => { const i = a ? gpuInfo(a) : null; post({ t: 'dev', gpu: i?.label ?? '', maxCells: i?.maxCells ?? 0, soft: i?.soft ?? false }); });
    else if (q.t === 'stop') halt = true;
    else if (q.t === 'start') {
      halt = true;
      running = running.then(() => run(q.id, q.inp, q.cpu)).catch(e => { eng?.destroy(); eng = null; cur = null; post({ t: 'err', id: q.id, key: String((e as Error)?.message ?? e) }); });
    } else if (eng && cur) {
      const e = eng, c = cur, mean = q.mean && e.ns > 0;
      if (q.t === 'plane') { const b = planeBox(c, q.axis, q.at); void e.read(b, mean).then(d => { const data = markWalls(c, b, d); post({ t: 'plane', key: q.key, axis: q.axis, at: q.at, mean, data }, [data.buffer]); }, () => { /* the engine went away meanwhile */ }); } else {
        let s = 1; while (c.cells / s ** 3 > VIEW_CELLS) s++;
        const b = viewBox(c, s), seeds: number[] = [], ui = c.dom.ui;
        for (let k = 0; k < ui.length / 4; k++) if (ui[4 * k] > 0) seeds.push(Math.floor(k / c.nz), k % c.nz, ui[4 * k]);
        void e.read(b, mean).then(d => { const data = markWalls(c, b, d); post({ t: 'view', na: b.na, nb: b.nb, nc: b.nc, s, data, seeds: new Float32Array(seeds) }, [data.buffer]); }, () => { /* as above */ });
      }
    }
  };
}
