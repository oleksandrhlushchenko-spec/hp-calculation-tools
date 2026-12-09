// Bundles the app into dist/index.html (standalone page for the desktop shell and the web, no external resources)
// and dist/artifact.html (page fragment for publishing as a Claude artifact).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('dist', { recursive: true }); mkdirSync('out', { recursive: true });
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
// the esbuild package when it is installed (CI, a developer machine); otherwise the binary named in ESBUILD
try {
  const esbuild = await import('esbuild');
  await esbuild.build({ entryPoints: ['src/ui/app.ts'], bundle: true, format: 'iife', minify: true, target: 'es2020', outfile: 'out/app.js', logLevel: 'warning', define: { __APP_VERSION__: JSON.stringify(version) } });
} catch (e) {
  if (!process.env.ESBUILD) throw e;
  execFileSync(process.env.ESBUILD, ['src/ui/app.ts', '--bundle', '--format=iife', '--minify', '--target=es2020', '--outfile=out/app.js', '--log-level=warning', `--define:__APP_VERSION__="${version}"`], { stdio: 'inherit' });
}
const js = readFileSync('out/app.js', 'utf8').replace(/<\/script/g, '<\\/script');
const css = readFileSync('src/style.css', 'utf8');
const title = 'CO₂ calculation tool';
// the interface fonts (IBM Plex Sans: Latin, Cyrillic, Greek; one family for text and numbers) are embedded, so the page needs no network
const faces = JSON.parse(readFileSync('src/fonts/fonts.json', 'utf8')).map(f =>
  `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync('src/fonts/' + f.file).toString('base64')}) format('woff2');unicode-range:${f.range}}`).join('\n');
const fonts = `<style>${faces}</style>`;
const body = `<div id="app"></div>\n<script>${js}</script>`;
writeFileSync('dist/index.html', `<!doctype html>\n<html lang="uk">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<title>${title} ${version}</title>\n${fonts}\n<style>${css}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`);
writeFileSync('dist/artifact.html', `<title>${title}</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n${fonts}\n<style>${css}</style>\n${body}\n`);
console.log('dist/index.html', (readFileSync('dist/index.html').length / 1024).toFixed(0), 'KB');
// licence notices of this page and of the software it bundles, as a comment at the top of the page
{
  const notice = readFileSync('tools/notice.txt', 'utf8').replace(/--/g, '- -');
  const page = readFileSync('dist/index.html', 'utf8');
  writeFileSync('dist/index.html', page.replace(/^<!doctype html>\n/i, m => `${m}<!--\n${notice}-->\n`));
}
