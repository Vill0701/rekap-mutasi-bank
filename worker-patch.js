// Patch kecil untuk pdf.worker.js (pdf.js 3.11.174) agar worker ikut mengirim data mentah
// yang dibutuhkan untuk meniru pdfminer.six / pdfplumber persis seperti program exe:
//  1. GetPage  : MediaBox mentah + MediaBox ternormalisasi.
//  2. Font     : info "pm" (BaseFont, /Widths mentah, FirstChar, Descent, W/DW, FontMatrix, ...).
//  3. Glyph    : CID (kode lebar) tiap glyph untuk font komposit.
//  4. Operator " (nextLineSetSpacingShowText): diberi penanda, karena pdfminer TIDAK
//     memindahkan baris untuk operator ini (perilaku pdfminer yang harus ditiru).
//  5. Tokenizer content stream seperti pdfminer: kata perintah tidak dipecah secara
//     "greedy" (mis. "Qq" = 1 perintah tak dikenal), dan kata perintah terakhir yang
//     berakhir tepat di EOF (tanpa spasi/pemisah) diabaikan, sama seperti pdfminer.
//     Hanya untuk getOperatorList; getTextContent (dipakai parser UOB) tetap standar.
// Setiap penggantian wajib cocok tepat satu kali; kalau tidak, build gagal (lebih aman).
"use strict";

const PM_DATA_JSON = JSON.stringify(require("./src/pm-unicode-data.json"));

