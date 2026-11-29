/**
 * Database types matching the Supabase schema.
 * Adapters convert these to/from the existing CareFlow frontend types.
 */

export type DbCounterStatus = 'Active' | 'Paused' | 'Unavailable'

export type DbTokenStatus =
  | 'Registered'
  | 'Waiting'
  | 'Called'
  | 'In Service'
  | 'Completed'
  | 'Skipped'
  | 'No-Show'
  | 'Cancelled'

export type DbPriorityTier = 'Normal' | 'Senior / Assisted' | 'Staff-flagged urgent'

export type DbStaffRole = 'registration_staff' | 'counter_staff' | 'administrator'

export interface DbDoctor {
  id: string
  facility_id: string
  department_name: string
  name: string
  specialty: string
  availability: DbCounterStatus
  assigned_counter_id: string | null
  staff_profile_id: string | null
  created_at: string
  updated_at: string
}

export interface DbVisit {
  id: string
  facility_id: string
  token_id: string
  passcode: string
  department_name: string
  priority: DbPriorityTier
  family_group: string
  status: DbTokenStatus
  stepping_out: boolean
  stepping_out_at: string | null
  grace_remaining: number | null
  created_at: string
  updated_at: string
  called_at: string | null
  service_started_at: string | null
  completed_at: string | null
  counter_id: string | null
  family_offset_min: number
  completed_departments: string[]
  confirmed_next_department: string | null
  idempotency_key: string | null
  preferred_doctor_id?: string | null
  assigned_doctor_id?: string | null
  reassignment_requested_to?: string | null
  patient_profile_id?: string | null
}

export interface DbPatientProfile {
  id: string
  facility_id: string
  patient_code: string
  full_name: string
  date_of_birth: string
  is_synthetic_demo: boolean
  consent_recorded_at: string
  created_at: string
  updated_at: string
}

export interface DbCounter {
  id: string
  department_name: string
  name: string
  status: DbCounterStatus
  current_visit_id: string | null
  completed_durations: number[]
  created_at: string
  updated_at: string
}

export interface DbAuditLog {
  id: string
  facility_id: string | null
  actor: string
  action: string
  detail: string
  kind: string
  created_at: string
}

export interface DbTokenEvent {
  id: string
  visit_id: string
  from_status: DbTokenStatus | null
  to_status: DbTokenStatus
  actor_id: string | null
  counter_id: string | null
  detail: string
  created_at: string
}

export interface DbSimulationRun {
  id: string
  facility_id: string | null
  actor_id: string | null
  baseline_metrics: Record<string, unknown>
  candidate_metrics: Record<string, unknown>
  candidate_counts: Record<string, number>
  feasible: boolean
  approved: boolean | null
  created_at: string
}
