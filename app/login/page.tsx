'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Activity,
  ArrowRight,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Ticket,
  UserRoundCheck,
} from 'lucide-react'
import {
  accessPatientTokenAction,
  selfCheckInPatientAction,
  verifyPortalRoleAction,
} from '@/app/actions/queue-actions'
import { SERVICES, isConsultationService } from '@/lib/careflow-engine'
import type { Doctor, ServicePoint } from '@/lib/careflow-types'
import { dbDoctorToDoctor } from '@/lib/supabase/adapters'
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client'
import type { DbDoctor } from '@/lib/supabase/types'

type LoginTab = 'patient' | 'staff' | 'admin'

export default function CareFlowLoginPage() {
  const router = useRouter()
  const [tab, setTab] = useState<LoginTab>('patient')

  // Patient pass-code & new-arrival self check-in state
  const [patientMode, setPatientMode] = useState<'passcode' | 'checkin'>('passcode')
  const [passcode, setPasscode] = useState('')
  const [checkinService, setCheckinService] = useState<ServicePoint>('General Consultation')
  const [checkinDoctorId, setCheckinDoctorId] = useState<string>('')
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [patientError, setPatientError] = useState('')
  const [patientLoading, setPatientLoading] = useState(false)

  // Staff & Admin email/password state
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)

  const configured = isSupabaseConfigured()

  useEffect(() => {
    const supabase = getSupabaseBrowserClient()
    if (!supabase) return
    supabase
      .from('doctors')
      .select('*')
      .order('name', { ascending: true })
      .then(({ data }: { data: DbDoctor[] | null }) => {
        if (data) setDoctors(data.map(dbDoctorToDoctor))
      })
  }, [])

  const handleSelfCheckIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setPatientError('')
    if (!configured) {
      setPatientError('Live Supabase is not configured. Open CareFlow in Demo Mode to test.')
      return
    }
    setPatientLoading(true)
    const res = await selfCheckInPatientAction({
      service: checkinService,
      preferredDoctorId: isConsultationService(checkinService) ? checkinDoctorId || null : null,
    })
    setPatientLoading(false)
    if (!res.ok || !res.data?.token) {
      setPatientError(res.error ?? 'Check-in failed.')
      return
    }
    try {
      window.sessionStorage.setItem('careflow_locked_token', res.data.token.id)
    } catch {
      // ignore
    }
    router.push(`/?view=patient&token=${encodeURIComponent(res.data.token.id)}`)
    router.refresh()
  }

  const handlePatientAccess = async (e: React.FormEvent) => {
    e.preventDefault()
    setPatientError('')

    if (!configured) {
      setPatientError('Live Supabase is not configured. Open CareFlow in Demo Mode to test.')
      return
    }

    setPatientLoading(true)
    const res = await accessPatientTokenAction(passcode)
    setPatientLoading(false)

    if (!res.ok || !res.data?.token) {
      setPatientError(res.error ?? 'Invalid or expired visit code.')
      return
    }

    try {
      window.sessionStorage.setItem('careflow_locked_token', res.data.token.id)
    } catch {
      // ignore
    }

    router.push(`/?view=patient&token=${encodeURIComponent(res.data.token.id)}`)
    router.refresh()
  }

  const handleStaffOrAdminLogin = async (e: React.FormEvent, portal: 'staff' | 'admin') => {
    e.preventDefault()
    setAuthError('')

    const supabase = getSupabaseBrowserClient()
    if (!supabase) {
      setAuthError('Supabase is not configured. Running in Demo Mode — return to CareFlow.')
      return
    }

    setAuthLoading(true)
    const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password })
    if (signInErr) {
      setAuthLoading(false)
      setAuthError('Invalid email or password.')
      return
    }

    const roleCheck = await verifyPortalRoleAction(portal)
    setAuthLoading(false)

    if (!roleCheck.ok || !roleCheck.data) {
      setAuthError(roleCheck.error ?? 'Unauthorized for this portal.')
      return
    }

    try {
      window.sessionStorage.removeItem('careflow_locked_token')
    } catch {
      // ignore
    }

    router.push(roleCheck.data.redirectTo)
    router.refresh()
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-5" style={{ background: '#F3F6FA' }}>
      <div className="cf-card max-w-lg w-full space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="cf-brand-mark" aria-hidden="true">
              <Activity size={20} strokeWidth={2.5} />
            </span>
            <div>
              <h1 className="text-xl font-bold" style={{ color: '#14243A', margin: 0 }}>
                CareFlow Access
              </h1>
              <p className="text-xs" style={{ color: '#64748B', margin: 0 }}>
                Northstar Medical Center · Outpatient Flow
              </p>
            </div>
          </div>
          <button className="cf-link-btn" onClick={() => router.push('/?view=hall')}>
            Public TV →
          </button>
        </div>

        {/* 3 Entry Tabs */}
        <div className="cf-login-tabs" role="tablist" aria-label="Select access portal">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'patient'}
            className={`cf-login-tab ${tab === 'patient' ? 'active' : ''}`}
            onClick={() => {
              setTab('patient')
              setAuthError('')
            }}
          >
            <Ticket size={16} aria-hidden="true" />
            <div>
              <b>Patient</b>
              <small>View your token and waiting status</small>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'staff'}
            className={`cf-login-tab ${tab === 'staff' ? 'active' : ''}`}
            onClick={() => {
              setTab('staff')
              setPatientError('')
              setAuthError('')
            }}
          >
            <UserRoundCheck size={16} aria-hidden="true" />
            <div>
              <b>Staff</b>
              <small>Manage registration and patient queues</small>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'admin'}
            className={`cf-login-tab ${tab === 'admin' ? 'active' : ''}`}
            onClick={() => {
              setTab('admin')
              setPatientError('')
              setAuthError('')
            }}
          >
            <LayoutDashboard size={16} aria-hidden="true" />
            <div>
              <b>Admin</b>
              <small>Manage hospital operations</small>
            </div>
          </button>
        </div>

        {!configured && (
          <div className="cf-feedback is-error" role="status">
            <span>
              <b>Demo Mode Active:</b> Configure <code>.env.local</code> to enable live Supabase authentication.
            </span>
          </div>
        )}

        {tab === 'patient' && (
          <div className="cf-form-stack">
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className={`cf-btn cf-btn-sm ${patientMode === 'passcode' ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                onClick={() => {
                  setPatientMode('passcode')
                  setPatientError('')
                }}
              >
                <KeyRound size={14} /> I have a Pass-Code
              </button>
              <button
                type="button"
                className={`cf-btn cf-btn-sm ${patientMode === 'checkin' ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                onClick={() => {
                  setPatientMode('checkin')
                  setPatientError('')
                }}
              >
                <Plus size={14} /> New Arrival Check-In
              </button>
            </div>

            {patientMode === 'passcode' ? (
              <form onSubmit={handlePatientAccess} className="cf-form-stack">
                <div className="cf-portal-note">
                  <KeyRound size={15} aria-hidden="true" />
                  <span>
                    <b>Already checked in?</b> Enter the 6-character pass-code from your slip. Temporary visit access—no account required.
                  </span>
                </div>

                <div className="cf-field">
                  <label htmlFor="patient-passcode">Visit Pass-Code (from your registration slip)</label>
                  <input
                    id="patient-passcode"
                    required
                    autoComplete="off"
                    placeholder="e.g. CF-892K"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                  />
                </div>

                {patientError && (
                  <div className="cf-inline-error" role="alert">
                    {patientError}
                  </div>
                )}

                <button type="submit" className="cf-btn cf-btn-primary cf-btn-full" disabled={patientLoading}>
                  {patientLoading ? <Loader2 size={15} className="cf-spin" /> : <Ticket size={15} />}
                  <span>{patientLoading ? 'Verifying visit...' : 'Access my token'}</span>
                  {!patientLoading && <ArrowRight size={15} />}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSelfCheckIn} className="cf-form-stack">
                <div className="cf-portal-note">
                  <Ticket size={15} aria-hidden="true" />
                  <span>
                    <b>Self-Service Check-In:</b> Select your department to generate a live token &amp; pass-code. For urgent/senior priority assistance, visit the staff desk.
                  </span>
                </div>

                <div className="cf-field">
                  <label htmlFor="kiosk-service">Department</label>
                  <select
                    id="kiosk-service"
                    value={checkinService}
                    onChange={(e) => {
                      setCheckinService(e.target.value as ServicePoint)
                      setCheckinDoctorId('')
                    }}
                  >
                    {SERVICES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                {isConsultationService(checkinService) && (
                  <div className="cf-field">
                    <label htmlFor="kiosk-doctor">Doctor preference</label>
                    <select
                      id="kiosk-doctor"
                      value={checkinDoctorId}
                      onChange={(e) => setCheckinDoctorId(e.target.value)}
                    >
                      <option value="">Any available doctor</option>
                      {doctors
                        .filter((d) => d.department === checkinService && d.availability !== 'Unavailable')
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.specialty})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {patientError && (
                  <div className="cf-inline-error" role="alert">
                    {patientError}
                  </div>
                )}

                <button type="submit" className="cf-btn cf-btn-primary cf-btn-full" disabled={patientLoading}>
                  {patientLoading ? <Loader2 size={15} className="cf-spin" /> : <Plus size={15} />}
                  <span>{patientLoading ? 'Issuing token...' : 'Check in & get my token'}</span>
                  {!patientLoading && <ArrowRight size={15} />}
                </button>
              </form>
            )}
          </div>
        )}

        {(tab === 'staff' || tab === 'admin') && (
          <form onSubmit={(e) => handleStaffOrAdminLogin(e, tab)} className="cf-form-stack">
            <div className="cf-portal-note">
              <Lock size={15} aria-hidden="true" />
              <span>
                {tab === 'admin'
                  ? 'Administrator login is verified on the server (administrator role & facility required).'
                  : 'Authorized registration_staff and counter_staff sign-in.'}
              </span>
            </div>

            <div className="cf-field">
              <label htmlFor="portal-email">
                {tab === 'admin' ? 'Administrator Email' : 'Staff Email'}
              </label>
              <input
                id="portal-email"
                type="email"
                required
                placeholder={tab === 'admin' ? 'admin@hospital.example' : 'staff@hospital.example'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="cf-field">
              <label htmlFor="portal-password">Password</label>
              <input
                id="portal-password"
                type="password"
                required
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {authError && (
              <div className="cf-inline-error" role="alert">
                {authError}
              </div>
            )}

            <button type="submit" className="cf-btn cf-btn-primary cf-btn-full" disabled={authLoading}>
              {authLoading ? <Loader2 size={15} className="cf-spin" /> : <Lock size={15} />}
              <span>
                {authLoading
                  ? 'Verifying credentials...'
                  : tab === 'admin'
                    ? 'Sign in to Admin Dashboard'
                    : 'Sign in to Staff Workspace'}
              </span>
              {!authLoading && <ArrowRight size={15} />}
            </button>
          </form>
        )}

        <div
          className="flex items-center justify-between pt-3 border-t text-xs"
          style={{ borderColor: '#E4EAF0', color: '#64748B' }}
        >
          <span className="flex items-center gap-1.5">
            <ShieldCheck size={14} /> Role &amp; facility verified server-side
          </span>
          <button className="cf-link-btn" onClick={() => router.push('/?view=patient')}>
            Patient View →
          </button>
        </div>
      </div>
    </main>
  )
}