const PM_FONT_INFO_FN = String.raw`
function __pmNum(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function __pmName(v) {
  if (v instanceof _primitives.Name) {
    return v.name;
  }
  return typeof v === "string" ? v : null;
}
function __pmNumArray(xref, arr) {
  if (!Array.isArray(arr)) {
    return null;
  }
  const out = [];
  for (const item of arr) {
    const v = xref.fetchIfRef(item);
    out.push(typeof v === "number" ? v : null);
  }
  return out;
}
function __pmDictGet(d, key) {
  return d instanceof _primitives.Dict ? d.get(key) : undefined;
}
function __pmCidWidths(xref, w) {
  const widths = Object.create(null);
  if (!Array.isArray(w)) {
    return widths;
  }
  let r = [];
  for (const item of w) {
    const v = xref.fetchIfRef(item);
    if (Array.isArray(v)) {
      if (r.length) {
        const char1 = r[r.length - 1];
        for (let i = 0; i < v.length; i++) {
          const wv = xref.fetchIfRef(v[i]);
          widths[char1 + i] = typeof wv === "number" ? wv : null;
        }
        r = [];
      }
    } else if (typeof v === "number") {
      r.push(v);
      if (r.length === 3) {
        const [c1, c2, wv] = r;
        for (let i = Math.trunc(c1); i <= Math.trunc(c2) && i - c1 < 0x10000; i++) {
          widths[i] = wv;
        }
        r = [];
      }
    }
  }
  return widths;
}
let __pmGlyphMap = null;
function __pmGlyphs() {
  if (!__pmGlyphMap) {
    const base = (0, _glyphlist.getGlyphsUnicode)();
    const m = Object.create(null);
    for (const k in base) {
      m[k] = String.fromCodePoint(base[k]);
    }
    for (const k of __PM_DATA.glyphExclude) {
      delete m[k];
    }
    for (const k in __PM_DATA.glyphExtra) {
      m[k] = __PM_DATA.glyphExtra[k];
    }
    __pmGlyphMap = m;
  }
  return __pmGlyphMap;
}
function __pmStripChars(s, chars) {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a])) {
    a++;
  }
  while (b > a && chars.includes(s[b - 1])) {
    b--;
  }
  return s.slice(a, b);
}
function __pmName2Unicode(name) {
  if (typeof name !== "string") {
    return null;
  }
  name = name.split(".")[0];
  const components = name.split("_");
  if (components.length > 1) {
    let out = "";
    for (const c of components) {
      const u = __pmName2Unicode(c);
      if (u === null) {
        return null;
      }
      out += u;
    }
    return out;
  }
  const g = __pmGlyphs();
  if (name in g) {
    return g[name];
  }
  if (name.startsWith("uni")) {
    const s = __pmStripChars(name, "uni");
    if (/^[0-9a-fA-F]/.test(s) && s.length % 4 === 0) {
      let out = "";
      for (let i = 0; i < s.length; i += 4) {
        const part = s.slice(i, i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(part)) {
          return null;
        }
        const d = parseInt(part, 16);
        if (d > 55295 && d < 57344) {
          return null;
        }
        out += String.fromCharCode(d);
      }
      return out;
    }
  } else if (name.startsWith("u")) {
    const s = __pmStripChars(name, "u");
    if (/^[0-9a-fA-F]/.test(s) && s.length >= 4 && s.length <= 6) {
      if (!/^[0-9a-fA-F]+$/.test(s)) {
        return null;
      }
      const d = parseInt(s, 16);
      if ((d > 55295 && d < 57344) || d > 0x10ffff) {
        return null;
      }
      return String.fromCodePoint(d);
    }
  }
  return null;
}
function __pmCid2Unicode(xref, spec) {
  const tables = __PM_DATA.encodings;
  const pick = n => Object.assign(Object.create(null), tables[n] && typeof n === "string" ? tables[n] : tables.StandardEncoding);
  let encoding = spec ? spec.get("Encoding") : undefined;
  if (encoding instanceof _primitives.Dict) {
    const be = encoding.get("BaseEncoding");
    const table = pick(be === undefined ? "StandardEncoding" : __pmName(be));
    const diff = encoding.get("Differences");
    if (Array.isArray(diff)) {
      let cid = 0;
      for (const raw of diff) {
        const x = raw;
        if (typeof x === "number") {
          if (Number.isInteger(x)) {
            cid = x;
          }
        } else if (x instanceof _primitives.Name) {
          const u = __pmName2Unicode(x.name);
          if (u !== null) {
            table[cid] = u;
          }
          cid += 1;
        }
      }
    }
    return table;
  }
  if (encoding === undefined) {
    return pick("StandardEncoding");
  }
  return pick(__pmName(encoding));
}
function __pmMapToObject(map) {
  if (!map) {
    return null;
  }
  if (typeof map.firstChar === "number" && typeof map.lastChar === "number" && !map._map) {
    return { identity: true };
  }
  const out = Object.create(null);
  const arr = map._map || [];
  for (const k in arr) {
    if (typeof arr[k] === "string") {
      out[k] = arr[k];
    }
  }
  return { map: out };
}
function __pmTtfUnicodeMap(bytes) {
  const n = bytes.length;
  const u16 = o => {
    if (o + 2 > n) {
      throw new Error("struct.error");
    }
    return bytes[o] << 8 | bytes[o + 1];
  };
  const i16 = o => {
    const v = u16(o);
    return v >= 0x8000 ? v - 0x10000 : v;
  };
  const u32 = o => {
    if (o + 4 > n) {
      throw new Error("struct.error");
    }
    return (bytes[o] << 24 >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
  };
  const tables = new Map();
  try {
    const ntables = u16(4);
    u16(10);
    for (let i = 0; i < ntables; i++) {
      const o = 12 + 16 * i;
      u32(o + 12);
      const tag = String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
      tables.set(tag, [u32(o + 8), u32(o + 12)]);
    }
  } catch (e) {}
  if (!tables.has("cmap")) {
    return null;
  }
  const base = tables.get("cmap")[0];
  const nsub = u16(base + 2);
  const subs = [];
  for (let i = 0; i < nsub; i++) {
    const o = base + 4 + 8 * i;
    subs.push([u16(o), u16(o + 2), u32(o + 4)]);
  }
  const char2gid = new Map();
  for (const [pid, eid, off] of subs) {
    if (!(pid === 0 || pid === 3 && (eid === 1 || eid === 10))) {
      continue;
    }
    let p = base + off;
    const fmt = u16(p);
    u16(p + 4);
    p += 6;
    if (fmt === 0) {
      if (p + 256 > n) {
        throw new Error("struct.error");
      }
      for (let c = 0; c < 256; c++) {
        char2gid.set(c, bytes[p + c]);
      }
    } else if (fmt === 2) {
      const keys = [];
      for (let i = 0; i < 256; i++) {
        keys.push(u16(p + 2 * i));
      }
      p += 512;
      const firstbytes = new Array(8192).fill(0);
      keys.forEach((k, i) => {
        firstbytes[Math.floor(k / 8)] = i;
      });
      const nhdrs = Math.floor(Math.max(...keys) / 8) + 1;
      const hdrs = [];
      for (let i = 0; i < nhdrs; i++) {
        const firstcode = u16(p);
        const entcount = u16(p + 2);
        const delta = i16(p + 4);
        const offset = u16(p + 6);
        p += 8;
        hdrs.push([i, firstcode, entcount, delta, p - 2 + offset]);
      }
      for (const [i, firstcode, entcount, delta, pos] of hdrs) {
        if (!entcount) {
          continue;
        }
        const first = firstcode + (firstbytes[i] << 8);
        for (let c = 0; c < entcount; c++) {
          let gid = u16(pos + 2 * c);
          if (gid) {
            gid += delta;
          }
          char2gid.set(first + c, gid);
        }
      }
    } else if (fmt === 4) {
      const segcount = Math.floor(u16(p) / 2);
      p += 8;
      const ecs = [], scs = [], idds = [], idrs = [];
      for (let i = 0; i < segcount; i++) {
        ecs.push(u16(p + 2 * i));
      }
      p += 2 * segcount + 2;
      for (let i = 0; i < segcount; i++) {
        scs.push(u16(p + 2 * i));
      }
      p += 2 * segcount;
      for (let i = 0; i < segcount; i++) {
        idds.push(i16(p + 2 * i));
      }
      p += 2 * segcount;
      const pos = p;
      for (let i = 0; i < segcount; i++) {
        idrs.push(u16(p + 2 * i));
      }
      for (let s = 0; s < segcount; s++) {
        const ec = ecs[s], sc = scs[s], idd = idds[s], idr = idrs[s];
        if (idr) {
          let q = pos + idr;
          for (let c = sc; c <= ec; c++) {
            const b = u16(q);
            q += 2;
            char2gid.set(c, b + idd & 0xffff);
          }
        } else {
          for (let c = sc; c <= ec; c++) {
            char2gid.set(c, c + idd & 0xffff);
          }
        }
      }
    } else {
      throw new Error("AssertionError: ('Unhandled', " + fmt + ")");
    }
  }
  if (char2gid.size === 0) {
    return null;
  }
  const out = Object.create(null);
  for (const [c, gid] of char2gid) {
    const u = String.fromCodePoint(c);
    if (u === " " && out[gid] === " ") {
      continue;
    }
    out[gid] = u;
  }
  return { map: out };
}
async function __pmUnicodeInfo(evaluator, args, pm) {
  const { dict, baseDict } = args;
  if (pm.topSubtype === "FallbackType") {
    pm.cid2unicode = __pmCid2Unicode(evaluator.xref, null);
    return;
  }
  const isCid = pm.kind === "cid";
  let tu;
  if (isCid && baseDict && baseDict !== dict && baseDict.has("ToUnicode")) {
    tu = baseDict.get("ToUnicode");
  } else {
    tu = dict.has("ToUnicode") ? dict.get("ToUnicode") : undefined;
  }
  const hasTu = isCid ? (baseDict && baseDict !== dict && baseDict.has("ToUnicode")) || dict.has("ToUnicode") : dict.has("ToUnicode");
  if (!isCid) {
    pm.cid2unicode = __pmCid2Unicode(evaluator.xref, dict);
    if (hasTu) {
      pm.toUnicode = tu instanceof _base_stream.BaseStream ? __pmMapToObject(await evaluator.readToUnicode(tu)) || { map: Object.create(null) } : { map: Object.create(null) };
    }
    return;
  }
  const csi = dict.get("CIDSystemInfo");
  const str = (d, k) => {
    const v = d instanceof _primitives.Dict ? d.get(k) : undefined;
    return typeof v === "string" ? v : "unknown";
  };
  const registry = str(csi, "Registry");
  const ordering = str(csi, "Ordering");
  pm.cidcoding = registry + "-" + ordering;
  if (hasTu) {
    if (tu instanceof _base_stream.BaseStream) {
      pm.toUnicode = __pmMapToObject(await evaluator.readToUnicode(tu)) || { map: Object.create(null) };
    } else {
      const cmapName = __pmName(tu) || "";
      const enc = baseDict && baseDict !== dict && baseDict.has("Encoding") ? baseDict.get("Encoding") : dict.get("Encoding");
      const encName = __pmName(enc) || "";
      if (ordering.includes("Identity") || cmapName.includes("Identity") || encName.includes("Identity")) {
        pm.toUnicode = { identity: true };
      }
    }
    return;
  }
  if (pm.cidcoding === "Adobe-Identity" || pm.cidcoding === "Adobe-UCS") {
    const descriptor = dict.get("FontDescriptor");
    const ff = descriptor instanceof _primitives.Dict ? descriptor.get("FontFile2") : undefined;
    if (ff instanceof _base_stream.BaseStream) {
      ff.reset();
      const bytes = ff.getBytes();
      try {
        pm.toUnicode = __pmTtfUnicodeMap(bytes);
      } catch (e) {
        if (String(e && e.message).startsWith("AssertionError")) {
          pm.crash = e.message;
        } else {
          pm.crash = "struct.error";
        }
      }
    }
    return;
  }
  pm.uniFromPdfjs = true;
}
function __pmFontInfo(xref, args) {
  const { dict, baseDict, composite } = args;
  const top = baseDict || dict;
  const topSubtype = __pmName(top.get("Subtype"));
  const info = {
    kind: "simple",
    topSubtype,
    baseFont: null,
    firstChar: 0,
    widths: null,
    missingWidth: 0,
    descent: null,
    fontMatrix: null,
    bbox: null,
    cidWidths: null,
    dw: 1000,
    vertical: false
  };
  if (topSubtype === "FallbackType") {
    // Resource font tidak ada: pdfminer memakai get_font(None, {}) -> font "unknown",
    // semua lebar 0 dan descent 0.
    info.baseFont = "unknown";
    return info;
  }
  let spec = top;
  if (topSubtype === "Type0" || composite) {
    info.kind = "cid";
    spec = dict;
  } else if (topSubtype === "CIDFontType0" || topSubtype === "CIDFontType2") {
    info.kind = "cid";
  } else if (topSubtype === "Type3") {
    info.kind = "type3";
  }
  const bf = __pmName(spec.get("BaseFont"));
  info.baseFont = bf === null ? "unknown" : bf;
  const descriptor = spec.get("FontDescriptor");
  const hasDescriptor = descriptor instanceof _primitives.Dict;
  if (info.kind === "cid") {
    info.cidWidths = __pmCidWidths(xref, spec.get("W"));
    const dw = spec.get("DW");
    info.dw = typeof dw === "number" ? dw : 1000;
    info.descent = hasDescriptor ? __pmNum(descriptor.get("Descent")) : null;
    return info;
  }
  const fc = spec.get("FirstChar");
  info.firstChar = typeof fc === "number" ? Math.trunc(fc) : 0;
  info.widths = __pmNumArray(xref, spec.get("Widths"));
  if (hasDescriptor) {
    info.missingWidth = __pmNum(descriptor.get("MissingWidth")) || 0;
    info.descent = __pmNum(descriptor.get("Descent"));
  }
  if (info.kind === "type3") {
    info.fontMatrix = __pmNumArray(xref, spec.get("FontMatrix"));
    info.bbox = hasDescriptor ? __pmNumArray(xref, __pmDictGet(descriptor, "FontBBox")) || [0, 0, 0, 0] : __pmNumArray(xref, spec.get("FontBBox"));
  }
  return info;
}
`;

