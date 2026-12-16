// Minimal LightGBM evaluator for models exported with Booster.dump_model() (numerical and categorical splits).
// Same decision rules as LightGBM's C++ predictor; parity is checked against Python in tests/parity.mjs.
export function loadModel(json) {
  return { k: json.num_tree_per_iteration, trees: json.tree_info.map(t => t.tree_structure),
           features: json.feature_names, objective: json.objective };
}
function goLeft(n, x) {
  if (n.decision_type === "==") {
    if (x === null || Number.isNaN(x) || x < 0) return false;
    if (!n._cats) n._cats = new Set(String(n.threshold).split("||").map(Number));
    return n._cats.has(Math.trunc(x));
  }
  const missing = x === null || Number.isNaN(x);
  if (n.missing_type === "NaN" && missing) return n.default_left;
  if (n.missing_type === "Zero" && (missing || x === 0)) return n.default_left;
  const v = missing ? 0 : x;
  return v <= n.threshold;
}
function leaf(t, row) {
  let n = t;
  while (n.leaf_value === undefined) n = goLeft(n, row[n.split_feature]) ? n.left_child : n.right_child;
  return n.leaf_value;
}
export function predictRaw(m, row) {
  const out = new Array(m.k).fill(0);
  m.trees.forEach((t, i) => { out[i % m.k] += leaf(t, row); });
  return out;
}
export function predict(m, row) {
  const r = predictRaw(m, row);
  if (m.k === 1) return r;
  const mx = Math.max(...r), e = r.map(v => Math.exp(v - mx)), s = e.reduce((a, b) => a + b, 0);
  return e.map(v => v / s);
}
