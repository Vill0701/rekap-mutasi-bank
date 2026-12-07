/*
 * pdfplumber.js — port JavaScript dari bagian pdfminer.six (20231228) dan pdfplumber (0.11.5)
 * yang dipakai oleh program exe "parse_mutasi_*". Tujuannya: posisi karakter, garis, kotak,
 * kurva, deteksi tabel dan ekstraksi teks IDENTIK dengan versi Python, sehingga hasil
 * konversi di halaman web sama dengan hasil exe.
 *
 * Sumber data: daftar operator dari pdf.js (getOperatorList) yang "diputar ulang" dengan
 * aturan pdfminer (CTM, text state, render_string, paint_path, form XObject, dll.).
 * Worker pdf.js di-patch (lihat worker-patch.js) agar ikut mengirim MediaBox mentah,
 * metrik font mentah (/Widths, /Descent, W/DW, ...) dan CID tiap glyph.
 *
 * Semua proses berjalan lokal di browser.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PdfPlumber = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ----------------------------------------------------------------------------------------
  // Utilitas "semantik Python"
  // ----------------------------------------------------------------------------------------

  class PlumberError extends Error {
    constructor(message, pyType) {
      super(message);
      this.name = "PlumberError";
      this.pyType = pyType || "ValueError";
    }
  }

  // Karakter yang dianggap spasi oleh str.isspace() / regex \s di Python 3.8.
  const PY_WS_CLASS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
  const RE_ALL_SPACE = new RegExp(`^[${PY_WS_CLASS}]+$`);
  const RE_LEAD_SPACE = new RegExp(`^[${PY_WS_CLASS}]+`);
  const RE_TRAIL_SPACE = new RegExp(`[${PY_WS_CLASS}]+$`);

  function pyIsSpace(s) {
    return s.length > 0 && RE_ALL_SPACE.test(s);
  }
  function pyStrip(s) {
    return s.replace(RE_LEAD_SPACE, "").replace(RE_TRAIL_SPACE, "");
  }
  // str.splitlines() Python: \n \r \r\n \v \f \x1c \x1d \x1e \x85
  function pySplitlines(s) {
    const out = [];
    const re = /\r\n|[\n\x0b\x0c\r\x1c\x1d\x1e\x85\u2028\u2029]/g;
    let last = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      out.push(s.slice(last, m.index));
      last = m.index + m[0].length;
    }
    if (last < s.length) {
      out.push(s.slice(last));
    }
    return out;
  }
  // min()/max() Python dengan dua argumen: bila sama, yang pertama menang.
  function pyMin2(a, b) {
    return b < a ? b : a;
  }
  function pyMax2(a, b) {
    return b > a ? b : a;
  }
  function pyMinOf(values) {
    if (!values.length) {
      throw new PlumberError("min() arg is an empty sequence");
    }
    let m = values[0];
    for (let i = 1; i < values.length; i++) {
      if (values[i] < m) {
        m = values[i];
      }
    }
    return m;
  }
  function pyMaxOf(values) {
    if (!values.length) {
      throw new PlumberError("max() arg is an empty sequence");
    }
    let m = values[0];
    for (let i = 1; i < values.length; i++) {
      if (values[i] > m) {
        m = values[i];
      }
    }
    return m;
  }
  function pySum(values) {
    let s = 0;
    for (const v of values) {
      s += v;
    }
    return s;
  }
  // round() Python 3 (banker's rounding) untuk bilangan biasa.
  function pyRound(x) {
    const f = Math.floor(x);
    const diff = x - f;
    if (diff > 0.5) {
      return f + 1;
    }
    if (diff < 0.5) {
      return f;
    }
    return f % 2 === 0 ? f : f + 1;
  }
  // Perbandingan tuple ala Python (angka / string).
  function cmpScalar(a, b) {
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
    return 0;
  }
  function cmpTuple(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const c = cmpScalar(a[i], b[i]);
      if (c !== 0) {
        return c;
      }
    }
    return cmpScalar(a.length, b.length);
  }
  // sorted(xs, key=...) — stabil, kunci skalar atau tuple (array).
  function sortedBy(xs, keyFn) {
    const decorated = xs.map((x, i) => [keyFn(x), i, x]);
    decorated.sort((p, q) => {
      const c = Array.isArray(p[0]) ? cmpTuple(p[0], q[0]) : cmpScalar(p[0], q[0]);
      return c !== 0 ? c : p[1] - q[1];
    });
    return decorated.map(d => d[2]);
  }
  function keyEq(a, b) {
    if (Array.isArray(a)) {
      if (a.length !== b.length) {
        return false;
      }
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
          return false;
        }
      }
      return true;
    }
    return a === b;
  }
  // itertools.groupby (hanya elemen berurutan dengan kunci sama).
  function groupBy(xs, keyFn) {
    const out = [];
    let curKey;
    let cur = null;
    for (const x of xs) {
      const k = keyFn(x);
      if (cur === null || !keyEq(k, curKey)) {
        cur = [];
        out.push([k, cur]);
        curKey = k;
      }
      cur.push(x);
    }
    return out;
  }
  function numKey(n) {
    // String() angka JS presisi round-trip; -0 dan 0 sama seperti di Python.
    return String(n);
  }
  function tupleKey(arr) {
    return arr.map(numKey).join("|");
  }

  // ----------------------------------------------------------------------------------------
  // pdfplumber.utils.clustering
  // ----------------------------------------------------------------------------------------

  function clusterList(xs, tolerance = 0) {
    const sorted = xs.slice().sort(cmpScalar);
    if (tolerance === 0 || sorted.length < 2) {
      return sorted.map(x => [x]);
    }
    const groups = [];
    let current = [sorted[0]];
    let last = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const x = sorted[i];
      if (x <= last + tolerance) {
        current.push(x);
      } else {
        groups.push(current);
        current = [x];
      }
      last = x;
    }
    groups.push(current);
    return groups;
  }

  function makeClusterDict(values, tolerance) {
    const uniq = Array.from(new Set(values));
    const clusters = clusterList(uniq, tolerance);
    const dict = new Map();
    clusters.forEach((cluster, i) => {
      for (const v of cluster) {
        dict.set(v, i);
      }
    });
    return dict;
  }

  function clusterObjects(xs, keyFn, tolerance, preserveOrder = false) {
    const values = xs.map(keyFn);
    const dict = makeClusterDict(values, tolerance);
    let tuples = xs.map((x, i) => [x, dict.get(values[i])]);
    if (!preserveOrder) {
      tuples = sortedBy(tuples, t => t[1]);
    }
    return groupBy(tuples, t => t[1]).map(([, items]) => items.map(t => t[0]));
  }

  // ----------------------------------------------------------------------------------------
  // pdfplumber.utils.geometry
  // ----------------------------------------------------------------------------------------

  function objToBbox(obj) {
    return [obj.x0, obj.top, obj.x1, obj.bottom];
  }
  function mergeBboxes(bboxes) {
    if (!bboxes.length) {
      throw new PlumberError("not enough values to unpack (expected 4, got 0)");
    }
    return [
      pyMinOf(bboxes.map(b => b[0])),
      pyMinOf(bboxes.map(b => b[1])),
      pyMaxOf(bboxes.map(b => b[2])),
      pyMaxOf(bboxes.map(b => b[3])),
    ];
  }
  function objectsToBbox(objects) {
    return mergeBboxes(objects.map(objToBbox));
  }
  function bboxToRect(bbox) {
    return { x0: bbox[0], top: bbox[1], x1: bbox[2], bottom: bbox[3] };
  }
  function objectsToRect(objects) {
    return bboxToRect(objectsToBbox(objects));
  }
  function getBboxOverlap(a, b) {
    const oLeft = pyMax2(a[0], b[0]);
    const oRight = pyMin2(a[2], b[2]);
    const oBottom = pyMin2(a[3], b[3]);
    const oTop = pyMax2(a[1], b[1]);
    const oWidth = oRight - oLeft;
    const oHeight = oBottom - oTop;
    if (oHeight >= 0 && oWidth >= 0 && oHeight + oWidth > 0) {
      return [oLeft, oTop, oRight, oBottom];
    }
    return null;
  }
  function calculateArea(bbox) {
    const [left, top, right, bottom] = bbox;
    if (left > right || top > bottom) {
      throw new PlumberError(`${fmtBbox(bbox)} has a negative width or height.`);
    }
    return (right - left) * (bottom - top);
  }
  function fmtBbox(bbox) {
    return "(" + bbox.map(v => (Number.isInteger(v) ? String(v) : String(v))).join(", ") + ")";
  }
  function clipObj(obj, bbox) {
    const overlap = getBboxOverlap(objToBbox(obj), bbox);
    if (overlap === null) {
      return null;
    }
    const copy = Object.assign({}, obj);
    copy.x0 = overlap[0];
    copy.top = overlap[1];
    copy.x1 = overlap[2];
    copy.bottom = overlap[3];
    const diff = overlap[1] - obj.top;
    if ("doctop" in copy) {
      copy.doctop = obj.doctop + diff;
    }
    copy.width = copy.x1 - copy.x0;
    copy.height = copy.bottom - copy.top;
    return copy;
  }
  function cropToBbox(objs, bbox) {
    const out = [];
    for (const o of objs) {
      const c = clipObj(o, bbox);
      if (c) {
        out.push(c);
      }
    }
    return out;
  }
  function withinBbox(objs, bbox) {
    return objs.filter(obj => {
      const ov = getBboxOverlap(objToBbox(obj), bbox);
      return ov !== null && keyEq(ov, objToBbox(obj));
    });
  }
  function outsideBbox(objs, bbox) {
    return objs.filter(obj => getBboxOverlap(objToBbox(obj), bbox) === null);
  }
  function moveObject(obj, axis, value) {
    const items = {};
    if (axis === "h") {
      items.x0 = obj.x0 + value;
      items.x1 = obj.x1 + value;
    } else if (axis === "v") {
      items.top = obj.top + value;
      items.bottom = obj.bottom + value;
      if ("doctop" in obj) {
        items.doctop = obj.doctop + value;
      }
      if ("y0" in obj) {
        items.y0 = obj.y0 - value;
        items.y1 = obj.y1 - value;
      }
    } else {
      throw new PlumberError("AssertionError", "AssertionError");
    }
    return Object.assign({}, obj, items);
  }
  function snapObjects(objs, attr, tolerance) {
    const axis = { x0: "h", x1: "h", top: "v", bottom: "v" }[attr];
    const clusters = clusterObjects(objs, o => o[attr], tolerance);
    const out = [];
    for (const cluster of clusters) {
      const avg = pySum(cluster.map(o => o[attr])) / cluster.length;
      for (const obj of cluster) {
        out.push(moveObject(obj, axis, avg - obj[attr]));
      }
    }
    return out;
  }
  function resizeObject(obj, key, value) {
    const oldValue = obj[key];
    const diff = value - oldValue;
    const items = { [key]: value };
    const fail = () => {
      throw new PlumberError("AssertionError", "AssertionError");
    };
    if (key === "x0") {
      if (!(value <= obj.x1)) {
        fail();
      }
      items.width = obj.x1 - value;
    } else if (key === "x1") {
      if (!(value >= obj.x0)) {
        fail();
      }
      items.width = value - obj.x0;
    } else if (key === "top") {
      if (!(value <= obj.bottom)) {
        fail();
      }
      items.doctop = obj.doctop + diff;
      items.height = obj.height - diff;
      if ("y1" in obj) {
        items.y1 = obj.y1 - diff;
      }
    } else if (key === "bottom") {
      if (!(value >= obj.top)) {
        fail();
      }
      items.height = obj.height + diff;
      if ("y0" in obj) {
        items.y0 = obj.y0 - diff;
      }
    } else {
      fail();
    }
    return Object.assign({}, obj, items);
  }
  function curveToEdges(curve) {
    const pts = curve.pts;
    const out = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      out.push({
        object_type: "curve_edge",
        x0: pyMin2(p0[0], p1[0]),
        x1: pyMax2(p0[0], p1[0]),
        top: pyMin2(p0[1], p1[1]),
        doctop: pyMin2(p0[1], p1[1]) + (curve.doctop - curve.top),
        bottom: pyMax2(p0[1], p1[1]),
        width: Math.abs(p0[0] - p1[0]),
        height: Math.abs(p0[1] - p1[1]),
        orientation: p0[0] === p1[0] ? "v" : p0[1] === p1[1] ? "h" : null,
      });
    }
    return out;
  }
  function rectToEdges(rect) {
    const top = Object.assign({}, rect, {
      object_type: "rect_edge",
      height: 0,
      y0: rect.y1,
      bottom: rect.top,
      orientation: "h",
    });
    const bottom = Object.assign({}, rect, {
      object_type: "rect_edge",
      height: 0,
      y1: rect.y0,
      top: rect.top + rect.height,
      doctop: rect.doctop + rect.height,
      orientation: "h",
    });
    const left = Object.assign({}, rect, {
      object_type: "rect_edge",
      width: 0,
      x1: rect.x0,
      orientation: "v",
    });
    const right = Object.assign({}, rect, {
      object_type: "rect_edge",
      width: 0,
      x0: rect.x1,
      orientation: "v",
    });
    return [top, bottom, left, right];
  }
  function lineToEdge(line) {
    const edge = Object.assign({}, line);
    edge.orientation = line.top === line.bottom ? "h" : "v";
    return edge;
  }
  function objToEdges(obj) {
    const t = obj.object_type;
    if (typeof t === "string" && t.includes("_edge")) {
      return [obj];
    }
    if (t === "line") {
      return [lineToEdge(obj)];
    }
    if (t === "rect") {
      return rectToEdges(obj);
    }
    if (t === "curve") {
      return curveToEdges(obj);
    }
    throw new PlumberError(`KeyError: ${t}`, "KeyError");
  }
  function filterEdges(edges, orientation = null, edgeType = null, minLength = 1) {
    if (orientation !== null && orientation !== "v" && orientation !== "h") {
      throw new PlumberError("Orientation must be 'v' or 'h'");
    }
    return edges.filter(e => {
      const dim = e.orientation === "v" ? "height" : "width";
      const etCorrect = edgeType !== null ? e.object_type === edgeType : true;
      const orientCorrect = orientation === null || e.orientation === orientation;
      if (!(etCorrect && orientCorrect)) {
        return false;
      }
      if (!(dim in e)) {
        throw new PlumberError(`KeyError: '${dim}'`, "KeyError");
      }
      return e[dim] >= minLength;
    });
  }

  // ----------------------------------------------------------------------------------------
  // pdfplumber.utils.text (bagian non-"layout")
  // ----------------------------------------------------------------------------------------

  const DEFAULT_X_TOLERANCE = 3;
  const DEFAULT_Y_TOLERANCE = 3;
  const LIGATURES = {
    "ﬀ": "ff",
    "ﬃ": "ffi",
    "ﬄ": "ffl",
    "ﬁ": "fi",
    "ﬂ": "fl",
    "ﬆ": "st",
    "ﬅ": "st",
  };
  const PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

  function getLineClusterKey(lineDir) {
    switch (lineDir) {
      case "ttb":
        return x => x.top;
      case "btt":
        return x => -x.bottom;
      case "ltr":
        return x => x.x0;
      case "rtl":
        return x => -x.x1;
    }
    throw new PlumberError(`KeyError: ${lineDir}`, "KeyError");
  }
  function getCharSortKey(charDir) {
    switch (charDir) {
      case "ttb":
        return x => [x.top, x.bottom];
      case "btt":
        return x => [-(x.top + x.height), -x.top];
      case "ltr":
        return x => [x.x0, x.x0];
      case "rtl":
        return x => [-x.x1, -x.x0];
    }
    throw new PlumberError(`KeyError: ${charDir}`, "KeyError");
  }
  function validateDirections(lineDir, charDir, suffix = "") {
    const valid = ["ttb", "btt", "ltr", "rtl"];
    if (!valid.includes(lineDir)) {
      throw new PlumberError(`line_dir${suffix} must be one of ttb, btt, ltr, rtl, not ${lineDir}`);
    }
    if (!valid.includes(charDir)) {
      throw new PlumberError(`char_dir${suffix} must be one of ttb, btt, ltr, rtl, not ${charDir}`);
    }
    const s1 = new Set(lineDir);
    const s2 = new Set(charDir);
    if (s1.size === s2.size && [...s1].every(c => s2.has(c))) {
      throw new PlumberError(`line_dir${suffix}=${lineDir} is incompatible with char_dir${suffix}=${charDir}`);
    }
  }

  const WORD_EXTRACTOR_KWARGS = [
    "x_tolerance",
    "y_tolerance",
    "x_tolerance_ratio",
    "y_tolerance_ratio",
    "keep_blank_chars",
    "use_text_flow",
    "vertical_ttb",
    "horizontal_ltr",
    "line_dir",
    "char_dir",
    "line_dir_rotated",
    "char_dir_rotated",
    "extra_attrs",
    "split_at_punctuation",
    "expand_ligatures",
  ];
  const TEXTMAP_KWARGS = [
    "layout",
    "layout_width",
    "layout_height",
    "layout_width_chars",
    "layout_height_chars",
    "layout_bbox",
    "x_density",
    "y_density",
    "x_shift",
    "y_shift",
    "y_tolerance",
    "line_dir",
    "char_dir",
    "line_dir_rotated",
    "char_dir_rotated",
    "char_dir_render",
    "line_dir_render",
    "use_text_flow",
    "presorted",
    "expand_ligatures",
  ];
  function pick(kwargs, keys) {
    const out = {};
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(kwargs, k)) {
        out[k] = kwargs[k];
      }
    }
    return out;
  }
  function checkKwargs(kwargs, keys, fnName) {
    for (const k of Object.keys(kwargs)) {
      if (!keys.includes(k)) {
        throw new PlumberError(`${fnName}() got an unexpected keyword argument '${k}'`, "TypeError");
      }
    }
  }
  function opt(kwargs, key, dflt) {
    return Object.prototype.hasOwnProperty.call(kwargs, key) ? kwargs[key] : dflt;
  }

  class WordExtractor {
    constructor(kwargs = {}) {
      checkKwargs(kwargs, WORD_EXTRACTOR_KWARGS, "WordExtractor");
      this.x_tolerance = opt(kwargs, "x_tolerance", DEFAULT_X_TOLERANCE);
      this.y_tolerance = opt(kwargs, "y_tolerance", DEFAULT_Y_TOLERANCE);
      this.x_tolerance_ratio = opt(kwargs, "x_tolerance_ratio", null);
      this.y_tolerance_ratio = opt(kwargs, "y_tolerance_ratio", null);
      this.keep_blank_chars = opt(kwargs, "keep_blank_chars", false);
      this.use_text_flow = opt(kwargs, "use_text_flow", false);
      this.horizontal_ltr = opt(kwargs, "horizontal_ltr", true);
      this.vertical_ttb = opt(kwargs, "vertical_ttb", true);
      this.line_dir = opt(kwargs, "line_dir", "ttb");
      this.char_dir = opt(kwargs, "char_dir", "ltr");
      this.line_dir_rotated = opt(kwargs, "line_dir_rotated", null) || this.char_dir;
      this.char_dir_rotated = opt(kwargs, "char_dir_rotated", null) || this.line_dir;
      validateDirections(this.line_dir, this.char_dir);
      validateDirections(this.line_dir_rotated, this.char_dir_rotated, "_rotated");
      const extra = opt(kwargs, "extra_attrs", null);
      this.extra_attrs = extra === null ? [] : extra;
      const sap = opt(kwargs, "split_at_punctuation", false);
      this.split_at_punctuation = sap === true ? PUNCTUATION : sap || "";
      this.expansions = opt(kwargs, "expand_ligatures", true) ? LIGATURES : {};
    }

    expand(text) {
      return Object.prototype.hasOwnProperty.call(this.expansions, text) ? this.expansions[text] : text;
    }

    getCharDir(upright) {
      if (!upright && !this.vertical_ttb) {
        return "btt";
      } else if (upright && !this.horizontal_ltr) {
        return "rtl";
      }
      return upright ? this.char_dir : this.char_dir_rotated;
    }

    mergeChars(orderedChars) {
      const [x0, top, x1, bottom] = objectsToBbox(orderedChars);
      const doctopAdj = orderedChars[0].doctop - orderedChars[0].top;
      const upright = orderedChars[0].upright;
      const charDir = this.getCharDir(upright);
      const word = {
        text: orderedChars.map(c => this.expand(c.text)).join(""),
        x0,
        x1,
        top,
        doctop: top + doctopAdj,
        bottom,
        upright,
        height: bottom - top,
        width: x1 - x0,
        direction: charDir,
      };
      for (const key of this.extra_attrs) {
        word[key] = orderedChars[0][key];
      }
      return word;
    }

    charBeginsNewWord(prevChar, currChar, direction, xTolerance, yTolerance) {
      let x;
      let y;
      let ax;
      let bx;
      let cx;
      let ay;
      let cy;
      if (direction === "ltr" || direction === "rtl") {
        x = xTolerance;
        y = yTolerance;
        ay = prevChar.top;
        cy = currChar.top;
        if (direction === "ltr") {
          ax = prevChar.x0;
          bx = prevChar.x1;
          cx = currChar.x0;
        } else {
          ax = -prevChar.x1;
          bx = -prevChar.x0;
          cx = -currChar.x1;
        }
      } else {
        x = yTolerance;
        y = xTolerance;
        ay = prevChar.x0;
        cy = currChar.x0;
        if (direction === "ttb") {
          ax = prevChar.top;
          bx = prevChar.bottom;
          cx = currChar.top;
        } else {
          ax = -prevChar.bottom;
          bx = -prevChar.top;
          cx = -currChar.bottom;
        }
      }
      return cx < ax || cx > bx + x || cy > ay + y;
    }

    charsToWords(orderedChars, direction, out) {
      let currentWord = [];
      const xt = this.x_tolerance;
      const xtr = this.x_tolerance_ratio;
      const yt = this.y_tolerance;
      const ytr = this.y_tolerance_ratio;
      const startNext = newChar => {
        if (currentWord.length) {
          out.push(currentWord);
        }
        currentWord = newChar === null ? [] : [newChar];
      };
      for (const char of orderedChars) {
        const text = char.text;
        if (!this.keep_blank_chars && pyIsSpace(text)) {
          startNext(null);
        } else if (this.split_at_punctuation.includes(text)) {
          startNext(char);
          startNext(null);
        } else if (
          currentWord.length &&
          this.charBeginsNewWord(
            currentWord[currentWord.length - 1],
            char,
            direction,
            xtr === null ? xt : xtr * currentWord[currentWord.length - 1].size,
            ytr === null ? yt : ytr * currentWord[currentWord.length - 1].size
          )
        ) {
          startNext(char);
        } else {
          currentWord.push(char);
        }
      }
      if (currentWord.length) {
        out.push(currentWord);
      }
    }

    charsToLines(chars) {
      const upright = chars[0].upright;
      const lineDir = upright ? this.line_dir : this.line_dir_rotated;
      const charDir = this.getCharDir(upright);
      const lineClusterKey = getLineClusterKey(lineDir);
      const charSortKey = getCharSortKey(charDir);
      const subclusters = clusterObjects(
        chars,
        lineClusterKey,
        lineDir === "ttb" || lineDir === "btt" ? this.y_tolerance : this.x_tolerance
      );
      return subclusters.map(sc => [sortedBy(sc, charSortKey), charDir]);
    }

    extractTuples(chars) {
      const keyFn = this.extra_attrs.length ? c => [c.upright, ...this.extra_attrs.map(k => c[k])] : c => c.upright;
      const result = [];
      for (const [, group] of groupBy(chars, keyFn)) {
        const lineGroups = this.use_text_flow ? [[group, this.char_dir]] : this.charsToLines(group);
        for (const [lineChars, direction] of lineGroups) {
          const words = [];
          this.charsToWords(lineChars, direction, words);
          for (const wordChars of words) {
            result.push([this.mergeChars(wordChars), wordChars]);
          }
        }
      }
      return result;
    }

    extractWords(chars, returnChars = false) {
      return this.extractTuples(chars).map(([word, wordChars]) =>
        returnChars ? Object.assign({}, word, { chars: wordChars }) : word
      );
    }
  }

  function textmapToString(text, lineDirRender, charDirRender) {
    validateDirections(lineDirRender, charDirRender, "_render");
    if (charDirRender === "ltr" && lineDirRender === "ttb") {
      return text;
    }
    let lines = text.split("\n");
    if (lineDirRender === "btt" || lineDirRender === "rtl") {
      lines = lines.reverse();
    }
    if (charDirRender === "rtl") {
      lines = lines.map(l => Array.from(l).reverse().join(""));
    }
    if (lineDirRender === "rtl" || lineDirRender === "ltr") {
      const arrs = lines.map(l => Array.from(l));
      const maxLen = Math.max(...arrs.map(a => a.length));
      const padded = arrs.map(a =>
        charDirRender === "btt"
          ? Array(maxLen - a.length).fill(" ").concat(a)
          : a.concat(Array(maxLen - a.length).fill(" "))
      );
      const out = [];
      for (let i = 0; i < maxLen; i++) {
        out.push(padded.map(a => a[i]).join(""));
      }
      return out.join("\n");
    }
    return lines.join("\n");
  }

  // WordMap.to_textmap (layout=False) -> string
  function wordTuplesToText(tuples, kwargs) {
    checkKwargs(kwargs, TEXTMAP_KWARGS, "to_textmap");
    const lineDir = opt(kwargs, "line_dir", "ttb");
    const charDir = opt(kwargs, "char_dir", "ltr");
    const lineDirRender = opt(kwargs, "line_dir_render", null) || lineDir;
    const charDirRender = opt(kwargs, "char_dir_render", null) || charDir;
    if (!tuples.length) {
      return textmapToString("", lineDirRender, charDirRender);
    }
    if (opt(kwargs, "layout", false)) {
      throw new PlumberError("layout=True tidak didukung", "NotImplementedError");
    }
    const expansions = opt(kwargs, "expand_ligatures", true) ? LIGATURES : {};
    const yTolerance = opt(kwargs, "y_tolerance", DEFAULT_Y_TOLERANCE);
    const presorted = opt(kwargs, "presorted", false) || opt(kwargs, "use_text_flow", false);
    const lineClusterKey = getLineClusterKey(lineDir);
    const charSortKey = getCharSortKey(charDir);
    const sortedTuples = presorted ? tuples : sortedBy(tuples, t => lineClusterKey(t[0]));
    const byLine = clusterObjects(sortedTuples, t => lineClusterKey(t[0]), yTolerance, presorted);
    const out = [];
    let numNewlines = 0;
    byLine.forEach((lineTuples, i) => {
      const prepend = Math.max(i > 0 ? 1 : 0, pyRound(0) - numNewlines);
      for (let k = 0; k < prepend; k++) {
        out.push("\n");
      }
      numNewlines += prepend;
      let lineLen = 0;
      const lt = presorted ? lineTuples : sortedBy(lineTuples, t => charSortKey(t[0]));
      for (const [, chars] of lt) {
        const nsp = Math.max(Math.min(1, lineLen), pyRound(0) - lineLen);
        for (let k = 0; k < nsp; k++) {
          out.push(" ");
        }
        lineLen += nsp;
        for (const c of chars) {
          const letters = Object.prototype.hasOwnProperty.call(expansions, c.text) ? expansions[c.text] : c.text;
          for (const letter of letters) {
            out.push(letter);
            lineLen += 1;
          }
        }
      }
    });
    return textmapToString(out.join(""), lineDirRender, charDirRender);
  }

  // utils.chars_to_textmap(...).as_string
  function charsToTextmapString(chars, kwargs) {
    const kw = Object.assign({}, kwargs);
    kw.presorted = true;
    kw.layout_bbox = kw.layout_bbox || (chars.length ? objectsToBbox(chars) : null);
    const extractor = new WordExtractor(pick(kw, WORD_EXTRACTOR_KWARGS));
    const tuples = extractor.extractTuples(chars);
    return wordTuplesToText(tuples, pick(kw, TEXTMAP_KWARGS));
  }

  // utils.extract_text(chars, **kwargs) — mode non-layout
  function extractText(chars, kwargs = {}) {
    if (chars.length === 0) {
      return "";
    }
    if (opt(kwargs, "layout", false)) {
      throw new PlumberError("layout=True tidak didukung", "NotImplementedError");
    }
    const extractor = new WordExtractor(pick(kwargs, WORD_EXTRACTOR_KWARGS));
    const words = extractor.extractWords(chars);
    const lineDirRender = opt(kwargs, "line_dir_render", null) || extractor.line_dir;
    const charDirRender = opt(kwargs, "char_dir_render", null) || extractor.char_dir;
    const lineClusterKey = getLineClusterKey(extractor.line_dir);
    const xTolerance = opt(kwargs, "x_tolerance", DEFAULT_X_TOLERANCE);
    const yTolerance = opt(kwargs, "y_tolerance", DEFAULT_Y_TOLERANCE);
    const lines = clusterObjects(
      words,
      lineClusterKey,
      lineDirRender === "ttb" || lineDirRender === "btt" ? yTolerance : xTolerance
    );
    const text = lines.map(line => line.map(w => w.text).join(" ")).join("\n");
    return textmapToString(text, lineDirRender, charDirRender);
  }

  function extractWords(chars, kwargs = {}, returnChars = false) {
    return new WordExtractor(kwargs).extractWords(chars, returnChars);
  }

  // ----------------------------------------------------------------------------------------
  // pdfplumber.table
  // ----------------------------------------------------------------------------------------

  const UNSET = { unset: true };
  const TABLE_STRATEGIES = ["lines", "lines_strict", "text", "explicit"];
  const NON_NEGATIVE_SETTINGS = [
    "snap_tolerance",
    "snap_x_tolerance",
    "snap_y_tolerance",
    "join_tolerance",
    "join_x_tolerance",
    "join_y_tolerance",
    "edge_min_length",
    "min_words_vertical",
    "min_words_horizontal",
    "intersection_tolerance",
    "intersection_x_tolerance",
    "intersection_y_tolerance",
  ];

  function resolveTableSettings(settings) {
    const s = {
      vertical_strategy: "lines",
      horizontal_strategy: "lines",
      explicit_vertical_lines: null,
      explicit_horizontal_lines: null,
      snap_tolerance: 3,
      snap_x_tolerance: UNSET,
      snap_y_tolerance: UNSET,
      join_tolerance: 3,
      join_x_tolerance: UNSET,
      join_y_tolerance: UNSET,
      edge_min_length: 3,
      min_words_vertical: 3,
      min_words_horizontal: 1,
      intersection_tolerance: 3,
      intersection_x_tolerance: UNSET,
      intersection_y_tolerance: UNSET,
      text_settings: null,
    };
    if (settings && settings.__resolved) {
      return settings;
    }
    if (settings) {
      const text = {};
      for (const [k, v] of Object.entries(settings)) {
        if (k.slice(0, 5) === "text_") {
          text[k.slice(5)] = v;
        } else {
          if (!Object.prototype.hasOwnProperty.call(s, k)) {
            throw new PlumberError(`__init__() got an unexpected keyword argument '${k}'`, "TypeError");
          }
          s[k] = v;
        }
      }
      s.text_settings = text;
    }
    for (const setting of NON_NEGATIVE_SETTINGS) {
      const v = s[setting] === UNSET ? 0 : s[setting];
      if ((v || 0) < 0) {
        throw new PlumberError(`Table setting '${setting}' cannot be negative`);
      }
    }
    for (const orientation of ["horizontal", "vertical"]) {
      const strategy = s[orientation + "_strategy"];
      if (!TABLE_STRATEGIES.includes(strategy)) {
        throw new PlumberError(`${orientation}_strategy must be one of{${TABLE_STRATEGIES.join(",")}}`);
      }
    }
    if (s.text_settings === null) {
      s.text_settings = {};
    }
    for (const attr of ["x_tolerance", "y_tolerance"]) {
      if (!Object.prototype.hasOwnProperty.call(s.text_settings, attr)) {
        s.text_settings[attr] = opt(s.text_settings, "tolerance", 3);
      }
    }
    delete s.text_settings.tolerance;
    for (const [attr, fallback] of [
      ["snap_x_tolerance", "snap_tolerance"],
      ["snap_y_tolerance", "snap_tolerance"],
      ["join_x_tolerance", "join_tolerance"],
      ["join_y_tolerance", "join_tolerance"],
      ["intersection_x_tolerance", "intersection_tolerance"],
      ["intersection_y_tolerance", "intersection_tolerance"],
    ]) {
      if (s[attr] === UNSET) {
        s[attr] = s[fallback];
      }
    }
    Object.defineProperty(s, "__resolved", { value: true });
    return s;
  }

  function snapEdges(edges, xTolerance, yTolerance) {
    const v = [];
    const h = [];
    for (const e of edges) {
      if (e.orientation === "v") {
        v.push(e);
      } else if (e.orientation === "h") {
        h.push(e);
      } else {
        throw new PlumberError(`KeyError: ${e.orientation}`, "KeyError");
      }
    }
    return snapObjects(v, "x0", xTolerance).concat(snapObjects(h, "top", yTolerance));
  }

  function joinEdgeGroup(edges, orientation, tolerance) {
    let minProp;
    let maxProp;
    if (orientation === "h") {
      minProp = "x0";
      maxProp = "x1";
    } else if (orientation === "v") {
      minProp = "top";
      maxProp = "bottom";
    } else {
      throw new PlumberError("Orientation must be 'v' or 'h'");
    }
    const sortedEdges = sortedBy(edges, e => e[minProp]);
    const joined = [sortedEdges[0]];
    for (let i = 1; i < sortedEdges.length; i++) {
      const e = sortedEdges[i];
      const last = joined[joined.length - 1];
      if (e[minProp] <= last[maxProp] + tolerance) {
        if (e[maxProp] > last[maxProp]) {
          joined[joined.length - 1] = resizeObject(last, maxProp, e[maxProp]);
        }
      } else {
        joined.push(e);
      }
    }
    return joined;
  }

  function mergeEdges(edges, snapX, snapY, joinX, joinY) {
    const getGroup = e => (e.orientation === "h" ? ["h", e.top] : ["v", e.x0]);
    if (snapX > 0 || snapY > 0) {
      edges = snapEdges(edges, snapX, snapY);
    }
    const sorted = sortedBy(edges, getGroup);
    const out = [];
    for (const [k, items] of groupBy(sorted, getGroup)) {
      for (const e of joinEdgeGroup(items, k[0], k[0] === "h" ? joinX : joinY)) {
        out.push(e);
      }
    }
    return out;
  }

  function wordsToEdgesH(words, wordThreshold = 1) {
    const byTop = clusterObjects(words, w => w.top, 1);
    const large = byTop.filter(c => c.length >= wordThreshold);
    const rects = large.map(objectsToRect);
    if (rects.length === 0) {
      return [];
    }
    const minX0 = pyMinOf(rects.map(r => r.x0));
    const maxX1 = pyMaxOf(rects.map(r => r.x1));
    const edges = [];
    for (const r of rects) {
      edges.push(
        { x0: minX0, x1: maxX1, top: r.top, bottom: r.top, width: maxX1 - minX0, orientation: "h" },
        { x0: minX0, x1: maxX1, top: r.bottom, bottom: r.bottom, width: maxX1 - minX0, orientation: "h" }
      );
    }
    return edges;
  }

  function wordsToEdgesV(words, wordThreshold = 3) {
    const byX0 = clusterObjects(words, w => w.x0, 1);
    const byX1 = clusterObjects(words, w => w.x1, 1);
    const byCenter = clusterObjects(words, w => (w.x0 + w.x1) / 2, 1);
    const clusters = byX0.concat(byX1, byCenter);
    const sortedClusters = sortedBy(clusters, c => -c.length);
    const large = sortedClusters.filter(c => c.length >= wordThreshold);
    const bboxes = large.map(objectsToBbox);
    const condensed = [];
    for (const bbox of bboxes) {
      const overlap = condensed.some(c => getBboxOverlap(bbox, c) !== null);
      if (!overlap) {
        condensed.push(bbox);
      }
    }
    if (condensed.length === 0) {
      return [];
    }
    const sortedRects = sortedBy(condensed.map(bboxToRect), r => r.x0);
    const maxX1 = pyMaxOf(sortedRects.map(r => r.x1));
    const minTop = pyMinOf(sortedRects.map(r => r.top));
    const maxBottom = pyMaxOf(sortedRects.map(r => r.bottom));
    return sortedRects
      .map(b => ({
        x0: b.x0,
        x1: b.x0,
        top: minTop,
        bottom: maxBottom,
        height: maxBottom - minTop,
        orientation: "v",
      }))
      .concat([
        { x0: maxX1, x1: maxX1, top: minTop, bottom: maxBottom, height: maxBottom - minTop, orientation: "v" },
      ]);
  }

  function edgesToIntersections(edges, xTolerance = 1, yTolerance = 1) {
    const intersections = new Map();
    const vEdges = edges.filter(e => e.orientation === "v");
    const hEdges = edges.filter(e => e.orientation === "h");
    const vSorted = sortedBy(vEdges, e => [e.x0, e.top]);
    const hSorted = sortedBy(hEdges, e => [e.top, e.x0]);
    for (const v of vSorted) {
      for (const h of hSorted) {
        if (
          v.top <= h.top + yTolerance &&
          v.bottom >= h.top - yTolerance &&
          v.x0 >= h.x0 - xTolerance &&
          v.x0 <= h.x1 + xTolerance
        ) {
          const key = numKey(v.x0) + "|" + numKey(h.top);
          let entry = intersections.get(key);
          if (!entry) {
            entry = { pt: [v.x0, h.top], v: [], h: [] };
            intersections.set(key, entry);
          }
          entry.v.push(v);
          entry.h.push(h);
        }
      }
    }
    return intersections;
  }

  function intersectionsToCells(intersections) {
    const setCache = new Map();
    const edgeSet = (entry, kind) => {
      const ck = entry.pt[0] + "|" + entry.pt[1] + "|" + kind;
      let s = setCache.get(ck);
      if (!s) {
        s = new Set(entry[kind].map(e => tupleKey(objToBbox(e))));
        setCache.set(ck, s);
      }
      return s;
    };
    const ptKey = p => numKey(p[0]) + "|" + numKey(p[1]);
    const edgeConnects = (p1, p2) => {
      const e1 = intersections.get(ptKey(p1));
      const e2 = intersections.get(ptKey(p2));
      if (p1[0] === p2[0]) {
        const a = edgeSet(e1, "v");
        const b = edgeSet(e2, "v");
        for (const k of a) {
          if (b.has(k)) {
            return true;
          }
        }
      }
      if (p1[1] === p2[1]) {
        const a = edgeSet(e1, "h");
        const b = edgeSet(e2, "h");
        for (const k of a) {
          if (b.has(k)) {
            return true;
          }
        }
      }
      return false;
    };
    const points = sortedBy(
      Array.from(intersections.values()).map(e => e.pt),
      p => p
    );
    const n = points.length;
    const cells = [];
    for (let i = 0; i < n; i++) {
      if (i === n - 1) {
        continue;
      }
      const pt = points[i];
      const below = [];
      const right = [];
      for (let j = i + 1; j < n; j++) {
        const x = points[j];
        if (x[0] === pt[0]) {
          below.push(x);
        }
        if (x[1] === pt[1]) {
          right.push(x);
        }
      }
      let found = null;
      outer: for (const belowPt of below) {
        if (!edgeConnects(pt, belowPt)) {
          continue;
        }
        for (const rightPt of right) {
          if (!edgeConnects(pt, rightPt)) {
            continue;
          }
          const bottomRight = [rightPt[0], belowPt[1]];
          if (
            intersections.has(ptKey(bottomRight)) &&
            edgeConnects(bottomRight, rightPt) &&
            edgeConnects(bottomRight, belowPt)
          ) {
            found = [pt[0], pt[1], bottomRight[0], bottomRight[1]];
            break outer;
          }
        }
      }
      if (found) {
        cells.push(found);
      }
    }
    return cells;
  }

  function cellsToTables(cells) {
    const corners = bbox => [
      [bbox[0], bbox[1]],
      [bbox[0], bbox[3]],
      [bbox[2], bbox[1]],
      [bbox[2], bbox[3]],
    ];
    const remaining = cells.slice();
    const currentCorners = new Set();
    let currentCells = [];
    const tables = [];
    const removeFirstEqual = cell => {
      const idx = remaining.findIndex(c => keyEq(c, cell));
      if (idx >= 0) {
        remaining.splice(idx, 1);
      }
    };
    while (remaining.length) {
      const initialCount = currentCells.length;
      for (const cell of remaining.slice()) {
        const cellCorners = corners(cell).map(tupleKey);
        if (currentCells.length === 0) {
          cellCorners.forEach(c => currentCorners.add(c));
          currentCells.push(cell);
          removeFirstEqual(cell);
        } else {
          let count = 0;
          for (const c of cellCorners) {
            if (currentCorners.has(c)) {
              count++;
            }
          }
          if (count > 0) {
            cellCorners.forEach(c => currentCorners.add(c));
            currentCells.push(cell);
            removeFirstEqual(cell);
          }
        }
      }
      if (currentCells.length === initialCount) {
        tables.push(currentCells.slice());
        currentCorners.clear();
        currentCells = [];
      }
    }
    if (currentCells.length) {
      tables.push(currentCells.slice());
    }
    const minCorner = t => {
      let best = null;
      for (const c of t) {
        const k = [c[1], c[0]];
        if (best === null || cmpTuple(k, best) < 0) {
          best = k;
        }
      }
      return best;
    };
    return sortedBy(tables, minCorner).filter(t => t.length > 1);
  }

  class Table {
    constructor(page, cells) {
      this.page = page;
      this.cells = cells;
    }

    get bbox() {
      const c = this.cells;
      return [
        pyMinOf(c.map(x => x[0])),
        pyMinOf(c.map(x => x[1])),
        pyMaxOf(c.map(x => x[2])),
        pyMaxOf(c.map(x => x[3])),
      ];
    }

    getRowsOrCols(isRow) {
      const axis = isRow ? 0 : 1;
      const antiaxis = isRow ? 1 : 0;
      const sorted = sortedBy(this.cells, c => [c[antiaxis], c[axis]]);
      const xs = Array.from(new Set(this.cells.map(c => c[axis]))).sort(cmpScalar);
      const rows = [];
      for (const [, rowCells] of groupBy(sorted, c => c[antiaxis])) {
        const xdict = new Map();
        for (const cell of rowCells) {
          xdict.set(cell[axis], cell);
        }
        const cells = xs.map(x => (xdict.has(x) ? xdict.get(x) : null));
        const nn = cells.filter(Boolean);
        rows.push({
          cells,
          bbox: [
            pyMinOf(nn.map(c => c[0])),
            pyMinOf(nn.map(c => c[1])),
            pyMaxOf(nn.map(c => c[2])),
            pyMaxOf(nn.map(c => c[3])),
          ],
        });
      }
      return rows;
    }

    get rows() {
      return this.getRowsOrCols(true);
    }

    get columns() {
      return this.getRowsOrCols(false);
    }

    extract(kwargs = {}) {
      const chars = this.page.chars;
      const tableArr = [];
      const charInBbox = (char, bbox) => {
        const vMid = (char.top + char.bottom) / 2;
        const hMid = (char.x0 + char.x1) / 2;
        const [x0, top, x1, bottom] = bbox;
        return hMid >= x0 && hMid < x1 && vMid >= top && vMid < bottom;
      };
      for (const row of this.rows) {
        const arr = [];
        const rowChars = chars.filter(c => charInBbox(c, row.bbox));
        for (const cell of row.cells) {
          if (cell === null) {
            arr.push(null);
          } else {
            const cellChars = rowChars.filter(c => charInBbox(c, cell));
            if (cellChars.length) {
              arr.push(extractText(cellChars, kwargs));
            } else {
              arr.push("");
            }
          }
        }
        tableArr.push(arr);
      }
      return tableArr;
    }
  }

  class TableFinder {
    constructor(page, settings) {
      this.page = page;
      this.settings = resolveTableSettings(settings);
      this.edges = this.getEdges();
      this.intersections = edgesToIntersections(
        this.edges,
        this.settings.intersection_x_tolerance,
        this.settings.intersection_y_tolerance
      );
      this.cells = intersectionsToCells(this.intersections);
      this.tables = cellsToTables(this.cells).map(group => new Table(this.page, group));
    }

    getEdges() {
      const settings = this.settings;
      for (const orientation of ["vertical", "horizontal"]) {
        const strategy = settings[orientation + "_strategy"];
        if (strategy === "explicit") {
          const lines = settings["explicit_" + orientation + "_lines"];
          if (lines === null || lines === undefined) {
            throw new PlumberError("object of type 'NoneType' has no len()", "TypeError");
          }
          if (lines.length < 2) {
            throw new PlumberError(
              `If ${orientation}_strategy == 'explicit', explicit_${orientation}_lines must be specified as a list/tuple of two or more floats/ints.`
            );
          }
        }
      }
      const vStrat = settings.vertical_strategy;
      const hStrat = settings.horizontal_strategy;
      let words = null;
      if (vStrat === "text" || hStrat === "text") {
        words = this.page.extractWords(settings.text_settings || {});
      }
      const pageBbox = this.page.bbox;
      const vExplicit = [];
      for (const desc of settings.explicit_vertical_lines || []) {
        if (desc !== null && typeof desc === "object" && !Array.isArray(desc)) {
          for (const e of objToEdges(desc)) {
            if (e.orientation === "v") {
              vExplicit.push(e);
            }
          }
        } else {
          vExplicit.push({
            x0: desc,
            x1: desc,
            top: pageBbox[1],
            bottom: pageBbox[3],
            height: pageBbox[3] - pageBbox[1],
            orientation: "v",
          });
        }
      }
      let vBase;
      if (vStrat === "lines") {
        vBase = filterEdges(this.page.edges, "v");
      } else if (vStrat === "lines_strict") {
        vBase = filterEdges(this.page.edges, "v", "line");
      } else if (vStrat === "text") {
        vBase = wordsToEdgesV(words, settings.min_words_vertical);
      } else {
        vBase = [];
      }
      const v = vBase.concat(vExplicit);
      const hExplicit = [];
      for (const desc of settings.explicit_horizontal_lines || []) {
        if (desc !== null && typeof desc === "object" && !Array.isArray(desc)) {
          for (const e of objToEdges(desc)) {
            if (e.orientation === "h") {
              hExplicit.push(e);
            }
          }
        } else {
          hExplicit.push({
            x0: pageBbox[0],
            x1: pageBbox[2],
            width: pageBbox[2] - pageBbox[0],
            top: desc,
            bottom: desc,
            orientation: "h",
          });
        }
      }
      let hBase;
      if (hStrat === "lines") {
        hBase = filterEdges(this.page.edges, "h");
      } else if (hStrat === "lines_strict") {
        hBase = filterEdges(this.page.edges, "h", "line");
      } else if (hStrat === "text") {
        hBase = wordsToEdgesH(words, settings.min_words_horizontal);
      } else {
        hBase = [];
      }
      const h = hBase.concat(hExplicit);
      let edges = v.concat(h);
      edges = mergeEdges(
        edges,
        settings.snap_x_tolerance,
        settings.snap_y_tolerance,
        settings.join_x_tolerance,
        settings.join_y_tolerance
      );
      return filterEdges(edges, null, null, settings.edge_min_length);
    }
  }

  // ----------------------------------------------------------------------------------------
  // Page / CroppedPage (pdfplumber.page)
  // ----------------------------------------------------------------------------------------

  class BasePage {
    get width() {
      return this.bbox[2] - this.bbox[0];
    }
    get height() {
      return this.bbox[3] - this.bbox[1];
    }
    get chars() {
      return this.objects.char || [];
    }
    get lines() {
      return this.objects.line || [];
    }
    get rects() {
      return this.objects.rect || [];
    }
    get curves() {
      return this.objects.curve || [];
    }
    get edges() {
      if (!this._edges) {
        const lineEdges = this.lines.map(lineToEdge);
        const rectEdges = [];
        for (const r of this.rects) {
          rectEdges.push(...rectToEdges(r));
        }
        const curveEdges = [];
        for (const c of this.curves) {
          curveEdges.push(...curveToEdges(c));
        }
        this._edges = lineEdges.concat(rectEdges, curveEdges);
      }
      return this._edges;
    }
    crop(bbox, relative = false, strict = true) {
      return new CroppedPage(this, bbox, cropToBbox, relative, strict);
    }
    withinBbox(bbox, relative = false, strict = true) {
      return new CroppedPage(this, bbox, withinBbox, relative, strict);
    }
    outsideBbox(bbox, relative = false, strict = true) {
      return new CroppedPage(this, bbox, outsideBbox, relative, strict);
    }
    findTables(settings) {
      return new TableFinder(this, resolveTableSettings(settings)).tables;
    }
    extractTables(settings) {
      const tset = resolveTableSettings(settings);
      const tables = new TableFinder(this, tset).tables;
      return tables.map(t => t.extract(Object.assign({}, tset.text_settings || {})));
    }
    extractTable(settings) {
      const tset = resolveTableSettings(settings);
      const tables = new TableFinder(this, tset).tables;
      if (!tables.length) {
        return null;
      }
      const largest = sortedBy(tables, t => [-t.cells.length, t.bbox[1], t.bbox[0]])[0];
      return largest.extract(Object.assign({}, tset.text_settings || {}));
    }
    extractText(kwargs = {}) {
      const full = {
        layout_bbox: this.bbox,
        layout_width: this.width,
        layout_height: this.height,
      };
      Object.assign(full, kwargs);
      return charsToTextmapString(this.chars, full);
    }
    extractWords(kwargs = {}) {
      return extractWords(this.chars, kwargs);
    }
    close() {
      this._edges = null;
    }
  }

  class Page extends BasePage {
    constructor({ pageNumber, initialDoctop, rotation, mediabox, objects }) {
      super();
      this.page_number = pageNumber;
      this.initial_doctop = initialDoctop;
      this.rotation = rotation;
      this.mediabox = mediabox;
      this.cropbox = mediabox;
      this.bbox = mediabox;
      this.objects = objects;
      this.root_page = this;
    }
  }

  function testProposedBbox(bbox, parentBbox) {
    const bboxArea = calculateArea(bbox);
    if (bboxArea === 0) {
      throw new PlumberError(`Bounding box ${fmtBbox(bbox)} has an area of zero.`);
    }
    const overlap = getBboxOverlap(bbox, parentBbox);
    if (overlap === null) {
      throw new PlumberError(
        `Bounding box ${fmtBbox(bbox)} is entirely outside parent page bounding box ${fmtBbox(parentBbox)}`
      );
    }
    const overlapArea = calculateArea(overlap);
    if (overlapArea < bboxArea) {
      throw new PlumberError(
        `Bounding box ${fmtBbox(bbox)} is not fully within parent page bounding box ${fmtBbox(parentBbox)}`
      );
    }
  }

  class CroppedPage extends BasePage {
    constructor(parentPage, cropBbox, cropFn, relative, strict) {
      super();
      if (relative) {
        const [oX0, oTop] = parentPage.bbox;
        const [x0, top, x1, bottom] = cropBbox;
        cropBbox = [x0 + oX0, top + oTop, x1 + oX0, bottom + oTop];
      }
      if (strict) {
        testProposedBbox(cropBbox, parentPage.bbox);
      }
      this.parent_page = parentPage;
      this.root_page = parentPage.root_page;
      this.page_number = parentPage.page_number;
      this.initial_doctop = parentPage.initial_doctop;
      this.rotation = parentPage.rotation;
      this.mediabox = parentPage.mediabox;
      this.cropbox = parentPage.cropbox;
      this._cropFn = objs => cropFn(objs, cropBbox);
      this.bbox = cropFn === outsideBbox ? parentPage.bbox : cropBbox.slice();
      this._objects = null;
    }
    get objects() {
      if (!this._objects) {
        const out = {};
        for (const [k, v] of Object.entries(this.parent_page.objects)) {
          out[k] = this._cropFn(v);
        }
        this._objects = out;
      }
      return this._objects;
    }
  }

  // ----------------------------------------------------------------------------------------
  // Emulasi pdfminer: memutar ulang operator list pdf.js
  // ----------------------------------------------------------------------------------------

  const IDENTITY = [1, 0, 0, 1, 0, 0];

  function multMatrix(m1, m0) {
    const [a1, b1, c1, d1, e1, f1] = m1;
    const [a0, b0, c0, d0, e0, f0] = m0;
    return [
      a0 * a1 + c0 * b1,
      b0 * a1 + d0 * b1,
      a0 * c1 + c0 * d1,
      b0 * c1 + d0 * d1,
      a0 * e1 + c0 * f1 + e0,
      b0 * e1 + d0 * f1 + f0,
    ];
  }
  function translateMatrix(m, v) {
    const [a, b, c, d, e, f] = m;
    const [x, y] = v;
    return [a, b, c, d, x * a + y * c + e, x * b + y * d + f];
  }
  function applyMatrixPt(m, v) {
    const [a, b, c, d, e, f] = m;
    const [x, y] = v;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  function getBound(pts) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of pts) {
      x0 = pyMin2(x0, x);
      y0 = pyMin2(y0, y);
      x1 = pyMax2(x1, x);
      y1 = pyMax2(y1, y);
    }
    return [x0, y0, x1, y1];
  }

  function pdfjsGlyphText(glyph) {
    if (!glyph) {
      return "";
    }
    return typeof glyph.unicode === "string" ? glyph.unicode : String(glyph.unicode);
  }

  // Teks karakter persis seperti pdfminer: ToUnicode -> encoding (+Differences) -> "(cid:N)".
  function makeTextFn(pm) {
    if (!pm || pm.uniFromPdfjs) {
      return glyph => pdfjsGlyphText(glyph);
    }
    const tu = pm.toUnicode || null;
    const c2u = pm.kind !== "cid" ? pm.cid2unicode || null : null;
    const has = Object.prototype.hasOwnProperty;
    return (glyph, cid) => {
      if (tu) {
        if (tu.identity) {
          return cid <= 0xffff ? String.fromCharCode(cid) : String.fromCodePoint(cid);
        }
        if (tu.map && has.call(tu.map, cid)) {
          return tu.map[cid];
        }
      }
      if (c2u && has.call(c2u, cid)) {
        return c2u[cid];
      }
      return "(cid:" + cid + ")";
    };
  }

  // Model font ala pdfminer (lebar karakter, descent, multibyte) dari info "pm" worker.
  function makeFontModel(fontObj, afmTable) {
    const pm = fontObj && typeof fontObj === "object" ? fontObj.pm : null;
    const model = {
      kind: "simple",
      isMultibyte: false,
      isVertical: false,
      hscale: 0.001,
      vscale: 0.001,
      descent: 0,
      fontname: (fontObj && fontObj.name) || "unknown",
      charWidth: null,
      fallback: !pm,
      toText: makeTextFn(pm),
      crash: pm && pm.crash ? String(pm.crash) : null,
    };
    if (!pm) {
      // Tidak ada info pdfminer (font gagal dimuat): perkiraan dari pdf.js.
      const fm = (fontObj && fontObj.fontMatrix) || [0.001, 0, 0, 0.001, 0, 0];
      model.charWidth = glyph => (glyph && typeof glyph.width === "number" ? glyph.width : 0) * fm[0];
      model.isMultibyte = !!(fontObj && fontObj.composite);
      return model;
    }
    model.kind = pm.kind;
    if (pm.kind === "cid") {
      model.isMultibyte = true;
      model.isVertical = !!fontObj.vertical;
      let descent = typeof pm.descent === "number" ? pm.descent : 0;
      if (descent > 0) {
        descent = -descent;
      }
      model.descent = descent;
      const widths = pm.cidWidths || {};
      const dw = typeof pm.dw === "number" ? pm.dw : 1000;
      model.charWidth = (glyph, cid) => {
        const w = Object.prototype.hasOwnProperty.call(widths, cid) ? widths[cid] : null;
        return (typeof w === "number" ? w : dw) * model.hscale;
      };
      return model;
    }
    const afm = pm.kind === "simple" && afmTable && Object.prototype.hasOwnProperty.call(afmTable, pm.baseFont)
      ? afmTable[pm.baseFont]
      : null;
    if (afm) {
      let descent = typeof afm.descent === "number" ? afm.descent : 0;
      if (descent > 0) {
        descent = -descent;
      }
      model.descent = descent;
      model.fontname = pm.baseFont;
      model.charWidth = (glyph, cid, text) => {
        const w = Object.prototype.hasOwnProperty.call(afm.widths, text) ? afm.widths[text] : 0;
        return w * model.hscale;
      };
      return model;
    }
    const firstChar = pm.firstChar || 0;
    const widthList = pm.widths;
    const missingWidth = typeof pm.missingWidth === "number" ? pm.missingWidth : 0;
    const widthOf = cid => {
      if (widthList) {
        const idx = cid - firstChar;
        if (idx >= 0 && idx < widthList.length && typeof widthList[idx] === "number") {
          return widthList[idx];
        }
        return missingWidth;
      }
      return cid >= firstChar && cid < firstChar + 256 ? 0 : missingWidth;
    };
    if (pm.kind === "type3") {
      const fm = pm.fontMatrix && pm.fontMatrix.length === 6 ? pm.fontMatrix : [0.001, 0, 0, 0.001, 0, 0];
      model.hscale = fm[0] * 1 + fm[2] * 1;
      model.vscale = fm[1] * 1 + fm[3] * 1;
      const bbox = pm.bbox && pm.bbox.length === 4 ? pm.bbox : [0, 0, 0, 0];
      model.descent = typeof bbox[1] === "number" ? bbox[1] : 0;
    } else {
      let descent = typeof pm.descent === "number" ? pm.descent : 0;
      if (descent > 0) {
        descent = -descent;
      }
      model.descent = descent;
    }
    model.charWidth = (glyph, cid) => widthOf(cid) * model.hscale;
    return model;
  }

  function newTextState() {
    return {
      font: null,
      fontsize: 0,
      charspace: 0,
      wordspace: 0,
      scaling: 100,
      leading: 0,
      render: 0,
      rise: 0,
      matrix: IDENTITY,
      linematrix: [0, 0],
    };
  }
  function copyTextState(ts) {
    return Object.assign({}, ts);
  }

  // Memutar ulang operator list satu halaman; hasil: objek LT* (koordinat pdfminer).
  function replayOperatorList(opList, OPS, fonts, initialCtm) {
    const fnArray = opList.fnArray;
    const argsArray = opList.argsArray;
    const out = { char: [], line: [], rect: [], curve: [] };
    const frames = [];
    let fr = { ctm: initialCtm, ts: newTextState(), gstack: [], curpath: [] };
    let deviceCtm = initialCtm;
    let warnings = 0;

    const paintPath = (path, stroke, fill) => {
      const shape = path.map(p => p[0]).join("");
      if (shape.slice(0, 1) !== "m") {
        return;
      }
      let mCount = 0;
      for (const ch of shape) {
        if (ch === "m") {
          mCount++;
        }
      }
      if (mCount > 1) {
        const re = /m[^m]+/g;
        let m;
        while ((m = re.exec(shape)) !== null) {
          paintPath(path.slice(m.index, m.index + m[0].length), stroke, fill);
        }
        return;
      }
      const pts = path.map(p => applyMatrixPt(deviceCtm, p[0] !== "h" ? p.slice(-2) : path[0].slice(-2)));
      const linewidth = 0;
      if (shape === "mlh" || shape === "ml") {
        out.line.push({ kind: "line", pts: [pts[0], pts[1]], stroke, fill, linewidth });
      } else if (shape === "mlllh" || shape === "mllll") {
        const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = pts;
        const isClosedLoop = pts[0][0] === pts[4][0] && pts[0][1] === pts[4][1];
        const hasSquare =
          (x0 === x1 && y1 === y2 && x2 === x3 && y3 === y0) || (y0 === y1 && x1 === x2 && y2 === y3 && x3 === x0);
        if (isClosedLoop && hasSquare) {
          const [rx0, ry0] = pts[0];
          const [rx1, ry1] = pts[2];
          out.rect.push({
            kind: "rect",
            pts: [
              [rx0, ry0],
              [rx1, ry0],
              [rx1, ry1],
              [rx0, ry1],
            ],
            stroke,
            fill,
            linewidth,
          });
        } else {
          out.curve.push({ kind: "curve", pts, stroke, fill, linewidth });
        }
      } else {
        out.curve.push({ kind: "curve", pts, stroke, fill, linewidth });
      }
    };

    const renderString = seq => {
      const ts = fr.ts;
      const font = ts.font;
      const matrix = multMatrix(ts.matrix, deviceCtm);
      const fontsize = ts.fontsize;
      const scaling = ts.scaling * 0.01;
      const charspace = ts.charspace * scaling;
      let wordspace = ts.wordspace * scaling;
      const rise = ts.rise;
      if (font.isMultibyte) {
        wordspace = 0;
      }
      const dxscale = 0.001 * fontsize * scaling;
      let [x, y] = ts.linematrix;
      let needcharspace = false;
      const vertical = font.isVertical;
      for (const obj of seq) {
        if (typeof obj === "number") {
          if (vertical) {
            y -= obj * dxscale;
          } else {
            x -= obj * dxscale;
          }
          needcharspace = true;
          continue;
        }
        if (!obj || typeof obj !== "object") {
          continue;
        }
        const cid = font.isMultibyte && typeof obj.pmCid === "number" ? obj.pmCid : obj.originalCharCode;
        const text = font.toText(obj, cid);
        if (needcharspace) {
          if (vertical) {
            y += charspace;
          } else {
            x += charspace;
          }
        }
        // render_char / LTChar (horizontal)
        const charMatrix = translateMatrix(matrix, [x, y]);
        const textwidth = font.charWidth(obj, cid, text);
        const adv = textwidth * fontsize * scaling;
        const descent = font.descent * font.vscale * fontsize;
        const ll = [0, descent + rise];
        const ur = [adv, descent + rise + fontsize];
        const [a, b, c, d] = charMatrix;
        const upright = a * d * scaling > 0 && b * c <= 0;
        let [cx0, cy0] = applyMatrixPt(charMatrix, ll);
        let [cx1, cy1] = applyMatrixPt(charMatrix, ur);
        if (cx1 < cx0) {
          [cx0, cx1] = [cx1, cx0];
        }
        if (cy1 < cy0) {
          [cy0, cy1] = [cy1, cy0];
        }
        out.char.push({
          kind: "char",
          text,
          x0: cx0,
          y0: cy0,
          x1: cx1,
          y1: cy1,
          adv,
          upright,
          fontname: font.fontname,
          matrix: charMatrix,
        });
        if (vertical) {
          y += adv;
        } else {
          x += adv;
        }
        if (cid === 32 && wordspace) {
          if (vertical) {
            y += wordspace;
          } else {
            x += wordspace;
          }
        }
        needcharspace = true;
      }
      ts.linematrix = [x, y];
    };

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      const ts = fr.ts;
      switch (fn) {
        case OPS.save:
          fr.gstack.push([fr.ctm, copyTextState(ts)]);
          break;
        case OPS.restore:
          if (fr.gstack.length) {
            const [ctm, saved] = fr.gstack.pop();
            fr.ctm = ctm;
            fr.ts = saved;
            deviceCtm = fr.ctm;
          }
          break;
        case OPS.transform:
          fr.ctm = multMatrix(args, fr.ctm);
          deviceCtm = fr.ctm;
          break;
        case OPS.constructPath: {
          const ops = args[0];
          const coords = args[1];
          let j = 0;
          for (const op of ops) {
            switch (op) {
              case OPS.moveTo:
                fr.curpath.push(["m", coords[j], coords[j + 1]]);
                j += 2;
                break;
              case OPS.lineTo:
                fr.curpath.push(["l", coords[j], coords[j + 1]]);
                j += 2;
                break;
              case OPS.curveTo:
                fr.curpath.push(["c", coords[j], coords[j + 1], coords[j + 2], coords[j + 3], coords[j + 4], coords[j + 5]]);
                j += 6;
                break;
              case OPS.curveTo2:
                fr.curpath.push(["v", coords[j], coords[j + 1], coords[j + 2], coords[j + 3]]);
                j += 4;
                break;
              case OPS.curveTo3:
                fr.curpath.push(["y", coords[j], coords[j + 1], coords[j + 2], coords[j + 3]]);
                j += 4;
                break;
              case OPS.closePath:
                fr.curpath.push(["h"]);
                break;
              case OPS.rectangle: {
                const x = coords[j];
                const y = coords[j + 1];
                const w = coords[j + 2];
                const h = coords[j + 3];
                j += 4;
                fr.curpath.push(["m", x, y], ["l", x + w, y], ["l", x + w, y + h], ["l", x, y + h], ["h"]);
                break;
              }
              default:
                warnings++;
            }
          }
          break;
        }
        case OPS.stroke:
          paintPath(fr.curpath, true, false);
          fr.curpath = [];
          break;
        case OPS.closeStroke:
          fr.curpath.push(["h"]);
          paintPath(fr.curpath, true, false);
          fr.curpath = [];
          break;
        case OPS.fill:
        case OPS.eoFill:
          paintPath(fr.curpath, false, true);
          fr.curpath = [];
          break;
        case OPS.fillStroke:
        case OPS.eoFillStroke:
          paintPath(fr.curpath, true, true);
          fr.curpath = [];
          break;
        case OPS.closeFillStroke:
        case OPS.closeEOFillStroke:
          fr.curpath.push(["h"]);
          paintPath(fr.curpath, true, true);
          fr.curpath = [];
          break;
        case OPS.endPath:
          fr.curpath = [];
          break;
        case OPS.beginText:
          ts.matrix = IDENTITY;
          ts.linematrix = [0, 0];
          break;
        case OPS.setCharSpacing:
          ts.charspace = args[0];
          break;
        case OPS.setWordSpacing:
          ts.wordspace = args[0];
          break;
        case OPS.setHScale:
          ts.scaling = args[0];
          break;
        case OPS.setLeading:
          ts.leading = -args[0];
          break;
        case OPS.setTextRise:
          ts.rise = args[0];
          break;
        case OPS.setTextRenderingMode:
          ts.render = args[0];
          break;
        case OPS.setFont:
          ts.font = fonts.get(args[0]) || null;
          if (ts.font && ts.font.crash) {
            // pdfminer gagal membaca font ini (exe juga akan gagal pada PDF ini).
            throw new PlumberError("Font tidak bisa dibaca pdfminer: " + ts.font.crash);
          }
          ts.fontsize = args[1];
          break;
        case OPS.moveText: {
          const [tx, ty] = args;
          const [a, b, c, d, e, f] = ts.matrix;
          ts.matrix = [a, b, c, d, tx * a + ty * c + e, tx * b + ty * d + f];
          ts.linematrix = [0, 0];
          break;
        }
        case OPS.setLeadingMoveText: {
          const [tx, ty] = args;
          const [a, b, c, d, e, f] = ts.matrix;
          ts.matrix = [a, b, c, d, tx * a + ty * c + e, tx * b + ty * d + f];
          ts.leading = ty;
          ts.linematrix = [0, 0];
          break;
        }
        case OPS.setTextMatrix:
          ts.matrix = args.slice(0, 6);
          ts.linematrix = [0, 0];
          break;
        case OPS.nextLine: {
          if (args && args[0] === "pmDoubleQuote") {
            // pdfminer tidak memindahkan baris untuk operator ".
            break;
          }
          const [a, b, c, d, e, f] = ts.matrix;
          ts.matrix = [a, b, c, d, ts.leading * c + e, ts.leading * d + f];
          ts.linematrix = [0, 0];
          break;
        }
        case OPS.showText:
          if (ts.font) {
            renderString(args[0]);
          }
          break;
        case OPS.paintFormXObjectBegin: {
          const m = Array.isArray(args[0]) && args[0].length === 6 ? args[0] : IDENTITY;
          frames.push(fr);
          fr = { ctm: multMatrix(m, fr.ctm), ts: newTextState(), gstack: [], curpath: [] };
          deviceCtm = fr.ctm;
          break;
        }
        case OPS.paintFormXObjectEnd:
          if (frames.length) {
            fr = frames.pop();
          }
          break;
        default:
          break;
      }
    }
    return { objects: out, warnings };
  }

  // Konversi objek LT* -> dict pdfplumber (Page.process_object).
  function toPlumberObjects(lt, geom, pageNumber, initialDoctop) {
    const height = geom.height;
    const mbX0 = geom.mediabox[0];
    const mbTop = geom.mediabox[1];
    const point2coord = pt => [geom.mediabox[0] + pt[0], geom.mediabox[1] + height - pt[1]];
    const finish = attr => {
      attr.top = height - attr.y1 + mbTop;
      attr.bottom = height - attr.y0 + mbTop;
      attr.doctop = initialDoctop + attr.top;
      if (mbX0 !== 0) {
        attr.x0 = attr.x0 + mbX0;
        attr.x1 = attr.x1 + mbX0;
      }
      return attr;
    };
    const objects = {};
    if (lt.char.length) {
      objects.char = lt.char.map(c =>
        finish({
          object_type: "char",
          page_number: pageNumber,
          text: c.text,
          fontname: c.fontname,
          adv: c.adv,
          upright: c.upright,
          matrix: c.matrix,
          x0: c.x0,
          y0: c.y0,
          x1: c.x1,
          y1: c.y1,
          width: c.x1 - c.x0,
          height: c.y1 - c.y0,
          size: c.y1 - c.y0,
        })
      );
    }
    for (const kind of ["line", "rect", "curve"]) {
      if (!lt[kind].length) {
        continue;
      }
      objects[kind] = lt[kind].map(o => {
        const [x0, y0, x1, y1] = getBound(o.pts);
        return finish({
          object_type: kind,
          page_number: pageNumber,
          x0,
          y0,
          x1,
          y1,
          width: x1 - x0,
          height: y1 - y0,
          pts: o.pts.map(point2coord),
          linewidth: o.linewidth,
          stroke: o.stroke,
          fill: o.fill,
        });
      });
    }
    return objects;
  }

  // Geometri halaman ala pdfplumber (Page.__init__) + CTM awal ala pdfminer (process_page).
  function pageGeometry(rawMediaBox, rotation) {
    const [r0, r1, r2, r3] = rawMediaBox;
    const [x0, x1] = r0 <= r2 ? [r0, r2] : [r2, r0];
    const [y0, y1] = r1 <= r3 ? [r1, r3] : [r3, r1];
    const mbRaw = rotation === 90 || rotation === 270 ? [y0, x0, y1, x1] : [x0, y0, x1, y1];
    const mbHeight = mbRaw[3] - mbRaw[1];
    const mediabox = [mbRaw[0], mbHeight - mbRaw[3], mbRaw[2], mbHeight - mbRaw[1]];
    let ctm;
    if (rotation === 90) {
      ctm = [0, -1, 1, 0, -r1, r2];
    } else if (rotation === 180) {
      ctm = [-1, 0, 0, -1, r2, r3];
    } else if (rotation === 270) {
      ctm = [0, 1, -1, 0, r3, -r0];
    } else {
      ctm = [1, 0, 0, 1, -r0, -r1];
    }
    return {
      mediabox,
      ctm,
      width: mediabox[2] - mediabox[0],
      height: mediabox[3] - mediabox[1],
    };
  }

  function waitCommonObj(proxy, name, timeoutMs) {
    return new Promise(resolve => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve(null);
        }
      }, timeoutMs);
      try {
        proxy.commonObjs.get(name, data => {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(data);
          }
        });
      } catch (e) {
        done = true;
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  class PlumberDocument {
    constructor(pdfjsLib, doc, pageInfos, afmTable) {
      this.pdfjsLib = pdfjsLib;
      this.doc = doc;
      this.pageInfos = pageInfos;
      this.afmTable = afmTable;
      this.numPages = pageInfos.length;
      this.fontModels = new Map();
    }

    async page(index) {
      const info = this.pageInfos[index];
      if (info.page) {
        return info.page;
      }
      const OPS = this.pdfjsLib.OPS;
      const opList = await info.proxy.getOperatorList({
        annotationMode: this.pdfjsLib.AnnotationMode.DISABLE,
      });
      const names = new Set();
      for (let i = 0; i < opList.fnArray.length; i++) {
        if (opList.fnArray[i] === OPS.setFont) {
          names.add(opList.argsArray[i][0]);
        }
      }
      const fonts = new Map();
      for (const name of names) {
        if (!this.fontModels.has(name)) {
          const data = await waitCommonObj(info.proxy, name, 15000);
          this.fontModels.set(name, makeFontModel(data, this.afmTable));
        }
        fonts.set(name, this.fontModels.get(name));
      }
      const { objects: lt } = replayOperatorList(opList, OPS, fonts, info.geom.ctm);
      const objects = toPlumberObjects(lt, info.geom, index + 1, info.initialDoctop);
      const page = new Page({
        pageNumber: index + 1,
        initialDoctop: info.initialDoctop,
        rotation: info.rotation,
        mediabox: info.geom.mediabox,
        objects,
      });
      page.fallbackFonts = [...fonts.values()].some(f => f.fallback);
      info.page = page;
      try {
        info.proxy.cleanup();
      } catch (e) {
        // abaikan
      }
      return page;
    }

    releasePage(index) {
      if (this.pageInfos[index]) {
        this.pageInfos[index].page = null;
      }
    }

    async destroy() {
      try {
        await this.doc.destroy();
      } catch (e) {
        // abaikan
      }
    }
  }

  async function openDocument(pdfjsLib, data, afmTable, extraParams) {
    const params = Object.assign({ data, verbosity: 0, isEvalSupported: false }, extraParams || {});
    const doc = await pdfjsLib.getDocument(params).promise;
    const pageInfos = [];
    let doctop = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const proxy = await doc.getPage(i);
      const pi = proxy._pageInfo || {};
      const raw = pi.pmRawMediaBox || pi.pmMediaBox || proxy.view;
      const rotation = proxy.rotate || 0;
      const geom = pageGeometry(raw, rotation);
      pageInfos.push({ proxy, geom, rotation, initialDoctop: doctop, page: null });
      doctop += geom.height;
    }
    return new PlumberDocument(pdfjsLib, doc, pageInfos, afmTable);
  }

  return {
    PlumberError,
    openDocument,
    // helper Python
    pyIsSpace,
    pyStrip,
    pySplitlines,
    pyMinOf,
    pyMaxOf,
    PY_WS_CLASS,
    // untuk pengujian
    _internal: {
      clusterList,
      clusterObjects,
      extractText,
      extractWords,
      charsToTextmapString,
      resolveTableSettings,
      TableFinder,
      Page,
      CroppedPage,
      pageGeometry,
      replayOperatorList,
      makeFontModel,
    },
  };
});
