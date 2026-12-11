// CoolProp (official WebAssembly build, vendor/coolprop) as the property engine. The page carries the wasm binary;
// the calculation worker instantiates it once (initCP) and every fluid object then makes its own AbstractState.
// Tests in Node pass the module factory imported from the vendor file.

export interface CPState {
  update(pair: unknown, a: number, b: number): void;
  set_mole_fractions(x: number[]): void;
  set_mass_fractions(x: number[]): void;
  get_mole_fractions(): any;
  T(): number; p(): number; hmass(): number; smass(): number; rhomass(): number; cpmass(): number; Q(): number; viscosity(): number; conductivity(): number;
  phase?(): number; delete?(): void; surface_tension?(): number;
  T_critical(): number; p_critical(): number; Tmax(): number; Tmin(): number; molar_mass(): number;
  build_phase_envelope(s: string): void; get_phase_envelope_data(): any;
}
export interface CPModule {
  factory(backend: string, fluids: string): CPState;
  input_pairs: Record<string, unknown>;
  getExceptionMessage?(e: unknown): string[];
  apply_simple_mixing_rule?(cas1: string, cas2: string, rule: string): void;
  get_fluid_param_string?(fluid: string, param: string): string;
}
let CP: CPModule | null = null;
/** a fresh instance of the module, for a restart after CoolProp has broken its memory */
let reloader: (() => Promise<CPModule>) | null = null;
/** generation of the module: the caches of fluid states drop their entries when it changes */
export let cpGen = 0;
let probeRef = NaN;
/** input pairs as the embind enum values the module expects */
export const PAIR: Record<'PT' | 'PQ' | 'QT' | 'HP' | 'PS' | 'DT', unknown> = { PT: null, PQ: null, QT: null, HP: null, PS: null, DT: null };

/** wire an instantiated CoolProp module */
export function setCP(m: CPModule, reload?: () => Promise<CPModule>): void {
  CP = m; cpGen++; probeRef = NaN;
  if (reload) reloader = reload;
  const I = m.input_pairs as any;
  PAIR.PT = I.PT_INPUTS; PAIR.PQ = I.PQ_INPUTS; PAIR.QT = I.QT_INPUTS; PAIR.HP = I.HmassP_INPUTS; PAIR.PS = I.PSmass_INPUTS; PAIR.DT = I.DmassT_INPUTS;
}
export const cpReady = () => CP !== null;
export function cp(): CPModule {
  if (!CP) throw new Error('CoolProp is not loaded');
  return CP;
}
/** the pointer of a C++ exception: this build throws a CppException {excPtr, name}; getExceptionMessage and
 *  decrementExceptionRefcount take the pointer (given the object they read outside the wasm memory) */
const excPtr = (e: unknown): number | null => (typeof e === 'number' ? e : typeof (e as { excPtr?: unknown })?.excPtr === 'number' ? (e as { excPtr: number }).excPtr : null);
/** text of a CoolProp exception */
export function cpErr(e: unknown): string {
  // the guarded module (makeCP) throws plain errors with the C++ message already in them
  if (e instanceof Error) return e.message;
  const ptr = excPtr(e);
  if (ptr !== null && CP?.getExceptionMessage) {
    const sp = XX?.emscripten_stack_get_current();
    try { return CP.getExceptionMessage(ptr).join(' '); } catch { /* keep the plain text */ } finally { if (sp !== undefined) XX!._emscripten_stack_restore(sp); }
  }
  return String((e as Error)?.message ?? e);
}

/** the module's own wasm exports used to undo what a C++ exception leaves behind */
interface WasmX { emscripten_stack_get_current(): number; _emscripten_stack_restore(sp: number): void; emscripten_stack_get_free(): number }
let XX: WasmX | null = null;
/** tests: free bytes of the wasm stack */
export const cpStackFree = () => XX?.emscripten_stack_get_free() ?? NaN;
/** make a module from its emscripten factory and the wasm bytes, with every method of its state objects guarded:
 *  a C++ exception that reaches JavaScript through embind leaves the wasm stack pointer where it was thrown and the
 *  exception object allocated, so after ~55 failed flashes the 64 kB stack is gone and every later call fails with
 *  "memory access out of bounds". The guard puts the stack pointer back, frees the exception and throws a plain
 *  Error with its message. */
