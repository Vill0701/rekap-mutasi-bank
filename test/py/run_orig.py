# Jalankan parse_pdf() ASLI (bytecode pyc dari exe) pada PDF, cetak JSON baris per file.
# Meniru main(): exception per file -> file dilewati, pesan error dicatat.
import sys, json, marshal, types
from pathlib import Path

PYC = {
    "bca": "extracted/parse_mutasi_bca_v1/parse_mutasi_bca_v1.exe_extracted/parse_mutasi_bca_v1.pyc",
    "bni": "extracted/parse_mutasi_bni_v1/parse_mutasi_bni_v1.exe_extracted/parse_mutasi_bni_v1.pyc",
    "bri": "extracted/parse_mutasi_bri_v1/parse_mutasi_bri_v1.exe_extracted/parse_mutasi_bri_v1.pyc",
    "mandiri": "extracted/parse_mutasi_mandiri_v1/parse_mutasi_mandiri_v1.exe_extracted/parse_mutasi_mandiri_v1.pyc",
    "kopra": "extracted/parse_mutasi_mandiri_v3.2/parse_mutasi_mandiri_v3.2.exe_extracted/parse_mutasi_mandiri_v3.pyc",
}
root = Path(sys.argv[1])
bank = sys.argv[2]
with open(root / PYC[bank], "rb") as f:
    code = marshal.loads(f.read()[16:])
mod = types.ModuleType("orig_" + bank)
mod.__dict__["__name__"] = "orig_" + bank
exec(code, mod.__dict__)
out = []
for p in sys.argv[3:]:
    p = Path(p)
    try:
        rows = mod.parse_pdf(p)
        out.append({"file": p.name, "rows": [[r.get(h, "") for h in mod.HEADERS] for r in rows]})
    except Exception as e:
        out.append({"file": p.name, "error": "%s: %s" % (type(e).__name__, e)})
json.dump({"headers": mod.HEADERS, "files": out}, sys.stdout, ensure_ascii=False)
