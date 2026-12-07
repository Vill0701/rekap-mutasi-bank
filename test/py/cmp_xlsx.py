# Bandingkan dua file xlsx: nama sheet, nilai sel (None == ""), lebar kolom.
import sys
from openpyxl import load_workbook
a = load_workbook(sys.argv[1]); b = load_workbook(sys.argv[2])
numeric = len(sys.argv) > 3 and sys.argv[3] == "numeric"
probs = []
if a.sheetnames != b.sheetnames:
    probs.append("sheet: %r vs %r" % (a.sheetnames, b.sheetnames))
for wa, wb in zip(a.worksheets, b.worksheets):
    if (wa.max_row, wa.max_column) != (wb.max_row, wb.max_column):
        probs.append("ukuran %s: %r vs %r" % (wa.title, (wa.max_row, wa.max_column), (wb.max_row, wb.max_column)))
    for r in range(1, max(wa.max_row, wb.max_row) + 1):
        for c in range(1, max(wa.max_column, wb.max_column) + 1):
            va = wa.cell(r, c).value; vb = wb.cell(r, c).value
            va = "" if va is None else va; vb = "" if vb is None else vb
            if numeric and isinstance(va, (int, float)) and isinstance(vb, str):
                try:
                    if abs(float(vb.replace(",", "")) - va) < 1e-6:
                        continue
                except ValueError:
                    pass
            if va != vb:
                probs.append("sel %s%d: %r vs %r" % (chr(64 + c), r, va, vb))
    def widths(ws):
        # <col min max width> bisa mencakup beberapa kolom (ExcelJS menggabungkan kolom bersebelahan
        # yang lebarnya sama); Excel memperlakukannya sama dengan <col> per kolom.
        out = {}
        for dim in ws.column_dimensions.values():
            if dim.min is None or dim.max is None:
                continue
            for i in range(dim.min, dim.max + 1):
                out[i] = dim.width if dim.customWidth else None
        return out
    xa = widths(wa); xb = widths(wb)
    for i in range(1, max(wa.max_column, wb.max_column) + 1):
        x = xa.get(i); y = xb.get(i)
        if abs((x or 0) - (y or 0)) > 1e-6:
            probs.append("lebar %s: %r vs %r" % (chr(64 + i), x, y))
print("SAMA" if not probs else "BEDA\n  " + "\n  ".join(probs[:15]))
