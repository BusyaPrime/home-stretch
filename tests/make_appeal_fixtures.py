"""Python references for tests/appeal_parity.mjs. No competition data is read or written.

Run from the app folder: python tests/make_appeal_fixtures.py  (needs torch, timm, onnxruntime)

encoder_fixture.json
  geometry: output size of timm's Resize(256) and offsets of its CenterCrop(224) for common photo sizes.
  image_synth: a synthetic image whose short side is already 256, put through timm's eval transform for the encoder
    (the transform that embedded the training photos in kaggle_notebooks/33_furgood_embed), so the transform reduces to
    crop and normalise; sampled tensor values, sums and a SHA-256 of the float32 tensor.
  emb_hash, emb_synth: Python onnxruntime embeddings of a hash-generated tensor (batch of 2) and of that image.
ridge_fixture.json
  numpy model B appeal (with clipping) and model A img_r_* for fixed embeddings: [cover | mean of all], the zero
  vector for a listing without photos.
Both record SHA-256 of the model files they used, so the test reports a stale fixture after a re-export.
"""
import hashlib
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import timm
import torch
import torchvision
from PIL import Image

APP = Path(__file__).resolve().parents[1]
MOD, OUT = APP / "models", APP / "tests"
ENCODER = "mobilenetv4_conv_small.e2400_r224_in1k"
SIZES = [(4032, 3024), (3024, 4032), (1000, 1000), (1600, 1200), (640, 480), (480, 640), (1080, 1920), (500, 333),
         (341, 256), (257, 999), (300, 200), (100, 60)]


def hash_u(i, seed):
    """Uniform [0, 1) from integers. tests/appeal_parity.mjs repeats this integer arithmetic exactly (all < 2**53)."""
    i = np.asarray(i, dtype=np.int64)
    return ((i * 2654435761 + seed * 1013904223) % 4294967296) / 4294967296


def sha(name):
    return hashlib.sha256((MOD / name).read_bytes()).hexdigest()


def f9(a):
    """float32 values as the shortest decimals that round-trip in float32."""
    return [float(f"{v:.9g}") for v in np.asarray(a, np.float32).ravel()]


def l2(v):
    v = np.asarray(v, np.float64)
    return v / max(float(np.linalg.norm(v)), 1e-6)


