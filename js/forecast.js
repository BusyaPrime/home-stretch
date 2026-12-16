// Model A in the browser. A listing goes through features.js and two LightGBM models (lgbm.js): a 5-class
// classifier gives the wait distribution over the AdoptionSpeed bins, a regressor gives one speed score.
// Everything except loadModels() is a pure function, so tests/app_logic.mjs checks it in node.
import { loadModel, predict } from "./lgbm.js";
import { listingFeatures, toVector } from "./features.js";

// AdoptionSpeed bins. Bin 4 means "not adopted after 100 days" and counts as 100 days, so the expected wait is
// a floor for long-stay pets. The data has no pets that waited 91 to 99 days.
export const BINS = [
  { label: "Same day", lo: 0, hi: 0, days: 0 },
  { label: "1-7 days", lo: 1, hi: 7, days: 4 },
  { label: "8-30 days", lo: 8, hi: 30, days: 19 },
  { label: "31-90 days", lo: 31, hi: 90, days: 60.5 },
  { label: "100+ days", lo: 100, hi: Infinity, days: 100 },
];
export const CAP_DAYS = 100;

// Median characters per word of train.csv descriptions with at least one word: 5.382 (pandas, 2026-12-16).
// Used only when the what-if lengthens an empty description to 60 words.
const CHARS_PER_WORD = 5.382;

export const MODEL_FILES = ["model_a_reg.json", "model_a_cls.json", "model_a_meta.json"];

export async function loadModels(base = "models/") {
  const get = async name => {
    const res = await fetch(base + name);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const text = await res.text();
    return { json: JSON.parse(text), bytes: text.length };
  };
  const [reg, cls, meta] = await Promise.all(MODEL_FILES.map(get));
  return { reg: loadModel(reg.json), cls: loadModel(cls.json), meta: meta.json,
           bytes: reg.bytes + cls.bytes + meta.bytes };
}

export function expectedDays(p) {
  return p.reduce((s, pk, k) => s + pk * BINS[k].days, 0);
}

// q-quantile of the wait in days. Each bin's probability is spread evenly over its days; Infinity means "100+".
export function quantileDays(p, q) {
  let c = 0;
  for (let k = 0; k < BINS.length; k++) {
    const b = BINS[k];
    if (p[k] > 0 && c + p[k] >= q) {
      if (!Number.isFinite(b.hi)) return Infinity;
      return b.lo + (b.hi - b.lo) * Math.min(1, Math.max(0, (q - c) / p[k]));
    }
    c += p[k];
  }
  return Infinity;
}

// Model A photo inputs: three ridge heads (meta.ridge) on [cover embedding | L2-normalised mean of all photo
// embeddings], the vector model_a/33_pet_img.py built for every training pet.
export const IMG_FEATURES = ["img_r_speed", "img_r_wait100", "img_r_fast"];

// embs: L2-normalised embeddings of the listing's photos; cover: index of the cover photo, or -1 when the cover has
// no embedding (its half stays zero, like a training pet without photo 1). No photos: null.
export function photoVector(embs, cover) {
  if (!embs.length) return null;
  const d = embs[0].length, mean = new Float64Array(d), v = new Float64Array(2 * d);
  for (const e of embs) for (let i = 0; i < d; i++) mean[i] += e[i];
  let ss = 0;
  for (let i = 0; i < d; i++) { mean[i] /= embs.length; ss += mean[i] * mean[i]; }
  const n = Math.max(Math.sqrt(ss), 1e-6);
  if (cover >= 0) v.set(embs[cover], 0);
  for (let i = 0; i < d; i++) v[d + i] = mean[i] / n;
  return v;
}

// [img_r_speed, img_r_wait100, img_r_fast] = coef . v + intercept. Without a vector (no photos) this is the
// intercepts, which is what the zero vector of a photo-less training pet gives. Null if model A has no photo heads.
export function imgScores(meta, v) {
  const r = meta.ridge;
  if (!r) return null;
  return r.coef.map((row, k) => {
    let s = r.intercept[k];
    if (v) for (let i = 0; i < row.length; i++) s += row[i] * v[i];
    return s;
  });
}

