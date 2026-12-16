// node tests/features_parity.mjs : JS listingFeatures() vs Python tabular_text() on 400 synthetic listings.
import { readFileSync } from "node:fs";
import { listingFeatures } from "../js/features.js";
const fx = JSON.parse(readFileSync(new URL("./features_fixture.json", import.meta.url)));
let bad = 0, worst = 0, where = "";
fx.inputs.forEach((inp, i) => {
  const f = listingFeatures(inp);
  fx.columns.forEach((c, j) => {
    const a = f[c], b = fx.values[i][j];
    const d = Number.isNaN(a) && b === null ? 0 : Math.abs(a - b);
    if (!(d < 1e-9)) { bad++; if (!(d <= worst)) { worst = d; where = `${c} row ${i}: js ${a} py ${b}`; } }
  });
});
console.log(JSON.stringify({ rows: fx.inputs.length, cols: fx.columns.length, mismatches: bad, worst: where, pass: bad === 0 }));
process.exit(bad === 0 ? 0 : 1);
