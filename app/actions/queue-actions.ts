'use server'

import {
  SERVICES,
  buildSeedState,
  getFamilySyncConflict,
  isValidTransition,
  runCounterfactualSimulation,
  sortServiceQueue,
} from '@/lib/careflow-engine'
import type {
  CounterStatus,
  PriorityTier,
  SeedName,
  ServicePoint,
  SimulationResult,
  Token,
  TokenStatus,
} from '@/lib/careflow-types'
import { dbCounterToCounter, dbVisitToToken } from '@/lib/supabase/adapters'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getSupabaseServerClient } from '@/lib/supabase/server'
import type { DbCounter, DbStaffRole, DbVisit } from '@/lib/supabase/types'

const DEFAULT_FACILITY_ID = '00000000-0000-0000-0000-000000000001'

export interface ActionResult<T = unknown> {
  ok: boolean
  error?: string
  notice?: string
  data?: T
}

interface StaffContext {
  userId: string
  role: DbStaffRole
  facilityId: string
  displayName: string
}

/**
 * Verifies the signed-in Supabase user has a `staff_profiles` row with one of `allowedRoles`.
 * Never trusts client-supplied role or actor parameters.
 */
async function requireStaffRole(
  allowedRoles: DbStaffRole[],
): Promise<{ ok: true; staff: StaffContext } | { ok: false; error: string }> {
  const supabase = await getSupabaseServerClient()
  if (!supabase) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser()

  if (userErr || !user) {
    return { ok: false, error: 'Unauthorized: please sign in as staff at /login.' }
  }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const { data: profile, error: profErr } = await admin
    .from('staff_profiles')
    .select('id, role, display_name, facility_id')
    .eq('id', user.id)
    .maybeSingle()

  if (profErr || !profile) {
    return { ok: false, error: 'Forbidden: no staff profile assigned to this account.' }
  }

  const staffRow = profile as {
    id: string
    role: DbStaffRole
    display_name: string
    facility_id?: string
  }

  if (!allowedRoles.includes(staffRow.role)) {
    return {
      ok: false,
      error: `Forbidden: role "${staffRow.role}" cannot perform this action (requires ${allowedRoles.join(' or ')}).`,
    }
  }

  return {
    ok: true,
    staff: {
      userId: staffRow.id,
      role: staffRow.role,
      facilityId: staffRow.facility_id ?? DEFAULT_FACILITY_ID,
      displayName: staffRow.display_name || staffRow.role,
    },
  }
}

async function ensureFacility(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, facilityId: string) {
  const { data } = await admin
    .from('facilities')
    .select('id')
    .eq('id', facilityId)
    .maybeSingle()

  if (!data) {
    await admin.from('facilities').insert({
      id: facilityId,
      name: 'Northstar Medical Center',
      address: '42 Health Avenue, Tech City',
    })
  }
  return facilityId
}

async function logAudit(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  facilityId: string,
  actor: string,
  action: string,
  detail: string,
  kind: 'info' | 'warn' | 'alert' | 'sim' = 'info',
) {
  await admin.from('audit_log').insert({
    facility_id: facilityId,
    actor,
    action,
    detail,
    kind,
  })
}

/**
 * FR-01 & FR-02: Server-side idempotent visit registration with unique Token ID & Pass-Code.
 * Requires: registration_staff or administrator.
 */