// listing -> { probs, score, scoreBin, expected, lo, hi, features }. listing.imgR carries the photo scores from
// imgScores(); without it the listing counts as having no photos. `edit(features)` may change features in place.
export function forecast(models, listing, edit) {
  const features = listingFeatures(listing);
  const img = listing.imgR || imgScores(models.meta, null);
  if (img) IMG_FEATURES.forEach((k, i) => { features[k] = img[i]; });
  if (edit) edit(features);
  const x = toVector(features, models.meta.features);
  const probs = predict(models.cls, x);
  const score = predict(models.reg, x)[0];
  return {
    probs, score, scoreBin: models.meta.cuts.filter(c => score > c).length,
    expected: expectedDays(probs), lo: quantileDays(probs, 0.1), hi: quantileDays(probs, 0.9), features,
  };
}

// Funding goal = care until adoption + vet items the listing says are still missing, for every pet in the
// listing. "Not sure" counts as missing: without records a shelter usually vaccinates or sterilizes to be safe.
export function fundingGoal(listing, days, s) {
  const pets = Math.max(1, Math.round(Number(listing.Quantity)) || 1);
  const d = Number.isFinite(days) ? days : CAP_DAYS;
  const items = [{ key: "care", days: d, unit: s.daily, pets, amount: d * s.daily * pets }];
  const vax = Number(listing.Vaccinated), ster = Number(listing.Sterilized);
  // The cat price (2015 campaign, RM 120) covers vaccination and spay together, so a cat that still needs
  // sterilizing gets no separate vaccination item.
  const catSpayDue = Number(listing.Type) === 2 && ster !== 1;
  if (vax !== 1 && !catSpayDue) items.push({ key: "vax", status: vax === 3 ? "not sure" : "no", unit: s.vax, pets, amount: s.vax * pets });
  if (ster !== 1) {
    const cat = Number(listing.Type) === 2, unit = cat ? s.sterCat : s.sterDog;
    items.push({ key: "ster", species: cat ? "cat" : "dog", status: ster === 3 ? "not sure" : "no", unit, pets,
                 amount: unit * pets });
  }
  return { items, pets, total: items.reduce((a, it) => a + it.amount, 0) };
}

// What-if rows: the same listing with one field changed, re-run through the model.
// These are model associations from past listings, not causal effects. A label or note may be a function of the
// listing. The cover row needs listing.coverAlt = { n, imgR } (the photo coach's pick) and listing.coverNote.
export const WHAT_IFS = [
  { key: "vax", label: "Vaccinated: yes", done: "Already vaccinated",
    applies: l => Number(l.Vaccinated) !== 1, listing: l => ({ ...l, Vaccinated: 1 }) },
  { key: "ster", label: "Sterilized: yes", done: "Already sterilized",
    applies: l => Number(l.Sterilized) !== 1, listing: l => ({ ...l, Sterilized: 1 }) },
  { key: "photos", label: "3 more photos", done: "",
    applies: () => true, listing: l => ({ ...l, PhotoAmt: (Number(l.PhotoAmt) || 0) + 3 }) },
  { key: "cover", label: l => (l.coverAlt ? `Photo ${l.coverAlt.n} as the cover` : "Coach's pick as the cover"),
    done: l => l.coverNote || "Add photos to compare covers",
    applies: l => !!l.coverAlt, listing: l => ({ ...l, imgR: l.coverAlt.imgR }) },
  { key: "desc", label: "Description of 60+ words", done: "Already 60+ words",
    applies: (l, f) => !(f.txt_words >= 60),
    // Only length changes: other text signals (keywords, capitals) stay as written.
    edit: f => {
      const w = f.txt_words;
      f.txt_len = w > 0 ? Math.round(f.txt_len * 60 / w) : Math.round(60 * CHARS_PER_WORD);
      f.txt_words = 60;
    } },
];

const text = (v, l) => (typeof v === "function" ? v(l) : v);

export function whatIfs(models, listing, base) {
  const rows = [];
  let all = listing;
  const edits = [];
  for (const w of WHAT_IFS) {
    const label = text(w.label, listing);
    if (!w.applies(listing, base.features)) { rows.push({ key: w.key, label, applies: false, note: text(w.done, listing) }); continue; }
    const r = forecast(models, w.listing ? w.listing(listing) : listing, w.edit);
    rows.push({ key: w.key, label, applies: true, expected: r.expected, delta: r.expected - base.expected });
    if (w.listing) all = w.listing(all);
    if (w.edit) edits.push(w.edit);
  }
  if (rows.filter(r => r.applies).length > 1) {
    const r = forecast(models, all, f => edits.forEach(e => e(f)));
    rows.push({ key: "all", label: "All of the above", applies: true, expected: r.expected, delta: r.expected - base.expected });
  }
  return rows;
}
