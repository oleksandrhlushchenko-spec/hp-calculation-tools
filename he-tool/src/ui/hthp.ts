// A duty from the HTHP Calculation tool ("Size in HE"): the heat exchanger of a solved heat-pump cycle with its
// refrigerant, inlet and outlet states, flow, heat and the water or air side. It arrives in the page address
// (#hthp=<base64url JSON>) or as a JSON file; the page takes its conditions and keeps the duty to compare every result
// with it (heat, refrigerant flow, outlet of the water or air).
import { t, num } from './i18n';
import { esc } from './plot';

/** the hand-over format this page reads (HTHP core/heduty.ts) */
export const DUTY_V = 1;
export interface HeFluid { names: string[]; w: number[]; label: string }
export interface HeDuty {
  v: number; key: string; kind: 'evap' | 'cond' | 'gc' | 'casc'; fluid: HeFluid;
  m: number; Q: number; pIn: number; pOut: number; tIn: number; tOut: number; hIn: number; hOut: number;
  te?: number; xIn?: number; sh?: number; tLiq?: number; tc?: number; tb?: number; sc?: number;
  sec?: { medium: 'water' | 'air'; tIn: number; tOut: number; m: number; V: number; p?: number; rh?: number };
  casc?: { fluid: HeFluid; te: number; tLiq: number; sh: number; m: number; hIn: number; hOut: number };
}
export interface HePacket { app: string; ver: string; at: string; name: string; duty: HeDuty }

