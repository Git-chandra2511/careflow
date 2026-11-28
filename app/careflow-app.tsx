'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Clock3,
  Columns2,
  Copy,
  Eye,
  HeartHandshake,
  LayoutDashboard,
  ListChecks,
  Monitor,
  Pause,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Ticket,
  UserRoundPlus,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  XCircle,
} from 'lucide-react'
import {
  SERVICES,
  estimateWaitForToken,
  evaluateSurgeStatus,
  formatTimeLabel,
  getFamilySyncConflict,
  isValidTransition,
  runCounterfactualSimulation,
  sortActiveQueueDisplay,
  sortServiceQueue,
  timeAgoLabel,
} from '@/lib/careflow-engine'
import { announceTokenCall, triggerQuietZonePulse } from '@/lib/careflow-media'
import { generatePassCode } from '@/lib/careflow-store'
import { useCareFlowRealtime } from '@/lib/hooks/use-careflow-realtime'
import {
  approveSimulationAction,
  callNextInServiceAction,
  cycleCounterStatusAction,
  loadSeedAction,
  lookupByPasscodeAction,
  overridePriorityAction,
  registerVisitAction,
  rejectSimulationAction,
  runAndSaveSimulationAction,
  toggleSteppingOutAction,
  transitionTokenAction,
} from '@/app/actions/queue-actions'
import type {
  AuditEntry,
  CareFlowState,
  CounterStatus,
  PriorityTier,
  SeedName,
  ServicePoint,
  SimulationResult,
  Token,
  TokenStatus,
} from '@/lib/careflow-types'

type ViewId = 'desk' | 'patient' | 'staff' | 'admin' | 'hall'

const TABS: { id: ViewId; label: string; icon: typeof UserRoundPlus }[] = [
  { id: 'desk', label: 'Registration Desk', icon: UserRoundPlus },
  { id: 'patient', label: 'Patient Token', icon: Ticket },
  { id: 'staff', label: 'Staff Console', icon: ListChecks },
  { id: 'admin', label: 'Admin Dashboard', icon: LayoutDashboard },
  { id: 'hall', label: 'Waiting Hall TV', icon: Monitor },
]

const SEEDS: SeedName[] = ['Normal Flow', 'Sudden OPD Surge', 'Counter Outage']

const statusClass = (status: string) => status.toLowerCase().replaceAll(' ', '-')

