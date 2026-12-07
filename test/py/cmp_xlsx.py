# Bandingkan dua file xlsx: nama sheet, nilai sel (None == ""), lebar kolom.
# Pemakaian: cmp_xlsx.py <xlsx-web> <xlsx-referensi-exe> [numeric]
#   numeric: angka di file web harus sama dengan teks nominal di file exe (1,234.56 atau 1.234,56) dan
#   memakai format angka seperti Excel UOB.
import sys
from openpyxl import load_workbook
import re


def as_numbers(text):
    # Teks nominal versi exe -> kemungkinan nilai angkanya (gaya 1,234.56 dan gaya 1.234,56).
    t = text.strip()
    neg = False
    if t.startswith("(") and t.endswith(")"):
        neg, t = True, t[1:-1].strip()
    if t.startswith("-"):
        neg, t = not neg, t[1:].strip()
    elif t.endswith("-"):
        neg, t = not neg, t[:-1].strip()
    t = re.sub(r"^(?:rp\.?|idr)\s*", "", t, flags=re.I)
    us = lambda x: x.replace(",", "")
    idn = lambda x: x.replace(".", "").replace(",", ".")
    # Ada 2 desimal di akhir -> pemisah desimalnya jelas, jadi hanya satu tafsiran yang benar.
    convs = (us,) if re.search(r"\.\d{2}$", t) else (idn,) if re.search(r",\d{2}$", t) else (us, idn)
    out = []
    for conv in convs:
        try:
            v = float(conv(t))
            out.append(-v if neg else v)
        except ValueError:
            out.append(None)
    return out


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
                if any(x is not None and abs(x - va) < 1e-6 for x in as_numbers(vb)):
                    continue
            if numeric and va == "" and isinstance(vb, str) and vb.strip() in ("-", "\u2013", "\u2014"):
                continue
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
info = ""
if numeric:
    # Sel nominal di file web harus berupa angka dengan format angka seperti Excel UOB.
    FMTS = {"#,##0;-#,##0;0", "#,##0.00;-#,##0.00;0.00"}
    for ws in a.worksheets:
        heads = [c.value for c in ws[1]]
        cols = [i + 1 for i, h in enumerate(heads) if h in ("Mutasi DB", "Mutasi CR", "Saldo")]
        nums = texts = 0
        fmts = set()
        for r in range(2, ws.max_row + 1):
            for c in cols:
                cell = ws.cell(r, c)
                if isinstance(cell.value, (int, float)):
                    nums += 1
                    fmts.add(cell.number_format)
                elif cell.value not in (None, ""):
                    texts += 1
        if not fmts <= FMTS or len(fmts) > 1:
            probs.append("format angka %s: %r" % (ws.title, fmts))
        info = " (%d nominal angka, %d teks, format %s)" % (nums, texts, "/".join(sorted(fmts)))
print(("SAMA" + info) if not probs else "BEDA\n  " + "\n  ".join(probs[:15]))
