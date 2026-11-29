import type {
  AuditEntry,
  CareFlowState,
  Counter,
  CounterStatus,
  Doctor,
  PriorityTier,
  SeedName,
  ServicePoint,
  SimMetrics,
  SimulationResult,
  Token,
  TokenStatus,
  WaitEstimate,
} from './careflow-types'

export const SERVICES: ServicePoint[] = [
  'Registration',
  'General Consultation',
  'Diagnostics',
  'Pharmacy',
]

export const CONSULTATION_SERVICES: ServicePoint[] = ['General Consultation']

export function isConsultationService(service: ServicePoint): boolean {
  return CONSULTATION_SERVICES.includes(service)
}

export const PRIORITY_WEIGHT: Record<PriorityTier, number> = {
  'Staff-flagged urgent': 3,
  'Senior / Assisted': 2,
  Normal: 1,
}

export const ACTIVE_QUEUE_STATUSES: TokenStatus[] = ['Registered', 'Waiting']

export const VALID_TRANSITIONS: Record<TokenStatus, TokenStatus[]> = {
  Registered: ['Waiting', 'Called', 'Cancelled'],
  Waiting: ['Called', 'Skipped', 'Cancelled'],
  Called: ['In Service', 'Skipped', 'No-Show', 'Cancelled'],
  'In Service': ['Completed', 'Cancelled'],
  Skipped: ['Waiting', 'No-Show', 'Cancelled'],
  Completed: [],
  'No-Show': [],
  Cancelled: [],
}

export function isValidTransition(from: TokenStatus, to: TokenStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false
}

export function formatTimeLabel(ts: number): string {
  const d = new Date(ts)
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
}

export function timeAgoLabel(ts: number, now = Date.now()): string {
  const diffMins = Math.max(0, Math.floor((now - ts) / 60000))
  if (diffMins < 1) return 'just now'
  return `${diffMins}m ago`
}

/**
 * Deterministic ordering within a service queue:
 * 1. Priority tier (Staff-flagged urgent > Senior / Assisted > Normal)
 * 2. Grace-window recalled tokens (graceRemaining !== null) get priority within their tier
 * 3. FIFO by created timestamp + any Family-Sync non-overlap offset
 */
export function sortServiceQueue(
  tokens: Token[],
  service: ServicePoint,
  doctorFilterId?: string | null,
): Token[] {
  return tokens
    .filter((t) => {
      if (t.service !== service || (t.status !== 'Waiting' && t.status !== 'Registered')) return false
      if (doctorFilterId) {
        // Specific doctor sees their assigned patients + eligible shared ("Any available doctor") queue
        return t.preferredDoctorId === doctorFilterId || !t.preferredDoctorId
      }
      return true
    })
    .slice()
    .sort((a, b) => {
      const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority]
      if (pDiff !== 0) return pDiff

      const aGrace = a.graceRemaining !== null ? 1 : 0
      const bGrace = b.graceRemaining !== null ? 1 : 0
      if (aGrace !== bGrace) return bGrace - aGrace

      const aEff = a.created + a.familyOffsetMin * 60000
      const bEff = b.created + b.familyOffsetMin * 60000
      if (aEff !== bEff) return aEff - bEff
      return a.id.localeCompare(b.id)
    })
}

/**
 * Unified display ordering for Staff Console & Waiting Hall TV:
 * 1. Called & In Service tokens first
 * 2. Waiting / Registered tokens in exact sortServiceQueue order per service
 * 3. Skipped tokens (with active Grace-Window Recall)
 */
export function sortActiveQueueDisplay(tokens: Token[], serviceFilter: 'All services' | ServicePoint = 'All services'): Token[] {
  const servicesToShow = serviceFilter === 'All services' ? SERVICES : [serviceFilter]
  const active: Token[] = []
  for (const svc of servicesToShow) {
    const calledOrInService = tokens
      .filter((t) => t.service === svc && (t.status === 'Called' || t.status === 'In Service'))
      .sort((a, b) => (a.status === 'In Service' ? -1 : 1) - (b.status === 'In Service' ? -1 : 1))
    const waiting = sortServiceQueue(tokens, svc)
    const skipped = tokens.filter((t) => t.service === svc && t.status === 'Skipped')
    active.push(...calledOrInService, ...waiting, ...skipped)
  }
  return active
}

/**
 * Rolling-Duration Baseline Estimator (Section 8 & FR-05)
 * Estimated Wait = (Patients Ahead * Rolling Avg Service Duration) / Active Eligible Counters
 * Displays ±20% range rounded to nearest 5 minutes, or explicit Insufficient Data notice when < 2 samples.
 */