export default function CareFlowApp() {
  const {
    state,
    hydrated,
    demoMode,
    setDemoMode,
    supabaseReady,
    connected,
    syncError,
    staffSession,
    signOutStaff,
    refreshSupabase,
    setSelectedTokenId,
    setActiveSeedLabel,
    commitLocalState: commitState,
    resetLocalSeed,
  } = useCareFlowRealtime()

  // Navigation & split-screen demo mode
  const [activeTab, setActiveTab] = useState<ViewId>('desk')
  const [splitMode, setSplitMode] = useState(false)
  const [secondaryTab, setSecondaryTab] = useState<ViewId>('hall')

  // Registration form state + validation
  const [service, setService] = useState<ServicePoint>('General Consultation')
  const [priority, setPriority] = useState<PriorityTier>('Normal')
  const [group, setGroup] = useState('')
  const [formError, setFormError] = useState('')
  const registrationLock = useRef(false)

  // Patient view state
  const [lookup, setLookup] = useState('')
  const [lookupResult, setLookupResult] = useState<Token | null>(null)
  const [quietZone, setQuietZone] = useState(false)

  // Staff console state
  const [staffFilter, setStaffFilter] = useState<'All services' | ServicePoint>('All services')
  const [routeTargets, setRouteTargets] = useState<Record<string, 'Discharge' | ServicePoint>>({})
  const [overrideTokenId, setOverrideTokenId] = useState<string | null>(null)
  const [overridePriority, setOverridePriority] = useState<PriorityTier>('Senior / Assisted')
  const [overrideReason, setOverrideReason] = useState('')

  // Admin & Simulator state
  const [candidateCounts, setCandidateCounts] = useState<Record<ServicePoint, number>>({
    Registration: 2,
    'General Consultation': 2,
    Diagnostics: 1,
    Pharmacy: 2,
  })
  const [simResult, setSimResult] = useState<SimulationResult | null>(null)
  const [simRunId, setSimRunId] = useState<string | undefined>(undefined)
  const [selectedSeed, setSelectedSeed] = useState<SeedName>('Normal Flow')

  // TV & notifications
  const [sound, setSound] = useState(true)
  const [notice, setNotice] = useState('')

  // Sync candidateCounts when counters hydrate
  useEffect(() => {
    if (!hydrated) return
    setCandidateCounts({
      Registration: state.counters.filter((c) => c.service === 'Registration' && c.status === 'Active').length,
      'General Consultation': state.counters.filter((c) => c.service === 'General Consultation' && c.status === 'Active').length,
      Diagnostics: state.counters.filter((c) => c.service === 'Diagnostics' && c.status === 'Active').length,
      Pharmacy: state.counters.filter((c) => c.service === 'Pharmacy' && c.status === 'Active').length,
    })
  }, [hydrated])

  const pushAudit = (
    audit: AuditEntry[],
    actor: string,
    action: string,
    detail: string,
    kind: AuditEntry['kind'] = 'info',
  ): AuditEntry[] => {
    const now = Date.now()
    return [
      {
        id: `aud-${now}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        timeLabel: formatTimeLabel(now),
        actor,
        action,
        detail,
        kind,
      },
      ...audit,
    ].slice(0, 40)
  }

  const surgeStatus = useMemo(() => evaluateSurgeStatus(state.tokens, state.counters), [state.tokens, state.counters])

  const currentToken = useMemo(
    () => state.tokens.find((t) => t.id === state.selectedTokenId) ?? state.tokens[0] ?? null,
    [state.tokens, state.selectedTokenId],
  )

  const currentWait = useMemo(
    () => (currentToken ? estimateWaitForToken(currentToken, state.tokens, state.counters) : null),
    [currentToken, state.tokens, state.counters],
  )

  // Trigger Quiet-Zone vibration when token is Called or <= 2 away
  useEffect(() => {
    if (!quietZone || !currentToken || !currentWait) return
    if (currentToken.status === 'Called' || currentWait.patientsAhead <= 2) {
      triggerQuietZonePulse()
    }
  }, [quietZone, currentToken?.status, currentWait?.patientsAhead])

  // FR-01 & FR-02: Idempotent Registration with inline validation
  const handleRegister = async () => {
    setFormError('')
    if (!service) {
      setFormError('Please select a valid department / service point.')
      return
    }
    const cleanGroup = group.trim().toUpperCase()
    if (cleanGroup && !/^[A-Z0-9-]{3,12}$/.test(cleanGroup)) {
      setFormError('Family-Sync Group ID must be 3–12 alphanumeric characters (e.g. FAM-08).')
      return
    }
    if (registrationLock.current) {
      setNotice('Duplicate submit blocked — that visit was just registered.')
      return
    }
    registrationLock.current = true
    window.setTimeout(() => {
      registrationLock.current = false
    }, 4000)

    if (!demoMode && supabaseReady) {
      const idempotencyKey = `reg-${service}-${cleanGroup || 'none'}-${Math.floor(Date.now() / 4000)}`
      const res = await registerVisitAction({
        service,
        priority,
        group: cleanGroup,
        idempotencyKey,
      })
      if (!res.ok) {
        setFormError(res.error ?? 'Failed to register visit.')
        return
      }
      if (res.data?.token) {
        setSelectedTokenId(res.data.token.id)
      }
      setGroup('')
      setNotice(res.notice ?? 'Visit registered.')
      await refreshSupabase()
      return
    }

    const now = Date.now()
    const maxNum = Math.max(109, ...state.tokens.map((t) => Number(t.id.split('-')[1]) || 0))
    const newId = `OPD-${maxNum + 1}`
    const code = generatePassCode(state.tokens.map((t) => t.code))
    const hasFamilyBefore =
      cleanGroup !== '' &&
      state.tokens.some(
        (t) =>
          t.group.toUpperCase() === cleanGroup &&
          ['Registered', 'Waiting', 'Called', 'In Service'].includes(t.status),
      )

    const newToken: Token = {
      id: newId,
      code,
      service,
      priority,
      group: cleanGroup,
      status: 'Waiting',
      steppingOut: false,
      steppingOutAt: null,
      graceRemaining: null,
      created: now,
      updated: now,
      calledAt: null,
      serviceStartedAt: null,
      completedAt: null,
      counterId: null,
      familyOffsetMin: hasFamilyBefore ? 12 : 0,
      completedServices: [],
      confirmedNextService: null,
    }

    commitState((prev) => ({
      ...prev,
      tokens: [...prev.tokens, newToken],
      selectedTokenId: newId,
      audit: pushAudit(
        prev.audit,
        'Desk',
        'Registered',
        `${newId} (${code}) registered for ${service} · ${priority}${cleanGroup ? ` · Group ${cleanGroup}` : ''}`,
      ),
    }))
    setGroup('')
    setNotice(`Visit registered — ${newId} (Pass-Code ${code}) is ready.`)
  }

  // FR-03, FR-04, FR-06, FR-07: Strict State Transitions + Routing + Family-Sync + Grace Recall
  const transitionToken = async (
    tokenId: string,
    targetStatus: TokenStatus,
    options?: { nextService?: 'Discharge' | ServicePoint; actor?: string },
  ) => {
    const token = state.tokens.find((t) => t.id === tokenId)
    if (!token) return
    if (!isValidTransition(token.status, targetStatus)) {
      setNotice(`Invalid transition: cannot move ${token.id} from ${token.status} to ${targetStatus}.`)
      return
    }

    const nextRoute = options?.nextService ?? routeTargets[tokenId] ?? 'Discharge'

    if (!demoMode && supabaseReady) {
      const res = await transitionTokenAction({
        tokenId,
        targetStatus,
        nextService: nextRoute,
        actor: options?.actor,
      })
      if (!res.ok) {
        setNotice(res.error ?? 'Transition failed.')
        return
      }
      if (targetStatus === 'Called') {
        announceTokenCall(token.id, token.service, res.data?.assignedCounterName ?? null, sound)
      }
      setNotice(res.notice ?? `${token.id} updated.`)
      await refreshSupabase()
      return
    }

    const now = Date.now()

    // Family-Sync non-overlap check when Calling
    if (targetStatus === 'Called') {
      const conflict = getFamilySyncConflict(token, state.tokens, now)
      if (conflict) {
        setNotice(
          `Family-Sync buffer active: ${conflict.id} (${conflict.group}) is currently ${conflict.status}. Call ${token.id} after the 10–15 min buffer.`,
        )
        return
      }
    }

    // Find an available active counter for Called
    let assignedCounterId = token.counterId
    let assignedCounterName = ''
    if (targetStatus === 'Called') {
      const freeCounter =
        state.counters.find((c) => c.service === token.service && c.status === 'Active' && !c.currentTokenId) ??
        state.counters.find((c) => c.service === token.service && c.status === 'Active')
      if (!freeCounter) {
        setNotice(`No Active counter available at ${token.service}. Activate a counter first.`)
        return
      }
      assignedCounterId = freeCounter.id
      assignedCounterName = freeCounter.name
    }

    // Handle Completed + optional Next-Department Routing (FR-03 Single-Active-Queue Rule)
    const isRouting = targetStatus === 'Completed' && nextRoute !== 'Discharge' && nextRoute !== token.service

    commitState((prev) => {
      const nextCounters = prev.counters.map((c) => {
        if (targetStatus === 'Called' && c.id === assignedCounterId) {
          return { ...c, currentTokenId: token.id }
        }
        if (
          (targetStatus === 'Completed' || targetStatus === 'Skipped' || targetStatus === 'No-Show' || targetStatus === 'Cancelled') &&
          c.currentTokenId === token.id
        ) {
          const duration = token.serviceStartedAt ? Math.max(2, Math.round((now - token.serviceStartedAt) / 60000)) : 8
          return {
            ...c,
            currentTokenId: null,
            completedDurations: targetStatus === 'Completed' ? [...c.completedDurations, duration].slice(-12) : c.completedDurations,
          }
        }
        return c
      })

      const nextTokens = prev.tokens.map((t) => {
        if (t.id !== tokenId) {
          if (targetStatus === 'Called' && t.service === token.service && t.status === 'Skipped' && t.graceRemaining !== null) {
            const rem = t.graceRemaining - 1
            return { ...t, graceRemaining: rem > 0 ? rem : 0 }
          }
          return t
        }

        if (isRouting) {
          return {
            ...t,
            service: nextRoute as ServicePoint,
            status: 'Waiting' as TokenStatus,
            steppingOut: false,
            steppingOutAt: null,
            graceRemaining: null,
            updated: now,
            calledAt: null,
            serviceStartedAt: null,
            completedAt: null,
            counterId: null,
            completedServices: [...t.completedServices, t.service],
            confirmedNextService: nextRoute as ServicePoint,
          }
        }

        return {
          ...t,
          status: targetStatus,
          steppingOut: false,
          graceRemaining:
            targetStatus === 'Skipped'
              ? 2
              : targetStatus === 'Waiting' && token.status === 'Skipped'
                ? Math.max(1, token.graceRemaining ?? 1)
                : targetStatus === 'Called'
                  ? null
                  : t.graceRemaining,
          updated: now,
          calledAt: targetStatus === 'Called' ? now : t.calledAt,
          serviceStartedAt: targetStatus === 'In Service' ? now : t.serviceStartedAt,
          completedAt: targetStatus === 'Completed' ? now : t.completedAt,
          counterId: targetStatus === 'Called' ? assignedCounterId : targetStatus === 'In Service' ? t.counterId : null,
          completedServices: targetStatus === 'Completed' ? [...t.completedServices, t.service] : t.completedServices,
          confirmedNextService: targetStatus === 'Completed' ? null : t.confirmedNextService,
        }
      })

      const detail = isRouting
        ? `${token.id} completed ${token.service} and routed atomically to ${nextRoute}`
        : targetStatus === 'Skipped'
          ? `${token.id} skipped — 2-slot Grace-Window Recall armed`
          : targetStatus === 'Waiting' && token.status === 'Skipped'
            ? `${token.id} recalled into ${token.service} grace slot`
            : `${token.id} moved to ${targetStatus}${assignedCounterName ? ` (${assignedCounterName})` : ''}`

      return {
        ...prev,
        tokens: nextTokens,
        counters: nextCounters,
        audit: pushAudit(
          prev.audit,
          options?.actor ?? 'Staff',
          isRouting ? 'Routed' : targetStatus,
          detail,
          targetStatus === 'Skipped' || targetStatus === 'No-Show' ? 'warn' : 'info',
        ),
      }
    })

    if (targetStatus === 'Called') {
      announceTokenCall(token.id, token.service, assignedCounterName, sound)
    }

    setNotice(
      isRouting
        ? `${token.id} completed ${token.service} → transferred to ${nextRoute}.`
        : `${token.id} updated to ${targetStatus}.`,
    )
  }

  const callNextInService = async (targetService: ServicePoint) => {
    if (!demoMode && supabaseReady) {
      const res = await callNextInServiceAction(targetService)
      setNotice(res.ok ? res.notice ?? 'Next token called.' : res.error ?? 'Unable to call next token.')
      if (res.ok) await refreshSupabase()
      return
    }
    const queue = sortServiceQueue(state.tokens, targetService)
    const eligible = queue.find((t) => !getFamilySyncConflict(t, state.tokens))
    if (!eligible) {
      setNotice(`No eligible token ready to call in ${targetService}.`)
      return
    }
    transitionToken(eligible.id, 'Called', { actor: 'Staff Console' })
  }

  const toggleSteppingOut = async (token: Token) => {
    if (!demoMode && supabaseReady) {
      const res = await toggleSteppingOutAction(token.id)
      setNotice(res.ok ? res.notice ?? 'Safe-Roam updated.' : res.error ?? 'Failed to update Safe-Roam.')
      if (res.ok) await refreshSupabase()
      return
    }
    const nextStepping = !token.steppingOut
    commitState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === token.id
          ? { ...t, steppingOut: nextStepping, steppingOutAt: nextStepping ? Date.now() : null, updated: Date.now() }
          : t,
      ),
      audit: pushAudit(
        prev.audit,
        token.id,
        'Safe-Roam',
        nextStepping ? `${token.id} stepped out (break window active)` : `${token.id} returned to waiting area`,
        nextStepping ? 'warn' : 'info',
      ),
    }))
    setNotice(nextStepping ? 'Stepping Out active — staff notified.' : 'Welcome back! Staff notified of your return.')
  }

  const applyPriorityOverride = async () => {
    if (!overrideTokenId || !overrideReason.trim()) {
      setNotice('Please provide a reason for the priority override.')
      return
    }
    if (!demoMode && supabaseReady) {
      const res = await overridePriorityAction({
        tokenId: overrideTokenId,
        newPriority: overridePriority,
        reason: overrideReason,
      })
      setNotice(res.ok ? res.notice ?? 'Priority updated.' : res.error ?? 'Failed to update priority.')
      if (res.ok) {
        setOverrideTokenId(null)
        setOverrideReason('')
        await refreshSupabase()
      }
      return
    }
    commitState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === overrideTokenId ? { ...t, priority: overridePriority, updated: Date.now() } : t,
      ),
      audit: pushAudit(
        prev.audit,
        'Staff Supervisor',
        'Priority Override',
        `${overrideTokenId} set to ${overridePriority} — Reason: ${overrideReason.trim()}`,
        'warn',
      ),
    }))
    setNotice(`Priority updated for ${overrideTokenId} and logged to audit trail.`)
    setOverrideTokenId(null)
    setOverrideReason('')
  }

  const cycleCounterStatus = async (counterId: string, nextStatus: CounterStatus) => {
    const counter = state.counters.find((c) => c.id === counterId)
    if (!counter || counter.status === nextStatus) return
    if (!demoMode && supabaseReady) {
      const res = await cycleCounterStatusAction({ counterId, nextStatus })
      setNotice(res.ok ? res.notice ?? 'Counter updated.' : res.error ?? 'Failed to update counter.')
      if (res.ok) await refreshSupabase()
      return
    }
    commitState((prev) => ({
      ...prev,
      counters: prev.counters.map((c) => (c.id === counterId ? { ...c, status: nextStatus } : c)),
      audit: pushAudit(
        prev.audit,
        'Staff/Admin',
        'Counter Status',
        `${counter.id} (${counter.service}) set to ${nextStatus}`,
        nextStatus === 'Unavailable' ? 'alert' : nextStatus === 'Paused' ? 'warn' : 'info',
      ),
    }))
    setNotice(`${counter.name} set to ${nextStatus}. Waiting estimates recalculated.`)
  }

  const handleRunSimulation = async () => {
    if (!demoMode && supabaseReady) {
      const res = await runAndSaveSimulationAction(candidateCounts)
      if (res.ok && res.data) {
        setSimResult(res.data.result)
        setSimRunId(res.data.simRunId)
        return
      }
    }
    const res = runCounterfactualSimulation(state.tokens, state.counters, candidateCounts)
    setSimResult(res)
  }

  const handleApproveSimulation = async () => {
    if (!simResult || !simResult.feasible) return
    if (!demoMode && supabaseReady) {
      const res = await approveSimulationAction({
        candidateCounts: simResult.candidateCounts,
        baselineAvg: simResult.baseline.avgWaitMins,
        candidateAvg: simResult.candidate.avgWaitMins,
        simRunId,
      })
      setNotice(res.ok ? res.notice ?? 'Approved.' : res.error ?? 'Approval failed.')
      setSimResult(null)
      setSimRunId(undefined)
      if (res.ok) await refreshSupabase()
      return
    }
    commitState((prev) => {
      const updatedCounters = prev.counters.map((c) => {
        const desiredActive = simResult.candidateCounts[c.service] ?? 0
        const sameService = prev.counters.filter((x) => x.service === c.service)
        const idx = sameService.findIndex((x) => x.id === c.id)
        const shouldBeActive = idx < desiredActive
        return { ...c, status: (shouldBeActive ? 'Active' : 'Paused') as CounterStatus }
      })
      return {
        ...prev,
        counters: updatedCounters,
        audit: pushAudit(
          prev.audit,
          'Administrator',
          'Sim Approved',
          `Applied candidate counter layout (Avg wait ${simResult.baseline.avgWaitMins}m → ${simResult.candidate.avgWaitMins}m)`,
          'sim',
        ),
      }
    })
    setNotice('Candidate counter allocation approved and applied to live queues.')
    setSimResult(null)
  }

  const handleRejectSimulation = async () => {
    if (!simResult) return
    if (!demoMode && supabaseReady) {
      const res = await rejectSimulationAction(simRunId)
      setNotice(res.ok ? res.notice ?? 'Simulation rejected.' : res.error ?? 'Failed.')
      setSimResult(null)
      setSimRunId(undefined)
      await refreshSupabase()
      return
    }
    commitState((prev) => ({
      ...prev,
      audit: pushAudit(
        prev.audit,
        'Administrator',
        'Sim Rejected',
        'Candidate counter shift rejected; baseline layout preserved.',
        'info',
      ),
    }))
    setSimResult(null)
    setNotice('Simulation rejected. Live counters unchanged.')
  }

  const handleLoadSeed = async (seed: SeedName) => {
    setSelectedSeed(seed)
    setActiveSeedLabel(seed)
    setSimResult(null)
    setSimRunId(undefined)

    if (!demoMode && supabaseReady) {
      const res = await loadSeedAction(seed)
      setNotice(res.ok ? res.notice ?? `Seed "${seed}" loaded.` : res.error ?? 'Seed load failed.')
      await refreshSupabase()
      return
    }

    const next = resetLocalSeed(seed)
    setCandidateCounts({
      Registration: next.counters.filter((c) => c.service === 'Registration' && c.status === 'Active').length,
      'General Consultation': next.counters.filter((c) => c.service === 'General Consultation' && c.status === 'Active').length,
      Diagnostics: next.counters.filter((c) => c.service === 'Diagnostics' && c.status === 'Active').length,
      Pharmacy: next.counters.filter((c) => c.service === 'Pharmacy' && c.status === 'Active').length,
    })
    setNotice(`Deterministic seed "${seed}" replayed across all 5 synchronized views.`)
  }

  const copySlip = async (token: Token) => {
    const text = `CareFlow Token ${token.id} · ${token.service} · Pass-Code ${token.code}`
    try {
      await navigator.clipboard.writeText(text)
      setNotice('Token slip copied to clipboard.')
    } catch {
      setNotice(text)
    }
  }

  const lookupToken = async () => {
    if (!demoMode && supabaseReady) {
      const res = await lookupByPasscodeAction(lookup)
      setLookupResult(res.data?.token ?? null)
      return
    }
    const q = lookup.trim().toLowerCase()
    const found = state.tokens.find((t) => t.code.toLowerCase() === q || t.id.toLowerCase() === q) ?? null
    setLookupResult(found)
  }

  const waitingTokens = useMemo(
    () => state.tokens.filter((t) => t.status === 'Waiting' || t.status === 'Registered'),
    [state.tokens],
  )
  const completedCount = useMemo(() => state.tokens.filter((t) => t.status === 'Completed').length, [state.tokens])
  const publicQueueTokens = useMemo(
    () => sortActiveQueueDisplay(state.tokens, 'All services').filter((t) => ['Waiting', 'Called', 'In Service'].includes(t.status)),
    [state.tokens],
  )

  const renderView = (view: ViewId) => {
    if (view === 'desk') {
      return (
        <section className="desk-grid">
          <div className="card registration-card">
            <div className="card-heading">
              <div>
                <div className="section-kicker">NEW VISIT · FR-01 / FR-02</div>
                <h2>Register synthetic visit</h2>
                <p>Issue a unique Token ID &amp; 6-char Caregiver Pass-Code.</p>
              </div>
              <span className="step-icon">
                <Plus size={19} />
              </span>
            </div>

            <div className="form-field">
              <label htmlFor="service">Department / service point</label>
              <div className="select-wrap">
                <select id="service" value={service} onChange={(e) => setService(e.target.value as ServicePoint)}>
                  {SERVICES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="priority">
                Staff-assigned priority <span className="optional">Explicit human selection</span>
              </label>
              <div className="select-wrap">
                <select id="priority" value={priority} onChange={(e) => setPriority(e.target.value as PriorityTier)}>
                  <option value="Normal">Normal</option>
                  <option value="Senior / Assisted">Senior / Assisted</option>
                  <option value="Staff-flagged urgent">Staff-flagged urgent</option>
                </select>
                <ChevronDown size={16} />
              </div>
              <small className="field-hint">Priority is staff-assigned only; CareFlow never diagnoses.</small>
            </div>

            <div className="form-field">
              <label htmlFor="group">
                Family-Sync Group ID <span className="optional">Optional</span>
              </label>
              <input
                id="group"
                placeholder="e.g. FAM-08"
                value={group}
                onChange={(e) => {
                  setGroup(e.target.value)
                  if (formError) setFormError('')
                }}
              />
              <small className="field-hint">Linked family tokens are buffered by 10–15 min to prevent overlap.</small>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <button className="button-primary full-button" onClick={handleRegister}>
              <Plus size={17} /> Register visit <ArrowRight size={16} />
            </button>
            <div className="secure-note">
              <ShieldCheck size={14} /> Synthetic demo data only · No names or medical records collected.
            </div>
          </div>

          <div className="desk-right">
            <div className="metric-row">
              <Metric label="In queue" value={String(waitingTokens.length).padStart(2, '0')} detail="Across 4 service points" icon={<Users size={18} />} />
              <Metric
                label="Active counters"
                value={`${state.counters.filter((c) => c.status === 'Active').length}/${state.counters.length}`}
                detail={surgeStatus.isSurge ? 'Surge threshold crossed' : 'Normal capacity'}
                icon={<Activity size={18} />}
              />
              <Metric label="Completed" value={String(completedCount).padStart(2, '0')} detail="Live session completions" icon={<Check size={18} />} />
            </div>

            <div className="card queue-card">
              <div className="queue-title">
                <div>
                  <div className="section-kicker">LIVE OVERVIEW</div>
                  <h2>Queue by service point</h2>
                </div>
                <button className="text-button" onClick={() => setActiveTab('staff')}>
                  Staff console <ArrowRight size={14} />
                </button>
              </div>
              <div className="queue-list">
                {SERVICES.map((item, index) => {
                  const q = sortServiceQueue(state.tokens, item)
                  const activeC = state.counters.filter((c) => c.service === item && c.status === 'Active').length
                  return (
                    <div className="queue-row" key={item}>
                      <div className="service-icon">
                        {index === 0 ? <Ticket size={17} /> : index === 1 ? <HeartHandshake size={17} /> : index === 2 ? <Activity size={17} /> : <Plus size={17} />}
                      </div>
                      <div className="queue-name">
                        <b>{item}</b>
                        <span>
                          {q[0] ? `Next · ${q[0].id}` : 'Ready'} · {activeC} active counter{activeC === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div className="queue-bar">
                        <i style={{ width: `${Math.min(100, q.length * 18 + 8)}%` }} />
                      </div>
                      <span className="queue-count">
                        {String(q.length).padStart(2, '0')} <small>waiting</small>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="card event-card">
              <div className="event-top">
                <div>
                  <div className="section-kicker">ACTIVITY</div>
                  <h2>Latest audit events</h2>
                </div>
                <span className="activity-live">
                  <i /> LIVE
                </span>
              </div>
              <div className="event-list">
                {state.audit.slice(0, 4).map((ev, idx) => (
                  <div className="event-row" key={ev.id}>
                    <span className={`event-dot event-dot-${idx % 3}`} />
                    <span>
                      <b>{ev.action}:</b> {ev.detail} · <small>{ev.timeLabel}</small>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {currentToken && (
            <div className="card generated-slip">
              <div className="slip-lead">
                <span className="slip-icon">
                  <Ticket size={18} />
                </span>
                <div>
                  <div className="section-kicker">SELECTED / LATEST TOKEN SLIP</div>
                  <h2>{currentToken.id}</h2>
                </div>
                <span className={`status-badge ${statusClass(currentToken.status)}`}>{currentToken.status}</span>
              </div>
              <div className="slip-body">
                <div className="slip-details">
                  <div>
                    <span>Service point</span>
                    <b>{currentToken.service}</b>
                  </div>
                  <div>
                    <span>Caregiver Pass-Code</span>
                    <b className="pass-code">{currentToken.code}</b>
                  </div>
                  <div>
                    <span>Priority Tier</span>
                    <b>{currentToken.priority}</b>
                  </div>
                  <div>
                    <span>Estimated Wait</span>
                    <b>{currentWait?.label ?? '—'}</b>
                  </div>
                </div>
                <div className="fake-qr" aria-label="Decorative simulated QR code">
                  <div className="qr-grid" />
                </div>
              </div>
              <div className="slip-actions">
                <button className="button-outline" onClick={() => copySlip(currentToken)}>
                  <Copy size={15} /> Copy slip
                </button>
                <button className="button-outline" onClick={() => window.print()}>
                  <Printer size={15} /> Print slip
                </button>
                <button className="button-outline" onClick={() => setActiveTab('patient')}>
                  <Eye size={15} /> Open Patient View
                </button>
                <span className="slip-help">Seed: {state.activeSeed}</span>
              </div>
            </div>
          )}
        </section>
      )
    }

    if (view === 'patient') {
      const canSafeRoam = currentWait !== null && (currentWait.minMins > 20 || currentWait.pointMins > 20)
      const isThreeAwayAlert = Boolean(currentToken?.steppingOut && currentWait && currentWait.patientsAhead <= 3 && currentToken.status === 'Waiting')
      const quietStateClass = !quietZone
        ? ''
        : currentToken?.status === 'Called'
          ? 'quiet-called'
          : currentWait && currentWait.patientsAhead <= 2 && currentToken?.status === 'Waiting'
            ? 'quiet-amber'
            : 'quiet-blue'

      return (
        <section className={`patient-layout ${quietStateClass}`}>
          <div className="patient-main">
            {isThreeAwayAlert && (
              <div className="surge-banner warn" role="alert">
                <AlertTriangle size={18} />
                <div>
                  <b>3 tokens away — return now!</b>
                  <span>Your turn at {currentToken?.service} is approaching. Please head back to the waiting hall.</span>
                </div>
              </div>
            )}

            <div className={`card patient-card ${quietStateClass}`}>
              <div className="patient-card-top">
                <span className="section-kicker">YOUR VISIT AT A GLANCE</span>
                <div className="patient-top-controls">
                  <button
                    className={`quiet-toggle ${quietZone ? 'active' : ''}`}
                    onClick={() => setQuietZone(!quietZone)}
                  >
                    <Eye size={14} /> {quietZone ? 'Quiet-Zone ON' : 'Quiet-Zone Mode'}
                  </button>
                  <select
                    aria-label="Switch active token"
                    className="token-switcher"
                    value={currentToken?.id ?? ''}
                    onChange={(e) => setSelectedTokenId(e.target.value)}
                  >
                    {state.tokens.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id} ({t.service})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="patient-token-label">YOUR TOKEN</div>
              <div className="patient-token">{currentToken?.id ?? '—'}</div>

              <div className="patient-service">
                <span className="service-icon">
                  <Activity size={17} />
                </span>
                <span>
                  <b>{currentToken?.service}</b>
                  <small>
                    Pass-Code: {currentToken?.code} {currentToken?.group ? `· Family Group ${currentToken.group}` : ''}
                  </small>
                </span>
                <span className={`status-badge ${statusClass(currentToken?.steppingOut ? 'Stepping out' : currentToken?.status ?? 'Waiting')}`}>
                  {currentToken?.steppingOut ? 'Stepping Out' : currentToken?.status}
                </span>
              </div>

              <div className="wait-panel">
                <div>
                  <span className="section-kicker">ESTIMATED WAIT (FR-05)</span>
                  <strong>{currentWait?.label ?? '—'}</strong>
                  <small>
                    {currentWait?.insufficientData
                      ? 'Fewer than 2 completed samples recorded at this service point.'
                      : `${currentWait?.patientsAhead ?? 0} ahead · ${currentWait?.activeCounters ?? 0} active counter(s) · ~${currentWait?.avgDuration ?? 0}m avg`}
                  </small>
                </div>
                <div className="wait-illustration">
                  <Clock3 size={24} />
                  <span>Last updated {currentWait ? timeAgoLabel(currentWait.lastUpdated) : 'just now'}</span>
                </div>
              </div>

              {quietZone && (
                <div className={`quiet-beacon-bar ${quietStateClass}`}>
                  <b>
                    {currentToken?.status === 'Called'
                      ? 'FLASHING GREEN — YOUR TOKEN IS CALLED! PROCEED NOW'
                      : currentWait && currentWait.patientsAhead <= 2
                        ? 'PULSING AMBER — ALMOST YOUR TURN (≤ 2 TOKENS AWAY)'
                        : 'CALM BLUE — SAFE WAIT IN PROGRESS'}
                  </b>
                </div>
              )}

              {(canSafeRoam || currentToken?.steppingOut) && currentToken?.status === 'Waiting' && (
                <div className="safe-roam">
                  <div className="safe-icon">
                    <HeartHandshake size={19} />
                  </div>
                  <div>
                    <b>
                      Safe-Roam Break Window Unlocked <span>~12 min safe break</span>
                    </b>
                    <p>Wait exceeds 20 mins. Tap &ldquo;Stepping Out&rdquo; below so staff see your amber clock badge.</p>
                  </div>
                </div>
              )}

              <div className="next-step">
                <span className="next-step-icon">
                  <ArrowRight size={16} />
                </span>
                <div>
                  <b>What happens next</b>
                  <p>
                    {currentToken?.status === 'Called'
                      ? `Please proceed immediately to ${currentToken.service} (${currentToken.counterId ?? 'Assigned Counter'}).`
                      : currentToken?.status === 'In Service'
                        ? 'You are currently in service. Staff may route you to Diagnostics or Pharmacy next without a new token.'
                        : currentToken?.status === 'Skipped'
                          ? `You were skipped while away. Grace-Window Recall (${currentToken.graceRemaining ?? 0} slots left) is active.`
                          : currentToken?.status === 'Completed'
                            ? 'This OPD visit is complete. Thank you.'
                            : 'Stay nearby or use Safe-Roam if wait > 20 mins.'}
                  </p>
                </div>
              </div>

              <div className="patient-last-updated">
                <span>
                  Last updated {currentToken ? formatTimeLabel(currentToken.updated) : '—'} ({currentToken ? timeAgoLabel(currentToken.updated) : '—'})
                </span>
                <button className="text-button" onClick={() => setNotice('Patient view is synced in real time.')}>
                  Sync check <RotateCcw size={13} />
                </button>
              </div>
            </div>

            <div className="card patient-actions-card">
              <div>
                <h3>Safe-Roam Break Window</h3>
                <p>
                  {canSafeRoam || currentToken?.steppingOut
                    ? 'Let staff know if you are stepping away briefly. Your queue position is preserved.'
                    : 'Unlocks automatically when estimated wait exceeds 20 minutes.'}
                </p>
              </div>
              <button
                className="button-primary"
                disabled={!currentToken || currentToken.status !== 'Waiting' || (!canSafeRoam && !currentToken.steppingOut)}
                onClick={() => currentToken && toggleSteppingOut(currentToken)}
              >
                {currentToken?.steppingOut ? "I'm Back" : 'Stepping Out'} <ArrowRight size={15} />
              </button>
            </div>
          </div>

          <aside className="patient-aside">
            <div className="card lookup-card">
              <div className="lookup-icon">
                <Search size={19} />
              </div>
              <h2>Caregiver Pass-Code Lookup</h2>
              <p>Enter the 6-char pass-code (e.g. CF-892K) to track a loved one&apos;s queue progress privately.</p>
              <label htmlFor="passcode">Caregiver pass-code</label>
              <div className="lookup-input">
                <input
                  id="passcode"
                  placeholder="e.g. CF-892K"
                  value={lookup}
                  onChange={(e) => setLookup(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') lookupToken()
                  }}
                />
                <button onClick={lookupToken} aria-label="Look up pass-code">
                  <ArrowRight size={17} />
                </button>
              </div>
              {lookupResult ? (
                <div className="lookup-result">
                  <b>
                    {lookupResult.id} · {lookupResult.code}
                  </b>
                  <span>
                    {lookupResult.service} · {lookupResult.status}
                  </span>
                  <button
                    onClick={() => {
                      setSelectedTokenId(lookupResult.id)
                      setNotice(`Switched to ${lookupResult.id}.`)
                    }}
                  >
                    Load into Patient View →
                  </button>
                </div>
              ) : (
                lookup && <small className="lookup-error">No matching pass-code found. Check the slip and try again.</small>
              )}
              <div className="lookup-privacy">
                <ShieldCheck size={15} /> Zero patient names or medical conditions exposed.
              </div>
            </div>

            <div className="card visit-path-card">
              <div className="section-kicker">VISIT PATH PREVIEW</div>
              <h3>Confirmed Department Routing</h3>
              {currentToken && (
                <div className="visit-path-list">
                  {currentToken.completedServices.map((doneSvc, idx) => (
                    <div className="visit-path-item done" key={`${doneSvc}-${idx}`}>
                      <span className="vp-dot">
                        <Check size={11} />
                      </span>
                      <div>
                        <b>{doneSvc}</b>
                        <small>Completed</small>
                      </div>
                    </div>
                  ))}
                  <div className="visit-path-item current">
                    <span className="vp-dot">•</span>
                    <div>
                      <b>{currentToken.service}</b>
                      <small>Current ({currentToken.status})</small>
                    </div>
                  </div>
                  <div className={`visit-path-item ${currentToken.confirmedNextService ? 'confirmed' : 'pending'}`}>
                    <span className="vp-dot">→</span>
                    <div>
                      <b>{currentToken.confirmedNextService ?? 'Pending staff confirmation'}</b>
                      <small>
                        {currentToken.confirmedNextService
                          ? 'Confirmed by staff routing'
                          : 'Next department appears only after staff confirm'}
                      </small>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="card steps-card">
              <div className="section-kicker">VISIT JOURNEY (FR-04)</div>
              <h3>Strict state progression</h3>
              <div className="journey">
                {(['Registered', 'Waiting', 'Called', 'In Service', 'Completed'] as TokenStatus[]).map((step, index) => {
                  const order: Record<string, number> = {
                    Registered: 1,
                    Waiting: 2,
                    Skipped: 2,
                    Called: 3,
                    'In Service': 4,
                    Completed: 5,
                  }
                  const reached = (order[currentToken?.status ?? 'Waiting'] ?? 0) >= index + 1
                  return (
                    <div className={`journey-step ${reached ? 'done' : ''}`} key={step}>
                      <span>{reached ? <Check size={12} /> : index + 1}</span>
                      <b>{step}</b>
                    </div>
                  )
                })}
              </div>
            </div>
          </aside>
        </section>
      )
    }

    if (view === 'staff') {
      const visibleTokens = sortActiveQueueDisplay(state.tokens, staffFilter)

      return (
        <section className="staff-view">
          {surgeStatus.isSurge && (
            <div className="surge-banner alert" role="alert">
              <AlertTriangle size={18} />
              <div>
                <b>Surge Alert Active:</b>
                <span>{surgeStatus.reasons.join(' · ')}</span>
              </div>
            </div>
          )}

          <div className="staff-toolbar">
            <div className="filter-pills">
              {(['All services', ...SERVICES] as const).map((item) => (
                <button
                  key={item}
                  onClick={() => setStaffFilter(item)}
                  className={staffFilter === item ? 'selected' : ''}
                >
                  {item}
                </button>
              ))}
            </div>
            <div className="staff-quick-actions">
              {staffFilter !== 'All services' && (
                <button className="button-primary" onClick={() => callNextInService(staffFilter)}>
                  Call Next in {staffFilter} <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="card counter-strip-card">
            <div className="table-heading compact">
              <div>
                <div className="section-kicker">COUNTER AVAILABILITY CONTROLS (FR-08)</div>
                <h2>Live service counters — toggle to recalculate downstream waits</h2>
              </div>
            </div>
            <div className="counter-grid">
              {state.counters
                .filter((c) => staffFilter === 'All services' || c.service === staffFilter)
                .map((counter) => (
                  <div className={`counter-tile status-${counter.status.toLowerCase()}`} key={counter.id}>
                    <div className="counter-tile-top">
                      <b>{counter.id}</b>
                      <span className={`status-badge ${statusClass(counter.status)}`}>{counter.status}</span>
                    </div>
                    <small>{counter.name} · {counter.service}</small>
                    <div className="counter-current">
                      {counter.currentTokenId ? `Serving: ${counter.currentTokenId}` : 'Idle'}
                    </div>
                    <div className="counter-btns">
                      <button
                        className={counter.status === 'Active' ? 'active-btn' : ''}
                        onClick={() => cycleCounterStatus(counter.id, 'Active')}
                        title="Set Active"
                      >
                        <Play size={11} /> Active
                      </button>
                      <button
                        className={counter.status === 'Paused' ? 'paused-btn' : ''}
                        onClick={() => cycleCounterStatus(counter.id, 'Paused')}
                        title="Set Paused"
                      >
                        <Pause size={11} /> Pause
                      </button>
                      <button
                        className={counter.status === 'Unavailable' ? 'unavail-btn' : ''}
                        onClick={() => cycleCounterStatus(counter.id, 'Unavailable')}
                        title="Set Unavailable"
                      >
                        <XCircle size={11} /> Off
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>

          {overrideTokenId && (
            <div className="card override-modal">
              <div className="override-row">
                <b>Manual Priority Override for {overrideTokenId}</b>
                <select value={overridePriority} onChange={(e) => setOverridePriority(e.target.value as PriorityTier)}>
                  <option value="Normal">Normal</option>
                  <option value="Senior / Assisted">Senior / Assisted</option>
                  <option value="Staff-flagged urgent">Staff-flagged urgent</option>
                </select>
                <input
                  placeholder="Required audit reason (e.g. Mobility assistance requested)"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
                <button className="button-primary" onClick={applyPriorityOverride}>
                  Save Override
                </button>
                <button className="button-outline" onClick={() => setOverrideTokenId(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="card staff-table-card">
            <div className="table-heading">
              <div>
                <div className="section-kicker">LIVE QUEUE · FIFO BY PRIORITY TIER</div>
                <h2>Active tokens ({visibleTokens.length})</h2>
              </div>
              <span className="live-pill">
                <i /> Single-Active-Queue Enforced
              </span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>TOKEN</th>
                    <th>SERVICE POINT</th>
                    <th>PRIORITY</th>
                    <th>FAMILY SYNC</th>
                    <th>EST. WAIT</th>
                    <th>STATUS</th>
                    <th>ACTIONS &amp; ROUTING</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTokens.map((token) => {
                    const est = estimateWaitForToken(token, state.tokens, state.counters)
                    const nextRoute = routeTargets[token.id] ?? 'Discharge'
                    return (
                      <tr key={token.id}>
                        <td>
                          <b className="token-cell">{token.id}</b>
                          {token.steppingOut && (
                            <span className="amber-clock-badge" title="Patient is Stepping Out">
                              <Clock3 size={11} /> Stepping Out
                            </span>
                          )}
                        </td>
                        <td>{token.service}</td>
                        <td>
                          <span className={`priority-label ${token.priority === 'Normal' ? '' : 'priority-highlight'}`}>
                            {token.priority}
                          </span>
                          <button
                            className="tiny-link"
                            onClick={() => {
                              setOverrideTokenId(token.id)
                              setOverridePriority(token.priority)
                            }}
                          >
                            Override
                          </button>
                        </td>
                        <td>{token.group || '—'}</td>
                        <td>{est.insufficientData ? '20–40m (low data)' : `${est.minMins}–${est.maxMins}m`}</td>
                        <td>
                          <span className={`status-badge ${statusClass(token.status)}`}>{token.status}</span>
                          {token.status === 'Skipped' && token.graceRemaining !== null && (
                            <div className="grace-note">Grace: {token.graceRemaining} slots</div>
                          )}
                        </td>
                        <td>
                          <div className="table-action-group">
                            {(token.status === 'Waiting' || token.status === 'Registered') && (
                              <>
                                <button className="table-action" onClick={() => transitionToken(token.id, 'Called')}>
                                  Call <ArrowRight size={12} />
                                </button>
                                <button className="skip-action" onClick={() => transitionToken(token.id, 'Skipped')}>
                                  Skip
                                </button>
                              </>
                            )}
                            {token.status === 'Called' && (
                              <>
                                <button className="table-action" onClick={() => transitionToken(token.id, 'In Service')}>
                                  Start Service
                                </button>
                                <button className="skip-action" onClick={() => transitionToken(token.id, 'Skipped')}>
                                  Skip (Grace)
                                </button>
                                <button className="skip-action" onClick={() => transitionToken(token.id, 'No-Show')}>
                                  No-Show
                                </button>
                              </>
                            )}
                            {token.status === 'In Service' && (
                              <>
                                <select
                                  aria-label={`Next department for ${token.id}`}
                                  className="route-select"
                                  value={nextRoute}
                                  onChange={(e) =>
                                    setRouteTargets((prev) => ({
                                      ...prev,
                                      [token.id]: e.target.value as 'Discharge' | ServicePoint,
                                    }))
                                  }
                                >
                                  <option value="Discharge">Complete (Discharge)</option>
                                  {SERVICES.filter((s) => s !== token.service).map((s) => (
                                    <option key={s} value={s}>
                                      Route → {s}
                                    </option>
                                  ))}
                                </select>
                                <button className="table-action" onClick={() => transitionToken(token.id, 'Completed')}>
                                  Complete
                                </button>
                              </>
                            )}
                            {token.status === 'Skipped' && (
                              <>
                                <button className="table-action" onClick={() => transitionToken(token.id, 'Waiting')}>
                                  Recall (Grace)
                                </button>
                                <button className="skip-action" onClick={() => transitionToken(token.id, 'No-Show')}>
                                  No-Show
                                </button>
                              </>
                            )}
                            <button className="skip-action" onClick={() => transitionToken(token.id, 'Cancelled')}>
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="table-foot">
              <ShieldCheck size={14} /> Token IDs only — no patient names or medical conditions stored or displayed.
            </div>
          </div>
        </section>
      )
    }

    if (view === 'admin') {
      const liveSim = runCounterfactualSimulation(state.tokens, state.counters, candidateCounts)
      return (
        <section className="admin-view">
          {surgeStatus.isSurge && (
            <div className="surge-banner alert" role="alert">
              <AlertTriangle size={18} />
              <div>
                <b>OPD Surge Alert:</b>
                <span>{surgeStatus.reasons.join(' · ')}. Test a counter shift in the What-If Simulator below.</span>
              </div>
            </div>
          )}

          <div className="admin-stats">
            <Metric label="Active queue" value={String(waitingTokens.length).padStart(2, '0')} detail="Waiting across 4 points" icon={<Users size={18} />} />
            <Metric label="Baseline Avg Wait" value={`${liveSim.baseline.avgWaitMins} min`} detail="Deterministic model" icon={<Clock3 size={18} />} />
            <Metric label="Baseline P90 Wait" value={`${liveSim.baseline.p90WaitMins} min`} detail="90th percentile wait" icon={<Activity size={18} />} />
            <Metric label="Throughput" value={`${liveSim.baseline.throughputPerHour}/hr`} detail="Projected patients/hr" icon={<Sparkles size={18} />} />
          </div>

          <div className="card seed-replay-card">
            <div className="seed-replay-row">
              <div>
                <div className="section-kicker">DETERMINISTIC DEMO REPLAY (FR-10)</div>
                <h2>Preset Synthetic Scenarios</h2>
                <p>Replay saved event-log seeds deterministically for judge verification.</p>
              </div>
              <div className="seed-buttons">
                {SEEDS.map((seed) => (
                  <button
                    key={seed}
                    className={state.activeSeed === seed ? 'button-primary' : 'button-outline'}
                    onClick={() => handleLoadSeed(seed)}
                  >
                    <RotateCcw size={13} /> {seed}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="admin-grid">
            <div className="card throughput-card">
              <div className="table-heading">
                <div>
                  <div className="section-kicker">DEPARTMENT CONGESTION &amp; STAFFING</div>
                  <h2>Crowded Queues &amp; Counter Availability</h2>
                </div>
                <span className="period-chip">Seed: {state.activeSeed}</span>
              </div>
              <div className="congestion-list">
                {SERVICES.map((svc) => {
                  const waiting = state.tokens.filter((t) => t.service === svc && t.status === 'Waiting').length
                  const svcCounters = state.counters.filter((c) => c.service === svc)
                  const active = svcCounters.filter((c) => c.status === 'Active').length
                  const pct = Math.min(100, waiting * 18)
                  return (
                    <div className="congestion-row" key={svc}>
                      <div className="congestion-meta">
                        <b>{svc}</b>
                        <span>
                          {waiting} waiting · {active}/{svcCounters.length} active counters
                        </span>
                      </div>
                      <div className="congestion-bar">
                        <i
                          className={active === 0 && waiting > 0 ? 'bar-danger' : waiting >= 4 ? 'bar-warn' : 'bar-ok'}
                          style={{ width: `${Math.max(8, pct)}%` }}
                        />
                      </div>
                      <div className="admin-counter-pills">
                        {svcCounters.map((c) => (
                          <button
                            key={c.id}
                            className={`admin-ctr-pill ${statusClass(c.status)}`}
                            onClick={() =>
                              cycleCounterStatus(
                                c.id,
                                c.status === 'Active' ? 'Paused' : c.status === 'Paused' ? 'Unavailable' : 'Active',
                              )
                            }
                            title="Click to cycle Active / Paused / Unavailable"
                          >
                            {c.id}: {c.status}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="card simulator-card">
              <div className="sim-icon">
                <Sparkles size={18} />
              </div>
              <div className="section-kicker">COUNTERFACTUAL SIMULATOR (FR-09)</div>
              <h2>What-If Counter Allocation</h2>
              <p>Compare Baseline vs. Candidate counter counts on identical synthetic demand before approving.</p>

              <div className="sim-sliders">
                {SERVICES.map((svc) => {
                  const maxCompatible = state.counters.filter((c) => c.service === svc).length
                  return (
                    <div className="sim-slider-row" key={svc}>
                      <label htmlFor={`sim-${svc}`}>{svc}</label>
                      <input
                        id={`sim-${svc}`}
                        type="range"
                        min={0}
                        max={maxCompatible}
                        value={Math.min(maxCompatible, candidateCounts[svc])}
                        onChange={(e) => {
                          const val = Number(e.target.value)
                          setCandidateCounts((prev) => ({ ...prev, [svc]: val }))
                          setSimResult(null)
                        }}
                      />
                      <span>
                        {Math.min(maxCompatible, candidateCounts[svc])}/{maxCompatible} ctr
                      </span>
                    </div>
                  )
                })}
              </div>

              <button className="button-primary full-button" onClick={handleRunSimulation}>
                Run Deterministic Simulation <ArrowRight size={15} />
              </button>

              {simResult && (
                <div className={`sim-comparison ${simResult.feasible ? 'feasible' : 'infeasible'}`}>
                  <p className="sim-summary">{simResult.reason}</p>
                  <div className="sim-table">
                    <div>
                      <span>Metric</span>
                      <b>Baseline</b>
                      <b>Candidate</b>
                    </div>
                    <div>
                      <span>Avg Wait</span>
                      <b>{simResult.baseline.avgWaitMins}m</b>
                      <b>{simResult.candidate.avgWaitMins}m</b>
                    </div>
                    <div>
                      <span>P90 Wait</span>
                      <b>{simResult.baseline.p90WaitMins}m</b>
                      <b>{simResult.candidate.p90WaitMins}m</b>
                    </div>
                    <div>
                      <span>Throughput</span>
                      <b>{simResult.baseline.throughputPerHour}/hr</b>
                      <b>{simResult.candidate.throughputPerHour}/hr</b>
                    </div>
                  </div>
                  <div className="sim-approval-actions">
                    <button
                      className="button-primary"
                      disabled={!simResult.feasible}
                      onClick={handleApproveSimulation}
                    >
                      <Check size={14} /> Approve Change
                    </button>
                    <button className="button-outline" onClick={handleRejectSimulation}>
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="card event-card admin-events">
            <div className="event-top">
              <div>
                <div className="section-kicker">CHRONOLOGICAL AUDIT TRAIL</div>
                <h2>System &amp; Staff Event Log ({state.audit.length})</h2>
              </div>
              <button className="text-button" onClick={() => handleLoadSeed(selectedSeed)}>
                Replay {selectedSeed} <RotateCcw size={14} />
              </button>
            </div>
            <div className="event-list">
              {state.audit.slice(0, 10).map((ev) => (
                <div className="event-row" key={ev.id}>
                  <span className={`event-dot ${ev.kind === 'alert' ? 'dot-alert' : ev.kind === 'warn' ? 'dot-warn' : ''}`} />
                  <span>
                    <b>[{ev.timeLabel}] {ev.actor} · {ev.action}:</b> {ev.detail}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )
    }

    // Waiting Hall TV Display
    const activeCalled = state.tokens.filter((t) => t.status === 'Called')
    const primaryCalled = activeCalled[0] ?? state.tokens.find((t) => t.status === 'In Service') ?? null

    return (
      <section className="hall-view">
        <div className="hall-controls">
          <div>
            <span className="live-pill">
              <i /> PUBLIC TV DISPLAY
            </span>
            <span className="hall-privacy">
              <ShieldCheck size={15} /> Privacy-safe · Token IDs &amp; counters only
            </span>
          </div>
          <div className="hall-btn-group">
            {primaryCalled && (
              <button
                className="button-outline"
                onClick={() => announceTokenCall(primaryCalled.id, primaryCalled.service, primaryCalled.counterId, true)}
              >
                <Volume2 size={15} /> Test Voice Callout
              </button>
            )}
            <button className="button-outline" onClick={() => setSound(!sound)}>
              {sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
              {sound ? 'Voice Callouts On' : 'Voice Callouts Muted'}
            </button>
          </div>
        </div>

        <div className="tv-screen">
          <div className="tv-header">
            <div className="tv-brand">
              <span className="brand-mark">
                <Activity size={20} />
              </span>
              <span>
                <b>careflow</b>
                <small>NORTHSTAR MEDICAL CENTER · OPD WAITING HALL</small>
              </span>
            </div>
            <div className="tv-time">
              <b>{formatTimeLabel(state.lastUpdated)}</b>
              <span>LIVE QUEUE BOARD</span>
            </div>
          </div>

          <div className="now-serving">
            <div>
              <span className="tv-eyebrow">NOW SERVING</span>
              <div className="tv-current">{primaryCalled?.id ?? '—'}</div>
              <span className="tv-service">
                {primaryCalled
                  ? `${primaryCalled.service} · Counter ${primaryCalled.counterId ?? 'Assigned'}`
                  : 'Waiting for next call'}
              </span>
            </div>
            <div className="tv-call-indicator">
              <i /> PLEASE PROCEED
            </div>
          </div>

          <div className="tv-queues">
            <div className="tv-queue-heading">
              <span>TOKEN</span>
              <span>SERVICE POINT</span>
              <span>STATUS</span>
            </div>
            {publicQueueTokens.slice(0, 6).map((token) => (
              <div className="tv-queue-row" key={token.id}>
                <b>{token.id}</b>
                <span>
                  {token.service} {token.counterId ? `(${token.counterId})` : ''}
                </span>
                <span className={`tv-status ${token.status === 'Called' ? 'tv-called' : ''}`}>{token.status}</span>
              </div>
            ))}
          </div>

          <div className="tv-footer">
            <span>
              <Wifi size={14} /> Synchronized across all OPD desks
            </span>
            <span>Zero names or clinical data displayed</span>
          </div>
        </div>
        <p className="hall-disclaimer">
          <ShieldCheck size={15} /> Privacy-safe public display: never shows patient names, pass-codes, or medical conditions.
        </p>
      </section>
    )
  }

  return (
    <div className="app-shell has-sidebar">
      <aside className="sidebar" aria-label="Primary navigation">
        <a
          className="brand sidebar-brand"
          href="#desk"
          aria-label="CareFlow home"
          onClick={(e) => {
            e.preventDefault()
            setActiveTab('desk')
          }}
        >
          <span className="brand-mark">
            <Activity size={21} strokeWidth={2.6} />
          </span>
          <span>
            <b>careflow</b>
            <small>OUTPATIENT FLOW</small>
          </span>
        </a>

        <nav className="sidebar-nav" aria-label="Application views">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`sidebar-nav-item ${activeTab === id ? 'active' : ''}`}
              onClick={() => setActiveTab(id)}
            >
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <small>FACILITY</small>
          <b>Northstar Medical Center</b>
        </div>
      </aside>

      <div className="workspace-shell">
        <header className="topbar">
          <div className="topbar-title-group">
            <strong>{TABS.find((t) => t.id === activeTab)?.label}</strong>
          </div>

          <div className="top-actions">
            <button
              className={`button-outline split-btn ${splitMode ? 'active-split' : ''}`}
              onClick={() => setSplitMode(!splitMode)}
              title="Toggle Split-Screen Judge Demo Mode"
            >
              <Columns2 size={15} /> {splitMode ? 'Single View' : 'Split Demo'}
            </button>
            <button
              className="button-outline"
              onClick={() => handleLoadSeed('Normal Flow')}
              title="Instant reset to Normal Flow seed"
            >
              <RotateCcw size={14} /> Reset
            </button>
            <span className="live-pill">
              <i />{' '}
              {demoMode
                ? 'Demo Mode'
                : syncError
                  ? 'Connection Failed'
                  : connected
                    ? 'Connected to Supabase'
                    : 'Connecting...'}
            </span>
          </div>
        </header>

      <main className={`main-content ${splitMode ? 'split-enabled' : ''}`}>
        <div className="privacy-note">
          <ShieldCheck size={15} />
          <span>
            {!demoMode && supabaseReady
              ? connected && !syncError
                ? 'Connected to Supabase (PostgreSQL + Realtime) · Synthetic data only.'
                : `Supabase Connection Issue (${syncError ?? 'Not connected'}) · Check .env.local or migrations.`
              : 'Demo Mode (localStorage) · Synthetic data only · Configure .env.local for Supabase multi-device sync.'}
          </span>
          <span className="privacy-separator">·</span>
          <span>Seed: {state.activeSeed}</span>
          {supabaseReady && !demoMode && (
            <>
              <span className="privacy-separator">·</span>
              {staffSession ? (
                <span>
                  Signed in: <b>{staffSession.displayName}</b> ({staffSession.role}){' '}
                  <button className="tiny-link" onClick={signOutStaff}>
                    Sign Out
                  </button>
                </span>
              ) : (
                <a className="tiny-link" href="/login">
                  Staff Sign-In
                </a>
              )}
            </>
          )}
          {supabaseReady && (
            <>
              <span className="privacy-separator">·</span>
              <button
                className="tiny-link"
                onClick={() => {
                  setDemoMode(!demoMode)
                  setNotice(!demoMode ? 'Switched to offline Demo Mode (localStorage).' : 'Switched to Live Supabase Realtime.')
                }}
              >
                {demoMode ? 'Switch to Live Supabase' : 'Switch to Demo Mode'}
              </button>
            </>
          )}
        </div>

        <div className="judge-demo-bar">
          <span className="judge-label">JUDGE DEMO CONTROLS:</span>
          <button className="button-outline" onClick={() => handleLoadSeed('Normal Flow')}>
            <RotateCcw size={13} /> Reset
          </button>
          <button className="button-outline" onClick={() => handleLoadSeed('Sudden OPD Surge')}>
            <AlertTriangle size={13} /> Patient Surge
          </button>
          <button className="button-outline" onClick={() => handleLoadSeed('Counter Outage')}>
            <XCircle size={13} /> Counter Unavailable
          </button>
          <button
            className="button-outline"
            onClick={() => {
              setActiveTab('staff')
              setSecondaryTab('hall')
              setSplitMode(true)
            }}
          >
            <Columns2 size={13} /> Split: Staff + TV
          </button>
          <button
            className="button-outline"
            onClick={() => {
              setActiveTab('patient')
              setSecondaryTab('staff')
              setSplitMode(true)
            }}
          >
            <Columns2 size={13} /> Split: Patient + Staff
          </button>
        </div>

        <div className="page-heading">
          <div>
            <div className="eyebrow">
              HD-01 PROTOTYPE <span>•</span> TEAM POOKIE CODER
            </div>
            <h1>{TABS.find((t) => t.id === activeTab)?.label}</h1>
            <p className="subheading">5 synchronized views · real-time queue &amp; counterfactual simulation.</p>
          </div>
          {splitMode && (
            <div className="heading-side">
              <label className="split-select-label">
                Right Pane View:
                <select value={secondaryTab} onChange={(e) => setSecondaryTab(e.target.value as ViewId)}>
                  {TABS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>

        {notice && (
          <div role="status" className="toast">
            <Check size={16} />
            <span>{notice}</span>
            <button onClick={() => setNotice('')} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}

        {splitMode ? (
          <div className="split-grid">
            <div className="split-pane">{renderView(activeTab)}</div>
            <div className="split-pane">{renderView(secondaryTab)}</div>
          </div>
        ) : (
          renderView(activeTab)
        )}
      </main>

      <footer className="app-footer">
        <span>© 2026 CareFlow · Team Pookie Coder (Leader: Chandra Kumar Choubey) · HD-01</span>
        <span>
          {!demoMode && supabaseReady
            ? 'Supabase PostgreSQL + Realtime synchronized · Synthetic demo data'
            : 'Offline Demo Mode (localStorage) · Synthetic demo data'}
        </span>
      </footer>
      </div>
    </div>
  )
}

function Metric({
  label,
  value,
  detail,
  icon,
}: {
  label: string
  value: string
  detail: string
  icon: React.ReactNode
}) {
  return (
    <div className="card metric-card">
      <div className="metric-top">
        <span>{label}</span>
        <i>{icon}</i>
      </div>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  )
}
