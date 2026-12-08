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

Buka versi online **https://vill0701.github.io/rekap-mutasi-bank/**, atau klik dua kali file
**`dist/Rekap Mutasi Bank.html`** (Chrome / Edge / Firefox). Isi keduanya sama.

1. **Pilih bank.**
2. **Masukkan PDF**: *Pilih file PDF*, *Pilih folder* (subfolder ikut dibaca, seperti exe), atau tarik & lepas.
   Tiap PDF langsung dibaca dan diberi status **OK** / **Perlu dicek** / **Gagal** / **Terkunci**.
3. Klik **Unduh Excel**. Di Chrome/Edge ada juga **Simpan ke folder…** untuk memilih folder tujuan.

Baik versi online maupun file HTML, PDF **tidak di-upload** ke mana pun: semua proses berjalan di browser komputer
pengguna. Halaman online hanya diunduh sekali saat dibuka. File `.html` bisa dipakai tanpa internet dan cukup
dibagikan satu file itu. Tidak perlu Python.

## Hasil sama dengan exe, nominal berupa angka

- Cara exe membaca PDF (pdfplumber 0.11.5 / pdfminer.six 20231228) diterjemahkan ke JavaScript, termasuk cara
  pdfminer membaca teks, ukuran huruf, garis, dan tabel. Jadi baris yang terbaca juga sama.
- Susunan Excel sama: nama sheet, judul kolom, isi kolom, lebar kolom, dan urutan file
  (seperti `sorted(folder.rglob("*.pdf"))` di Windows).
- Bedanya dengan exe: **Mutasi DB, Mutasi CR dan Saldo ditulis sebagai angka**, seperti Excel UOB, jadi bisa
  langsung dijumlah. Exe menyimpannya sebagai teks. Format angkanya sama dengan UOB: `#,##0`, atau `#,##0.00` bila
  ada nominal yang bersen. Excel menampilkannya sesuai pengaturan angka di komputer (mis. 1.234.567,89).
  Nominal 1,234.56 maupun 1.234,56, tanda minus / kurung, dan awalan Rp / IDR terbaca. "-" dianggap kosong.
  Nominal yang tidak bisa dibaca sebagai angka tetap teks dan file-nya ditandai **Perlu dicek**.
- PDF yang membuat exe error (dan dilewati exe) ditandai **Gagal** di sini dan juga tidak masuk Excel.
- Bagian UOB memakai parser & penulis Excel dari Converter Rekening Koran UOB tanpa perubahan.

Tambahan lain:

- **Cek saldo** di layar (saldo sebelumnya ± mutasi = saldo) untuk menandai baris yang perlu dicek.
- **PDF berpassword**: password bisa diisi di kartu file. Password hanya dipakai di halaman itu dan tidak disimpan.
- Saran bank bila PDF tampaknya dari bank lain.

Catatan: pemetaan kolom Mandiri v1 (Mutasi DB / Mutasi CR) disalin apa adanya dari exe.

## Pengembangan

Butuh [Node.js](https://nodejs.org) (hanya untuk developer).

```
npm install
npm run build      → dist/Rekap Mutasi Bank.html  (+ index.html, salinan yang sama)
```

- `src/pdfplumber.js`: tiruan pdfplumber/pdfminer di atas pdf.js (chars, lines, rects, curves, crop,
  extract_tables, extract_text)
- `worker-patch.js`: patch worker pdf.js agar teks, lebar huruf, dan tokenizer sama persis dengan pdfminer.
  **Jangan upgrade `pdfjs-dist`**: patch ini bergantung pada teks sumber versi 3.11.174.
- `src/banks.js`: parser 5 bank (port dari exe), `src/rekap.js`: Excel + cek saldo
- `src/uob/`: parser & Excel UOB, `src/app.js` + `src/index.html`: tampilan
- `build.js`: menggabungkan semuanya (termasuk library) menjadi satu file HTML

Versi online: GitHub Pages menerbitkan isi branch `main` setiap ada push (Settings → Pages → *Deploy from a branch*,
`main`, `/ (root)`). Halaman depannya adalah `index.html` di root, salinan persis `dist/Rekap Mutasi Bank.html`
yang juga ditulis oleh `npm run build`. Jadi setelah mengubah kode, jalankan `npm run build` lalu commit `dist/` dan
`index.html` bersama-sama. `.nojekyll` membuat GitHub Pages menyajikan file apa adanya (tanpa Jekyll).

### Pengujian

- `test/diff-pdf.js <pdf…>`: bandingkan objek pdfplumber Python vs port JS.
- `test/diff-bank.js <bank> <pdf…>`: bandingkan baris hasil exe asli vs JS. Butuh Python 3.8 dengan
  pdfplumber 0.11.5 (`PY38=/path/python3.8`) dan isi exe yang sudah diekstrak dengan pyinstxtractor-ng
  (`EXE_DIR=folder`, susunan foldernya ada di `test/py/run_orig.py`).
- `test/rekap-xlsx.js <bank> <hasil.xlsx> <pdf…>`: buat Excel rekap di Node. Bandingkan dengan Excel buatan exe
  (`test/py/ref_xlsx.py`) memakai `test/py/cmp_xlsx.py <hasil.xlsx> <referensi.xlsx> numeric`. Perintah ini
  memeriksa bahwa setiap angka sama dengan teks nominal di Excel exe, dan bahwa format angkanya benar.
- `test/ui-test.js`, `test/browser/*.js`: uji di browser (Playwright): 5 bank, folder, tarik & lepas, password,
  UOB (dibandingkan dengan aplikasi UOB asli), PDF besar, dan pengecekan tanpa jaringan.
- `test/py/`: pembuat PDF contoh (data acak/tiruan; `gen_id_style.py` untuk nominal gaya 1.234,56), pembuat
  Excel referensi dari exe, dan pembanding Excel.
