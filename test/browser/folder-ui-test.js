// Uji "Pilih folder": file dalam subfolder, ekstensi .PDF huruf besar, file non-PDF dilewati, urutan seperti exe.
"use strict";
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const [html, folder, out] = process.argv.slice(2);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const problems = [];
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
  page.on("pageerror", e => problems.push("pageerror: " + e.message));
  await page.goto("file://" + path.resolve(html));
  await page.click('input[name="bank"][value="bca"]');
  await page.setInputFiles("#dir-input", path.resolve(folder));
  await page.waitForFunction(() => document.querySelectorAll("#files .badge").length > 0 &&
    !document.querySelector("#files .badge.busy, #files .badge.wait"), null, { timeout: 60000 });
  const names = await page.$$eval("#files .file", els => els.map(e => e.querySelector(".name, .fname, b, strong") ? e.innerText.split("\n").slice(0, 2).join(" ") : e.innerText.split("\n")[0]));
  console.log("daftar:", JSON.stringify(names));
  console.log("status:", (await page.textContent("#status")).trim(), "|", (await page.textContent("#summary")).trim());
  await page.check('input[name="mode"][value="combined"]');
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
  await dl.saveAs(out);
  console.log("unduhan:", dl.suggestedFilename());
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
