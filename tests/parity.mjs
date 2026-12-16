// node tests/parity.mjs : browser evaluator vs Python LightGBM on 500 training rows.
import { readFileSync } from "node:fs";
import { loadModel, predict } from "../js/lgbm.js";
const rd = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const reg = loadModel(rd("../models/model_a_reg.json")), cls = loadModel(rd("../models/model_a_cls.json"));
const s = rd("./parity_a.json");
let dr = 0, dc = 0;
s.rows.forEach((r, i) => {
  const x = r.map(v => (v === null ? NaN : v));
  dr = Math.max(dr, Math.abs(predict(reg, x)[0] - s.reg[i]));
  predict(cls, x).forEach((p, c) => { dc = Math.max(dc, Math.abs(p - s.cls[i][c])); });
});
console.log(JSON.stringify({ rows: s.rows.length, max_abs_diff_reg: dr, max_abs_diff_cls: dc, pass: dr < 1e-6 && dc < 1e-6 }));
process.exit(dr < 1e-6 && dc < 1e-6 ? 0 : 1);
