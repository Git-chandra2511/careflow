import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { Counter, Doctor, Token } from '../lib/careflow-types'

const require = createRequire(import.meta.url)
const {
  DEMO_DOCTORS,
  buildSeedState,
  estimateWaitForDoctor,
  estimateWaitForToken,
  evaluateSurgeStatus,
  getFamilySyncConflict,
  runCounterfactualSimulation,
  sortActiveQueueDisplay,
  sortServiceQueue,
} = require('../lib/careflow-engine.ts') as typeof import('../lib/careflow-engine')

const ANCHOR = 1_700_000_000_000

test('sortServiceQueue orders by priority, grace recall, and effective arrival time', () => {
  const tokens: Token[] = [
    {
      id: 'OPD-1',
      code: 'CF-0001',
      service: 'General Consultation',
      priority: 'Normal',
      group: '',
      status: 'Waiting',
      steppingOut: false,
      steppingOutAt: null,
      graceRemaining: null,
      created: ANCHOR - 30 * 60000,
      updated: ANCHOR,
      calledAt: null,
      serviceStartedAt: null,
      completedAt: null,
      counterId: null,
      familyOffsetMin: 0,
      completedServices: [],
      confirmedNextService: null,
    },
    {
      id: 'OPD-2',
      code: 'CF-0002',
      service: 'General Consultation',
      priority: 'Normal',
      group: '',
      status: 'Waiting',
      steppingOut: false,
      steppingOutAt: null,
      graceRemaining: 2,
      created: ANCHOR - 10 * 60000,
      updated: ANCHOR,
      calledAt: null,
      serviceStartedAt: null,
      completedAt: null,
      counterId: null,
      familyOffsetMin: 0,
      completedServices: [],
      confirmedNextService: null,
    },
    {
      id: 'OPD-3',
      code: 'CF-0003',
      service: 'General Consultation',
      priority: 'Staff-flagged urgent',
      group: '',
      status: 'Waiting',
      steppingOut: false,
      steppingOutAt: null,
      graceRemaining: null,
      created: ANCHOR - 5 * 60000,
      updated: ANCHOR,
      calledAt: null,
      serviceStartedAt: null,
      completedAt: null,
      counterId: null,
      familyOffsetMin: 0,
      completedServices: [],
      confirmedNextService: null,
    },
  ]

  const sorted = sortServiceQueue(tokens, 'General Consultation')
  assert.deepEqual(
    sorted.map((t) => t.id),
    ['OPD-3', 'OPD-2', 'OPD-1'],
  )
})

test('estimateWaitForToken handles Skipped tokens and Called tokens accurately', () => {
  const seed = buildSeedState('Counter Outage', ANCHOR)
  const skippedToken = seed.tokens.find((t) => t.id === 'OPD-304')!
  const skippedEst = estimateWaitForToken(skippedToken, seed.tokens, seed.counters, ANCHOR, seed.doctors)

  assert.equal(skippedEst.patientsAhead, 2)
  assert.match(skippedEst.label, /Skipped — Recall within grace \(2 slot\(s\) left\)/)

  const calledToken = seed.tokens.find((t) => t.id === 'OPD-305')!
  const calledEst = estimateWaitForToken(calledToken, seed.tokens, seed.counters, ANCHOR, seed.doctors)
  assert.equal(calledEst.minMins, 0)
  assert.equal(calledEst.label, 'Called — proceed now')
})

test('estimateWaitForToken and estimateWaitForDoctor report zero active doctors or counters', () => {
  const seed = buildSeedState('Normal Flow', ANCHOR)
  const waitingConsult = seed.tokens.find((t) => t.id === 'OPD-104')!
  const allDoctorsOff: Doctor[] = DEMO_DOCTORS.map((d) => ({ ...d, availability: 'Unavailable' }))

  const tokenEst = estimateWaitForToken(waitingConsult, seed.tokens, seed.counters, ANCHOR, allDoctorsOff)
  assert.equal(tokenEst.activeCounters, 0)
  assert.match(tokenEst.label, /No active doctor/)

  const sharedDocEst = estimateWaitForDoctor(null, 'General Consultation', seed.tokens, seed.counters, allDoctorsOff)
  assert.equal(sharedDocEst.label, 'No active doctors')

  const zeroCounters: Counter[] = seed.counters.map((c) =>
    c.service === 'General Consultation' ? { ...c, status: 'Paused' } : c,
  )
  const noCounterDocEst = estimateWaitForDoctor(
    DEMO_DOCTORS[0],
    'General Consultation',
    seed.tokens,
    zeroCounters,
    DEMO_DOCTORS,
  )
  assert.equal(noCounterDocEst.label, 'No active counters')
})

test('runCounterfactualSimulation handles late-arriving urgent tokens and projects improvement on surge', () => {
  const seed = buildSeedState('Sudden OPD Surge', ANCHOR)
  // Add an urgent token that arrived AFTER normal tokens to verify earliest-arrival baseTime
  const lateUrgent: Token = {
    id: 'OPD-299',
    code: 'CF-99Z1',
    service: 'General Consultation',
    priority: 'Staff-flagged urgent',
    group: '',
    status: 'Waiting',
    steppingOut: false,
    steppingOutAt: null,
    graceRemaining: null,
    created: ANCHOR - 1 * 60000,
    updated: ANCHOR - 1 * 60000,
    calledAt: null,
    serviceStartedAt: null,
    completedAt: null,
    counterId: null,
    familyOffsetMin: 0,
    completedServices: ['Registration'],
    confirmedNextService: null,
  }

  const sim = runCounterfactualSimulation([...seed.tokens, lateUrgent], seed.counters, {
    Registration: 1,
    'General Consultation': 2,
    Diagnostics: 2,
    Pharmacy: 2,
  })

  assert.equal(sim.feasible, true)
  assert.ok(sim.deltaAvgMins < 0, `Expected negative deltaAvgMins, got ${sim.deltaAvgMins}`)
  assert.ok(sim.candidate.throughputPerHour >= sim.baseline.throughputPerHour)

  const infeasible = runCounterfactualSimulation(seed.tokens, seed.counters, {
    Registration: 1,
    'General Consultation': 0,
    Diagnostics: 2,
    Pharmacy: 2,
  })
  assert.equal(infeasible.feasible, false)
})

test('getFamilySyncConflict, evaluateSurgeStatus, and sortActiveQueueDisplay work deterministically', () => {
  const seed = buildSeedState('Sudden OPD Surge', ANCHOR)
  const surge = evaluateSurgeStatus(seed.tokens, seed.counters)
  assert.equal(surge.isSurge, true)
  assert.ok(surge.affectedServices.includes('General Consultation'))

  const display = sortActiveQueueDisplay(seed.tokens, 'General Consultation')
  assert.equal(display[0].status, 'In Service')

  const normalSeed = buildSeedState('Normal Flow', ANCHOR)
  const famToken = normalSeed.tokens.find((t) => t.id === 'OPD-106')!
  const otherFam = normalSeed.tokens.find((t) => t.id === 'OPD-109')!
  assert.equal(getFamilySyncConflict(famToken, normalSeed.tokens, ANCHOR), null)

  const calledFamTokens = normalSeed.tokens.map((t) =>
    t.id === otherFam.id ? { ...t, status: 'Called' as const, calledAt: ANCHOR - 2 * 60000 } : t,
  )
  const conflict = getFamilySyncConflict(famToken, calledFamTokens, ANCHOR)
  assert.equal(conflict?.id, 'OPD-109')
})
