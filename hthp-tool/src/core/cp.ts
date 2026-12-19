// CoolProp (official WebAssembly build, vendor/coolprop) as the property engine. The page carries the wasm binary;
// the calculation worker instantiates it once (initCP) and every fluid object then makes its own AbstractState.
// Tests in Node pass the module factory imported from the vendor file.

export interface CPState {
  update(pair: unknown, a: number, b: number): void;
  set_mole_fractions(x: number[]): void;
  set_mass_fractions(x: number[]): void;
  get_mole_fractions(): any;
  T(): number; p(): number; hmass(): number; smass(): number; rhomass(): number; cpmass(): number; Q(): number; viscosity(): number;
  T_critical(): number; p_critical(): number; Tmax(): number; Tmin(): number; molar_mass(): number;
  build_phase_envelope(s: string): void; get_phase_envelope_data(): any;
  /** imposed phase (our CoolProp build only; the official 8.1.0 JavaScript module has no such binding) */
  specify_phase?(ph: unknown): void; unspecify_phase?(): void;
}
export interface CPModule {
  factory(backend: string, fluids: string): CPState;
  input_pairs: Record<string, unknown>;
  getExceptionMessage?(e: unknown): string[];
  apply_simple_mixing_rule?(cas1: string, cas2: string, rule: string): void;
  get_fluid_param_string?(fluid: string, param: string): string;
  /** CoolProp configuration keys as JSON (our build from 0.1.22 on) */
  set_config_as_json_string?(json: string): void;
}
let CP: CPModule | null = null;
/** a fresh instance of the module, for a restart after CoolProp has broken its memory */
let reloader: (() => Promise<CPModule>) | null = null;
/** generation of the module: the caches of fluid states drop their entries when it changes */
export let cpGen = 0;
let probeRef = NaN;
/** input pairs as the embind enum values the module expects */
export const PAIR: Record<'PT' | 'PQ' | 'QT' | 'HP' | 'PS', unknown> = { PT: null, PQ: null, QT: null, HP: null, PS: null };
/** phases as embind enum values (null when the module has no imposed-phase binding) */
export const PHASE: { liq: unknown; gas: unknown; sc: unknown } = { liq: null, gas: null, sc: null };
/** use the imposed phase on the single-phase runs of mixture isobars (switch for comparisons) */
export const phaseOpt = { on: true, top: 0.97 };
/** the (p, T) flash of a mixture takes a conclusive "stable" verdict of the stability analysis as it is (key
 *  PT_FLASH_TRUST_STABLE_VERDICT of our CoolProp build, vendor/coolprop/pt_flash_trust_stable.patch): without it every
 *  single-phase state within a few kelvin of a phase boundary also pays for a two-phase split that then fails */
export const trustOpt = { on: true, bound: false };
export function setTrust(on: boolean): void {
  trustOpt.on = on; trustOpt.bound = false;
  if (!CP?.set_config_as_json_string) return;
  try { CP.set_config_as_json_string(JSON.stringify({ PT_FLASH_TRUST_STABLE_VERDICT: on })); trustOpt.bound = true; } catch { /* a build without the key */ }
}

/** wire an instantiated CoolProp module */
export function setCP(m: CPModule, reload?: () => Promise<CPModule>): void {
  CP = m; cpGen++; probeRef = NaN;
  if (reload) reloader = reload;
  const I = m.input_pairs as any;
  PAIR.PT = I.PT_INPUTS; PAIR.PQ = I.PQ_INPUTS; PAIR.QT = I.QT_INPUTS; PAIR.HP = I.HmassP_INPUTS; PAIR.PS = I.PSmass_INPUTS;
  const F = (m as any).phases;
  PHASE.liq = F?.iphase_liquid ?? null; PHASE.gas = F?.iphase_gas ?? null; PHASE.sc = F?.iphase_supercritical ?? null;
  setTrust(trustOpt.on);
}
export const cpReady = () => CP !== null;
export function cp(): CPModule {
  if (!CP) throw new Error('CoolProp is not loaded');
  return CP;
}
/** text of a CoolProp exception */
export function cpErr(e: unknown): string {
  // our build throws JS errors that already carry the C++ message. getExceptionMessage takes a pointer to a C++
  // exception: given such an error it reads outside the module memory, which is a trap at best and a crash of the
  // whole page in a browser without the WebAssembly trap handler (the R601a/R1270 cascade went down this way)
  const ptr = typeof e === 'number' ? e : typeof (e as { excPtr?: unknown })?.excPtr === 'number' ? (e as { excPtr: number }).excPtr : null;
  if (ptr !== null && CP?.getExceptionMessage) { try { return CP.getExceptionMessage(ptr).join(' '); } catch { /* not a C++ exception */ } }
  return String((e as Error)?.message ?? e);
}

/** instantiate the module from the global factory of the page script and the wasm bytes */
export async function initCP(wasm: ArrayBuffer): Promise<void> {
  const factory = (globalThis as any).CoolPropModule as (arg: object) => Promise<CPModule>;
  const bytes = new Uint8Array(wasm.slice(0));
  const make = () => factory({ wasmBinary: bytes, print: () => {}, printErr: () => {} });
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
