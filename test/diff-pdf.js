// Pemakaian: node test/diff-pdf.js file.pdf [file2.pdf ...]
// Menjalankan pdfplumber Python (referensi) dan port JS, lalu membandingkan hasilnya.
"use strict";
const { execFileSync } = require("child_process");
const path = require("path");
const { dump } = require("./dump-js.js");
const { compare } = require("./compare.js");

// Python 3.8 dengan pdfplumber 0.11.5 (versi yang sama dengan isi exe).
const PY = process.env.PY38 || "python3.8";
const REF = path.join(__dirname, "py", "ref_dump.py");

(async () => {
  let bad = 0;
  for (const file of process.argv.slice(2)) {
    const py = JSON.parse(execFileSync(PY, ["-I", REF, file], { maxBuffer: 1 << 30 }).toString());
    const js = JSON.parse(JSON.stringify(await dump(file)));
    const diffs = compare(js, py);
    if (diffs.length) bad++;
    console.log(`${diffs.length ? "BEDA" : "SAMA"}  ${path.basename(file)}  (${py.length} hlm, ${py.reduce((s, p) => s + p.chars.length, 0)} char)`);
    for (const d of diffs.slice(0, 15)) console.log("   ", d);
  }
  process.exitCode = bad ? 1 : 0;
})();