/** a packet from text (JSON), checked; null when it is not one */
export function parsePacket(text: string): HePacket | null {
  let p: HePacket;
  try { p = JSON.parse(text); } catch { return null; }
  const d = p?.duty;
  if (!d || typeof d !== 'object' || !['evap', 'cond', 'gc', 'casc'].includes(d.kind) || !Array.isArray(d.fluid?.names) || !d.fluid.names.length) return null;
  if (!(d.v >= 1)) return null;
  if (d.v > DUTY_V) throw new Error('hd.newer');
  const fin = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
  if (![d.m, d.Q, d.tIn, d.tOut].every(fin)) return null;
  return { app: String(p.app ?? 'HTHP Calculation tool'), ver: String(p.ver ?? ''), at: String(p.at ?? ''), name: String(p.name ?? d.key), duty: d };
}
/** the packet in the page address, if any */
export function packetFromHash(hash: string): HePacket | null {
  const m = /[#&]hthp=([A-Za-z0-9_-]+)/.exec(hash);
  if (!m) return null;
  const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
  return parsePacket(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
}

/** the page inputs a duty sets (the names are those of the page's Inputs) */
export interface DutySet { hx: 'air' | 'plate' | 'shell'; kind: 'evap' | 'cond' | 'gc' | 'casc'; set: Record<string, unknown>; notes: string[] }
const r1 = (v: number, d = 2) => +v.toFixed(d);
/** a fluid as the page holds it: a pure CoolProp name, or the own mixture (up to three components, mass %) */
function fluidSet(f: HeFluid): Record<string, unknown> {
  if (f.names.length === 1) return { fluid: f.names[0] };
  const c = f.names.slice(0, 3), w = c.map((_, k) => r1((f.w[k] ?? 0) * 100, 2));
  w[w.length - 1] = r1(100 - w.slice(0, -1).reduce((a, x) => a + x, 0), 2);
  while (c.length < 3) { c.push(''); w.push(0); }
  return { fluid: 'mix', mixC: c, mixW: w };
}
export function dutySet(d: HeDuty, hxNow: string): DutySet {
  const notes: string[] = [];
  const set: Record<string, unknown> = { ...fluidSet(d.fluid), mKgH: r1(d.m * 3600, 1) };
  const air = d.sec?.medium === 'air';
  const hx: DutySet['hx'] = d.kind === 'casc' ? 'plate' : air ? 'air' : hxNow === 'shell' ? 'shell' : 'plate';
  const sc = (v: number) => { if (v < 0.5) { notes.push('hd.n.sc'); return 0.5; } return r1(v, 2); };
  if (d.kind === 'evap') {
    let x = d.xIn ?? 0.2;
    if (x > 0.95 || x < 0) { notes.push('hd.n.x'); x = Math.min(0.95, Math.max(0, x)); }
    Object.assign(set, { te: r1(d.te!), inMode: 'x', xIn: r1(x, 4), tLiq: r1(d.tLiq ?? 40, 1), tgt: 'sh', sh: Math.max(0.5, r1(d.sh ?? 5)) });
  } else if (d.kind === 'cond') Object.assign(set, { tc: r1(d.tc!), tIn: r1(d.tIn), tgt: 'sc', sc: sc(d.sc ?? 3) });
  else if (d.kind === 'gc') { Object.assign(set, { pIn: r1(d.pIn / 1e5, 2), tIn: r1(d.tIn), tgt: 'tout', tOut: r1(d.tOut) }); if (d.fluid.names.length > 1) notes.push('hd.n.mixgc'); }
  else {
    const b = d.casc!;
    Object.assign(set, { tc: r1(d.tc!), tIn: r1(d.tIn), sc: sc(d.sc ?? 2), csFluid: b.fluid.names[0], csTe: r1(b.te), csTLiq: r1(b.tLiq, 1), csSH: Math.max(0.5, r1(b.sh)) });
  }
  const s = d.sec;
  if (s && air) Object.assign(set, { airT: r1(s.tIn), airRH: r1((s.rh ?? 0.5) * 100, 1), airV: r1(s.V, 0), pAtm: 101.325 });
  else if (s) Object.assign(set, { sFluid: 'Water', sT: r1(s.tIn), sV: r1(s.V, 3), sP: r1((s.p ?? 3e5) / 1e5, 1) });
  return { hx, kind: d.kind, set, notes };
}

/** what a result says for the comparison: heat, W; refrigerant flow, kg/s; outlet of the other stream, °C */
export interface ResCmp { Q: number; m: number; secOut: number }
const kw = (w: number) => `${num(w / 1e3, Math.abs(w) < 1e4 ? 2 : 1)} ${t('u.kW')}`;
const kgh = (m: number) => `${num(m * 3600, m * 3600 < 100 ? 1 : 0)} ${t('u.kgh')}`;
/** the strip above the results: the duty and, for a result of the same duty, how the exchanger meets it */
export function dutyHtml(p: HePacket, kindNow: string, res: ResCmp | null, notes: string[]): string {
  const d = p.duty, s = d.sec;
  const med = s ? `${t(s.medium === 'air' ? 'hd.air' : 'hd.water')} ${num(s.tIn, 1)} → ${num(s.tOut, 1)} °C, ${s.medium === 'air' ? `${num(s.V, 0)} ${t('u.m3h')}` : `${num(s.V, 2)} ${t('u.m3h')}`}` : '';
  const ref = d.kind === 'evap' ? `t<sub>e</sub> ${num(d.te!, 1)} °C, ${t('hd.sh')} ${num(d.sh!, 1)} K`
    : d.kind === 'cond' ? `t<sub>c</sub> ${num(d.tc!, 1)} °C, ${num(d.tIn, 1)} → ${num(d.tOut, 1)} °C`
    : d.kind === 'gc' ? `${num(d.pIn / 1e5, 1)} ${t('u.bar')}, ${num(d.tIn, 1)} → ${num(d.tOut, 1)} °C`
    : `${esc(d.fluid.label)} t<sub>c</sub> ${num(d.tc!, 1)} °C → ${esc(d.casc!.fluid.label)} t<sub>e</sub> ${num(d.casc!.te, 1)} °C`;
  let h = `<div class="dh"><b>${t('hd.title')}</b> <span>${esc(p.name)}</span><span class="dsrc">${esc(p.app)} ${esc(p.ver)}</span>`
    + `<button type="button" id="duty-apply" title="${esc(t('hd.applyT'))}">${t('hd.apply')}</button><button type="button" id="duty-close" title="${esc(t('hd.closeT'))}" aria-label="${esc(t('hd.closeT'))}">×</button></div>`
    + `<div class="dl">${d.kind === 'casc' ? '' : esc(d.fluid.label) + ' · '}${ref} · Q <b>${kw(d.Q)}</b> · ${kgh(d.m)}${med ? ' · ' + med : ''}</div>`;
  if (res && kindNow === d.kind) {
    const k = Math.abs(res.Q) / Math.abs(d.Q), ok = k >= 0.995;
    const pct = (k - 1) * 100;
    h += `<div class="dc ${ok ? 'ok' : 'no'}">${ok ? '✓' : '✗'} ${t('hd.hx')}: Q <b>${kw(Math.abs(res.Q))}</b> = ${num(k * 100, 1)} % ${t('hd.ofduty')} `
      + `(${ok ? t('hd.margin') : t('hd.short')} ${ok ? '+' : ''}${num(Math.abs(pct), 1)} %) · ${kgh(res.m)}`
      + (s && Number.isFinite(res.secOut) ? ` · ${t(s.medium === 'air' ? 'hd.air' : 'hd.water')} → ${num(res.secOut, 1)} °C (${t('hd.need')} ${num(s.tOut, 1)} °C)` : '') + '</div>';
  } else if (res) h += `<div class="dc">${t('hd.other')}</div>`;
  if (notes.length) h += `<div class="dn">${notes.map(n => t(n)).join(' ')}</div>`;
  return h;
}
