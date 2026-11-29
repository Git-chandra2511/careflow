import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { Token } from '../lib/careflow-types'
import type { FaceEnrolment } from '../lib/face-kiosk'

const require = createRequire(import.meta.url)
const {
  DEFAULT_FACE_MATCH_CONFIG,
  describeCameraError,
  euclideanDistance,
  evaluateFaceMatch,
  generateRandomPatientCode,
  isValidEmbedding,
  removeEnrolmentBySubjectKey,
  validateProfileInputs,
} = require('../lib/face-kiosk.ts') as typeof import('../lib/face-kiosk')

const makeVec = (base: number, deltaIdx?: number, deltaVal = 0): number[] => {
  const arr = new Array<number>(128).fill(base)
  if (typeof deltaIdx === 'number') arr[deltaIdx] += deltaVal
  return arr
}

const makeToken = (id: string, status: Token['status'] = 'Waiting'): Token => ({
  id,
  code: `CF-${id}`,
  service: 'General Consultation',
  priority: 'Normal',
  group: '',
  status,
  steppingOut: false,
  steppingOutAt: null,
  graceRemaining: null,
  created: 1_700_000_000_000,
  updated: 1_700_000_000_000,
  calledAt: null,
  serviceStartedAt: null,
  completedAt: null,
  counterId: null,
  familyOffsetMin: 0,
  completedServices: [],
  confirmedNextService: null,
})

test('evaluateFaceMatch matches returning face, rejects unknown face, and rejects ambiguous top-2', () => {
  const roster: FaceEnrolment[] = [
    {
      subjectKey: 'subj-1',
      tokenId: 'SYN-110',
      department: 'General Consultation',
      embedding: makeVec(0.1, 0, 0.0),
      createdAt: 1_700_000_000_000,
    },
    {
      subjectKey: 'subj-2',
      tokenId: 'SYN-111',
      department: 'Pharmacy',
      embedding: makeVec(0.5, 0, 0.0),
      createdAt: 1_700_000_001_000,
    },
  ]
  const tokens: Token[] = [makeToken('SYN-110', 'Waiting'), makeToken('SYN-111', 'Waiting')]

  // Confident match (slightly shifted embedding simulating glasses/lighting variation)
  const returningProbe = makeVec(0.1, 0, 0.12)
  const hit = evaluateFaceMatch(returningProbe, roster, tokens, DEFAULT_FACE_MATCH_CONFIG)
  assert.equal(hit.status, 'matched')
  if (hit.status === 'matched') {
    assert.equal(hit.match.tokenId, 'SYN-110')
    assert.ok(hit.distance <= DEFAULT_FACE_MATCH_CONFIG.maxDistanceThreshold)
  }

  // Unknown face far from all enrolments -> rejected
  const unknownProbe = makeVec(-0.5)
  const miss = evaluateFaceMatch(unknownProbe, roster, tokens, DEFAULT_FACE_MATCH_CONFIG)
  assert.equal(miss.status, 'no_match')

  // Ambiguous match: two roster entries too close to probe (margin < 0.08)
  const closeRoster: FaceEnrolment[] = [
    { subjectKey: 'a', tokenId: 'SYN-110', department: 'General Consultation', embedding: makeVec(0.1, 0, 0.0), createdAt: 1 },
    { subjectKey: 'b', tokenId: 'SYN-111', department: 'Pharmacy', embedding: makeVec(0.1, 0, 0.04), createdAt: 2 },
  ]
  const ambigProbe = makeVec(0.1, 0, 0.01)
  const ambig = evaluateFaceMatch(ambigProbe, closeRoster, tokens, DEFAULT_FACE_MATCH_CONFIG)
  assert.equal(ambig.status, 'ambiguous')
})

test('evaluateFaceMatch excludes completed/cancelled tokens and validates embedding shape', () => {
  const roster: FaceEnrolment[] = [
    {
      subjectKey: 'subj-done',
      tokenId: 'SYN-120',
      department: 'General Consultation',
      embedding: makeVec(0.2),
      createdAt: 1,
    },
  ]
  const completedTokens = [makeToken('SYN-120', 'Completed')]
  const res = evaluateFaceMatch(makeVec(0.2), roster, completedTokens)
  assert.equal(res.status, 'no_match')

  assert.equal(isValidEmbedding([1, 2, 3]), false)
  assert.equal(evaluateFaceMatch([Number.NaN], roster, completedTokens).status, 'invalid_embedding')
  assert.equal(euclideanDistance([0, 0], [3, 4]), 5)

  const afterDelete = removeEnrolmentBySubjectKey(roster, 'subj-done')
  assert.equal(afterDelete.length, 0)
})

test('describeCameraError distinguishes secure context, mediaDevices, and all getUserMedia error types', () => {
  const insecure = describeCameraError(null, { isSecureContext: false, hasMediaDevices: false })
  assert.equal(insecure.code, 'insecure_context')
  assert.match(insecure.userMessage, /HTTPS or localhost/)

  const noApi = describeCameraError(null, { isSecureContext: true, hasMediaDevices: false })
  assert.equal(noApi.code, 'media_devices_unavailable')

  const denied = describeCameraError({ name: 'NotAllowedError', message: 'Permission denied' }, { isSecureContext: true, hasMediaDevices: true })
  assert.equal(denied.code, 'NotAllowedError')
  assert.match(denied.userMessage, /permission was denied/i)

  const notFound = describeCameraError({ name: 'NotFoundError', message: 'Requested device not found' }, { isSecureContext: true, hasMediaDevices: true })
  assert.equal(notFound.code, 'NotFoundError')
  assert.match(notFound.userMessage, /No camera device/i)

  const inUse = describeCameraError({ name: 'NotReadableError', message: 'Could not start video source' }, { isSecureContext: true, hasMediaDevices: true })
  assert.equal(inUse.code, 'NotReadableError')
  assert.match(inUse.userMessage, /in use by another application/i)

  const overconstrained = describeCameraError({ name: 'OverconstrainedError', message: 'Constraint failed' }, { isSecureContext: true, hasMediaDevices: true })
  assert.equal(overconstrained.code, 'OverconstrainedError')
  assert.match(overconstrained.userMessage, /constraints/i)
})

test('validateProfileInputs and generateRandomPatientCode enforce profile validation and random IDs', () => {
  const valid = validateProfileInputs('  Aarav   Demo  ', '1995-04-12', '2026-11-29')
  assert.equal(valid.ok, true)
  if (valid.ok) {
    assert.equal(valid.cleanName, 'Aarav Demo')
    assert.equal(valid.cleanDob, '1995-04-12')
  }

  const emptyName = validateProfileInputs(' ', '1995-04-12', '2026-11-29')
  assert.equal(emptyName.ok, false)

  const futureDob = validateProfileInputs('Aarav Demo', '2027-01-01', '2026-11-29')
  assert.equal(futureDob.ok, false)

  const badDob = validateProfileInputs('Aarav Demo', '12-04-1995', '2026-11-29')
  assert.equal(badDob.ok, false)

  const code1 = generateRandomPatientCode()
  const code2 = generateRandomPatientCode()
  assert.match(code1, /^PT-[A-Z0-9]{6}$/)
  assert.match(code2, /^PT-[A-Z0-9]{6}$/)
  assert.notEqual(code1, code2)
})
