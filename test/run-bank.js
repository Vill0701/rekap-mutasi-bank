// Jalankan parser bank versi JS pada PDF, keluaran JSON sama dengan scripts/run_orig.py.
"use strict";
const fs = require("fs");
const path = require("path");
const { loadPdfjs } = require("./pdfjs-node.js");
const PdfPlumber = require("../src/pdfplumber.js");
const { BANKS, describeError } = require("../src/banks.js");
const AFM = require("../src/afm-metrics.json");

async function runBank(bankId, files) {
  const pdfjsLib = loadPdfjs();
  const bank = BANKS[bankId];
  const out = [];
  for (const file of files) {
    const name = path.basename(file);
    let doc = null;
    try {
      const data = new Uint8Array(fs.readFileSync(file));
      doc = await PdfPlumber.openDocument(pdfjsLib, data, AFM);
      const rows = await bank.parse(doc, name);
      out.push({ file: name, rows: rows.map(r => bank.headers.map(h => (h in r ? r[h] : ""))) });
    } catch (e) {
      out.push({ file: name, error: describeError(e) });
    } finally {
      if (doc) {
        await doc.destroy();
      }
    }
  }
  return { headers: bank.headers, files: out };
}

module.exports = { runBank };

if (require.main === module) {
  const [bank, ...files] = process.argv.slice(2);
  runBank(bank, files).then(r => process.stdout.write(JSON.stringify(r)));
}
