// "List a pet": the rescuer's form, the wait forecast, the funding goal, the what-if panel, cost settings and
// the photo box. Every change re-runs model A in the browser.
import { h, $, debounce, fmtRM, fmtNum, fmtPct, fmtDays, fmtSigned, rangeText, fmtAge, initials, setFact } from "./dom.js";
import { TYPES, GENDERS, BREEDS, DEFAULT_BREED, COLORS, SIZES, FUR, YES_NO, HEALTH, STATES, nameOf, breedName }
  from "./codes.js";
import { BINS, CAP_DAYS, forecast, fundingGoal, whatIfs, photoVector, imgScores } from "./forecast.js";
import { state, on, emit, DEFAULT_SETTINGS } from "./state.js";
import { scorePhotos, photoStats, photoModelsReady } from "./appeal.js";

const SRC_FOOD = "https://www.spca.org.my/wp-content/uploads/2024/03/CSR-@-SPCA-Selangor.pdf";
const SRC_VET = "https://www.spca.org.my/what-we-do/spay-neuter/";
const MAX_PHOTOS = 30;

const NONE = [[0, "None"]];
const breedsFor = l => BREEDS[Number(l.Type) === 2 ? 2 : 1];
const wordCount = s => String(s || "").split(/\s+/).filter(w => w.length > 0).length;

const GROUPS = [
  { title: "About the pet", fields: [
    { name: "Type", label: "Type", options: TYPES },
    { name: "Name", label: "Name", type: "text", attrs: { maxlength: 40, placeholder: "No name yet" } },
    { name: "Age", label: "Age (months)", type: "number", attrs: { min: 0, max: 255, step: 1 }, note: l => fmtAge(l.Age) },
    { name: "Gender", label: "Gender", options: GENDERS },
    { name: "Breed1", label: "Breed", options: breedsFor },
    { name: "Breed2", label: "Second breed", options: l => NONE.concat(breedsFor(l)) },
    { name: "Color1", label: "Main color", options: COLORS },
    { name: "Color2", label: "Second color", options: NONE.concat(COLORS) },
    { name: "Color3", label: "Third color", options: NONE.concat(COLORS) },
    { name: "MaturitySize", label: "Size when grown", options: SIZES },
    { name: "FurLength", label: "Fur length", options: FUR },
  ] },
  { title: "Health and care", fields: [
    { name: "Vaccinated", label: "Vaccinated", options: YES_NO },
    { name: "Dewormed", label: "Dewormed", options: YES_NO },
    { name: "Sterilized", label: "Sterilized", options: YES_NO },
    { name: "Health", label: "Health", options: HEALTH },
  ] },
  { title: "Listing", fields: [
    { name: "Quantity", label: "Pets in this listing", type: "number", attrs: { min: 1, max: 20, step: 1 } },
    { name: "Fee", label: "Adoption fee (RM)", type: "number", attrs: { min: 0, max: 3000, step: 1 } },
    { name: "State", label: "State", options: STATES },
    { name: "PhotoAmt", label: "Photos", type: "number", attrs: { min: 0, max: 30, step: 1 },
      note: () => (state.photos.length ? "Set from the photos you added" : "Adding photos below sets this") },
    { name: "VideoAmt", label: "Videos", type: "number", attrs: { min: 0, max: 8, step: 1 } },
    { name: "Description", label: "Description", type: "textarea", wide: true, attrs: { rows: 5, maxlength: 6000 },
      note: l => { const n = wordCount(l.Description); return `${n} word${n === 1 ? "" : "s"}`; } },
  ] },
];
const FIELDS = GROUPS.flatMap(g => g.fields);

