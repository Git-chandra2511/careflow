import type { PriorityTier, ServicePoint } from '../careflow-types'

export interface DurationModelArtifact {
  modelVersion: string
  algorithm: string
  isSyntheticExperiment: boolean
  realHospitalRecordsObserved: number
  enabledByDefault: boolean
  improvedOnSyntheticHeldOut: boolean
  features: string[]
  departments: string[]
  doctors: string[]
  preprocessing: {
    means: number[]
    stds: number[]
  }
  weights: number[]
  bias: number
  clampRangeMins: [number, number]
  evaluation: {
    datasetType: string
    splitStrategy: string
    totalRawRecords: number
    validRecords: number
    trainCount: number
    testCount: number
    baselineMaeMins: number
    modelMaeMins: number
    baselineRmseMins: number
    modelRmseMins: number
  }
}

export interface DurationPredictionInput {
  service: ServicePoint
  doctorId?: string | null
  priority: PriorityTier
  timestampMs: number
  recentDepartmentDurations: number[]
}

// BEGIN_MODEL_ARTIFACT
export const DURATION_MODEL_ARTIFACT: DurationModelArtifact = {
  "modelVersion": "ridge-v1-synthetic-exp",
  "algorithm": "RidgeRegression(lambda=1.0)",
  "isSyntheticExperiment": true,
  "realHospitalRecordsObserved": 2,
  "enabledByDefault": false,
  "improvedOnSyntheticHeldOut": true,
  "features": [
    "dept_registration",
    "dept_general_consultation",
    "dept_diagnostics",
    "dept_pharmacy",
    "doc_divyanshi_sharma",
    "doc_vikram_rao",
    "doc_meera_sen",
    "priority_senior_assisted",
    "priority_staff_urgent",
    "time_sin_hour",
    "time_cos_hour",
    "recent_dept_rolling_avg"
  ],
  "departments": [
    "Registration",
    "General Consultation",
    "Diagnostics",
    "Pharmacy"
  ],
  "doctors": [
    "10000000-0000-0000-0000-000000000101",
    "10000000-0000-0000-0000-000000000102",
    "10000000-0000-0000-0000-000000000103"
  ],
  "preprocessing": {
    "means": [
      0.266667,
      0.272222,
      0.233333,
      0.227778,
      0.1,
      0.072222,
      0.1,
      0.194444,
      0.105556,
      0.6775,
      -0.250415,
      10.718041
    ],
    "stds": [
      0.442217,
      0.445104,
      0.422953,
      0.419398,
      0.3,
      0.258856,
      0.3,
      0.395772,
      0.307268,
      0.33432,
      0.605406,
      4.047653
    ]
  },
  "weights": [
    -1.880397,
    0.667071,
    2.222393,
    -0.966479,
    0.140091,
    0.668226,
    0.273049,
    0.74346,
    0.614267,
    0.8551,
    -0.447978,
    0.215541
  ],
  "bias": 10.653889,
  "clampRangeMins": [
    2,
    90
  ],
  "evaluation": {
    "datasetType": "synthetic_experiment",
    "splitStrategy": "chronological_75_25",
    "totalRawRecords": 246,
    "validRecords": 240,
    "trainCount": 180,
    "testCount": 60,
    "baselineMaeMins": 1.399,
    "modelMaeMins": 1.224,
    "baselineRmseMins": 1.814,
    "modelRmseMins": 1.441
  }
}
// END_MODEL_ARTIFACT

export interface DurationPredictionResult {
  durationMins: number | null
  usedModel: boolean
  reason: string
}

const VALID_PRIORITIES: PriorityTier[] = ['Normal', 'Senior / Assisted', 'Staff-flagged urgent']

export function validateDurationModelArtifact(raw: unknown): DurationModelArtifact | null {
  const artifact = raw as Partial<DurationModelArtifact> | null
  if (
    !artifact ||
    !Array.isArray(artifact.weights) ||
    !Array.isArray(artifact.departments) ||
    !Array.isArray(artifact.doctors) ||
    !Array.isArray(artifact.preprocessing?.means) ||
    !Array.isArray(artifact.preprocessing?.stds) ||
    !Array.isArray(artifact.clampRangeMins) ||
    artifact.clampRangeMins.length !== 2 ||
    artifact.weights.length !== 12 ||
    artifact.preprocessing.means.length !== 12 ||
    artifact.preprocessing.stds.length !== 12 ||
    typeof artifact.bias !== 'number' ||
    !Number.isFinite(artifact.bias) ||
    artifact.weights.some((w) => typeof w !== 'number' || !Number.isFinite(w)) ||
    artifact.preprocessing.means.some((m) => typeof m !== 'number' || !Number.isFinite(m)) ||
    artifact.preprocessing.stds.some((s) => typeof s !== 'number' || !Number.isFinite(s) || s === 0)
  ) {
    return null
  }
  return artifact as DurationModelArtifact
}

