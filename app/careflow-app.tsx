'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Check,
  LayoutDashboard,
  ListChecks,
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Palette,
  RefreshCw,
  ScanFace,
  SlidersHorizontal,
  Ticket,
  UserRoundPlus,
  X,
} from 'lucide-react'
import {
  SERVICES,
  estimateWaitForToken,
  evaluateSurgeStatus,
  formatTimeLabel,
  getFamilySyncConflict,
  isConsultationService,
  isValidTransition,
  runCounterfactualSimulation,

  sortServiceQueue,
} from '@/lib/careflow-engine'
import { announceTokenCall, triggerQuietZonePulse } from '@/lib/careflow-media'
import { generatePassCode } from '@/lib/careflow-store'
import { useCareFlowRealtime } from '@/lib/hooks/use-careflow-realtime'
import type {
  AuditEntry,
  CounterStatus,
  PriorityTier,
  SeedName,
  ServicePoint,
  SimulationResult,
  Token,
  TokenStatus,
} from '@/lib/careflow-types'
import {
  approveSimulationAction,
  callNextInServiceAction,
  createVisitForExistingKioskProfileAction,
  cycleCounterStatusAction,
  exitPatientAccessAction,
  listStaffPatientProfilesAction,
  loadSeedAction,
  lookupByPasscodeAction,
  offerDoctorReassignmentAction,
  overridePriorityAction,
  registerKioskProfileVisitAction,
  registerVisitAction,
  rejectSimulationAction,
  respondDoctorReassignmentAction,
  runAndSaveSimulationAction,
  setKioskDemoModeAction,
  toggleSteppingOutAction,
  transitionTokenAction,
  updateDoctorAvailabilityAction,
  upsertDoctorAction,
  verifyAndRelinkProfileAction,
} from '@/app/actions/queue-actions'
import { AdminView } from '@/components/careflow/AdminView'
import { DemoControlsDrawer } from '@/components/careflow/DemoControlsDrawer'
import { FaceKioskView, type RelinkedProfileCandidate } from '@/components/careflow/FaceKioskView'
import { PatientView } from '@/components/careflow/PatientView'
import {
  ACTIVE_KIOSK_STATUSES,
  generateRandomPatientCode,
  removeEnrolmentBySubjectKey,
  validateProfileInputs,
  type FaceEnrolment,
} from '@/lib/face-kiosk'
import { RegistrationView } from '@/components/careflow/RegistrationView'
import { StaffView } from '@/components/careflow/StaffView'
import { ConnectionPill } from '@/components/careflow/StatusBadge'
import { TopCommandStrip } from '@/components/careflow/TopCommandStrip'
import { WaitingHallTvView } from '@/components/careflow/WaitingHallTvView'

type ViewId = 'desk' | 'patient' | 'staff' | 'admin' | 'kiosk' | 'hall'
type ThemeId = 'teal' | 'night' | 'ivory' | 'cobalt' | 'emerald' | 'obsidian'

const THEMES: { id: ThemeId; label: string }[] = [
  { id: 'teal', label: 'Clinical Teal' },
  { id: 'cobalt', label: 'Royal Cobalt' },
  { id: 'emerald', label: 'Emerald Care' },
  { id: 'ivory', label: 'Calm Daylight' },
  { id: 'night', label: 'Night Shift' },
  { id: 'obsidian', label: 'Obsidian Indigo' },
]

