// node tests/app_logic.mjs : the site's own arithmetic (forecast summary, funding goal, splits, sponsor match,
// bot guard, synthetic shelter, photo inputs of model A, duel agreement) plus every shelter pet and preset through
// the real model A.
import { readFileSync } from "node:fs";
import { loadModel } from "../js/lgbm.js";
import { BINS, expectedDays, quantileDays, forecast, fundingGoal, whatIfs, photoVector, imgScores, IMG_FEATURES }
  from "../js/forecast.js";
import { agreement } from "../js/duel.js";
import { generateShelter, needWeightedSplit, equalSplit, coverage, sponsorMatch, toCents } from "../js/shelter.js";
import { DuelGuard } from "../js/guard.js";
import { DEFAULT_SETTINGS } from "../js/state.js";
import { PRESETS } from "../js/rescuer.js";
import { BREEDS, STATES } from "../js/codes.js";

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks++; if (!cond) fails.push(what); };
const near = (a, b, what, tol = 1e-9) => ok(Math.abs(a - b) <= tol, `${what}: got ${a}, want ${b}`);

// expected days and quantiles
near(expectedDays([1, 0, 0, 0, 0]), 0, "E same day");
near(expectedDays([0, 0, 0, 0, 1]), 100, "E 100+");
near(expectedDays([0.2, 0.2, 0.2, 0.2, 0.2]), (0 + 4 + 19 + 60.5 + 100) / 5, "E uniform");
near(quantileDays([0, 1, 0, 0, 0], 0.1), 1.6, "q10 inside 1-7");
near(quantileDays([0, 1, 0, 0, 0], 0.9), 6.4, "q90 inside 1-7");
ok(quantileDays([0, 0, 0, 0, 1], 0.1) === Infinity, "q10 all 100+");
near(quantileDays([0.5, 0, 0, 0, 0.5], 0.1), 0, "q10 same day");
ok(quantileDays([0.5, 0, 0, 0, 0.5], 0.9) === Infinity, "q90 open bin");
near(quantileDays([0, 0, 0.5, 0.5, 0], 0.5), 30, "median on a bin edge");

// funding goal
const s = DEFAULT_SETTINGS;
near(fundingGoal({ Type: 1, Quantity: 1, Vaccinated: 2, Sterilized: 2 }, 10, s).total, 10 * 3.33 + 50 + 180, "dog goal");
near(fundingGoal({ Type: 2, Quantity: 1, Vaccinated: 2, Sterilized: 2 }, 10, s).total, 10 * 3.33 + 120, "cat goal: RM 120 covers vaccination + spay");
near(fundingGoal({ Type: 2, Quantity: 1, Vaccinated: 2, Sterilized: 1 }, 10, s).total, 10 * 3.33 + 50, "cat goal: vaccination only");
near(fundingGoal({ Type: 1, Quantity: 2, Vaccinated: 2, Sterilized: 2 }, 10, s).total, 2 * (10 * 3.33 + 50 + 180), "dog goal x2");
near(fundingGoal({ Type: 1, Quantity: 1, Vaccinated: 1, Sterilized: 1 }, 10, s).total, 33.3, "care only", 1e-9);
near(fundingGoal({ Type: 1, Quantity: 3, Vaccinated: 3, Sterilized: 1 }, 10, s).total, 3 * (33.3 + 50), "group, not sure");
near(fundingGoal({ Type: 1, Quantity: "", Vaccinated: 1, Sterilized: 1 }, Infinity, s).total, 333, "open wait counts 100 days");

// splits and coverage
const nw = needWeightedSplit([100, 300], 200);
near(nw.shares[0], 50, "need split a"); near(nw.shares[1], 150, "need split b"); near(nw.leftover, 0, "no leftover");
const nw2 = needWeightedSplit([100, 300], 500);
near(nw2.shares[1], 300, "need split capped"); near(nw2.leftover, 100, "leftover to general fund");
near(needWeightedSplit([100, 300], 0).shares[0], 0, "zero pool");
near(needWeightedSplit([0, 0], 50).leftover, 50, "no need left");
const eq = equalSplit([100, 300], 400);
near(eq.shares[0], 200, "equal share"); near(eq.surplus, 100, "equal surplus");
const cv = coverage([200, 400], [100, 100], [50, 150]);
near(cv.per[0], 0.75, "coverage a"); near(cv.per[1], 0.625, "coverage b"); near(cv.shelter, 400 / 600, "coverage shelter");
near(cv.lowest, 0.625, "lowest"); ok(cv.full === 0, "none full");
near(sponsorMatch(200, 500), 200, "match full"); near(sponsorMatch(200, 50), 50, "match capped"); near(sponsorMatch(200, 0), 0, "budget spent");
const cents = toCents([100 / 3, 100 / 3, 100 / 3]);
near(cents.reduce((a, b) => a + b, 0), 100, "cents add up", 1e-9);

