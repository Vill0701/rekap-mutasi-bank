// Uji kecepatan PDF besar di browser. Pemakaian: node test/browser/big-ui-test.js "dist/Rekap Mutasi Bank.html" <folder berisi {bank}_besar.pdf>
"use strict";
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const [html, dir] = process.argv.slice(2);
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  const problems = [];
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
  page.on("pageerror", e => problems.push("pageerror: " + e.message));
  await page.goto("file://" + path.resolve(html));
  for (const bank of ["bca", "bni", "bri", "mandiri", "kopra"]) {
    await page.click(`input[name="bank"][value="${bank}"]`);
    if (await page.isVisible("#btn-clear")) await page.click("#btn-clear");
    const t0 = Date.now();
    await page.setInputFiles("#file-input", path.resolve(dir, `${bank}_besar.pdf`));
    await page.waitForFunction(() => document.querySelectorAll("#files .badge").length > 0 &&
      !document.querySelector("#files .badge.busy, #files .badge.wait"), null, { timeout: 120000 });
    const t1 = Date.now();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
    await dl.path();
    console.log(bank, (await page.textContent("#summary")).trim(), "| baca", t1 - t0, "ms | Excel", Date.now() - t1, "ms");
  }
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