const PATCHES = [
  {
    name: "GetPage mediaBox",
    find: `Promise.all([pdfManager.ensure(page, "rotate"), pdfManager.ensure(page, "ref"), pdfManager.ensure(page, "userUnit"), pdfManager.ensure(page, "view")]).then(function ([rotate, ref, userUnit, view]) {
          return {
            rotate,
            ref,
            userUnit,
            view
          };
        });`,
    replace: `Promise.all([pdfManager.ensure(page, "rotate"), pdfManager.ensure(page, "ref"), pdfManager.ensure(page, "userUnit"), pdfManager.ensure(page, "view"), pdfManager.ensure(page, "mediaBox")]).then(function ([rotate, ref, userUnit, view, mediaBox]) {
          let pmRawMediaBox = null;
          try {
            const b = page._getInheritableProperty("MediaBox", true);
            if (Array.isArray(b) && b.length === 4 && b.every(v => typeof v === "number" && Number.isFinite(v))) {
              pmRawMediaBox = b.slice();
            }
          } catch (e) {}
          return {
            rotate,
            ref,
            userUnit,
            view,
            pmMediaBox: mediaBox,
            pmRawMediaBox
          };
        });`
  },
  {
    name: "export font pm info",
    find: `const EXPORT_DATA_PROPERTIES = ["ascent", `,
    replace: `const EXPORT_DATA_PROPERTIES = ["pm", "ascent", `
  },
  {
    name: "pm font info helper",
    find: `\nclass PartialEvaluator {\n`,
    replace: `\nconst __PM_DATA = ${PM_DATA_JSON};\n${PM_FONT_INFO_FN}\nclass PartialEvaluator {\n`
  },
  {
    name: "translateFont wrapper",
    find: `  async translateFont({\n    descriptor,`,
    replace: `  async translateFont(args) {
    let pm = null;
    try {
      pm = __pmFontInfo(this.xref, args);
    } catch (e) {
      pm = null;
    }
    const font = await this.__pmTranslateFont(args);
    if (font && pm) {
      try {
        await __pmUnicodeInfo(this, args, pm);
      } catch (e) {
        pm.uniFromPdfjs = true;
      }
      font.pm = pm;
    }
    return font;
  }
  async __pmTranslateFont({
    descriptor,`
  },
  {
    name: "glyph cid",
    find: `    glyph = new Glyph(charcode, fontChar, unicode, accent, width, vmetric, operatorListId, isSpace, isInFont);\n`,
    replace: `    glyph = new Glyph(charcode, fontChar, unicode, accent, width, vmetric, operatorListId, isSpace, isInFont);\n    glyph.pmCid = widthCode;\n`
  },
  {
    name: "lexer: no greedy command split + EOF-terminated keyword flag",
    find: `    while ((ch = this.nextChar()) >= 0 && !specialChars[ch]) {
      const possibleCommand = str + String.fromCharCode(ch);
      if (knownCommandFound && knownCommands[possibleCommand] === undefined) {
        break;
      }
      if (str.length === 128) {
        throw new _util.FormatError(\`Command token too long: \${str.length}\`);
      }
      str = possibleCommand;
      knownCommandFound = knownCommands?.[str] !== undefined;
    }
`,
    replace: `    while ((ch = this.nextChar()) >= 0 && !specialChars[ch]) {
      const possibleCommand = str + String.fromCharCode(ch);
      if (knownCommandFound && knownCommands[possibleCommand] === undefined && !this.pmNoSplit) {
        break;
      }
      if (str.length === 128) {
        throw new _util.FormatError(\`Command token too long: \${str.length}\`);
      }
      str = possibleCommand;
      knownCommandFound = knownCommands?.[str] !== undefined;
    }
    if (this.pmNoSplit && ch < 0 && /^[A-Za-z]/.test(str)) {
      this.pmEofCmd = true;
    }
`
  },
  {
    name: "preprocessor: pdfminer-style lexer (opt-in)",
    find: `  constructor(stream, xref, stateManager = new StateManager()) {
    this.parser = new _parser.Parser({
      lexer: new _parser.Lexer(stream, EvaluatorPreprocessor.opMap),
      xref
    });
`,
    replace: `  constructor(stream, xref, stateManager = new StateManager(), pmTokenizer = false) {
    this.parser = new _parser.Parser({
      lexer: (() => {
        const pmLexer = new _parser.Lexer(stream, EvaluatorPreprocessor.opMap);
        pmLexer.pmNoSplit = pmTokenizer === true;
        return pmLexer;
      })(),
      xref
    });
`
  },
  {
    name: "getOperatorList uses pdfminer-style tokenizer",
    find: `    const stateManager = new StateManager(initialState);
    const preprocessor = new EvaluatorPreprocessor(stream, xref, stateManager);
    const timeSlotManager = new TimeSlotManager();
`,
    replace: `    const stateManager = new StateManager(initialState);
    const preprocessor = new EvaluatorPreprocessor(stream, xref, stateManager, true);
    const timeSlotManager = new TimeSlotManager();
`
  },
  {
    name: "preprocessor: drop EOF-terminated final keyword",
    find: `      const obj = this.parser.getObj();
      if (obj instanceof _primitives.Cmd) {
        const cmd = obj.cmd;
        const opSpec = EvaluatorPreprocessor.opMap[cmd];
`,
    replace: `      const obj = this.parser.getObj();
      if (obj instanceof _primitives.Cmd) {
        if (this.parser.lexer.pmEofCmd && this.parser.buf1 === _primitives.EOF) {
          return false;
        }
        const cmd = obj.cmd;
        const opSpec = EvaluatorPreprocessor.opMap[cmd];
`
  },
  {
    name: "double-quote operator marker",
    find: `            operatorList.addOp(_util.OPS.nextLine);\n            operatorList.addOp(_util.OPS.setWordSpacing, [args.shift()]);`,
    replace: `            operatorList.addOp(_util.OPS.nextLine, ["pmDoubleQuote"]);\n            operatorList.addOp(_util.OPS.setWordSpacing, [args.shift()]);`
  }
];

function countOccurrences(haystack, needle) {
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count++;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}

function patchWorker(src) {
  let out = src;
  for (const p of PATCHES) {
    const n = countOccurrences(out, p.find);
    if (n !== 1) {
      throw new Error(`Patch pdf.worker "${p.name}": pola ditemukan ${n} kali (harus tepat 1).`);
    }
    out = out.replace(p.find, () => p.replace);
  }
  return out;
}

module.exports = { patchWorker };
