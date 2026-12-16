// DOM and number formatting helpers.

// h("div", { class: "box", onclick: fn }, child, "text", [more]) -> HTMLElement
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

const nf = d => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const NF0 = nf(0), NF1 = nf(1), NF2 = nf(2);

export const fmtNum = (x, d = 0) => (d === 0 ? NF0 : d === 1 ? NF1 : d === 2 ? NF2 : nf(d)).format(x);
export const fmtRM = (x, cents = false) => "RM " + (cents ? NF2 : NF0).format(x);

export function fmtPct(p) {
  if (p > 0 && p < 0.005) return "<1%";
  return Math.round(p * 100) + "%";
}

// Days for display; Infinity is the open "100+" bin.
export const fmtDays = d => (Number.isFinite(d) ? NF0.format(Math.round(d)) : "100+");

export function fmtSigned(x, d = 1) {
  const s = Math.abs(x).toFixed(d);
  if (Number(s) === 0) return (0).toFixed(d);
  return (x > 0 ? "+" : "-") + s;
}

export function rangeText(lo, hi) {
  if (!Number.isFinite(lo)) return "100+ days";
  return `${fmtDays(lo)} to ${fmtDays(hi)} days`;
}

export function fmtAge(months) {
  const m = Math.round(Number(months));
  if (!Number.isFinite(m) || m < 0) return "";
  const y = Math.floor(m / 12), r = m % 12;
  const parts = [];
  if (y) parts.push(`${y} year${y > 1 ? "s" : ""}`);
  if (r) parts.push(`${r} month${r > 1 ? "s" : ""}`);
  return parts.join(" ") || "under 1 month";
}

export function fmtAgeShort(months) {
  const m = Math.round(Number(months));
  if (!Number.isFinite(m) || m < 0) return "";
  if (m < 12) return `${m} mo`;
  const y = Math.floor(m / 12), r = m % 12;
  return r ? `${y} yr ${r} mo` : `${y} yr`;
}

export function initials(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return words.slice(0, 2).map(w => Array.from(w)[0]).join("").toUpperCase();
}

// Fills every [data-fact="key"] element, used for measured facts on the How it works tab.
export function setFact(key, text) {
  document.querySelectorAll(`[data-fact="${key}"]`).forEach(n => { n.textContent = text; });
}