const BASE = { Breed2: 0, Color3: 0, Health: 1, Quantity: 1, Fee: 0, VideoAmt: 0 };
export const PRESETS = [
  { label: "Young dog", listing: { ...BASE, Type: 1, Name: "Milo", Age: 18, Breed1: 307, Gender: 1, Color1: 1, Color2: 7,
    MaturitySize: 2, FurLength: 1, Vaccinated: 2, Dewormed: 1, Sterilized: 2, State: 41326, PhotoAmt: 2,
    Description: "Milo was found near a wet market in Klang. He is gentle, loves walks and gets along with other dogs. Looking for a patient family." } },
  { label: "Kitten", listing: { ...BASE, Type: 2, Name: "Oyen", Age: 2, Breed1: 266, Gender: 1, Color1: 3, Color2: 7,
    MaturitySize: 2, FurLength: 1, Vaccinated: 2, Dewormed: 1, Sterilized: 2, State: 41401, PhotoAmt: 4,
    Description: "Oyen is a playful orange kitten rescued from a drain after heavy rain. Litter trained, eats well and loves to chase string. Looking for a loving home in the Klang Valley." } },
  { label: "Senior dog", listing: { ...BASE, Type: 1, Name: "Ah Boy", Age: 96, Breed1: 307, Gender: 1, Color1: 2, Color2: 0,
    MaturitySize: 3, FurLength: 1, Vaccinated: 1, Dewormed: 1, Sterilized: 1, State: 41326, PhotoAmt: 1,
    Description: "Ah Boy is an old, calm dog. His owner passed away. Vaccinated and neutered." } },
  { label: "Litter of 3 puppies", listing: { ...BASE, Type: 1, Name: "", Age: 2, Breed1: 307, Gender: 3, Color1: 2, Color2: 7,
    MaturitySize: 2, FurLength: 1, Vaccinated: 2, Dewormed: 2, Sterilized: 2, Quantity: 3, State: 41326, PhotoAmt: 3,
    Description: "Three puppies found under a car. Healthy and playful." } },
];

const SETTINGS = [
  { key: "daily", label: "Daily care per pet (RM)", step: "0.01" },
  { key: "vax", label: "Vaccination (RM)", step: "1" },
  { key: "sterDog", label: "Sterilization, dog (RM)", step: "1" },
  { key: "sterCat", label: "Sterilization, cat (RM)", step: "1" },
];

let form, last = null, bars = null, photoSeq = 0, coachToken = 0;
// Photo coach state: idle (no photos), loading, scoring, ready or error; progress from scorePhotos().
const coach = { phase: "idle", error: "", progress: null };
// <img> elements are reused across re-renders so a thumbnail or the card photo does not flash while it re-decodes.
const thumbImgs = new Map();
let cardImg = null;
const el = name => form.elements.namedItem(name);

export function initRescuer() {
  form = $("#listing-form");
  buildFields();
  buildPresets();
  buildSettings();
  initPhotos();
  initSummaryBar();
  setListing(PRESETS[0].listing);

  const soon = debounce(update, 120);
  form.addEventListener("input", e => {
    if (e.target.name === "Type") onTypeChange();
    soon();
  });
  form.addEventListener("change", e => {
    if (e.target.name === "Type") onTypeChange();
    clampNumber(e.target);
    update();
  });
  form.addEventListener("submit", e => e.preventDefault());
  $("#details-box").addEventListener("toggle", () => { if (last) renderDetails(last.r); });
  on("models", update);
  on("models-error", showModelError);
  on("settings", update);
  update();
}

// ---------- form ----------

function buildFields() {
  const host = $("#form-fields");
  for (const g of GROUPS) {
    const id = "g-" + g.title.toLowerCase().replace(/\W+/g, "-");
    host.append(h("section", { class: "box", "aria-labelledby": id },
      h("div", { class: "box-header" }, h("h2", { class: "box-title", id }, g.title)),
      h("div", { class: "box-body form-grid" }, g.fields.map(fieldEl))));
  }
}

function fieldEl(f) {
  const id = "f-" + f.name;
  const noteId = f.note ? id + "-note" : null;
  let control;
  if (f.options) control = h("select", { id, name: f.name, class: "form-control" });
  else if (f.type === "textarea") control = h("textarea", { id, name: f.name, class: "form-control", ...f.attrs });
  else control = h("input", { id, name: f.name, class: "form-control", type: f.type,
    inputmode: f.type === "number" ? "numeric" : null, ...f.attrs });
  if (noteId) control.setAttribute("aria-describedby", noteId);
  return h("div", { class: "form-group" + (f.wide ? " wide" : "") },
    h("label", { for: id }, f.label), control, noteId ? h("p", { class: "note", id: noteId }) : null);
}

function refreshOptions(l) {
  for (const f of FIELDS) {
    if (!f.options) continue;
    const select = el(f.name);
    const opts = typeof f.options === "function" ? f.options(l) : f.options;
    const sig = opts.map(o => o[0]).join(",");
    if (select.dataset.sig === sig) continue;
    const keep = select.value;
    select.replaceChildren(...opts.map(([v, t]) => h("option", { value: v }, t)));
    select.dataset.sig = sig;
    const fallback = f.name === "Breed1" ? DEFAULT_BREED[Number(l.Type) === 2 ? 2 : 1] : opts[0][0];
    select.value = opts.some(([v]) => String(v) === keep) ? keep : String(fallback);
  }
}

