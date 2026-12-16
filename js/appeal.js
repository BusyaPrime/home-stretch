// Photo coach and photo features, computed in the browser. Photos never leave the device.
//
// Encoder: MobileNetV4-small distilled from DINOv2-base + CLIP-L/14 + SigLIP2-base (PCA-512 targets), ONNX fp32
// (models/encoder_student.onnx, kaggle_notebooks/33_furgood_distill; checked by model_b/33_check_student.py).
// ONNX Runtime Web (wasm backend) runs it. The runtime loads from a pinned jsDelivr URL, and only when photos are
// added: index.html pins the SHA-256 of its two module files
// (import map integrity) and load() checks the SHA-256 of its wasm binary before use.
// Model B (models/model_b_head.json, model_b/33_export_head.py): ridge on the L2-normalised 512-d embedding,
// appeal = clip(coef . e + intercept, 1, 100) on the Pawpularity scale. Model A reads the same embeddings through
// its own ridge heads (photoVector and imgScores in forecast.js).
//
// Preprocessing follows the timm eval transform that embedded the training photos: shorter side to 256, center
// crop 224, /255, ImageNet mean and std, NCHW. Training resized with PIL bicubic; here the canvas resizes with
// imageSmoothingQuality "high". Resize size, crop offsets and normalisation match torchvision, checked by
// tests/appeal_parity.mjs. The pure functions below also run in node; browser-only code sits inside functions.

export const ORT_VERSION = "1.31.1";
export const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
// dist/ort-wasm-simd-threaded.wasm of onnxruntime-web 1.31.1: size and SHA-256 as listed by jsDelivr, recomputed
// locally on 2026-12-16.
const WASM = { file: "ort-wasm-simd-threaded.wasm", bytes: 14848852,
               sha256: "S4hMIDsPpI0Fe+MzLGVRP/hao8W93WlGrMD6t+zaAB0=" };
export const PHOTO_FILES = { encoder: "encoder_student.onnx", head: "model_b_head.json" };

// ---------- pure helpers, shared with tests/appeal_parity.mjs ----------