export function estimateWaitForToken(
  token: Token,
  allTokens: Token[],
  counters: Counter[],
  now = Date.now(),
  doctors: Doctor[] = [],
): WaitEstimate {
  const serviceCounters = counters.filter((c) => c.service === token.service)
  const activeCounters = serviceCounters.filter((c) => c.status === 'Active').length
  const completedSamples = serviceCounters.flatMap((c) => c.completedDurations)

  const queue = sortServiceQueue(allTokens, token.service)
  const idx = queue.findIndex((t) => t.id === token.id)
  let patientsAhead = idx >= 0 ? idx : 0

  if (token.status === 'Called' || token.status === 'In Service') {
    return {
      minMins: 0,
      maxMins: 5,
      pointMins: 0,
      label: token.status === 'In Service' ? 'In service now' : 'Called — proceed now',
      insufficientData: false,
      patientsAhead: 0,
      activeCounters,
      avgDuration: completedSamples.length ? average(completedSamples) : 10,
      lastUpdated: token.updated,
    }
  }

  if (token.status === 'Completed' || token.status === 'Cancelled' || token.status === 'No-Show') {
    return {
      minMins: 0,
      maxMins: 0,
      pointMins: 0,
      label: token.status,
      insufficientData: false,
      patientsAhead: 0,
      activeCounters,
      avgDuration: 0,
      lastUpdated: token.updated,
    }
  }

  if (token.status === 'Skipped') {
    const avgD = completedSamples.length ? average(completedSamples) : 10
    const graceLabel =
      token.graceRemaining !== null ? `${token.graceRemaining} slot(s) left` : 'recall pending'
    return {
      minMins: 10,
      maxMins: 25,
      pointMins: 15,
      label: `Skipped — Recall within grace (${graceLabel})`,
      insufficientData: completedSamples.length < 2,
      patientsAhead: queue.length,
      activeCounters,
      avgDuration: Math.round(avgD * 10) / 10,
      lastUpdated: token.updated,
    }
  }

  // Adapt consultation wait estimate when a specific doctor is chosen vs shared queue (no double-counting)
  let effectiveCounters = activeCounters
  if (isConsultationService(token.service) && doctors.length > 0) {
    const deptDoctors = doctors.filter((d) => d.department === token.service)
    const activeDoctors = deptDoctors.filter((d) => d.availability === 'Active')
    if (token.preferredDoctorId) {
      const prefDoc = deptDoctors.find((d) => d.id === token.preferredDoctorId)
      if (prefDoc && prefDoc.availability !== 'Active') {
        const avgD = completedSamples.length ? average(completedSamples) : 10
        return {
          minMins: 25,
          maxMins: 45,
          pointMins: 35,
          label: `Selected doctor ${prefDoc.availability.toLowerCase()}`,
          insufficientData: completedSamples.length < 2,
          patientsAhead,
          activeCounters: 0,
          avgDuration: Math.round(avgD * 10) / 10,
          lastUpdated: token.updated,
        }
      }
      const docQueue = queue.filter(
        (t) => t.preferredDoctorId === token.preferredDoctorId || !t.preferredDoctorId,
      )
      const docIdx = docQueue.findIndex((t) => t.id === token.id)
      const aheadList = docIdx >= 0 ? docQueue.slice(0, docIdx) : []
      const directAhead = aheadList.filter((t) => t.preferredDoctorId === token.preferredDoctorId).length
      const sharedAhead = aheadList.filter((t) => !t.preferredDoctorId).length
      const shareDivisor = Math.max(1, activeDoctors.length)
      patientsAhead = Math.round(directAhead + sharedAhead / shareDivisor)
      effectiveCounters = 1
    } else if (activeDoctors.length > 0) {
      effectiveCounters = Math.min(activeCounters, activeDoctors.length) || activeCounters
    } else if (activeDoctors.length === 0) {
      const avgD = completedSamples.length ? average(completedSamples) : 10
      return {
        minMins: 25,
        maxMins: 45,
        pointMins: 35,
        label: '25–45 mins (No active doctor)',
        insufficientData: completedSamples.length < 2,
        patientsAhead,
        activeCounters: 0,
        avgDuration: Math.round(avgD * 10) / 10,
        lastUpdated: token.updated,
      }
    }
  }

  if (completedSamples.length < 2) {
    return {
      minMins: 20,
      maxMins: 40,
      pointMins: 30,
      label: 'Insufficient data — wide estimate (20–40 mins)',
      insufficientData: true,
      patientsAhead,
      activeCounters,
      avgDuration: 10,
      lastUpdated: token.updated,
    }
  }

  const avgDuration = average(completedSamples)
  if (activeCounters === 0) {
    const fallback = Math.max(25, Math.round((patientsAhead + 1) * avgDuration))
    return {
      minMins: fallback,
      maxMins: fallback + 20,
      pointMins: fallback + 10,
      label: `${fallback}–${fallback + 20} mins (No active counter)`,
      insufficientData: false,
      patientsAhead,
      activeCounters: 0,
      avgDuration,
      lastUpdated: token.updated,
    }
  }

  const positionFactor = patientsAhead + 1
  const pointMins = (positionFactor * avgDuration) / Math.max(1, effectiveCounters)
  const rawMin = pointMins * 0.8
  const rawMax = pointMins * 1.2
  const minMins = Math.max(0, Math.round(rawMin / 5) * 5)
  const maxMins = Math.max(minMins + 5, Math.round(rawMax / 5) * 5)

  return {
    minMins,
    maxMins,
    pointMins: Math.round(pointMins),
    label: `${minMins}–${maxMins} mins`,
    insufficientData: false,
    patientsAhead,
    activeCounters,
    avgDuration: Math.round(avgDuration * 10) / 10,
    lastUpdated: token.updated,
  }
}