// Mixed Breed (307) is a dog code in practice (4 cats in train.csv), so a cat starts as Domestic Short Hair.
function onTypeChange() {
  const l = readListing();
  refreshOptions(l);
  if (Number(l.Type) === 2) {
    if (el("Breed1").value === "307") el("Breed1").value = String(DEFAULT_BREED[2]);
    if (el("Breed2").value === "307") el("Breed2").value = "0";
  }
}

function setListing(l) {
  const listing = { ...l };
  if (state.photos.length) listing.PhotoAmt = state.photos.length;
  refreshOptions(listing);
  for (const f of FIELDS) {
    const v = listing[f.name];
    el(f.name).value = v === undefined || v === null ? "" : String(v);
  }
}

function readListing() {
  const l = {};
  for (const f of FIELDS) {
    const v = el(f.name).value;
    l[f.name] = f.options || f.type === "number" ? (v === "" ? "" : Number(v)) : v;
  }
  return l;
}

function clampNumber(input) {
  if (!input || input.type !== "number" || input.value === "") return;
  const v = Number(input.value);
  if (!Number.isFinite(v)) return;
  const min = input.min === "" ? -Infinity : Number(input.min), max = input.max === "" ? Infinity : Number(input.max);
  const c = Math.min(max, Math.max(min, input.step === "1" ? Math.round(v) : v));
  if (c !== v) input.value = String(c);
}

function buildPresets() {
  const host = $("#presets");
  for (const p of PRESETS) {
    host.append(h("button", { type: "button", class: "btn btn-sm", onclick: () => { setListing(p.listing); update(); } }, p.label));
  }
}

// ---------- outputs ----------

function update() {
  const l = readListing();
  for (const f of FIELDS) if (f.note) $(`#f-${f.name}-note`).textContent = f.note(l);
  if (!state.models) { renderCoach(null, null); return; }
  Object.assign(l, photoInputs());
  const r = forecast(state.models, l);
  const goal = fundingGoal(l, r.expected, state.settings);
  last = { l, r, goal };
  renderForecast(r, l);
  renderGoal(l, r, goal);
  renderWhatIf(l, r);
  renderDetails(r);
  renderSummary(r, goal);
  renderCoach(l, r);
}

// Model A's photo inputs: img_r_* for the marked cover and, if it differs, for the coach's pick as the cover.
// Photo content counts once every photo is scored; until then, or if the coach cannot run, the listing keeps the
// no-photo values (the forecast note says so). A photo the browser cannot read is left out of the vector.
function photoInputs() {
  const photos = state.photos;
  if (!photos.length) return { photoContent: "none", coverAlt: null, coverNote: "Add photos to compare covers" };
  if (coach.phase === "error") return { photoContent: "error", coverAlt: null, coverNote: "Photo coach unavailable" };
  if (photos.some(p => p.status === "pending")) {
    return { photoContent: "pending", coverAlt: null, coverNote: "Waiting for the photo coach" };
  }
  const scored = photos.filter(p => p.status === "done");
  if (!scored.length) return { photoContent: "error", coverAlt: null, coverNote: "No photo could be read" };
  const meta = state.models.meta, embs = scored.map(p => p.emb);
  const cover = coverPhoto(), best = bestPhoto();
  const imgR = imgScores(meta, photoVector(embs, scored.indexOf(cover)));
  const coverAlt = best && best !== cover
    ? { n: best.n, id: best.id, imgR: imgScores(meta, photoVector(embs, scored.indexOf(best))) } : null;
  return { photoContent: "photos", photoCount: scored.length, imgR, coverAlt,
           coverNote: coverAlt ? "" : `Photo ${cover.n} is the cover and the coach's pick` };
}

function showModelError(err) {
  $("#forecast-body").replaceChildren(h("div", { class: "flash flash-error" },
    h("strong", {}, "The wait model did not load. "), `${err && err.message ? err.message : err}. `,
    "Open this page through a web server (GitHub Pages or any static server), not as a local file."));
}

