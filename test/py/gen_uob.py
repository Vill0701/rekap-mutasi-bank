# PDF "Account Activities" UOB TIRUAN (data acak) yang memicu jalur kode parser UOB:
# label di atas nilai, header tabel satu baris, keterangan multi-baris (isi sel rata tengah vertikal),
# tabel multi-halaman (halaman lanjutan dengan/tanpa header kolom), total di akhir, footer "Date of Export".
import random, sys, os
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, landscape

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
W, H = landscape(A4)

DESC = ["TRANSFER KE PT MAJU JAYA ABADI", "INCOMING TRANSFER CV SUMBER REJEKI", "BIAYA ADMINISTRASI",
        "BUNGA JASA GIRO", "PAJAK BUNGA", "PEMBAYARAN INV/2024/0012", "SETORAN TUNAI", "KLIRING MASUK"]
EXTRA = ["REF 99812331", "BERITA: GAJI KARYAWAN", "0123456789 BUDI SANTOSO", "TOKO BANGUNAN SINAR"]

X_STMT, X_TRX, X_DESC = 40, 110, 235
R_DEP, R_WD, R_BAL = 600, 700, 800


def money(v):
    return "{:,.2f}".format(v)


def header_cols(c, y):
    c.setFont("Helvetica-Bold", 8)
    c.drawString(X_STMT, y, "Statement Date")
    c.drawString(X_TRX, y, "Transaction Date")
    c.drawString(X_DESC, y, "Description")
    c.drawRightString(R_DEP, y, "Deposit(IDR)")
    c.drawRightString(R_WD, y, "Withdrawal(IDR)")
    c.drawRightString(R_BAL, y, "Balance(IDR)")
    c.line(X_STMT, y - 5, R_BAL, y - 5)
    return y - 5


def gen(path, seed, n, newest_first, repeat_header):
    rnd = random.Random(seed)
    saldo = 2_500_000_000.0
    txs = []
    for i in range(n):
        dep = rnd.random() < 0.45
        amt = round(rnd.uniform(10_000, 30_000_000), 2)
        if rnd.random() < 0.1:
            amt = float(rnd.randint(1, 900) * 1000)  # tanpa sen
        saldo = saldo + amt if dep else saldo - amt
        day = 1 + (i * 27) // max(n, 1)
        lines = [rnd.choice(DESC)] + [rnd.choice(EXTRA) for _ in range(rnd.choice([0, 0, 1, 2]))]
        ampm = rnd.choice(["AM", "PM"])
        txs.append(dict(stmt="%02d/02/2024" % day,
                        trx="%02d/02/2024 %02d:%02d:%02d %s" % (day, rnd.randint(1, 12), rnd.randint(0, 59),
                                                               rnd.randint(0, 59), ampm),
                        lines=lines, dep=amt if dep else 0.0, wd=0.0 if dep else amt, bal=saldo))
    tot_dep = sum(t["dep"] for t in txs)
    tot_wd = sum(t["wd"] for t in txs)
    rows = list(reversed(txs)) if newest_first else txs

    c = canvas.Canvas(path, pagesize=(W, H))
    page = 1
    c.setFont("Helvetica-Bold", 14)
    c.drawString(40, H - 40, "Account Activities")
    c.setFont("Helvetica-Bold", 9)
    for x, lbl in [(40, "Company"), (300, "Account Type"), (500, "Account Branch")]:
        c.drawString(x, H - 70, lbl)
    c.setFont("Helvetica", 9)
    for x, val in [(40, "PT CONTOH SEJAHTERA"), (300, "Current Account"), (500, "Jakarta Thamrin")]:
        c.drawString(x, H - 84, val)
    c.setFont("Helvetica-Bold", 9)
    for x, lbl in [(40, "Account"), (300, "Account Currency"), (500, "Available Balance"), (650, "Ledger Balance")]:
        c.drawString(x, H - 105, lbl)
    c.setFont("Helvetica", 9)
    for x, val in [(40, "1234567890 PT CONTOH SEJAHTERA IDR"), (300, "IDR"), (500, "IDR " + money(saldo + 1_000)),
                   (650, "IDR " + money(saldo))]:
        c.drawString(x, H - 119, val)
    c.drawString(40, H - 140, "Statement Period: 01/02/2024 - 29/02/2024")
    c.drawString(400, H - 140, "Total %d records" % n)
    y = header_cols(c, H - 165)

    def footer():
        c.setFont("Helvetica", 7)
        c.drawString(40, 25, "Date of Export: 05/03/2024 10:15:00")
        c.drawRightString(R_BAL, 25, "Page %d" % page)

    for t in rows:
        nl = len(t["lines"])
        h = 6 + 10 * nl
        if y - h < 60:
            footer()
            c.showPage()
            page += 1
            c.setFont("Helvetica-Bold", 14)
            c.drawString(40, H - 40, "Account Activities")
            y = header_cols(c, H - 70) if repeat_header else H - 55
        mid = y - h / 2  # isi sel rata tengah vertikal
        c.setFont("Helvetica", 8)
        base = mid - 3
        c.drawString(X_STMT, base, t["stmt"])
        c.drawString(X_TRX, base, t["trx"])
        top_line = mid + (nl - 1) * 5 - 3
        for k, ln in enumerate(t["lines"]):
            c.drawString(X_DESC, top_line - 10 * k, ln)
        c.drawRightString(R_DEP, base, money(t["dep"]))
        c.drawRightString(R_WD, base, money(t["wd"]))
        c.drawRightString(R_BAL, base, money(t["bal"]))
        y -= h
    y -= 20
    if y < 70:
        footer()
        c.showPage()
        page += 1
        c.setFont("Helvetica-Bold", 14)
        c.drawString(40, H - 40, "Account Activities")
        y = H - 80
    c.setFont("Helvetica-Bold", 9)
    c.drawString(40, y, "Total Deposits(IDR)")
    c.drawString(220, y, "Total Withdrawals(IDR)")
    c.setFont("Helvetica", 9)
    c.drawString(40, y - 13, money(tot_dep))
    c.drawString(220, y - 13, money(tot_wd))
    footer()
    c.save()


gen(os.path.join(OUT, "uob_1.pdf"), 11, 6, False, False)
gen(os.path.join(OUT, "uob_2.pdf"), 22, 45, True, False)
gen(os.path.join(OUT, "uob_3.pdf"), 33, 70, False, True)
print("ok")
