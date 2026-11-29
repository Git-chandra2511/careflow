import type { ServicePoint, Token } from './careflow-types'

export interface FaceEnrolment {
  subjectKey: string
  patientProfileId?: string
  patientCode?: string
  tokenId: string
  department: ServicePoint
  embedding: number[]
  createdAt: number
}

const PATIENT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/**
 * Generates a random Patient ID (e.g. PT-8K4M2Q) never derived from name, DOB, or face embedding.
 */
export function generateRandomPatientCode(): string {
  const bytes = new Uint8Array(6)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let suffix = ''
  for (let i = 0; i < 6; i++) {
    suffix += PATIENT_CODE_ALPHABET[bytes[i] % PATIENT_CODE_ALPHABET.length]
  }
  return `PT-${suffix}`
}

export function validateProfileInputs(
  fullName: string,
  dateOfBirth: string,
  todayIso = new Date().toISOString().slice(0, 10),
): { ok: true; cleanName: string; cleanDob: string } | { ok: false; error: string } {
  const cleanName = fullName.trim().replace(/\s+/g, ' ')
  if (cleanName.length < 2 || cleanName.length > 80) {
    return { ok: false, error: 'Please enter a fictional full name (2–80 characters).' }
  }
  const cleanDob = dateOfBirth.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDob)) {
    return { ok: false, error: 'Please enter a valid date of birth (YYYY-MM-DD).' }
  }
  const parsed = Date.parse(`${cleanDob}T00:00:00Z`)
  const todayParsed = Date.parse(`${todayIso}T00:00:00Z`)
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return { ok: false, error: 'Invalid date of birth.' }
  }
  if (parsed > todayParsed) {
    return { ok: false, error: 'Date of birth cannot be in the future.' }
  }
  return { ok: true, cleanName, cleanDob }
}

export interface FaceMatchConfig {
  /** Maximum Euclidean distance on 128-D descriptors to accept a match (lower = stricter). */
  maxDistanceThreshold: number
  /** Minimum gap required between top-1 and top-2 distances to avoid ambiguous matches. */
  minAmbiguityMargin: number
}

export const DEFAULT_FACE_MATCH_CONFIG: FaceMatchConfig = {
  maxDistanceThreshold: 0.5,
  minAmbiguityMargin: 0.08,
}

export type FaceMatchOutcome =
  | { status: 'matched'; match: FaceEnrolment; distance: number }
  | { status: 'ambiguous'; bestDistance: number; secondDistance: number }
  | { status: 'no_match'; bestDistance: number | null }
  | { status: 'invalid_embedding' }

export const ACTIVE_KIOSK_STATUSES = new Set(['Registered', 'Waiting', 'Called', 'In Service', 'Skipped'])

export function isValidEmbedding(vec: unknown): vec is number[] {
  return (
    Array.isArray(vec) &&
    vec.length === 128 &&
    vec.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

export function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    sum += d * d
  }
  return Math.sqrt(sum)
}

/**
 * Compares a captured 128-D face embedding against the temporary in-memory demo roster.
 * Never forces a match; rejects both above-threshold distances and ambiguous top-2 candidates.
 * Note: Euclidean distance is a similarity metric, NOT a probability of identity.
 */
export function evaluateFaceMatch(
  probeEmbedding: unknown,
  roster: FaceEnrolment[],
  tokens: Token[],
  config: FaceMatchConfig = DEFAULT_FACE_MATCH_CONFIG,
): FaceMatchOutcome {
  if (!isValidEmbedding(probeEmbedding)) {
    return { status: 'invalid_embedding' }
  }

  const activeTokenIds = new Set(
    tokens.filter((t) => ACTIVE_KIOSK_STATUSES.has(t.status)).map((t) => t.id),
  )

  const scored = roster
    .filter((entry) => activeTokenIds.has(entry.tokenId) && isValidEmbedding(entry.embedding))
    .map((entry) => ({
      entry,
      distance: euclideanDistance(probeEmbedding, entry.embedding),
    }))
    .sort((a, b) => a.distance - b.distance)

  if (scored.length === 0) {
    return { status: 'no_match', bestDistance: null }
  }

  const best = scored[0]
  if (best.distance > config.maxDistanceThreshold) {
    return { status: 'no_match', bestDistance: Math.round(best.distance * 1000) / 1000 }
  }

  const second = scored[1]
  if (second && second.distance - best.distance < config.minAmbiguityMargin) {
    return {
      status: 'ambiguous',
      bestDistance: Math.round(best.distance * 1000) / 1000,
      secondDistance: Math.round(second.distance * 1000) / 1000,
    }
  }

  return {
    status: 'matched',
    match: best.entry,
    distance: Math.round(best.distance * 1000) / 1000,
  }
}

export function removeEnrolmentBySubjectKey(
  roster: FaceEnrolment[],
  subjectKey: string,
): FaceEnrolment[] {
  return roster.filter((entry) => entry.subjectKey !== subjectKey)
}

export interface CameraErrorInfo {
  code:
    | 'insecure_context'
    | 'media_devices_unavailable'
    | 'NotAllowedError'
    | 'NotFoundError'
    | 'NotReadableError'
    | 'OverconstrainedError'
    | 'UnknownError'
  logName: string
  logMessage: string
  userMessage: string
}

export function describeCameraError(
  err: unknown,
  context: { isSecureContext: boolean; hasMediaDevices: boolean },
): CameraErrorInfo {
  if (!context.isSecureContext) {
    return {
      code: 'insecure_context',
      logName: 'SecurityError',
      logMessage: 'window.isSecureContext is false',
      userMessage:
        'Camera access requires HTTPS or localhost (current connection is not a secure context). Open the HTTPS link or use non-face registration.',
    }
  }
  if (!context.hasMediaDevices) {
    return {
      code: 'media_devices_unavailable',
      logName: 'NotSupportedError',
      logMessage: 'navigator.mediaDevices.getUserMedia is unavailable',
      userMessage:
        'Camera API (navigator.mediaDevices) is unavailable in this browser. Please use non-face registration.',
    }
  }

  const name =
    err && typeof err === 'object' && 'name' in err && typeof err.name === 'string'
      ? err.name
      : 'Error'
  const message =
    err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
      ? err.message
      : 'Unknown camera error'

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      code: 'NotAllowedError',
      logName: name,
      logMessage: message,
      userMessage:
        'Camera permission was denied or blocked by browser security settings. Allow camera access and retry, or use non-face registration.',
    }
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'NotFoundError',
      logName: name,
      logMessage: message,
      userMessage:
        'No camera device was found on this device. Connect a camera or use non-face registration.',
    }
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'NotReadableError',
      logName: name,
      logMessage: message,
      userMessage:
        'Camera is currently unavailable or in use by another application. Close other camera apps and retry, or use non-face registration.',
    }
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'OverconstrainedError',
      logName: name,
      logMessage: message,
      userMessage:
        'This device camera does not support the requested video constraints. Retry or use non-face registration.',
    }
  }

  return {
    code: 'UnknownError',
    logName: name,
    logMessage: message,
    userMessage: `Could not start camera (${name}). Please retry or use non-face registration.`,
  }
}
