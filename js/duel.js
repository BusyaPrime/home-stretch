// Photo Duel: two photos of the same pet, the visitor picks the better cover. A client-side guard (guard.js)
// rejects picks that come too fast. Each verified duel adds a simulated sponsor payment to the shelter pool and
// one preference label (winner, loser) for the photo model. After a counted pick the page says whether model B's
// appeal agrees; it is shown only after the pick, so it cannot steer it. Counts live in this browser only.
import { h, $, fmtRM } from "./dom.js";
import { DuelGuard } from "./guard.js";
import { state, on } from "./state.js";

export const DUEL_RULES = Object.freeze({ minDwellMs: 600, minGapMs: 2000, sponsorPerDuel: 0.05 });
const STORE = "homestretch.duels.v1";

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadDay() {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) || "null");
    if (v && v.date === today()) return { date: v.date, verified: v.verified | 0, rejected: v.rejected | 0 };
  } catch { /* storage blocked: counts stay in memory */ }
  return { date: today(), verified: 0, rejected: 0 };
}

function saveDay(d) {
  try { localStorage.setItem(STORE, JSON.stringify(d)); } catch { /* storage blocked */ }
}

// Does model B rank the picked photo higher? null while either photo is unscored.
export function agreement(winner, loser) {
  if (!Number.isFinite(winner.appeal) || !Number.isFinite(loser.appeal)) return null;
  return winner.appeal > loser.appeal ? "yes" : winner.appeal < loser.appeal ? "no" : "tie";
}

function appealPair(a, b) {
  const same = Math.round(a) === Math.round(b);
  return [a, b].map(x => (same ? x.toFixed(1) : String(Math.round(x))));
}

function agreeLine(v, w, l) {
  if (!v) return h("span", { class: "agree" }, "Model view: the photo coach has not scored these photos yet.");
  const [a, b] = appealPair(w.appeal, l.appeal);
  return h("span", { class: "agree" }, "Model agrees with you: ",
    h("strong", { class: v === "yes" ? "agree-yes" : v === "no" ? "agree-no" : null }, v === "tie" ? "tie" : v),
    `. Appeal ${a} for photo ${w.n}, ${b} for photo ${l.n}.`);
}

