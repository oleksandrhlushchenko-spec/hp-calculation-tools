// Bundles the app into dist/index.html: one standalone page (no external resources). The page carries the CoolProp
// WebAssembly build (vendor/coolprop, gzip + base64) and its JavaScript loader; the calculation runs in a worker
// started from the page's own script.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';
mkdirSync('dist', { recursive: true }); mkdirSync('out', { recursive: true });
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
await esbuild.build({ entryPoints: ['src/ui/app.ts'], bundle: true, format: 'iife', minify: true, target: 'es2020', outfile: 'out/app.js', logLevel: 'warning', define: { __APP_VERSION__: JSON.stringify(version) } });
// CoolProp loader as a classic script: a global factory instead of the ES module export
let cpjs = readFileSync('vendor/coolprop/coolprop.js', 'utf8');
cpjs = cpjs.replace('async function Module(moduleArg={})', 'async function CoolPropModule(moduleArg={})').replace(/export default Module;\s*$/, '').replace(/import\.meta\.url/g, '"https://coolprop.invalid/"');
if (!cpjs.includes('CoolPropModule')) throw new Error('CoolProp loader: factory not found');
// the loader must hold the method-caller patch (tools/patch_loader.mjs): without it every mixture leaks 2 MB
if (!cpjs.includes('mcMemo')) throw new Error('CoolProp loader without the method-caller patch: run node tools/patch_loader.mjs');
const js = (cpjs + '\n' + readFileSync('out/app.js', 'utf8')).replace(/<\/script/g, '<\\/script');
const wasm = gzipSync(readFileSync('vendor/coolprop/coolprop.wasm'), { level: 9 }).toString('base64');
const css = readFileSync('src/style.css', 'utf8');
const faces = JSON.parse(readFileSync('src/fonts/fonts.json', 'utf8')).map(f =>
  `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync('src/fonts/' + f.file).toString('base64')}) format('woff2');unicode-range:${f.range}}`).join('\n');
const html = `<!doctype html>\n<html lang="uk">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>HTHP Calculation tool ${version}</title>\n<style>${faces}</style>\n<style>${css}</style>\n</head>\n<body>\n<div id="app"></div>\n<script type="application/octet-stream" id="cpw">${wasm}</script>\n<script>${js}</script>\n</body>\n</html>\n`;
writeFileSync('dist/index.html', html);
console.log('dist/index.html', (html.length / 1024 / 1024).toFixed(1), 'MB');
// licence notices of this page and of the software it bundles, as a comment at the top of the page
{
  const notice = readFileSync('tools/notice.txt', 'utf8').replace(/--/g, '- -');
  const page = readFileSync('dist/index.html', 'utf8');
  writeFileSync('dist/index.html', page.replace(/^<!doctype html>\n/i, m => `${m}<!--\n${notice}-->\n`));
}
