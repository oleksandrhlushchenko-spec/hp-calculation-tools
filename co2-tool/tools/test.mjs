// Test run: node tools/test.mjs <name> ... bundles tests/<name>.ts and runs them side by side (at most as many as
// processors); the output of each comes in one piece when it ends. The exit code is 1 if any of them failed.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { build } from 'esbuild';

const names = process.argv.slice(2), queue = [...names], failed = [];
mkdirSync('out', { recursive: true });
const run = (cmd, args) => new Promise(res => {
  let out = '';
  const p = spawn(cmd, args);
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { out += d; });
  p.on('error', e => res({ code: 1, out: out + e }));
  p.on('close', code => res({ code, out }));
});
async function lane() {
  for (let n = queue.shift(); n; n = queue.shift()) {
    const t0 = Date.now(), file = `out/${n}.cjs`;
    let r;
    try {
      await build({ entryPoints: [`tests/${n}.ts`], bundle: true, platform: 'node', format: 'cjs', outfile: file, logLevel: 'warning' });
      r = await run(process.execPath, [file]);
    } catch (e) { r = { code: 1, out: String(e) }; }
    if (r.code !== 0) failed.push(n);
    console.log(`\n== ${n}: ${r.code === 0 ? 'passed' : 'FAILED'}, ${((Date.now() - t0) / 1000).toFixed(0)} s\n${r.out.trimEnd()}`);
  }
}
await Promise.all(Array.from({ length: Math.min(names.length, availableParallelism()) }, lane));
console.log(failed.length ? `\nFAILED: ${failed.join(', ')}` : `\nall ${names.length} test files passed`);
if (failed.length) process.exit(1);
