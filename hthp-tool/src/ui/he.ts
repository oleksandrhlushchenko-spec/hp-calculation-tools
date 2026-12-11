// "Size in HE": the duty of a heat exchanger handed to the HE Calculation tool. The duty travels in the address of
// the HE page (#hthp=<base64url JSON>), so it works between any two copies of the tools: both on GitHub Pages, a
// local HTHP file and the public HE page, or two local files. The same JSON can be saved to a file and opened in HE.
import type { CalcOut } from '../core/engine';
import type { HeDuty, HeNo } from '../core/heduty';
import { t } from './i18n';
import { esc } from './plot';
import { saveFile } from './export';

declare const __APP_VERSION__: string;
export const HE_PUBLIC = 'https://oleksandrhlushchenko-spec.github.io/hp-calculation-tools/he/';
/** what HE receives: the duty, its name and where it comes from */
export interface HePacket { app: 'HTHP Calculation tool'; ver: string; at: string; name: string; duty: HeDuty }

/** the HE page: the one given in the settings, or next to this page on GitHub Pages (…/hthp/ -> …/he/), or the public one */
export function heAddr(own: string): string {
  if (own) return own;
  if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && /\/hthp\/(index\.html)?$/.test(location.pathname)) return new URL('../he/', location.href).href;
  return HE_PUBLIC;
}
/** an address typed in the settings: a Windows (also UNC) or Unix path of a local file becomes a file:// address;
 *  a folder gets its index.html; '#', '?' and '%' of a path are kept as characters of the name */
export function heNormUrl(v: string): string {
  const s = v.trim().replace(/^"(.*)"$/, '$1');
  if (!s) return '';
  const enc = (path: string) => {
    let q = path.replace(/\\/g, '/');
    if (q.endsWith('/')) q += 'index.html';
    return q.split('/').map(seg => encodeURIComponent(seg).replace(/%3A/gi, ':')).join('/');
  };
  if (/^[A-Za-z]:[\\/]/.test(s)) return 'file:///' + enc(s);
  if (/^\\\\[^\\]/.test(s)) return 'file://' + enc(s.slice(2));                // \\server\share\… -> file://server/share/…
  if (s.startsWith('/')) return 'file://' + enc(s);
  // an address without a scheme (example.com/he/): https
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)) return 'https://' + s;
  return s;
}
const isNo = (x: HeDuty | HeNo | undefined): x is HeNo => !!x && 'no' in x;

/** the buttons under a heat exchanger card (or the reason why HE cannot take it) */
export function heButtons(d: HeDuty | HeNo | undefined, k: number): string {
  if (!d) return '<div class="heact"></div>';
  if (isNo(d)) return `<div class="heact"><button type="button" disabled title="${esc(t(d.no))}">${t('he.go')}</button><span class="muted small">${esc(t(d.no))}</span></div>`;
  return `<div class="heact"><button type="button" class="hego" data-he="${k}" title="${esc(t('he.goT'))}">${t('he.go')} ↗</button>`
    + `<button type="button" data-hej="${k}" title="${esc(t('he.jsonT'))}">${t('he.json')}</button></div>`;
}

function packet(o: CalcOut, k: number, name: string): HePacket | null {
  const d = o.he[k];
  if (!d || isNo(d)) return null;
  return { app: 'HTHP Calculation tool', ver: __APP_VERSION__, at: new Date().toISOString(), name, duty: d };
}
/** base64url of the UTF-8 JSON */
export function heEncode(p: HePacket): string {
  const bytes = new TextEncoder().encode(JSON.stringify(p));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function heGo(o: CalcOut, k: number, name: string, url: string): void {
  const p = packet(o, k, name); if (!p) return;
  const u = url.replace(/#.*$/, '') + '#hthp=' + heEncode(p);
  window.open(u, '_blank', 'noopener');
}
export function heSave(o: CalcOut, k: number, name: string): void {
  const p = packet(o, k, name); if (!p) return;
  const file = `HE-duty-${p.duty.key.replace(/\W+/g, '-')}-${p.at.slice(0, 16).replace(/[:T]/g, '-')}.json`;
  void saveFile(file, new TextEncoder().encode(JSON.stringify(p, null, 1)), 'application/json');
}
