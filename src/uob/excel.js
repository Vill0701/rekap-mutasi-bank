/* Tulis hasil parsing rekening koran ke file Excel (.xlsx) dengan ExcelJS. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./parser.js"));
  else root.UOBExcel = factory(root.UOBParser);
})(typeof self !== "undefined" ? self : this, function (P) {
  "use strict";

  const argb = (hex) => "FF" + hex;
  const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: argb("1F3864") } };
  const HEADER_FONT = { bold: true, color: { argb: argb("FFFFFF") } };
  const TOTAL_FONT = { bold: true };
  const THIN = { style: "thin", color: { argb: argb("BFBFBF") } };
  const BORDER = { left: THIN, right: THIN, top: THIN, bottom: THIN };
  const NUM_FMT = "#,##0;-#,##0;0"; // IDR: tanpa desimal
  const NUM_FMT_DEC = "#,##0.00;-#,##0.00;0.00"; // valas
  const DATE_FMT = "dd/mm/yyyy";
  const DATETIME_FMT = "dd/mm/yyyy hh:mm:ss";

  const COLUMNS = [
    ["No", 6],
    ["Tgl Statement", 13],
    ["Tgl Transaksi", 20],
    ["Keterangan", 55],
    ["Kredit (Deposit)", 18],
    ["Debit (Withdrawal)", 18],
    ["Saldo", 20],
    ["Cek Saldo", 11],
  ];

  const colLetter = (n) => String.fromCharCode(64 + n); // cukup untuk kolom A..Z

  function sheetTitle(stmt, used) {
    // Nama sheet = nama file PDF (tanpa .pdf), supaya mudah dicocokkan dengan sumbernya.
    let base = stmt.fileName.replace(/\.pdf$/i, "");
    if (!base) {
      base = stmt.accountNumber || "Transaksi";
      if (stmt.periodStart) {
        const mon = stmt.periodStart.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
        base += ` ${mon} ${stmt.periodStart.getUTCFullYear()}`;
      }
    }
    // Excel: maks 31 karakter, tanpa \ / * ? : [ ] dan tidak boleh diawali/diakhiri tanda petik.
    base = Array.from(base.replace(/[\\/*?:[\]]/g, "").replace(/^'+|'+$/g, "")).slice(0, 31).join("") || "Transaksi";
    const lower = () => new Set([...used].map((u) => u.toLowerCase()));
    let title = base;
    let i = 2;
    while (lower().has(title.toLowerCase())) {
      title = `${Array.from(base).slice(0, 26).join("")} (${i})`;
      i++;
    }
    used.add(title);
    return title;
  }

  function numFmt(stmt) {
    const decimals = stmt.transactions.some((t) => [t.deposit, t.withdrawal, t.balance].some(P.hasDecimals));
    return stmt.currency === "IDR" && !decimals ? NUM_FMT : NUM_FMT_DEC;
  }

  function writeTransactions(ws, stmt) {
    const fmt = numFmt(stmt);
    COLUMNS.forEach(([name, width], i) => {
      const c = ws.getCell(1, i + 1);
      c.value = name;
      c.fill = HEADER_FILL;
      c.font = HEADER_FONT;
      c.border = BORDER;
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      ws.getColumn(i + 1).width = width;
    });
    ws.views = [{ state: "frozen", xSplit: 0, ySplit: 1, topLeftCell: "A2" }];

    const first = 2;
    stmt.transactions.forEach((t, i) => {
      const r = first + i;
      const values = [
        i + 1,
        t.statementDate,
        t.transactionDate || t.transactionDateText,
        t.description,
        P.amountToNumber(t.deposit),
        P.amountToNumber(t.withdrawal),
        P.amountToNumber(t.balance),
        // Saldo awal tidak tercetak di PDF, jadi baris pertama hanya cek non-kosong.
        r === first ? "-" : { formula: `IF(ROUND(G${r - 1}+E${r}-F${r}-G${r},2)=0,"OK","SELISIH")` },
      ];
      values.forEach((v, j) => {
        const c = ws.getCell(r, j + 1);
        c.value = v;
        c.border = BORDER;
        c.alignment = { vertical: "top", wrapText: j + 1 === 4 };
      });
      ws.getCell(r, 2).numFmt = DATE_FMT;
      ws.getCell(r, 3).numFmt = DATETIME_FMT;
      for (const col of [5, 6, 7]) ws.getCell(r, col).numFmt = fmt;
      ws.getCell(r, 8).alignment = { horizontal: "center", vertical: "top" };
    });

    const last = first + stmt.transactions.length - 1;
    const totalRow = last + 1;
    const label = ws.getCell(totalRow, 4);
    label.value = "TOTAL";
    label.font = TOTAL_FONT;
    for (const col of [5, 6]) {
      const letter = colLetter(col);
      const c = ws.getCell(totalRow, col);
      c.value = stmt.transactions.length ? { formula: `SUM(${letter}${first}:${letter}${last})` } : 0;
      c.font = TOTAL_FONT;
      c.numFmt = fmt;
      c.border = BORDER;
    }

    if (stmt.transactions.length) {
      ws.addConditionalFormatting({
        ref: `H${first}:H${last}`,
        rules: [
          {
            type: "cellIs",
            operator: "equal",
            formulae: ['"SELISIH"'],
            style: {
              fill: { type: "pattern", pattern: "solid", bgColor: { argb: argb("FFC7CE") } },
              font: { color: { argb: argb("9C0006") } },
            },
          },
        ],
      });
      ws.autoFilter = `A1:${colLetter(COLUMNS.length)}${last}`;
    }
  }

  function writeSummary(ws, statements, sheetNames) {
    ws.getColumn(1).width = 32;
    statements.forEach((_, i) => (ws.getColumn(i + 2).width = 30));

    const amount = (f) => (s) => P.amountToNumber(f(s));
    const rows = [
      ["File", (s) => s.fileName, null],
      ["Sheet Transaksi", null, null],
      ["Perusahaan", (s) => s.company, null],
      ["No. Rekening", (s) => s.accountNumber, null],
      ["Nama Rekening", (s) => s.accountName, null],
      ["Mata Uang", (s) => s.currency, null],
      ["Jenis Rekening", (s) => s.accountType, null],
      ["Cabang", (s) => s.branch, null],
      ["Periode Awal", (s) => s.periodStart, DATE_FMT],
      ["Periode Akhir", (s) => s.periodEnd, DATE_FMT],
      ["Saldo Awal (dihitung)", amount(P.openingBalance), NUM_FMT],
      ["Total Kredit (Deposit)", amount(P.totalDeposits), NUM_FMT],
      ["Total Debit (Withdrawal)", amount(P.totalWithdrawals), NUM_FMT],
      ["Saldo Akhir", amount(P.closingBalance), NUM_FMT],
      ["Jumlah Transaksi", (s) => s.transactions.length, null],
      ["Total Deposit di PDF", amount((s) => s.totalDepositsPdf), NUM_FMT],
      ["Total Withdrawal di PDF", amount((s) => s.totalWithdrawalsPdf), NUM_FMT],
      ["Ledger Balance di PDF", amount((s) => s.ledgerBalance), NUM_FMT],
      ["Status", (s) => (s.warnings.length ? "PERLU DICEK" : "OK"), null],
      ["Catatan", (s) => s.warnings.join("\n"), null],
    ];

    const title = ws.getCell(1, 1);
    title.value = "Ringkasan Rekening Koran UOB";
    title.font = { bold: true, size: 14 };
    rows.forEach(([label, getter, fmt], idx) => {
      const r = idx + 3;
      const lc = ws.getCell(r, 1);
      lc.value = label;
      lc.font = { bold: true };
      lc.border = BORDER;
      statements.forEach((s, i) => {
        const v = getter === null ? sheetNames[i] : getter(s);
        const c = ws.getCell(r, i + 2);
        c.value = v === "" || v === undefined ? null : v;
        c.border = BORDER;
        c.alignment = { vertical: "top", wrapText: true };
        if (fmt) c.numFmt = fmt === NUM_FMT ? numFmt(s) : fmt;
        if (label === "Status") c.font = { bold: true, color: { argb: argb(v === "OK" ? "006100" : "9C0006") } };
      });
    });
  }

  /** Buat workbook dan kembalikan isinya (ArrayBuffer/Buffer .xlsx). */
  async function buildExcel(ExcelJS, statements) {
    const wb = new ExcelJS.Workbook();
    wb.calcProperties.fullCalcOnLoad = true;
    const summary = wb.addWorksheet("Ringkasan");
    const used = new Set(["Ringkasan"]);
    const names = statements.map((stmt) => {
      const ws = wb.addWorksheet(sheetTitle(stmt, used));
      writeTransactions(ws, stmt);
      return ws.name;
    });
    writeSummary(summary, statements, names);
    return wb.xlsx.writeBuffer();
  }

  return { buildExcel };
});