export const DEMO_DOCTORS: Doctor[] = [
  {
    id: '10000000-0000-0000-0000-000000000101',
    facilityId: '00000000-0000-0000-0000-000000000001',
    department: 'General Consultation',
    name: 'Dr. Divyanshi Sharma (Demo)',
    specialty: 'General Medicine',
    availability: 'Active',
    assignedCounterId: 'CON-1',
    staffProfileId: null,
  },
  {
    id: '10000000-0000-0000-0000-000000000102',
    facilityId: '00000000-0000-0000-0000-000000000001',
    department: 'General Consultation',
    name: 'Dr. Vikram Rao (Demo)',
    specialty: 'Internal Medicine',
    availability: 'Active',
    assignedCounterId: 'CON-2',
    staffProfileId: null,
  },
  {
    id: '10000000-0000-0000-0000-000000000103',
    facilityId: '00000000-0000-0000-0000-000000000001',
    department: 'General Consultation',
    name: 'Dr. Meera Sen (Demo)',
    specialty: 'Family Practice',
    availability: 'Unavailable',
    assignedCounterId: null,
    staffProfileId: null,
  },
]

export function estimateWaitForDoctor(
  doctor: Doctor | null,
  department: ServicePoint,
  allTokens: Token[],
  counters: Counter[],
  doctors: Doctor[],
): { label: string; insufficientData: boolean; queueCount: number } {
  const deptCounters = counters.filter((c) => c.service === department)
  const completedSamples = deptCounters.flatMap((c) => c.completedDurations)
  const queue = sortServiceQueue(allTokens, department)

  if (doctor && doctor.availability !== 'Active') {
    return {
      label: `Unavailable (${doctor.availability})`,
      insufficientData: false,
      queueCount: queue.filter((t) => t.preferredDoctorId === doctor.id).length,
    }
  }

  const activeDoctors = doctors.filter((d) => d.department === department && d.availability === 'Active')
  const activeCounters = deptCounters.filter((c) => c.status === 'Active').length

  if (completedSamples.length < 2) {
    const qCount = doctor
      ? queue.filter((t) => t.preferredDoctorId === doctor.id).length
      : queue.filter((t) => !t.preferredDoctorId).length
    return { label: 'Insufficient data (20–40 mins)', insufficientData: true, queueCount: qCount }
  }

  const avgDur = average(completedSamples)
  if (activeCounters === 0) {
    return {
      label: 'No active counters',
      insufficientData: false,
      queueCount: doctor
        ? queue.filter((t) => t.preferredDoctorId === doctor.id).length
        : queue.filter((t) => !t.preferredDoctorId).length,
    }
  }

  if (!doctor) {
    if (isConsultationService(department) && doctors.length > 0 && activeDoctors.length === 0) {
      return {
        label: 'No active doctors',
        insufficientData: false,
        queueCount: queue.filter((t) => !t.preferredDoctorId).length,
      }
    }
    // "Any available doctor" — shared queue + total active capacity
    const denom = Math.max(
      1,
      activeDoctors.length > 0 ? Math.min(activeCounters, activeDoctors.length) : activeCounters,
    )
    const point = ((queue.length + 1) * avgDur) / denom
    const minM = Math.max(5, Math.round((point * 0.8) / 5) * 5)
    const maxM = Math.max(minM + 5, Math.round((point * 1.2) / 5) * 5)
    return { label: `${minM}–${maxM} mins`, insufficientData: false, queueCount: queue.filter((t) => !t.preferredDoctorId).length }
  }

  const direct = queue.filter((t) => t.preferredDoctorId === doctor.id).length
  const shared = queue.filter((t) => !t.preferredDoctorId).length
  const shareDiv = Math.max(1, activeDoctors.length)
  const effectiveAhead = direct + shared / shareDiv
  const point = (effectiveAhead + 1) * avgDur
  const minM = Math.max(5, Math.round((point * 0.8) / 5) * 5)
  const maxM = Math.max(minM + 5, Math.round((point * 1.2) / 5) * 5)
  return { label: `${minM}–${maxM} mins`, insufficientData: false, queueCount: direct }
}

