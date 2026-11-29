import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { ServicePoint } from '../lib/careflow-types'

const require = createRequire(import.meta.url)
const {
  getDurationModelMetadata,
  isMlDurationModelEnabledByDefault,
  predictServiceDurationMinutes,
} = require('../lib/ml/duration-predictor.ts') as typeof import('../lib/ml/duration-predictor')
const {
  DEMO_DOCTORS,
  buildSeedState,
  estimateWaitForToken,
} = require('../lib/careflow-engine.ts') as typeof import('../lib/careflow-engine')

const ANCHOR = Date.UTC(2026, 10, 15, 6, 0, 0) // 11:30 IST

test('duration model artifact is labelled synthetic and disabled by default', () => {
  const meta = getDurationModelMetadata()
  assert.ok(meta)
  assert.equal(meta.isSyntheticExperiment, true)
  assert.equal(meta.enabledByDefault, false)
  assert.equal(isMlDurationModelEnabledByDefault(), false)
  assert.equal(meta.evaluation.datasetType, 'synthetic_experiment')
  assert.equal(meta.evaluation.splitStrategy, 'chronological_75_25')
  assert.ok(meta.evaluation.modelMaeMins < meta.evaluation.baselineMaeMins)
})

test('predictServiceDurationMinutes returns null by default, predicts when opted in, and falls back on unsupported inputs', () => {
  // Disabled by default -> safe null fallback
  const defaultPred = predictServiceDurationMinutes({
    service: 'General Consultation',
    doctorId: DEMO_DOCTORS[0].id,
    priority: 'Normal',
    timestampMs: ANCHOR,
    recentDepartmentDurations: [10, 12, 11],
  })
  assert.equal(defaultPred, null)

  // Explicit opt-in -> valid clamped prediction
  const optInPred = predictServiceDurationMinutes(
    {
      service: 'General Consultation',
      doctorId: DEMO_DOCTORS[0].id,
      priority: 'Staff-flagged urgent',
      timestampMs: ANCHOR,
      recentDepartmentDurations: [10, 12, 11],
    },
    { allowExperimental: true },
  )
  assert.ok(optInPred !== null && optInPred >= 2 && optInPred <= 90)

  // Unsupported department -> null fallback
  const badDept = predictServiceDurationMinutes(
    {
      service: 'Radiology' as unknown as ServicePoint,
      doctorId: null,
      priority: 'Normal',
      timestampMs: ANCHOR,
      recentDepartmentDurations: [10, 12],
    },
    { allowExperimental: true },
  )
  assert.equal(badDept, null)

  // Insufficient samples (< 2) -> null fallback
  const tooFewSamples = predictServiceDurationMinutes(
    {
      service: 'Registration',
      doctorId: null,
      priority: 'Normal',
      timestampMs: ANCHOR,
      recentDepartmentDurations: [5],
    },
    { allowExperimental: true },
  )
  assert.equal(tooFewSamples, null)
})

test('estimateWaitForToken preserves baseline by default and uses durationOverrideMins when provided', () => {
  const seed = buildSeedState('Sudden OPD Surge', ANCHOR)
  const tok = seed.tokens.find((t) => t.id === 'OPD-203')!

  const baselineWait = estimateWaitForToken(tok, seed.tokens, seed.counters, ANCHOR, seed.doctors)
  const mlDur = predictServiceDurationMinutes(
    {
      service: tok.service,
      doctorId: tok.assignedDoctorId ?? tok.preferredDoctorId ?? null,
      priority: tok.priority,
      timestampMs: ANCHOR,
      recentDepartmentDurations: [12, 14, 11, 13, 15],
    },
    { allowExperimental: true },
  )
  const mlWait = estimateWaitForToken(tok, seed.tokens, seed.counters, ANCHOR, seed.doctors, {
    durationOverrideMins: mlDur,
  })

  assert.equal(baselineWait.patientsAhead, mlWait.patientsAhead)
  assert.equal(baselineWait.activeCounters, mlWait.activeCounters)
  assert.equal(mlWait.avgDuration, mlDur)
})
