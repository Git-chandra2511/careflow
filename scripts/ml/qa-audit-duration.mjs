#!/usr/bin/env node
/**
 * Independent QA & ML Reviewer Verification Script for CareFlow Service-Duration Predictor
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')
const require = createRequire(import.meta.url)

const {
  DURATION_MODEL_ARTIFACT,
  getDurationModelMetadata,
  isMlDurationModelEnabledByDefault,
  predictServiceDurationMinutes,
  predictServiceDurationWithDiagnostics,
} = require(path.join(ROOT, 'lib', 'ml', 'duration-predictor.ts'))
const {
  DEMO_DOCTORS,
  buildSeedState,
  estimateWaitForToken,
} = require(path.join(ROOT, 'lib', 'careflow-engine.ts'))

function quantile(sortedArr, q) {
  if (!sortedArr.length) return 0
  const idx = Math.min(sortedArr.length - 1, Math.floor(sortedArr.length * q))
  return sortedArr[idx]
}

function median(sortedArr) {
  if (!sortedArr.length) return 0
  const mid = Math.floor(sortedArr.length / 2)
  return sortedArr.length % 2 === 0
    ? (sortedArr[mid - 1] + sortedArr[mid]) / 2
    : sortedArr[mid]
}

function round3(n) {
  return Math.round(n * 1000) / 1000
}

// 1. Audit Synthetic Dataset
const rawDataset = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'ml', 'synthetic_service_records.json'), 'utf8'),
)
const artifactJson = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'lib', 'ml', 'duration-model.json'), 'utf8'),
)

const seenIds = new Set()
let duplicateIds = 0
let missingTs = 0
let nonPositive = 0
let outliers = 0
const valid = []

for (const r of rawDataset.records) {
  if (seenIds.has(r.syntheticId)) duplicateIds++
  seenIds.add(r.syntheticId)

  if (!r.serviceStartedAt || !r.completedAt) {
    missingTs++
    continue
  }
  const s = Date.parse(r.serviceStartedAt)
  const e = Date.parse(r.completedAt)
  if (!Number.isFinite(s) || !Number.isFinite(e)) {
    missingTs++
    continue
  }
  const dur = (e - s) / 60000
  if (dur <= 0) {
    nonPositive++
    continue
  }
  if (dur > 180) {
    outliers++
    continue
  }
  valid.push({ ...r, startMs: s, endMs: e, durationMins: Math.round(dur * 100) / 100 })
}
valid.sort((a, b) => a.startMs - b.startMs)

const splitIdx = Math.floor(valid.length * 0.75)
const train = valid.slice(0, splitIdx)
const test = valid.slice(splitIdx)

const trainIds = new Set(train.map((x) => x.syntheticId))
const overlapCount = test.filter((x) => trainIds.has(x.syntheticId)).length
assert.equal(overlapCount, 0, 'Train/test overlap detected!')
assert.ok(train[train.length - 1].startMs <= test[0].startMs, 'Chronological split violated!')

// 2. Reproduce Evaluation on exact held-out records
const deptHist = { Registration: [], 'General Consultation': [], Diagnostics: [], Pharmacy: [] }
const buf = []
const withCausal = (recs) =>
  recs.map((rec) => {
    while (buf.length > 0 && buf[0].endMs <= rec.startMs) {
      const done = buf.shift()
      deptHist[done.department].push(done.durationMins)
    }
    const hist = deptHist[rec.department].slice()
    buf.push(rec)
    buf.sort((a, b) => a.endMs - b.endMs)
    return { rec, hist }
  })

withCausal(train)
const testWithCausal = withCausal(test)

const baseErrors = []
const modelErrors = []
const byDept = {}
const examples = []

for (const { rec, hist } of testWithCausal) {
  const baselinePred = hist.length >= 2 ? hist.slice(-12).reduce((a, b) => a + b, 0) / Math.min(12, hist.length) : 10
  const modelPred = predictServiceDurationMinutes(
    {
      service: rec.department,
      doctorId: rec.doctorId,
      priority: rec.priority,
      timestampMs: rec.startMs,
      recentDepartmentDurations: hist,
    },
    { allowExperimental: true, artifactOverride: artifactJson },
  )
  assert.ok(modelPred !== null, `Model returned null for valid held-out record ${rec.syntheticId}`)

  const eBase = Math.abs(baselinePred - rec.durationMins)
  const eMod = Math.abs(modelPred - rec.durationMins)
  baseErrors.push(eBase)
  modelErrors.push(eMod)

  if (!byDept[rec.department]) byDept[rec.department] = { count: 0, base: [], mod: [] }
  byDept[rec.department].count++
  byDept[rec.department].base.push(eBase)
  byDept[rec.department].mod.push(eMod)

  if (examples.length < 6) {
    examples.push({
      id: rec.syntheticId,
      department: rec.department,
      priority: rec.priority,
      actualMins: rec.durationMins,
      baselinePredMins: Math.round(baselinePred * 10) / 10,
      modelPredMins: modelPred,
    })
  }
}

const sortedBase = baseErrors.slice().sort((a, b) => a - b)
const sortedMod = modelErrors.slice().sort((a, b) => a - b)
const perDeptSummary = Object.fromEntries(
  Object.entries(byDept).map(([dept, d]) => [
    dept,
    {
      count: d.count,
      baselineMae: round3(d.base.reduce((s, v) => s + v, 0) / d.count),
      modelMae: round3(d.mod.reduce((s, v) => s + v, 0) / d.count),
    },
  ]),
)

// 3. Inference & Fallback Tests
const anchor = Date.UTC(2026, 10, 15, 6, 0, 0)
const fallbackCases = {
  validOptIn: predictServiceDurationWithDiagnostics(
    { service: 'General Consultation', doctorId: DEMO_DOCTORS[0].id, priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [10, 12, 11] },
    { allowExperimental: true },
  ),
  unknownDoctor: predictServiceDurationWithDiagnostics(
    { service: 'General Consultation', doctorId: 'unknown-doc-999', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [10, 12, 11] },
    { allowExperimental: true },
  ),
  missingOptionalDoctor: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [6, 7] },
    { allowExperimental: true },
  ),
  unknownDept: predictServiceDurationWithDiagnostics(
    { service: 'Oncology', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [10, 12] },
    { allowExperimental: true },
  ),
  invalidTimestamp: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: Number.NaN, recentDepartmentDurations: [6, 7] },
    { allowExperimental: true },
  ),
  insufficientSamples: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [6] },
    { allowExperimental: true },
  ),
  missingArtifact: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [6, 7] },
    { allowExperimental: true, artifactOverride: null },
  ),
  incompatibleArtifact: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [6, 7] },
    { allowExperimental: true, artifactOverride: { ...DURATION_MODEL_ARTIFACT, weights: [1, 2] } },
  ),
  zeroStdArtifact: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [6, 7] },
    {
      allowExperimental: true,
      artifactOverride: {
        ...DURATION_MODEL_ARTIFACT,
        preprocessing: { ...DURATION_MODEL_ARTIFACT.preprocessing, stds: [0, ...DURATION_MODEL_ARTIFACT.preprocessing.stds.slice(1)] },
      },
    },
  ),
  unreasonablePrediction: predictServiceDurationWithDiagnostics(
    { service: 'Pharmacy', priority: 'Normal', timestampMs: anchor, recentDepartmentDurations: [6, 7] },
    { allowExperimental: true, artifactOverride: { ...DURATION_MODEL_ARTIFACT, bias: 500 } },
  ),
}

// Concurrent requests test
const concurrentResults = await Promise.all(
  Array.from({ length: 100 }, (_, idx) =>
    Promise.resolve(
      predictServiceDurationMinutes(
        {
          service: 'General Consultation',
          doctorId: DEMO_DOCTORS[idx % 2].id,
          priority: 'Normal',
          timestampMs: anchor + idx * 60000,
          recentDepartmentDurations: [10, 12, 11],
        },
        { allowExperimental: true },
      ),
    ),
  ),
)
assert.ok(concurrentResults.every((v) => typeof v === 'number' && v >= 2 && v <= 90))

// 4. Queue Integration Tests
const seed = buildSeedState('Sudden OPD Surge', anchor)
const tok = seed.tokens.find((t) => t.id === 'OPD-205') // Waiting in General Consultation with patients ahead
const predDur = fallbackCases.validOptIn.durationMins
const estMl = estimateWaitForToken(tok, seed.tokens, seed.counters, anchor, seed.doctors, {
  durationOverrideMins: predDur,
})
const estUnreasonable = estimateWaitForToken(tok, seed.tokens, seed.counters, anchor, seed.doctors, {
  durationOverrideMins: 999,
})
const estZeroCounters = estimateWaitForToken(
  tok,
  seed.tokens,
  seed.counters.map((c) => (c.service === 'General Consultation' ? { ...c, status: 'Paused' } : c)),
  anchor,
  seed.doctors,
  { durationOverrideMins: predDur },
)

// 5. Performance benchmark
const tLoad0 = performance.now()
const meta = getDurationModelMetadata()
const tLoadMs = round3(performance.now() - tLoad0)
assert.ok(meta && !isMlDurationModelEnabledByDefault())

const tInf0 = performance.now()
for (let i = 0; i < 10000; i++) {
  predictServiceDurationMinutes(
    {
      service: 'General Consultation',
      doctorId: DEMO_DOCTORS[0].id,
      priority: 'Normal',
      timestampMs: anchor,
      recentDepartmentDurations: [10, 12, 11],
    },
    { allowExperimental: true },
  )
}
const totalInfMs = round3(performance.now() - tInf0)

console.log(
  JSON.stringify(
    {
      audit: {
        totalRaw: rawDataset.records.length,
        validCount: valid.length,
        duplicateIds,
        missingTs,
        nonPositive,
        outliers,
        trainCount: train.length,
        testCount: test.length,
        overlapCount,
      },
      evaluation: {
        baseline: {
          mae: round3(baseErrors.reduce((s, v) => s + v, 0) / baseErrors.length),
          medianAe: round3(median(sortedBase)),
          p90Ae: round3(quantile(sortedBase, 0.9)),
        },
        model: {
          mae: round3(modelErrors.reduce((s, v) => s + v, 0) / modelErrors.length),
          medianAe: round3(median(sortedMod)),
          p90Ae: round3(quantile(sortedMod, 0.9)),
        },
        perDeptSummary,
        examples,
      },
      fallbackCases,
      queueIntegration: {
        predServiceDurationMins: predDur,
        waitEstimateWithMl: { label: estMl.label, pointMins: estMl.pointMins, patientsAhead: estMl.patientsAhead, avgDuration: estMl.avgDuration },
        unreasonableOverrideFallbackAvg: estUnreasonable.avgDuration,
        zeroCountersLabel: estZeroCounters.label,
      },
      performance: {
        modelMetadataLoadMs: tLoadMs,
        tenThousandInferencesMs: totalInfMs,
        perInferenceUs: round3((totalInfMs * 1000) / 10000),
      },
    },
    null,
    2,
  ),
)