export function average(nums: number[]): number {
  if (!nums.length) return 0
  return nums.reduce((sum, n) => sum + n, 0) / nums.length
}

/**
 * Checks whether calling this token would violate Family-Sync non-overlap buffer:
 * Another token in the same group is currently Called or In Service, or was called within the last 10 mins.
 */
export function getFamilySyncConflict(
  token: Token,
  allTokens: Token[],
  now = Date.now(),
): Token | null {
  if (!token.group.trim()) return null
  return (
    allTokens.find(
      (other) =>
        other.id !== token.id &&
        other.group.trim().toLowerCase() === token.group.trim().toLowerCase() &&
        (other.status === 'Called' ||
          other.status === 'In Service' ||
          (other.calledAt !== null && now - other.calledAt < 10 * 60000)),
    ) ?? null
  )
}

export interface SurgeStatus {
  isSurge: boolean
  reasons: string[]
  affectedServices: ServicePoint[]
}

export function evaluateSurgeStatus(tokens: Token[], counters: Counter[]): SurgeStatus {
  const reasons: string[] = []
  const affectedServices: ServicePoint[] = []

  for (const service of SERVICES) {
    const waitingCount = tokens.filter(
      (t) => t.service === service && (t.status === 'Waiting' || t.status === 'Registered'),
    ).length
    const activeCount = counters.filter((c) => c.service === service && c.status === 'Active').length

    if (waitingCount > 0 && activeCount === 0) {
      reasons.push(`${service} has ${waitingCount} waiting with 0 active counters`)
      affectedServices.push(service)
    } else if (activeCount > 0 && waitingCount / activeCount >= 4) {
      reasons.push(`${service} load is ${waitingCount} waiting across ${activeCount} active counter(s)`)
      affectedServices.push(service)
    }
  }

  return {
    isSurge: reasons.length > 0,
    reasons,
    affectedServices,
  }
}

/**
 * Deterministic discrete-event replay engine for Counterfactual "What-If" Simulation (FR-09).
 * Clones current waiting/active demand and simulates identical arrival timestamps under
 * Baseline vs. Candidate counter allocations.
 */
