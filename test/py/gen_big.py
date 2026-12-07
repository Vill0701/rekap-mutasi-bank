# PDF besar (banyak halaman) per bank untuk uji kecepatan.
import sys, runpy, os
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
sys.argv = ["gen_banks.py", os.path.join(out, "_kecil")]
g = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "gen_banks.py"), run_name="gen")
for bank in ["bca", "bni", "bri", "mandiri", "kopra"]:
    g["gen_" + bank](os.path.join(out, "%s_besar.pdf" % bank), seed=77, n=1500)
print("ok")
