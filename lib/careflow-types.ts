export type ServicePoint =
  | 'Registration'
  | 'General Consultation'
  | 'Diagnostics'
  | 'Pharmacy'

export type TokenStatus =
  | 'Registered'
  | 'Waiting'
  | 'Called'
  | 'In Service'
  | 'Completed'
  | 'Skipped'
  | 'No-Show'
  | 'Cancelled'

export type PriorityTier = 'Normal' | 'Senior / Assisted' | 'Staff-flagged urgent'

export type CounterStatus = 'Active' | 'Paused' | 'Unavailable'

export type SeedName = 'Normal Flow' | 'Sudden OPD Surge' | 'Counter Outage'

export interface Counter {
  id: string
  name: string
  service: ServicePoint
  status: CounterStatus
  currentTokenId: string | null
  completedDurations: number[]
}

export interface Doctor {
  id: string
  facilityId: string
  department: ServicePoint
  name: string
  specialty: string
  availability: CounterStatus
  assignedCounterId: string | null
  staffProfileId: string | null
}

export interface Token {
  id: string
  code: string
  service: ServicePoint
  priority: PriorityTier
  group: string
  status: TokenStatus
  steppingOut: boolean
  steppingOutAt: number | null
  graceRemaining: number | null
  created: number
  updated: number
  calledAt: number | null
  serviceStartedAt: number | null
  completedAt: number | null
  counterId: string | null
  familyOffsetMin: number
  completedServices: ServicePoint[]
  confirmedNextService: ServicePoint | null
  preferredDoctorId?: string | null
  assignedDoctorId?: string | null
  reassignmentRequestedTo?: string | null
}

export interface AuditEntry {
  id: string
  timestamp: number
  timeLabel: string
  actor: string
  action: string
  detail: string
  kind: 'info' | 'warn' | 'alert' | 'sim'
}

export interface WaitEstimate {
  minMins: number
  maxMins: number
  pointMins: number
  label: string
  insufficientData: boolean
  patientsAhead: number
  activeCounters: number
  avgDuration: number
  lastUpdated: number
}

export interface SimMetrics {
  avgWaitMins: number
  p90WaitMins: number
  throughputPerHour: number
  maxWaitByTier: Record<PriorityTier, number>
}

export interface SimulationResult {
  feasible: boolean
  reason: string
  baseline: SimMetrics
  candidate: SimMetrics
  deltaAvgMins: number
  deltaP90Mins: number
  candidateCounts: Record<ServicePoint, number>
}

export interface CareFlowState {
  tokens: Token[]
  counters: Counter[]
  doctors?: Doctor[]
  audit: AuditEntry[]
  selectedTokenId: string
  activeSeed: SeedName | 'Custom'
  lastUpdated: number
}