def main():
    head = json.loads((MOD / "model_b_head.json").read_text())
    meta = json.loads((MOD / "model_a_meta.json").read_text())
    pre = head["preprocess"]
    model = timm.create_model(ENCODER, pretrained=False, num_classes=0)
    cfg = timm.data.resolve_data_config({}, model=model)
    tf = timm.data.create_transform(**cfg)
    resize, crop = tf.transforms[0], tf.transforms[1]
    assert resize.size in (pre["resize_short"], [pre["resize_short"]]), resize
    assert tuple(crop.size) == (pre["crop"], pre["crop"]), crop
    assert np.allclose(cfg["mean"], pre["mean"]) and np.allclose(cfg["std"], pre["std"]), cfg

    geometry = []
    for w, h in SIZES:
        rw, rh = resize(Image.new("RGB", (w, h))).size
        index = torch.arange(rh * rw, dtype=torch.float64).reshape(1, rh, rw)
        top, left = divmod(int(crop(index)[0, 0, 0]), rw)
        geometry.append({"w": w, "h": h, "rw": rw, "rh": rh, "left": left, "top": top})

    W, H, SEED_IMG, SEED_X = 341, 256, 11, 7
    rgb = np.floor(hash_u(np.arange(W * H * 3), SEED_IMG) * 256).astype(np.uint8).reshape(H, W, 3)
    x_img = tf(Image.fromarray(rgb, "RGB")).numpy()[None].astype(np.float32)
    assert x_img.shape == (1, 3, pre["crop"], pre["crop"]), x_img.shape
    x_hash = (hash_u(np.arange(2 * 3 * 224 * 224), SEED_X) * 4 - 2).astype(np.float32).reshape(2, 3, 224, 224)

    sess = ort.InferenceSession(str(MOD / "encoder_student.onnx"), providers=["CPUExecutionProvider"])
    e_hash = sess.run(["emb"], {"pixels": x_hash})[0]
    e_img = sess.run(["emb"], {"pixels": x_img})[0]
    idx = (np.arange(96) * 4703 + 17) % x_img.size
    encoder = {
        "made_by": "tests/make_appeal_fixtures.py",
        "versions": {"onnxruntime": ort.__version__, "timm": timm.__version__, "torch": torch.__version__,
                     "torchvision": torchvision.__version__, "numpy": np.__version__},
        "files": {n: sha(n) for n in ["encoder_student.onnx", "model_b_head.json"]},
        "transform": repr(tf),
        "geometry": geometry,
        "input_hash": {"seed": SEED_X, "n": 2, "formula": "float32(hash_u(i, seed) * 4 - 2), i over NCHW"},
        "image_synth": {"seed": SEED_IMG, "w": W, "h": H, "formula": "floor(hash_u((y * w + x) * 3 + c, seed) * 256)"},
        "tensor_synth": {"idx": idx.tolist(), "val": f9(x_img.ravel()[idx]),
                         "sum": float(x_img.astype(np.float64).sum()),
                         "sumsq": float((x_img.astype(np.float64) ** 2).sum()),
                         "sha256_f32le": hashlib.sha256(x_img.astype("<f4").tobytes()).hexdigest()},
        "emb_hash": [f9(r) for r in e_hash],
        "emb_synth": f9(e_img[0]),
    }

    embs = [np.float32(encoder["emb_hash"][0]), np.float32(encoder["emb_hash"][1]), np.float32(encoder["emb_synth"])]
    E = [l2(e) for e in embs]
    B, b0, (lo, hi) = np.array(head["coef"], np.float64), float(head["intercept"]), head["clip"]
    R, r0 = np.array(meta["ridge"]["coef"], np.float64), np.array(meta["ridge"]["intercept"], np.float64)
    u = B / np.linalg.norm(B)
    cases = [{"photos": [0, 1, 2], "cover": 0}, {"photos": [0, 1, 2], "cover": 2}, {"photos": [1], "cover": 0},
             {"photos": [2, 0], "cover": -1}, {"photos": [], "cover": -1}]
    for c in cases:
        if c["photos"]:
            Es = [E[i] for i in c["photos"]]
            mean = l2(np.mean(Es, 0))
            v = np.concatenate([Es[c["cover"]] if c["cover"] >= 0 else np.zeros_like(mean), mean])
        else:
            v = np.zeros(R.shape[1])
        c["img_r"] = (R @ v + r0).tolist()
    ridge = {
        "made_by": "tests/make_appeal_fixtures.py",
        "files": {n: sha(n) for n in ["model_b_head.json", "model_a_meta.json"]},
        "emb": [f9(e) for e in embs],
        "appeal_raw": [float(B @ e + b0) for e in E],
        "appeal": [float(np.clip(B @ e + b0, lo, hi)) for e in E],
        "extreme": {"up_raw": float(B @ u + b0), "up": float(np.clip(B @ u + b0, lo, hi)),
                    "down_raw": float(-B @ u + b0), "down": float(np.clip(-B @ u + b0, lo, hi))},
        "cases": cases,
    }
    for name, obj in [("encoder_fixture.json", encoder), ("ridge_fixture.json", ridge)]:
        (OUT / name).write_text(json.dumps(obj, separators=(",", ":")))
    print(json.dumps({"geometry": len(geometry), "emb_hash_absmax": float(np.abs(e_hash).max()),
                      "emb_synth_absmax": float(np.abs(e_img).max()), "appeal": ridge["appeal"],
                      "extreme": ridge["extreme"], "img_r_none": cases[-1]["img_r"],
                      "bytes": {n: (OUT / n).stat().st_size for n in ["encoder_fixture.json", "ridge_fixture.json"]}}))


if __name__ == "__main__":
    main()