export function initDuel({ goToPhotos }) {
  const guard = new DuelGuard(DUEL_RULES);
  let day = loadDay();
  const record = new Map();           // photo id -> { w, l }
  const model = { scored: 0, agree: 0 };  // counted duels where both photos had an appeal score
  let queue = [], pair = null, ready = false, visible = false, tab = "";
  const stage = $("#duel-stage"), statusEl = $("#duel-status"), cooldown = $("#duel-cooldown");

  const rec = id => { if (!record.has(id)) record.set(id, { w: 0, l: 0 }); return record.get(id); };
  const photo = id => state.photos.find(p => p.id === id);

  on("photos", () => { queue = []; showPair(); renderResults(); });
  on("tab", key => { tab = key; setVisible(); });
  document.addEventListener("visibilitychange", setVisible);
  showPair();
  renderStats();
  renderResults();

  function setVisible() {
    visible = tab === "duel" && !document.hidden;
    if (visible) { if (pair && ready) guard.shown(performance.now()); } else guard.hidden();
  }

  function nextPair() {
    const ids = state.photos.map(p => p.id);
    if (ids.length < 2) return null;
    queue = queue.filter(([a, b]) => ids.includes(a) && ids.includes(b));
    if (!queue.length) {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        queue.push(Math.random() < 0.5 ? [ids[i], ids[j]] : [ids[j], ids[i]]);
      }
      for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
      const prev = pair;
      if (prev && queue.length > 1 && queue[0].includes(prev[0]) && queue[0].includes(prev[1])) queue.push(queue.shift());
    }
    return queue.shift();
  }

  function showPair() {
    guard.hidden();
    ready = false;
    pair = nextPair();
    if (!pair) { renderEmpty(); return; }
    const current = pair;
    const shown = pair.map(photo);
    const imgs = shown.map(p => h("img", { src: p.url, alt: `Photo ${p.n}` }));
    stage.replaceChildren(
      h("p", { class: "duel-ask" }, "Which photo makes the better cover?"),
      h("div", { class: "duel" }, shown.map((p, i) => h("button", {
        type: "button", class: "duel-pick", onclick: () => pick(i), "aria-label": `Pick photo ${p.n} as the better cover`,
      }, imgs[i], h("span", { class: "duel-caption" }, h("span", {}, `Photo ${p.n}`),
        h("span", { class: "note" }, i === 0 ? "Pick left" : "Pick right"))))));
    Promise.all(imgs.map(im => (im.decode ? im.decode().catch(() => {}) : null))).then(() => {
      if (pair !== current) return;
      ready = true;
      if (visible) guard.shown(performance.now());
    });
  }

  function renderEmpty() {
    const one = state.photos.length === 1;
    stage.replaceChildren(h("div", { class: "blankslate" },
      h("h3", {}, one ? "Add one more photo" : "No photos to compare yet"),
      h("p", {}, "Photo Duel uses your own photos from the List a pet tab. Add two or more photos of the same pet, ",
        "then come back and pick the better cover. Photos stay in this browser."),
      h("button", { type: "button", class: "btn btn-primary", onclick: goToPhotos }, "Add photos on List a pet")));
  }

  function pick(i) {
    if (!pair) return;
    const res = guard.check(performance.now());
    if (day.date !== today()) day = { date: today(), verified: 0, rejected: 0 };
    if (!res.ok) {
      day.rejected += 1;
      saveDay(day);
      status("warn", res.reason === "dwell"
        ? `Not counted: picked ${(res.dwell / 1000).toFixed(2)} s after the pair appeared. A pick counts after ${(res.need / 1000).toFixed(1)} s of looking.`
        : res.reason === "rate"
          ? `Not counted: one duel per ${DUEL_RULES.minGapMs / 1000} s. Try again in ${(res.wait / 1000).toFixed(1)} s.`
          : "Not counted: the photos are not on screen yet.");
      renderStats();
      return;
    }
    const [w, l] = i === 0 ? pair : [pair[1], pair[0]];
    const pw = photo(w), pl = photo(l), verdict = agreement(pw, pl);
    rec(w).w += 1;
    rec(l).l += 1;
    day.verified += 1;
    saveDay(day);
    if (verdict) { model.scored += 1; if (verdict === "yes") model.agree += 1; }
    status("ok", `Counted: photo ${pw.n} over photo ${pl.n}. The sponsor adds ${fmtRM(DUEL_RULES.sponsorPerDuel, true)} to the pool (simulated).`,
      agreeLine(verdict, pw, pl));
    cooldown.classList.remove("is-running");
    void cooldown.offsetWidth;
    cooldown.classList.add("is-running");
    renderStats();
    renderResults();
    showPair();
  }

  function status(kind, text, extra = null) {
    statusEl.className = `duel-status is-${kind}`;
    statusEl.replaceChildren(text, ...(extra ? [extra] : []));
  }

  function renderStats() {
    const stat = (label, value, sim) => h("div", { class: "stat" },
      h("div", { class: "stat-label" }, label, sim ? " " : "", sim ? h("span", { class: "label label-sim" }, "Simulated") : ""),
      h("div", { class: "stat-value" }, value));
    $("#duel-stats").replaceChildren(
      stat("Verified human duels today", String(day.verified)),
      stat("Sponsor pool from duels", fmtRM(day.verified * DUEL_RULES.sponsorPerDuel, true), true),
      stat("Rejected picks today", String(day.rejected)));
  }

  function renderResults() {
    const rows = state.photos.map(p => ({ p, ...rec(p.id) })).filter(x => x.w + x.l > 0)
      .sort((a, b) => b.w / (b.w + b.l) - a.w / (a.w + a.l) || b.w - a.w);
    const labels = rows.reduce((s, x) => s + x.w, 0);
    $("#duel-results").replaceChildren(rows.length
      ? h("div", {},
          h("p", { class: "note" }, `${labels} preference label${labels === 1 ? "" : "s"} from this session, ranked by share of duels won.`),
          model.scored ? h("p", { class: "note" }, `Model B agreed with your pick in ${model.agree} of ${model.scored} scored duel${model.scored === 1 ? "" : "s"}.`) : null,
          h("ol", { class: "rank" }, rows.map(x => h("li", {},
            h("img", { src: x.p.url, alt: "" }), h("span", { class: "rank-name" }, `Photo ${x.p.n}`),
            h("span", { class: "note" }, `${x.w} won, ${x.l} lost${Number.isFinite(x.p.appeal) ? `, appeal ${Math.round(x.p.appeal)}` : ""}`)))))
      : h("p", { class: "note" }, "No verified duels in this session yet. Each one becomes a (winner, loser) label for the photo model."));
  }
}
