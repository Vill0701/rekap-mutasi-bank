// Uji PDF berpassword: form password muncul, password salah ditolak, password benar -> terbaca.
"use strict";
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const [html, bank, outFile, ...files] = process.argv.slice(2);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const problems = [];
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
  page.on("pageerror", e => problems.push("pageerror: " + e.message));
  await page.goto("file://" + path.resolve(html));
  await page.click(`input[name="bank"][value="${bank}"]`);
  await page.setInputFiles("#file-input", files.map(f => path.resolve(f)));
  const idle = () => page.waitForFunction(() => document.querySelectorAll("#files .badge").length > 0 &&
    !document.querySelector("#files .badge.busy, #files .badge.wait"), null, { timeout: 60000 });
  const show = async label => console.log(label, JSON.stringify(await page.$$eval("#files .file", els =>
    els.map(e => e.innerText.replace(/\n+/g, " / ").slice(0, 110)))));
  await idle();
  await show("awal:");
  console.log("jumlah form password:", await page.locator(".pw-form").count());
  // password salah pada form pertama
  await page.locator(".pw-form input").first().fill("salah");
  await page.locator(".pw-form button").first().click();
  await idle();
  await show("salah:");
  await page.screenshot({ path: path.join(path.dirname(outFile), `pw-${bank}.png`), fullPage: true });
  // password benar pada semua form
  while (await page.locator(".pw-form").count()) {
    await page.locator(".pw-form input").first().fill("rahasia");
    await page.locator(".pw-form input").first().press("Enter");
    await idle();
  }
  await show("benar:");
  await page.check('input[name="mode"][value="combined"]');
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
  await dl.saveAs(outFile);
  console.log("unduhan:", dl.suggestedFilename());
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
