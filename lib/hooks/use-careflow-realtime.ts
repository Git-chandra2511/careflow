'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO_DOCTORS, buildSeedState } from '@/lib/careflow-engine'
import {
  STORAGE_KEY,
  loadCareFlowState,
  resetCareFlowState,
  saveCareFlowState,
} from '@/lib/careflow-store'
import type { CareFlowState, SeedName, ServicePoint, Token } from '@/lib/careflow-types'
import {
  dbAuditToAuditEntry,
  dbCounterToCounter,
  dbDoctorToDoctor,
  dbVisitToToken,
} from '@/lib/supabase/adapters'
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client'
import type { DbAuditLog, DbCounter, DbDoctor, DbStaffRole, DbVisit } from '@/lib/supabase/types'

export interface StaffSessionInfo {
  email: string
  role: DbStaffRole
  displayName: string
}

export function useCareFlowRealtime() {
  const supabaseReady = isSupabaseConfigured()
  const [demoMode, setDemoMode] = useState<boolean>(!supabaseReady)
  const [state, setState] = useState<CareFlowState>(() => buildSeedState('Normal Flow'))
  const [hydrated, setHydrated] = useState(false)
  const [connected, setConnected] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [staffSession, setStaffSession] = useState<StaffSessionInfo | null>(null)
  const selectedTokenIdRef = useRef<string>('OPD-104')
  const activeSeedRef = useRef<SeedName | 'Custom'>('Normal Flow')

  const fetchSupabaseState = useCallback(async () => {
    const supabase = getSupabaseBrowserClient()
    if (!supabase) return false

    const {
      data: { user },
    } = await supabase.auth.getUser()

    let isStaff = false
    if (user) {
      const { data: profile } = await supabase
        .from('staff_profiles')
        .select('role, display_name')
        .eq('id', user.id)
        .maybeSingle()

      if (profile) {
        const p = profile as { role: DbStaffRole; display_name: string }
        isStaff = true
        setStaffSession({
          email: user.email ?? '',
          role: p.role,
          displayName: p.display_name,
        })
      } else {
        setStaffSession(null)
      }
    } else {
      setStaffSession(null)
    }

    const [queueRes, countersRes, doctorsRes, auditRes] = await Promise.all([
      isStaff
        ? supabase.from('visits').select('*').order('created_at', { ascending: true })
        : supabase.from('public_queue_snapshot').select('*').order('created_at', { ascending: true }),
      supabase.from('counters').select('*').order('id', { ascending: true }),
      supabase.from('doctors').select('*').order('name', { ascending: true }),
      isStaff
        ? supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(40)
        : Promise.resolve({ data: [], error: null }),
    ])

    if (queueRes.error || countersRes.error) {
      setSyncError(queueRes.error?.message ?? countersRes.error?.message ?? 'Supabase connection failed')
      setConnected(false)
      return false
    }

    const counters = (countersRes.data ?? []) as DbCounter[]
    const doctorRows = (doctorsRes.data ?? []) as DbDoctor[]
    const audits = (auditRes.data ?? []) as DbAuditLog[]

    let tokens: Token[]
    const idToTokenId = new Map<string, string>()

    if (isStaff) {
      const visits = (queueRes.data ?? []) as DbVisit[]
      for (const v of visits) idToTokenId.set(v.id, v.token_id)
      tokens = visits.map(dbVisitToToken)
    } else {
      const pubRows = (queueRes.data ?? []) as Array<{
        id: string
        token_id: string
        department_name: ServicePoint
        priority: Token['priority']
        status: Token['status']
        stepping_out: boolean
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
        preferred_doctor_id?: string | null
        assigned_doctor_id?: string | null
        reassignment_requested_to?: string | null
      }>
      for (const v of pubRows) idToTokenId.set(v.id, v.token_id)
      tokens = pubRows.map((v) => ({
        id: v.token_id,
        code: '••••••',
        service: v.department_name,
        priority: v.priority,
        group: '',
        status: v.status,
        steppingOut: v.stepping_out,
        steppingOutAt: null,
        graceRemaining: v.grace_remaining,
        created: new Date(v.created_at).getTime(),
        updated: new Date(v.updated_at).getTime(),
        calledAt: v.called_at ? new Date(v.called_at).getTime() : null,
        serviceStartedAt: v.service_started_at ? new Date(v.service_started_at).getTime() : null,
        completedAt: v.completed_at ? new Date(v.completed_at).getTime() : null,
        counterId: v.counter_id,
        familyOffsetMin: v.family_offset_min,
        completedServices: (v.completed_departments ?? []) as ServicePoint[],
        confirmedNextService: (v.confirmed_next_department ?? null) as ServicePoint | null,
        preferredDoctorId: v.preferred_doctor_id ?? null,
        assignedDoctorId: v.assigned_doctor_id ?? null,
        reassignmentRequestedTo: v.reassignment_requested_to ?? null,
      }))
    }

    const counterModels = counters.map((c) => dbCounterToCounter(c, idToTokenId))
    const doctorModels = doctorRows.map(dbDoctorToDoctor)
    const auditModels = audits.map(dbAuditToAuditEntry)

    const currentSelected = tokens.some((t) => t.id === selectedTokenIdRef.current)
      ? selectedTokenIdRef.current
      : tokens[0]?.id ?? ''

    setState({
      tokens,
      counters: counterModels,
      doctors: doctorModels,
      audit: auditModels,
      selectedTokenId: currentSelected,
      activeSeed: activeSeedRef.current,
      lastUpdated: Date.now(),
    })
    setSyncError(null)
    return true
  }, [])

  useEffect(() => {
    try {
      const savedPref = window.localStorage.getItem('careflow_selected_token')
      if (savedPref) selectedTokenIdRef.current = savedPref
    } catch {
      // ignore
    }

    if (demoMode || !supabaseReady) {
      const loaded = loadCareFlowState()
      setState({ ...loaded, doctors: loaded.doctors?.length ? loaded.doctors : DEMO_DOCTORS })
      setHydrated(true)
      setConnected(false)
      setStaffSession(null)

      const onStorage = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY && e.newValue) {
          try {
            setState(JSON.parse(e.newValue) as CareFlowState)
          } catch {
            // ignore
          }
        }
      }
      window.addEventListener('storage', onStorage)
      return () => window.removeEventListener('storage', onStorage)
    }

    let active = true
    const supabase = getSupabaseBrowserClient()
    if (!supabase) {
      setSyncError('Supabase client unavailable')
      setHydrated(true)
      return
    }

    fetchSupabaseState().then((ok) => {
      if (!active) return
      setHydrated(true)
      setConnected(ok)
    })

    const channel = supabase
      .channel('careflow-live-queue')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'visits' }, () => {
        fetchSupabaseState()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'public_queue_snapshot' }, () => {
        fetchSupabaseState()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'counters' }, () => {
        fetchSupabaseState()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'doctors' }, () => {
        fetchSupabaseState()
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'audit_log' }, () => {
        fetchSupabaseState()
      })
      .subscribe((status: string) => {
        if (!active) return
        if (status === 'SUBSCRIBED') {
          setConnected(true)
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnected(false)
          setSyncError(`Realtime channel ${status.toLowerCase()}`)
        }
      })

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [demoMode, supabaseReady, fetchSupabaseState])

  useEffect(() => {
    if (hydrated && demoMode) {
      saveCareFlowState(state)
    }
  }, [state, hydrated, demoMode])

  const signOutStaff = useCallback(async () => {
    const supabase = getSupabaseBrowserClient()
    if (supabase) {
      await supabase.auth.signOut()
      setStaffSession(null)
      await fetchSupabaseState()
    }
  }, [fetchSupabaseState])

  const setSelectedTokenId = useCallback((tokenId: string) => {
    selectedTokenIdRef.current = tokenId
    try {
      window.localStorage.setItem('careflow_selected_token', tokenId)
    } catch {
      // ignore
    }
    setState((prev) => ({ ...prev, selectedTokenId: tokenId }))
  }, [])

  const setActiveSeedLabel = useCallback((seed: SeedName | 'Custom') => {
    activeSeedRef.current = seed
    setState((prev) => ({ ...prev, activeSeed: seed }))
  }, [])

  const commitLocalState = useCallback((updater: (prev: CareFlowState) => CareFlowState) => {
    setState((prev) => ({ ...updater(prev), lastUpdated: Date.now() }))
  }, [])

  const resetLocalSeed = useCallback((seed: SeedName) => {
    const fresh = resetCareFlowState(seed)
    activeSeedRef.current = seed
    selectedTokenIdRef.current = fresh.selectedTokenId
    setState(fresh)
    return fresh
  }, [])

  return {
    state,
    hydrated,
    demoMode,
    setDemoMode,
    supabaseReady,
    connected,
    syncError,
    staffSession,
    signOutStaff,
    refreshSupabase: fetchSupabaseState,
    setSelectedTokenId,
    setActiveSeedLabel,
    commitLocalState,
    resetLocalSeed,
  }
}
