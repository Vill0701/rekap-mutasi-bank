# Variasi PDF contoh dengan nominal gaya Indonesia (1.234.567,89) untuk tiap bank.
# argv: <folder-keluaran>
import sys, runpy, os
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
sys.argv = ["gen_banks.py", os.path.join(out, "_kecil")]
g = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "gen_banks.py"), run_name="gen")
# run_path mengembalikan SALINAN globals; ganti money() di globals asli yang dipakai fungsi generator.
g["gen_bca"].__globals__["money"] = g["money_id"]
for bank in ["bca", "bni", "bri", "mandiri", "kopra"]:
    g["gen_" + bank](os.path.join(out, "%s_id.pdf" % bank), seed=5, n=37)
print("ok")