export async function makeCP(factory: (arg: object) => Promise<CPModule>, bytes: Uint8Array): Promise<CPModule> {
  let X: WasmX | null = null;
  const m = await factory({
    print: () => {}, printErr: () => {},
    instantiateWasm(info: WebAssembly.Imports, receive: (i: WebAssembly.Instance, mod: WebAssembly.Module) => void) {
      WebAssembly.instantiate(bytes, info).then(r => { X = r.instance.exports as unknown as WasmX; receive(r.instance, r.module); });
      return {};
    },
  });
  if (!X) return m;
  const x: WasmX = X; XX = x;
  const guard = <A extends unknown[], R>(f: (...a: A) => R) => function (this: unknown, ...a: A): R {
    const sp = x.emscripten_stack_get_current();
    try { return f.apply(this, a); } catch (e) {
      x._emscripten_stack_restore(sp);
      const ptr = excPtr(e);
      if (ptr !== null) {
        let msg = String((e as Error).message ?? e);
        // getExceptionMessage takes 48 bytes of the stack and does not give them back
        try { msg = m.getExceptionMessage?.(ptr).join(' ') ?? msg; } catch { /* keep */ }
        x._emscripten_stack_restore(sp);
        try { (m as unknown as { decrementExceptionRefcount(p: number): void }).decrementExceptionRefcount(ptr); } catch { /* ignore */ }
        throw new Error(msg);
      }
      throw e;
    }
  };
  const probe = m.factory('HEOS', 'Propane');
  for (let o = Object.getPrototypeOf(probe); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) {
      if (k === 'constructor' || k === 'delete' || k === 'isDeleted' || k === 'deleteLater' || k === 'clone' || k === 'isAliasOf') continue;
      const d = Object.getOwnPropertyDescriptor(o, k);
      if (d && typeof d.value === 'function') o[k] = guard(d.value);
    }
  }
  probe.delete?.();
  const mm = m as unknown as Record<string, unknown>;
  for (const k of ['factory', 'PropsSI', 'apply_simple_mixing_rule', 'get_fluid_param_string']) if (typeof mm[k] === 'function') mm[k] = guard(mm[k] as (...a: unknown[]) => unknown);
  return m;
}
/** instantiate the module from the global factory of the page script and the wasm bytes */
export async function initCP(wasm: ArrayBuffer): Promise<void> {
  const factory = (globalThis as any).CoolPropModule as (arg: object) => Promise<CPModule>;
  const bytes = new Uint8Array(wasm.slice(0));
  const make = () => makeCP(factory, bytes);
  setCP(await make(), make);
}
/** CoolProp still sound? Some mixtures near their critical point make the module write outside its memory (seen
 *  as "memory access out of bounds", an abort, or wrong numbers afterwards); a propane state at 1 bar, 300 K must
 *  give the same enthalpy as at the start */
export function cpHealthy(): boolean {
  if (!CP) return false;
  try {
    const A = CP.factory('HEOS', 'Propane');
    A.update(PAIR.PT, 1e5, 300);
    const h = A.hmass();
    try { (A as unknown as { delete?: () => void }).delete?.(); } catch { /* ignore */ }
    if (!Number.isFinite(h)) return false;
    if (Number.isNaN(probeRef)) { probeRef = h; return true; }
    return Math.abs(h - probeRef) < 1e-6 * Math.abs(probeRef) + 1e-3;
  } catch { return false; }
}
/** a new instance of the module after a failure; false if there is no way to make one */
export async function reloadCP(): Promise<boolean> {
  if (!reloader) return false;
  try { setCP(await reloader()); return true; } catch { return false; }
}
