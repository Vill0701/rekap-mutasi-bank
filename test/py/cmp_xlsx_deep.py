# Bandingkan dua xlsx secara mendalam: sheet, nilai/rumus, format angka, font, isian, perataan, border,
# sel gabungan, freeze pane, lebar kolom (rentang <col min max> diurai per kolom).
import sys
from openpyxl import load_workbook


def widths(ws):
    out = {}
    for dim in ws.column_dimensions.values():
        if dim.min is None or dim.max is None:
            continue
        for i in range(dim.min, dim.max + 1):
            out[i] = round(dim.width, 4) if dim.customWidth else None
    return out


def style(c):
    f = c.font; fl = c.fill; al = c.alignment; b = c.border
    return (c.number_format,
            (f.b, f.i, f.sz, f.color.rgb if f.color is not None else None),
            (fl.fill_type, fl.fgColor.rgb if fl.fgColor is not None else None),
            (al.horizontal, al.vertical, al.wrap_text),
            tuple(getattr(b, s).style for s in ("left", "right", "top", "bottom")))


a = load_workbook(sys.argv[1]); b = load_workbook(sys.argv[2])
probs = []
if a.sheetnames != b.sheetnames:
    probs.append("sheet: %r vs %r" % (a.sheetnames, b.sheetnames))
for wa, wb in zip(a.worksheets, b.worksheets):
    t = wa.title
    if (wa.max_row, wa.max_column) != (wb.max_row, wb.max_column):
        probs.append("%s ukuran: %r vs %r" % (t, (wa.max_row, wa.max_column), (wb.max_row, wb.max_column)))
    for r in range(1, max(wa.max_row, wb.max_row) + 1):
        for c in range(1, max(wa.max_column, wb.max_column) + 1):
            ca = wa.cell(r, c); cb = wb.cell(r, c)
            if ca.value != cb.value:
                probs.append("%s sel %s: %r vs %r" % (t, ca.coordinate, ca.value, cb.value))
            elif style(ca) != style(cb):
                probs.append("%s gaya %s: %r vs %r" % (t, ca.coordinate, style(ca), style(cb)))
    if sorted(map(str, wa.merged_cells.ranges)) != sorted(map(str, wb.merged_cells.ranges)):
        probs.append("%s merge beda" % t)
    if wa.freeze_panes != wb.freeze_panes:
        probs.append("%s freeze: %r vs %r" % (t, wa.freeze_panes, wb.freeze_panes))
    if widths(wa) != widths(wb):
        probs.append("%s lebar: %r vs %r" % (t, widths(wa), widths(wb)))
    if wa.auto_filter.ref != wb.auto_filter.ref:
        probs.append("%s autofilter: %r vs %r" % (t, wa.auto_filter.ref, wb.auto_filter.ref))
    cfa = [(str(k.sqref), [r.formula for r in v]) for k, v in wa.conditional_formatting._cf_rules.items()]
    cfb = [(str(k.sqref), [r.formula for r in v]) for k, v in wb.conditional_formatting._cf_rules.items()]
    if cfa != cfb:
        probs.append("%s conditional formatting beda" % t)
print("SAMA" if not probs else "BEDA (%d)\n  " % len(probs) + "\n  ".join(probs[:20]))
