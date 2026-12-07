/* Tampilan aplikasi: pilih bank -> masukkan PDF -> baca -> unduh / simpan Excel. */
(function () {
  "use strict";

  const pdfjsLib = window.pdfjsLib;
  const PP = window.PdfPlumber;
  const B = window.BankParsers;
  const R = window.Rekap;
  const P = window.UOBParser;
  const X = window.UOBExcel;
  const AFM = window.PM_AFM;

  const LABEL = { bca: "BCA", bni: "BNI", bri: "BRI", mandiri: "Mandiri", kopra: "Mandiri Kopra", uob: "UOB" };
  const STORE_KEY = "rekap-mutasi-bank.v1";
  const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  const $ = sel => document.querySelector(sel);
  const fileInput = $("#file-input");
  const dirInput = $("#dir-input");
  const drop = $("#drop");
  const list = $("#files");
  const listHead = $("#list-head");
  const summaryEl = $("#summary");
  const btnDownload = $("#btn-download");
  const btnFolder = $("#btn-folder");
  const statusEl = $("#status");
  const combinedName = $("#combined-name");
  const bankNote = $("#bank-note");

  /**
   * @type {{id:number, file:File, path:string, key:string[], state:'wait'|'busy'|'ok'|'warn'|'err',
   *   progress?:string, result?:object, error?:string, detail?:string, hint?:string|null}[]}
   */
  let items = [];
  let nextId = 1;
  let bankId = null;
  let gen = 0;
  let pumping = false;

  // Pilihan langkah 3 disimpan terpisah untuk bank "exe" dan UOB.
  const prefs = {
    exe: { mode: "combined", name: "Hasil Rekap.xlsx" },
    uob: { mode: "separate", name: "Rekening Koran UOB.xlsx" },
  };

  const canPickFolder = typeof window.showDirectoryPicker === "function";
  btnFolder.hidden = !canPickFolder;

  class Cancelled extends Error {}

  const tick = () => new Promise(r => setTimeout(r, 0));

  // ---------------------------------------------------------------------------------------
  // Utilitas tampilan
  // ---------------------------------------------------------------------------------------

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) {
        continue;
      }
      if (k === "class") {
        node.className = v;
      } else if (k.startsWith("on")) {
        node.addEventListener(k.slice(2), v);
      } else {
        node.setAttribute(k, v);
      }
    }
    for (const c of children.flat()) {
      if (c !== null && c !== undefined && c !== false) {
        node.append(c);
      }
    }
    return node;
  }

  // Total ditulis dengan gaya angka yang sama dengan PDF-nya (1,234.56 atau 1.234,56).
  const fmtTotal = (v, style) =>
    v === null || v === undefined || Number.isNaN(v)
      ? "-"
      : v.toLocaleString(style === "id" ? "id-ID" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function bankFamily(id) {
    return id === "uob" ? "uob" : "exe";
  }

  function loadStore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      if (s.prefs) {
        for (const fam of ["exe", "uob"]) {
          Object.assign(prefs[fam], s.prefs[fam] || {});
        }
      }
      return s;
    } catch (e) {
      return {};
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ bank: bankId, prefs }));
    } catch (e) {
      // localStorage bisa tidak tersedia (mis. mode privat) — abaikan.
    }
  }

  // ---------------------------------------------------------------------------------------
  // Urutan file: seperti sorted(Path(...).rglob("*.pdf")) di Windows (tidak peka huruf besar,
  // dibandingkan per bagian folder).
  // ---------------------------------------------------------------------------------------

  function pathKey(path) {
    return path.split("/").map(s => s.toLowerCase());
  }

  function cmpKey(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      if (a[i] !== b[i]) {
        return a[i] < b[i] ? -1 : 1;
      }
    }
    return a.length - b.length;
  }

  // ---------------------------------------------------------------------------------------
  // Daftar file
  // ---------------------------------------------------------------------------------------

  function render() {
    list.replaceChildren(...items.map(i => i.node || (i.node = renderItem(i))));
    updateControls();
  }

  function refresh(item) {
    if (!items.includes(item)) {
      return;
    }
    const node = renderItem(item);
    if (item.node) {
      item.node.replaceWith(node);
    }
    item.node = node;
    updateControls();
  }

  function refreshBadge(item) {
    const badge = item.node && item.node.querySelector(".badge");
    if (badge) {
      badge.textContent = item.progress ? `Membaca… ${item.progress}` : "Membaca…";
    }
  }

  function updateControls() {
    const ready = readyItems();
    const busy = items.some(i => i.state === "busy" || i.state === "wait");
    btnDownload.disabled = btnFolder.disabled = busy || !ready.length;
    listHead.hidden = !items.length;
    if (items.length) {
      const ok = items.filter(i => i.state === "ok" || i.state === "warn");
      const err = items.filter(i => i.state === "err").length;
      const pending = items.filter(i => i.state === "busy" || i.state === "wait").length;
      const nRows = ok.reduce((s, i) => s + resultCount(i), 0);
      const parts = [`${items.length} PDF`];
      if (ok.length) {
        parts.push(`${ok.length} terbaca (${nRows} transaksi)`);
      }
      if (err) {
        parts.push(`${err} gagal`);
      }
      if (pending) {
        parts.push(bankId ? `${pending} sedang diproses` : `${pending} menunggu pilihan bank`);
      }
      summaryEl.replaceChildren(...parts.flatMap((p, i) => (i ? [" · ", p] : [el("b", {}, p)])));
    }
    if (!busy && !statusEl.dataset.keep) {
      setStatus(items.length && !ready.length && bankId ? "Belum ada PDF yang berhasil dibaca." : "");
    }
  }

  function resultCount(item) {
    const r = item.result;
    if (!r) {
      return 0;
    }
    return r.bank === "uob" ? r.stmt.transactions.length : r.rows.length;
  }

  function readyItems() {
    return items.filter(i => (i.state === "ok" || i.state === "warn") && i.result && i.result.bank === bankId);
  }

  function renderItem(item) {
    const badge = {
      wait: ["wait", bankId ? "Menunggu…" : "Pilih bank dulu"],
      busy: ["busy", item.progress ? `Membaca… ${item.progress}` : "Membaca…"],
      ok: ["ok", "✓ OK"],
      warn: ["warn", "⚠ Perlu dicek"],
      err: ["err", item.locked ? "🔒 Terkunci" : "✗ Gagal"],
    }[item.state];
    const folder = item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/") + 1) : "";
    const top = el(
      "div",
      { class: "file-top" },
      el("span", { class: `badge ${badge[0]}` }, badge[1]),
      el("span", { class: "fname" }, folder ? el("small", {}, folder) : null, item.file.name),
      el("button", { class: "icon-btn", title: "Hapus dari daftar", "aria-label": `Hapus ${item.file.name}`, onclick: () => remove(item.id) }, "×")
    );
    const node = el("li", { class: "file" }, top);

    if (item.state === "err") {
      node.append(
        el(
          "div",
          { class: "notes err" },
          el("div", {}, item.error),
          item.detail ? el("div", {}, el("code", {}, item.detail)) : null
        )
      );
      if (item.locked) {
        const input = el("input", {
          type: "password",
          placeholder: "Password PDF",
          autocomplete: "off",
          "aria-label": `Password ${item.file.name}`,
        });
        node.append(
          el(
            "form",
            {
              class: "pw-form",
              onsubmit: e => {
                e.preventDefault();
                if (!input.value) {
                  input.focus();
                  return;
                }
                item.password = input.value;
                item.locked = null;
                item.state = "wait";
                refresh(item);
                pump();
              },
            },
            input,
            el("button", { type: "submit", class: "secondary" }, "Buka PDF")
          )
        );
      }
    } else if (item.result && item.result.bank === "uob") {
      renderUob(node, item.result.stmt);
    } else if (item.result) {
      renderBank(node, item.result);
    }
    if (item.hint && item.hint !== bankId) {
      node.append(
        el(
          "div",
          { class: "notes info" },
          `PDF ini sepertinya dari ${LABEL[item.hint]}. `,
          el("button", { type: "button", class: "link", onclick: () => setBank(item.hint, true) }, `Pakai parser ${LABEL[item.hint]}`)
        )
      );
    }
    return node;
  }

  // ---- BCA / BNI / BRI / Mandiri / Kopra ----

  function renderBank(node, res) {
    const { rows, check, totals } = res;
    const meta = (label, value) => el("span", {}, `${label}: `, el("b", {}, value));
    let cek = "-";
    if (rows.length) {
      cek = !check.checked ? "tidak bisa dicek" : check.ok === check.checked ? `✓ nyambung (${check.checked} baris)` : `${check.checked - check.ok} baris tidak nyambung`;
    }
    node.append(
      el(
        "div",
        { class: "meta" },
        meta("Transaksi", String(rows.length)),
        meta("Total Mutasi DB", fmtTotal(totals.db, totals.style)),
        meta("Total Mutasi CR", fmtTotal(totals.cr, totals.style)),
        meta("Cek saldo", cek)
      )
    );
    const warns = [];
    if (!rows.length) {
      warns.push("Tidak ada transaksi yang terbaca dari PDF ini (exe juga menghasilkan 0 baris untuk PDF ini).");
    } else if (check.checked && check.ok < check.checked) {
      warns.push(`Saldo tidak nyambung di ${check.checked - check.ok} baris (ditandai merah di pratinjau). Cocokkan dengan PDF aslinya.`);
    }
    const nn = res.nonNumeric || [];
    if (nn.length) {
      const ex = nn
        .slice(0, 3)
        .map(x => `baris ${x.row + 1} ${x.col}: "${x.text.replace(/\s+/g, " ").trim()}"`)
        .join("; ");
      warns.push(
        `${nn.length} nominal tidak bisa dibaca sebagai angka, jadi di Excel tetap berupa teks (${ex}${nn.length > 3 ? "; …" : ""}).`
      );
    }
    if (warns.length) {
      node.append(el("ul", { class: "notes warn" }, warns.map(w => el("li", {}, w))));
    }
    if (rows.length && check.checked && check.swapped && check.ok > 0) {
      node.append(
        el(
          "div",
          { class: "notes info" },
          "Catatan: menurut perhitungan saldo, isi kolom Mutasi DB dan Mutasi CR tampak tertukar. " +
            "Ini perilaku bawaan exe, dan kolom di Excel tetap diisi sama seperti exe."
        )
      );
    }
    if (rows.length) {
      node.append(renderBankPreview(res));
    }
  }

  function renderBankPreview(res) {
    const cfg = B.BANKS[res.bank];
    const cols = cfg.headers.filter(h => h !== "NAMA FILE");
    const amount = new Set(R.AMOUNT_COLS);
    const details = el("details", {}, el("summary", {}, `Lihat ${res.rows.length} transaksi`));
    details.addEventListener("toggle", () => {
      if (!details.open || details.querySelector("table")) {
        return;
      }
      const bad = new Set(res.check.bad);
      const head = el("tr", {}, el("th", {}, "No"), cols.map(h => el("th", {}, h)));
      const body = res.rows.map((r, i) =>
        el(
          "tr",
          bad.has(i) ? { class: "bad", title: "Saldo tidak nyambung dengan baris sebelumnya" } : {},
          el("td", { class: "num" }, String(i + 1)),
          cols.map(h => {
            const v = r[h] === null || r[h] === undefined ? "" : String(r[h]);
            return el("td", { class: amount.has(h) ? "num" : h === "Keterangan" ? "pre" : "nowrap" }, v);
          })
        )
      );
      details.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, head), el("tbody", {}, body))));
    });
    return details;
  }

  // ---- UOB (tampilan sama dengan converter UOB) ----

  const fmtDate = d =>
    d ? `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}` : "-";
  const fmtDateTime = d =>
    d
      ? `${fmtDate(d)} ${[d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(n => String(n).padStart(2, "0")).join(":")}`
      : "";
  function fmtAmount(v, stmt) {
    if (v === null || v === undefined) {
      return "-";
    }
    const dec = stmt.currency !== "IDR" || stmt.transactions.some(t => [t.deposit, t.withdrawal, t.balance].some(P.hasDecimals));
    return P.amountToNumber(v).toLocaleString("id-ID", { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 });
  }

  function renderUob(node, s) {
    const meta = (label, value) => el("span", {}, `${label}: `, el("b", {}, value || "-"));
    node.append(
      el(
        "div",
        { class: "meta" },
        meta("Rekening", [s.accountNumber, s.accountName, s.currency].filter(Boolean).join(" · ")),
        meta("Periode", `${fmtDate(s.periodStart)} – ${fmtDate(s.periodEnd)}`),
        meta("Transaksi", String(s.transactions.length)),
        meta("Kredit", fmtAmount(P.totalDeposits(s), s)),
        meta("Debit", fmtAmount(P.totalWithdrawals(s), s)),
        meta("Saldo akhir", fmtAmount(P.closingBalance(s), s))
      )
    );
    if (s.warnings.length) {
      node.append(el("ul", { class: "notes warn" }, s.warnings.map(w => el("li", {}, w))));
    }
    if (s.transactions.length) {
      node.append(renderUobPreview(s));
    }
  }

  function renderUobPreview(s) {
    const details = el("details", {}, el("summary", {}, `Lihat ${s.transactions.length} transaksi`));
    details.addEventListener("toggle", () => {
      if (!details.open || details.querySelector("table")) {
        return;
      }
      const head = el("tr", {}, ["No", "Tgl Statement", "Tgl Transaksi", "Keterangan", "Kredit", "Debit", "Saldo"].map(h => el("th", {}, h)));
      const rows = s.transactions.map((t, i) => {
        const prev = s.transactions[i - 1];
        const bad = prev && prev.balance + t.deposit - t.withdrawal !== t.balance;
        return el(
          "tr",
          bad ? { class: "bad", title: "Saldo tidak cocok dengan baris sebelumnya" } : {},
          el("td", { class: "num" }, String(i + 1)),
          el("td", { class: "nowrap" }, fmtDate(t.statementDate)),
          el("td", { class: "nowrap" }, t.transactionDate ? fmtDateTime(t.transactionDate) : t.transactionDateText),
          el("td", {}, t.description),
          el("td", { class: "num" }, fmtAmount(t.deposit, s)),
          el("td", { class: "num" }, fmtAmount(t.withdrawal, s)),
          el("td", { class: "num" }, fmtAmount(t.balance, s))
        );
      });
      details.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, head), el("tbody", {}, rows))));
    });
    return details;
  }

  // ---------------------------------------------------------------------------------------
  // Menambah / menghapus file
  // ---------------------------------------------------------------------------------------

  function remove(id) {
    items = items.filter(i => i.id !== id);
    render();
  }

  function addFiles(entries) {
    // entries: [{file, path}]
    const pdfs = entries.filter(e => /\.pdf$/i.test(e.file.name));
    const skipped = entries.length - pdfs.length;
    let added = 0;
    for (const { file, path } of pdfs) {
      const dup = items.some(i => i.path === path && i.file.size === file.size && i.file.lastModified === file.lastModified);
      if (dup) {
        continue;
      }
      items.push({ id: nextId++, file, path, key: pathKey(path), state: "wait" });
      added++;
    }
    items.sort((a, b) => cmpKey(a.key, b.key));
    clearStatus();
    render();
    if (skipped && !added && !pdfs.length) {
      setStatus("Tidak ada file PDF di pilihan tersebut.", "err", true);
    } else if (skipped) {
      setStatus(`${skipped} file bukan PDF dilewati.`, "", true);
    }
    pump();
  }

  // ---------------------------------------------------------------------------------------
  // Pemrosesan (satu per satu, berurutan)
  // ---------------------------------------------------------------------------------------

  async function pump() {
    if (pumping || !bankId) {
      updateControls();
      return;
    }
    pumping = true;
    try {
      for (;;) {
        const item = items.find(i => i.state === "wait");
        if (!item || !bankId) {
          break;
        }
        try {
          await processItem(item, gen, bankId);
        } catch (e) {
          // Jangan sampai satu file macet di status "Membaca…".
          console.error(e);
          item.state = "err";
          item.error = `Error tak terduga: ${e && e.message ? e.message : e}`;
          item.detail = null;
          item.progress = "";
          refresh(item);
        }
      }
    } finally {
      pumping = false;
      updateControls();
    }
  }

  function errorText(e, bank) {
    const name = e && e.name;
    if (name === "PasswordException") {
      return { error: "PDF ini dikunci dengan password, tidak bisa dibaca.", detail: null };
    }
    if (name === "InvalidPDFException" || name === "MissingPDFException") {
      return { error: "File ini bukan PDF yang valid atau rusak.", detail: null };
    }
    if (bank === "uob") {
      if (e instanceof P.ParseError) {
        return { error: e.message, detail: null };
      }
      console.error(e);
      return { error: `Error tak terduga: ${e && e.message ? e.message : e}`, detail: null };
    }
    const expected = e instanceof B.PyError || e instanceof PP.PlumberError;
    if (!expected) {
      console.error(e);
    }
    return {
      error: expected
        ? `Format PDF tidak cocok dengan parser ${LABEL[bank]} — program exe juga gagal memproses file ini, jadi file ini tidak dimasukkan ke Excel.`
        : `Error tak terduga saat membaca PDF dengan parser ${LABEL[bank]}.`,
      detail: B.describeError(e),
    };
  }

  async function processItem(item, myGen, bank) {
    const stale = () => myGen !== gen || !items.includes(item);
    item.state = "busy";
    item.progress = "";
    item.result = null;
    item.error = item.detail = null;
    item.hint = null;
    item.locked = null;
    refresh(item);
    await tick();
    let needHint = false;
    // pdf.js yang sama, tetapi memakai password yang diisi pengguna (bila ada) dan mencatat bila PDF
    // ternyata dikunci password (parser UOB mengubah error itu menjadi ParseError biasa).
    let pwCode = null;
    // (defineProperty, bukan assignment: getDocument di pdfjsLib hanya punya getter.)
    const lib = Object.create(pdfjsLib, {
      getDocument: {
        value(params) {
          const task = pdfjsLib.getDocument(item.password ? { ...params, password: item.password } : params);
          task.promise.catch(e => {
            if (e && e.name === "PasswordException") {
              pwCode = e.code;
            }
          });
          return task;
        },
      },
    });
    try {
      const data = new Uint8Array(await item.file.arrayBuffer());
      if (bank === "uob") {
        const stmt = await P.parseStatement(lib, data, item.file.name);
        if (stale()) {
          return;
        }
        item.result = { bank, stmt };
        item.state = stmt.warnings.length ? "warn" : "ok";
        needHint = !stmt.transactions.length;
      } else {
        const cfg = B.BANKS[bank];
        let doc = null;
        let rows;
        try {
          doc = await PP.openDocument(lib, data, AFM);
          const numPages = doc.numPages;
          const loadPage = doc.page.bind(doc);
          doc.page = async i => {
            if (stale()) {
              throw new Cancelled();
            }
            item.progress = numPages > 1 ? `hal. ${i + 1}/${numPages}` : "";
            refreshBadge(item);
            await tick();
            return loadPage(i);
          };
          rows = await cfg.parse(doc, item.file.name);
        } finally {
          if (doc) {
            await doc.destroy();
          }
        }
        if (stale()) {
          return;
        }
        const check = R.checkSaldo(rows);
        const nonNumeric = R.nonNumericAmounts(rows);
        item.result = { bank, rows, check, totals: R.totals(rows), nonNumeric };
        item.state = !rows.length || (check.checked && check.ok < check.checked) || nonNumeric.length ? "warn" : "ok";
        needHint = !rows.length;
      }
    } catch (e) {
      if (e instanceof Cancelled || stale()) {
        return;
      }
      if (pwCode !== null) {
        item.state = "err";
        item.locked = pwCode === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD ? "wrong" : "need";
        item.error =
          item.locked === "wrong"
            ? "Password salah, coba lagi."
            : "PDF ini dikunci dengan password. Isi password-nya untuk membuka (password tidak disimpan).";
        item.detail = null;
        item.progress = "";
        refresh(item);
        return;
      }
      Object.assign(item, errorText(e, bank));
      item.state = "err";
      needHint = true;
    }
    if (needHint) {
      item.hint = await detectBank(item.file, item.password);
      if (stale()) {
        return;
      }
    }
    item.progress = "";
    refresh(item);
  }

  // Tebak bank dari teks halaman pertama (hanya untuk saran bila PDF gagal / kosong).
  async function detectBank(file, password) {
    let doc = null;
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      doc = await pdfjsLib.getDocument({ data, password, verbosity: 0, isEvalSupported: false }).promise;
      const page = await doc.getPage(1);
      const tc = await page.getTextContent();
      const text = tc.items.map(i => i.str).join(" ");
      const found = [];
      if (/\bUOB\b/i.test(text)) {
        found.push("uob");
      }
      if (/\bkopra\b/i.test(text)) {
        found.push("kopra");
      } else if (/\bmandiri\b/i.test(text)) {
        found.push("mandiri");
      }
      if (/\bBCA\b|Bank Central Asia/i.test(text)) {
        found.push("bca");
      }
      if (/\bBNI\b|Bank Negara Indonesia/i.test(text)) {
        found.push("bni");
      }
      if (/\bBRI\b|Bank Rakyat Indonesia|\bBRImo\b/i.test(text)) {
        found.push("bri");
      }
      return found.length === 1 ? found[0] : null;
    } catch (e) {
      return null;
    } finally {
      if (doc) {
        doc.destroy();
      }
    }
  }

  // ---------------------------------------------------------------------------------------
  // Pilihan bank
  // ---------------------------------------------------------------------------------------

  function storeUiPrefs() {
    if (!bankId) {
      return;
    }
    const p = prefs[bankFamily(bankId)];
    p.mode = document.querySelector('input[name="mode"]:checked')?.value || p.mode;
    p.name = combinedName.value;
  }

  function applyUiPrefs() {
    const fam = bankFamily(bankId);
    const p = prefs[fam];
    const radio = document.querySelector(`input[name="mode"][value="${p.mode}"]`);
    if (radio) {
      radio.checked = true;
    }
    combinedName.value = p.name;
    if (fam === "uob") {
      $("#mode-combined-desc").textContent = "Satu sheet per PDF (nama sheet = nama file PDF), plus sheet Ringkasan.";
    } else {
      const cfg = B.BANKS[bankId];
      $("#mode-combined-desc").textContent = `Seperti exe: satu sheet "${cfg.sheet}" berisi transaksi dari semua PDF, berurutan sesuai nama file. Nominal berupa angka.`;
    }
  }

  function setBank(id, fromHint) {
    if (id === bankId) {
      return;
    }
    storeUiPrefs();
    bankId = id;
    const radio = document.querySelector(`input[name="bank"][value="${id}"]`);
    if (radio && !radio.checked) {
      radio.checked = true;
    }
    applyUiPrefs();
    bankNote.textContent =
      id === "uob"
        ? "UOB: PDF Account Activities dari UOB Infinity."
        : `${LABEL[id]}: hasil dibuat dengan logika yang sama persis dengan ${B.BANKS[id].exe}.`;
    saveStore();
    gen++;
    for (const item of items) {
      item.state = "wait";
      item.result = null;
      item.error = item.detail = null;
      item.hint = null;
      item.progress = "";
      item.node = null;
    }
    clearStatus();
    render();
    if (fromHint) {
      $("#step1").scrollIntoView({ behavior: "smooth", block: "start" });
    }
    pump();
  }

  for (const radio of document.querySelectorAll('input[name="bank"]')) {
    radio.addEventListener("change", () => radio.checked && setBank(radio.value));
  }

  // ---------------------------------------------------------------------------------------
  // Buat Excel
  // ---------------------------------------------------------------------------------------

  function setStatus(msg, kind = "", keep = false) {
    statusEl.textContent = msg;
    statusEl.className = kind;
    if (keep) {
      statusEl.dataset.keep = "1";
    }
  }
  function clearStatus() {
    delete statusEl.dataset.keep;
    setStatus("");
  }

  function cleanName(name) {
    return name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_").trim();
  }

  function uniqueNames(outs) {
    const seen = new Map();
    for (const o of outs) {
      const key = o.name.toLowerCase();
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n > 1) {
        o.name = o.name.replace(/\.xlsx$/i, "") + ` (${n}).xlsx`;
      }
    }
    return outs;
  }

  function outputs() {
    const ready = readyItems();
    if (!ready.length) {
      return [];
    }
    storeUiPrefs();
    saveStore();
    const mode = document.querySelector('input[name="mode"]:checked').value;
    const baseName = i => cleanName(i.file.name.replace(/\.pdf$/i, "")) || "Mutasi";
    if (bankId === "uob") {
      if (mode === "combined") {
        let name = cleanName(combinedName.value) || "Rekening Koran UOB.xlsx";
        if (!/\.xlsx$/i.test(name)) {
          name += ".xlsx";
        }
        return [{ name, kind: "uob", statements: ready.map(i => i.result.stmt) }];
      }
      return uniqueNames(ready.map(i => ({ name: baseName(i) + ".xlsx", kind: "uob", statements: [i.result.stmt] })));
    }
    const cfg = B.BANKS[bankId];
    if (mode === "combined") {
      let name = cleanName(combinedName.value) || "Hasil Rekap.xlsx";
      if (!/\.xlsx$/i.test(name)) {
        name += ".xlsx";
      }
      return [{ name, kind: "bank", cfg, groups: ready.map(i => ({ rows: i.result.rows })) }];
    }
    return uniqueNames(
      ready
        .filter(i => i.result.rows.length)
        .map(i => ({ name: baseName(i) + ".xlsx", kind: "bank", cfg, groups: [{ rows: i.result.rows }] }))
    );
  }

  async function build(out) {
    const buf =
      out.kind === "uob"
        ? await X.buildExcel(window.ExcelJS, out.statements)
        : await R.buildExcel(window.ExcelJS, out.cfg, out.groups);
    return new Blob([buf], { type: XLSX_TYPE });
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function run(action) {
    const outs = outputs();
    if (!outs.length) {
      setStatus("Tidak ada transaksi untuk dibuat Excel.", "err", true);
      return;
    }
    btnDownload.disabled = btnFolder.disabled = true;
    clearStatus();
    try {
      const done = await action(outs);
      if (done) {
        setStatus(`✓ ${done}`, "ok", true);
      }
    } catch (e) {
      console.error(e);
      setStatus(`✗ ${e.message || e}`, "err", true);
    } finally {
      updateControls();
    }
  }

  btnDownload.addEventListener("click", () =>
    run(async outs => {
      for (const [i, out] of outs.entries()) {
        setStatus(`Membuat ${out.name}…`);
        download(await build(out), out.name);
        // Jeda kecil agar browser tidak memblokir unduhan beruntun.
        if (i < outs.length - 1) {
          await new Promise(r => setTimeout(r, 400));
        }
      }
      return outs.length === 1 ? `${outs[0].name} diunduh ke folder Downloads.` : `${outs.length} file Excel diunduh ke folder Downloads.`;
    })
  );

  btnFolder.addEventListener("click", () =>
    run(async outs => {
      let dir;
      try {
        dir = await window.showDirectoryPicker({ id: "rekap-mutasi-excel", mode: "readwrite" });
      } catch (e) {
        if (e.name === "AbortError") {
          return null;
        }
        throw e;
      }
      const failed = [];
      for (const out of outs) {
        setStatus(`Menyimpan ${out.name}…`);
        try {
          const handle = await dir.getFileHandle(out.name, { create: true });
          const w = await handle.createWritable();
          await w.write(await build(out));
          await w.close();
        } catch (e) {
          console.error(e);
          failed.push(out.name);
        }
      }
      if (failed.length) {
        throw new Error(`Tidak bisa menyimpan (file Excel sedang dibuka?): ${failed.join(", ")}`);
      }
      return `${outs.length} file Excel disimpan di folder "${dir.name}".`;
    })
  );

  // ---------------------------------------------------------------------------------------
  // Input file & folder
  // ---------------------------------------------------------------------------------------

  $("#btn-files").addEventListener("click", () => fileInput.click());
  $("#btn-dir").addEventListener("click", () => dirInput.click());

  fileInput.addEventListener("change", () => {
    addFiles([...fileInput.files].map(file => ({ file, path: file.name })));
    fileInput.value = "";
  });
  dirInput.addEventListener("change", () => {
    addFiles([...dirInput.files].map(file => ({ file, path: file.webkitRelativePath || file.name })));
    dirInput.value = "";
  });

  async function entriesFromDrop(dt) {
    // webkitGetAsEntry harus dipanggil langsung di event drop (sebelum await).
    const roots = [...(dt.items || [])].map(it => (it.kind === "file" && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null));
    if (!roots.length || roots.some(r => !r)) {
      return [...dt.files].map(file => ({ file, path: file.name }));
    }
    const out = [];
    async function walk(entry, prefix) {
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        out.push({ file, path: prefix + file.name });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) {
            break;
          }
          for (const e of batch) {
            await walk(e, prefix + entry.name + "/");
          }
        }
      }
    }
    for (const r of roots) {
      await walk(r, "");
    }
    return out;
  }

  for (const ev of ["dragenter", "dragover"]) {
    drop.addEventListener(ev, e => {
      e.preventDefault();
      drop.classList.add("over");
    });
  }
  for (const ev of ["dragleave", "drop"]) {
    drop.addEventListener(ev, () => drop.classList.remove("over"));
  }
  function onDrop(e) {
    e.preventDefault();
    const pending = entriesFromDrop(e.dataTransfer);
    pending.then(addFiles, err => {
      console.error(err);
      setStatus("Gagal membaca file yang dijatuhkan.", "err", true);
    });
  }
  drop.addEventListener("drop", e => {
    e.stopPropagation();
    onDrop(e);
  });
  // PDF yang dijatuhkan di luar kotak jangan sampai membuka PDF di tab ini.
  window.addEventListener("dragover", e => e.preventDefault());
  window.addEventListener("drop", e => {
    if (!drop.contains(e.target)) {
      onDrop(e);
    }
  });

  $("#btn-clear").addEventListener("click", () => {
    items = [];
    gen++;
    clearStatus();
    render();
  });
  combinedName.addEventListener("focus", () => {
    document.querySelector('input[name="mode"][value="combined"]').checked = true;
  });
  for (const r of document.querySelectorAll('input[name="mode"]')) {
    r.addEventListener("change", () => {
      storeUiPrefs();
      saveStore();
    });
  }

  // ---------------------------------------------------------------------------------------
  // Mulai
  // ---------------------------------------------------------------------------------------

  const stored = loadStore();
  if (stored.bank && LABEL[stored.bank]) {
    setBank(stored.bank);
  } else {
    applyUiPrefsDefault();
  }
  render();

  function applyUiPrefsDefault() {
    const radio = document.querySelector('input[name="mode"][value="combined"]');
    radio.checked = true;
    combinedName.value = prefs.exe.name;
    $("#mode-combined-desc").textContent = "Sama seperti exe: satu sheet berisi transaksi dari semua PDF, berurutan sesuai nama file.";
  }
})();
