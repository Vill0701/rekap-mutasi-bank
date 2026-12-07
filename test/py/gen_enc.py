# Jalankan skrip generator PDF (gen_banks.py / gen_uob.py) dengan setiap PDF dienkripsi (RC4 128-bit).
# argv: <skrip-generator> <folder-keluaran> <password-buka ("" = hanya proteksi pemilik)>
import sys, runpy, os
from reportlab.pdfgen import canvas
from reportlab.lib import pdfencrypt
script, out, userpw = sys.argv[1], sys.argv[2], sys.argv[3]
Orig = canvas.Canvas
class Enc(Orig):
    def __init__(self, *a, **k):
        k["encrypt"] = pdfencrypt.StandardEncryption(userpw, ownerPassword="pemilik", canPrint=1, canModify=0,
                                                     canCopy=0, canAnnotate=0, strength=128)
        super().__init__(*a, **k)
canvas.Canvas = Enc
sys.argv = [script, out]
runpy.run_path(script, run_name="__main__")
