/* Parser rekening koran UOB (export "Account Activities" dari UOB Infinity) ke data terstruktur.
 *
 * Membaca PDF dengan pdf.js. Jalan di browser (window.UOBParser)
 * maupun Node (module.exports) untuk pengujian.
 *
 * Nominal disimpan sebagai BigInt dalam satuan 1/10000 agar penjumlahan & validasi saldo eksak.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UOBParser = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/;
  const AMOUNT_RE = /^-?\(?[\d,]+(\.\d+)?\)?$/;
  const SCALE = 10000n;
  const SCALE_DIGITS = 4;

  class ParseError extends Error {}

  // -------------------------------------------------------------------------
  // Angka & tanggal
  // -------------------------------------------------------------------------

  function parseAmount(text) {
    let t = text.trim().replace(/,/g, "");
    const negative = t.startsWith("-") || (t.startsWith("(") && t.endsWith(")"));
    t = t.replace(/^[-()]+|[-()]+$/g, "");
    if (!t) return 0n;
    const m = /^(\d*)(?:\.(\d*))?$/.exec(t);
    if (!m || (!m[1] && !m[2]) || (m[2] || "").length > SCALE_DIGITS) {
      throw new ParseError(`Angka tidak valid: '${text}'`);
    }
    const value = BigInt(m[1] || "0") * SCALE + BigInt((m[2] || "").padEnd(SCALE_DIGITS, "0"));
    return negative ? -value : value;
  }

  function hasDecimals(v) {
    return v % SCALE !== 0n;
  }

  function amountToNumber(v) {
    return v === null || v === undefined ? null : Number(v) / Number(SCALE);
  }

  /** Format angka dengan pemisah ribuan: 1,234,567.89 */
  function formatAmount(v) {
    const neg = v < 0n;
    const abs = neg ? -v : v;
    const int = (abs / SCALE).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    let frac = (abs % SCALE).toString().padStart(SCALE_DIGITS, "0").replace(/0+$/, "");
    if (frac) frac = "." + frac.padEnd(2, "0");
    return (neg ? "-" : "") + int + frac;
  }

  function makeDate(y, mo, d, h = 0, mi = 0, s = 0) {
    // Disimpan sebagai UTC supaya tidak bergeser oleh zona waktu komputer.
    const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return dt;
  }

  function parseDate(text) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
    return m ? makeDate(+m[3], +m[2], +m[1]) : null;
  }

  function parseDatetime(text) {
    text = text.split(/\s+/).filter(Boolean).join(" ");
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{1,2}):(\d{1,2})(?: ?([AaPp][Mm]))?)?$/.exec(text);
    if (!m) return null;
    let h = m[4] === undefined ? 0 : +m[4];
    const mi = m[5] === undefined ? 0 : +m[5];
    const s = m[6] === undefined ? 0 : +m[6];
    if (m[7]) {
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (m[7].toUpperCase() === "PM" ? 12 : 0);
    }
    if (h > 23 || mi > 59 || s > 59) return null;
    return makeDate(+m[3], +m[2], +m[1], h, mi, s);
  }

  // -------------------------------------------------------------------------
  // Ekstraksi kata (setara pdfplumber extract_words)
  // -------------------------------------------------------------------------

  // Lebar glyph Helvetica/Arial (per 1000 em) untuk ASCII 32..126. pdf.js hanya memberi lebar total
  // tiap potongan teks, jadi posisi tiap huruf diperkirakan dari metrik ini lalu diskalakan ke lebar asli.
  const HELVETICA = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
  ];
  const DESCENT = 0.207;

  function glyphWidth(ch) {
    const c = ch.charCodeAt(0);
    return c >= 32 && c <= 126 ? HELVETICA[c - 32] : 556;
  }

  /** Pecah item teks pdf.js menjadi karakter berkoordinat (origin kiri-atas, seperti pdfplumber). */
  function itemsToChars(items, view) {
    const [vx0, , , vy1] = view;
    const chars = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const [a, b, c, d, e, f] = it.transform;
      if (Math.abs(b) > 1e-3 || Math.abs(c) > 1e-3 || a <= 0) continue; // hanya teks horizontal
      const size = Math.abs(d) || it.height;
      const glyphs = Array.from(it.str);
      const units = glyphs.reduce((sum, g) => sum + glyphWidth(g), 0);
      const scale = units ? it.width / units : 0;
      const bottom = vy1 - (f - DESCENT * size);
      const top = bottom - size;
      let x = e - vx0;
      for (const g of glyphs) {
        const w = glyphWidth(g) * scale;
        chars.push({ text: g, x0: x, x1: x + w, top, bottom });
        x += w;
      }
    }
    return chars;
  }

  /** Kelompokkan objek berurutan berdasarkan nilai kunci yang berdekatan (pdfplumber cluster_objects). */
  function cluster(objs, key, tol) {
    const sorted = [...objs].sort((p, q) => key(p) - key(q));
    const groups = [];
    let last = null;
    for (const o of sorted) {
      if (last === null || key(o) - last > tol) groups.push([]);
      groups[groups.length - 1].push(o);
      last = key(o);
    }
    return groups;
  }

  function extractWords(chars, xTol = 3, yTol = 3) {
    const words = [];
    for (const line of cluster(chars, (c) => c.top, yTol)) {
      line.sort((p, q) => p.x0 - q.x0);
      let cur = [];
      const flush = () => {
        if (!cur.length) return;
        words.push({
          text: cur.map((c) => c.text).join(""),
          x0: Math.min(...cur.map((c) => c.x0)),
          x1: Math.max(...cur.map((c) => c.x1)),
          top: Math.min(...cur.map((c) => c.top)),
          bottom: Math.max(...cur.map((c) => c.bottom)),
        });
        cur = [];
      };
      for (const ch of line) {
        if (/\s/.test(ch.text)) {
          flush();
          continue;
        }
        const prev = cur[cur.length - 1];
        if (prev && (ch.x0 > prev.x1 + xTol || ch.x0 < prev.x0 - xTol)) flush();
        cur.push(ch);
      }
      flush();
    }
    return words;
  }

  function extractText(words) {
    return cluster(words, (w) => w.top, 3)
      .map((line) => line.sort((p, q) => p.x0 - q.x0).map((w) => w.text).join(" "))
      .join("\n");
  }

  async function loadPage(page) {
    const content = await page.getTextContent();
    const chars = itemsToChars(content.items, page.view);
    const words = extractWords(chars, 3);
    return {
      words,
      tableWords: extractWords(chars, 1.5),
      text: extractText(words),
    };
  }

  // -------------------------------------------------------------------------
  // Header akun (halaman 1)
  // -------------------------------------------------------------------------

  /** Kelompokkan kata menjadi baris berdasarkan posisi vertikal. */
  function lines(words, tol = 3) {
    const sorted = [...words].sort((p, q) => Math.round(p.top) - Math.round(q.top) || p.x0 - q.x0);
    const out = [];
    for (const w of sorted) {
      const last = out[out.length - 1];
      if (last && Math.abs(last[0].top - w.top) <= tol) last.push(w);
      else out.push([w]);
    }
    return out.map((l) => l.sort((p, q) => p.x0 - q.x0));
  }

  /** Cari urutan kata `phrase` dalam satu baris; kembalikan bbox gabungan. */
  function findPhrase(words, phrase) {
    const target = phrase.split(" ");
    for (const line of lines(words)) {
      for (let i = 0; i + target.length <= line.length; i++) {
        if (target.every((t, j) => line[i + j].text === t)) {
          const ws = line.slice(i, i + target.length);
          return {
            x0: ws[0].x0,
            x1: ws[ws.length - 1].x1,
            top: Math.min(...ws.map((w) => w.top)),
            bottom: Math.max(...ws.map((w) => w.bottom)),
          };
        }
      }
    }
    return null;
  }

  /** Teks pada baris tepat di bawah sebuah label (layout label di atas nilai).
   *
   * Lebar nilai dibatasi sampai label berikutnya di sebelah kanan pada baris yang sama,
   * karena beberapa kotak/kolom label-nilai tersusun berdampingan.
   */
  function textBelow(words, box, maxGap = 25) {
    const right = Math.min(
      Infinity,
      ...words.filter((w) => Math.abs(w.top - box.top) <= 3 && w.x0 > box.x1 + 8).map((w) => w.x0)
    );
    const below = words.filter(
      (w) => box.bottom < w.top && w.top <= box.bottom + maxGap && box.x0 - 3 <= w.x0 && w.x0 < right - 3
    );
    if (!below.length) return "";
    return lines(below)[0].map((w) => w.text).join(" ");
  }

  function valueBelow(words, label) {
    const box = findPhrase(words, label);
    return box ? textBelow(words, box) : "";
  }

  function parseHeader(page, stmt) {
    const { words, text } = page;

    stmt.company = valueBelow(words, "Company");
    stmt.accountType = valueBelow(words, "Account Type");
    stmt.branch = valueBelow(words, "Account Branch");
    stmt.currency = valueBelow(words, "Account Currency");

    // Label "Account" persis di bawah label "Company" (kata "Account" juga muncul di banyak judul lain).
    const company = findPhrase(words, "Company");
    const label =
      company &&
      [...words]
        .sort((p, q) => p.top - q.top)
        .find((w) => w.text === "Account" && w.top > company.bottom && Math.abs(w.x0 - company.x0) < 3);
    let m = /^(\d{6,})\s+(.+?)\s+([A-Z]{3})$/.exec(label ? textBelow(words, label) : "");
    if (m) {
      stmt.accountNumber = m[1];
      stmt.accountName = m[2].trim();
      stmt.currency = stmt.currency || m[3];
    }

    for (const [lbl, attr] of [["Available Balance", "availableBalance"], ["Ledger Balance", "ledgerBalance"]]) {
      m = /^[A-Z]{3}\s+(-?[\d,]+(?:\.\d+)?)$/.exec(valueBelow(words, lbl));
      if (m) stmt[attr] = parseAmount(m[1]);
    }

    m = /(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/.exec(text);
    if (m) {
      stmt.periodStart = parseDate(m[1]);
      stmt.periodEnd = parseDate(m[2]);
    }

    m = /(\d+)\s+records?\b/.exec(text);
    if (m) stmt.recordCount = parseInt(m[1], 10);
  }

  function parseTotals(text, stmt) {
    const m = /Total Deposits\(\w+\)\s+Total Withdrawals\(\w+\)[ \t]*\n\s*(-?[\d,.]+)\s+(-?[\d,.]+)/.exec(text);
    if (m) {
      stmt.totalDepositsPdf = parseAmount(m[1]);
      stmt.totalWithdrawalsPdf = parseAmount(m[2]);
    }
  }

  // -------------------------------------------------------------------------
  // Tabel transaksi
  // -------------------------------------------------------------------------

  /** Cari baris header tabel dan posisi kolomnya. Return {cols, bottom, currency} atau null. */
  function findColumns(words) {
    for (const line of lines(words)) {
      const texts = line.map((w) => w.text);
      if (!texts.includes("Statement") || !texts.includes("Description")) continue;
      const get = (pred) => line.find((w) => pred(w.text));
      const trx = get((t) => t === "Transaction");
      const desc = get((t) => t === "Description");
      const dep = get((t) => t.startsWith("Deposit"));
      const wd = get((t) => t.startsWith("Withdrawal"));
      const bal = line.filter((w) => w.text.startsWith("Balance"));
      if (!(trx && desc && dep && wd && bal.length)) continue;
      const cols = {
        trxX0: trx.x0,
        descX0: desc.x0,
        numericX0: dep.x0, // batas kiri area angka (kiri header Deposit)
        depositX1: dep.x1,
        withdrawalX1: wd.x1,
        balanceX1: bal[bal.length - 1].x1,
      };
      const currency = /\((\w+)\)/.exec(dep.text);
      return { cols, bottom: Math.max(...line.map((w) => w.bottom)), currency: currency ? currency[1] : "" };
    }
    return null;
  }

  /** Posisi atas elemen pertama setelah tabel (total / footer). */
  function tableEnd(words, start) {
    const ends = [];
    const after = lines(words.filter((w) => w.top > start));
    for (const phrase of ["Total Deposits", "Date of Export", "Account Activities"]) {
      const line = after.find((l) => l.map((w) => w.text).join(" ").startsWith(phrase));
      if (line) ends.push(line[0].top);
    }
    return ends.length ? Math.min(...ends) : Infinity;
  }

  /** Tentukan batas vertikal tiap baris tabel.
   *
   * Isi sel dirata-tengah vertikal, jadi batas antar baris = celah kosong terbesar
   * antara dua tanggal statement yang berurutan.
   */
  function rowBounds(anchors, words, start, end) {
    const intervals = words.map((w) => [w.top, w.bottom]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const merged = [];
    for (const [top, bottom] of intervals) {
      const last = merged[merged.length - 1];
      if (last && top <= last[1] + 0.5) last[1] = Math.max(last[1], bottom);
      else merged.push([top, bottom]);
    }

    const centers = anchors.map((a) => (a.top + a.bottom) / 2);
    const bounds = [start];
    for (let i = 0; i + 1 < centers.length; i++) {
      const [c1, c2] = [centers[i], centers[i + 1]];
      let best = (c1 + c2) / 2;
      let bestGap = -1;
      for (let j = 0; j + 1 < merged.length; j++) {
        const b1 = merged[j][1];
        const t2 = merged[j + 1][0];
        if (c1 < b1 && t2 < c2 && t2 - b1 > bestGap) {
          best = (b1 + t2) / 2;
          bestGap = t2 - b1;
        }
      }
      bounds.push(best);
    }
    bounds.push(end);
    return bounds.slice(0, -1).map((b, i) => [b, bounds[i + 1]]);
  }

  function joinWords(ws) {
    return lines(ws)
      .flat()
      .map((w) => w.text)
      .join(" ");
  }

  function parsePageRows(words, cols, start, end, pageNo) {
    const region = words.filter((w) => start < w.top && w.bottom < end);
    const anchors = region
      .filter((w) => w.x1 <= cols.trxX0 + 2 && DATE_RE.test(w.text))
      .sort((p, q) => p.top - q.top);
    if (!anchors.length) return [];

    const rows = [];
    rowBounds(anchors, region, start, end).forEach(([top, bottom], idx) => {
      const anchor = anchors[idx];
      const cell = { stmt: [], trx: [], desc: [], dep: [], wd: [], bal: [] };
      for (const w of region) {
        const mid = (w.top + w.bottom) / 2;
        if (!(top <= mid && mid < bottom)) continue;
        let key;
        if (w.x0 >= cols.numericX0 - 5 && AMOUNT_RE.test(w.text)) {
          const opts = [["dep", cols.depositX1], ["wd", cols.withdrawalX1], ["bal", cols.balanceX1]];
          key = opts.reduce((p, q) => (Math.abs(q[1] - w.x1) < Math.abs(p[1] - w.x1) ? q : p))[0];
        } else if (w.x0 < cols.trxX0 - 2) key = "stmt";
        else if (w.x0 < cols.descX0 - 2) key = "trx";
        else key = "desc";
        cell[key].push(w);
      }

      const missing = ["dep", "wd", "bal"].filter((k) => !cell[k].length);
      if (missing.length) {
        throw new ParseError(
          `Halaman ${pageNo}: baris tanggal ${anchor.text} tidak lengkap (kolom kosong: ${missing.join(", ")})`
        );
      }
      const trxText = joinWords(cell.trx);
      rows.push({
        statementDate: parseDate(anchor.text),
        transactionDate: parseDatetime(trxText),
        transactionDateText: trxText,
        description: joinWords(cell.desc),
        deposit: parseAmount(joinWords(cell.dep)),
        withdrawal: parseAmount(joinWords(cell.wd)),
        balance: parseAmount(joinWords(cell.bal)),
        page: pageNo,
      });
    });
    return rows;
  }

  /** Pastikan urutan kronologis (saldo berjalan konsisten); balik jika PDF terbaru-dulu. */
  function checkOrder(stmt) {
    const consistent = (txs) => txs.every((b, i) => i === 0 || b.balance === txs[i - 1].balance + b.deposit - b.withdrawal);
    const txs = stmt.transactions;
    if (txs.length < 2 || consistent(txs)) return;
    const reversed = [...txs].reverse();
    if (consistent(reversed)) {
      stmt.transactions = reversed;
      return;
    }
    stmt.warnings.push("Saldo berjalan tidak konsisten di beberapa baris - cek kolom 'Cek Saldo' di Excel.");
  }

  // -------------------------------------------------------------------------
  // Statement
  // -------------------------------------------------------------------------

  function newStatement(fileName) {
    return {
      fileName,
      company: "",
      accountNumber: "",
      accountName: "",
      currency: "",
      accountType: "",
      branch: "",
      periodStart: null,
      periodEnd: null,
      availableBalance: null,
      ledgerBalance: null,
      recordCount: null,
      totalDepositsPdf: null,
      totalWithdrawalsPdf: null,
      transactions: [],
      warnings: [],
    };
  }

  const sum = (txs, key) => txs.reduce((acc, t) => acc + t[key], 0n);
  const totalDeposits = (s) => sum(s.transactions, "deposit");
  const totalWithdrawals = (s) => sum(s.transactions, "withdrawal");
  function openingBalance(s) {
    if (!s.transactions.length) return null;
    const first = s.transactions[0];
    return first.balance - first.deposit + first.withdrawal;
  }
  const closingBalance = (s) => (s.transactions.length ? s.transactions[s.transactions.length - 1].balance : null);

  /**
   * @param pdfjsLib  library pdf.js
   * @param data      isi PDF (ArrayBuffer / Uint8Array)
   * @param fileName  nama file (untuk nama sheet & ringkasan)
   */
  async function parseStatement(pdfjsLib, data, fileName) {
    const stmt = newStatement(fileName);
    let doc;
    try {
      doc = await pdfjsLib.getDocument({ data, verbosity: 0, isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === "PasswordException") throw new ParseError("PDF dikunci dengan password.");
      throw new ParseError("File bukan PDF yang valid atau rusak.");
    }
    try {
      if (!doc.numPages) throw new ParseError("PDF kosong.");
      const first = await loadPage(await doc.getPage(1));
      if (!first.text.trim()) {
        throw new ParseError("PDF tidak berisi teks (hasil scan?). Gunakan PDF hasil download dari UOB.");
      }
      if (!first.text.includes("Account Activities") && !first.text.includes("Account Transactions")) {
        throw new ParseError("Format tidak dikenali - bukan export 'Account Activities' UOB?");
      }

      parseHeader(first, stmt);

      let cols = null;
      for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
        const page = pageNo === 1 ? first : await loadPage(await doc.getPage(pageNo));
        const words = page.tableWords;
        const found = findColumns(words);
        let start;
        if (found) {
          cols = found.cols;
          start = found.bottom;
          stmt.currency = stmt.currency || found.currency;
        } else if (cols !== null) {
          // Halaman lanjutan tanpa header kolom: mulai setelah judul halaman.
          const title = findPhrase(words, "Account Activities");
          start = title ? title.bottom : 0;
        } else {
          continue;
        }
        const end = tableEnd(words, start);
        stmt.transactions.push(...parsePageRows(words, cols, start, end, pageNo));
        parseTotals(page.text, stmt);
      }

      if (cols === null) throw new ParseError("Tabel transaksi tidak ditemukan.");
    } finally {
      doc.destroy();
    }

    checkOrder(stmt);

    const n = stmt.transactions.length;
    if (stmt.recordCount !== null && stmt.recordCount !== n) {
      stmt.warnings.push(`Jumlah transaksi terbaca ${n}, sedangkan PDF menyebut ${stmt.recordCount} records.`);
    }
    const dep = totalDeposits(stmt);
    const wd = totalWithdrawals(stmt);
    const closing = closingBalance(stmt);
    if (stmt.totalDepositsPdf !== null && stmt.totalDepositsPdf !== dep) {
      stmt.warnings.push(`Total deposit terbaca ${formatAmount(dep)} ≠ total di PDF ${formatAmount(stmt.totalDepositsPdf)}.`);
    }
    if (stmt.totalWithdrawalsPdf !== null && stmt.totalWithdrawalsPdf !== wd) {
      stmt.warnings.push(
        `Total withdrawal terbaca ${formatAmount(wd)} ≠ total di PDF ${formatAmount(stmt.totalWithdrawalsPdf)}.`
      );
    }
    if (stmt.ledgerBalance !== null && closing !== null && stmt.ledgerBalance !== closing) {
      stmt.warnings.push(
        `Saldo akhir transaksi ${formatAmount(closing)} berbeda dengan Ledger Balance ` +
          `${formatAmount(stmt.ledgerBalance)} (wajar jika ada transaksi setelah periode statement).`
      );
    }
    return stmt;
  }

  return {
    ParseError,
    parseStatement,
    parseAmount,
    parseDate,
    parseDatetime,
    formatAmount,
    amountToNumber,
    hasDecimals,
    totalDeposits,
    totalWithdrawals,
    openingBalance,
    closingBalance,
  };
});
