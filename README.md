# Home Stretch

Fund each rescue pet's wait until adoption. An entry for the Kaggle hackathon
[PetFinder.my - AI Fur Good](https://www.kaggle.com/competitions/petfinder-ai-fur-good).

**Live demo:** https://busyaprime.github.io/home-stretch/

Every model runs in the visitor's browser. The site is static files on GitHub Pages: no server, no paid API,
no data leaves the page. Payments and sponsors in the demo are simulated.

## What it does

| Part | Model | What the user sees |
|---|---|---|
| Wait forecast | LightGBM on the listing form + photo scores, trained on the 14,993 labelled profiles of PetFinder.my Adoption Prediction | Chance of adoption in each window (same day, 1-7, 8-30, 31-90, 100+ days) and the expected wait |
| Funding goal | wait x daily care cost + vet items still due (editable defaults, sources below) | An honest goal for this pet, with the range |
| Photo coach | ridge head on a MobileNetV4-small encoder distilled from DINOv2, CLIP-L and SigLIP2 (ONNX), trained on 9,912 Pawpularity photos | Which photo to use as the cover, and how the forecast moves |
| Shelter pool | split donations by predicted need | Need-weighted vs equal split |
| Photo Duel | the same photo model | A small game; a simulated sponsor pays per verified human duel; a client-side bot guard rejects fast clicks |

## Validation

GroupKFold(5) by RescuerID, so no rescuer is in both train and validation folds. The full analysis, baselines
and error analysis are in the Kaggle notebook (link added at publication).

## Tests

```bash
npm install
npm test
```

`tests/parity.mjs` checks the JavaScript tree evaluator against Python LightGBM, `tests/features_parity.mjs` the
feature code against the Python feature builder on synthetic listings, `tests/appeal_parity.mjs` the ONNX encoder,
preprocessing and ridge heads against Python, `tests/app_logic.mjs` the forecast, goal, split and bot-guard logic.
No competition rows are stored in this repository; fixtures are synthetic.

## Cost defaults (editable in the page)

- Food RM 3.33 per pet-day: SPCA Selangor, "RM30 per month can provide nutritious meals for three dogs for three
  days" ([CSR document](https://www.spca.org.my/wp-content/uploads/2024/03/CSR-@-SPCA-Selangor.pdf)).
- Vaccination RM 50, spay/neuter RM 180 (dog): [SPCA Selangor](https://www.spca.org.my/what-we-do/spay-neuter/).

## Data and licence

Models were trained on the PetFinder.my competition datasets on Kaggle (non-commercial competition use). This
repository ships trained weights only, no competition rows or photos. Code: MIT, see LICENSE.

`models/encoder_student.onnx` is a modified version of the timm weights `mobilenetv4_conv_small.e2400_r224_in1k`
(Apache-2.0): we fine-tuned it by distillation to reproduce PCA-512 targets of three teacher encoders, DINOv2-base
(Apache-2.0), OpenCLIP ViT-L/14 laion2b_s32b_b82k (MIT) and SigLIP2-base `google/siglip2-base-patch16-224`
(Apache-2.0), then exported it to ONNX. The Apache-2.0 text is in `models/LICENSE-APACHE-2.0` and the notice in
`models/NOTICE`. onnxruntime-web is loaded from jsDelivr (MIT).