function photoNoteText(l) {
  if (l.photoContent === "photos") {
    const c = coverPhoto();
    return `Photos: uses what is in your ${l.photoCount === 1 ? "photo" : `${l.photoCount} photos`}, with photo ${c.n} as the cover.`;
  }
  if (l.photoContent === "pending") return "Photos: counted now; what is in them joins the forecast when the photo coach finishes.";
  if (l.photoContent === "error") return "Photos: counted, but what is in them is not, because the photo coach could not run.";
  return "";
}

function renderForecast(r, l) {
  if (!bars) {
    const value = h("span"), range = h("strong"), fills = [], vals = [], photoNote = h("p", { class: "note photo-note" });
    $("#forecast-body").replaceChildren(
      h("div", { class: "metric" },
        h("div", { class: "metric-label" }, "Expected wait"),
        h("div", { class: "metric-value" }, value, h("span", { class: "metric-unit" }, " days"))),
      h("p", { class: "metric-sub" }, "80% range: ", range),
      h("ul", { class: "bars", "aria-label": "Chance of adoption in each time window" },
        BINS.map(b => {
          const fill = h("span", { class: "bar-fill" }), val = h("span", { class: "bar-value" });
          fills.push(fill); vals.push(val);
          return h("li", { class: "bar-row" }, h("span", { class: "bar-label" }, b.label),
            h("span", { class: "bar-track", "aria-hidden": "true" }, fill), val);
        })),
      h("p", { class: "note" }, "Bars: chance of adoption in each window. The expected wait weights the windows at ",
        "0, 4, 19, 60.5 and 100 days; 100+ counts as 100, so long stays are understated. ",
        "The 80% range runs from the 10th to the 90th percentile."),
      photoNote);
    bars = { value, range, fills, vals, photoNote };
  }
  bars.photoNote.textContent = photoNoteText(l);
  bars.photoNote.hidden = !bars.photoNote.textContent;
  bars.value.textContent = fmtDays(r.expected);
  bars.range.textContent = rangeText(r.lo, r.hi);
  r.probs.forEach((p, k) => {
    bars.fills[k].style.width = `${(p * 100).toFixed(1)}%`;
    bars.vals[k].textContent = fmtPct(p);
  });
}

function goalRows(g) {
  const xp = g.pets > 1 ? ` x ${g.pets} pets` : "";
  return g.items.map(it => {
    if (it.key === "care") return ["Care until adoption", `${fmtNum(it.days, 1)} days x ${fmtRM(it.unit, true)} a day${xp}`, it.amount];
    if (it.key === "vax") return ["Vaccination", `${it.status === "no" ? "Not vaccinated" : "Status not sure"}${xp}`, it.amount];
    return [`Sterilization (${it.species})`, `${it.status === "no" ? "Not sterilized" : "Status not sure"}${xp}`, it.amount];
  });
}

function renderGoal(l, r, g) {
  const s = state.settings, open = !Number.isFinite(r.hi);
  const lo = fundingGoal(l, r.lo, s).total, hi = fundingGoal(l, open ? CAP_DAYS : r.hi, s).total;
  $("#goal-body").replaceChildren(
    h("div", { class: "metric" },
      h("div", { class: "metric-label" }, "Funding goal, rounded up"),
      h("div", { class: "metric-value" }, fmtRM(Math.ceil(g.total)))),
    h("p", { class: "metric-sub" }, "At the ends of the 80% wait range: ",
      h("strong", {}, `${fmtRM(Math.ceil(lo))} to ${fmtRM(Math.ceil(hi))}${open ? "+" : ""}`)),
    h("table", { class: "breakdown" },
      h("tbody", {}, goalRows(g).map(([a, b, amt]) => h("tr", {},
        h("th", { scope: "row" }, a, h("div", { class: "note" }, b)), h("td", { class: "num" }, fmtRM(amt, true))))),
      h("tfoot", {}, h("tr", {}, h("th", { scope: "row" }, "Total"),
        h("td", { class: "num" }, fmtRM(g.total, true))))),
    cardPreview(l, r, g));
}

// The cover is the photo the user marked, by default the first one.
function coverPhoto() {
  return state.photos.find(p => p.id === state.coverId) || state.photos[0] || null;
}

