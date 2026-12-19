// The CoolProp loader made by emscripten (embind) creates a new method caller, with `new Function`, for every call of
// a JavaScript method from C++, and never frees it. `get_phase_envelope_data()` fills its arrays by `push` (CoolProp
// binding, vec_to_js_array): 2704 callers, about 2 MB of JavaScript heap, for every phase envelope read, i.e. for every
// mixture. This patch keeps one caller per signature. Run after a new CoolProp build is copied to vendor/coolprop:
//   node tools/patch_loader.mjs
// (it changes nothing when the loader already holds the patch; tools/build.mjs refuses a loader without it)
import { readFileSync, writeFileSync } from 'node:fs';
const file = 'vendor/coolprop/coolprop.js';
let s = readFileSync(file, 'utf8');
if (s.includes('mcMemo')) { console.log('loader already patched'); process.exit(0); }
const HEAD = 'var[retType,...argTypes]=emval_lookupTypes(argCount,argTypesPtr);';
const TAIL = 'return emval_addMethodCaller(createNamedFunction(functionName,invokerFunction))';
const one = t => s.split(t).length === 2;
if (!one(HEAD) || !one(TAIL)) throw new Error('CoolProp loader: the places of the method-caller patch were not found (another emscripten version?)');
s = s.replace(HEAD, HEAD + 'var mcKey=kind+"|"+argTypes.map(t=>t.name)+"=>"+retType.name,mcMemo=(emval_methodCallers.memo??=new Map),mcId=mcMemo.get(mcKey);if(mcId!==undefined)return mcId;')
  .replace(TAIL, 'mcId=emval_addMethodCaller(createNamedFunction(functionName,invokerFunction));mcMemo.set(mcKey,mcId);return mcId');
writeFileSync(file, s);
console.log('loader patched: one method caller per signature');
