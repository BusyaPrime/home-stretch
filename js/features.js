// Listing form + description -> model A feature vector. Mirrors tabular_text() in
// competitions/33_furgood/model_a/33_build_features.py; parity checked by tests/features_parity.mjs.
const RAW = ["Type", "Age", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "MaturitySize",
  "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "Quantity", "Fee", "State", "VideoAmt", "PhotoAmt"];
const KW = [["vaccin", "vaccin"], ["neuter|spay|steril", "neuter_spa"], ["adopt", "adopt"], ["urgent", "urgent"],
  ["free", "free"], ["toilet|litter", "toilet_lit"], ["friendly", "friendly"], ["healthy", "healthy"],
  ["rescue|stray", "rescue_str"], ["abandon", "abandon"]];
const isUpper = ch => ch !== ch.toLowerCase() && ch === ch.toUpperCase();

export function listingFeatures(p) {
  const f = {};
  for (const c of RAW) f["tab_" + c] = p[c] === undefined || p[c] === null || p[c] === "" ? NaN : Number(p[c]);
  const b1 = f.tab_Breed1, b2 = f.tab_Breed2;
  f.tab_pure = ((b2 === 0 || b2 === b1) && b1 !== 307) ? 1 : 0;
  f.tab_mixed307 = (b1 === 307 || b2 === 307) ? 1 : 0;
  f.tab_n_colors = [f.tab_Color1, f.tab_Color2, f.tab_Color3].filter(v => v > 0).length;
  f.tab_fee_per_pet = f.tab_Fee / f.tab_Quantity;
  f.tab_age_years = f.tab_Age / 12;
  f.tab_age_mod12 = f.tab_Age % 12 === 0 ? 1 : 0;
  const name = p.Name ? String(p.Name) : "";
  const nameCp = Array.from(name);
  f.tab_has_name = nameCp.length > 0 ? 1 : 0;
  f.tab_name_generic = /no name|unknown|puppy|puppies|kitten|kittens|^dog$|^cat$|baby|pup/.test(name.toLowerCase()) ? 1 : 0;
  f.tab_name_len = nameCp.length;
  const d = p.Description ? String(p.Description) : "";
  const cp = Array.from(d);
  const words = d.split(/\s+/).filter(w => w.length > 0);
  f.txt_len = cp.length;
  f.txt_words = words.length;
  f.txt_upper_frac = cp.filter(isUpper).length / Math.max(cp.length, 1);
  f.txt_excl = cp.filter(ch => ch === "!").length;
  f.txt_nonascii_frac = cp.filter(ch => ch.codePointAt(0) > 127).length / Math.max(cp.length, 1);
  f.txt_has_phone = /\d{3}[- ]?\d{3,4}[- ]?\d{3,4}/.test(d) ? 1 : 0;
  const low = d.toLowerCase();
  for (const [re, nm] of KW) f["txt_kw_" + nm] = new RegExp(re).test(low) ? 1 : 0;
  return f;
}

export function toVector(f, order) {
  return order.map(k => (k in f ? f[k] : NaN));
}
