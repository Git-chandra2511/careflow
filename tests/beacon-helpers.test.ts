import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { Token, WaitEstimate } from '../lib/careflow-types'

const require = createRequire(import.meta.url)
const {
  buildBeaconDisplayModel,
  getBeaconEventKey,
  getBeaconPhase,
  triggerBeaconVibration,
} = require('../lib/beacon-helpers.ts') as typeof import('../lib/beacon-helpers')
const { DEMO_DOCTORS } = require('../lib/careflow-engine.ts') as typeof import('../lib/careflow-engine')

const baseToken: Token = {
  id: 'OPD-501',
  code: 'CF-SECRET',
  service: 'General Consultation',
  priority: 'Normal',
  group: 'FAM-PRIVATE',
  status: 'Waiting',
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
  completedServices: ['Registration'],
  confirmedNextService: null,
  preferredDoctorId: DEMO_DOCTORS[0].id,
}

const makeWait = (patientsAhead: number): WaitEstimate => ({
  minMins: 10,
  maxMins: 20,
  pointMins: 15,
  label: '10–20 mins',
  insufficientData: false,
  patientsAhead,
  activeCounters: 1,
  avgDuration: 10,
  lastUpdated: 1_700_000_000_000,
})

test('getBeaconPhase and getBeaconEventKey match PatientView approaching and Called rules', () => {
  assert.equal(getBeaconPhase(baseToken, makeWait(5)), 'none')
  assert.equal(getBeaconEventKey(baseToken, 'none'), null)

  const approachingPhase = getBeaconPhase(baseToken, makeWait(2))
  assert.equal(approachingPhase, 'approaching')
  const key1 = getBeaconEventKey(baseToken, approachingPhase)
  const key1Duplicate = getBeaconEventKey({ ...baseToken, updated: baseToken.updated + 5000 }, approachingPhase)
  assert.equal(key1, key1Duplicate)

  const calledToken: Token = { ...baseToken, status: 'Called', counterId: 'CON-1' }
  const calledPhase = getBeaconPhase(calledToken, makeWait(0))
  assert.equal(calledPhase, 'called')
  const key2 = getBeaconEventKey(calledToken, calledPhase)
  assert.notEqual(key1, key2)
})

test('buildBeaconDisplayModel handles missing counter, completed/cancelled states, and privacy', () => {
  const approachingModel = buildBeaconDisplayModel(baseToken, makeWait(1), DEMO_DOCTORS)!
  assert.equal(approachingModel.palette, 'approaching')
  assert.equal(approachingModel.heading, 'Your turn is approaching')
  assert.equal(approachingModel.counterLabel, 'Counter assignment pending')
  assert.equal(approachingModel.hasAssignedCounter, false)
  assert.equal(approachingModel.doctorLabel, DEMO_DOCTORS[0].name)

  // Ensure private passcode and family group are never present in the placard model
  const serialized = JSON.stringify(approachingModel)
  assert.equal(serialized.includes('CF-SECRET'), false)
  assert.equal(serialized.includes('FAM-PRIVATE'), false)

  const calledModel = buildBeaconDisplayModel(
    { ...baseToken, status: 'Called', counterId: 'CON-1' },
    makeWait(0),
    DEMO_DOCTORS,
  )!
  assert.equal(calledModel.palette, 'called')
  assert.equal(calledModel.heading, 'Please proceed to your counter')
  assert.equal(calledModel.counterLabel, 'Counter CON-1')

  const completedModel = buildBeaconDisplayModel(
    { ...baseToken, status: 'Completed', counterId: 'CON-1' },
    makeWait(0),
    DEMO_DOCTORS,
  )!
  assert.equal(completedModel.palette, 'navy')
  assert.equal(completedModel.heading, 'Visit completed')
  assert.doesNotMatch(completedModel.heading, /proceed|Now Serving/i)

  const cancelledModel = buildBeaconDisplayModel(
    { ...baseToken, status: 'Cancelled' },
    makeWait(0),
    DEMO_DOCTORS,
  )!
  assert.equal(cancelledModel.palette, 'navy')
  assert.equal(cancelledModel.heading, 'Visit cancelled')
})

test('triggerBeaconVibration handles unsupported and throwing navigator.vibrate gracefully', () => {
  const origNav = globalThis.navigator
  try {
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
    })
    assert.equal(triggerBeaconVibration(), false)

    let capturedPattern: unknown = null
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        vibrate: (p: number[]) => {
          capturedPattern = p
          return true
        },
      },
      configurable: true,
    })
    assert.equal(triggerBeaconVibration(), true)
    assert.deepEqual(capturedPattern, [200, 100, 200])

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        vibrate: () => {
          throw new Error('Blocked')
        },
      },
      configurable: true,
    })
    assert.equal(triggerBeaconVibration(), false)
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      value: origNav,
      configurable: true,
    })
  }
})