export function getDurationModelMetadata(): DurationModelArtifact | null {
  return validateDurationModelArtifact(DURATION_MODEL_ARTIFACT)
}

export function isMlDurationModelEnabledByDefault(): boolean {
  const artifact = getDurationModelMetadata()
  return Boolean(artifact && artifact.enabledByDefault && artifact.improvedOnSyntheticHeldOut)
}

/**
 * Predicts expected service duration in minutes with explicit fallback diagnostics.
 */
export function predictServiceDurationWithDiagnostics(
  input: DurationPredictionInput,
  options?: { allowExperimental?: boolean; artifactOverride?: unknown },
): DurationPredictionResult {
  const rawArtifact =
    options && 'artifactOverride' in options ? options.artifactOverride : DURATION_MODEL_ARTIFACT
  const artifact = validateDurationModelArtifact(rawArtifact)
  if (!artifact) {
    return { durationMins: null, usedModel: false, reason: 'model_artifact_missing_or_incompatible' }
  }

  const allowExperimental = options?.allowExperimental ?? false
  if (!artifact.enabledByDefault && !allowExperimental) {
    return { durationMins: null, usedModel: false, reason: 'model_disabled_by_default_synthetic_only' }
  }

  if (!input || typeof input !== 'object') {
    return { durationMins: null, usedModel: false, reason: 'invalid_input_object' }
  }
  if (!artifact.departments.includes(input.service)) {
    return { durationMins: null, usedModel: false, reason: 'unsupported_department' }
  }
  if (!VALID_PRIORITIES.includes(input.priority)) {
    return { durationMins: null, usedModel: false, reason: 'unsupported_priority' }
  }
  if (!Number.isFinite(input.timestampMs)) {
    return { durationMins: null, usedModel: false, reason: 'invalid_timestamp' }
  }
  if (!Array.isArray(input.recentDepartmentDurations)) {
    return { durationMins: null, usedModel: false, reason: 'invalid_recent_durations' }
  }

  const validSamples = input.recentDepartmentDurations.filter((d) => Number.isFinite(d) && d > 0)
  if (validSamples.length < 2) {
    return { durationMins: null, usedModel: false, reason: 'insufficient_recent_samples' }
  }

  const recentSlice = validSamples.slice(-12)
  const rollingAvg = recentSlice.reduce((s, v) => s + v, 0) / recentSlice.length

  const d = new Date(input.timestampMs)
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60
  const angle = (2 * Math.PI * hour) / 24

  const rawFeatures = [
    input.service === 'Registration' ? 1 : 0,
    input.service === 'General Consultation' ? 1 : 0,
    input.service === 'Diagnostics' ? 1 : 0,
    input.service === 'Pharmacy' ? 1 : 0,
    input.doctorId === artifact.doctors[0] ? 1 : 0,
    input.doctorId === artifact.doctors[1] ? 1 : 0,
    input.doctorId === artifact.doctors[2] ? 1 : 0,
    input.priority === 'Senior / Assisted' ? 1 : 0,
    input.priority === 'Staff-flagged urgent' ? 1 : 0,
    Math.sin(angle),
    Math.cos(angle),
    rollingAvg,
  ]

  let yHat = artifact.bias
  for (let i = 0; i < rawFeatures.length; i++) {
    const std = artifact.preprocessing.stds[i]
    if (!Number.isFinite(std) || std === 0) {
      return { durationMins: null, usedModel: false, reason: 'invalid_preprocessing_std' }
    }
    const z = (rawFeatures[i] - artifact.preprocessing.means[i]) / std
    yHat += z * artifact.weights[i]
  }

  if (!Number.isFinite(yHat) || yHat <= 0 || yHat > 180) {
    return { durationMins: null, usedModel: false, reason: 'unreasonable_or_nonfinite_prediction' }
  }

  const [minClamp, maxClamp] = artifact.clampRangeMins
  const clamped = Math.min(maxClamp, Math.max(minClamp, yHat))
  return {
    durationMins: Math.round(clamped * 10) / 10,
    usedModel: true,
    reason: 'ok',
  }
}

/**
 * Predicts expected service duration in minutes using pre-service operational features.
 * Returns null so the caller falls back safely to the rolling-duration baseline.
 */
export function predictServiceDurationMinutes(
  input: DurationPredictionInput,
  options?: { allowExperimental?: boolean; artifactOverride?: unknown },
): number | null {
  return predictServiceDurationWithDiagnostics(input, options).durationMins
}
