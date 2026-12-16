// node tests/appeal_parity.mjs : the photo pipeline against Python (fixtures from tests/make_appeal_fixtures.py).
// 1. Geometry: resizeDims and cropBox vs torchvision Resize(256) and CenterCrop(224) from timm's eval transform.
// 2. Preprocessing: rgbaToTensor on a synthetic image vs that transform (sampled values, sums, bit-exact hash).
// 3. Encoder: onnxruntime-node vs Python onnxruntime, on a fixed tensor and on the JS-preprocessed image.
// 4. Ridge heads: model B appeal with clipping, model A img_r_* from [cover | mean] and with no photos.
// Needs `npm install` in app/ for onnxruntime-node.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import ort from "onnxruntime-node";
import { resizeDims, cropBox, rgbaToTensor, l2normalize, appealScore } from "../js/appeal.js";
import { photoVector, imgScores } from "../js/forecast.js";

const EMB_TOL = 1e-4, RIDGE_TOL = 1e-9;
const rd = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const enc = rd("./encoder_fixture.json"), rid = rd("./ridge_fixture.json");
const head = rd("../models/model_b_head.json"), meta = rd("../models/model_a_meta.json");
const pre = head.preprocess;

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks++; if (!cond) fails.push(what); };
const maxDiff = (a, b) => {
  if (a.length !== b.length) return Infinity;
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};
// Same integer arithmetic as hash_u() in make_appeal_fixtures.py; every intermediate stays below 2**53.
const hashU = (i, seed) => ((i * 2654435761 + seed * 1013904223) % 4294967296) / 4294967296;

// 0. fixtures made from the current model files
for (const [fx, name] of [[enc, "encoder_fixture"], [rid, "ridge_fixture"]]) {
  for (const [file, sha] of Object.entries(fx.files)) {
    const now = createHash("sha256").update(readFileSync(new URL(`../models/${file}`, import.meta.url))).digest("hex");
    ok(now === sha, `${name}: models/${file} changed since the fixture was made; re-run tests/make_appeal_fixtures.py`);
  }
}

// 1. geometry
for (const g of enc.geometry) {
  const r = resizeDims(g.w, g.h, pre.resize_short), c = cropBox(r.width, r.height, pre.crop);
  ok(r.width === g.rw && r.height === g.rh && c.left === g.left && c.top === g.top,
    `geometry ${g.w}x${g.h}: got ${r.width}x${r.height} at (${c.left}, ${c.top}), want ${g.rw}x${g.rh} at (${g.left}, ${g.top})`);
}

// 2. preprocessing
const { w: W, h: H, seed } = enc.image_synth;
const rgba = new Uint8ClampedArray(W * H * 4);
for (let p = 0; p < W * H; p++) {
  for (let k = 0; k < 3; k++) rgba[p * 4 + k] = Math.floor(hashU(p * 3 + k, seed) * 256);
  rgba[p * 4 + 3] = 255;
}
const xImg = rgbaToTensor(rgba, W, H, pre);
const ts = enc.tensor_synth;
const sampleDiff = Math.max(...ts.idx.map((i, j) => Math.abs(xImg[i] - ts.val[j])));
let sum = 0, sumsq = 0;
for (const v of xImg) { sum += v; sumsq += v * v; }
const bitExact = createHash("sha256").update(Buffer.from(xImg.buffer)).digest("hex") === ts.sha256_f32le;
ok(xImg.length === 3 * pre.crop * pre.crop, `tensor length ${xImg.length}`);
ok(sampleDiff <= 1e-6, `preprocessing: sampled values differ by ${sampleDiff}`);
ok(Math.abs(sum - ts.sum) <= 1e-3 && Math.abs(sumsq - ts.sumsq) <= 1e-3,
  `preprocessing: sum ${sum} vs ${ts.sum}, sum of squares ${sumsq} vs ${ts.sumsq}`);

// 3. encoder
const session = await ort.InferenceSession.create(new URL("../models/encoder_student.onnx", import.meta.url).pathname);
ok(session.inputNames[0] === "pixels" && session.outputNames[0] === "emb",
  `encoder io: ${session.inputNames} -> ${session.outputNames}`);
const run = async (data, n) => (await session.run({ pixels: new ort.Tensor("float32", data, [n, 3, pre.crop, pre.crop]) })).emb.data;
const n = enc.input_hash.n, xHash = new Float32Array(n * 3 * pre.crop * pre.crop);
for (let i = 0; i < xHash.length; i++) xHash[i] = Math.fround(hashU(i, enc.input_hash.seed) * 4 - 2);
const dHash = maxDiff(await run(xHash, n), enc.emb_hash.flat());
const dImg = maxDiff(await run(xImg, 1), enc.emb_synth);
ok(dHash < EMB_TOL, `encoder on the hash tensor: max abs diff ${dHash}`);
ok(dImg < EMB_TOL, `encoder on the preprocessed synthetic image: max abs diff ${dImg}`);

// 4. ridge heads
const E = rid.emb.map(e => l2normalize(Float32Array.from(e)));
let dRidge = 0;
E.forEach((e, k) => {
  const a = appealScore(head, e);
  dRidge = Math.max(dRidge, Math.abs(a - rid.appeal[k]));
  ok(Math.abs(a - rid.appeal[k]) <= RIDGE_TOL, `appeal ${k}: got ${a}, want ${rid.appeal[k]}`);
});
const norm = Math.hypot(...head.coef), up = Float64Array.from(head.coef, c => c / norm);
ok(appealScore(head, up) === rid.extreme.up && rid.extreme.up_raw > head.clip[1], `appeal clips at the top: ${appealScore(head, up)}`);
ok(appealScore(head, up.map(v => -v)) === rid.extreme.down && rid.extreme.down_raw < head.clip[0], "appeal clips at the bottom");
for (const c of rid.cases) {
  const v = photoVector(c.photos.map(i => E[i]), c.cover);
  const got = imgScores(meta, v);
  const d = maxDiff(got, c.img_r);
  dRidge = Math.max(dRidge, d);
  ok(d <= RIDGE_TOL, `img_r for photos [${c.photos}] cover ${c.cover}: max abs diff ${d}`);
}
ok(photoVector([], -1) === null && maxDiff(imgScores(meta, null), meta.ridge.intercept) === 0, "no photos: img_r is the intercept");
ok(maxDiff(imgScores(meta, new Float64Array(2 * E[0].length)), meta.ridge.intercept) === 0, "zero vector: img_r is the intercept");

const pass = fails.length === 0;
console.log(JSON.stringify({ checks, failed: fails.length, fails, max_abs_diff_emb_hash: dHash, max_abs_diff_emb_image: dImg,
  preprocess_max_sample_diff: sampleDiff, preprocess_bit_exact: bitExact, max_abs_diff_ridge: dRidge,
  ort_node: ort.env.versions.node, ort_python: enc.versions.onnxruntime, pass }));
process.exit(pass ? 0 : 1);
