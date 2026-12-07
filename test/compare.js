// Bandingkan dump JS vs dump referensi Python. Angka harus identik (===).
"use strict";
function compare(a, b, p = "$", diffs = [], limit = 40) {
  if (diffs.length >= limit) return diffs;
  if (typeof a === "number" && typeof b === "number") {
    if (a !== b) diffs.push(`${p}: js=${a} py=${b} (selisih ${a - b})`);
  } else if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) diffs.push(`${p}: panjang js=${a.length} py=${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) compare(a[i], b[i], `${p}[${i}]`, diffs, limit);
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (!(k in a)) diffs.push(`${p}.${k}: tidak ada di js`);
      else if (!(k in b)) diffs.push(`${p}.${k}: tidak ada di py`);
      else compare(a[k], b[k], `${p}.${k}`, diffs, limit);
    }
  } else if (a !== b) {
    diffs.push(`${p}: js=${JSON.stringify(a)} py=${JSON.stringify(b)}`);
  }
  return diffs;
}
module.exports = { compare };