// bot guard
const g = new DuelGuard({ minDwellMs: 600, minGapMs: 2000 });
ok(g.check(0).reason === "hidden", "pick before shown");
g.shown(0);
ok(g.check(100).reason === "dwell", "dwell 100 ms rejected");
ok(g.check(700).ok, "dwell 700 ms accepted");
const r1 = g.check(1500);
ok(r1.reason === "rate" && Math.abs(r1.wait - 1200) < 1e-9, "second pick within 2 s rejected");
g.shown(1600);
ok(g.check(2000).reason === "dwell", "new pair needs dwell again");
ok(g.check(2800).ok, "pick after 2.1 s and 1.2 s dwell accepted");
g.hidden();
ok(g.check(9000).reason === "hidden", "hidden page never counts");

// synthetic shelter
const a = generateShelter(), b = generateShelter();
ok(JSON.stringify(a) === JSON.stringify(b), "shelter is deterministic");
ok(JSON.stringify(generateShelter(7)) !== JSON.stringify(a), "seed changes the shelter");
ok(a.length === 12 && new Set(a.map(p => p.Name)).size === 12, "12 pets, unique names");
for (const p of a) {
  ok(BREEDS[p.Type].some(([c]) => c === p.Breed1), `${p.Name}: breed fits type`);
  ok(STATES.some(([c]) => c === p.State), `${p.Name}: state code`);
  ok(p.Age >= 1 && p.Age <= 120 && p.raisedShare >= 0 && p.raisedShare <= 0.6, `${p.Name}: ranges`);
}

// the real model on every shelter pet and preset
const rd = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const models = { reg: loadModel(rd("../models/model_a_reg.json")), cls: loadModel(rd("../models/model_a_cls.json")),
                 meta: rd("../models/model_a_meta.json") };
for (const l of [...a, ...PRESETS.map(p => p.listing)]) {
  const r = forecast(models, l);
  near(r.probs.reduce((x, y) => x + y, 0), 1, `${l.Name || "group"}: probabilities sum to 1`, 1e-9);
  ok(r.expected >= 0 && r.expected <= 100 && r.lo <= r.hi, `${l.Name || "group"}: expected and range`);
  ok(r.scoreBin >= 0 && r.scoreBin < BINS.length, `${l.Name || "group"}: score bin`);
  const rows = whatIfs(models, l, r);
  ok(rows.every(w => !w.applies || Number.isFinite(w.delta)), `${l.Name || "group"}: what-if deltas`);
}

// photo inputs of model A
const R = models.meta.ridge, d = R.coef[0].length / 2;
ok(IMG_FEATURES.every(k => models.meta.features.includes(k)), "model A lists the three photo features");
const unit = k => { const e = new Float64Array(d); e[k] = 1; return e; };
const pv = photoVector([unit(0), unit(1)], 1);
ok(pv.length === 2 * d && pv[1] === 1 && pv[0] === 0, "cover half is the cover embedding");
near(pv[d] ** 2 + pv[d + 1] ** 2, 1, "mean half is L2-normalised");
near(pv[d], Math.SQRT1_2, "mean half value");
const pz = photoVector([unit(0), unit(1)], -1);
ok(pz.slice(0, d).every(x => x === 0), "unreadable cover leaves its half at zero");
ok(photoVector([], -1) === null, "no photos: no vector");
const base = forecast(models, PRESETS[0].listing);
IMG_FEATURES.forEach((k, i) => ok(base.features[k] === R.intercept[i], `no photos: ${k} is the intercept`));
const sc = imgScores(models.meta, pv);
const withPhotos = forecast(models, { ...PRESETS[0].listing, imgR: sc });
IMG_FEATURES.forEach((k, i) => ok(withPhotos.features[k] === sc[i], `photos: ${k} from imgR`));
ok(withPhotos.features.img_r_speed !== base.features.img_r_speed, "photos change the photo features");
const alt = imgScores(models.meta, photoVector([unit(0), unit(1)], 0));
const wl = { ...PRESETS[0].listing, imgR: sc, coverAlt: { n: 1, id: 1, imgR: alt }, coverNote: "" };
const wr = whatIfs(models, wl, forecast(models, wl)).find(w => w.key === "cover");
ok(wr && wr.applies && wr.label === "Photo 1 as the cover" && Number.isFinite(wr.delta), "cover what-if row");
near(wr.expected, forecast(models, { ...wl, imgR: alt }).expected, "cover what-if equals the forecast with that cover");
const wn = whatIfs(models, { ...PRESETS[0].listing, coverAlt: null, coverNote: "Waiting" }, base).find(w => w.key === "cover");
ok(wn && !wn.applies && wn.note === "Waiting", "cover what-if waits without a pick");
ok(Object.keys(forecast(models, a[0]).features).filter(k => k.startsWith("img_r")).every(k => Number.isFinite(forecast(models, a[0]).features[k])),
  "shelter pets get finite photo features");

// duel agreement with model B
ok(agreement({ appeal: 40 }, { appeal: 30 }) === "yes", "agree yes");
ok(agreement({ appeal: 30 }, { appeal: 40 }) === "no", "agree no");
ok(agreement({ appeal: 30 }, { appeal: 30 }) === "tie", "agree tie");
ok(agreement({ appeal: null }, { appeal: 30 }) === null, "unscored photo: no verdict");

console.log(JSON.stringify({ checks, failed: fails.length, fails: fails.slice(0, 10), pass: fails.length === 0 }));
process.exit(fails.length === 0 ? 0 : 1);