function cardPreview(l, r, g) {
  const given = String(l.Name || "").trim();
  const animal = Number(l.Type) === 2 ? "cat" : "dog";
  const name = given || (g.pets > 1 ? `${g.pets} ${animal}s, no names yet` : `Unnamed ${animal}`);
  const kind = g.pets > 1 ? `${g.pets} ${animal}s` : `${breedName(l.Breed1) || "Mixed Breed"} ${animal}`;
  const vet = g.items.filter(i => i.key !== "care").map(i => (i.key === "vax" ? "vaccination" : "sterilization"));
  const cover = coverPhoto();
  if (cover) {
    if (!cardImg) cardImg = h("img", { class: "pet-card-img" });
    if (cardImg.dataset.id !== String(cover.id)) { cardImg.src = cover.url; cardImg.dataset.id = String(cover.id); }
    cardImg.alt = `Cover photo of ${name}`;
  }
  return h("div", { class: "card-preview" },
    h("div", { class: "card-preview-label" }, "Donor card preview"),
    h("div", { class: "pet-card" },
      cover ? cardImg : h("span", { class: "avatar avatar-lg", "aria-hidden": "true" }, initials(given || animal)),
      h("div", { class: "pet-card-main" },
        h("div", { class: "pet-card-title" }, name),
        h("div", { class: "note" }, [kind, fmtAge(l.Age), nameOf(STATES, l.State)].filter(Boolean).join(", ")),
        h("p", { class: "pet-card-goal" }, `Goal ${fmtRM(Math.ceil(g.total))}: about ${fmtDays(r.expected)} days of care`,
          vet.length ? ` plus ${vet.join(" and ")}` : "", "."),
        h("div", { class: "progress", "aria-hidden": "true" }, h("span", { style: { width: "0%" } })),
        h("div", { class: "note" }, "RM 0 raised so far ", h("span", { class: "label label-sim" }, "Simulated")))));
}

function deltaClass(d) {
  if (d <= -0.5) return "delta-down";
  if (d >= 0.5) return "delta-up";
  return "delta-flat";
}

function renderWhatIf(l, r) {
  const rows = whatIfs(state.models, l, r);
  $("#whatif-body").replaceChildren(
    h("table", { class: "table table-compact" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "If the listing had"),
        h("th", { scope: "col", class: "num" }, "Expected wait"), h("th", { scope: "col", class: "num" }, "Change"))),
      h("tbody", {}, rows.map(w => (w.applies
        ? h("tr", { class: w.key === "all" ? "row-strong" : null },
            h("td", {}, w.label), h("td", { class: "num" }, `${fmtDays(w.expected)} days`),
            h("td", { class: `num ${deltaClass(w.delta)}` }, `${fmtSigned(w.delta)} days`))
        : h("tr", { class: "row-muted" }, h("td", {}, w.label), h("td", { class: "num", colspan: "2" }, w.note)))))),
    h("p", { class: "note" }, h("strong", {}, "Model association, not a causal promise. "),
      "Each row re-runs the model with one field changed. In past listings, vaccinated and sterilized pets were ",
      "mostly older and the youngest pets were adopted fastest, so those two rows can point the wrong way. ",
      "Vet care still matters for the pet's health. The description row changes only the length, not the words; ",
      "the cover row swaps the cover photo for the one the photo coach rates highest."));
}

function renderDetails(r) {
  if (!$("#details-box").open) return;
  const fmt = v => (Number.isNaN(v) ? "missing" : Number.isInteger(v) ? String(v) : v.toFixed(4));
  const meta = state.models.meta;
  $("#details-body").replaceChildren(
    h("table", { class: "table table-compact mono" },
      h("caption", {}, "Outputs"),
      h("tbody", {},
        r.probs.map((p, k) => h("tr", {}, h("th", { scope: "row" }, `P(${BINS[k].label})`), h("td", { class: "num" }, p.toFixed(4)))),
        h("tr", {}, h("th", { scope: "row" }, "Regression score (0-4)"), h("td", { class: "num" }, r.score.toFixed(3))),
        h("tr", {}, h("th", { scope: "row" }, "Score bin by CV cut points"), h("td", { class: "num" }, BINS[r.scoreBin].label)))),
    h("table", { class: "table table-compact mono" },
      h("caption", {}, `Inputs: ${meta.features.length} features, in model order`),
      h("tbody", {}, meta.features.map(k => h("tr", {}, h("th", { scope: "row" }, k),
        h("td", { class: "num" }, fmt(k in r.features ? r.features[k] : NaN)))))));
}

