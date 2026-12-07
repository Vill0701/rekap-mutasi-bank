# PDF rekening koran TIRUAN (data acak) yang meniru struktur yang diharapkan tiap parser exe.
# Tujuannya bukan meniru tampilan bank, tetapi memicu jalur kode yang sama pada parser.
import random, sys, os
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
W, H = A4

KET = ["TRSF E-BANKING DB", "TRSF E-BANKING CR", "SETORAN TUNAI", "BIAYA ADM", "KR OTOMATIS LLG-ANTAR BANK",
       "TARIKAN ATM", "BUNGA", "PAJAK BUNGA", "DB DEBIT DOMESTIK", "SWITCHING CR", "PEMBAYARAN QRIS"]
EXTRA = ["PT MAJU JAYA ABADI", "INV/2024/0012", "BERITA: GAJI KARYAWAN", "REF 99812331", "CV SUMBER REJEKI",
         "TOKO BANGUNAN SINAR", "0123456789 BUDI SANTOSO"]


def money(v):
    return "{:,.2f}".format(v)


def money_id(v):
    s = "{:,.2f}".format(v)
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def txs(rnd, n, start=5_000_000.0):
    saldo = start
    out = []
    for i in range(n):
        db = rnd.random() < 0.55
        amt = round(rnd.choice([rnd.uniform(1_000, 50_000), rnd.uniform(50_000, 25_000_000)]), 2)
        if rnd.random() < 0.05:
            amt = 0.0
        saldo = saldo - amt if db else saldo + amt
        lines = [rnd.choice(KET)]
        for _ in range(rnd.choice([0, 0, 1, 1, 2, 3])):
            lines.append(rnd.choice(EXTRA))
        out.append(dict(day=1 + (i * 28) // max(n, 1), db=db, amt=amt, saldo=saldo, lines=lines))
    return out


# ---------------------------------------------------------------- BCA
def gen_bca(path, seed, n):
    rnd = random.Random(seed)
    c = canvas.Canvas(path, pagesize=A4)
    data = txs(rnd, n)
    cols = [30, 80, 300, 345, 470, 565]  # x: tanggal | keterangan | cbg | mutasi | saldo
    per_page = rnd.choice([18, 22, 26])
    pages = [data[i:i + per_page] for i in range(0, len(data), per_page)] or [[]]
    for pi, chunk in enumerate(pages):
        c.setFont("Helvetica-Bold", 12)
        c.drawString(30, H - 40, "REKENING TAHAPAN")
        c.setFont("Helvetica", 8)
        c.roundRect(30, H - 120, 260, 65, 6)
        c.drawString(38, H - 70, "NO. REKENING : 1234567890")
        c.drawString(38, H - 82, "HALAMAN : %d / %d" % (pi + 1, len(pages)))
        c.drawString(38, H - 94, "PERIODE : FEBRUARI 2024")
        c.roundRect(300, H - 120, 265, 65, 6)
        c.drawString(308, H - 70, "MATA UANG : IDR")
        # header tabel: kotak membulat + garis vertikal pemisah kolom
        top = H - 150
        c.roundRect(cols[0], top - 18, cols[-1] - cols[0], 18, 5)
        for x in cols[1:5]:
            c.line(x, top - 18, x, top)
        c.setFont("Helvetica-Bold", 8)
        for x, t in zip(cols[:5], ["TANGGAL", "KETERANGAN", "CBG", "MUTASI", "SALDO"]):
            c.drawString(x + 4, top - 12, t)
        c.setFont("Helvetica", 7.5)
        y = top - 32
        if pi == 0:
            c.drawString(cols[0] + 4, y, "01/02")
            c.drawString(cols[1] + 4, y, "SALDO AWAL")
            c.drawRightString(cols[5] - 4, y, money(5_000_000))
            y -= 12
        for t in chunk:
            c.drawString(cols[0] + 4, y, "%02d/02" % t["day"])
            c.drawString(cols[1] + 4, y, t["lines"][0])
            if rnd.random() < 0.5:
                c.drawString(cols[2] + 4, y, "%04d" % rnd.randint(0, 9999))
            mut = money(t["amt"]) + (" DB" if t["db"] else "")
            c.drawRightString(cols[4] - 4, y, mut)
            c.drawRightString(cols[5] - 4, y, money(t["saldo"]))
            y -= 12
            for extra in t["lines"][1:]:
                c.drawString(cols[1] + 4, y, extra)
                y -= 12
        if pi == len(pages) - 1:
            y -= 10
            for lbl, v in [("SALDO AWAL", 5_000_000), ("MUTASI CR", 123), ("MUTASI DB", 456), ("SALDO AKHIR", 789)]:
                c.drawString(cols[1] + 4, y, "%s : %s" % (lbl, money(v)))
                y -= 12
        c.setFont("Helvetica", 7)
        c.drawString(30, 30, "Bersambung ke Halaman berikut" if pi < len(pages) - 1 else "Akhir halaman")
        c.showPage()
    c.save()


# ---------------------------------------------------------------- BNI
def gen_bni(path, seed, n):
    rnd = random.Random(seed)
    c = canvas.Canvas(path, pagesize=A4)
    data = txs(rnd, n)
    cols = [25, 85, 140, 175, 215, 380, 460, 485, 570]
    heads = ["Posting Date", "Effective Date", "Branch", "Journal", "Transaction Description", "Amount", "DB/CR", "Balance"]
    rows = []
    for t in data:
        date = "%02d/02/2024" % t["day"]
        time = "%02d.%02d.%02d" % (rnd.randint(0, 23), rnd.randint(0, 59), rnd.randint(0, 59))
        rows.append([date + " " + time, date, "0001", str(rnd.randint(100000, 999999)), t["lines"],
                     money(t["amt"]), "D" if t["db"] else "K", money(t["saldo"])])
    per_page = rnd.choice([14, 18])
    pages = [rows[i:i + per_page] for i in range(0, len(rows), per_page)] or [[]]
    for pi, chunk in enumerate(pages):
        c.setFont("Helvetica-Bold", 11)
        c.rect(25, H - 70, 545, 40)
        c.drawString(32, H - 55, "LAPORAN MUTASI REKENING")
        c.setFont("Helvetica", 7)
        y = H - 100
        hh = 16
        for i, t in enumerate(heads):
            c.rect(cols[i], y - hh, cols[i + 1] - cols[i], hh)
            c.drawString(cols[i] + 2, y - 11, t[:14])
        y -= hh
        for r in chunk:
            nlines = max(1, len(r[4]))
            rh = 10 * nlines + 4
            for i in range(8):
                c.rect(cols[i], y - rh, cols[i + 1] - cols[i], rh)
            # posting date: tanggal + jam pada satu baris
            y_text = y - 9
            c.setFont("Helvetica", 5.5)
            c.drawString(cols[0] + 1, y_text, r[0])
            c.setFont("Helvetica", 7)
            c.drawString(cols[1] + 2, y_text, r[1])
            c.drawString(cols[2] + 2, y_text, r[2])
            c.drawString(cols[3] + 2, y_text, r[3])
            for k, line in enumerate(r[4]):
                c.drawString(cols[4] + 2, y_text - 10 * k, line)
            c.drawRightString(cols[6] - 2, y_text, r[5])
            c.drawString(cols[6] + 6, y_text, r[6])
            c.drawRightString(cols[8] - 2, y_text, r[7])
            y -= rh
        c.showPage()
    c.save()


# ---------------------------------------------------------------- BRI
def gen_bri(path, seed, n):
    rnd = random.Random(seed)
    c = canvas.Canvas(path, pagesize=A4)
    data = txs(rnd, n)
    cols = [25, 105, 300, 350, 425, 500, 570]
    heads = ["Tanggal Transaksi", "Uraian Transaksi", "Teller", "Debet", "Kredit", "Saldo"]
    per_page = rnd.choice([16, 20])
    pages = [data[i:i + per_page] for i in range(0, len(data), per_page)] or [[]]
    for pi, chunk in enumerate(pages):
        c.setFont("Helvetica-Bold", 11)
        c.drawString(25, H - 40, "LAPORAN TRANSAKSI FINANSIAL")
        c.setFont("Helvetica", 7)
        y = H - 80
        c.setFillGray(0.85)
        for i in range(6):
            c.rect(cols[i], y - 16, cols[i + 1] - cols[i], 16, fill=1, stroke=0)
        c.setFillGray(0)
        for i, t in enumerate(heads):
            c.drawString(cols[i] + 2, y - 11, t)
        y -= 16
        for t in chunk:
            nl = max(1, len(t["lines"]))
            rh = 10 * nl + 4
            yt = y - 9
            c.drawString(cols[0] + 2, yt, "%02d/02/24" % t["day"])
            c.drawString(cols[0] + 2, yt - 10, "%02d:%02d:%02d" % (rnd.randint(0, 23), rnd.randint(0, 59), rnd.randint(0, 59)))
            for k, line in enumerate(t["lines"]):
                c.drawString(cols[1] + 2, yt - 10 * k, line)
            c.drawString(cols[2] + 2, yt, "%07d" % rnd.randint(0, 9999999))
            c.drawRightString(cols[4] - 2, yt, money(t["amt"]) if t["db"] else "0.00")
            c.drawRightString(cols[5] - 2, yt, "0.00" if t["db"] else money(t["amt"]))
            c.drawRightString(cols[6] - 2, yt, money(t["saldo"]))
            rh = max(rh, 24)
            y -= rh
            c.line(cols[0], y, cols[6], y)
        if pi == len(pages) - 1 or rnd.random() < 0.5:
            c.rect(25, 40, 545, 40)
            c.drawString(30, 65, "Saldo Awal  Total Transaksi Debet  Total Transaksi Kredit  Saldo Akhir")
        c.showPage()
    c.save()


# ---------------------------------------------------------------- Mandiri v1
def gen_mandiri(path, seed, n):
    rnd = random.Random(seed)
    c = canvas.Canvas(path, pagesize=A4)
    data = txs(rnd, n)
    cols = [25, 95, 300, 390, 480, 570]
    heads = ["Posting Date", "Remark", "Debit", "Credit", "Balance"]
    per_page = rnd.choice([15, 19])
    pages = [data[i:i + per_page] for i in range(0, len(data), per_page)] or [[]]
    for pi, chunk in enumerate(pages):
        c.setFont("Helvetica-Bold", 11)
        c.drawString(25, H - 40, "Account Statement")
        c.setFont("Helvetica", 7)
        y = H - 70
        rows = [(heads, 16)] if pi == 0 or rnd.random() < 0.5 else []
        for t in chunk:
            remark = t["lines"]
            r = ["%02d/02/2024 %02d:%02d" % (t["day"], rnd.randint(0, 23), rnd.randint(0, 59)), remark,
                 money(t["amt"]) if t["db"] else "0.00", "0.00" if t["db"] else money(t["amt"]), money(t["saldo"])]
            rows.append((r, 10 * max(1, len(remark)) + 4))
            if rnd.random() < 0.08:
                rows.append((["", ["(lanjutan keterangan)"], "", "", ""], 14))
        for r, rh in rows:
            for i in range(5):
                c.line(cols[i], y, cols[i], y - rh)
            c.line(cols[5], y, cols[5], y - rh)
            c.line(cols[0], y, cols[5], y)
            c.line(cols[0], y - rh, cols[5], y - rh)
            yt = y - 9
            for i, v in enumerate(r):
                if isinstance(v, list):
                    for k, line in enumerate(v):
                        c.drawString(cols[i] + 2, yt - 10 * k, line)
                elif i >= 2 and v:
                    c.drawRightString(cols[i + 1] - 2, yt, v)
                else:
                    c.drawString(cols[i] + 2, yt, v)
            y -= rh
        c.showPage()
    c.save()


# ---------------------------------------------------------------- Mandiri Kopra (v3.2)
def gen_kopra(path, seed, n):
    rnd = random.Random(seed)
    c = canvas.Canvas(path, pagesize=A4)
    data = txs(rnd, n)
    per_page = rnd.choice([14, 16])
    pages = [data[i:i + per_page] for i in range(0, len(data), per_page)] or [[]]
    carry = None
    for pi, chunk in enumerate(pages):
        c.setFont("Helvetica-Bold", 10)
        c.setFillGray(0.9)
        c.rect(20, H - 60, 555, 35, fill=1, stroke=0)
        c.setFillGray(0)
        c.drawString(26, H - 45, "Account Statement - Kopra by Mandiri")
        c.setFont("Helvetica", 7)
        y = H - 75
        if pi > 0 and carry:
            c.drawString(112, y - 8, carry)
            y -= 20
        # header tabel (rect paling bawah menurut 'top')
        c.setFillGray(0.85)
        c.rect(20, y - 18, 555, 18, fill=1, stroke=0)
        c.setFillGray(0)
        for x, t in [(26, "Posting Date"), (112, "Remark"), (312, "Debit"), (392, "Credit"), (482, "Balance")]:
            c.drawString(x, y - 12, t)
        y -= 30
        carry = None
        for t in chunk:
            c.drawString(26, y, "%02d/02/2024" % t["day"])
            c.drawString(26, y - 9, "%02d:%02d:%02d" % (rnd.randint(0, 23), rnd.randint(0, 59), rnd.randint(0, 59)))
            for k, line in enumerate(t["lines"][:2]):
                c.drawString(112, y - 9 * k, ("Remark " if k == 0 and rnd.random() < 0.3 else "") + line[:30])
            c.drawRightString(386, y, money(t["amt"]) if t["db"] else "0.00")
            c.drawRightString(476, y, "0.00" if t["db"] else money(t["amt"]))
            c.drawRightString(568, y, money(t["saldo"]))
            y -= 42
        if pi < len(pages) - 1 and rnd.random() < 0.6:
            carry = "LANJUTAN REMARK %d" % pi
        c.setFont("Helvetica", 6)
        c.drawString(26, 30, "Halaman %d dari %d" % (pi + 1, len(pages)))
        c.showPage()
    c.save()


GENS = dict(bca=gen_bca, bni=gen_bni, bri=gen_bri, mandiri=gen_mandiri, kopra=gen_kopra)
for bank, fn in GENS.items():
    for k, n in enumerate([5, 37, 64]):
        fn(os.path.join(OUT, "%s_%d.pdf" % (bank, k + 1)), seed=100 * k + len(bank), n=n)
print("ok")
