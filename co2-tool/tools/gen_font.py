"""Subsets of Liberation Sans (SIL Open Font License 1.1) for embedding into exported PDF files. The subsets are a
Modified Version under the OFL, so they are renamed "PDF Report Sans" (the Reserved Font Name "Liberation" is not used)
and keep the copyright and licence records; see src/data/LICENSE-font.txt.
Run:  python3 tools/gen_font.py [folder with LiberationSans-*.ttf]  ->  src/data/font.json"""
import sys, os, io, json, base64
from fontTools import subset
from fontTools.ttLib import TTFont
src = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/truetype/liberation'
CHARS = set(range(0x20, 0x7F)) | set(range(0xA0, 0x100)) | set(range(0x400, 0x460)) | {0x490, 0x491}
CHARS |= {ord(c) for c in 'ΔΣΩαβγδεηλμπρσφ–—‘’“”…′″№→←↔↑↓−×≈≤≥₀₁₂₃₄•'}
out = {}
for key, fn in (('regular', 'LiberationSans-Regular.ttf'), ('bold', 'LiberationSans-Bold.ttf')):
    opt = subset.Options(); opt.layout_features = []; opt.name_IDs = [0, 1, 2, 4, 6, 13, 14]; opt.notdef_outline = True; opt.glyph_names = False; opt.hinting = False
    f = TTFont(os.path.join(src, fn)); s = subset.Subsetter(opt); s.populate(unicodes=CHARS); s.subset(f)
    nm = f['name']; fam = 'PDF Report Sans'; sub = 'Bold' if key == 'bold' else 'Regular'
    for nid, v in ((1, fam), (2, sub), (4, fam if sub == 'Regular' else f'{fam} {sub}'), (6, 'PDFReportSans' + ('-Bold' if key == 'bold' else ''))):
        nm.setName(v, nid, 3, 1, 0x409)
    nm.names = [r for r in nm.names if r.platformID == 3]
    buf = io.BytesIO(); f.save(buf); data = buf.getvalue()
    f = TTFont(io.BytesIO(data)); cmap = f.getBestCmap(); order = f.getGlyphOrder(); hmtx = f['hmtx']; head = f['head']; os2 = f['OS/2']; hhea = f['hhea']
    glyphs = {str(cp): [order.index(g), hmtx[g][0]] for cp, g in sorted(cmap.items())}
    missing = sorted(CHARS - set(cmap))
    out[key] = dict(name='PDFReportSans' + ('-Bold' if key == 'bold' else ''), upm=head.unitsPerEm, ascent=hhea.ascent, descent=hhea.descent,
                    cap=getattr(os2, 'sCapHeight', 1409), bbox=[head.xMin, head.yMin, head.xMax, head.yMax], glyphs=glyphs, ttf=base64.b64encode(data).decode())
    print(key, len(data) // 1024, 'KB,', len(glyphs), 'glyphs, missing:', ''.join(chr(c) for c in missing))
dst = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'data', 'font.json')
json.dump(out, open(dst, 'w'), separators=(',', ':'))
print('written', os.path.getsize(dst) // 1024, 'KB')
