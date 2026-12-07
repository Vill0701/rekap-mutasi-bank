// Parser mutasi rekening per bank — port 1:1 dari program exe (parse_mutasi_*.exe).
// Setiap fungsi parse meniru kode Python aslinya baris per baris, termasuk perilaku error
// (IndexError, TypeError, ValueError, ...): bila exe gagal memproses sebuah PDF, versi web
// juga menandai PDF itu "Gagal" dan tidak memasukkan barisnya, sama seperti exe.
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./pdfplumber.js"));
  } else {
    root.BankParsers = factory(root.PdfPlumber);
  }
})(typeof self !== "undefined" ? self : this, function (PdfPlumber) {
  "use strict";

  const { pyStrip, pySplitlines, PY_WS_CLASS, PlumberError } = PdfPlumber;

  // ----------------------------------------------------------------------------------------
  // Semantik Python
  // ----------------------------------------------------------------------------------------

  class PyError extends Error {
    constructor(pyType, message) {
      super(`${pyType}: ${message}`);
      this.name = "PyError";
      this.pyType = pyType;
    }
  }

  const WS = `[${PY_WS_CLASS}]`;
  const RE_WS_RUN = new RegExp(`${WS}+`, "gu");
  const RE_NL_RUN = /\n+/g;

  function pyType(v) {
    if (v === null || v === undefined) {
      return "NoneType";
    }
    if (typeof v === "string") {
      return "str";
    }
    if (typeof v === "number") {
      return Number.isInteger(v) ? "int" : "float";
    }
    if (Array.isArray(v)) {
      return "list";
    }
    return "object";
  }

  // seq[i] dengan indeks negatif dan IndexError seperti Python.
  function idx(seq, i) {
    const n = seq.length;
    const j = i < 0 ? n + i : i;
    if (j < 0 || j >= n) {
      throw new PyError("IndexError", "list index out of range");
    }
    return seq[j];
  }

  // Panggilan method str pada nilai yang mungkin None.
  function needStr(v, method) {
    if (typeof v !== "string") {
      throw new PyError("AttributeError", `'${pyType(v)}' object has no attribute '${method}'`);
    }
    return v;
  }

  // re.match / re.sub menolak None (TypeError).
  function reArg(v) {
    if (typeof v !== "string") {
      throw new PyError("TypeError", "expected string or bytes-like object");
    }
    return v;
  }

  function subWs(s) {
    return reArg(s).replace(RE_WS_RUN, " ");
  }

  function subNl(s, repl) {
    return reArg(s).replace(RE_NL_RUN, repl);
  }

  function pyMinBy(items, key) {
    if (!items.length) {
      throw new PyError("ValueError", "min() arg is an empty sequence");
    }
    let best = items[0];
    let bestKey = key(best);
    for (let i = 1; i < items.length; i++) {
      const k = key(items[i]);
      if (k < bestKey) {
        best = items[i];
        bestKey = k;
      }
    }
    return best;
  }

  function pyMaxBy(items, key) {
    if (!items.length) {
      throw new PyError("ValueError", "max() arg is an empty sequence");
    }
    let best = items[0];
    let bestKey = key(best);
    for (let i = 1; i < items.length; i++) {
      const k = key(items[i]);
      if (k > bestKey) {
        best = items[i];
        bestKey = k;
      }
    }
    return best;
  }

  // sorted(xs, key=...) stabil.
  function pySortedBy(items, key) {
    return items
      .map((x, i) => [key(x), i, x])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]))
      .map(d => d[2]);
  }

  function emptyRow(headers) {
    const row = {};
    for (const h of headers) {
      row[h] = "";
    }
    return row;
  }

  async function forEachPage(doc, fn) {
    for (let i = 0; i < doc.numPages; i++) {
      const pg = await doc.page(i);
      try {
        const stop = await fn(pg, i);
        if (stop === "break") {
          break;
        }
      } finally {
        doc.releasePage(i);
      }
    }
  }

  function firstTable(tables) {
    return tables.length > 0 ? tables[0] : [];
  }

  // ----------------------------------------------------------------------------------------
  // BCA  (parse_mutasi_bca_v1.exe)
  // ----------------------------------------------------------------------------------------

  const BCA_HEADERS = ["NAMA FILE", "Tanggal", "Keterangan", "Mutasi CR", "Mutasi DB", "Saldo"];
  const RE_BCA_SALDO_AWAL = /^S *A *L *D *O *A *W *A *L *: */iu;
  const RE_BCA_TANGGAL = /^\p{Nd}{2}\/\p{Nd}{2}/iu;

  async function parseBCA(doc, fileName) {
    const table = [];
    await forEachPage(doc, pg => {
      const mostBottomChar = pyMinBy(pg.chars, c => c.y0);
      const shortestX0Curve = pyMinBy(pg.curves, c => c.x0);
      const longestX1Curve = pyMaxBy(pg.curves, c => c.x1);
      const longestBottomCurve = pyMaxBy(pg.curves, c => c.bottom);
      const lines = pg.lines;
      const extracted = pg
        .crop([0, longestBottomCurve.bottom, pg.width, pg.height - mostBottomChar.y1])
        .extractTables({
          vertical_strategy: "explicit",
          horizontal_strategy: "text",
          explicit_vertical_lines: [
            shortestX0Curve.x0,
            idx(lines, 0).x0,
            idx(lines, 1).x0,
            idx(lines, 2).x0,
            idx(lines, 3).x0,
            longestX1Curve.x1,
          ],
          intersection_x_tolerance: 500,
          snap_y_tolerance: 6,
        });
      table.push(...firstTable(extracted));
    });

    const rows = [];
    if (table.length <= 0) {
      return rows;
    }
    let row = null;
    for (const tableRow of table) {
      if (RE_BCA_SALDO_AWAL.test(reArg(idx(tableRow, 1)))) {
        break;
      }
      const c0 = idx(tableRow, 0);
      if (typeof c0 === "string" && RE_BCA_TANGGAL.test(c0)) {
        if (row) {
          row["NAMA FILE"] = fileName;
          rows.push(row);
        }
        row = emptyRow(BCA_HEADERS);
      }
      if (!row) {
        continue;
      }
      const c1 = idx(tableRow, 1);
      if (!c0 && typeof c1 === "string") {
        row["Keterangan"] = concatStr(row["Keterangan"], " " + pyStrip(subWs(c1 ? c1 : "")));
        continue;
      }
      const mutasi = needStr(idx(tableRow, -2), "lower").toLowerCase();
      if (mutasi.includes("db")) {
        row["Mutasi DB"] = pyStrip(needStr(idx(tableRow, -2), "split").split(" ")[0]);
      } else {
        row["Mutasi CR"] = pyStrip(needStr(idx(tableRow, -2), "split").split(" ")[0]);
      }
      row["Tanggal"] = idx(tableRow, 0);
      row["Keterangan"] = idx(tableRow, 1);
      row["Saldo"] = idx(tableRow, -1);
    }
    if (row && row["Tanggal"]) {
      row["NAMA FILE"] = fileName;
      rows.push(row);
    }
    return rows;
  }

  // row["Keterangan"] += "..." : bila nilai lama None -> TypeError seperti Python.
  function concatStr(a, b) {
    if (typeof a !== "string") {
      throw new PyError("TypeError", `unsupported operand type(s) for +=: '${pyType(a)}' and 'str'`);
    }
    return a + b;
  }

  // ----------------------------------------------------------------------------------------
  // BNI  (parse_mutasi_bni_v1.exe)
  // ----------------------------------------------------------------------------------------

  const BNI_HEADERS = ["NAMA FILE", "Posting Date", "Effective Date", "Keterangan", "Mutasi DB", "Mutasi CR", "Saldo"];
  // Python: r"^\s*\d{2}\/\d{2}\/\d{4}\s+\d{2}.\d{2}.\d{2}\s*$" (re.I); "." tidak cocok dengan \n,
  // "$" cocok di akhir string atau sebelum \n terakhir.
  const RE_BNI_DATE = new RegExp(
    `^${WS}*\\p{Nd}{2}\\/\\p{Nd}{2}\\/\\p{Nd}{4}${WS}+\\p{Nd}{2}[^\\n]\\p{Nd}{2}[^\\n]\\p{Nd}{2}${WS}*(?=\\n?$)`,
    "iu"
  );

  function bniSecondBottom(sortedBottomRects) {
    let counter = 0;
    let minv = 0;
    for (const r of sortedBottomRects) {
      if (counter === 2) {
        return minv;
      }
      if (r.bottom > minv) {
        counter += 1;
        minv = r.bottom;
      }
    }
    return idx(sortedBottomRects, 1).bottom;
  }

  function bniLastBalance(v) {
    const parts = v.split(" ");
    if (!v || parts.length < 1) {
      return null;
    }
    return parts[parts.length - 1];
  }

  async function parseBNI(doc, fileName) {
    const table = [];
    await forEachPage(doc, pg => {
      const sortedBottomRects = pySortedBy(pg.rects, r => r.bottom);
      const extracted = pg
        .crop([0, bniSecondBottom(sortedBottomRects), pg.width, pg.height])
        .extractTables({ text_use_text_flow: true });
      table.push(...firstTable(extracted));
    });

    const rows = [];
    if (table.length <= 0) {
      return rows;
    }
    for (const tableRow of table) {
      if (!idx(tableRow, 0)) {
        const row = idx(rows, -1);
        const c = idx(tableRow, -4);
        row["Keterangan"] = concatStr(row["Keterangan"], " " + pyStrip(subWs(c ? c : "")));
        continue;
      }
      if (!RE_BNI_DATE.test(reArg(idx(tableRow, 0)))) {
        continue;
      }
      const row = emptyRow(BNI_HEADERS);
      row["NAMA FILE"] = fileName;
      const c0 = idx(tableRow, 0);
      const c1 = idx(tableRow, 1);
      const c4 = idx(tableRow, -4);
      row["Posting Date"] = pyStrip(subNl(c0 ? c0 : "", ""));
      row["Effective Date"] = pyStrip(subNl(c1 ? c1 : "", ""));
      row["Keterangan"] = pyStrip(subWs(c4 ? c4 : ""));
      row["Saldo"] = pyStrip(needStr(idx(tableRow, -1), "strip"));
      const c3 = idx(tableRow, -3);
      if (idx(tableRow, -2) === "K") {
        row["Mutasi CR"] = bniLastBalance(pyStrip(c3 ? c3 : ""));
      } else {
        row["Mutasi DB"] = bniLastBalance(pyStrip(c3 ? c3 : ""));
      }
      rows.push(row);
    }
    return rows;
  }

  // ----------------------------------------------------------------------------------------
  // BRI  (parse_mutasi_bri_v1.exe)
  // ----------------------------------------------------------------------------------------

  const BRI_HEADERS = ["NAMA FILE", "Tanggal", "Keterangan", "Mutasi DB", "Mutasi CR", "Saldo"];

  async function parseBRI(doc, fileName) {
    const table = [];
    await forEachPage(doc, pg => {
      const rects = pg.rects;
      if (rects.length < 6) {
        return "break";
      }
      const cropped = pg.crop([0, idx(rects, 0).bottom, pg.width, rects.length > 6 ? idx(rects, -1).top : pg.height]);
      const explicitVerticalLines = [
        idx(rects, 0).x0,
        idx(rects, 1).x0,
        idx(rects, 2).x0,
        idx(rects, 3).x0,
        idx(rects, 4).x0,
        idx(rects, 5).x0,
        idx(rects, 5).x1,
      ];
      const extracted = cropped.extractTables({ explicit_vertical_lines: explicitVerticalLines });
      table.push(...firstTable(extracted));
      return undefined;
    });

    const rows = [];
    if (table.length <= 0) {
      return rows;
    }
    for (const tableRow of table) {
      if (!idx(tableRow, 0)) {
        continue;
      }
      const row = emptyRow(BRI_HEADERS);
      row["NAMA FILE"] = fileName;
      const c0 = idx(tableRow, 0);
      const c1 = idx(tableRow, 1);
      const cl = idx(tableRow, -1);
      row["Tanggal"] = pyStrip(subNl(c0 ? c0 : "", " "));
      row["Keterangan"] = pyStrip(subWs(c1 ? c1 : ""));
      row["Saldo"] = pyStrip(subWs(cl ? cl : ""));
      const c3 = idx(tableRow, -3);
      const c2 = idx(tableRow, -2);
      const saldoDb = pyStrip(subWs(c3 ? c3 : ""));
      const saldoCr = pyStrip(subWs(c2 ? c2 : ""));
      if (saldoDb === "" || saldoDb === "-" || saldoDb === "0" || saldoDb === "0.00") {
        row["Mutasi CR"] = saldoCr;
      } else {
        row["Mutasi DB"] = saldoDb;
      }
      rows.push(row);
    }
    return rows;
  }

  // ----------------------------------------------------------------------------------------
  // Mandiri  (parse_mutasi_mandiri_v1.exe)
  // ----------------------------------------------------------------------------------------

  const MANDIRI_HEADERS = ["NAMA FILE", "Tanggal", "Keterangan", "Mutasi DB", "Mutasi CR", "Saldo"];

  async function parseMandiri(doc, fileName) {
    const table = [];
    await forEachPage(doc, pg => {
      table.push(...firstTable(pg.extractTables()));
    });

    const rows = [];
    if (table.length <= 0) {
      return rows;
    }
    for (let i = 0; i < table.length; i++) {
      const tableRow = table[i];
      if (i <= 0) {
        continue;
      }
      const c0 = idx(tableRow, 0);
      if (!c0) {
        const row = idx(rows, -1);
        row["Keterangan"] = concatStr(row["Keterangan"], " " + pyStrip(subWs(c0 ? c0 : "")));
        continue;
      }
      const row = emptyRow(MANDIRI_HEADERS);
      row["NAMA FILE"] = fileName;
      const c1 = idx(tableRow, 1);
      const cl = idx(tableRow, -1);
      row["Tanggal"] = pyStrip(subNl(c0 ? c0 : "", ""));
      row["Keterangan"] = pyStrip(subWs(c1 ? c1 : ""));
      row["Saldo"] = pyStrip(subWs(cl ? cl : ""));
      const c3 = idx(tableRow, -3);
      const c2 = idx(tableRow, -2);
      const saldoDb = pyStrip(subWs(c3 ? c3 : ""));
      const saldoCr = pyStrip(subWs(c2 ? c2 : ""));
      if (saldoDb === "" || saldoDb === "-" || saldoDb === "0" || saldoDb === "0.00") {
        row["Mutasi DB"] = saldoCr;
      } else {
        row["Mutasi CR"] = saldoDb;
      }
      rows.push(row);
    }
    return rows;
  }

  // ----------------------------------------------------------------------------------------
  // Mandiri Kopra  (parse_mutasi_mandiri_v3.2.exe)
  // ----------------------------------------------------------------------------------------

  const KOPRA_HEADERS = ["NAMA FILE", "Tanggal", "Keterangan", "Mutasi DB", "Mutasi CR", "Saldo"];
  const KOPRA_COLUMNS = [
    [24, 109],
    [109, 229],
    [309, 389],
    [389, 479],
    [479, 571],
  ];
  const RE_KOPRA_REMARK = new RegExp(`(Remark)?${WS}+`, "gu");

  async function parseKopra(doc, fileName) {
    const columns = [[], [], [], [], []];
    await forEachPage(doc, pg => {
      const sortedRects = pySortedBy(pg.rects, r => r.top);
      const headerBottom = idx(sortedRects, 0).bottom;
      const remarkTop = idx(sortedRects, -1).top;
      const remarkBottom = idx(sortedRects, -1).bottom;
      for (let i = 0; i < KOPRA_COLUMNS.length; i++) {
        const [cx0, cx1] = KOPRA_COLUMNS[i];
        const column = columns[i];
        if (pg.page_number > 1 && i === 1 && remarkTop > headerBottom) {
          const extra = pg
            .crop([cx0, headerBottom, cx1, remarkTop])
            .extractText({ use_text_flow: true, y_tolerance: 25 });
          const last = idx(column, -1);
          column[column.length - 1] = concatStr(last, " " + pyStrip(subWs(extra || "")));
        }
        const text = pg.crop([cx0, remarkBottom, cx1, 795]).extractText({ use_text_flow: true, y_tolerance: 25 });
        column.push(...pySplitlines(text));
      }
      pg.close();
    });

    const rows = [];
    if (columns[0].length <= 0) {
      return rows;
    }
    const n = Math.max(...columns.map(c => c.length));
    const at = (c, i) => (i < c.length ? c[i] : "");
    for (let i = 0; i < n; i++) {
      const postingDate = at(columns[0], i);
      const remark = at(columns[1], i);
      const debit = at(columns[2], i);
      const credit = at(columns[3], i);
      const balance = at(columns[4], i);
      const row = emptyRow(KOPRA_HEADERS);
      row["NAMA FILE"] = fileName;
      row["Tanggal"] = pyStrip(subNl(postingDate || "", " "));
      row["Keterangan"] = pyStrip(reArg(remark || "").replace(RE_KOPRA_REMARK, " "));
      row["Saldo"] = pyStrip(subWs(balance || ""));
      if (debit === "" || debit === "-" || debit === "0" || debit === "0.00") {
        row["Mutasi CR"] = credit;
      } else {
        row["Mutasi DB"] = debit;
      }
      rows.push(row);
    }
    return rows;
  }

  // ----------------------------------------------------------------------------------------
  // Registri
  // ----------------------------------------------------------------------------------------

  const BANKS = {
    bca: { id: "bca", label: "BCA", exe: "parse_mutasi_bca_v1.exe", sheet: "Mutasi BCA", headers: BCA_HEADERS, parse: parseBCA },
    bni: { id: "bni", label: "BNI", exe: "parse_mutasi_bni_v1.exe", sheet: "Mutasi BNI", headers: BNI_HEADERS, parse: parseBNI },
    bri: { id: "bri", label: "BRI", exe: "parse_mutasi_bri_v1.exe", sheet: "Mutasi BRI", headers: BRI_HEADERS, parse: parseBRI },
    mandiri: {
      id: "mandiri",
      label: "Mandiri",
      exe: "parse_mutasi_mandiri_v1.exe",
      sheet: "Mutasi Mandiri",
      headers: MANDIRI_HEADERS,
      parse: parseMandiri,
    },
    kopra: {
      id: "kopra",
      label: "Mandiri Kopra",
      exe: "parse_mutasi_mandiri_v3.2.exe",
      sheet: "Mutasi Mandiri Kopra",
      headers: KOPRA_HEADERS,
      parse: parseKopra,
    },
  };

  // Ubah error internal menjadi pesan seperti yang dicetak exe: "[!] Gagal memproses <file>: <e>".
  function describeError(e) {
    if (e instanceof PyError) {
      return e.message;
    }
    if (PlumberError && e instanceof PlumberError) {
      return `${e.pyType || "Error"}: ${e.message}`;
    }
    return e && e.message ? e.message : String(e);
  }

  return { BANKS, PyError, describeError, _py: { idx, subWs, subNl, pySortedBy, pyMinBy, pyMaxBy } };
});
