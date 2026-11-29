#!/usr/bin/env node
/**
 * CareFlow Service-Duration Predictor — Synthetic Experiment & Evaluation Script
 *
 * Inspects real operational constraints (currently 2 completed visits in Supabase -> insufficient),
 * generates an explicitly labelled synthetic dataset (completely separate from operational tables),
 * performs a strict chronological 75/25 train/test split, fits preprocessing ONLY on training data,
 * trains a Ridge Regression model, and compares MAE against the rolling-duration baseline.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')

const DEPARTMENTS = ['Registration', 'General Consultation', 'Diagnostics', 'Pharmacy']
const DOCTORS = [
  '10000000-0000-0000-0000-000000000101', // Dr. Divyanshi Sharma (Demo)
  '10000000-0000-0000-0000-000000000102', // Dr. Vikram Rao (Demo)
  '10000000-0000-0000-0000-000000000103', // Dr. Meera Sen (Demo)
]
const PRIORITIES = ['Normal', 'Senior / Assisted', 'Staff-flagged urgent']

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s += 0x6d2b79f5
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function normalNoise(rng, std = 1) {
  const u1 = Math.max(1e-7, rng())
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * std
}

function generateSyntheticDataset(count = 246) {
  const rng = createRng(20261129)
  const records = []
  const startBase = Date.UTC(2026, 10, 1, 2, 30, 0) // ~08:00 IST

  for (let i = 0; i < count; i++) {
    const dayOffset = Math.floor(i / 24)
    const slotInDay = i % 24
    const minuteOffset = slotInDay * 26 + Math.floor(rng() * 12)
    const serviceStartedMs = startBase + dayOffset * 86400000 + minuteOffset * 60000
    const serviceStartedAt = new Date(serviceStartedMs).toISOString()

    // Inject 6 intentionally invalid/incomplete records to verify data-quality filtering
    if (i === 19 || i === 84) {
      records.push({
        syntheticId: `SYN-${String(i + 1).padStart(3, '0')}`,
        isSynthetic: true,
        department: DEPARTMENTS[i % DEPARTMENTS.length],
        doctorId: null,
        priority: 'Normal',
        serviceStartedAt,
        completedAt: null, // missing end timestamp
      })
      continue
    }
    if (i === 41 || i === 155) {
      records.push({
        syntheticId: `SYN-${String(i + 1).padStart(3, '0')}`,
        isSynthetic: true,
        department: DEPARTMENTS[i % DEPARTMENTS.length],
        doctorId: null,
        priority: 'Normal',
        serviceStartedAt,
        completedAt: new Date(serviceStartedMs - 5 * 60000).toISOString(), // negative duration
      })
      continue
    }
    if (i === 112 || i === 203) {
      records.push({
        syntheticId: `SYN-${String(i + 1).padStart(3, '0')}`,
        isSynthetic: true,
        department: DEPARTMENTS[i % DEPARTMENTS.length],
        doctorId: null,
        priority: 'Normal',
        serviceStartedAt,
        completedAt: new Date(serviceStartedMs + 240 * 60000).toISOString(), // >180m outlier
      })
      continue
    }

    const dept = DEPARTMENTS[Math.floor(rng() * DEPARTMENTS.length)]
    const doctorId =
      dept === 'General Consultation'
        ? DOCTORS[Math.floor(rng() * DOCTORS.length)]
        : null
    const pRoll = rng()
    const priority = pRoll < 0.68 ? 'Normal' : pRoll < 0.9 ? 'Senior / Assisted' : 'Staff-flagged urgent'

    const hourUtc = new Date(serviceStartedMs).getUTCHours() + new Date(serviceStartedMs).getUTCMinutes() / 60
    const hourIst = (hourUtc + 5.5) % 24

    // Base service duration by department
    let duration =
      dept === 'Registration'
        ? 4.8
        : dept === 'General Consultation'
          ? 11.5
          : dept === 'Diagnostics'
            ? 14.0
            : 6.2

    // Doctor-specific pace (consultation only)
    if (doctorId === DOCTORS[0]) duration -= 1.2
    if (doctorId === DOCTORS[1]) duration += 1.6
    if (doctorId === DOCTORS[2]) duration += 0.4

    // Priority adjustment (assisted/urgent visits often require extra intake/triage)
    if (priority === 'Senior / Assisted') duration += 1.8
    if (priority === 'Staff-flagged urgent') duration += 2.6

    // Peak morning / midday congestion effect (10:00-13:00 IST)
    const peakFactor = Math.exp(-Math.pow((hourIst - 11.5) / 2.2, 2))
    duration += 2.4 * peakFactor

    duration = Math.max(2, Math.round((duration + normalNoise(rng, 1.35)) * 10) / 10)
    const completedAt = new Date(serviceStartedMs + duration * 60000).toISOString()

    records.push({
      syntheticId: `SYN-${String(i + 1).padStart(3, '0')}`,
      isSynthetic: true,
      department: dept,
      doctorId,
      priority,
      serviceStartedAt,
      completedAt,
    })
  }

  return records
}

function validateAndCleanRecords(rawRecords) {
  let missingTimestamps = 0
  let nonPositiveDuration = 0
  let outlierDuration = 0
  const valid = []

  for (const r of rawRecords) {
    if (!r.serviceStartedAt || !r.completedAt) {
      missingTimestamps++
      continue
    }
    const startMs = Date.parse(r.serviceStartedAt)
    const endMs = Date.parse(r.completedAt)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      missingTimestamps++
      continue
    }
    const durationMins = (endMs - startMs) / 60000
    if (durationMins <= 0) {
      nonPositiveDuration++
      continue
    }
    if (durationMins > 180) {
      outlierDuration++
      continue
    }
    valid.push({
      ...r,
      startMs,
      endMs,
      durationMins: Math.round(durationMins * 100) / 100,
    })
  }

  valid.sort((a, b) => a.startMs - b.startMs)
  return {
    valid,
    quality: {
      totalRaw: rawRecords.length,
      validCount: valid.length,
      excludedMissingTimestamps: missingTimestamps,
      excludedNonPositiveDuration: nonPositiveDuration,
      excludedOutlierOver180m: outlierDuration,
    },
  }
}

function rollingBaselineEstimate(deptHistory) {
  if (deptHistory.length < 2) return 10
  const recent = deptHistory.slice(-12)
  return recent.reduce((s, v) => s + v, 0) / recent.length
}

function buildRawFeatureVector(record, rollingAvg) {
  const d = new Date(record.startMs)
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60
  const angle = (2 * Math.PI * hour) / 24
  return [
    // Department one-hot (4)
    record.department === 'Registration' ? 1 : 0,
    record.department === 'General Consultation' ? 1 : 0,
    record.department === 'Diagnostics' ? 1 : 0,
    record.department === 'Pharmacy' ? 1 : 0,
    // Doctor one-hot (3)
    record.doctorId === DOCTORS[0] ? 1 : 0,
    record.doctorId === DOCTORS[1] ? 1 : 0,
    record.doctorId === DOCTORS[2] ? 1 : 0,
    // Priority one-hot (2 non-base tiers)
    record.priority === 'Senior / Assisted' ? 1 : 0,
    record.priority === 'Staff-flagged urgent' ? 1 : 0,
    // Cyclical time of day (2)
    Math.sin(angle),
    Math.cos(angle),
    // Prior department rolling average (1)
    rollingAvg,
  ]
}

function solveLinearSystem(A, b) {
  const n = A.length
  const M = A.map((row, i) => [...row, b[i]])

  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r
    }
    if (pivot !== col) {
      const tmp = M[col]
      M[col] = M[pivot]
      M[pivot] = tmp
    }
    const diag = M[col][col]
    if (Math.abs(diag) < 1e-10) continue
    for (let j = col; j <= n; j++) M[col][j] /= diag
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = M[r][col]
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j]
    }
  }
  return M.map((row) => row[n])
}

function fitRidgeRegression(X, y, lambda = 1.0) {
  const nRows = X.length
  const nFeat = X[0].length
  // Add bias column as last column (unregularized)
  const dim = nFeat + 1
  const XtX = Array.from({ length: dim }, () => new Array(dim).fill(0))
  const Xty = new Array(dim).fill(0)

  for (let i = 0; i < nRows; i++) {
    const row = [...X[i], 1]
    const target = y[i]
    for (let a = 0; a < dim; a++) {
      Xty[a] += row[a] * target
      for (let b = 0; b < dim; b++) {
        XtX[a][b] += row[a] * row[b]
      }
    }
  }

  for (let a = 0; a < nFeat; a++) {
    XtX[a][a] += lambda
  }

  const params = solveLinearSystem(XtX, Xty)
  return {
    weights: params.slice(0, nFeat),
    bias: params[nFeat],
  }
}

function main() {
  const rawRecords = generateSyntheticDataset(246)
  const { valid, quality } = validateAndCleanRecords(rawRecords)

  // Save synthetic dataset separately from operational data
  fs.mkdirSync(path.join(ROOT, 'ml'), { recursive: true })
  fs.mkdirSync(path.join(ROOT, 'lib', 'ml'), { recursive: true })
  fs.writeFileSync(
    path.join(ROOT, 'ml', 'synthetic_service_records.json'),
    JSON.stringify({ experimentNote: 'SYNTHETIC EXPERIMENT DATA ONLY — NOT REAL HOSPITAL RECORDS', quality, records: rawRecords }, null, 2),
  )

  // Chronological 75% train / 25% test split
  const splitIdx = Math.floor(valid.length * 0.75)
  const trainRecords = valid.slice(0, splitIdx)
  const testRecords = valid.slice(splitIdx)

  // Compute strict causal rolling averages (only completed visits BEFORE startMs)
  const deptHistory = Object.fromEntries(DEPARTMENTS.map((d) => [d, []]))
  const completedBuffer = []

  const enrichWithCausalRolling = (recs) =>
    recs.map((rec) => {
      while (completedBuffer.length > 0 && completedBuffer[0].endMs <= rec.startMs) {
        const done = completedBuffer.shift()
        deptHistory[done.department].push(done.durationMins)
      }
      const rolling = rollingBaselineEstimate(deptHistory[rec.department])
      completedBuffer.push(rec)
      completedBuffer.sort((a, b) => a.endMs - b.endMs)
      return { rec, rolling }
    })

  const trainEnriched = enrichWithCausalRolling(trainRecords)
  const testEnriched = enrichWithCausalRolling(testRecords)

  const rawTrainX = trainEnriched.map(({ rec, rolling }) => buildRawFeatureVector(rec, rolling))
  const trainY = trainEnriched.map(({ rec }) => rec.durationMins)

  // Fit standardization ONLY on training data
  const numFeatures = rawTrainX[0].length
  const means = new Array(numFeatures).fill(0)
  const stds = new Array(numFeatures).fill(1)

  for (let j = 0; j < numFeatures; j++) {
    const col = rawTrainX.map((r) => r[j])
    const mean = col.reduce((s, v) => s + v, 0) / col.length
    const variance = col.reduce((s, v) => s + (v - mean) ** 2, 0) / col.length
    means[j] = mean
    stds[j] = Math.sqrt(variance) > 1e-6 ? Math.sqrt(variance) : 1
  }

  const standardize = (vec) => vec.map((v, j) => (v - means[j]) / stds[j])
  const trainX = rawTrainX.map(standardize)

  const { weights, bias } = fitRidgeRegression(trainX, trainY, 1.0)

  const predict = (rawVec) => {
    const z = standardize(rawVec)
    const yHat = z.reduce((s, v, j) => s + v * weights[j], bias)
    return Math.min(90, Math.max(2, yHat))
  }

  // Evaluate on the EXACT same held-out chronological test records
  let baselineAbsErr = 0
  let modelAbsErr = 0
  let baselineSqErr = 0
  let modelSqErr = 0

  for (const { rec, rolling } of testEnriched) {
    const baselinePred = rolling
    const modelPred = predict(buildRawFeatureVector(rec, rolling))
    const errBase = Math.abs(baselinePred - rec.durationMins)
    const errMod = Math.abs(modelPred - rec.durationMins)
    baselineAbsErr += errBase
    modelAbsErr += errMod
    baselineSqErr += errBase * errBase
    modelSqErr += errMod * errMod
  }

  const baselineMae = Math.round((baselineAbsErr / testEnriched.length) * 1000) / 1000
  const modelMae = Math.round((modelAbsErr / testEnriched.length) * 1000) / 1000
  const baselineRmse = Math.round(Math.sqrt(baselineSqErr / testEnriched.length) * 1000) / 1000
  const modelRmse = Math.round(Math.sqrt(modelSqErr / testEnriched.length) * 1000) / 1000
  const improvedOnSynthetic = modelMae < baselineMae

  const artifact = {
    modelVersion: 'ridge-v1-synthetic-exp',
    algorithm: 'RidgeRegression(lambda=1.0)',
    isSyntheticExperiment: true,
    realHospitalRecordsObserved: 2,
    enabledByDefault: false, // Disabled by default on live ops until real hospital sample size is sufficient
    improvedOnSyntheticHeldOut: improvedOnSynthetic,
    features: [
      'dept_registration',
      'dept_general_consultation',
      'dept_diagnostics',
      'dept_pharmacy',
      'doc_divyanshi_sharma',
      'doc_vikram_rao',
      'doc_meera_sen',
      'priority_senior_assisted',
      'priority_staff_urgent',
      'time_sin_hour',
      'time_cos_hour',
      'recent_dept_rolling_avg',
    ],
    departments: DEPARTMENTS,
    doctors: DOCTORS,
    preprocessing: {
      means: means.map((v) => Math.round(v * 1e6) / 1e6),
      stds: stds.map((v) => Math.round(v * 1e6) / 1e6),
    },
    weights: weights.map((v) => Math.round(v * 1e6) / 1e6),
    bias: Math.round(bias * 1e6) / 1e6,
    clampRangeMins: [2, 90],
    evaluation: {
      datasetType: 'synthetic_experiment',
      splitStrategy: 'chronological_75_25',
      totalRawRecords: quality.totalRaw,
      validRecords: quality.validCount,
      trainCount: trainEnriched.length,
      testCount: testEnriched.length,
      baselineMaeMins: baselineMae,
      modelMaeMins: modelMae,
      baselineRmseMins: baselineRmse,
      modelRmseMins: modelRmse,
    },
  }

  fs.writeFileSync(path.join(ROOT, 'lib', 'ml', 'duration-model.json'), JSON.stringify(artifact, null, 2))

  // Keep embedded TypeScript artifact in lib/ml/duration-predictor.ts synced
  const predictorPath = path.join(ROOT, 'lib', 'ml', 'duration-predictor.ts')
  if (fs.existsSync(predictorPath)) {
    const predictorSrc = fs.readFileSync(predictorPath, 'utf8')
    const synced = predictorSrc.replace(
      /\/\/ BEGIN_MODEL_ARTIFACT[\s\S]*?\/\/ END_MODEL_ARTIFACT/,
      `// BEGIN_MODEL_ARTIFACT\nexport const DURATION_MODEL_ARTIFACT: DurationModelArtifact = ${JSON.stringify(artifact, null, 2)}\n// END_MODEL_ARTIFACT`,
    )
    fs.writeFileSync(predictorPath, synced)
  }

  const evalDoc = `# CareFlow Service-Duration Predictor — Experiment & Evaluation Report

> **Important Notice:** This model was trained and evaluated on an **explicitly labelled synthetic-data experiment** (\`ml/synthetic_service_records.json\`) because the live Supabase database currently contains only **2 completed visits** (\`OPD-301\` and \`OPD-126\`), which is insufficient for real-hospital ML training. Results below **do not** represent real hospital accuracy, and the model is **disabled by default** in live operations (\`enabledByDefault: false\`), preserving the rolling-duration baseline.

## 1. Data Audit & Quality
- **Live Operational Records Observed (Supabase \`visits\`):** 10 total visits, **2** completed visits (\`OPD-301\`: 22.45m, \`OPD-126\`: 0.095m).
- **Synthetic Experiment Dataset:** ${quality.totalRaw} generated records
  - Valid records retained: **${quality.validCount}**
  - Excluded (missing start/end timestamp): **${quality.excludedMissingTimestamps}**
  - Excluded (non-positive duration <= 0m): **${quality.excludedNonPositiveDuration}**
  - Excluded (outlier > 180m): **${quality.excludedOutlierOver180m}**

## 2. Features Used (Available Before Service Starts)
- Department one-hot (\`Registration\`, \`General Consultation\`, \`Diagnostics\`, \`Pharmacy\`)
- Assigned/preferred doctor one-hot (\`Dr. Divyanshi Sharma\`, \`Dr. Vikram Rao\`, \`Dr. Meera Sen\`)
- Priority tier (\`Senior / Assisted\`, \`Staff-flagged urgent\`, with \`Normal\` as reference)
- Cyclical time-of-day (\`sin(2π·hour/24)\`, \`cos(2π·hour/24)\`)
- Causal rolling average of prior completed durations in the same department (strictly before \`serviceStartedAt\`)
- **Excluded:** Patient names, passcodes, family IDs, medical details, and future timestamps.

## 3. Split, Preprocessing & Model
- **Model Version:** \`${artifact.modelVersion}\` (\`${artifact.algorithm}\`)
- **Split:** Chronological 75% train (**${trainEnriched.length}** records) / 25% held-out test (**${testEnriched.length}** records)
- **Preprocessing:** Z-score standardization fitted **only on training data**.

## 4. Held-Out Evaluation Results (Synthetic Test Set, n = ${testEnriched.length})
- **Rolling-Duration Baseline MAE:** **${baselineMae} min** (RMSE: ${baselineRmse} min)
- **Ridge Regression Model MAE:** **${modelMae} min** (RMSE: ${modelRmse} min)
- **Outcome:** ${improvedOnSynthetic ? `Model reduced synthetic held-out MAE by ${(baselineMae - modelMae).toFixed(3)} min.` : 'Model did not outperform baseline.'} Disabled by default in live operations because real hospital records are insufficient (2 completed visits).

## 5. Reproducibility
Run \`pnpm run ml:train\` (\`node scripts/ml/train-duration-model.mjs\`).
`

  fs.writeFileSync(path.join(ROOT, 'ml', 'EVALUATION.md'), evalDoc)
  console.log(JSON.stringify({ quality, evaluation: artifact.evaluation, improvedOnSynthetic }, null, 2))
}

main()
