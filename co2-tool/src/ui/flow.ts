// Exergy flow diagram (Grassmann type): the compressor power enters on the left, every component takes its
// destruction out of the band, and the products (exergy of the cold and of the heated water) leave on the right.
import type { Result, EdKey } from '../core/cycle';
import { t, num } from './i18n';
import { esc } from './plot';

/** short names of the losses; every loss of the core must have one (the type checks it) */
const SHORT: Record<EdKey, string> = { MSC: 's.msc', EEVSC: 's.eevsc', SCMIX: 's.mixs', CM2: 's.cm2', IC: 's.ic', DL: 's.dl', SL: 's.sl', CM: 's.cm', GC1: 's.gc1', GC2: 's.gc2', GC3: 's.gc3', GC4: 's.gc4', AC: 's.ac', SC: 's.sc', IHX3: 's.ihx3', EEV2: 's.eev2', EPR: 's.epr', SL2: 's.sl2', SL3: 's.sl3', CM4: 's.cm4', CM5: 's.cm5', LMIX: 's.lmix', IHX: 's.ihx', HPV: 's.hpv', FGV: 's.fgv', MIX: 's.mixs', EEV: 's.eev', CMP: 's.par', DMIX: 's.dmix', IHX2: 's.ihx2', EEVMT: 's.eevmts', PU1: 's.pu1', PU2: 's.pu2', PU3: 's.pu3', PU4: 's.pu4', CR1: 's.cr1', CR2: 's.cr2', CR3: 's.cr3', CR4: 's.cr4', INJ: 's.inj' };

// text widths of the plot (IBM Plex Sans, estimated with room to spare): name 12 px semi-bold, numbers 11 px
const wName = (x: string) => x.length * 7.6, wTick = (x: string) => x.length * 6.7;

export function exergyFlow(r: Result): string {
  const W = 900, X0 = 96, X1 = 712, Y0 = 44, BH = 150;
  const fuel = r.W, k = BH / fuel;
  const all: [string, number][] = r.edKeys.map(key => [t(key === 'CM' && r.two ? 's.cm1' : (key === 'EEV' && r.pu[0]) || (key === 'EEV2' && r.pu[1]) ? 's.lv' : SHORT[key]), Math.max(0, r.ED[key])]);
  // every loss gets its own arrow only while the labels fit (two staggered rows at most); the smallest go to "other"
  const label = ([name, ed]: [string, number]) => [name, `${num(ed / 1e3, 2)} ${t('u.kW')}`, `${num(ed / fuel * 100, 1)} %`];
  const need = (p: [string, number]) => { const [a, b, c] = label(p); return Math.max(wName(a), wTick(b), wTick(c)) + 10; };
  let parts: [string, number][] = all, cut = 0;
  for (;;) {
    const big = all.filter(([, ed]) => ed / fuel * 100 >= cut), small = all.filter(([, ed]) => ed / fuel * 100 < cut);
    parts = small.length ? [...big, [`${t('fl.other')} (${small.length})`, small.reduce((a, [, ed]) => a + ed, 0)]] : big;
    const step = (X1 - X0) / (parts.length + 1), w = Math.max(...parts.map(need));
    if (2 * step >= w + 8 || parts.length <= 2) break;
    cut = cut === 0 ? 0.5 : cut + 0.5;
  }
  const step = (X1 - X0) / (parts.length + 1), stagger = step < Math.max(...parts.map(need));
  const yA = Y0 + BH + 40, yL = Y0 + BH + 58, row2 = 50;                 // arrow tip, first label line, second row offset
  const H = yL + 34 + (stagger ? row2 : 0) + 14;
  let s = `<svg class="plot flow" viewBox="0 0 ${W} ${H}" role="img">`;
  let y = Y0 + BH, band = `${X0},${Y0} ${X1},${Y0}`, losses = '';
  parts.forEach((p, i) => {
    const [, ed] = p, [a, b, c] = label(p);
    const x = X0 + step * (i + 1), h = ed * k, w = Math.max(3, Math.min(step - 8, h)), low = stagger && i % 2 === 1;
    losses += `<polygon class="fl-loss" points="${x - w / 2},${y - h} ${x + w / 2},${y - h} ${x + w / 2},${yA - 14} ${x + w / 2 + 5},${yA - 14} ${x},${yA} ${x - w / 2 - 5},${yA - 14} ${x - w / 2},${yA - 14}"/>`;
    const ly = yL + (low ? row2 : 0);
    if (low) losses += `<path class="fl-lead" d="M${x} ${yA + 2}V${ly - 13}" fill="none"/>`;
    losses += `<text class="ptl" x="${x}" y="${ly}" text-anchor="middle">${esc(a)}</text><text class="tick" x="${x}" y="${ly + 15}" text-anchor="middle">${b}</text><text class="tick" x="${x}" y="${ly + 29}" text-anchor="middle">${c}</text>`;
    y -= h;
  });
  let yb = Y0 + BH; const pts: string[] = [];
  parts.forEach(([, ed], i) => { const x = X0 + step * (i + 1), h = ed * k, w = Math.max(3, Math.min(step - 8, h)); pts.push(`${x - w / 2},${yb}`, `${x - w / 2},${yb - h}`); yb -= h; });
  band += ` ${X1},${yb} ` + pts.reverse().join(' ') + ` ${X0},${Y0 + BH}`;
  s += `<polygon class="fl-band" points="${band}"/>` + losses;
  // input on the left: the compressor power
  const hN = BH;
  s += `<rect class="fl-in" x="${X0 - 8}" y="${Y0}" width="8" height="${hN}"/>`;
  s += `<text class="ptl" x="${X0 - 14}" y="${Y0 + hN / 2 - 2}" text-anchor="end">N</text><text class="tick" x="${X0 - 14}" y="${Y0 + hN / 2 + 13}" text-anchor="end">${num(r.W / 1e3, 2)} ${t('u.kW')}</text>`;
  // products on the right: water on top, cold below
  const hw = Math.max(0, r.Ewat) * k, hc = Math.max(0, r.Ecold) * k;
  s += `<rect class="fl-out" x="${X1}" y="${Y0}" width="8" height="${hw}"/><rect class="fl-src" x="${X1}" y="${Y0 + hw}" width="8" height="${hc}"/>`;
  s += `<text class="ptl" x="${X1 + 14}" y="${Y0 + 12}">${esc(t('e.wat'))}</text><text class="tick" x="${X1 + 14}" y="${Y0 + 27}">${num(r.Ewat / 1e3, 2)} ${t('u.kW')}</text>`;
  s += `<text class="ptl" x="${X1 + 14}" y="${Y0 + Math.max(hw + 14, 52)}">${esc(t('e.cold'))}</text><text class="tick" x="${X1 + 14}" y="${Y0 + Math.max(hw + 29, 67)}">${num(r.Ecold / 1e3, 2)} ${t('u.kW')}</text>`;
  s += `<text class="tick" x="${X1 + 14}" y="${Y0 + Math.max(hw + 50, 90)}">η ex ${num(r.etaEx * 100, 1)} %</text>`;
  s += `<text class="axis" x="${X0}" y="${Y0 - 14}">${esc(t('e.fuel'))}: ${num(fuel / 1e3, 2)} ${t('u.kW')}</text>`;
  return s + '</svg>';
}