// ---------- cost settings ----------

function buildSettings() {
  $("#settings-body").replaceChildren(
    h("div", { class: "form-grid form-grid-2" }, SETTINGS.map(s => h("div", { class: "form-group" },
      h("label", { for: "s-" + s.key }, s.label),
      h("input", { id: "s-" + s.key, class: "form-control", type: "number", min: "0", step: s.step, inputmode: "decimal",
        value: String(state.settings[s.key]),
        oninput: e => {
          const v = Number(e.target.value);
          if (e.target.value === "" || !Number.isFinite(v) || v < 0) return;
          state.settings[s.key] = v;
          emit("settings");
        } })))),
    h("p", { class: "note" }, "Defaults: food from ",
      h("a", { href: SRC_FOOD, target: "_blank", rel: "noopener" }, "SPCA Selangor"),
      " (RM 30 feeds three dogs for three days, so RM 3.33 a day); vet prices from the ",
      h("a", { href: SRC_VET, target: "_blank", rel: "noopener" }, "SPCA spay and neuter page"),
      ". Enter your shelter's own costs; the Donors tab uses them too."));
  $("#settings-reset").addEventListener("click", () => {
    Object.assign(state.settings, DEFAULT_SETTINGS);
    for (const s of SETTINGS) $("#s-" + s.key).value = String(DEFAULT_SETTINGS[s.key]);
    emit("settings");
  });
}

// ---------- photos, cover and the photo coach ----------

const COACH_IDLE = "Add photos and the photo coach ranks them. Its model and runtime, about 27 MB, download once when you add the first photo.";
const mb = n => (n / 1e6).toFixed(1);
const median = a => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function initPhotos() {
  const input = $("#photo-input"), zone = $("#dropzone");
  input.addEventListener("change", () => { addPhotos(input.files); input.value = ""; });
  for (const t of ["dragenter", "dragover"]) zone.addEventListener(t, e => { e.preventDefault(); zone.classList.add("is-drag"); });
  for (const t of ["dragleave", "drop"]) zone.addEventListener(t, () => zone.classList.remove("is-drag"));
  zone.addEventListener("drop", e => { e.preventDefault(); if (e.dataTransfer) addPhotos(e.dataTransfer.files); });
  on("photos", () => {
    el("PhotoAmt").value = String(state.photos.length);
    renderThumbs();
    runCoach();
    update();
  });
  renderThumbs();
  renderCoachStatus();
}

function addPhotos(fileList) {
  const files = [...(fileList || [])];
  const images = files.filter(f => f.type.startsWith("image/"));
  const room = Math.max(0, MAX_PHOTOS - state.photos.length);
  for (const file of images.slice(0, room)) {
    photoSeq += 1;
    state.photos.push({ id: photoSeq, n: photoSeq, file, url: URL.createObjectURL(file), status: "pending",
                        appeal: null, emb: null, ms: null, error: "" });
  }
  const skipped = files.length - Math.min(images.length, room);
  $("#photo-msg").textContent = skipped > 0
    ? `${skipped} file${skipped > 1 ? "s were" : " was"} not added: images only, up to ${MAX_PHOTOS} photos.` : "";
  if (images.length && room) emit("photos");
}

function removePhoto(id) {
  const i = state.photos.findIndex(p => p.id === id);
  if (i < 0) return;
  URL.revokeObjectURL(state.photos[i].url);
  state.photos.splice(i, 1);
  thumbImgs.delete(id);
  if (state.coverId === id) state.coverId = null;
  $("#photo-msg").textContent = "";
  emit("photos");
}

// A click on "Make cover" removes that button, so keyboard focus moves to the new cover's marker.
function setCover(id) {
  if (!state.photos.some(p => p.id === id)) return;
  const a = document.activeElement, refocus = !!(a && a.closest && a.closest("#photos-box"));
  state.coverId = id;
  renderThumbs();
  update();
  const mark = document.querySelector(`#thumbs [data-id="${id}"] .thumb-cover`);
  if (refocus && mark) mark.focus();
}

// Highest appeal among the scored photos; the first one wins a tie.
function bestPhoto() {
  let best = null;
  for (const p of state.photos) if (p.status === "done" && (!best || p.appeal > best.appeal)) best = p;
  return best;
}

function thumbImg(p) {
  if (!thumbImgs.has(p.id)) thumbImgs.set(p.id, h("img", { src: p.url, alt: `Photo ${p.n}`, decoding: "async" }));
  return thumbImgs.get(p.id);
}

