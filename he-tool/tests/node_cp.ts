// CoolProp for tests in Node: the vendor ES module
import { readFileSync } from 'node:fs';
import { setCP, makeCP } from '../src/core/cp';
export async function loadCP(): Promise<void> {
  const mod = await import(process.cwd() + '/vendor/coolprop/coolprop.js');
  const bytes = new Uint8Array(readFileSync(process.cwd() + '/vendor/coolprop/coolprop.wasm'));
  const make = () => makeCP(mod.default, bytes);
  setCP(await make(), make);
}
