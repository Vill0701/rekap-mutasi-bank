// Uji tampilan di Chromium: tiap bank -> pilih bank, masukkan PDF, tunggu, unduh Excel.
// Pemakaian: node test/ui-test.js <folder-pdf-bank> <folder-keluaran>
"use strict";
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const HTML = path.join(__dirname, "..", "dist", "Rekap Mutasi Bank.html");

(async () => {
  const [pdfDir, outDir] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const problems = [];
  page.on("console", m => {
    if (m.type() === "error" || m.type() === "warning") problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", e => problems.push(`pageerror: ${e.message}`));
  await page.goto("file://" + HTML);
  await page.waitForSelector("#btn-files");

  const waitIdle = async () => {
    await page.waitForFunction(() => !document.querySelector(".badge.busy, .badge.wait"), null, { timeout: 120000 });
  };

  for (const bank of ["bca", "bni", "bri", "mandiri", "kopra"]) {
    const t0 = Date.now();
    await page.click(`input[name="bank"][value="${bank}"]`);
    if (await page.isVisible("#btn-clear")) await page.click("#btn-clear");
    const files = fs.readdirSync(pdfDir).filter(f => f.startsWith(bank + "_")).map(f => path.join(pdfDir, f));
    await page.setInputFiles("#file-input", files);
    await waitIdle();
    const badges = await page.$$eval(".file .badge", els => els.map(e => e.textContent));
    const summary = await page.textContent("#summary");
    // mode gabungan (seperti exe)
    await page.check('input[name="mode"][value="combined"]');
    await page.uncheck("#opt-numeric");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
    const name = dl.suggestedFilename();
    await dl.saveAs(path.join(outDir, `${bank}.xlsx`));
    // opsi angka
    await page.check("#opt-numeric");
    const [dl2] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
    await dl2.saveAs(path.join(outDir, `${bank}.numeric.xlsx`));
    await page.uncheck("#opt-numeric");
    console.log(`${bank}: ${summary.trim()} | badge: ${badges.join(", ")} | unduhan: ${name} | ${Date.now() - t0} ms`);
  }
  // tangkapan layar: kartu pertama dibuka pratinjaunya
  await page.click(".file details summary");
  await page.screenshot({ path: path.join(outDir, "screenshot.png"), fullPage: true });

  // ganti bank saat ada file -> file dibaca ulang (harus gagal karena PDF Kopra dibaca parser BCA)
  await page.click('input[name="bank"][value="bca"]');
  await waitIdle();
  const after = await page.$$eval(".file", els => els.map(e => e.querySelector(".badge").textContent + " | " + e.innerText.split("\n").slice(1, 4).join(" / ")));
  console.log("ganti bank ->", after);
  await page.screenshot({ path: path.join(outDir, "screenshot-gagal.png"), fullPage: true });
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