function renderThumbs() {
  const best = state.photos.length > 1 ? bestPhoto() : null, cover = coverPhoto();
  const list = $("#thumbs");
  list.hidden = state.photos.length === 0;
  list.replaceChildren(...state.photos.map(p => {
    const isCover = cover && cover.id === p.id, isBest = best && best.id === p.id;
    let score = null;
    if (p.status === "done") {
      score = h("span", { class: "counter" + (isBest ? " counter-best" : ""), title: isBest ? "Highest appeal" : "Appeal, 1 to 100" },
        String(Math.round(p.appeal)), h("span", { class: "sr-only" }, isBest ? " appeal, highest" : " appeal"));
    } else if (p.status === "error") {
      score = h("span", { class: "note", title: p.error }, "Unreadable");
    } else if (coach.phase !== "error") {
      score = h("span", { class: "note" }, "Scoring");
    }
    return h("li", { class: "thumb" + (isCover ? " is-cover" : ""), "data-id": p.id },
      thumbImg(p),
      isCover ? h("span", { class: "label label-accent thumb-flag" }, "Cover") : null,
      h("button", { type: "button", class: "thumb-remove", "aria-label": `Remove photo ${p.n}`, onclick: () => removePhoto(p.id) }, "×"),
      h("div", { class: "thumb-meta" }, h("span", {}, `Photo ${p.n}`), score),
      isCover ? h("div", { class: "thumb-cover is-current", tabindex: "-1" }, "Cover photo")
        : h("button", { type: "button", class: "btn btn-sm thumb-cover", onclick: () => setCover(p.id),
            "aria-label": `Make photo ${p.n} the cover` }, "Make cover"));
  }));
  $("#photo-count").textContent = String(state.photos.length);
}

// Scores every photo still pending. Results are kept per photo, so a newer run (more photos added meanwhile)
// reuses them; only the newest run renders.
async function runCoach() {
  const token = ++coachToken;
  const pending = state.photos.filter(p => p.status === "pending");
  if (!pending.length) {
    if (coach.phase !== "error" || !state.photos.length) coach.phase = state.photos.length ? "ready" : "idle";
    renderCoachStatus();
    return;
  }
  coach.phase = photoModelsReady() ? "scoring" : "loading";
  coach.progress = { phase: "score", done: 0, total: pending.length };
  coach.error = "";
  renderCoachStatus();
  let res;
  try {
    res = await scorePhotos(pending.map(p => p.file), { progress: e => {
      if (token !== coachToken || coach.phase === "error") return;
      coach.progress = e;
      coach.phase = e.phase === "load" ? "loading" : "scoring";
      renderCoachStatus();
    } });
  } catch (err) {
    if (token !== coachToken) return;
    coach.phase = "error";
    coach.error = err && err.message ? err.message : String(err);
    console.warn("Photo coach unavailable:", err);
    renderCoachStatus();
    renderThumbs();
    update();
    return;
  }
  res.forEach((x, i) => {
    const p = pending[i];
    if (x.error) Object.assign(p, { status: "error", error: x.error });
    else Object.assign(p, { status: "done", emb: x.emb, appeal: x.appeal, ms: x.ms });
  });
  if (token !== coachToken) return;
  coach.phase = "ready";
  renderCoachStatus();
  renderThumbs();
  update();
}

function renderCoachStatus() {
  const status = $("#coach-status"), box = $("#coach-progress");
  const p = coach.progress, loading = coach.phase === "loading";
  box.hidden = !loading;
  if (loading) {
    const known = p && p.phase === "load" && p.total > 0;
    $("#coach-bar").max = known ? p.total : 1;
    $("#coach-bar").value = known ? p.loaded : 0;
    $("#coach-bytes").textContent = known ? `${mb(p.loaded)} of ${mb(p.total)} MB` : "";
  }
  let text = COACH_IDLE;
  if (loading) text = "Loading the photo model. It downloads once; later visits use the browser cache.";
  else if (coach.phase === "scoring") text = `Photo coach: scoring ${p.total} new photo${p.total === 1 ? "" : "s"} on this device.`;
  else if (coach.phase === "error") text = `Photo coach unavailable: ${coach.error}`;
  else if (coach.phase === "ready") {
    const done = state.photos.filter(x => x.status === "done").length, bad = state.photos.filter(x => x.status === "error");
    text = `Photo coach: ${done} photo${done === 1 ? "" : "s"} scored on this device.`
      + (bad.length ? ` ${bad.length === 1 ? `Photo ${bad[0].n} could not` : `${bad.length} photos could not`} be read by this browser.` : "");
  }
  if (status.textContent !== text) status.textContent = text;
}

