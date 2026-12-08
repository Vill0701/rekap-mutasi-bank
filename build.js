// Gabungkan src/index.html + semua script (pdf.js, worker yang di-patch, ExcelJS, parser) menjadi SATU file HTML
// yang bisa langsung dibuka di browser, tanpa instalasi dan tanpa internet.
// Pemakaian: npm run build   ->   dist/Rekap Mutasi Bank.html
//                               + index.html (salinan yang sama, halaman GitHub Pages)
"use strict";
const fs = require("fs");
const path = require("path");
const { minify } = require("terser");
const { patchWorker } = require("./worker-patch.js");

const SRC = path.join(__dirname, "src");
const OUT = path.join(__dirname, "dist", "Rekap Mutasi Bank.html");
const PAGES = path.join(__dirname, "index.html"); // GitHub Pages: Deploy from a branch, main, / (root)
const CACHE = path.join(__dirname, "build-cache");

const escapeScript = code => code.replace(/<\/script/gi, "<\\/script");

async function patchedWorkerMin() {
  const src = fs.readFileSync(path.join(__dirname, "node_modules/pdfjs-dist/build/pdf.worker.js"), "utf8");
  const patched = patchWorker(src);
  fs.mkdirSync(CACHE, { recursive: true });
  const cacheKey = path.join(CACHE, "pdf.worker.patched.src.js");
  const cacheMin = path.join(CACHE, "pdf.worker.patched.min.js");
  if (fs.existsSync(cacheKey) && fs.existsSync(cacheMin) && fs.readFileSync(cacheKey, "utf8") === patched) {
    return fs.readFileSync(cacheMin, "utf8");
  }
  const res = await minify(patched, { compress: false, mangle: true, format: { comments: false } });
  fs.writeFileSync(cacheMin, res.code);
  fs.writeFileSync(cacheKey, patched);
  return res.code;
}

(async () => {
  let html = fs.readFileSync(path.join(SRC, "index.html"), "utf8");
  const worker = await patchedWorkerMin();
  html = html.replace(/<script data-inline-worker><\/script>/, () => `<script>\n${escapeScript(worker)}\n</script>`);
  html = html.replace(/<script data-inline-json="([A-Za-z_]+)" src="([^"]+)"><\/script>/g, (_, name, src) => {
    const json = JSON.stringify(JSON.parse(fs.readFileSync(path.join(SRC, src), "utf8")));
    return `<script>\nwindow.${name} = ${escapeScript(json)};\n</script>`;
  });
  html = html.replace(/<script data-inline src="([^"]+)"><\/script>/g, (_, src) => {
    const code = fs.readFileSync(path.join(SRC, src), "utf8");
    return `<script>\n${escapeScript(code)}\n</script>`;
  });
  if (/<script[^>]+src=/.test(html) || /data-inline/.test(html)) {
    throw new Error("Masih ada <script> yang belum di-inline.");
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  fs.writeFileSync(PAGES, html);
  console.log(`OK: ${path.relative(__dirname, OUT)} (${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB)`);
  console.log(`OK: ${path.relative(__dirname, PAGES)} (salinan untuk GitHub Pages)`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