// Python's round(): a half goes to the even neighbour. torchvision's CenterCrop rounds its offsets this way.
export function roundHalfEven(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

// torchvision Resize(short): the shorter side becomes `short`, the longer one int(short * long / shorter).
export function resizeDims(w, h, short) {
  return w <= h ? { width: short, height: Math.floor(short * h / w) }
                : { width: Math.floor(short * w / h), height: short };
}

// torchvision CenterCrop(crop) offsets on a w x h image.
export function cropBox(w, h, crop) {
  return { left: roundHalfEven((w - crop) / 2), top: roundHalfEven((h - crop) / 2) };
}

const f32 = Math.fround;

// RGBA bytes of a w x h image -> center crop, /255, (x - mean) / std, planar RGB (one NCHW image). Each step
// rounds to float32 like torchvision's ToTensor and Normalize.
export function rgbaToTensor(rgba, w, h, pre, out = new Float32Array(3 * pre.crop * pre.crop)) {
  const c = pre.crop, plane = c * c, { left, top } = cropBox(w, h, c);
  for (let k = 0; k < 3; k++) {
    const m = f32(pre.mean[k]), s = f32(pre.std[k]);
    for (let y = 0; y < c; y++) {
      let src = ((top + y) * w + left) * 4 + k;
      const row = k * plane + y * c;
      for (let x = 0; x < c; x++, src += 4) out[row + x] = f32(f32(rgba[src] / 255) - m) / s;
    }
  }
  return out;
}

export function l2normalize(v) {
  let ss = 0;
  for (let i = 0; i < v.length; i++) ss += v[i] * v[i];
  const n = Math.max(Math.sqrt(ss), 1e-6), out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

// Model B: appeal of one L2-normalised embedding, clipped to the Pawpularity range.
export function appealScore(head, e) {
  let s = head.intercept;
  for (let i = 0; i < e.length; i++) s += head.coef[i] * e[i];
  return Math.min(head.clip[1], Math.max(head.clip[0], s));
}

// ---------- browser: lazy loading and scoring ----------

// Timings on this device, for the photo coach and the How it works tab.
export const photoStats = { loadMs: null, warmupMs: null, prepMs: [], runMs: [] };

let loading = null;          // Promise of { ort, session, head } while loading or loaded
let ready = false;           // true once that promise has resolved
let onProgress = null;       // latest progress callback from scorePhotos
let chain = Promise.resolve();
const cache = new WeakMap(); // File -> Promise of { emb, appeal, ms }
const got = { runtime: [0, WASM.bytes], encoder: [0, 0] };

// Bytes downloaded so far over both big files; total is 0 while a size is unknown.
function progress(key, n, total) {
  got[key] = [n, total || got[key][1]];
  const parts = Object.values(got);
  const loaded = parts.reduce((s, [x]) => s + x, 0);
  const all = parts.every(([, y]) => y > 0) ? parts.reduce((s, [, y]) => s + y, 0) : 0;
  if (onProgress) onProgress({ phase: "load", loaded, total: all });
}

// One session.run at a time; the wasm backend runs on the page's own thread.
function serial(fn) {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

async function download(url, total, key, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url.split("/").pop()}: HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length")) || 0;
  const size = total || (res.headers.get("content-encoding") ? 0 : len);
  if (!res.body || !res.body.getReader) {
    const b = new Uint8Array(await res.arrayBuffer());
    progress(key, b.length, b.length);
    return b;
  }
  const reader = res.body.getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.length;
    if (!signal.aborted) progress(key, n, size);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function checkSha256(bytes, want, name) {
  if (!globalThis.crypto || !crypto.subtle) throw new Error(`${name}: no Web Crypto to check it (needs https)`);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (btoa(String.fromCharCode(...d)) !== want) throw new Error(`${name}: SHA-256 does not match the pinned file`);
}

// Downloads run in parallel; if one part fails, the others are cancelled and report no more progress.
async function load(base) {
  const t0 = performance.now(), stop = new AbortController(), signal = stop.signal;
  let parts;
  try {
    parts = await Promise.all([
      import(ORT_BASE + "ort.wasm.min.mjs"),
      download(ORT_BASE + WASM.file, WASM.bytes, "runtime", signal),
      download(base + PHOTO_FILES.encoder, 0, "encoder", signal),
      fetch(base + PHOTO_FILES.head, { signal }).then(r => {
        if (!r.ok) throw new Error(`${PHOTO_FILES.head}: HTTP ${r.status}`);
        return r.json();
      }),
    ]);
  } catch (err) {
    stop.abort();
    throw err;
  }
  const [ort, wasmBinary, encoder, head] = parts;
  await checkSha256(wasmBinary, WASM.sha256, WASM.file);
  ort.env.logLevel = "error";
  ort.env.wasm.wasmPaths = ORT_BASE;   // the runtime's glue module comes from the same pinned folder
  ort.env.wasm.wasmBinary = wasmBinary;
  ort.env.wasm.numThreads = 1;         // wasm threads need cross-origin isolation, which GitHub Pages does not set
  const session = await ort.InferenceSession.create(encoder, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  const c = head.preprocess.crop, t1 = performance.now();
  await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", new Float32Array(3 * c * c), [1, 3, c, c]) });
  const t2 = performance.now();
  photoStats.loadMs = t1 - t0;
  photoStats.warmupMs = t2 - t1;
  return { ort, session, head };
}

// Starts loading the runtime, the encoder and the model B head once; later calls share the same promise.
export function loadPhotoModels(base = "models/") {
  if (!loading) {
    loading = load(base);
    loading.then(() => { ready = true; }, () => { loading = null; });  // a failed load is retried on the next call
  }
  return loading;
}

export const photoModelsReady = () => ready;

// Raw encoder output for an n x 3 x 224 x 224 float32 tensor (used by the parity check in the browser).
export async function embedTensor(data, n) {
  const { ort, session, head } = await loadPhotoModels();
  const c = head.preprocess.crop;
  return serial(async () => {
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", data, [n, 3, c, c]) });
    return out[session.outputNames[0]].data;
  });
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

// Decode (EXIF orientation applied, embedded colour profile ignored as PIL does), resize, crop, normalise.
export async function fileToTensor(file, pre) {
  const bmp = await createImageBitmap(file, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  try {
    const { width, height } = resizeDims(bmp.width, bmp.height, pre.resize_short);
    const ctx = makeCanvas(width, height).getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, width, height);
    return rgbaToTensor(ctx.getImageData(0, 0, width, height).data, width, height, pre);
  } finally {
    bmp.close();
  }
}

function embedFile({ ort, session, head }, file) {
  return serial(async () => {
    const c = head.preprocess.crop, t0 = performance.now();
    const x = await fileToTensor(file, head.preprocess);
    const t1 = performance.now();
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, c, c]) });
    const t2 = performance.now();
    const emb = l2normalize(out[session.outputNames[0]].data);
    photoStats.prepMs.push(t1 - t0);
    photoStats.runMs.push(t2 - t1);
    return { emb, appeal: appealScore(head, emb), ms: { prep: t1 - t0, run: t2 - t1 } };
  });
}

// files -> [{ file, emb, appeal, ms }] in input order; emb is the L2-normalised embedding (Float64Array), appeal is
// in 1..100. A photo the browser cannot decode comes back as { file, error }. The models load on the first call
// with at least one file; a failed load rejects. Results are cached per File, so re-scoring a set is cheap.
// progress({ phase: "load", loaded, total }) during the download, ({ phase: "score", done, total }) per photo.
export async function scorePhotos(files, { progress: cb } = {}) {
  if (!files.length) return [];
  if (cb) onProgress = cb;
  const models = await loadPhotoModels();
  let done = 0;
  const tick = () => { done += 1; if (onProgress) onProgress({ phase: "score", done, total: files.length }); };
  return Promise.all(files.map(file => {
    if (!cache.has(file)) cache.set(file, embedFile(models, file));
    return cache.get(file).then(
      r => { tick(); return { file, ...r }; },
      err => { tick(); return { file, error: err && err.message ? err.message : String(err) }; });
  }));
}