// Ranking, cover advice with the forecast change, retry after an error, and the timing on this device.
function renderCoach(l, r) {
  const body = $("#coach-body");
  const scored = state.photos.filter(p => p.status === "done");
  if (coach.phase === "error" && state.photos.length) {
    body.replaceChildren(h("p", { class: "note" }, "The forecast still counts your photos, but not what is in them."),
      h("button", { type: "button", class: "btn btn-sm", onclick: () => runCoach() }, "Try again"));
    body.hidden = false;
    return;
  }
  if (!scored.length || state.photos.some(p => p.status === "pending")) { body.hidden = true; body.replaceChildren(); return; }
  const ranked = [...scored].sort((a, b) => b.appeal - a.appeal || a.n - b.n);
  const best = ranked[0], cover = coverPhoto();
  const parts = [];
  if (ranked.length > 1) {
    parts.push(h("p", { class: "coach-head" }, "Ranked by appeal"),
      h("ol", { class: "coach-rank" }, ranked.map(p => h("li", {}, `Photo ${p.n}`, " ",
        h("span", { class: "counter" + (p === best ? " counter-best" : "") }, String(Math.round(p.appeal)))))));
  }
  if (best !== cover) {
    let move = "";
    if (r && l && l.coverAlt && l.coverAlt.id === best.id) {
      const alt = forecast(state.models, { ...l, imgR: l.coverAlt.imgR });
      move = ` As the cover, the wait forecast moves from ${fmtDays(r.expected)} to ${fmtDays(alt.expected)} days (${fmtSigned(alt.expected - r.expected)}).`;
    }
    parts.push(h("p", {}, h("strong", {}, `Photo ${best.n} scores highest: use it as the cover.`), move),
      h("button", { type: "button", class: "btn btn-sm btn-primary", onclick: () => setCover(best.id) }, `Use photo ${best.n} as the cover`));
  } else if (ranked.length > 1) {
    parts.push(h("p", {}, h("strong", {}, `Your cover, photo ${best.n}, scores highest.`)));
  } else {
    parts.push(h("p", {}, `Appeal of photo ${best.n}: `, h("strong", {}, String(Math.round(best.appeal))), " of 100. Add more photos to compare them."));
  }
  const run = median(scored.map(p => p.ms.run)), prep = median(scored.map(p => p.ms.prep));
  const timing = `On this device: ${Math.round(run)} ms per photo for the model and ${Math.round(prep)} ms to prepare the image`
    + (photoStats.loadMs !== null ? `, after loading the model in ${(photoStats.loadMs / 1000).toFixed(1)} s.` : ".");
  parts.push(h("p", { class: "note" }, "Appeal is model B's estimate of Pawpularity, the 1 to 100 score PetFinder.my ",
    "derived from page views of pet profiles. It is an association, not a promise of adoption. ", timing));
  body.replaceChildren(...parts);
  body.hidden = false;
  setFact("photo-ms", String(Math.round(run)));
}

// ---------- summary bar (shown while the forecast is out of view) ----------

function initSummaryBar() {
  const bar = $("#summary-bar"), target = $("#forecast-box");
  let inView = true, active = true;
  const apply = () => {
    const show = active && !inView && !!state.models;
    bar.hidden = !show;
    document.body.classList.toggle("has-bar", show);
  };
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([e]) => { inView = e.isIntersecting; apply(); }).observe(target);
  }
  on("tab", key => { active = key === "list"; apply(); });
  on("models", apply);
  $("#sb-show").addEventListener("click", () => target.scrollIntoView({ block: "start" }));
}

const announce = debounce(text => { $("#live-summary").textContent = text; }, 800);

function renderSummary(r, g) {
  $("#sb-days").textContent = `${fmtDays(r.expected)} days`;
  $("#sb-goal").textContent = fmtRM(Math.ceil(g.total));
  announce(`Expected wait ${fmtDays(r.expected)} days. Funding goal ${fmtRM(Math.ceil(g.total))}.`);
}