export async function registerVisitAction(params: {
  service: ServicePoint
  priority: PriorityTier
  group: string
  idempotencyKey: string
}): Promise<ActionResult<{ token: Token }>> {
  const auth = await requireStaffRole(['registration_staff', 'administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const cleanGroup = params.group.trim().toUpperCase()
  if (cleanGroup && !/^[A-Z0-9-]{3,12}$/.test(cleanGroup)) {
    return {
      ok: false,
      error: 'Family-Sync Group ID must be 3–12 alphanumeric characters (e.g. FAM-08).',
    }
  }

  const { data: existing } = await admin
    .from('visits')
    .select('*')
    .eq('idempotency_key', params.idempotencyKey)
    .maybeSingle()

  if (existing) {
    return {
      ok: true,
      notice: `Duplicate submit blocked — ${(existing as DbVisit).token_id} was already registered.`,
      data: { token: dbVisitToToken(existing as DbVisit) },
    }
  }

  const facilityId = await ensureFacility(admin, auth.staff.facilityId)

  const { data: tokenIdData, error: tidErr } = await admin.rpc('generate_token_id')
  const { data: passcodeData, error: pcErr } = await admin.rpc('generate_passcode')

  if (tidErr || pcErr || !tokenIdData || !passcodeData) {
    return { ok: false, error: tidErr?.message ?? pcErr?.message ?? 'Failed to generate token ID.' }
  }

  const tokenId = tokenIdData as string
  const passcode = passcodeData as string

  let familyOffsetMin = 0
  if (cleanGroup) {
    const { data: familyMatches } = await admin
      .from('visits')
      .select('id')
      .eq('facility_id', facilityId)
      .eq('family_group', cleanGroup)
      .in('status', ['Registered', 'Waiting', 'Called', 'In Service'])
      .limit(1)
    if (familyMatches && familyMatches.length > 0) {
      familyOffsetMin = 12
    }
  }

  const { data: inserted, error: insErr } = await admin
    .from('visits')
    .insert({
      facility_id: facilityId,
      token_id: tokenId,
      passcode,
      department_name: params.service,
      priority: params.priority,
      family_group: cleanGroup,
      status: 'Waiting',
      family_offset_min: familyOffsetMin,
      idempotency_key: params.idempotencyKey,
    })
    .select('*')
    .single()

  if (insErr || !inserted) {
    return { ok: false, error: insErr?.message ?? 'Failed to insert visit.' }
  }

  const visitRow = inserted as DbVisit

  await admin.from('queue_entries').insert({
    visit_id: visitRow.id,
    department_name: params.service,
  })

  await admin.from('token_events').insert({
    visit_id: visitRow.id,
    from_status: null,
    to_status: 'Waiting',
    actor_id: auth.staff.userId,
    detail: `Registered at ${params.service} (${params.priority})`,
  })

  await logAudit(
    admin,
    facilityId,
    auth.staff.displayName,
    'Registered',
    `${tokenId} (${passcode}) registered for ${params.service} · ${params.priority}${cleanGroup ? ` · Group ${cleanGroup}` : ''}`,
    'info',
  )

  return {
    ok: true,
    notice: `Visit registered — ${tokenId} (Pass-Code ${passcode}) is ready.`,
    data: { token: dbVisitToToken(visitRow) },
  }
}

/**
 * FR-03, FR-04, FR-06, FR-07: Server-enforced state transition + atomic cross-department routing.
 * Requires: counter_staff or administrator.
 */
export async function transitionTokenAction(params: {
  tokenId: string
  targetStatus: TokenStatus
  nextService?: 'Discharge' | ServicePoint
  actor?: string
}): Promise<ActionResult<{ assignedCounterName?: string }>> {
  const auth = await requireStaffRole(['counter_staff', 'administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const { data: visitData, error: fetchErr } = await admin
    .from('visits')
    .select('*')
    .eq('token_id', params.tokenId)
    .eq('facility_id', auth.staff.facilityId)
    .single()

  if (fetchErr || !visitData) {
    return { ok: false, error: `Token ${params.tokenId} not found in your facility.` }
  }

  const visit = visitData as DbVisit
  if (!isValidTransition(visit.status, params.targetStatus)) {
    return {
      ok: false,
      error: `Invalid transition: cannot move ${visit.token_id} from ${visit.status} to ${params.targetStatus}.`,
    }
  }

  const [{ data: allVisitsData }, { data: allCountersData }] = await Promise.all([
    admin.from('visits').select('*').eq('facility_id', auth.staff.facilityId),
    admin.from('counters').select('*'),
  ])

  const allVisits = (allVisitsData ?? []) as DbVisit[]
  const allCounters = (allCountersData ?? []) as DbCounter[]
  const tokenObj = dbVisitToToken(visit)
  const allTokens = allVisits.map(dbVisitToToken)

  if (params.targetStatus === 'Called') {
    const conflict = getFamilySyncConflict(tokenObj, allTokens, Date.now())
    if (conflict) {
      return {
        ok: false,
        error: `Family-Sync buffer active: ${conflict.id} (${conflict.group}) is currently ${conflict.status}. Call ${visit.token_id} after the 10–15 min buffer.`,
      }
    }

    const { data: callData, error: callErr } = await admin.rpc('atomic_call_visit', {
      p_token_id: visit.token_id,
      p_actor_id: auth.staff.userId,
    })

    if (callErr) {
      return { ok: false, error: callErr.message }
    }

    const calledRow = Array.isArray(callData) ? callData[0] : callData
    const assignedCounterName = (calledRow as { assigned_counter_name?: string } | null)?.assigned_counter_name ?? ''

    const nowIso = new Date().toISOString()
    const skippedInDept = allVisits.filter(
      (v) =>
        v.id !== visit.id &&
        v.department_name === visit.department_name &&
        v.status === 'Skipped' &&
        v.grace_remaining !== null,
    )
    for (const sk of skippedInDept) {
      const rem = (sk.grace_remaining ?? 1) - 1
      await admin
        .from('visits')
        .update({ grace_remaining: rem > 0 ? rem : 0, updated_at: nowIso })
        .eq('id', sk.id)
    }

    await logAudit(
      admin,
      visit.facility_id,
      auth.staff.displayName,
      'Called',
      `${visit.token_id} moved to Called${assignedCounterName ? ` (${assignedCounterName})` : ''}`,
      'info',
    )

    return {
      ok: true,
      notice: `${visit.token_id} updated to Called.`,
      data: { assignedCounterName },
    }
  }

  const nextRoute = params.nextService ?? 'Discharge'
  const isRouting =
    params.targetStatus === 'Completed' && nextRoute !== 'Discharge' && nextRoute !== visit.department_name
  const nowIso = new Date().toISOString()

  if (
    ['Completed', 'Skipped', 'No-Show', 'Cancelled'].includes(params.targetStatus) &&
    visit.counter_id
  ) {
    const currentCounter = allCounters.find((c) => c.id === visit.counter_id)
    if (currentCounter) {
      const duration = visit.service_started_at
        ? Math.max(2, Math.round((Date.now() - new Date(visit.service_started_at).getTime()) / 60000))
        : 8
      const nextDurations =
        params.targetStatus === 'Completed'
          ? [...(currentCounter.completed_durations ?? []), duration].slice(-12)
          : currentCounter.completed_durations ?? []

      await admin
        .from('counters')
        .update({
          current_visit_id: null,
          completed_durations: nextDurations,
          updated_at: nowIso,
        })
        .eq('id', currentCounter.id)
        .eq('current_visit_id', visit.id)
    }
  }

  if (isRouting) {
    const nextCompleted = [...(visit.completed_departments ?? []), visit.department_name]

    const { data: updatedRows, error: updErr } = await admin
      .from('visits')
      .update({
        department_name: nextRoute,
        status: 'Waiting',
        stepping_out: false,
        stepping_out_at: null,
        grace_remaining: null,
        updated_at: nowIso,
        called_at: null,
        service_started_at: null,
        completed_at: null,
        counter_id: null,
        completed_departments: nextCompleted,
        confirmed_next_department: nextRoute,
      })
      .eq('id', visit.id)
      .eq('status', visit.status)
      .select('id')

    if (updErr || !updatedRows || updatedRows.length === 0) {
      return { ok: false, error: `Concurrency conflict: ${visit.token_id} was already updated by another staff member.` }
    }

    await admin
      .from('queue_entries')
      .update({ left_at: nowIso })
      .eq('visit_id', visit.id)
      .is('left_at', null)

    await admin.from('queue_entries').insert({
      visit_id: visit.id,
      department_name: nextRoute,
    })

    await admin.from('token_events').insert({
      visit_id: visit.id,
      from_status: visit.status,
      to_status: 'Waiting',
      actor_id: auth.staff.userId,
      counter_id: visit.counter_id,
      detail: `Completed ${visit.department_name} and routed atomically to ${nextRoute}`,
    })

    await logAudit(
      admin,
      visit.facility_id,
      auth.staff.displayName,
      'Routed',
      `${visit.token_id} completed ${visit.department_name} and routed atomically to ${nextRoute}`,
      'info',
    )

    return {
      ok: true,
      notice: `${visit.token_id} completed ${visit.department_name} → transferred to ${nextRoute}.`,
    }
  }

  const nextGrace =
    params.targetStatus === 'Skipped'
      ? 2
      : params.targetStatus === 'Waiting' && visit.status === 'Skipped'
        ? Math.max(1, visit.grace_remaining ?? 1)
        : visit.grace_remaining

  const nextCompletedDepts =
    params.targetStatus === 'Completed'
      ? [...(visit.completed_departments ?? []), visit.department_name]
      : visit.completed_departments ?? []

  const { data: updatedRows, error: updErr } = await admin
    .from('visits')
    .update({
      status: params.targetStatus,
      stepping_out: false,
      grace_remaining: nextGrace,
      updated_at: nowIso,
      called_at: visit.called_at,
      service_started_at: params.targetStatus === 'In Service' ? nowIso : visit.service_started_at,
      completed_at: params.targetStatus === 'Completed' ? nowIso : visit.completed_at,
      counter_id: params.targetStatus === 'In Service' ? visit.counter_id : null,
      completed_departments: nextCompletedDepts,
      confirmed_next_department:
        params.targetStatus === 'Completed' ? null : visit.confirmed_next_department,
    })
    .eq('id', visit.id)
    .eq('status', visit.status)
    .select('id')

  if (updErr || !updatedRows || updatedRows.length === 0) {
    return { ok: false, error: `Concurrency conflict: ${visit.token_id} was already updated by another staff member.` }
  }

  if (['Completed', 'Cancelled', 'No-Show'].includes(params.targetStatus)) {
    await admin
      .from('queue_entries')
      .update({ left_at: nowIso })
      .eq('visit_id', visit.id)
      .is('left_at', null)
  }

  const detail =
    params.targetStatus === 'Skipped'
      ? `${visit.token_id} skipped — 2-slot Grace-Window Recall armed`
      : params.targetStatus === 'Waiting' && visit.status === 'Skipped'
        ? `${visit.token_id} recalled into ${visit.department_name} grace slot`
        : `${visit.token_id} moved to ${params.targetStatus}`

  await admin.from('token_events').insert({
    visit_id: visit.id,
    from_status: visit.status,
    to_status: params.targetStatus,
    actor_id: auth.staff.userId,
    counter_id: visit.counter_id,
    detail,
  })

  await logAudit(
    admin,
    visit.facility_id,
    auth.staff.displayName,
    params.targetStatus,
    detail,
    params.targetStatus === 'Skipped' || params.targetStatus === 'No-Show' ? 'warn' : 'info',
  )

  return {
    ok: true,
    notice: `${visit.token_id} updated to ${params.targetStatus}.`,
  }
}

export async function callNextInServiceAction(targetService: ServicePoint): Promise<ActionResult> {
  const auth = await requireStaffRole(['counter_staff', 'administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const { data: visitsData } = await admin
    .from('visits')
    .select('*')
    .eq('facility_id', auth.staff.facilityId)
  const allTokens = ((visitsData ?? []) as DbVisit[]).map(dbVisitToToken)
  const queue = sortServiceQueue(allTokens, targetService)
  const eligible = queue.find((t) => !getFamilySyncConflict(t, allTokens))

  if (!eligible) {
    return { ok: false, error: `No eligible token ready to call in ${targetService}.` }
  }

  return transitionTokenAction({
    tokenId: eligible.id,
    targetStatus: 'Called',
  })
}

/**
 * Patient Safe-Roam toggle (allowed for patients holding a Waiting token).
 */
export async function toggleSteppingOutAction(tokenId: string): Promise<ActionResult> {
  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const { data: visitData } = await admin
    .from('visits')
    .select('*')
    .eq('token_id', tokenId)
    .single()

  if (!visitData) return { ok: false, error: 'Token not found.' }
  const visit = visitData as DbVisit
  if (visit.status !== 'Waiting') {
    return { ok: false, error: 'Safe-Roam is only available while Waiting.' }
  }

  const nextStepping = !visit.stepping_out
  const nowIso = new Date().toISOString()

  await admin
    .from('visits')
    .update({
      stepping_out: nextStepping,
      stepping_out_at: nextStepping ? nowIso : null,
      updated_at: nowIso,
    })
    .eq('id', visit.id)

  await logAudit(
    admin,
    visit.facility_id,
    visit.token_id,
    'Safe-Roam',
    nextStepping ? `${visit.token_id} stepped out (break window active)` : `${visit.token_id} returned to waiting area`,
    nextStepping ? 'warn' : 'info',
  )

  return {
    ok: true,
    notice: nextStepping ? 'Stepping Out active — staff notified.' : 'Welcome back! Staff notified of your return.',
  }
}

export async function overridePriorityAction(params: {
  tokenId: string
  newPriority: PriorityTier
  reason: string
}): Promise<ActionResult> {
  const auth = await requireStaffRole(['counter_staff', 'administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }
  if (!params.reason.trim()) return { ok: false, error: 'Please provide a reason for the priority override.' }

  const { data: visitData } = await admin
    .from('visits')
    .select('*')
    .eq('token_id', params.tokenId)
    .eq('facility_id', auth.staff.facilityId)
    .single()

  if (!visitData) return { ok: false, error: 'Token not found in your facility.' }
  const visit = visitData as DbVisit

  await admin
    .from('visits')
    .update({ priority: params.newPriority, updated_at: new Date().toISOString() })
    .eq('id', visit.id)

  await logAudit(
    admin,
    visit.facility_id,
    auth.staff.displayName,
    'Priority Override',
    `${visit.token_id} set to ${params.newPriority} — Reason: ${params.reason.trim()}`,
    'warn',
  )

  return { ok: true, notice: `Priority updated for ${visit.token_id} and logged to audit trail.` }
}

export async function cycleCounterStatusAction(params: {
  counterId: string
  nextStatus: CounterStatus
}): Promise<ActionResult> {
  const auth = await requireStaffRole(['counter_staff', 'administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const { data: counterData } = await admin
    .from('counters')
    .select('*')
    .eq('id', params.counterId)
    .single()

  if (!counterData) return { ok: false, error: 'Counter not found.' }
  const counter = counterData as DbCounter
  if (counter.status === params.nextStatus) return { ok: true }

  await admin
    .from('counters')
    .update({ status: params.nextStatus, updated_at: new Date().toISOString() })
    .eq('id', counter.id)

  await admin.from('counter_availability_events').insert({
    counter_id: counter.id,
    from_status: counter.status,
    to_status: params.nextStatus,
    actor_id: auth.staff.userId,
    reason: 'Manual toggle from Staff/Admin console',
  })

  await logAudit(
    admin,
    auth.staff.facilityId,
    auth.staff.displayName,
    'Counter Status',
    `${counter.id} (${counter.department_name}) set to ${params.nextStatus}`,
    params.nextStatus === 'Unavailable' ? 'alert' : params.nextStatus === 'Paused' ? 'warn' : 'info',
  )

  return { ok: true, notice: `${counter.name} set to ${params.nextStatus}. Waiting estimates recalculated.` }
}

export async function runAndSaveSimulationAction(
  candidateCounts: Record<ServicePoint, number>,
): Promise<ActionResult<{ result: SimulationResult; simRunId?: string }>> {
  const auth = await requireStaffRole(['administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const [{ data: visitsData }, { data: countersData }] = await Promise.all([
    admin.from('visits').select('*').eq('facility_id', auth.staff.facilityId),
    admin.from('counters').select('*'),
  ])

  const visits = (visitsData ?? []) as DbVisit[]
  const counters = (countersData ?? []) as DbCounter[]
  const idMap = new Map(visits.map((v) => [v.id, v.token_id]))

  const tokens = visits.map(dbVisitToToken)
  const counterModels = counters.map((c) => dbCounterToCounter(c, idMap))
  const res = runCounterfactualSimulation(tokens, counterModels, candidateCounts)

  const { data: simRow } = await admin
    .from('simulation_runs')
    .insert({
      facility_id: auth.staff.facilityId,
      actor_id: auth.staff.userId,
      baseline_metrics: res.baseline,
      candidate_metrics: res.candidate,
      candidate_counts: res.candidateCounts,
      feasible: res.feasible,
      approved: null,
    })
    .select('id')
    .single()

  return {
    ok: true,
    data: { result: res, simRunId: (simRow as { id: string } | null)?.id },
  }
}

export async function approveSimulationAction(params: {
  candidateCounts: Record<ServicePoint, number>
  baselineAvg: number
  candidateAvg: number
  simRunId?: string
}): Promise<ActionResult> {
  const auth = await requireStaffRole(['administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const { data: countersData } = await admin.from('counters').select('*').order('id')
  const counters = (countersData ?? []) as DbCounter[]
  const nowIso = new Date().toISOString()

  for (const svc of SERVICES) {
    const desiredActive = params.candidateCounts[svc] ?? 0
    const sameService = counters.filter((c) => c.department_name === svc)
    for (let i = 0; i < sameService.length; i++) {
      const targetStatus: CounterStatus = i < desiredActive ? 'Active' : 'Paused'
      if (sameService[i].status !== targetStatus) {
        await admin
          .from('counters')
          .update({ status: targetStatus, updated_at: nowIso })
          .eq('id', sameService[i].id)

        await admin.from('counter_availability_events').insert({
          counter_id: sameService[i].id,
          from_status: sameService[i].status,
          to_status: targetStatus,
          actor_id: auth.staff.userId,
          reason: 'Approved from What-If Simulator',
        })
      }
    }
  }

  if (params.simRunId) {
    await admin.from('simulation_runs').update({ approved: true }).eq('id', params.simRunId)
  }

  await logAudit(
    admin,
    auth.staff.facilityId,
    auth.staff.displayName,
    'Sim Approved',
    `Applied candidate counter layout (Avg wait ${params.baselineAvg}m → ${params.candidateAvg}m)`,
    'sim',
  )

  return { ok: true, notice: 'Candidate counter allocation approved and applied to live queues.' }
}

export async function rejectSimulationAction(simRunId?: string): Promise<ActionResult> {
  const auth = await requireStaffRole(['administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  if (simRunId) {
    await admin.from('simulation_runs').update({ approved: false }).eq('id', simRunId)
  }

  await logAudit(
    admin,
    auth.staff.facilityId,
    auth.staff.displayName,
    'Sim Rejected',
    'Candidate counter shift rejected; baseline layout preserved.',
    'info',
  )

  return { ok: true, notice: 'Simulation rejected. Live counters unchanged.' }
}

/**
 * FR-10: Deterministic seed replay persisted into Supabase PostgreSQL.
 * Requires: administrator.
 */
export async function loadSeedAction(seed: SeedName): Promise<ActionResult> {
  const auth = await requireStaffRole(['administrator'])
  if (!auth.ok) return { ok: false, error: auth.error }

  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const facilityId = await ensureFacility(admin, auth.staff.facilityId)
  const seedState = buildSeedState(seed)

  await admin.from('counters').update({ current_visit_id: null }).neq('id', '')
  await admin.from('queue_entries').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  await admin.from('token_events').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  await admin.from('counter_availability_events').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  await admin.from('visits').delete().eq('facility_id', facilityId)
  await admin.from('audit_log').delete().eq('facility_id', facilityId)

  for (const c of seedState.counters) {
    await admin.from('counters').upsert({
      id: c.id,
      department_name: c.service,
      name: c.name,
      status: c.status,
      current_visit_id: null,
      completed_durations: c.completedDurations,
      updated_at: new Date().toISOString(),
    })
  }

  const tokenToUuid = new Map<string, string>()
  for (const t of seedState.tokens) {
    const { data: inserted } = await admin
      .from('visits')
      .insert({
        facility_id: facilityId,
        token_id: t.id,
        passcode: t.code,
        department_name: t.service,
        priority: t.priority,
        family_group: t.group,
        status: t.status,
        stepping_out: t.steppingOut,
        stepping_out_at: t.steppingOutAt ? new Date(t.steppingOutAt).toISOString() : null,
        grace_remaining: t.graceRemaining,
        created_at: new Date(t.created).toISOString(),
        updated_at: new Date(t.updated).toISOString(),
        called_at: t.calledAt ? new Date(t.calledAt).toISOString() : null,
        service_started_at: t.serviceStartedAt ? new Date(t.serviceStartedAt).toISOString() : null,
        completed_at: t.completedAt ? new Date(t.completedAt).toISOString() : null,
        counter_id: t.counterId,
        family_offset_min: t.familyOffsetMin,
        completed_departments: t.completedServices,
        confirmed_next_department: t.confirmedNextService,
      })
      .select('id, token_id')
      .single()

    if (inserted) {
      const row = inserted as { id: string; token_id: string }
      tokenToUuid.set(row.token_id, row.id)
      if (['Registered', 'Waiting', 'Called', 'In Service', 'Skipped'].includes(t.status)) {
        await admin.from('queue_entries').insert({
          visit_id: row.id,
          department_name: t.service,
        })
      }
    }
  }

  for (const c of seedState.counters) {
    if (c.currentTokenId && tokenToUuid.has(c.currentTokenId)) {
      await admin
        .from('counters')
        .update({ current_visit_id: tokenToUuid.get(c.currentTokenId) })
        .eq('id', c.id)
    }
  }

  for (const a of seedState.audit) {
    await admin.from('audit_log').insert({
      facility_id: facilityId,
      actor: a.actor,
      action: a.action,
      detail: a.detail,
      kind: a.kind,
      created_at: new Date(a.timestamp).toISOString(),
    })
  }

  return {
    ok: true,
    notice: `Deterministic seed "${seed}" loaded into Supabase across all connected devices.`,
  }
}

/**
 * Privacy-safe caregiver lookup by 6-char Pass-Code (returns limited fields only via RPC).
 */
export async function lookupByPasscodeAction(query: string): Promise<ActionResult<{ token: Token | null }>> {
  const admin = getSupabaseAdmin()
  if (!admin) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' }

  const clean = query.trim().toUpperCase()
  if (!clean) return { ok: true, data: { token: null } }

  const { data, error } = await admin.rpc('lookup_visit_by_passcode', { p_query: clean })
  if (error) return { ok: false, error: error.message }

  const row = Array.isArray(data) ? data[0] : data
  if (!row) return { ok: true, data: { token: null } }

  const r = row as {
    token_id: string
    passcode: string
    department_name: ServicePoint
    priority: PriorityTier
    status: TokenStatus
    stepping_out: boolean
    grace_remaining: number | null
    created_at: string
    updated_at: string
    called_at: string | null
    counter_id: string | null
    completed_departments: string[]
    confirmed_next_department: string | null
  }

  return {
    ok: true,
    data: {
      token: {
        id: r.token_id,
        code: r.passcode,
        service: r.department_name,
        priority: r.priority,
        group: '',
        status: r.status,
        steppingOut: r.stepping_out,
        steppingOutAt: null,
        graceRemaining: r.grace_remaining,
        created: new Date(r.created_at).getTime(),
        updated: new Date(r.updated_at).getTime(),
        calledAt: r.called_at ? new Date(r.called_at).getTime() : null,
        serviceStartedAt: null,
        completedAt: null,
        counterId: r.counter_id,
        familyOffsetMin: 0,
        completedServices: (r.completed_departments ?? []) as ServicePoint[],
        confirmedNextService: (r.confirmed_next_department ?? null) as ServicePoint | null,
      },
    },
  }
}
