# Rekap Mutasi Bank → Excel

Satu halaman web (**satu file HTML**) untuk mengubah PDF mutasi / rekening koran **BCA, BNI, BRI, Mandiri,
Mandiri Kopra** dan **UOB** menjadi Excel. Halaman ini menggantikan:

| Bank | Program lama | Hasil Excel |
|---|---|---|
| BCA | `parse_mutasi_bca_v1.exe` | `Hasil Rekap.xlsx`, sheet *Mutasi BCA* |
| BNI | `parse_mutasi_bni_v1.exe` | `Hasil Rekap.xlsx`, sheet *Mutasi BNI* |
| BRI | `parse_mutasi_bri_v1.exe` | `Hasil Rekap.xlsx`, sheet *Mutasi BRI* |
| Mandiri | `parse_mutasi_mandiri_v1.exe` | `Hasil Rekap.xlsx`, sheet *Mutasi Mandiri* |
| Mandiri Kopra | `parse_mutasi_mandiri_v3.2.exe` | `Hasil Rekap.xlsx`, sheet *Mutasi Mandiri Kopra* |
| UOB | Converter Rekening Koran UOB (web) | `Rekening Koran UOB.xlsx` (Ringkasan + sheet per PDF) |

## Pemakaian (tanpa instalasi)

1. Buka **`dist/Rekap Mutasi Bank.html`** dengan klik dua kali (Chrome / Edge / Firefox).
2. **Pilih bank.**
3. **Masukkan PDF**: *Pilih file PDF*, *Pilih folder* (subfolder ikut dibaca, seperti exe), atau tarik & lepas.
   Tiap PDF langsung dibaca dan diberi status **OK** / **Perlu dicek** / **Gagal** / **Terkunci**.
4. Klik **Unduh Excel**. Di Chrome/Edge ada juga **Simpan ke folder…** untuk memilih folder tujuan.

Cukup bagikan satu file `.html` itu. Tidak perlu Python, tidak perlu internet, dan PDF **tidak di-upload** ke mana
pun: semua proses berjalan di browser komputer pengguna.

## Hasil sama dengan exe

- Cara exe membaca PDF (pdfplumber 0.11.5 / pdfminer.six 20231228) diterjemahkan ke JavaScript, termasuk cara
  pdfminer membaca teks, ukuran huruf, garis, dan tabel. Jadi baris yang terbaca juga sama.
- Isi Excel sama: nama sheet, judul kolom, nilai (disimpan sebagai teks seperti exe), lebar kolom, dan urutan
  file (seperti `sorted(folder.rglob("*.pdf"))` di Windows).
- PDF yang membuat exe error (dan dilewati exe) ditandai **Gagal** di sini dan juga tidak masuk Excel.
- Bagian UOB memakai parser & penulis Excel dari Converter Rekening Koran UOB tanpa perubahan.

Tambahan yang tidak mengubah isi Excel bawaan:

- **Cek saldo** di layar (saldo sebelumnya ± mutasi = saldo) untuk menandai baris yang perlu dicek.
- Opsi **Simpan nominal sebagai angka** (bawaan mati, seperti exe yang menyimpan teks).
- **PDF berpassword**: password bisa diisi di kartu file. Password hanya dipakai di halaman itu dan tidak disimpan.
- Saran bank bila PDF tampaknya dari bank lain.

Catatan: pemetaan kolom Mandiri v1 (Mutasi DB / Mutasi CR) disalin apa adanya dari exe.

## Pengembangan

Butuh [Node.js](https://nodejs.org) (hanya untuk developer).

```
npm install
npm run build      → dist/Rekap Mutasi Bank.html
```

- `src/pdfplumber.js`: tiruan pdfplumber/pdfminer di atas pdf.js (chars, lines, rects, curves, crop,
  extract_tables, extract_text)
- `worker-patch.js`: patch worker pdf.js agar teks, lebar huruf, dan tokenizer sama persis dengan pdfminer.
  **Jangan upgrade `pdfjs-dist`**: patch ini bergantung pada teks sumber versi 3.11.174.
- `src/banks.js`: parser 5 bank (port dari exe), `src/rekap.js`: Excel + cek saldo
- `src/uob/`: parser & Excel UOB, `src/app.js` + `src/index.html`: tampilan
- `build.js`: menggabungkan semuanya (termasuk library) menjadi satu file HTML

### Pengujian

- `test/diff-pdf.js <pdf…>`: bandingkan objek pdfplumber Python vs port JS.
- `test/diff-bank.js <bank> <pdf…>`: bandingkan baris hasil exe asli vs JS. Butuh Python 3.8 dengan
  pdfplumber 0.11.5 (`PY38=/path/python3.8`) dan isi exe yang sudah diekstrak dengan pyinstxtractor-ng
  (`EXE_DIR=folder`, susunan foldernya ada di `test/py/run_orig.py`).
- `test/ui-test.js`, `test/browser/*.js`: uji di browser (Playwright): 5 bank, folder, tarik & lepas, password,
  UOB (dibandingkan dengan aplikasi UOB asli), PDF besar, dan pengecekan tanpa jaringan.
- `test/py/`: pembuat PDF contoh (data acak/tiruan), pembuat Excel referensi dari exe, dan pembanding Excel.