export function runCounterfactualSimulation(
  tokens: Token[],
  counters: Counter[],
  candidateCounts: Record<ServicePoint, number>,
): SimulationResult {
  const baselineCounts: Record<ServicePoint, number> = {
    Registration: counters.filter((c) => c.service === 'Registration' && c.status === 'Active').length,
    'General Consultation': counters.filter((c) => c.service === 'General Consultation' && c.status === 'Active').length,
    Diagnostics: counters.filter((c) => c.service === 'Diagnostics' && c.status === 'Active').length,
    Pharmacy: counters.filter((c) => c.service === 'Pharmacy' && c.status === 'Active').length,
  }

  // Validate feasibility: cannot set 0 counters on a service with active demand, or exceed compatible counters
  for (const service of SERVICES) {
    const maxCompatible = counters.filter((c) => c.service === service).length
    if ((candidateCounts[service] ?? 0) > maxCompatible) {
      const baseline = simulateSchedule(tokens, counters, baselineCounts)
      return {
        feasible: false,
        reason: `No feasible shift: ${service} only has ${maxCompatible} compatible counter(s) available.`,
        baseline,
        candidate: baseline,
        deltaAvgMins: 0,
        deltaP90Mins: 0,
        candidateCounts,
      }
    }
    const demand = tokens.filter(
      (t) => t.service === service && ['Registered', 'Waiting', 'Called', 'In Service'].includes(t.status),
    ).length
    if (demand > 0 && (candidateCounts[service] ?? 0) <= 0) {
      const baseline = simulateSchedule(tokens, counters, baselineCounts)
      return {
        feasible: false,
        reason: `No feasible shift: ${service} has ${demand} active patient(s) and cannot be reduced to 0 counters.`,
        baseline,
        candidate: baseline,
        deltaAvgMins: 0,
        deltaP90Mins: 0,
        candidateCounts,
      }
    }
  }

  const baseline = simulateSchedule(tokens, counters, baselineCounts)
  const candidate = simulateSchedule(tokens, counters, candidateCounts)

  const deltaAvgMins = Math.round((candidate.avgWaitMins - baseline.avgWaitMins) * 10) / 10
  const deltaP90Mins = Math.round((candidate.p90WaitMins - baseline.p90WaitMins) * 10) / 10

  const unchanged = SERVICES.every((s) => baselineCounts[s] === candidateCounts[s])
  if (unchanged) {
    return {
      feasible: false,
      reason: 'Candidate allocation is identical to current baseline. Adjust at least one counter to test a shift.',
      baseline,
      candidate,
      deltaAvgMins: 0,
      deltaP90Mins: 0,
      candidateCounts,
    }
  }

  return {
    feasible: true,
    reason:
      deltaAvgMins < 0
        ? `Projected to reduce average wait by ${Math.abs(deltaAvgMins)} min and P90 wait by ${Math.abs(deltaP90Mins)} min.`
        : 'Allocation tested on identical synthetic demand; review trade-offs before approving.',
    baseline,
    candidate,
    deltaAvgMins,
    deltaP90Mins,
    candidateCounts,
  }
}

function simulateSchedule(
  tokens: Token[],
  counters: Counter[],
  counts: Record<ServicePoint, number>,
): SimMetrics {
  const waits: number[] = []
  const tierWaits: Record<PriorityTier, number[]> = {
    'Staff-flagged urgent': [],
    'Senior / Assisted': [],
    Normal: [],
  }
  let totalServiceMins = 0
  let totalPatients = 0

  for (const service of SERVICES) {
    const activeCount = Math.max(0, counts[service] ?? 0)
    const samples = counters.filter((c) => c.service === service).flatMap((c) => c.completedDurations)
    const avgDur = samples.length >= 2 ? average(samples) : 10
    const queue = sortServiceQueue(tokens, service)
    if (!queue.length) continue

    if (activeCount === 0) {
      for (const t of queue) {
        const penalty = 60
        waits.push(penalty)
        tierWaits[t.priority].push(penalty)
        totalPatients++
      }
      continue
    }

    const counterFreeAt = new Array<number>(activeCount).fill(0)
    const baseTime = Math.min(...queue.map((t) => t.created))

    for (const t of queue) {
      const arrivalOffset = Math.max(0, (t.created - baseTime) / 60000)
      let bestIdx = 0
      for (let i = 1; i < counterFreeAt.length; i++) {
        if (counterFreeAt[i] < counterFreeAt[bestIdx]) bestIdx = i
      }
      const startAt = Math.max(arrivalOffset, counterFreeAt[bestIdx])
      const wait = Math.max(0, startAt - arrivalOffset)
      counterFreeAt[bestIdx] = startAt + avgDur
      waits.push(wait)
      tierWaits[t.priority].push(wait)
      totalServiceMins = Math.max(totalServiceMins, startAt + avgDur)
      totalPatients++
    }
  }

  const sortedWaits = waits.slice().sort((a, b) => a - b)
  const p90Idx = sortedWaits.length ? Math.min(sortedWaits.length - 1, Math.floor(sortedWaits.length * 0.9)) : 0
  const avgWaitMins = sortedWaits.length ? Math.round(average(sortedWaits) * 10) / 10 : 0
  const p90WaitMins = sortedWaits.length ? Math.round(sortedWaits[p90Idx] * 10) / 10 : 0
  const hours = Math.max(0.5, totalServiceMins / 60)
  const throughputPerHour = Math.round((totalPatients / hours) * 10) / 10

  return {
    avgWaitMins,
    p90WaitMins,
    throughputPerHour,
    maxWaitByTier: {
      'Staff-flagged urgent': tierWaits['Staff-flagged urgent'].length
        ? Math.round(Math.max(...tierWaits['Staff-flagged urgent']))
        : 0,
      'Senior / Assisted': tierWaits['Senior / Assisted'].length
        ? Math.round(Math.max(...tierWaits['Senior / Assisted']))
        : 0,
      Normal: tierWaits.Normal.length ? Math.round(Math.max(...tierWaits.Normal)) : 0,
    },
  }
}

