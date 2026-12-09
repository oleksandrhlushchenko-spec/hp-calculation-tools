// Vector PDF export: walks rendered SVG pages (lines, shapes, text) and writes them as PDF drawing operators
// with embedded subsets of Liberation Sans (Latin, Cyrillic, Greek). No external libraries.
import fontData from '../data/font.json';

interface FontData { name: string; upm: number; ascent: number; descent: number; cap: number; bbox: number[]; glyphs: Record<string, [number, number]>; ttf: string }
const FONTS = fontData as unknown as { regular: FontData; bold: FontData };
const FALLBACK: Record<string, string> = { '′': "'", '−': '-', ' ': ' ', '₀': '0', '₂': '2' };
const enc = new TextEncoder();
const n = (v: number) => { const s = (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3); return s.replace(/\.?0+$/, ''); };

function rgb(c: string): string | null {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return null;
  const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  if (p.length > 3 && p[3] === 0) return null;
  return `${n(p[0] / 255)} ${n(p[1] / 255)} ${n(p[2] / 255)}`;
}
function glyphs(font: FontData, text: string): { hex: string; width: number } {
  let hex = '', w = 0;
  for (const ch of text) {
    const g = font.glyphs[String(ch.codePointAt(0))] ?? font.glyphs[String((FALLBACK[ch] ?? ' ').codePointAt(0))] ?? font.glyphs['32'];
    hex += g[0].toString(16).padStart(4, '0'); w += g[1];
  }
  return { hex, width: w / font.upm };
}

