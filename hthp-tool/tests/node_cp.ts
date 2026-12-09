// CoolProp for tests in Node: the vendor ES module
import { setCP } from '../src/core/cp';
export async function loadCP(): Promise<void> {
  const mod = await import(process.cwd() + '/vendor/coolprop/coolprop.js');
  const make = () => mod.default({ print: () => {}, printErr: () => {} });
  setCP(await make(), make);
}
