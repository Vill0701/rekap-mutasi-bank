// Dump objek & hasil ekstraksi versi JS (struktur sama dengan scripts/ref_dump.py).
"use strict";
const fs = require("fs");
const path = require("path");
const { loadPdfjs } = require("./pdfjs-node.js");
const PdfPlumber = require("../src/pdfplumber.js");
const AFM = require("../src/afm-metrics.json");

const KEYS_CHAR = ["text", "x0", "x1", "top", "bottom", "doctop", "y0", "y1", "width", "height", "upright", "size", "adv"];
const KEYS_GEOM = ["x0", "x1", "top", "bottom", "doctop", "y0", "y1", "width", "height", "pts"];
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
const safe = fn => {
  try {
    return { ok: fn() };
  } catch (e) {
    return { err: (e.pyType || e.name) + ": " + e.message };
  }
};

async function dump(file) {
  const pdfjsLib = loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  const doc = await PdfPlumber.openDocument(pdfjsLib, data, AFM);
  const out = [];
  for (let i = 0; i < doc.numPages; i++) {
    const pg = await doc.page(i);
    const d = {
      page_number: pg.page_number,
      width: pg.width,
      height: pg.height,
      bbox: pg.bbox,
      initial_doctop: pg.initial_doctop,
    };
    d.chars = pg.chars.map(c => pick(c, KEYS_CHAR));
    for (const k of ["lines", "rects", "curves"]) d[k] = pg[k].map(o => pick(o, KEYS_GEOM));
    d.text = safe(() => pg.extractText());
    d.text_flow25 = safe(() => pg.extractText({ use_text_flow: true, y_tolerance: 25 }));
    d.words = safe(() => pg.extractWords().map(w => pick(w, ["text", "x0", "x1", "top", "bottom"])));
    d.tables_default = safe(() => pg.extractTables());
    d.tables_textflow = safe(() => pg.extractTables({ text_use_text_flow: true }));
    d.tables_text_text = safe(() => pg.extractTables({ vertical_strategy: "text", horizontal_strategy: "text" }));
    out.push(d);
  }
  await doc.destroy();
  return out;
}

module.exports = { dump };

if (require.main === module) {
  dump(process.argv[2]).then(r => process.stdout.write(JSON.stringify(r)), e => {
    console.error(e);
    process.exit(1);
  });
}
