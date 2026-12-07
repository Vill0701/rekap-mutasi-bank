// Pastikan halaman tidak menghubungi jaringan sama sekali (semua request selain file:/data:/blob: dicatat & diblok).
"use strict";
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const [html, pdf] = process.argv.slice(2);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true });
  const external = [];
  await ctx.route("**/*", route => {
    const u = route.request().url();
    if (/^(file|data|blob):/.test(u)) return route.continue();
    external.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  const problems = [];
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
  page.on("pageerror", e => problems.push("pageerror: " + e.message));
  page.on("request", r => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
  await page.goto("file://" + path.resolve(html));
  await page.click('input[name="bank"][value="bca"]');
  await page.setInputFiles("#file-input", path.resolve(pdf));
  await page.waitForFunction(() => document.querySelectorAll("#files .badge").length > 0 &&
    !document.querySelector("#files .badge.busy, #files .badge.wait"), null, { timeout: 60000 });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
  console.log("unduhan:", dl.suggestedFilename(), "| badge:", await page.textContent("#files .badge"));
  console.log(external.length ? "REQUEST JARINGAN:\n" + [...new Set(external)].join("\n") : "Tidak ada request jaringan");
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
