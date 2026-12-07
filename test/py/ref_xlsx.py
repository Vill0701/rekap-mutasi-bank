# Buat "Hasil Rekap.xlsx" referensi memakai parse_pdf() + write_xlsx() ASLI dari pyc exe (meniru main()).
import sys, marshal, types
from pathlib import Path

PYC = {
    "bca": "extracted/parse_mutasi_bca_v1/parse_mutasi_bca_v1.exe_extracted/parse_mutasi_bca_v1.pyc",
    "bni": "extracted/parse_mutasi_bni_v1/parse_mutasi_bni_v1.exe_extracted/parse_mutasi_bni_v1.pyc",
    "bri": "extracted/parse_mutasi_bri_v1/parse_mutasi_bri_v1.exe_extracted/parse_mutasi_bri_v1.pyc",
    "mandiri": "extracted/parse_mutasi_mandiri_v1/parse_mutasi_mandiri_v1.exe_extracted/parse_mutasi_mandiri_v1.pyc",
    "kopra": "extracted/parse_mutasi_mandiri_v3.2/parse_mutasi_mandiri_v3.2.exe_extracted/parse_mutasi_mandiri_v3.pyc",
}
root, bank, out = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
with open(root / PYC[bank], "rb") as f:
    code = marshal.loads(f.read()[16:])
mod = types.ModuleType("orig_" + bank)
exec(code, mod.__dict__)
rows = []
for p in sorted(Path(x) for x in sys.argv[4:]):
    try:
        rows.extend(mod.parse_pdf(p))
    except Exception as e:
        print("[!] Gagal memproses %s: %s" % (p.name, e), file=sys.stderr)
mod.write_xlsx(rows, Path(out))
print(len(rows))
