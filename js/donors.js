// Donors tab: a synthetic shelter of 12 generated pets, one donation split by need versus an equal split, and a
// simulated sponsor match. There is no payment code: "Simulate donation" only changes numbers on this page.
import { h, $, fmtRM, fmtDays, fmtPct, fmtAgeShort, initials } from "./dom.js";
import { nameOf, STATES } from "./codes.js";
import { forecast, fundingGoal } from "./forecast.js";
import { generateShelter, needWeightedSplit, equalSplit, coverage, sponsorMatch, toCents, SHELTER_SEED }
  from "./shelter.js";
import { state, on, DEFAULT_SETTINGS } from "./state.js";

export function initDonors() {
  const pets = generateShelter();
  let fc = null, raised0 = null, raised = null, matched = 0, fund = 0;
  const amount = $("#don-amount"), match = $("#don-match"), cap = $("#don-cap");

  $("#don-seed").textContent = String(SHELTER_SEED);
  amount.addEventListener("input", render);
  cap.addEventListener("input", render);
  match.addEventListener("change", render);
  $("#don-give").addEventListener("click", give);
  $("#don-reset").addEventListener("click", reset);
  on("models", () => {
    fc = pets.map(p => forecast(state.models, p));
    // Amounts already raised are generated: a seeded share of each pet's goal at the default costs.
    raised0 = pets.map((p, i) => Math.round(p.raisedShare * fundingGoal(p, fc[i].expected, DEFAULT_SETTINGS).total));
    raised = raised0.slice();
    render();
  });
  on("models-error", () => {
    $("#don-table").replaceChildren(h("caption", {}, "The wait model did not load, so the shelter cannot be priced."));
  });
  on("settings", render);

  function numbers() {
    const goals = pets.map((p, i) => fundingGoal(p, fc[i].expected, state.settings).total);
    const needs = goals.map((g, i) => Math.max(0, g - raised[i]));
    const D = Math.max(0, Number(amount.value) || 0);
    const budget = Math.max(0, Number(cap.value) || 0);
    const budgetLeft = Math.max(0, budget - matched);
    const m = match.checked ? sponsorMatch(D, budgetLeft) : 0;
    const pool = D + m;
    return { goals, needs, D, m, pool, budget, budgetLeft, nw: needWeightedSplit(needs, pool), eq: equalSplit(needs, pool) };
  }

  function render() {
    if (!fc) return;
    const n = numbers();
    const zero = pets.map(() => 0);
    const now = coverage(n.goals, raised, zero), byNeed = coverage(n.goals, raised, n.nw.shares),
      byEq = coverage(n.goals, raised, n.eq.shares);

    $("#don-pool").replaceChildren(
      h("strong", {}, `To split: ${fmtRM(n.pool)}`), ` = ${fmtRM(n.D)} from you`,
      match.checked ? ` + ${fmtRM(n.m)} sponsor match` : "", ". ",
      match.checked ? `Sponsor budget left after this gift: ${fmtRM(n.budgetLeft - n.m)} of ${fmtRM(n.budget)}. ` : "",
      fund > 0 ? `General fund: ${fmtRM(fund)}. ` : "",
      h("span", { class: "label label-sim" }, "Simulated"));

    const kv = (k, a, b) => h("div", { class: "kv" }, h("span", {}, k), h("span", { class: "kv-v" }, a, b));
    const gap = c => `${Math.round((Math.max(...c.per) - Math.min(...c.per)) * 100)} pts`;
    const card = (title, tag, c, extra, ours) => h("section", { class: "box" + (ours ? " is-ours" : "") },
      h("div", { class: "box-header" }, h("h3", { class: "box-title" }, title), tag),
      h("div", { class: "box-body" },
        kv("Shelter goal covered", `${fmtPct(now.shelter)} → `, h("strong", {}, fmtPct(c.shelter))),
        kv("Lowest-funded pet", `${fmtPct(now.lowest)} → `, h("strong", {}, fmtPct(c.lowest))),
        kv("Gap, best to worst funded", `${gap(now)} → `, h("strong", {}, gap(c))),
        kv("Pets fully funded", `${now.full} → `, h("strong", {}, String(c.full))),
        extra));
    $("#don-compare").replaceChildren(
      card("Split by need", h("span", { class: "label label-accent" }, "Home Stretch"), byNeed,
        kv("Above a pet's goal", "", h("strong", {}, fmtRM(0))), true),
      card("Equal split", h("span", { class: "label" }, "Baseline"), byEq,
        kv("Above a pet's goal", "", h("strong", {}, fmtRM(n.eq.surplus))), false));

    const totals = { goal: 0, raised: 0, need: 0, nw: 0, eq: 0 };
    const rows = pets.map((p, i) => {
      totals.goal += n.goals[i]; totals.raised += raised[i]; totals.need += n.needs[i];
      totals.nw += n.nw.shares[i]; totals.eq += n.eq.shares[i];
      const done = Math.min(1, raised[i] / (n.goals[i] || 1));
      return h("tr", {},
        h("td", {}, h("div", { class: "pet-cell" },
          h("span", { class: "avatar", "aria-hidden": "true" }, initials(p.Name)),
          h("div", { class: "pet-cell-main" },
            h("div", { class: "pet-cell-name" }, p.Name),
            h("div", { class: "note" }, `${p.Type === 1 ? "Dog" : "Cat"}, ${fmtAgeShort(p.Age)}, ${nameOf(STATES, p.State)}`,
              h("span", { class: "show-sm" }, `, expected wait ${fmtDays(fc[i].expected)} d`)),
            h("div", { class: "progress", role: "img", "aria-label": `${fmtPct(done)} of goal raised` },
              h("span", { style: { width: `${(done * 100).toFixed(1)}%` } })),
            h("div", { class: "note" }, `${fmtRM(raised[i])} of ${fmtRM(n.goals[i])}`),
            h("div", { class: "note show-sm" }, `${fmtRM(n.needs[i])} still needed`)))),
        h("td", { class: "num hide-sm" }, `${fmtDays(fc[i].expected)} d`),
        h("td", { class: "num hide-sm" }, fmtRM(n.goals[i])),
        h("td", { class: "num hide-sm" }, fmtRM(raised[i])),
        h("td", { class: "num hide-sm" }, fmtRM(n.needs[i])),
        h("td", { class: "num col-ours" }, fmtRM(n.nw.shares[i]), h("div", { class: "note" }, `to ${fmtPct(byNeed.per[i])}`)),
        h("td", { class: "num" }, fmtRM(n.eq.shares[i]), h("div", { class: "note" }, `to ${fmtPct(byEq.per[i])}`)));
    });
    $("#don-table").replaceChildren(
      h("caption", { class: "sr-only" }, "Synthetic shelter: wait forecast, funding goal and the two splits per pet"),
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Pet (synthetic)"), h("th", { scope: "col", class: "num hide-sm" }, "Expected wait"),
        h("th", { scope: "col", class: "num hide-sm" }, "Goal"), h("th", { scope: "col", class: "num hide-sm" }, "Raised"),
        h("th", { scope: "col", class: "num hide-sm" }, "Still needed"), h("th", { scope: "col", class: "num col-ours" }, "By need"),
        h("th", { scope: "col", class: "num" }, "Equal"))),
      h("tbody", {}, rows),
      h("tfoot", {}, h("tr", {},
        h("th", { scope: "row" }, "Shelter"), h("td", { class: "hide-sm" }),
        h("td", { class: "num hide-sm" }, fmtRM(totals.goal)), h("td", { class: "num hide-sm" }, fmtRM(totals.raised)),
        h("td", { class: "num hide-sm" }, fmtRM(totals.need)),
        h("td", { class: "num col-ours" }, fmtRM(totals.nw), h("div", { class: "note" }, `to ${fmtPct(byNeed.shelter)}`)),
        h("td", { class: "num" }, fmtRM(totals.eq), h("div", { class: "note" }, `to ${fmtPct(byEq.shelter)}`)))));
  }

  function give() {
    if (!fc) return;
    const n = numbers();
    if (!(n.pool > 0)) { say("Enter a donation amount first."); return; }
    const shares = toCents(n.nw.shares);
    raised = raised.map((x, i) => x + shares[i]);
    matched += n.m;
    fund += n.nw.leftover;
    const got = shares.filter(x => x > 0).length;
    say(`Simulated donation applied: ${fmtRM(n.D)} from you${n.m ? ` and ${fmtRM(n.m)} from the sponsor` : ""}, `
      + `split by need across ${got} pet${got === 1 ? "" : "s"}`
      + `${n.nw.leftover > 0 ? `; ${fmtRM(n.nw.leftover)} went to the general fund` : ""}. No money moved.`);
    render();
  }

  function reset() {
    if (!fc) return;
    raised = raised0.slice();
    matched = 0;
    fund = 0;
    say("Shelter reset to the generated starting amounts.");
    render();
  }

  function say(text) {
    $("#don-msg").textContent = text;
  }
}
