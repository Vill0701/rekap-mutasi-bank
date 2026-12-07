/* Excel hasil rekap untuk BCA/BNI/BRI/Mandiri/Mandiri Kopra (susunan sama dengan exe; nominal ditulis
 * sebagai angka seperti Excel UOB) + cek kesinambungan saldo (hanya ditampilkan di layar). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Rekap = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const AMOUNT_COLS = ["Mutasi DB", "Mutasi CR", "Saldo"];

  // ---------------------------------------------------------------------------------------
  // Angka: "1,234,567.89" (gaya US) atau "1.234.567,89" (gaya Indonesia)
  // ---------------------------------------------------------------------------------------

  const RE_US = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
  const RE_ID = /^(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;

  // Lepas tanda negatif ("-1.000", "(1.000)", "1.000-") dan awalan mata uang ("Rp", "Rp.", "IDR").
  function splitSign(text) {
    let t = String(text).trim();
    let neg = false;
    for (let step = 0; step < 4; step++) {
      const before = t;
      if (/^\(.*\)$/.test(t)) {
        neg = !neg;
        t = t.slice(1, -1).trim();
      }
      if (/^[-+]/.test(t)) {
        neg = neg !== (t[0] === "-");
        t = t.slice(1).trim();
      } else if (t.length > 1 && /-$/.test(t)) {
        neg = !neg;
        t = t.slice(0, -1).trim();
      }
      t = t.replace(/^(?:rp\.?|idr)\s*/i, "");
      if (t === before) {
        break;
      }
    }
    return { neg, t };
  }

  // Tentukan gaya angka dari sekumpulan teks nominal (satu file PDF).
  function detectStyle(texts) {
    let us = 0;
    let id = 0;
    for (const raw of texts) {
      if (typeof raw !== "string" || !raw.trim()) {
        continue;
      }
      const { t } = splitSign(raw);
      if (/\.\d{2}$/.test(t) || /,\d{3}(\.|$)/.test(t)) {
        us++;
      }
      if (/,\d{2}$/.test(t) || /\.\d{3}(,|$)/.test(t)) {
        id++;
      }
    }
    return id > us ? "id" : "us";
  }

  // Teks -> angka (atau null bila bukan nominal).
  function parseAmount(text, style) {
    if (typeof text !== "string") {
      return null;
    }
    const { neg, t } = splitSign(text);
    if (!t) {
      return null;
    }
    // Pakai gaya angka file ini; bila teks hanya cocok dengan gaya lain (mis. "0.00" di file bergaya
    // 1.234,56), baca dengan gaya lain itu.
    const asId = style === "id" ? RE_ID.test(t) || !RE_US.test(t) : !RE_US.test(t) && RE_ID.test(t);
    let s;
    if (asId) {
      if (!RE_ID.test(t)) {
        return null;
      }
      s = t.replace(/\./g, "").replace(",", ".");
    } else {
      if (!RE_US.test(t)) {
        return null;
      }
      s = t.replace(/,/g, "");
    }
    const v = Number(s);
    if (!Number.isFinite(v)) {
      return null;
    }
    return neg ? -v : v;
  }

  const toCents = v => Math.round(v * 100);

  // Isi sel nominal untuk Excel: kosong, angka, atau (bila tidak bisa dibaca sebagai angka) teks apa adanya.
  // "-" saja berarti tidak ada nominal.
  function amountCell(v, style) {
    if (v === null || v === undefined) {
      return { kind: "empty" };
    }
    const raw = String(v);
    const t = raw.trim();
    if (!t || /^[-\u2013\u2014]$/.test(t)) {
      return { kind: "empty" };
    }
    const n = parseAmount(t, style);
    return n === null ? { kind: "text", text: raw } : { kind: "number", value: n };
  }

  // Nominal (teks berisi angka) yang tidak bisa dijadikan angka -> tetap teks di Excel, ditampilkan sebagai
  // peringatan. Teks tanpa angka sama sekali (mis. baris judul "Debit" / "Balance" yang juga ikut di exe)
  // memang bukan nominal, jadi tidak diperingatkan.
  function nonNumericAmounts(rows) {
    const style = fileStyle(rows);
    const out = [];
    rows.forEach((r, i) => {
      for (const c of AMOUNT_COLS) {
        if (c in r && amountCell(r[c], style).kind === "text" && /\d/.test(String(r[c]))) {
          out.push({ row: i, col: c, text: String(r[c]) });
        }
      }
    });
    return out;
  }

  function fileStyle(rows) {
    const texts = [];
    for (const r of rows) {
      for (const c of AMOUNT_COLS) {
        texts.push(r[c]);
      }
    }
    return detectStyle(texts);
  }

  // ---------------------------------------------------------------------------------------
  // Cek saldo: saldo sebelumnya + kredit - debit = saldo (per file PDF)
  // ---------------------------------------------------------------------------------------

  function checkSaldo(rows) {
    const style = fileStyle(rows);
    const items = rows.map(r => {
      const db = parseAmount(r["Mutasi DB"], style);
      const cr = parseAmount(r["Mutasi CR"], style);
      const saldo = parseAmount(r["Saldo"], style);
      return {
        db: db === null ? 0 : toCents(db),
        cr: cr === null ? 0 : toCents(cr),
        saldo: saldo === null ? null : toCents(saldo),
      };
    });
    const run = (order, sign) => {
      let running = null;
      let checked = 0;
      const bad = [];
      for (const i of order) {
        const it = items[i];
        if (running !== null) {
          running += sign * (it.cr - it.db);
        }
        if (it.saldo !== null) {
          if (running !== null) {
            checked++;
            if (running !== it.saldo) {
              bad.push(i);
            }
          }
          running = it.saldo;
        }
      }
      return { checked, bad };
    };
    const asc = items.map((_, i) => i);
    const desc = asc.slice().reverse();
    const variants = [
      { descending: false, swapped: false, ...run(asc, 1) },
      { descending: true, swapped: false, ...run(desc, 1) },
      { descending: false, swapped: true, ...run(asc, -1) },
      { descending: true, swapped: true, ...run(desc, -1) },
    ];
    let best = variants[0];
    for (const v of variants.slice(1)) {
      if (v.checked - v.bad.length > best.checked - best.bad.length) {
        best = v;
      }
    }
    return {
      style,
      checked: best.checked,
      ok: best.checked - best.bad.length,
      bad: best.bad.sort((a, b) => a - b),
      descending: best.descending,
      swapped: best.swapped,
    };
  }

  function totals(rows) {
    const style = fileStyle(rows);
    let db = 0;
    let cr = 0;
    for (const r of rows) {
      const d = parseAmount(r["Mutasi DB"], style);
      const c = parseAmount(r["Mutasi CR"], style);
      db += d === null ? 0 : toCents(d);
      cr += c === null ? 0 : toCents(c);
    }
    return { db: db / 100, cr: cr / 100, style };
  }

  // ---------------------------------------------------------------------------------------
  // Excel (susunan sama dengan write_xlsx() di exe: 1 sheet, baris judul, lebar kolom;
  // bedanya nominal ditulis sebagai angka, dengan format angka seperti Excel UOB)
  // ---------------------------------------------------------------------------------------

  const NUM_FMT = "#,##0;-#,##0;0"; // tanpa desimal (semua nominal bulat), sama dengan UOB untuk IDR
  const NUM_FMT_DEC = "#,##0.00;-#,##0.00;0.00";

  // openpyxl menolak karakter kontrol ini (IllegalCharacterError); di sini dibuang saja.
  const RE_ILLEGAL = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;

  function cellText(v) {
    return String(v).replace(RE_ILLEGAL, "");
  }

  function pyLen(s) {
    return [...s].length;
  }

  /**
   * @param ExcelJS  library ExcelJS
   * @param bank     konfigurasi bank (sheet, headers)
   * @param groups   [{rows}] per file PDF, urut seperti exe
   * @param opts     {numeric: false} = nominal teks persis seperti exe (dipakai untuk uji); bawaan: angka
   */
  async function buildExcel(ExcelJS, bank, groups, opts = {}) {
    const numeric = opts.numeric !== false;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(bank.sheet);
    ws.addRow(bank.headers);
    const amountIdx = new Set(AMOUNT_COLS.map(h => bank.headers.indexOf(h)).filter(i => i >= 0));
    const numberCells = [];
    let decimals = false;
    for (const g of groups) {
      const style = numeric ? fileStyle(g.rows) : null;
      for (const r of g.rows) {
        const values = bank.headers.map((h, i) => {
          const v = r[h];
          if (numeric && amountIdx.has(i)) {
            const c = amountCell(v, style);
            if (c.kind === "number") {
              decimals = decimals || toCents(c.value) % 100 !== 0;
              return c.value;
            }
            return c.kind === "empty" ? null : cellText(c.text);
          }
          return v === null || v === undefined ? null : cellText(v);
        });
        const row = ws.addRow(values);
        for (const i of amountIdx) {
          const cell = row.getCell(i + 1);
          if (typeof cell.value === "number") {
            numberCells.push(cell);
          }
        }
      }
    }
    // Format angka seperti Excel UOB: tanpa desimal bila semua nominal bulat, selain itu 2 desimal.
    const fmt = decimals ? NUM_FMT_DEC : NUM_FMT;
    for (const cell of numberCells) {
      cell.numFmt = fmt;
    }
    // Lebar kolom: min(70, max(12, panjang teks terpanjang + 2)) — sama seperti exe.
    bank.headers.forEach((h, i) => {
      let maxLen = pyLen(h);
      for (const g of groups) {
        for (const r of g.rows) {
          const v = r[h];
          maxLen = Math.max(maxLen, v ? pyLen(String(v)) : 0);
        }
      }
      ws.getColumn(i + 1).width = Math.min(70, Math.max(12, maxLen + 2));
    });
    return wb.xlsx.writeBuffer();
  }

  return { buildExcel, checkSaldo, totals, parseAmount, amountCell, nonNumericAmounts, detectStyle, AMOUNT_COLS };
});
