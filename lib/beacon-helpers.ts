import type { Doctor, Token, WaitEstimate } from './careflow-types'

export type BeaconPhase = 'none' | 'approaching' | 'called'

export type BeaconPalette = 'approaching' | 'called' | 'navy'

export interface BeaconDisplayModel {
  phase: BeaconPhase
  palette: BeaconPalette
  heading: string
  statusText: string
  tokenNumber: string
  department: string
  counterLabel: string
  doctorLabel: string | null
  hasAssignedCounter: boolean
}

/**
 * Uses the exact existing PatientView definition of approaching & called:
 * - 'called': token.status === 'Called'
 * - 'approaching': token.status === 'Waiting' && wait.patientsAhead <= 3
 */
export function getBeaconPhase(
  token: Token | null,
  wait: WaitEstimate | null,
): BeaconPhase {
  if (!token) return 'none'
  if (token.status === 'Called') return 'called'
  if (token.status === 'Waiting' && wait !== null && wait.patientsAhead <= 3) {
    return 'approaching'
  }
  return 'none'
}

/**
 * Generates a stable per-event key so duplicate Realtime updates, reconnects,
 * or re-renders do not re-trigger vibration or re-open a dismissed Beacon.
 * A transition from 'approaching' to 'called' produces a new event key.
 */
export function getBeaconEventKey(
  token: Token | null,
  phase: BeaconPhase,
): string | null {
  if (!token || phase === 'none') return null
  return `${token.id}:${phase}:${token.service}`
}

export function buildBeaconDisplayModel(
  token: Token | null,
  wait: WaitEstimate | null,
  doctors: Doctor[],
): BeaconDisplayModel | null {
  if (!token) return null

  const phase = getBeaconPhase(token, wait)
  const palette: BeaconPalette =
    phase === 'called' ? 'called' : phase === 'approaching' ? 'approaching' : 'navy'

  let heading = 'Digital Token Placard'
  let statusText = `Status: ${token.status}`

  if (phase === 'called') {
    heading = 'Please proceed to your counter'
    statusText = 'Now Serving'
  } else if (phase === 'approaching') {
    heading = 'Your turn is approaching'
    statusText =
      wait && wait.patientsAhead === 0
        ? 'Next in line'
        : `${wait?.patientsAhead ?? 0} token(s) ahead`
  } else if (token.status === 'In Service') {
    heading = 'Currently in service'
    statusText = 'In Service'
  } else if (token.status === 'Completed') {
    heading = 'Visit completed'
    statusText = 'Completed'
  } else if (token.status === 'Cancelled') {
    heading = 'Visit cancelled'
    statusText = 'Cancelled'
  } else if (token.status === 'No-Show') {
    heading = 'Marked No-Show'
    statusText = 'No-Show — check in at desk'
  } else if (token.status === 'Skipped') {
    heading = 'Token skipped'
    statusText =
      token.graceRemaining !== null
        ? `Grace-Window Recall (${token.graceRemaining} slot(s) left)`
        : 'Check in at desk'
  } else {
    heading = 'Waiting in queue'
    statusText = wait ? `${wait.patientsAhead} ahead · ${wait.label}` : 'Waiting'
  }

  const assignedDoc = token.assignedDoctorId
    ? doctors.find((d) => d.id === token.assignedDoctorId) ?? null
    : null
  const preferredDoc = token.preferredDoctorId
    ? doctors.find((d) => d.id === token.preferredDoctorId) ?? null
    : null
  const relevantDoc = assignedDoc ?? preferredDoc
  const doctorLabel = relevantDoc ? relevantDoc.name : null

  const hasAssignedCounter = Boolean(token.counterId && token.counterId.trim())
  const counterLabel = hasAssignedCounter
    ? `Counter ${token.counterId}`
    : 'Counter assignment pending'

  return {
    phase,
    palette,
    heading,
    statusText,
    tokenNumber: token.id,
    department: token.service,
    counterLabel,
    doctorLabel,
    hasAssignedCounter,
  }
}

export function triggerBeaconVibration(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false
  }
  try {
    return navigator.vibrate([200, 100, 200])
  } catch {
    return false
  }
}
