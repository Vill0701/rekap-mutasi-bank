// Bandingkan jalur UOB: aplikasi UOB asli vs halaman gabungan, PDF sama, unduh Excel dari keduanya.
// Pemakaian: node uob-ui-compare.js <html-uob-asli> <html-gabungan> <folder-pdf-uob> <folder-keluaran>
"use strict";
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

(async () => {
  const [origHtml, newHtml, pdfDir, outDir] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  const files = fs.readdirSync(pdfDir).filter(f => f.endsWith(".pdf")).sort().map(f => path.join(pdfDir, f));
  const browser = await chromium.launch();
  const problems = [];

  async function run(label, html, prep) {
    const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 900 } });
    const page = await ctx.newPage();
    page.on("console", m => {
      if (m.type() === "error" || m.type() === "warning") problems.push(`${label} ${m.type()}: ${m.text()}`);
    });
    page.on("pageerror", e => problems.push(`${label} pageerror: ${e.message}`));
    await page.goto("file://" + path.resolve(html));
    await page.waitForSelector("#file-input", { state: "attached" });
    if (prep) await prep(page);
    await page.setInputFiles("#file-input", files);
    await page.waitForFunction(n => document.querySelectorAll("#files .badge").length >= n &&
      !document.querySelector("#files .badge.busy, #files .badge.wait"), files.length, { timeout: 120000 });
    const badges = await page.$$eval("#files .badge", els => els.map(e => e.textContent.trim()));
    const out = {};
    for (const mode of ["combined", "separate"]) {
      await page.check(`input[name="mode"][value="${mode}"]`);
      const n = mode === "combined" ? 1 : files.length;
      const dls = [];
      const got = new Promise(resolve => {
        page.on("download", d => {
          dls.push(d);
          if (dls.length === n) resolve();
        });
      });
      await page.click("#btn-download");
      await got;
      page.removeAllListeners("download");
      out[mode] = [];
      for (const d of dls) {
        const name = d.suggestedFilename();
        const dest = path.join(outDir, label, mode, name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        await d.saveAs(dest);
        out[mode].push(name);
      }
    }
    console.log(label, "| badge:", badges.join(", "), "| unduhan:", JSON.stringify(out));
    if (label === "gabungan") {
      await page.click("#files details summary").catch(() => {});
      await page.screenshot({ path: path.join(outDir, "uob-gabungan.png"), fullPage: true });
    }
    await ctx.close();
  }

  await run("asli", origHtml);
  await run("gabungan", newHtml, async page => {
    await page.click('input[name="bank"][value="uob"]');
  });
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
