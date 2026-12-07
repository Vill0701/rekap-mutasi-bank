// Uji tarik & lepas (event drop sintetis berisi file): file masuk daftar, non-PDF dilewati.
"use strict";
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
(async () => {
  const [html, ...files] = process.argv.slice(2);
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  const problems = [];
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
  page.on("pageerror", e => problems.push("pageerror: " + e.message));
  await page.goto("file://" + path.resolve(html));
  await page.click('input[name="bank"][value="bca"]');
  const payload = files.map(f => ({ name: path.basename(f), b64: fs.readFileSync(f).toString("base64") }));
  await page.evaluate(list => {
    const dt = new DataTransfer();
    for (const { name, b64 } of list) {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      dt.items.add(new File([bytes], name, { type: name.endsWith(".txt") ? "text/plain" : "application/pdf" }));
    }
    const target = document.querySelector("#drop");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
  }, payload);
  await page.waitForFunction(() => document.querySelectorAll("#files .badge").length > 0 &&
    !document.querySelector("#files .badge.busy, #files .badge.wait"), null, { timeout: 60000 });
  console.log("daftar:", JSON.stringify(await page.$$eval("#files .file", els => els.map(e => e.innerText.split("\n").slice(0, 2).join(" ")))));
  console.log("status:", (await page.textContent("#status")).trim(), "|", (await page.textContent("#summary")).trim());
  console.log(problems.length ? "MASALAH KONSOL:\n" + problems.join("\n") : "Konsol bersih");
  await browser.close();
})();
