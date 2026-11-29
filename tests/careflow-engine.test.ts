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

test('estimateWaitForToken models time until service starts for idle, busy, multi-counter, zero-capacity, and doctor queues', () => {
  // 1. Idle counters + 0 ahead -> ~0 wait and range contains pointMins
  const seed = buildSeedState('Sudden OPD Surge', ANCHOR)
  const pharmacyFirst = seed.tokens.find((t) => t.id === 'OPD-209')!
  const idleEst = estimateWaitForToken(pharmacyFirst, seed.tokens, seed.counters, ANCHOR, seed.doctors)
  assert.equal(idleEst.patientsAhead, 0)
  assert.equal(idleEst.pointMins, 0)
  assert.ok(idleEst.minMins <= idleEst.pointMins && idleEst.pointMins <= idleEst.maxMins)
  assert.match(idleEst.label, /0–5 mins \(est\.\)/)

  // 2. Busy counter + 0 ahead -> waits remaining ongoing service (CON-1 started 4m ago, avg=13m -> ~9m remaining)
  const consultFirst = seed.tokens.find((t) => t.id === 'OPD-203')!
  const busyEst = estimateWaitForToken(consultFirst, seed.tokens, seed.counters, ANCHOR, seed.doctors)
  assert.equal(busyEst.patientsAhead, 0)
  assert.equal(busyEst.pointMins, 9)
  assert.ok(busyEst.minMins <= busyEst.pointMins && busyEst.pointMins <= busyEst.maxMins)

  // 3. Multiple counters + multiple patients ahead -> no single-patient division, range contains pointMins
  const consultFourth = seed.tokens.find((t) => t.id === 'OPD-206')!
  const twoActiveCounters = seed.counters.map((c) =>
    c.id === 'CON-2' ? { ...c, status: 'Active' as const } : c,
  )
  const multiEst = estimateWaitForToken(consultFourth, seed.tokens, twoActiveCounters, ANCHOR, seed.doctors)
  assert.ok(multiEst.patientsAhead > 0)
  assert.ok(multiEst.minMins <= multiEst.pointMins && multiEst.pointMins <= multiEst.maxMins)

  // 4. Zero capacity -> explicit no active counter notice
  const zeroCounters = seed.counters.map((c) =>
    c.service === 'Pharmacy' ? { ...c, status: 'Unavailable' as const } : c,
  )
  const zeroEst = estimateWaitForToken(pharmacyFirst, seed.tokens, zeroCounters, ANCHOR, seed.doctors)
  assert.equal(zeroEst.activeCounters, 0)
  assert.match(zeroEst.label, /No active counter/)

  // 5. Doctor-specific queue -> uses doctor's assigned counter (CON-2 unavailable -> 0 eligible counters)
  const docPrefToken: Token = {
    ...consultFirst,
    preferredDoctorId: DEMO_DOCTORS[1].id, // CON-2 is Unavailable in Sudden OPD Surge
  }
  const docUnavailableCounterEst = estimateWaitForToken(
    docPrefToken,
    seed.tokens,
    seed.counters,
    ANCHOR,
    seed.doctors,
  )
  assert.equal(docUnavailableCounterEst.activeCounters, 0)
  assert.match(docUnavailableCounterEst.label, /No active counter/)
})

test('whole-queue simulation handles unequal doctor workloads, mixed shared patients, and ongoing overruns', () => {
  const counters: Counter[] = [
    { id: 'CON-1', name: 'Consult 1', service: 'General Consultation', status: 'Active', currentTokenId: null, completedDurations: [10, 10] },
    { id: 'CON-2', name: 'Consult 2', service: 'General Consultation', status: 'Active', currentTokenId: null, completedDurations: [10, 10] },
  ]
  const makeWaitTok = (id: string, offsetMin: number, preferredDoctorId?: string | null): Token => ({
    id,
    code: `CF-${id}`,
    service: 'General Consultation',
    priority: 'Normal',
    group: '',
    status: 'Waiting',
    steppingOut: false,
    steppingOutAt: null,
    graceRemaining: null,
    created: ANCHOR - (30 - offsetMin) * 60000,
    updated: ANCHOR,
    calledAt: null,
    serviceStartedAt: null,
    completedAt: null,
    counterId: null,
    familyOffsetMin: 0,
    completedServices: [],
    confirmedNextService: null,
    preferredDoctorId: preferredDoctorId ?? null,
  })

  // Doctor 1 has 3 direct patients; Doctor 2 is completely free
  const tokens: Token[] = [
    makeWaitTok('OPD-A1', 1, DEMO_DOCTORS[0].id),
    makeWaitTok('OPD-A2', 2, DEMO_DOCTORS[0].id),
    makeWaitTok('OPD-A3', 3, DEMO_DOCTORS[0].id),
    makeWaitTok('OPD-S1', 4, null), // Shared patient behind 3 Doctor-1 patients
    makeWaitTok('OPD-A4', 5, DEMO_DOCTORS[0].id),
  ]

  // Shared patient OPD-S1 gets Doctor 2 immediately (0m wait, no fractional splitting)
  const sharedEst = estimateWaitForToken(tokens[3], tokens, counters, ANCHOR, DEMO_DOCTORS)
  assert.equal(sharedEst.pointMins, 0)
  assert.equal(sharedEst.patientsAhead, 3)
  assert.match(sharedEst.label, /0–5 mins \(est\.\)/)

  // Direct Doctor-1 patient OPD-A4 waits behind all 3 Doctor-1 patients (30m)
  const doc1Est = estimateWaitForToken(tokens[4], tokens, counters, ANCHOR, DEMO_DOCTORS)
  assert.equal(doc1Est.pointMins, 30)
  assert.equal(doc1Est.patientsAhead, 3)
  assert.ok(doc1Est.minMins <= doc1Est.pointMins && doc1Est.pointMins <= doc1Est.maxMins)

  // estimateWaitForDoctor matches unequal workload
  const doc1Choice = estimateWaitForDoctor(DEMO_DOCTORS[0], 'General Consultation', tokens, counters, DEMO_DOCTORS)
  const doc2Choice = estimateWaitForDoctor(DEMO_DOCTORS[1], 'General Consultation', tokens, counters, DEMO_DOCTORS)
  assert.match(doc1Choice.label, /30–50 mins|30–40 mins/)
  assert.match(doc2Choice.label, /5–15 mins|5–10 mins|10–15 mins/) // OPD-S1 took 10m slot on CON-2

  // Overrun consultation: ongoing service started 18m ago (exceeding 10m avgDuration)
  const overrunCounters: Counter[] = [
    { id: 'CON-1', name: 'Consult 1', service: 'General Consultation', status: 'Active', currentTokenId: 'OPD-IN', completedDurations: [10, 10] },
  ]
  const overrunTokens: Token[] = [
    {
      ...makeWaitTok('OPD-IN', 0, DEMO_DOCTORS[0].id),
      status: 'In Service',
      serviceStartedAt: ANCHOR - 18 * 60000,
      counterId: 'CON-1',
    },
    makeWaitTok('OPD-NEXT', 1, DEMO_DOCTORS[0].id),
  ]
  const overrunEst = estimateWaitForToken(overrunTokens[1], overrunTokens, overrunCounters, ANCHOR, DEMO_DOCTORS)
  assert.ok(overrunEst.pointMins >= 5, `Expected >= 5m overrun buffer, got ${overrunEst.pointMins}`)
  assert.match(overrunEst.label, /ongoing overrun/)
  assert.ok(overrunEst.minMins <= overrunEst.pointMins && overrunEst.pointMins <= overrunEst.maxMins)
})
