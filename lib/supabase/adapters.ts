import { formatTimeLabel } from '@/lib/careflow-engine'
import type { AuditEntry, Counter, Doctor, ServicePoint, Token } from '@/lib/careflow-types'
import type { DbAuditLog, DbCounter, DbDoctor, DbVisit } from './types'

const toMs = (iso: string | null): number | null => (iso ? new Date(iso).getTime() : null)

export function dbDoctorToDoctor(d: DbDoctor): Doctor {
  return {
    id: d.id,
    facilityId: d.facility_id,
    department: d.department_name as ServicePoint,
    name: d.name,
    specialty: d.specialty,
    availability: d.availability,
    assignedCounterId: d.assigned_counter_id,
    staffProfileId: d.staff_profile_id,
  }
}

/**
 * Convert a Supabase `visits` row into the frontend `Token` model.
 */
export function dbVisitToToken(v: DbVisit): Token {
  return {
    id: v.token_id,
    code: v.passcode,
    service: v.department_name as ServicePoint,
    priority: v.priority,
    group: v.family_group ?? '',
    status: v.status,
    steppingOut: v.stepping_out,
    steppingOutAt: toMs(v.stepping_out_at),
    graceRemaining: v.grace_remaining,
    created: new Date(v.created_at).getTime(),
    updated: new Date(v.updated_at).getTime(),
    calledAt: toMs(v.called_at),
    serviceStartedAt: toMs(v.service_started_at),
    completedAt: toMs(v.completed_at),
    counterId: v.counter_id,
    familyOffsetMin: v.family_offset_min,
    completedServices: (v.completed_departments ?? []) as ServicePoint[],
    confirmedNextService: (v.confirmed_next_department ?? null) as ServicePoint | null,
    preferredDoctorId: v.preferred_doctor_id ?? null,
    assignedDoctorId: v.assigned_doctor_id ?? null,
    reassignmentRequestedTo: v.reassignment_requested_to ?? null,
  }
}

/**
 * Convert a Supabase `counters` row into the frontend `Counter` model.
 * Resolves `current_visit_id` (UUID) to `token_id` (e.g. 'OPD-107') via a lookup map.
 */
export function dbCounterToCounter(c: DbCounter, visitIdToTokenId: Map<string, string>): Counter {
  return {
    id: c.id,
    name: c.name,
    service: c.department_name as ServicePoint,
    status: c.status,
    currentTokenId: c.current_visit_id ? visitIdToTokenId.get(c.current_visit_id) ?? null : null,
    completedDurations: c.completed_durations ?? [],
  }
}

/**
 * Convert a Supabase `audit_log` row into the frontend `AuditEntry` model.
 */
export function dbAuditToAuditEntry(a: DbAuditLog): AuditEntry {
  const ts = new Date(a.created_at).getTime()
  return {
    id: a.id,
    timestamp: ts,
    timeLabel: formatTimeLabel(ts),
    actor: a.actor,
    action: a.action,
    detail: a.detail,
    kind: (a.kind as AuditEntry['kind']) ?? 'info',
  }
}