const TABS: { id: ViewId; label: string; title: string; shortLabel: string; icon: typeof UserRoundPlus }[] = [
  { id: 'admin', label: 'Overview', title: 'Hospital overview', shortLabel: 'Overview', icon: LayoutDashboard },
  { id: 'desk', label: 'Registration', title: 'Registration Desk', shortLabel: 'Register', icon: UserRoundPlus },
  { id: 'patient', label: 'Patient Dashboard', title: 'Patient Dashboard', shortLabel: 'Patient', icon: Ticket },
  { id: 'staff', label: 'Staff Console', title: 'Staff Console', shortLabel: 'Staff', icon: ListChecks },
  { id: 'kiosk', label: 'Face Kiosk (Demo)', title: 'Experimental face-access demo', shortLabel: 'Kiosk', icon: ScanFace },
  { id: 'hall', label: 'Waiting Hall', title: 'Waiting Hall TV', shortLabel: 'TV', icon: Monitor },
]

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

  const [activeTab, setActiveTab] = useState<ViewId>('desk')
  const [lockedPatientTokenId, setLockedPatientTokenId] = useState<string | null>(null)
  const [theme, setTheme] = useState<ThemeId>('teal')
  const [splitMode, setSplitMode] = useState(false)
  const [secondaryTab, setSecondaryTab] = useState<ViewId>('hall')
  const [demoOpen, setDemoOpen] = useState(false)
  const [faceDemoEnabled, setFaceDemoEnabled] = useState(false)
  const [faceRoster, setFaceRoster] = useState<FaceEnrolment[]>([])
  const [relinkedProfile, setRelinkedProfile] = useState<RelinkedProfileCandidate | null>(null)
  const [staffVisitProfiles, setStaffVisitProfiles] = useState<
    Record<string, { patientCode: string; fullName: string; dateOfBirth: string }>
  >({})
  const [localDemoProfiles, setLocalDemoProfiles] = useState<
    { id: string; patientCode: string; fullName: string; dateOfBirth: string }[]
  >([])
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null)
  const mobileCloseBtnRef = useRef<HTMLButtonElement | null>(null)

  // Support ?view=admin / ?view=patient&token=... and restore saved UI theme
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const v = params.get('view') as ViewId | null
    const tokParam = params.get('token')
    if (v && TABS.some((t) => t.id === v)) {
      setActiveTab(v)
    }
    try {
      const locked = tokParam || window.sessionStorage.getItem('careflow_locked_token')
      if (locked && v === 'patient') {
        setLockedPatientTokenId(locked)
        setSelectedTokenId(locked)
      }
      const savedTheme = window.localStorage.getItem('careflow_theme') as ThemeId | null
      if (savedTheme && THEMES.some((t) => t.id === savedTheme)) {
        setTheme(savedTheme)
        document.documentElement.dataset.theme = savedTheme
      }
    } catch {
      // ignore
    }
  }, [setSelectedTokenId])

  const handleExitPatientView = async () => {
    setLockedPatientTokenId(null)
    setLookup('')
    setLookupResult(null)
    setLookupSearched(false)
    try {
      window.sessionStorage.removeItem('careflow_locked_token')
    } catch {
      // ignore
    }
    await exitPatientAccessAction()
    window.location.href = '/login'
  }

  const selectTheme = (next: ThemeId) => {
    setTheme(next)
    document.documentElement.dataset.theme = next
    try {
      window.localStorage.setItem('careflow_theme', next)
    } catch {
      // ignore
    }
  }

  // Registration state
  const [service, setService] = useState<ServicePoint>('General Consultation')
  const [priority, setPriority] = useState<PriorityTier>('Normal')
  const [group, setGroup] = useState('')
  const [preferredDoctorId, setPreferredDoctorId] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const registrationLock = useRef(false)

  // Patient view state
  const [lookup, setLookup] = useState('')
  const [lookupResult, setLookupResult] = useState<Token | null>(null)
  const [lookupSearched, setLookupSearched] = useState(false)
  const [quietZone, setQuietZone] = useState(false)

  // Staff console state
  const [staffFilter, setStaffFilter] = useState<'All services' | ServicePoint>('All services')
  const [doctorFilter, setDoctorFilter] = useState<string>('all')

  // Admin & Simulator state
  const [candidateCounts, setCandidateCounts] = useState<Record<ServicePoint, number>>({
    Registration: 2,
    'General Consultation': 2,
    Diagnostics: 1,
    Pharmacy: 2,
  })
  const [simResult, setSimResult] = useState<SimulationResult | null>(null)
  const [simRunId, setSimRunId] = useState<string | undefined>(undefined)

  // Notifications, pending locks, and realtime row highlight tracking
  const [sound, setSound] = useState(true)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string; retry?: () => void } | null>(null)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [highlightedTokenIds, setHighlightedTokenIds] = useState<Set<string>>(new Set())
  const prevTokensSnapshot = useRef<Map<string, string>>(new Map())

  useEffect(() => {
    if (!hydrated) return
    setCandidateCounts({
      Registration: state.counters.filter((c) => c.service === 'Registration' && c.status === 'Active').length,
      'General Consultation': state.counters.filter((c) => c.service === 'General Consultation' && c.status === 'Active').length,
      Diagnostics: state.counters.filter((c) => c.service === 'Diagnostics' && c.status === 'Active').length,
      Pharmacy: state.counters.filter((c) => c.service === 'Pharmacy' && c.status === 'Active').length,
    })
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    const nextMap = new Map<string, string>()
    const changed: string[] = []
    for (const t of state.tokens) {
      const sig = `${t.status}|${t.service}|${t.counterId ?? ''}|${t.priority}|${t.steppingOut}`
      nextMap.set(t.id, sig)
      const prevSig = prevTokensSnapshot.current.get(t.id)
      if (prevSig && prevSig !== sig) {
        changed.push(t.id)
      }
    }
    prevTokensSnapshot.current = nextMap
    if (changed.length > 0) {
      setHighlightedTokenIds(new Set(changed))
      const timer = window.setTimeout(() => setHighlightedTokenIds(new Set()), 1200)
      return () => window.clearTimeout(timer)
    }
  }, [state.tokens, hydrated])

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

  const surgeStatus = useMemo(
    () => evaluateSurgeStatus(state.tokens, state.counters),
    [state.tokens, state.counters],
  )

  const currentToken = useMemo(
    () => state.tokens.find((t) => t.id === state.selectedTokenId) ?? state.tokens[0] ?? null,
    [state.tokens, state.selectedTokenId],
  )

  const doctors = state.doctors ?? []

  const currentWait = useMemo(
    () =>
      currentToken
        ? estimateWaitForToken(currentToken, state.tokens, state.counters, Date.now(), doctors)
        : null,
    [currentToken, state.tokens, state.counters, doctors],
  )

  useEffect(() => {
    if (!quietZone || !currentToken || !currentWait) return
    if (currentToken.status === 'Called' || currentWait.patientsAhead <= 2) {
      triggerQuietZonePulse()
    }
  }, [quietZone, currentToken?.status, currentWait?.patientsAhead])

  useEffect(() => {
    if (demoMode || !supabaseReady || !staffSession) {
      setStaffVisitProfiles({})
      return
    }
    let cancelled = false
    listStaffPatientProfilesAction().then((res) => {
      if (!cancelled && res.ok && res.data) {
        setStaffVisitProfiles(res.data.visitProfiles)
      }
    })
    return () => {
      cancelled = true
    }
  }, [demoMode, supabaseReady, staffSession, state.tokens.length])

  const handleRegisterKioskProfileAndVisit = async ({
    fullName,
    dateOfBirth,
    service: kioskService,
    preferredDoctorId: kioskDocId,
    embedding,
    subjectKey,
  }: {
    fullName: string
    dateOfBirth: string
    service: ServicePoint
    preferredDoctorId: string | null
    embedding: number[]
    subjectKey: string
  }): Promise<{ token: Token; patientCode: string; patientProfileId: string } | { error: string }> => {
    const validated = validateProfileInputs(fullName, dateOfBirth)
    if (!validated.ok) return { error: validated.error }

    if (registrationLock.current) {
      return { error: 'Duplicate submit blocked — that visit was just submitted.' }
    }
    registrationLock.current = true
    window.setTimeout(() => {
      registrationLock.current = false
    }, 4000)

    if (!demoMode && supabaseReady) {
      const idempotencyKey = `kiosk-${kioskService}-${subjectKey}-${Math.floor(Date.now() / 4000)}`
      const res = await registerKioskProfileVisitAction({
        fullName: validated.cleanName,
        dateOfBirth: validated.cleanDob,
        service: kioskService,
        preferredDoctorId: kioskDocId,
        idempotencyKey,
        consentConfirmed: true,
      })
      if (!res.ok || !res.data) {
        return { error: res.error ?? 'Failed to register kiosk profile and visit.' }
      }
      const { token, patientCode, patientProfileId } = res.data
      setFaceRoster((prev) => [
        ...prev,
        {
          subjectKey,
          patientProfileId,
          patientCode,
          tokenId: token.id,
          department: token.service,
          embedding,
          createdAt: Date.now(),
        },
      ])
      await refreshSupabase()
      return { token, patientCode, patientProfileId }
    }

    // Local Demo Mode synthetic profile + visit
    const now = Date.now()
    const patientProfileId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `prof-${now}`
    const patientCode = generateRandomPatientCode()
    setLocalDemoProfiles((prev) => [
      ...prev,
      { id: patientProfileId, patientCode, fullName: validated.cleanName, dateOfBirth: validated.cleanDob },
    ])

    const maxNum = Math.max(109, ...state.tokens.map((t) => Number(t.id.split('-')[1]) || 0))
    const newId = `SYN-${maxNum + 1}`
    const code = generatePassCode(state.tokens.map((t) => t.code))
    const newToken: Token = {
      id: newId,
      code,
      service: kioskService,
      priority: 'Normal',
      group: '',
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
      familyOffsetMin: 0,
      completedServices: [],
      confirmedNextService: null,
      preferredDoctorId: isConsultationService(kioskService) ? kioskDocId : null,
      assignedDoctorId: null,
      reassignmentRequestedTo: null,
    }

    commitState((prev) => ({
      ...prev,
      tokens: [...prev.tokens, newToken],
      lastUpdated: now,
      audit: [
        {
          id: `aud-${now}-kiosk`,
          timestamp: now,
          timeLabel: formatTimeLabel(now),
          actor: 'Kiosk Demo',
          action: 'Profile & Token Issued',
          detail: `${newId} linked to ${patientCode} in ${kioskService}`,
          kind: 'info',
        },
        ...prev.audit,
      ],
    }))

    setStaffVisitProfiles((prev) => ({
      ...prev,
      [newId]: { patientCode, fullName: validated.cleanName, dateOfBirth: validated.cleanDob },
    }))
    setFaceRoster((prev) => [
      ...prev,
      {
        subjectKey,
        patientProfileId,
        patientCode,
        tokenId: newId,
        department: kioskService,
        embedding,
        createdAt: now,
      },
    ])
    return { token: newToken, patientCode, patientProfileId }
  }

  const handleCreateVisitForKioskProfile = async ({
    patientProfileId,
    patientCode,
    service: kioskService,
    preferredDoctorId: kioskDocId,
  }: {
    patientProfileId: string
    patientCode: string
    service: ServicePoint
    preferredDoctorId: string | null
  }): Promise<{ token: Token; created: boolean } | { error: string }> => {
    if (!demoMode && supabaseReady) {
      const idempotencyKey = `kiosk-ret-${patientCode}-${kioskService}-${Math.floor(Date.now() / 4000)}`
      const res = await createVisitForExistingKioskProfileAction({
        patientProfileId,
        patientCode,
        service: kioskService,
        preferredDoctorId: kioskDocId,
        idempotencyKey,
      })
      if (!res.ok || !res.data) {
        return { error: res.error ?? 'Could not create returning visit.' }
      }
      await refreshSupabase()
      return res.data
    }

    const existingActive = state.tokens.find(
      (t) =>
        staffVisitProfiles[t.id]?.patientCode === patientCode &&
        ACTIVE_KIOSK_STATUSES.has(t.status),
    )
    if (existingActive) {
      return { token: existingActive, created: false }
    }

    const prof = localDemoProfiles.find((p) => p.id === patientProfileId && p.patientCode === patientCode)
    if (!prof) return { error: 'Patient profile not found.' }

    const now = Date.now()
    const maxNum = Math.max(109, ...state.tokens.map((t) => Number(t.id.split('-')[1]) || 0))
    const newId = `SYN-${maxNum + 1}`
    const code = generatePassCode(state.tokens.map((t) => t.code))
    const newToken: Token = {
      id: newId,
      code,
      service: kioskService,
      priority: 'Normal',
      group: '',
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
      familyOffsetMin: 0,
      completedServices: [],
      confirmedNextService: null,
      preferredDoctorId: isConsultationService(kioskService) ? kioskDocId : null,
      assignedDoctorId: null,
      reassignmentRequestedTo: null,
    }
    commitState((prev) => ({
      ...prev,
      tokens: [...prev.tokens, newToken],
      lastUpdated: now,
    }))
    setStaffVisitProfiles((prev) => ({
      ...prev,
      [newId]: { patientCode: prof.patientCode, fullName: prof.fullName, dateOfBirth: prof.dateOfBirth },
    }))
    return { token: newToken, created: true }
  }

  const handleVerifyRelinkProfile = async (
    patientCode: string,
    dateOfBirth: string,
    staffVerifiedInPerson: boolean,
  ): Promise<boolean> => {
    if (!demoMode && supabaseReady) {
      setPendingKey('relink-profile')
      const res = await verifyAndRelinkProfileAction({
        patientCode,
        dateOfBirth,
        staffVerifiedInPerson,
      })
      setPendingKey(null)
      if (!res.ok || !res.data) {
        setFeedback({ kind: 'error', text: res.error ?? 'Could not verify patient profile.' })
        return false
      }
      setRelinkedProfile(res.data)
      setFeedback({ kind: 'success', text: res.notice ?? 'Profile verified for kiosk re-enrolment.' })
      return true
    }

    const cleanCode = patientCode.trim().toUpperCase()
    const prof = localDemoProfiles.find((p) => p.patientCode === cleanCode && p.dateOfBirth === dateOfBirth)
    if (!prof) {
      setFeedback({ kind: 'error', text: 'No matching local demo profile found for that Patient ID and DOB.' })
      return false
    }
    const active = state.tokens.find(
      (t) => staffVisitProfiles[t.id]?.patientCode === prof.patientCode && ACTIVE_KIOSK_STATUSES.has(t.status),
    )
    setRelinkedProfile({
      patientProfileId: prof.id,
      patientCode: prof.patientCode,
      fullName: prof.fullName,
      activeTokenId: active?.id ?? null,
    })
    setFeedback({ kind: 'success', text: `Verified ${prof.patientCode} for temporary face re-enrolment.` })
    return true
  }

  const handleRegister = async () => {
    setFormError('')
    setFeedback(null)
    if (!service) {
      setFormError('Please select a valid department / service point.')
      return
    }
    const cleanGroup = group.trim().toUpperCase()
    if (cleanGroup && !/^[A-Z0-9-]{3,12}$/.test(cleanGroup)) {
      setFormError('Family-Sync Group ID must be 3–12 alphanumeric characters (e.g. FAM-08).')
      return
    }
    if (registrationLock.current || pendingKey) {
      setFeedback({ kind: 'error', text: 'Duplicate submit blocked — that visit was just submitted.' })
      return
    }
    registrationLock.current = true
    window.setTimeout(() => {
      registrationLock.current = false
    }, 4000)

    if (!demoMode && supabaseReady) {
      setPendingKey('register')
      const idempotencyKey = `reg-${service}-${cleanGroup || 'none'}-${Math.floor(Date.now() / 4000)}`
      let res: Awaited<ReturnType<typeof registerVisitAction>>
      try {
        res = await registerVisitAction({
          service,
          priority,
          group: cleanGroup,
          idempotencyKey,
          preferredDoctorId: isConsultationService(service) ? preferredDoctorId : null,
        })
      } catch (error) {
        const errorMessage =
          error instanceof Error && error.message ? error.message : 'Failed to register visit.'
        registrationLock.current = false
        setFormError(errorMessage)
        setFeedback({ kind: 'error', text: errorMessage, retry: handleRegister })
        return
      } finally {
        setPendingKey(null)
      }
      if (!res.ok) {
        setFormError(res.error ?? 'Failed to register visit.')
        setFeedback({ kind: 'error', text: res.error ?? 'Registration failed.', retry: handleRegister })
        return
      }
      if (res.data?.token) setSelectedTokenId(res.data.token.id)
      setGroup('')
      setPreferredDoctorId(null)
      setFeedback({ kind: 'success', text: res.notice ?? 'Visit registered.' })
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
      preferredDoctorId: isConsultationService(service) ? preferredDoctorId : null,
      assignedDoctorId: null,
      reassignmentRequestedTo: null,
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
    setFeedback({ kind: 'success', text: `Visit registered — ${newId} (Pass-Code ${code}) is ready.` })
  }

  const transitionToken = async (
    tokenId: string,
    targetStatus: TokenStatus,
    nextService?: 'Discharge' | ServicePoint,
    doctorId?: string | null,
  ) => {
    const token = state.tokens.find((t) => t.id === tokenId)
    if (!token || pendingKey) return
    if (!isValidTransition(token.status, targetStatus)) {
      setFeedback({
        kind: 'error',
        text: `Invalid transition: cannot move ${token.id} from ${token.status} to ${targetStatus}.`,
      })
      return
    }

    const nextRoute = nextService ?? 'Discharge'

    if (!demoMode && supabaseReady) {
      setPendingKey(`token-${tokenId}-${targetStatus}`)
      const res = await transitionTokenAction({ tokenId, targetStatus, nextService: nextRoute, doctorId })
      setPendingKey(null)
      if (!res.ok) {
        setFeedback({
          kind: 'error',
          text: res.error ?? 'Transition failed.',
          retry: () => transitionToken(tokenId, targetStatus, nextService),
        })
        return
      }
      if (targetStatus === 'Called') {
        announceTokenCall(token.id, token.service, res.data?.assignedCounterName ?? null, sound)
      }
      setFeedback({ kind: 'success', text: res.notice ?? `${token.id} updated.` })
      await refreshSupabase()
      return
    }

    const now = Date.now()
    if (targetStatus === 'Called') {
      const conflict = getFamilySyncConflict(token, state.tokens, now)
      if (conflict) {
        setFeedback({
          kind: 'error',
          text: `Family-Sync buffer active: ${conflict.id} (${conflict.group}) is currently ${conflict.status}.`,
        })
        return
      }
    }

    let assignedCounterId = token.counterId
    let assignedCounterName = ''
    if (targetStatus === 'Called') {
      const freeCounter =
        state.counters.find((c) => c.service === token.service && c.status === 'Active' && !c.currentTokenId) ??
        state.counters.find((c) => c.service === token.service && c.status === 'Active')
      if (!freeCounter) {
        setFeedback({ kind: 'error', text: `No Active counter available at ${token.service}.` })
        return
      }
      assignedCounterId = freeCounter.id
      assignedCounterName = freeCounter.name
    }

    const isRouting =
      targetStatus === 'Completed' && nextRoute !== 'Discharge' && nextRoute !== token.service

    commitState((prev) => {
      const nextCounters = prev.counters.map((c) => {
        if (targetStatus === 'Called' && c.id === assignedCounterId) {
          return { ...c, currentTokenId: token.id }
        }
        if (
          ['Completed', 'Skipped', 'No-Show', 'Cancelled'].includes(targetStatus) &&
          c.currentTokenId === token.id
        ) {
          const duration = token.serviceStartedAt
            ? Math.max(2, Math.round((now - token.serviceStartedAt) / 60000))
            : 8
          return {
            ...c,
            currentTokenId: null,
            completedDurations:
              targetStatus === 'Completed'
                ? [...c.completedDurations, duration].slice(-12)
                : c.completedDurations,
          }
        }
        return c
      })

      const nextTokens = prev.tokens.map((t) => {
        if (t.id !== tokenId) {
          if (
            targetStatus === 'Called' &&
            t.service === token.service &&
            t.status === 'Skipped' &&
            t.graceRemaining !== null
          ) {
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
          counterId:
            targetStatus === 'Called'
              ? assignedCounterId
              : targetStatus === 'In Service'
                ? t.counterId
                : null,
          completedServices:
            targetStatus === 'Completed' ? [...t.completedServices, t.service] : t.completedServices,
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
          'Staff',
          isRouting ? 'Routed' : targetStatus,
          detail,
          targetStatus === 'Skipped' || targetStatus === 'No-Show' ? 'warn' : 'info',
        ),
      }
    })

    if (targetStatus === 'Called') {
      announceTokenCall(token.id, token.service, assignedCounterName, sound)
    }

    setFeedback({
      kind: 'success',
      text: isRouting
        ? `${token.id} completed ${token.service} → transferred to ${nextRoute}.`
        : `${token.id} updated to ${targetStatus}.`,
    })
  }

  const callNextInService = async (targetService: ServicePoint, doctorId?: string | null) => {
    if (pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey(`call-next-${targetService}`)
      const res = await callNextInServiceAction(targetService, doctorId)
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Next token called.' : res.error ?? 'Unable to call next token.',
      })
      if (res.ok) await refreshSupabase()
      return
    }
    const queue = sortServiceQueue(state.tokens, targetService, doctorId)
    const eligible = queue.find((t) => !getFamilySyncConflict(t, state.tokens))
    if (!eligible) {
      setFeedback({ kind: 'error', text: `No eligible token ready to call in ${targetService}.` })
      return
    }
    transitionToken(eligible.id, 'Called', undefined, doctorId)
  }

  const handleOfferReassignment = async (tokenId: string, targetDoctorId: string) => {
    if (pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey(`offer-${tokenId}`)
      const res = await offerDoctorReassignmentAction({ tokenId, targetDoctorId })
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Offer sent.' : res.error ?? 'Failed to offer reassignment.',
      })
      if (res.ok) await refreshSupabase()
      return
    }
    commitState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === tokenId ? { ...t, reassignmentRequestedTo: targetDoctorId, updated: Date.now() } : t,
      ),
      audit: pushAudit(prev.audit, 'Staff', 'Reassignment Offered', `Offered ${tokenId} doctor transfer`, 'warn'),
    }))
    setFeedback({ kind: 'success', text: `Reassignment offer sent to ${tokenId}.` })
  }

  const handleRespondReassignment = async (tokenId: string, accept: boolean) => {
    if (pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey(`respond-${tokenId}`)
      const res = await respondDoctorReassignmentAction({ tokenId, accept })
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Updated.' : res.error ?? 'Failed.',
      })
      if (res.ok) await refreshSupabase()
      return
    }
    commitState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === tokenId
          ? {
            ...t,
            preferredDoctorId: accept ? t.reassignmentRequestedTo ?? t.preferredDoctorId : t.preferredDoctorId,
            reassignmentRequestedTo: null,
            updated: Date.now(),
          }
          : t,
      ),
    }))
    setFeedback({ kind: 'success', text: accept ? 'Doctor reassignment accepted.' : 'Kept original doctor.' })
  }

  const handleUpsertDoctor = async (doc: {
    id?: string
    name: string
    specialty: string
    department: ServicePoint
    assignedCounterId: string | null
    availability: CounterStatus
  }) => {
    if (!demoMode && supabaseReady) {
      setPendingKey('doc-save')
      const res = await upsertDoctorAction(doc)
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Doctor saved.' : res.error ?? 'Failed to save doctor.',
      })
      if (res.ok) await refreshSupabase()
      return res.ok
    }
    commitState((prev) => ({
      ...prev,
      doctors: [
        ...(prev.doctors ?? []),
        {
          id: `doc-${Date.now()}`,
          facilityId: '00000000-0000-0000-0000-000000000001',
          ...doc,
          staffProfileId: null,
        },
      ],
    }))
    return true
  }

  const handleUpdateDoctorAvailability = async (doctorId: string, availability: CounterStatus) => {
    if (pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey(`doc-avail-${doctorId}`)
      const res = await updateDoctorAvailabilityAction({ doctorId, availability })
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Updated.' : res.error ?? 'Failed.',
      })
      if (res.ok) await refreshSupabase()
      return
    }
    commitState((prev) => ({
      ...prev,
      doctors: (prev.doctors ?? []).map((d) => (d.id === doctorId ? { ...d, availability } : d)),
    }))
  }

  const toggleSteppingOut = async (token: Token) => {
    if (pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey(`step-${token.id}`)
      const res = await toggleSteppingOutAction(token.id)
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Safe-Roam updated.' : res.error ?? 'Failed to update Safe-Roam.',
      })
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
    setFeedback({
      kind: 'success',
      text: nextStepping ? 'Stepping Out active — staff notified.' : 'Welcome back! Staff notified of your return.',
    })
  }

  const applyPriorityOverride = async (tokenId: string, newPriority: PriorityTier, reason: string) => {
    if (!reason.trim()) {
      setFeedback({ kind: 'error', text: 'Please provide a reason for the priority override.' })
      return false
    }
    if (!demoMode && supabaseReady) {
      setPendingKey(`override-${tokenId}`)
      const res = await overridePriorityAction({ tokenId, newPriority, reason })
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Priority updated.' : res.error ?? 'Failed to update priority.',
      })
      if (res.ok) await refreshSupabase()
      return res.ok
    }
    commitState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === tokenId ? { ...t, priority: newPriority, updated: Date.now() } : t,
      ),
      audit: pushAudit(
        prev.audit,
        'Staff Supervisor',
        'Priority Override',
        `${tokenId} set to ${newPriority} — Reason: ${reason.trim()}`,
        'warn',
      ),
    }))
    setFeedback({ kind: 'success', text: `Priority updated for ${tokenId} and logged to audit trail.` })
    return true
  }

  const cycleCounterStatus = async (counterId: string, nextStatus: CounterStatus) => {
    const counter = state.counters.find((c) => c.id === counterId)
    if (!counter || counter.status === nextStatus || pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey(`counter-${counterId}`)
      const res = await cycleCounterStatusAction({ counterId, nextStatus })
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Counter updated.' : res.error ?? 'Failed to update counter.',
      })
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
    setFeedback({ kind: 'success', text: `${counter.name} set to ${nextStatus}. Waiting estimates recalculated.` })
  }

  const handleRunSimulation = async () => {
    if (pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey('sim-run')
      const res = await runAndSaveSimulationAction(candidateCounts)
      setPendingKey(null)
      if (res.ok && res.data) {
        setSimResult(res.data.result)
        setSimRunId(res.data.simRunId)
        return
      }
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error ?? 'Simulation failed.' })
        return
      }
    }
    setSimResult(runCounterfactualSimulation(state.tokens, state.counters, candidateCounts))
  }

  const handleApproveSimulation = async () => {
    if (!simResult || !simResult.feasible || pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey('sim-approve')
      const res = await approveSimulationAction({
        candidateCounts: simResult.candidateCounts,
        baselineAvg: simResult.baseline.avgWaitMins,
        candidateAvg: simResult.candidate.avgWaitMins,
        simRunId,
      })
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Approved.' : res.error ?? 'Approval failed.',
      })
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
    setFeedback({ kind: 'success', text: 'Candidate counter allocation approved and applied to live queues.' })
    setSimResult(null)
  }

  const handleRejectSimulation = async () => {
    if (!simResult || pendingKey) return
    if (!demoMode && supabaseReady) {
      setPendingKey('sim-reject')
      const res = await rejectSimulationAction(simRunId)
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? 'Simulation rejected.' : res.error ?? 'Failed.',
      })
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
    setFeedback({ kind: 'success', text: 'Simulation rejected. Live counters unchanged.' })
  }

  const handleLoadSeed = async (seed: SeedName) => {
    if (pendingKey) return
    setActiveSeedLabel(seed)
    setSimResult(null)
    setSimRunId(undefined)

    if (!demoMode && supabaseReady) {
      setPendingKey(`seed-${seed}`)
      const res = await loadSeedAction(seed)
      setPendingKey(null)
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? res.notice ?? `Seed "${seed}" loaded.` : res.error ?? 'Seed load failed.',
      })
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
    setFeedback({ kind: 'success', text: `Deterministic seed "${seed}" replayed.` })
  }

  const copySlip = async (token: Token) => {
    const text = `CareFlow Token ${token.id} · ${token.service} · Pass-Code ${token.code}`
    try {
      await navigator.clipboard.writeText(text)
      setFeedback({ kind: 'success', text: 'Token receipt copied to clipboard.' })
    } catch {
      setFeedback({ kind: 'success', text })
    }
  }

  const lookupToken = async () => {
    setLookupSearched(true)
    if (!demoMode && supabaseReady) {
      setPendingKey('lookup')
      const res = await lookupByPasscodeAction(lookup)
      setPendingKey(null)
      setLookupResult(res.data?.token ?? null)
      return
    }
    const q = lookup.trim().toLowerCase()
    const found = state.tokens.find((t) => t.code.toLowerCase() === q || t.id.toLowerCase() === q) ?? null
    setLookupResult(found)
  }

  const canAccessView = (view: ViewId): boolean => {
    if (view === 'kiosk') {
      return faceDemoEnabled && (demoMode || !supabaseReady || staffSession?.role === 'administrator')
    }
    if (demoMode || !supabaseReady) return true
    if (lockedPatientTokenId) return view === 'patient'
    if (view === 'hall' || view === 'patient') return true
    if (!staffSession) return false
    if (view === 'admin') return staffSession.role === 'administrator'
    if (view === 'staff' || view === 'desk') {
      return (
        staffSession.role === 'registration_staff' ||
        staffSession.role === 'counter_staff' ||
        staffSession.role === 'administrator'
      )
    }
    return false
  }

  // Role-specific sidebar navigation: Patient gets no sidebar; Staff sees Registration, Staff Console + TV; Admin sees all
  const visibleTabs = useMemo(() => {
    const filterKiosk = (tabs: typeof TABS) =>
      faceDemoEnabled ? tabs : tabs.filter((t) => t.id !== 'kiosk')

    if (demoMode || !supabaseReady) return filterKiosk(TABS)
    if (lockedPatientTokenId || !staffSession) {
      return TABS.filter((t) => t.id === 'patient' || t.id === 'hall')
    }
    if (staffSession.role === 'registration_staff' || staffSession.role === 'counter_staff') {
      return TABS.filter((t) => t.id === 'desk' || t.id === 'staff' || t.id === 'hall')
    }
    return filterKiosk(TABS)
  }, [demoMode, supabaseReady, lockedPatientTokenId, staffSession, faceDemoEnabled])

  // Auto-route signed-in Staff/Admin to their role's dedicated interface if currently on a disallowed tab
  useEffect(() => {
    if (!hydrated || demoMode || !supabaseReady || lockedPatientTokenId) return
    if (staffSession && !canAccessView(activeTab)) {
      if (staffSession.role === 'registration_staff') setActiveTab('desk')
      else if (staffSession.role === 'counter_staff') setActiveTab('staff')
      else if (staffSession.role === 'administrator') setActiveTab('admin')
    }
  }, [hydrated, demoMode, supabaseReady, lockedPatientTokenId, staffSession, activeTab])

  const renderView = (view: ViewId) => {
    if (!hydrated) {
      return (
        <div className="cf-skeleton-grid" aria-busy="true" aria-label="Loading live queue state">
          <div className="cf-skeleton cf-sk-lg" />
          <div className="cf-skeleton cf-sk-md" />
          <div className="cf-skeleton cf-sk-md" />
        </div>
      )
    }

    if (!canAccessView(view)) {
      return (
        <section className="cf-card cf-restricted-card" aria-label="Access restricted">
          <AlertTriangle size={28} color="#B45309" aria-hidden="true" />
          <h2>Authorization Required</h2>
          <p>
            {lockedPatientTokenId
              ? 'You are in single-visit Patient Access mode. Exit patient view to switch portals.'
              : view === 'admin'
                ? 'Administrator role is required to open the Admin Dashboard.'
                : 'Authorized staff sign-in is required for this workspace.'}
          </p>
          <div className="cf-sim-actions">
            {lockedPatientTokenId ? (
              <button className="cf-btn cf-btn-primary" onClick={handleExitPatientView}>
                Exit patient view
              </button>
            ) : (
              <a className="cf-btn cf-btn-primary" href="/login">
                <LogIn size={15} /> Go to Login
              </a>
            )}
          </div>
        </section>
      )
    }

    if (view === 'desk') {
      return (
        <RegistrationView
          service={service}
          onServiceChange={setService}
          priority={priority}
          onPriorityChange={setPriority}
          group={group}
          onGroupChange={(v) => {
            setGroup(v)
            if (formError) setFormError('')
          }}
          preferredDoctorId={preferredDoctorId}
          onPreferredDoctorChange={setPreferredDoctorId}
          doctors={doctors}
          formError={formError}
          submitting={pendingKey === 'register'}
          onRegister={handleRegister}
          tokens={state.tokens}
          counters={state.counters}
          audit={state.audit}
          currentToken={currentToken}
          currentWait={currentWait}
          onCopySlip={copySlip}
          onOpenPatientView={() => setActiveTab('patient')}
          onOpenStaffView={() => setActiveTab('staff')}
        />
      )
    }

    if (view === 'patient') {
      return (
        <PatientView
          tokens={state.tokens}
          doctors={doctors}
          currentToken={currentToken}
          currentWait={currentWait}
          onSelectToken={setSelectedTokenId}
          quietZone={quietZone}
          onToggleQuietZone={() => setQuietZone(!quietZone)}
          onToggleSteppingOut={toggleSteppingOut}
          steppingPending={Boolean(currentToken && pendingKey === `step-${currentToken.id}`)}
          onRespondReassignment={handleRespondReassignment}
          reassignPending={Boolean(currentToken && pendingKey === `respond-${currentToken.id}`)}
          lookup={lookup}
          onLookupChange={(val) => {
            setLookup(val)
            setLookupSearched(false)
          }}
          onLookupSubmit={lookupToken}
          lookupPending={pendingKey === 'lookup'}
          lookupResult={lookupResult}
          lookupSearched={lookupSearched}
          onLoadLookedUpToken={(tok) => {
            setSelectedTokenId(tok.id)
            setFeedback({ kind: 'success', text: `Loaded ${tok.id} into Patient View.` })
          }}
          lockedPatientMode={Boolean(lockedPatientTokenId)}
          onExitPatientView={handleExitPatientView}
          isOffline={!demoMode && supabaseReady && (!connected || Boolean(syncError))}
        />
      )
    }

    if (view === 'staff') {
      return (
        <StaffView
          tokens={state.tokens}
          counters={state.counters}
          doctors={doctors}
          surgeStatus={surgeStatus}
          staffFilter={staffFilter}
          onFilterChange={setStaffFilter}
          doctorFilter={doctorFilter}
          onDoctorFilterChange={setDoctorFilter}
          onCallNext={callNextInService}
          onTransition={transitionToken}
          onCycleCounter={cycleCounterStatus}
          onOverridePriority={applyPriorityOverride}
          onOfferReassignment={handleOfferReassignment}
          pendingKey={pendingKey}
          highlightedTokenIds={highlightedTokenIds}
          visitProfiles={staffVisitProfiles}
          faceDemoEnabled={faceDemoEnabled}
          onVerifyRelinkProfile={handleVerifyRelinkProfile}
        />
      )
    }

    if (view === 'admin') {
      return (
        <AdminView
          tokens={state.tokens}
          counters={state.counters}
          doctors={doctors}
          audit={state.audit}
          activeSeed={state.activeSeed}
          surgeStatus={surgeStatus}
          candidateCounts={candidateCounts}
          onCandidateChange={(svc, val) => {
            setCandidateCounts((prev) => ({ ...prev, [svc]: val }))
            setSimResult(null)
          }}
          simResult={simResult}
          onRunSimulation={handleRunSimulation}
          onApproveSimulation={handleApproveSimulation}
          onRejectSimulation={handleRejectSimulation}
          onCycleCounter={cycleCounterStatus}
          onLoadSeed={handleLoadSeed}
          onUpsertDoctor={handleUpsertDoctor}
          onUpdateDoctorAvailability={handleUpdateDoctorAvailability}
          pendingKey={pendingKey}
          demoMode={demoMode}
          connected={connected}
          syncError={syncError}
          highlightedTokenIds={highlightedTokenIds}
        />
      )
    }

    if (view === 'kiosk' && faceDemoEnabled) {
      return (
        <FaceKioskView
          tokens={state.tokens}
          counters={state.counters}
          doctors={doctors}
          roster={faceRoster}
          relinkedProfile={relinkedProfile}
          onRegisterProfileAndVisit={handleRegisterKioskProfileAndVisit}
          onCreateVisitForProfile={handleCreateVisitForKioskProfile}
          onRelinkFaceEnrolment={({
            patientProfileId,
            patientCode,
            tokenId,
            department,
            embedding,
            subjectKey,
          }) => {
            setFaceRoster((prev) => [
              ...prev.filter((r) => r.subjectKey !== subjectKey && r.patientProfileId !== patientProfileId),
              {
                subjectKey,
                patientProfileId,
                patientCode,
                tokenId,
                department,
                embedding,
                createdAt: Date.now(),
              },
            ])
            setRelinkedProfile(null)
          }}
          onDeleteEnrolment={(subjectKey) => {
            setFaceRoster((prev) => removeEnrolmentBySubjectKey(prev, subjectKey))
            setFeedback({ kind: 'success', text: 'Face enrolment deleted from temporary memory.' })
          }}
          onClearRoster={() => {
            setFaceRoster([])
            setRelinkedProfile(null)
            setFeedback({ kind: 'success', text: 'All temporary demo face enrolments cleared.' })
          }}
          onOpenNonFaceFallback={() => setActiveTab('desk')}
        />
      )
    }

    return (
      <WaitingHallTvView
        tokens={state.tokens}
        lastUpdated={state.lastUpdated}
        sound={sound}
        onToggleSound={() => setSound(!sound)}
        demoMode={demoMode}
        connected={connected}
        syncError={syncError}
      />
    )
  }

  const isPatientInterface = !splitMode && activeTab === 'patient' && (Boolean(lockedPatientTokenId) || (!demoMode && supabaseReady && !staffSession))
  const isSimplifiedLayout = !splitMode && (activeTab === 'hall' || isPatientInterface)
  const activeTabMeta = TABS.find((t) => t.id === activeTab) ?? TABS[0]

  useEffect(() => {
    if (!mobileNavOpen) return
    const t = window.setTimeout(() => mobileCloseBtnRef.current?.focus(), 0)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMobileNavOpen(false)
        mobileMenuBtnRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileNavOpen])

  const closeMobileNav = () => {
    setMobileNavOpen(false)
    mobileMenuBtnRef.current?.focus()
  }

  return (
    <div className={`cf-app ${isSimplifiedLayout ? 'cf-app-focused' : ''}`}>
      {!isSimplifiedLayout && mobileNavOpen && (
        <div
          className="cf-mobile-backdrop"
          aria-hidden="true"
          onClick={closeMobileNav}
        />
      )}

      {!isSimplifiedLayout && (
        <aside
          id="cf-primary-sidebar"
          className={`cf-sidebar ${mobileNavOpen ? 'is-mobile-open' : ''}`}
          aria-label="Primary navigation"
        >
          <div className="cf-sidebar-head">
            <a
              href={`#${visibleTabs[0]?.id ?? 'desk'}`}
              className="cf-brand"
              onClick={(e) => {
                e.preventDefault()
                setActiveTab(visibleTabs[0]?.id ?? 'desk')
                setMobileNavOpen(false)
              }}
            >
              <span className="cf-brand-mark cf-cross-mark" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </span>
              <div>
                <b>CareFlow</b>
              </div>
            </a>
            <button
              ref={mobileCloseBtnRef}
              type="button"
              className="cf-mobile-close-btn"
              aria-label="Close navigation menu"
              onClick={closeMobileNav}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <nav className="cf-nav">
            {visibleTabs.map(({ id, label, shortLabel, icon: Icon }) => (
              <button
                key={id}
                className={`cf-nav-item ${activeTab === id ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab(id)
                  setMobileNavOpen(false)
                }}
              >
                <Icon size={17} aria-hidden="true" />
                <span className="cf-nav-label-full">{label}</span>
                <span className="cf-nav-label-short">{shortLabel}</span>
              </button>
            ))}
          </nav>

          <div className="cf-sidebar-foot">
            <div className="cf-facility-badge">
              <span>{staffSession ? staffSession.role.replace('_', ' ').toUpperCase() : 'FACILITY'}</span>
              <b>Northstar Medical Center</b>
            </div>
          </div>
        </aside>
      )}

      <div className="cf-workspace">
        <header className="cf-topbar">
          <div className="cf-topbar-left">
            {!isSimplifiedLayout && (
              <button
                ref={mobileMenuBtnRef}
                type="button"
                className="cf-mobile-menu-btn"
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                aria-controls="cf-primary-sidebar"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
            )}
            {isSimplifiedLayout && !lockedPatientTokenId && (
              <div className="cf-mini-switcher" role="navigation" aria-label="Quick view switcher">
                <button
                  className="cf-btn cf-btn-outline cf-btn-sm"
                  onClick={() => setActiveTab('patient')}
                >
                  Patient
                </button>
                <button
                  className={`cf-btn cf-btn-sm ${activeTab === 'hall' ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                  onClick={() => setActiveTab('hall')}
                >
                  TV Board
                </button>
                {staffSession && (
                  <button
                    className="cf-btn cf-btn-outline cf-btn-sm"
                    onClick={() => setActiveTab(visibleTabs[0]?.id ?? 'desk')}
                  >
                    Back to Workspace
                  </button>
                )}
              </div>
            )}
            <div>
              <h1 className="cf-page-title">{activeTabMeta.title}</h1>
              <span className="cf-topbar-sub">Northstar Medical Center</span>
            </div>
          </div>

          <div className="cf-topbar-right">
            <ConnectionPill demoMode={demoMode} connected={connected} syncError={syncError} />

            <label className="cf-theme-picker" title="Select visual theme">
              <Palette size={14} aria-hidden="true" />
              <select
                aria-label="Select theme"
                className="cf-compact-select"
                value={theme}
                onChange={(e) => selectTheme(e.target.value as ThemeId)}
              >
                {THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            {supabaseReady && !demoMode && (
              staffSession ? (
                <div className="cf-role-chip">
                  <span className="cf-avatar" aria-hidden="true">
                    {staffSession.displayName.slice(0, 2).toUpperCase()}
                  </span>
                  <span>
                    <b>{staffSession.displayName}</b> · {staffSession.role}
                  </span>
                  <button className="cf-icon-btn" onClick={signOutStaff} title="Sign out" aria-label="Sign out">
                    <LogOut size={15} />
                  </button>
                </div>
              ) : (
                <a className="cf-btn cf-btn-outline cf-btn-sm" href="/login">
                  <LogIn size={14} /> Staff Sign-In
                </a>
              )
            )}

            {(demoMode || staffSession?.role === 'administrator') && (
              <button
                className={`cf-btn cf-btn-sm ${demoOpen ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                onClick={() => setDemoOpen(!demoOpen)}
                aria-expanded={demoOpen}
              >
                <SlidersHorizontal size={14} /> Demo controls
              </button>
            )}
          </div>
        </header>

        <main className={`cf-main ${splitMode ? 'cf-main-split' : ''}`}>
          {!isSimplifiedLayout && (demoMode || staffSession?.role === 'administrator') && (
            <TopCommandStrip
              tokens={state.tokens}
              counters={state.counters}
              onOpenDepartment={(svc) => {
                setStaffFilter(svc)
                setActiveTab('staff')
              }}
              onRegisterClick={() => setActiveTab('desk')}
              onOpenTv={() => setActiveTab('hall')}
              onToggleSplit={() => setSplitMode(!splitMode)}
              splitMode={splitMode}
              onRefresh={async () => {
                if (!demoMode && supabaseReady) {
                  setPendingKey('sync-refresh')
                  await refreshSupabase()
                  setPendingKey(null)
                  setFeedback({ kind: 'success', text: 'Synced with live Supabase queue.' })
                } else {
                  setFeedback({ kind: 'success', text: 'Demo Mode state is up to date.' })
                }
              }}
              refreshing={pendingKey === 'sync-refresh'}
            />
          )}

          <DemoControlsDrawer
            open={demoOpen}
            onClose={() => setDemoOpen(false)}
            activeSeed={state.activeSeed}
            splitMode={splitMode}
            onToggleSplit={() => setSplitMode(!splitMode)}
            onLoadSeed={handleLoadSeed}
            onQuickSplit={(p, s) => {
              setActiveTab(p)
              setSecondaryTab(s)
              setSplitMode(true)
            }}
            demoMode={demoMode}
            supabaseReady={supabaseReady}
            onToggleDemoMode={() => {
              setDemoMode(!demoMode)
              setFeedback({
                kind: 'success',
                text: !demoMode ? 'Switched to offline Demo Mode (localStorage).' : 'Switched to Live Supabase.',
              })
            }}
            faceDemoEnabled={faceDemoEnabled}
            onToggleFaceDemo={async () => {
              const next = !faceDemoEnabled
              if (!demoMode && supabaseReady) {
                await setKioskDemoModeAction(next)
              }
              setFaceDemoEnabled(next)
              if (!next) {
                setFaceRoster([])
                setRelinkedProfile(null)
                if (activeTab === 'kiosk') setActiveTab(visibleTabs[0]?.id ?? 'desk')
              } else {
                setActiveTab('kiosk')
              }
              setFeedback({
                kind: 'success',
                text: next
                  ? 'Experimental face-access demo enabled (temporary in-memory roster only).'
                  : 'Experimental face-access demo disabled and temporary enrolments cleared.',
              })
            }}
            pending={pendingKey !== null}
          />

          {syncError && !demoMode && (
            <div className="cf-alert-banner cf-alert-critical" role="alert">
              <AlertTriangle size={16} />
              <div>
                <b>Connection error:</b> <span>{syncError}</span>
              </div>
              <button className="cf-btn cf-btn-outline cf-btn-sm" onClick={() => refreshSupabase()}>
                <RefreshCw size={13} /> Retry
              </button>
            </div>
          )}

          {feedback && (
            <div
              role={feedback.kind === 'error' ? 'alert' : 'status'}
              className={`cf-feedback ${feedback.kind === 'error' ? 'is-error' : 'is-success'}`}
            >
              {feedback.kind === 'error' ? <AlertTriangle size={16} /> : <Check size={16} />}
              <span>{feedback.text}</span>
              <div className="cf-feedback-actions">
                {feedback.retry && (
                  <button className="cf-btn cf-btn-outline cf-btn-xs" onClick={feedback.retry}>
                    <RefreshCw size={12} /> Retry
                  </button>
                )}
                <button className="cf-icon-btn" onClick={() => setFeedback(null)} aria-label="Dismiss notification">
                  ×
                </button>
              </div>
            </div>
          )}

          {splitMode ? (
            <div className="cf-split-grid">
              <div className="cf-split-pane">
                <div className="cf-split-pane-head">
                  <b>Primary: {activeTabMeta.label}</b>
                </div>
                {renderView(activeTab)}
              </div>
              <div className="cf-split-pane">
                <div className="cf-split-pane-head">
                  <b>Secondary View</b>
                  <select
                    aria-label="Select secondary view"
                    className="cf-compact-select"
                    value={secondaryTab}
                    onChange={(e) => setSecondaryTab(e.target.value as ViewId)}
                  >
                    {TABS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                {renderView(secondaryTab)}
              </div>
            </div>
          ) : (
            <div key={activeTab} className="cf-view-enter">
              {renderView(activeTab)}
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
