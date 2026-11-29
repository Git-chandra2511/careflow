'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Clock3,
  Eye,
  HeartHandshake,
  Loader2,
  MapPin,
  Radio,
  Search,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react'
import {
  buildBeaconDisplayModel,
  getBeaconEventKey,
  getBeaconPhase,
  triggerBeaconVibration,
} from '@/lib/beacon-helpers'
import { formatTimeLabel, isConsultationService, timeAgoLabel } from '@/lib/careflow-engine'
import type { Doctor, Token, WaitEstimate } from '@/lib/careflow-types'
import { BeaconOverlay } from './BeaconOverlay'
import { PatientJourney } from './PatientJourney'
import { StatusBadge } from './StatusBadge'

const PREF_AUTO_BEACON_KEY = 'careflow_pref_beacon_auto'
const PREF_VIBRATE_KEY = 'careflow_pref_beacon_vibrate'

export function PatientView({
  tokens,
  doctors,
  currentToken,
  currentWait,
  onSelectToken,
  quietZone,
  onToggleQuietZone,
  onToggleSteppingOut,
  steppingPending,
  onRespondReassignment,
  reassignPending,
  lookup,
  onLookupChange,
  onLookupSubmit,
  lookupPending,
  lookupResult,
  lookupSearched,
  onLoadLookedUpToken,
  lockedPatientMode = false,
  onExitPatientView,
  isOffline = false,
}: {
  tokens: Token[]
  doctors: Doctor[]
  currentToken: Token | null
  currentWait: WaitEstimate | null
  onSelectToken: (tokenId: string) => void
  quietZone: boolean
  onToggleQuietZone: () => void
  onToggleSteppingOut: (token: Token) => void
  steppingPending: boolean
  onRespondReassignment: (tokenId: string, accept: boolean) => void
  reassignPending: boolean
  lookup: string
  onLookupChange: (val: string) => void
  onLookupSubmit: () => void
  lookupPending: boolean
  lookupResult: Token | null
  lookupSearched: boolean
  onLoadLookedUpToken: (token: Token) => void
  lockedPatientMode?: boolean
  onExitPatientView?: () => void
  isOffline?: boolean
}) {
  const [beaconOpen, setBeaconOpen] = useState(false)
  const [autoBeacon, setAutoBeacon] = useState(true)
  const [vibrationAlerts, setVibrationAlerts] = useState(true)
  const [borderHighlighted, setBorderHighlighted] = useState(false)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')

  const lastTokenIdRef = useRef<string | null>(currentToken?.id ?? null)
  const lastAlertedKeyRef = useRef<string | null>(null)
  const dismissedKeyRef = useRef<string | null>(null)
  const highlightTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const savedAuto = window.localStorage.getItem(PREF_AUTO_BEACON_KEY)
      if (savedAuto !== null) setAutoBeacon(savedAuto === 'true')
      const savedVib = window.localStorage.getItem(PREF_VIBRATE_KEY)
      if (savedVib !== null) setVibrationAlerts(savedVib === 'true')
    } catch {
      // Ignore storage access errors
    }
  }, [])

  const updateAutoBeacon = (next: boolean) => {
    setAutoBeacon(next)
    try {
      window.localStorage.setItem(PREF_AUTO_BEACON_KEY, String(next))
    } catch {
      // Ignore
    }
  }

  const updateVibrationAlerts = (next: boolean) => {
    setVibrationAlerts(next)
    try {
      window.localStorage.setItem(PREF_VIBRATE_KEY, String(next))
    } catch {
      // Ignore
    }
  }

  const beaconPhase = getBeaconPhase(currentToken, currentWait)
  const beaconEventKey = getBeaconEventKey(currentToken, beaconPhase)
  const beaconModel = useMemo(
    () => buildBeaconDisplayModel(currentToken, currentWait, doctors),
    [currentToken, currentWait, doctors],
  )

  // Clear per-visit Beacon state on logout, expiry, or switching visits
  useEffect(() => {
    const nextId = currentToken?.id ?? null
    if (lastTokenIdRef.current !== nextId) {
      lastTokenIdRef.current = nextId
      lastAlertedKeyRef.current = null
      dismissedKeyRef.current = null
      setBeaconOpen(false)
      setBorderHighlighted(false)
      setLiveAnnouncement('')
    }
  }, [currentToken?.id])

  // Trigger auto-activation, vibration, border highlight, and live-region announcement once per event
  useEffect(() => {
    if (!beaconEventKey || !beaconModel) {
      lastAlertedKeyRef.current = null
      return
    }
    if (lastAlertedKeyRef.current === beaconEventKey) return

    lastAlertedKeyRef.current = beaconEventKey

    if (autoBeacon && dismissedKeyRef.current !== beaconEventKey) {
      setBeaconOpen(true)
    }

    if (vibrationAlerts) {
      triggerBeaconVibration()
    }

    setBorderHighlighted(true)
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setBorderHighlighted(false)
    }, 1800)

    setLiveAnnouncement(
      `${beaconModel.heading}. Token ${beaconModel.tokenNumber}, ${beaconModel.department}, ${beaconModel.counterLabel}.`,
    )
  }, [beaconEventKey, beaconModel, autoBeacon, vibrationAlerts])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current)
      }
    }
  }, [])

  const handleCloseBeacon = useCallback(() => {
    setBeaconOpen(false)
    if (beaconEventKey) {
      dismissedKeyRef.current = beaconEventKey
    }
  }, [beaconEventKey])

  const handleToggleBeacon = () => {
    if (beaconOpen) {
      handleCloseBeacon()
    } else if (currentToken) {
      setBeaconOpen(true)
    }
  }
  const canSafeRoam =
    currentWait !== null && (currentWait.minMins > 20 || currentWait.pointMins > 20)
  const isTurnApproaching = Boolean(
    currentToken &&
      currentToken.status === 'Waiting' &&
      currentWait &&
      currentWait.patientsAhead <= 3,
  )

  const preferredDoc = currentToken?.preferredDoctorId
    ? doctors.find((d) => d.id === currentToken.preferredDoctorId) ?? null
    : null
  const assignedDoc = currentToken?.assignedDoctorId
    ? doctors.find((d) => d.id === currentToken.assignedDoctorId) ?? null
    : null
  const offeredDoc = currentToken?.reassignmentRequestedTo
    ? doctors.find((d) => d.id === currentToken.reassignmentRequestedTo) ?? null
    : null

  const showUnavailableNotice = Boolean(
    currentToken &&
      currentToken.status === 'Waiting' &&
      preferredDoc &&
      preferredDoc.availability === 'Unavailable',
  )

  const quietStateClass = !quietZone
    ? ''
    : currentToken?.status === 'Called'
      ? 'cf-quiet-called'
      : currentWait && currentWait.patientsAhead <= 2 && currentToken?.status === 'Waiting'
        ? 'cf-quiet-amber'
        : 'cf-quiet-calm'

  const statusMessage = !currentToken
    ? 'Select or look up a token to view live queue status.'
    : currentToken.status === 'Called'
      ? `Your token is called. Please proceed immediately to ${currentToken.service}${currentToken.counterId ? ` (${currentToken.counterId})` : ''}.`
      : currentToken.status === 'In Service'
        ? 'You are currently in service. If another department is needed, staff will confirm your next step here.'
        : currentToken.status === 'Skipped'
          ? `You were skipped while away. Grace-Window Recall is active (${currentToken.graceRemaining ?? 0} slot(s) remaining) — check in at the desk.`
          : currentToken.status === 'Completed'
            ? 'Your outpatient visit is complete. Thank you.'
            : currentToken.steppingOut
              ? 'Safe-Roam break window is active. Staff see your Stepping Out badge while your place is held.'
              : 'Your position is synced live. Stay nearby or use Safe-Roam if wait exceeds 20 minutes.'

  return (
    <div className={`cf-patient-shell ${quietStateClass}`}>
      <div className="cf-sr-only" aria-live="polite" role="status">
        {liveAnnouncement}
      </div>

      <BeaconOverlay
        open={beaconOpen}
        model={beaconModel}
        borderHighlighted={borderHighlighted}
        isOffline={isOffline}
        onClose={handleCloseBeacon}
      />

      <div className="cf-patient-main">
        {isTurnApproaching && (
          <div
            className={`cf-approach-alert ${currentToken?.steppingOut ? 'cf-approach-urgent' : ''}`}
            role="alert"
          >
            <Bell size={18} aria-hidden="true" />
            <div>
              <b>
                {currentToken?.steppingOut
                  ? 'Your turn is approaching — return to waiting area now'
                  : 'Your turn is approaching'}
              </b>
              <span>
                {currentWait?.patientsAhead === 0
                  ? `You are next in line at ${currentToken?.service}.`
                  : `${currentWait?.patientsAhead} token(s) ahead of you at ${currentToken?.service}.`}
              </span>
            </div>
          </div>
        )}

        {(showUnavailableNotice || offeredDoc) && currentToken && (
          <div className="cf-alert-amber" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <div className="cf-reassign-box">
              <b>
                {offeredDoc
                  ? `Doctor reassignment offered: ${offeredDoc.name}`
                  : `${preferredDoc?.name} is currently Unavailable`}
              </b>
              <span>
                {offeredDoc
                  ? `Would you like to transfer to ${offeredDoc.name} (${offeredDoc.assignedCounterId ?? 'Active'}) or keep waiting for ${preferredDoc?.name ?? 'your original doctor'}?`
                  : 'Your doctor preference is preserved. Staff can offer a transfer to another active doctor if you wish.'}
              </span>
              {offeredDoc && (
                <div className="cf-reassign-actions">
                  <button
                    className="cf-btn cf-btn-primary cf-btn-xs"
                    disabled={reassignPending}
                    onClick={() => onRespondReassignment(currentToken.id, true)}
                  >
                    Accept {offeredDoc.name}
                  </button>
                  <button
                    className="cf-btn cf-btn-outline cf-btn-xs"
                    disabled={reassignPending}
                    onClick={() => onRespondReassignment(currentToken.id, false)}
                  >
                    Keep waiting
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        <section className={`cf-card cf-patient-hero ${quietStateClass}`} aria-label="Active patient token">
          <div className="cf-patient-top">
            <span className="cf-kicker">LIVE PATIENT TOKEN</span>
            <div className="cf-patient-controls">
              <button
                type="button"
                className={`cf-btn cf-btn-sm cf-beacon-toggle-btn ${beaconOpen ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                onClick={handleToggleBeacon}
                aria-pressed={beaconOpen}
                aria-label="Toggle High-Contrast Beacon Mode"
                disabled={!currentToken}
              >
                <Radio size={14} aria-hidden="true" /> Beacon Mode
              </button>
              <button
                type="button"
                className={`cf-btn cf-btn-sm ${quietZone ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                onClick={onToggleQuietZone}
                aria-pressed={quietZone}
              >
                <Eye size={14} /> {quietZone ? 'Quiet-Zone On' : 'Quiet-Zone'}
              </button>
              {!lockedPatientMode ? (
                <select
                  aria-label="Switch active token"
                  className="cf-compact-select"
                  value={currentToken?.id ?? ''}
                  onChange={(e) => onSelectToken(e.target.value)}
                >
                  {tokens.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} · {t.service}
                    </option>
                  ))}
                </select>
              ) : (
                onExitPatientView && (
                  <button
                    type="button"
                    className="cf-btn cf-btn-outline cf-btn-sm"
                    onClick={onExitPatientView}
                  >
                    Exit patient view
                  </button>
                )
              )}
            </div>
          </div>

          <div className="cf-token-hero-row">
            <div>
              <div className="cf-token-huge">{currentToken?.id ?? '—'}</div>
              <div className="cf-token-dept">
                <MapPin size={15} aria-hidden="true" />
                <span>{currentToken?.service ?? 'No department'}</span>
                {currentToken?.counterId && (
                  <span className="cf-counter-chip">Counter {currentToken.counterId}</span>
                )}
              </div>
              {currentToken && isConsultationService(currentToken.service) && (
                <div className="cf-token-doctor">
                  <Stethoscope size={14} aria-hidden="true" />
                  <span>
                    {assignedDoc
                      ? `Assigned Doctor: ${assignedDoc.name}`
                      : preferredDoc
                        ? `Selected Doctor: ${preferredDoc.name}`
                        : 'Selected Doctor: Any available doctor'}
                  </span>
                </div>
              )}
            </div>
            {currentToken && (
              <StatusBadge status={currentToken.steppingOut ? 'Stepping Out' : currentToken.status} />
            )}
          </div>

          <p className="cf-status-message">{statusMessage}</p>

          <div className="cf-beacon-prefs" role="group" aria-label="Beacon Mode preferences">
            <label className="cf-beacon-pref-item">
              <input
                type="checkbox"
                checked={autoBeacon}
                onChange={(e) => updateAutoBeacon(e.target.checked)}
              />
              <span>Automatically show when my turn approaches</span>
            </label>
            <label className="cf-beacon-pref-item">
              <input
                type="checkbox"
                checked={vibrationAlerts}
                onChange={(e) => updateVibrationAlerts(e.target.checked)}
              />
              <span>Vibration alerts</span>
            </label>
          </div>

          {quietZone && (
            <div className={`cf-quiet-banner ${quietStateClass}`} role="status">
              <b>
                {currentToken?.status === 'Called'
                  ? 'NOW CALLED — PROCEED TO COUNTER'
                  : currentWait && currentWait.patientsAhead <= 2 && currentToken?.status === 'Waiting'
                    ? 'GET READY — 2 OR FEWER TOKENS AHEAD'
                    : 'QUIET-ZONE ACTIVE — VISUAL SCREEN BEACON'}
              </b>
              <small>Visual color cue + vibration (when supported while this page is open).</small>
            </div>
          )}

          <div className="cf-wait-grid">
            <div className="cf-wait-box">
              <span>Estimated wait</span>
              <strong>{currentWait?.label ?? '—'}</strong>
              <small>
                {currentWait?.insufficientData
                  ? 'Wide estimate shown until 2+ completions are recorded.'
                  : `${currentWait?.activeCounters ?? 0} active counter(s) · ~${currentWait?.avgDuration ?? 0}m avg`}
              </small>
            </div>
            <div className="cf-wait-box">
              <span>Patients ahead</span>
              <strong>
                {currentToken?.status === 'Waiting' || currentToken?.status === 'Registered'
                  ? String(currentWait?.patientsAhead ?? 0)
                  : currentToken?.status === 'Called' || currentToken?.status === 'In Service'
                    ? '0 (Your turn)'
                    : '—'}
              </strong>
              <small>
                <Clock3 size={12} aria-hidden="true" /> Updated{' '}
                {currentToken ? `${formatTimeLabel(currentToken.updated)} (${timeAgoLabel(currentToken.updated)})` : '—'}
              </small>
            </div>
          </div>

          {currentToken && (
            <div className="cf-patient-journey-wrap">
              <span className="cf-kicker">YOUR VISIT JOURNEY</span>
              <PatientJourney token={currentToken} />
              {!currentToken.confirmedNextService && currentToken.status !== 'Completed' && (
                <small className="cf-journey-note">
                  Additional departments appear only after staff confirm your next step.
                </small>
              )}
            </div>
          )}
        </section>

        <section className="cf-card cf-safe-roam-card" aria-label="Safe-Roam break window">
          <div className="cf-safe-roam-info">
            <div className="cf-safe-roam-title">
              <HeartHandshake size={18} aria-hidden="true" />
              <div>
                <h3>Safe-Roam Break Window</h3>
                <p>
                  {canSafeRoam || currentToken?.steppingOut
                    ? 'Let staff know if you step away briefly. Your queue position stays preserved, and this screen alerts you when 3 tokens remain.'
                    : 'Unlocks automatically when your estimated wait exceeds 20 minutes.'}
                </p>
              </div>
            </div>
          </div>
          <button
            className={`cf-btn ${currentToken?.steppingOut ? 'cf-btn-secondary' : 'cf-btn-primary'}`}
            disabled={
              steppingPending ||
              !currentToken ||
              currentToken.status !== 'Waiting' ||
              (!canSafeRoam && !currentToken.steppingOut)
            }
            onClick={() => currentToken && onToggleSteppingOut(currentToken)}
          >
            {steppingPending ? (
              <Loader2 size={15} className="cf-spin" />
            ) : (
              <ArrowRight size={15} />
            )}
            <span>{currentToken?.steppingOut ? "I'm Back" : 'Stepping Out'}</span>
          </button>
        </section>
      </div>

      {!lockedPatientMode && (
        <aside className="cf-patient-side">
          <section className="cf-card" aria-labelledby="passcode-lookup-title">
          <div className="cf-card-head compact">
            <div>
              <span className="cf-kicker">CAREGIVER LOOKUP</span>
              <h3 id="passcode-lookup-title">Track by Pass-Code</h3>
              <p>Enter the 6-character pass-code from the registration receipt (e.g. CF-892K).</p>
            </div>
          </div>

          <form
            className="cf-lookup-form"
            onSubmit={(e) => {
              e.preventDefault()
              onLookupSubmit()
            }}
          >
            <label htmlFor="cf-passcode-input" className="cf-sr-only">
              Caregiver pass-code
            </label>
            <input
              id="cf-passcode-input"
              placeholder="e.g. CF-892K"
              value={lookup}
              onChange={(e) => onLookupChange(e.target.value)}
            />
            <button type="submit" className="cf-btn cf-btn-primary" disabled={lookupPending} aria-label="Look up pass-code">
              {lookupPending ? <Loader2 size={15} className="cf-spin" /> : <Search size={15} />}
            </button>
          </form>

          {lookupResult ? (
            <div className="cf-lookup-found">
              <div>
                <b>{lookupResult.id}</b>
                <span>
                  {lookupResult.service} · {lookupResult.status}
                </span>
              </div>
              <button className="cf-btn cf-btn-outline cf-btn-sm" onClick={() => onLoadLookedUpToken(lookupResult)}>
                View token <ArrowRight size={13} />
              </button>
            </div>
          ) : (
            lookupSearched &&
            lookup.trim() !== '' && (
              <p className="cf-lookup-empty" role="status">
                No matching token found. Check the pass-code on your receipt and try again.
              </p>
            )
          )}

          <div className="cf-privacy-micro">
            <ShieldCheck size={14} /> Zero patient names or medical conditions exposed.
          </div>
        </section>
      </aside>
      )}
    </div>
  )
}
