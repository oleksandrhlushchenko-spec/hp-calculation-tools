// Bundles the app into dist/index.html: one standalone page (no external resources). The calculation runs in a worker
// started from the page's own script.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as esbuild from 'esbuild';
mkdirSync('dist', { recursive: true }); mkdirSync('out', { recursive: true });
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
await esbuild.build({ entryPoints: ['src/ui/app.ts'], bundle: true, format: 'iife', minify: true, target: 'es2020', outfile: 'out/app.js', logLevel: 'warning', define: { __APP_VERSION__: JSON.stringify(version) } });
const js = readFileSync('out/app.js', 'utf8').replace(/<\/script/g, '<\\/script');
const css = readFileSync('src/style.css', 'utf8'), licence = readFileSync('../LICENSE', 'utf8').trim();
const faces = JSON.parse(readFileSync('src/fonts/fonts.json', 'utf8')).map(f =>
  `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync('src/fonts/' + f.file).toString('base64')}) format('woff2');unicode-range:${f.range}}`).join('\n');
const notices = readFileSync('THIRD-PARTY-NOTICES.txt', 'utf8');
const head = `<!--\nCFD Calculation tool ${version}\n\n${licence}\n\nContains IBM Plex Sans (Copyright 2019 IBM Corp., SIL Open Font License 1.1); the full text is in script#notices below and\nunder Method in the page.\n-->\n`;
const html = `<!doctype html>\n${head}<html lang="uk">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>CFD Calculation tool ${version}</title>\n<link rel="icon" href="data:,">\n<style>${faces}</style>\n<style>${css}</style>\n</head>\n<body>\n<div id="app"></div>\n<script type="text/plain" id="notices">${notices.replace(/<\//g, '<\\/')}</script>\n<script>${js}</script>\n</body>\n</html>\n`;
writeFileSync('dist/index.html', html);
console.log('dist/index.html', (html.length / 1024).toFixed(0), 'KB');
