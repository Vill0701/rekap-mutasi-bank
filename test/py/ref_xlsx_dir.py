# Seperti ref_xlsx.py, tetapi meniru main() exe di Windows untuk satu folder:
# sorted(input_dir.rglob("*.pdf")) -> pola tidak peka huruf besar & urutan WindowsPath (per bagian, huruf kecil).
import sys, marshal, types, os
from pathlib import Path, PureWindowsPath
PYC = {
    "bca": "extracted/parse_mutasi_bca_v1/parse_mutasi_bca_v1.exe_extracted/parse_mutasi_bca_v1.pyc",
    "bni": "extracted/parse_mutasi_bni_v1/parse_mutasi_bni_v1.exe_extracted/parse_mutasi_bni_v1.pyc",
    "bri": "extracted/parse_mutasi_bri_v1/parse_mutasi_bri_v1.exe_extracted/parse_mutasi_bri_v1.pyc",
    "mandiri": "extracted/parse_mutasi_mandiri_v1/parse_mutasi_mandiri_v1.exe_extracted/parse_mutasi_mandiri_v1.pyc",
    "kopra": "extracted/parse_mutasi_mandiri_v3.2/parse_mutasi_mandiri_v3.2.exe_extracted/parse_mutasi_mandiri_v3.pyc",
}
root, bank, out, folder = Path(sys.argv[1]), sys.argv[2], sys.argv[3], Path(sys.argv[4])
with open(root / PYC[bank], "rb") as f:
    code = marshal.loads(f.read()[16:])
mod = types.ModuleType("orig_" + bank)
exec(code, mod.__dict__)
found = [p for p in folder.rglob("*") if p.is_file() and p.name.lower().endswith(".pdf")]
found.sort(key=lambda p: PureWindowsPath(str(p.relative_to(folder))))
rows = []
for p in found:
    print("baca", p.relative_to(folder))
    try:
        rows.extend(mod.parse_pdf(p))
    except Exception as e:
        print("[!] Gagal memproses %s: %s" % (p.name, e), file=sys.stderr)
mod.write_xlsx(rows, Path(out))
print(len(rows))