/** PDF content stream of one page; `root` must be attached to the document so that styles and geometry are resolved */
export function pageOps(root: SVGSVGElement): string {
  const inv = root.getScreenCTM()!.inverse();
  const out: string[] = [];
  const matrix = (el: Element) => inv.multiply((el as SVGGraphicsElement).getScreenCTM()!);
  const cm = (m: DOMMatrix) => `${n(m.a)} ${n(m.b)} ${n(m.c)} ${n(m.d)} ${n(m.e)} ${n(m.f)} cm`;
  const num = (el: Element, a: string) => parseFloat(el.getAttribute(a) || '0') || 0;
  function paint(el: Element, path: string): void {
    const cs = getComputedStyle(el), fill = rgb(cs.fill), stroke = cs.stroke === 'none' ? null : rgb(cs.stroke), sw = parseFloat(cs.strokeWidth) || 1;
    if (!fill && !stroke) return;
    let s = 'q ' + cm(matrix(el));
    if (fill) s += ` ${fill} rg`;
    if (stroke) {
      s += ` ${stroke} RG ${n(sw)} w`;
      if (cs.strokeLinejoin === 'round') s += ' 1 j';
      const dash = cs.strokeDasharray && cs.strokeDasharray !== 'none' ? cs.strokeDasharray.split(/[,\s]+/).map(parseFloat).filter(isFinite) : [];
      if (dash.length) s += ` [${dash.map(n).join(' ')}] 0 d`;
    }
    out.push(`${s} ${path} ${fill && stroke ? 'B' : fill ? 'f' : 'S'} Q`);
  }
  function rectPath(x: number, y: number, w: number, h: number, r: number): string {
    if (r <= 0) return `${n(x)} ${n(y)} ${n(w)} ${n(h)} re`;
    const k = r * 0.5523, x2 = x + w, y2 = y + h;
    return `${n(x + r)} ${n(y)} m ${n(x2 - r)} ${n(y)} l ${n(x2 - r + k)} ${n(y)} ${n(x2)} ${n(y + r - k)} ${n(x2)} ${n(y + r)} c ${n(x2)} ${n(y2 - r)} l ${n(x2)} ${n(y2 - r + k)} ${n(x2 - r + k)} ${n(y2)} ${n(x2 - r)} ${n(y2)} c `
      + `${n(x + r)} ${n(y2)} l ${n(x + r - k)} ${n(y2)} ${n(x)} ${n(y2 - r + k)} ${n(x)} ${n(y2 - r)} c ${n(x)} ${n(y + r)} l ${n(x)} ${n(y + r - k)} ${n(x + r - k)} ${n(y)} ${n(x + r)} ${n(y)} c h`;
  }
  function pathData(d: string): string {
    const tok = d.match(/[MLHVZmlhvz]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
    let s = '', cmd = 'M', x = 0, y = 0, i = 0, first = true;
    const next = () => parseFloat(tok[i++]);
    while (i < tok.length) {
      if (/[A-Za-z]/.test(tok[i])) { cmd = tok[i++].toUpperCase(); if (cmd === 'Z') { s += 'h '; continue; } first = true; }
      if (cmd === 'M') { x = next(); y = next(); s += `${n(x)} ${n(y)} ${first ? 'm' : 'l'} `; first = false; }
      else if (cmd === 'L') { x = next(); y = next(); s += `${n(x)} ${n(y)} l `; }
      else if (cmd === 'H') { x = next(); s += `${n(x)} ${n(y)} l `; }
      else if (cmd === 'V') { y = next(); s += `${n(x)} ${n(y)} l `; }
      else i++;
    }
    return s;
  }
  function text(el: Element): void {
    const str = el.textContent || '';
    if (!str.trim()) return;
    const cs = getComputedStyle(el), fill = rgb(cs.fill) ?? '0 0 0', size = parseFloat(cs.fontSize) || 10, bold = (parseInt(cs.fontWeight, 10) || 400) >= 600;
    const g = glyphs(bold ? FONTS.bold : FONTS.regular, str), m = matrix(el), anchor = cs.textAnchor;
    const x = num(el, 'x') - (anchor === 'middle' ? g.width * size / 2 : anchor === 'end' ? g.width * size : 0), y = num(el, 'y');
    // glyph space is y-up, the page space here is y-down: flip the vertical axis of the text matrix
    out.push(`BT ${fill} rg /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${n(m.a)} ${n(m.b)} ${n(-m.c)} ${n(-m.d)} ${n(m.a * x + m.c * y + m.e)} ${n(m.b * x + m.d * y + m.f)} Tm <${g.hex}> Tj ET`);
  }
  function walk(el: Element): void {
    const tag = el.tagName.toLowerCase();
    if (tag === 'defs' || tag === 'style' || tag === 'clippath' || tag === 'title') return;
    if (tag === 'svg' || tag === 'g') {
      const ref = /url\(#([^)]+)\)/.exec(el.getAttribute('clip-path') || ''), cr = ref ? root.querySelector(`#${ref[1]} rect`) : null;
      if (cr) {
        const m = matrix(el), p = new DOMPoint(num(cr, 'x'), num(cr, 'y')).matrixTransform(m), q = new DOMPoint(num(cr, 'x') + num(cr, 'width'), num(cr, 'y') + num(cr, 'height')).matrixTransform(m);
        out.push(`q ${n(p.x)} ${n(p.y)} ${n(q.x - p.x)} ${n(q.y - p.y)} re W n`);
      }
      for (const c of Array.from(el.children)) walk(c);
      if (cr) out.push('Q');
    } else if (tag === 'line') paint(el, `${n(num(el, 'x1'))} ${n(num(el, 'y1'))} m ${n(num(el, 'x2'))} ${n(num(el, 'y2'))} l`);
    else if (tag === 'rect') paint(el, rectPath(num(el, 'x'), num(el, 'y'), num(el, 'width'), num(el, 'height'), num(el, 'rx')));
    else if (tag === 'circle') { const r = num(el, 'r'), cx = num(el, 'cx'), cy = num(el, 'cy'); paint(el, rectPath(cx - r, cy - r, 2 * r, 2 * r, r)); }
    else if (tag === 'polygon') { const p = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number); let s = ''; for (let i = 0; i + 1 < p.length; i += 2) s += `${n(p[i])} ${n(p[i + 1])} ${i ? 'l' : 'm'} `; paint(el, s + 'h'); }
    else if (tag === 'path') paint(el, pathData(el.getAttribute('d') || ''));
    else if (tag === 'text') text(el);
  }
  walk(root);
  return out.join('\n');
}

async function deflate(d: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate'), w = cs.writable.getWriter();
    void w.write(d as unknown as BufferSource); void w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  } catch { return null; }
}
function b64(s: string): Uint8Array { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }

