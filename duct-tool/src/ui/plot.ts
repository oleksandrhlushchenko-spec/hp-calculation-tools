// Small SVG chart builder (line charts with linear or logarithmic axes). Colours come from CSS classes.
export interface Axis { min: number; max: number; label: string; log?: boolean; ticks?: number[]; fmt?: (v: number) => string }
export interface Curve { x: number[]; y: number[]; cls: string; dash?: boolean; w?: number }
export interface Mark { x: number; y: number; label?: string; dx?: number; dy?: number; cls?: string; r?: number; anchor?: 'start' | 'middle' | 'end' }
export interface Note { x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end'; cls?: string; dx?: number; dy?: number }
export interface VLine { x: number; label?: string; cls?: string; top?: boolean; side?: 'start' | 'end' }
export interface PlotSpec {
  w?: number; h?: number; x: Axis; y: Axis; curves: Curve[]; marks?: Mark[]; notes?: Note[]; vlines?: VLine[];
  legend?: { label: string; cls: string; dash?: boolean }[];
}

/** size of a chart without its own: the app sets it to the pane width on a phone */
export const plotSize = { w: 760, h: 440 };
let uid = 0;
function niceTicks(min: number, max: number, n = 6): number[] {
  const raw = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + 1e-9; v += step) out.push(Math.abs(v) < 1e-12 ? 0 : v);
  return out;
}
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function plot(spec: PlotSpec): string {
  const W = spec.w ?? plotSize.w, H = spec.h ?? plotSize.h, L = 58, R = 18, T = 16, B = 46;
  const sx = (v: number) => {
    const a = spec.x, f = a.log ? (Math.log(v) - Math.log(a.min)) / (Math.log(a.max) - Math.log(a.min)) : (v - a.min) / (a.max - a.min);
    return L + f * (W - L - R);
  };
  const sy = (v: number) => {
    const a = spec.y, f = a.log ? (Math.log(v) - Math.log(a.min)) / (Math.log(a.max) - Math.log(a.min)) : (v - a.min) / (a.max - a.min);
    return H - B - f * (H - T - B);
  };
  const id = 'clip' + uid++;
  const xt = spec.x.ticks ?? niceTicks(spec.x.min, spec.x.max), yt = spec.y.ticks ?? niceTicks(spec.y.min, spec.y.max);
  const fx = spec.x.fmt ?? String, fy = spec.y.fmt ?? String;
  let s = `<svg class="plot" viewBox="0 0 ${W} ${H}" role="img"><defs><clipPath id="${id}"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/></clipPath></defs>`;
  for (const v of xt) s += `<line class="grid" x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}"/><text class="tick" x="${sx(v)}" y="${H - B + 16}" text-anchor="middle">${esc(fx(v))}</text>`;
  for (const v of yt) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text class="tick" x="${L - 8}" y="${sy(v) + 4}" text-anchor="end">${esc(fy(v))}</text>`;
  s += `<rect class="frame" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="none"/>`;
  s += `<text class="axis" x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle">${esc(spec.x.label)}</text>`;
  s += `<text class="axis" transform="translate(15 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${esc(spec.y.label)}</text>`;
  s += `<g clip-path="url(#${id})">`;
  for (const v of spec.vlines ?? []) s += `<line class="${v.cls ?? 'vline'}" x1="${sx(v.x)}" x2="${sx(v.x)}" y1="${T}" y2="${H - B}"/>`;
  for (const c of spec.curves) {
    let d = '';
    for (let i = 0; i < c.x.length; i++) d += (i ? 'L' : 'M') + sx(c.x[i]).toFixed(1) + ' ' + sy(c.y[i]).toFixed(1);
    s += `<path class="${c.cls}" d="${d}" fill="none"${c.dash ? ' stroke-dasharray="6 4"' : ''}${c.w ? ` stroke-width="${c.w}"` : ''}/>`;
  }
  s += '</g>';
  for (const v of spec.vlines ?? []) if (v.label) { const far = v.side ? v.side === 'end' : sx(v.x) > sx(spec.x.min) + 0.72 * (sx(spec.x.max) - sx(spec.x.min)); s += `<text class="note" x="${sx(v.x) + (far ? -5 : 5)}" y="${v.top === false ? H - B - 8 : T + 14}"${far ? ' text-anchor="end"' : ''}>${esc(v.label)}</text>`; }
  for (const n of spec.notes ?? []) s += `<text class="${n.cls ?? 'note'}" x="${sx(n.x) + (n.dx ?? 0)}" y="${sy(n.y) + (n.dy ?? 0)}" text-anchor="${n.anchor ?? 'start'}">${esc(n.text)}</text>`;
  // point labels: a label takes its own offset unless it would cover a label placed before it or the marker of
  // another point (points of the cycle often coincide); then the first free place around the point, nearest first
  const marks = spec.marks ?? [], placed: number[][] = [];     // x0, y0, x1, y1 of the labels already written
  const dots = marks.map(m => { const x = sx(m.x), y = sy(m.y), r = (m.r ?? 4) + 1.5; return [x - r, y - r, x + r, y + r]; });
  const hit = (q: number[], p: number[]) => q[0] < p[2] && q[2] > p[0] && q[1] < p[3] && q[3] > p[1];
  marks.forEach((m, k) => {
    const cx = sx(m.x), cy = sy(m.y);
    s += `<circle class="${m.cls ?? 'pt'}" cx="${cx}" cy="${cy}" r="${m.r ?? 4}"/>`;
    if (!m.label) return;
    const tw = m.label.length * 7.7 + 4, th = 14;
    const boxAt = (dx: number, dy: number, an: string) => { const x0 = cx + dx - (an === 'end' ? tw : an === 'middle' ? tw / 2 : 0); return [x0 - 2, cy + dy - th + 3, x0 + tw - 2, cy + dy + 3]; };
    const inside = (q: number[]) => q[0] >= L - 2 && q[2] <= W - R + 2 && q[1] >= T - 2 && q[3] <= H - B + 2;
    const free = (q: number[]) => inside(q) && !placed.some(p => hit(q, p)) && !dots.some((p, j) => j !== k && hit(q, p));
    const cand: [number, number, string][] = [[m.dx ?? 8, m.dy ?? -8, m.anchor ?? 'start']];
    for (const a of [8, 15, 24, 34, 46]) cand.push([a, -a + 2, 'start'], [a, a + 8, 'start'], [-a, -a + 2, 'end'], [-a, a + 8, 'end'], [0, -a - 3, 'middle'], [0, a + 13, 'middle'], [a + 5, 4, 'start'], [-a - 5, 4, 'end']);
    // free of labels and markers; else free of labels only; else its own offset
    const [dx, dy, an] = cand.find(c => free(boxAt(c[0], c[1], c[2]))) ?? cand.find(c => { const q = boxAt(c[0], c[1], c[2]); return inside(q) && !placed.some(p => hit(q, p)); }) ?? cand[0];
    placed.push(boxAt(dx, dy, an));
    s += `<text class="ptl" x="${cx + dx}" y="${cy + dy}"${an !== 'start' ? ` text-anchor="${an}"` : ''}>${esc(m.label)}</text>`;
  });
  if (spec.legend) {
    let y = T + 16;
    for (const l of spec.legend) {
      s += `<line class="${l.cls}" x1="${L + 12}" x2="${L + 40}" y1="${y - 4}" y2="${y - 4}"${l.dash ? ' stroke-dasharray="6 4"' : ''}/><text class="leg" x="${L + 47}" y="${y}">${esc(l.label)}</text>`;
      y += 18;
    }
  }
  return s + '</svg>';
}
