// Bandingkan parser bank: exe asli (bytecode pyc, Python 3.8) vs versi JS.
// Pemakaian: node test/diff-bank.js <bank> file.pdf [...]
"use strict";
const { execFileSync } = require("child_process");
const path = require("path");
const { runBank } = require("./run-bank.js");

// Python 3.8 dengan pdfplumber 0.11.5 (versi yang sama dengan isi exe).
const PY = process.env.PY38 || "python3.8";
// Folder hasil ekstrak exe (pyinstxtractor-ng), berisi extracted/<nama exe>/...pyc — lihat test/py/run_orig.py.
const EXE_DIR = process.env.EXE_DIR || ".";
const RUN = path.join(__dirname, "py", "run_orig.py");

(async () => {
  const [bank, ...files] = process.argv.slice(2);
  const py = JSON.parse(execFileSync(PY, ["-I", RUN, EXE_DIR, bank, ...files], { maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] }).toString());
  const js = await runBank(bank, files);
  let bad = 0;
  for (let i = 0; i < files.length; i++) {
    const a = js.files[i];
    const b = py.files[i];
    // Untuk file yang gagal, cukup jenis exception-nya yang sama (teks pesan boleh beda).
    const norm = x => (x.error ? { file: x.file, error: String(x.error).split(":")[0] } : x);
    const same = JSON.stringify(norm(a)) === JSON.stringify(norm(b));
    if (!same) {
      bad++;
    }
    const desc = b.error ? `error py=${b.error}` : `${b.rows.length} baris`;
    console.log(`${same ? "SAMA" : "BEDA"}  ${bank}  ${a.file}  (${desc})`);
    if (!same) {
      if (a.error || b.error) {
        console.log("   js:", a.error || `${a.rows.length} baris`);
        console.log("   py:", b.error || `${b.rows.length} baris`);
      } else {
        const n = Math.max(a.rows.length, b.rows.length);
        let shown = 0;
        for (let r = 0; r < n && shown < 8; r++) {
          if (JSON.stringify(a.rows[r]) !== JSON.stringify(b.rows[r])) {
            console.log(`   baris ${r}: js=${JSON.stringify(a.rows[r])}`);
            console.log(`   ${" ".repeat(String(r).length + 6)} py=${JSON.stringify(b.rows[r])}`);
            shown++;
          }
        }
      }
    }
  }
  process.exitCode = bad ? 1 : 0;
})();