/** PDF document (A4) from page content streams written in SVG pixel coordinates (794 x 1123 portrait, 1123 x 794 landscape) */
export async function buildVectorPdf(pages: { ops: string; land?: boolean }[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [], offsets: number[] = []; let pos = 0;
  const push = (d: Uint8Array | string) => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); pos += b.length; };
  const obj = (id: number, body: string) => { offsets[id] = pos; push(`${id} 0 obj\n${body}\nendobj\n`); };
  const stream = async (id: number, data: Uint8Array, extra = '') => {
    const z = await deflate(data);
    offsets[id] = pos; push(`${id} 0 obj\n<< /Length ${(z ?? data).length}${z ? ' /Filter /FlateDecode' : ''}${extra} >>\nstream\n`); push(z ?? data); push('\nendstream\nendobj\n');
  };
  push('%PDF-1.5\n%âãÏÓ\n');
  const W = 595.28, H = 841.89, firstPage = 13;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${firstPage + 2 * i} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  let id = 3;
  for (const f of [FONTS.regular, FONTS.bold]) {
    const k = 1000 / f.upm, entries = Object.entries(f.glyphs), ttf = b64(f.ttf);
    obj(id, `<< /Type /Font /Subtype /Type0 /BaseFont /COCALC+${f.name} /Encoding /Identity-H /DescendantFonts [${id + 1} 0 R] /ToUnicode ${id + 4} 0 R >>`);
    obj(id + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /COCALC+${f.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${id + 2} 0 R /DW 556 /W [${entries.map(([, g]) => `${g[0]} [${Math.round(g[1] * k)}]`).join(' ')}] /CIDToGIDMap /Identity >>`);
    obj(id + 2, `<< /Type /FontDescriptor /FontName /COCALC+${f.name} /Flags 4 /FontBBox [${f.bbox.map(v => Math.round(v * k)).join(' ')}] /ItalicAngle 0 /Ascent ${Math.round(f.ascent * k)} /Descent ${Math.round(f.descent * k)} /CapHeight ${Math.round(f.cap * k)} /StemV ${f === FONTS.bold ? 140 : 80} /FontFile2 ${id + 3} 0 R >>`);
    await stream(id + 3, ttf, ` /Length1 ${ttf.length}`);
    let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
    for (let i = 0; i < entries.length; i += 100) {
      const chunk = entries.slice(i, i + 100);
      cmap += `${chunk.length} beginbfchar\n` + chunk.map(([cp, g]) => `<${g[0].toString(16).padStart(4, '0')}> <${(+cp).toString(16).padStart(4, '0')}>`).join('\n') + '\nendbfchar\n';
    }
    await stream(id + 4, enc.encode(cmap + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n'));
    id += 5;
  }
  for (let i = 0; i < pages.length; i++) {
    const p = firstPage + 2 * i;
    const pw = pages[i].land ? H : W, ph = pages[i].land ? W : H;
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /Font << /F1 3 0 R /F2 8 0 R >> >> /Contents ${p + 1} 0 R >>`);
    // page space: SVG pixels with the origin at the top left corner (the same scale on both orientations)
    await stream(p + 1, enc.encode(`${n(W / 794)} 0 0 ${n(-W / 794)} 0 ${ph} cm\n${pages[i].ops}\n`));
  }
  const count = firstPage + 2 * pages.length, xref = pos;
  push(`xref\n0 ${count}\n0000000000 65535 f \n` + Array.from({ length: count - 1 }, (_, i) => String(offsets[i + 1]).padStart(10, '0') + ' 00000 n \n').join(''));
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(pos); let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}
