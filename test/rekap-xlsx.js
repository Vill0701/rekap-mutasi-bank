// Buat Excel rekap (seperti tombol Unduh Excel, mode gabungan) langsung di Node.
// Pemakaian: node test/rekap-xlsx.js <bank> <hasil.xlsx> <pdf…>   (WORKER=min untuk worker hasil build)
"use strict";
const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const { runBank } = require("./run-bank.js");
const { BANKS } = require("../src/banks.js");
const R = require("../src/rekap.js");

(async () => {
  const [bank, out, ...files] = process.argv.slice(2);
  // urutan seperti exe di Windows: per bagian path, tanpa membedakan huruf besar/kecil
  const key = f => path.resolve(f).split(path.sep).map(s => s.toLowerCase());
  const cmp = (a, b) => {
    const x = key(a), y = key(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return x.length - y.length;
  };
  const sorted = files.slice().sort(cmp);
  const res = await runBank(bank, sorted);
  const groups = res.files.filter(f => !f.error).map(f => ({
    rows: f.rows.map(vals => Object.fromEntries(res.headers.map((h, i) => [h, vals[i]]))),
  }));
  const nn = groups.reduce((s, g) => s + R.nonNumericAmounts(g.rows).length, 0);
  fs.writeFileSync(out, Buffer.from(await R.buildExcel(ExcelJS, BANKS[bank], groups)));
  console.log(`${bank}: ${groups.length} PDF, ${groups.reduce((s, g) => s + g.rows.length, 0)} baris, nominal bukan angka: ${nn}`);
})();
