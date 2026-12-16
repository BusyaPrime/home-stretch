// Home Stretch demo: tabs, model loading and page wiring. Static site, ES modules, no build step. The models load
// from models/ on the same host and run in the visitor's browser. The one outside request is ONNX Runtime Web from
// jsDelivr, made only when a visitor adds photos (js/appeal.js).
import { state, emit } from "./state.js";
import { loadModels, MODEL_FILES } from "./forecast.js";
import { initRescuer } from "./rescuer.js";
import { initDonors } from "./donors.js";
import { initDuel } from "./duel.js";
import { fmtNum, setFact } from "./dom.js";

const TABS = ["list", "donors", "duel", "how"];

function initTabs() {
  const tabs = TABS.map(k => document.getElementById("tab-" + k));
  const fromHash = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "list");

  function select(key, focus = false) {
    tabs.forEach((t, i) => {
      const on = TABS[i] === key;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      if (on && focus) t.focus();
    });
    document.documentElement.dataset.tab = key;
    emit("tab", key);
  }

  // After a switch, bring the new panel's top under the sticky tab bar if the page was scrolled past it.
  function reveal(key) {
    const panel = document.getElementById("panel-" + key), nav = document.querySelector(".underline-nav");
    const top = panel.getBoundingClientRect().top + window.scrollY - nav.offsetHeight;
    if (window.scrollY > top) window.scrollTo(0, Math.max(0, top));
  }

  function go(key, focus = false) {
    if (location.hash.slice(1) !== key) history.pushState(null, "", "#" + key);
    select(key, focus);
    reveal(key);
  }

  tabs.forEach((t, i) => {
    t.addEventListener("click", () => go(TABS[i]));
    t.addEventListener("keydown", e => {
      const move = { ArrowRight: 1, ArrowLeft: -1, Home: -i, End: TABS.length - 1 - i }[e.key];
      if (move === undefined) return;
      e.preventDefault();
      go(TABS[(i + move + TABS.length) % TABS.length], true);
    });
  });
  window.addEventListener("popstate", () => select(fromHash()));
  window.addEventListener("hashchange", () => select(fromHash()));
  select(fromHash());
  return go;
}

// Facts on the "How it works" tab, read from the loaded models and from this browser's resource timing.
function fillFacts() {
  const m = state.models;
  const set = setFact;
  set("features", String(m.meta.features.length));
  set("trees-cls", fmtNum(m.cls.trees.length));
  set("trees-reg", fmtNum(m.reg.trees.length));
  set("model-mb", fmtNum(m.bytes / 1e6, 1));
  const entries = performance.getEntriesByType("resource")
    .filter(e => MODEL_FILES.some(f => e.name.endsWith("/models/" + f)));
  const wire = entries.reduce((s, e) => s + (e.encodedBodySize || 0), 0);
  if (entries.length === MODEL_FILES.length && wire > 0) {
    set("wire-mb", fmtNum(wire / 1e6, 1));
    set("wire-gb-1000", fmtNum(wire * 1000 / 1e9, 1));
  }
}

async function boot() {
  let go = () => {};
  initRescuer();
  initDonors();
  initDuel({
    goToPhotos: () => {
      go("list");
      document.getElementById("photos-box").scrollIntoView({ block: "start" });
      document.getElementById("photo-input").focus({ preventScroll: true });
    },
  });
  go = initTabs();
  try {
    state.models = await loadModels();
    emit("models");
    fillFacts();
  } catch (err) {
    state.modelError = err;
    emit("models-error", err);
    console.error("Model A failed to load:", err);
  }
  document.documentElement.dataset.ready = state.models ? "1" : "error";
}

boot();
