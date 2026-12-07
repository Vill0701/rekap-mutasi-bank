// Memuat pdf.js (build yang sama dengan versi web) + worker yang sudah di-patch, untuk pengujian di Node.
"use strict";
const fs = require("fs");
const path = require("path");
const { patchWorker } = require("../worker-patch.js");

const ROOT = path.join(__dirname, "..");
const CACHE = path.join(ROOT, "test", ".cache");

function loadPdfjs() {
  if (process.env.WORKER === "min") {
    // Uji worker hasil build (sudah di-minify) — harus dijalankan setelah `npm run build`.
    globalThis.pdfjsWorker = require(path.join(ROOT, "build-cache/pdf.worker.patched.min.js"));
    return require(path.join(ROOT, "node_modules/pdfjs-dist/build/pdf.js"));
  }
  fs.mkdirSync(CACHE, { recursive: true });
  const workerSrc = fs.readFileSync(path.join(ROOT, "node_modules/pdfjs-dist/build/pdf.worker.js"), "utf8");
  const patched = patchWorker(workerSrc);
  const out = path.join(CACHE, "pdf.worker.patched.js");
  if (!fs.existsSync(out) || fs.readFileSync(out, "utf8") !== patched) fs.writeFileSync(out, patched);
  globalThis.pdfjsWorker = require(out);
  const pdfjsLib = require(path.join(ROOT, "node_modules/pdfjs-dist/build/pdf.js"));
  return pdfjsLib;
}

module.exports = { loadPdfjs };