/**
 * Deterministic preset seed generator (FR-10)
 * Produces identical queue states, counter configurations, and chronological audit logs.
 */
export function buildSeedState(seed: SeedName, anchorTime = Date.now()): CareFlowState {
  const min = 60000
  const makeAudit = (offsetMins: number, actor: string, action: string, detail: string, kind: AuditEntry['kind'] = 'info'): AuditEntry => {
    const ts = anchorTime - offsetMins * min
    return {
      id: `aud-${seed.replace(/\s+/g, '-').toLowerCase()}-${offsetMins}-${action.replace(/\s+/g, '')}`,
      timestamp: ts,
      timeLabel: formatTimeLabel(ts),
      actor,
      action,
      detail,
      kind,
    }
  }

  if (seed === 'Sudden OPD Surge') {
    const counters: Counter[] = [
      { id: 'REG-1', name: 'Reg Desk 1', service: 'Registration', status: 'Active', currentTokenId: null, completedDurations: [5, 6, 5] },
      { id: 'REG-2', name: 'Reg Desk 2', service: 'Registration', status: 'Paused', currentTokenId: null, completedDurations: [6] },
      { id: 'CON-1', name: 'Consult Room 1', service: 'General Consultation', status: 'Active', currentTokenId: 'OPD-201', completedDurations: [12, 14, 11] },
      { id: 'CON-2', name: 'Consult Room 2', service: 'General Consultation', status: 'Unavailable', currentTokenId: null, completedDurations: [13, 15] },
      { id: 'DIA-1', name: 'Diagnostics Bay 1', service: 'Diagnostics', status: 'Active', currentTokenId: 'OPD-202', completedDurations: [9, 10] },
      { id: 'DIA-2', name: 'Diagnostics Bay 2', service: 'Diagnostics', status: 'Active', currentTokenId: null, completedDurations: [11] },
      { id: 'PHA-1', name: 'Pharmacy Window 1', service: 'Pharmacy', status: 'Active', currentTokenId: null, completedDurations: [6, 7] },
      { id: 'PHA-2', name: 'Pharmacy Window 2', service: 'Pharmacy', status: 'Active', currentTokenId: null, completedDurations: [6] },
    ]
    const tokens: Token[] = [
      { id: 'OPD-201', code: 'CF-71A2', service: 'General Consultation', priority: 'Staff-flagged urgent', group: '', status: 'In Service', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 34 * min, updated: anchorTime - 4 * min, calledAt: anchorTime - 6 * min, serviceStartedAt: anchorTime - 4 * min, completedAt: null, counterId: 'CON-1', familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
      { id: 'OPD-202', code: 'CF-88B4', service: 'Diagnostics', priority: 'Normal', group: '', status: 'Called', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 30 * min, updated: anchorTime - 1 * min, calledAt: anchorTime - 1 * min, serviceStartedAt: null, completedAt: null, counterId: 'DIA-1', familyOffsetMin: 0, completedServices: ['Registration', 'General Consultation'], confirmedNextService: null },
      { id: 'OPD-203', code: 'CF-39C1', service: 'General Consultation', priority: 'Senior / Assisted', group: 'FAM-12', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 28 * min, updated: anchorTime - 28 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
      { id: 'OPD-204', code: 'CF-52D8', service: 'General Consultation', priority: 'Normal', group: 'FAM-12', status: 'Waiting', steppingOut: true, steppingOutAt: anchorTime - 5 * min, graceRemaining: null, created: anchorTime - 25 * min, updated: anchorTime - 5 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 12, completedServices: ['Registration'], confirmedNextService: null },
      { id: 'OPD-205', code: 'CF-14E6', service: 'General Consultation', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 22 * min, updated: anchorTime - 22 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: [], confirmedNextService: null },
      { id: 'OPD-206', code: 'CF-63F9', service: 'General Consultation', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 18 * min, updated: anchorTime - 18 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: [], confirmedNextService: null },
      { id: 'OPD-207', code: 'CF-95G2', service: 'General Consultation', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 14 * min, updated: anchorTime - 14 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: [], confirmedNextService: null },
      { id: 'OPD-208', code: 'CF-27H5', service: 'General Consultation', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 9 * min, updated: anchorTime - 9 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: [], confirmedNextService: null },
      { id: 'OPD-209', code: 'CF-41J7', service: 'Pharmacy', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 7 * min, updated: anchorTime - 7 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration', 'General Consultation'], confirmedNextService: null },
    ]
    return {
      tokens,
      counters,
      doctors: DEMO_DOCTORS,
      selectedTokenId: 'OPD-204',
      activeSeed: seed,
      lastUpdated: anchorTime,
      audit: [
        makeAudit(1, 'System', 'Surge Alert', 'General Consultation reached 6 waiting across 1 active counter', 'alert'),
        makeAudit(5, 'OPD-204', 'Safe-Roam', 'Patient activated Stepping Out break window', 'warn'),
        makeAudit(12, 'Staff', 'Counter Unavailable', 'CON-2 marked Unavailable due to sudden surge', 'warn'),
        makeAudit(34, 'Desk', 'Seed Loaded', 'Sudden OPD Surge scenario initialized deterministically', 'info'),
      ],
    }
  }

  if (seed === 'Counter Outage') {
    const counters: Counter[] = [
      { id: 'REG-1', name: 'Reg Desk 1', service: 'Registration', status: 'Active', currentTokenId: null, completedDurations: [4, 5] },
      { id: 'REG-2', name: 'Reg Desk 2', service: 'Registration', status: 'Active', currentTokenId: null, completedDurations: [5] },
      { id: 'CON-1', name: 'Consult Room 1', service: 'General Consultation', status: 'Active', currentTokenId: 'OPD-301', completedDurations: [10, 12] },
      { id: 'CON-2', name: 'Consult Room 2', service: 'General Consultation', status: 'Active', currentTokenId: null, completedDurations: [11] },
      { id: 'DIA-1', name: 'Diagnostics Bay 1', service: 'Diagnostics', status: 'Unavailable', currentTokenId: null, completedDurations: [14, 16] },
      { id: 'DIA-2', name: 'Diagnostics Bay 2', service: 'Diagnostics', status: 'Unavailable', currentTokenId: null, completedDurations: [15] },
      { id: 'PHA-1', name: 'Pharmacy Window 1', service: 'Pharmacy', status: 'Active', currentTokenId: 'OPD-305', completedDurations: [6, 5] },
      { id: 'PHA-2', name: 'Pharmacy Window 2', service: 'Pharmacy', status: 'Paused', currentTokenId: null, completedDurations: [] },
    ]
    const tokens: Token[] = [
      { id: 'OPD-301', code: 'CF-11K3', service: 'General Consultation', priority: 'Normal', group: '', status: 'In Service', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 26 * min, updated: anchorTime - 3 * min, calledAt: anchorTime - 5 * min, serviceStartedAt: anchorTime - 3 * min, completedAt: null, counterId: 'CON-1', familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
      { id: 'OPD-302', code: 'CF-22M7', service: 'Diagnostics', priority: 'Senior / Assisted', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 21 * min, updated: anchorTime - 21 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration', 'General Consultation'], confirmedNextService: null },
      { id: 'OPD-303', code: 'CF-33N9', service: 'Diagnostics', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 17 * min, updated: anchorTime - 17 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
      { id: 'OPD-304', code: 'CF-44P2', service: 'Diagnostics', priority: 'Normal', group: '', status: 'Skipped', steppingOut: false, steppingOutAt: null, graceRemaining: 2, created: anchorTime - 29 * min, updated: anchorTime - 4 * min, calledAt: anchorTime - 8 * min, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
      { id: 'OPD-305', code: 'CF-55Q6', service: 'Pharmacy', priority: 'Normal', group: '', status: 'Called', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 14 * min, updated: anchorTime - 1 * min, calledAt: anchorTime - 1 * min, serviceStartedAt: null, completedAt: null, counterId: 'PHA-1', familyOffsetMin: 0, completedServices: ['Registration', 'General Consultation'], confirmedNextService: null },
    ]
    return {
      tokens,
      counters,
      doctors: DEMO_DOCTORS,
      selectedTokenId: 'OPD-302',
      activeSeed: seed,
      lastUpdated: anchorTime,
      audit: [
        makeAudit(2, 'System', 'Outage Alert', 'Diagnostics has 0 active counters with 2 waiting tokens', 'alert'),
        makeAudit(4, 'Staff', 'Grace Window', 'OPD-304 skipped with 2-slot Grace-Window Recall', 'warn'),
        makeAudit(10, 'Staff', 'Counter Outage', 'DIA-1 and DIA-2 marked Unavailable for calibration', 'alert'),
        makeAudit(26, 'Desk', 'Seed Loaded', 'Counter Outage scenario initialized deterministically', 'info'),
      ],
    }
  }

  // Default: Normal Flow
  const counters: Counter[] = [
    { id: 'REG-1', name: 'Reg Desk 1', service: 'Registration', status: 'Active', currentTokenId: null, completedDurations: [4, 5, 4] },
    { id: 'REG-2', name: 'Reg Desk 2', service: 'Registration', status: 'Active', currentTokenId: null, completedDurations: [5] },
    { id: 'CON-1', name: 'Consult Room 1', service: 'General Consultation', status: 'Active', currentTokenId: 'OPD-107', completedDurations: [10, 12, 11] },
    { id: 'CON-2', name: 'Consult Room 2', service: 'General Consultation', status: 'Active', currentTokenId: null, completedDurations: [11, 13] },
    { id: 'DIA-1', name: 'Diagnostics Bay 1', service: 'Diagnostics', status: 'Active', currentTokenId: 'OPD-105', completedDurations: [8, 9] },
    { id: 'DIA-2', name: 'Diagnostics Bay 2', service: 'Diagnostics', status: 'Paused', currentTokenId: null, completedDurations: [10] },
    { id: 'PHA-1', name: 'Pharmacy Window 1', service: 'Pharmacy', status: 'Active', currentTokenId: null, completedDurations: [] },
    { id: 'PHA-2', name: 'Pharmacy Window 2', service: 'Pharmacy', status: 'Active', currentTokenId: null, completedDurations: [] },
  ]

  const tokens: Token[] = [
    { id: 'OPD-104', code: 'CF-892K', service: 'General Consultation', priority: 'Senior / Assisted', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 24 * min, updated: anchorTime - 3 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
    { id: 'OPD-105', code: 'CF-4J7Q', service: 'Diagnostics', priority: 'Normal', group: '', status: 'Called', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 19 * min, updated: anchorTime - 1 * min, calledAt: anchorTime - 1 * min, serviceStartedAt: null, completedAt: null, counterId: 'DIA-1', familyOffsetMin: 0, completedServices: ['Registration', 'General Consultation'], confirmedNextService: null },
    { id: 'OPD-106', code: 'CF-1R8M', service: 'Pharmacy', priority: 'Normal', group: 'FAM-08', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 14 * min, updated: anchorTime - 4 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: ['Registration', 'General Consultation'], confirmedNextService: null },
    { id: 'OPD-107', code: 'CF-6T2P', service: 'General Consultation', priority: 'Staff-flagged urgent', group: '', status: 'In Service', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 11 * min, updated: anchorTime - 2 * min, calledAt: anchorTime - 4 * min, serviceStartedAt: anchorTime - 2 * min, completedAt: null, counterId: 'CON-1', familyOffsetMin: 0, completedServices: ['Registration'], confirmedNextService: null },
    { id: 'OPD-108', code: 'CF-3N5W', service: 'Registration', priority: 'Normal', group: '', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 8 * min, updated: anchorTime - 1 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 0, completedServices: [], confirmedNextService: null },
    { id: 'OPD-109', code: 'CF-9K2D', service: 'General Consultation', priority: 'Normal', group: 'FAM-08', status: 'Waiting', steppingOut: false, steppingOutAt: null, graceRemaining: null, created: anchorTime - 6 * min, updated: anchorTime - 1 * min, calledAt: null, serviceStartedAt: null, completedAt: null, counterId: null, familyOffsetMin: 12, completedServices: ['Registration'], confirmedNextService: null },
  ]

  return {
    tokens,
    counters,
    doctors: DEMO_DOCTORS,
    selectedTokenId: 'OPD-104',
    activeSeed: 'Normal Flow',
    lastUpdated: anchorTime,
    audit: [
      makeAudit(1, 'DIA-1', 'Called', 'OPD-105 called to Diagnostics Bay 1', 'info'),
      makeAudit(2, 'CON-1', 'In Service', 'OPD-107 started service at Consult Room 1', 'info'),
      makeAudit(6, 'Desk', 'Family-Sync', 'OPD-109 linked to FAM-08 with 12m non-overlap offset', 'info'),
      makeAudit(24, 'Desk', 'Registered', 'OPD-104 registered (Senior / Assisted)', 'info'),
    ],
  }
}
