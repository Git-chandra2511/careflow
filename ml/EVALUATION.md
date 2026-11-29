# CareFlow Service-Duration Predictor — Experiment & Evaluation Report

> **Important Notice:** This model was trained and evaluated on an **explicitly labelled synthetic-data experiment** (`ml/synthetic_service_records.json`) because the live Supabase database currently contains only **2 completed visits** (`OPD-301` and `OPD-126`), which is insufficient for real-hospital ML training. Results below **do not** represent real hospital accuracy, and the model is **disabled by default** in live operations (`enabledByDefault: false`), preserving the rolling-duration baseline.

## 1. Data Audit & Quality
- **Live Operational Records Observed (Supabase `visits`):** 10 total visits, **2** completed visits (`OPD-301`: 22.45m, `OPD-126`: 0.095m).
- **Synthetic Experiment Dataset:** 246 generated records
  - Valid records retained: **240**
  - Excluded (missing start/end timestamp): **2**
  - Excluded (non-positive duration <= 0m): **2**
  - Excluded (outlier > 180m): **2**

## 2. Features Used (Available Before Service Starts)
- Department one-hot (`Registration`, `General Consultation`, `Diagnostics`, `Pharmacy`)
- Assigned/preferred doctor one-hot (`Dr. Divyanshi Sharma`, `Dr. Vikram Rao`, `Dr. Meera Sen`)
- Priority tier (`Senior / Assisted`, `Staff-flagged urgent`, with `Normal` as reference)
- Cyclical time-of-day (`sin(2π·hour/24)`, `cos(2π·hour/24)`)
- Causal rolling average of prior completed durations in the same department (strictly before `serviceStartedAt`)
- **Excluded:** Patient names, passcodes, family IDs, medical details, and future timestamps.

## 3. Split, Preprocessing & Model
- **Model Version:** `ridge-v1-synthetic-exp` (`RidgeRegression(lambda=1.0)`)
- **Split:** Chronological 75% train (**180** records) / 25% held-out test (**60** records)
- **Preprocessing:** Z-score standardization fitted **only on training data**.

## 4. Held-Out Evaluation Results (Synthetic Test Set, n = 60)
- **Rolling-Duration Baseline MAE:** **1.399 min** (RMSE: 1.814 min)
- **Ridge Regression Model MAE:** **1.224 min** (RMSE: 1.441 min)
- **Outcome:** Model reduced synthetic held-out MAE by 0.175 min. Disabled by default in live operations because real hospital records are insufficient (2 completed visits).

## 5. Reproducibility
Run `pnpm run ml:train` (`node scripts/ml/train-duration-model.mjs`).
