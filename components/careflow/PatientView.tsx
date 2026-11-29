'use client'

import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Clock3,
  Eye,
  HeartHandshake,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react'
import { formatTimeLabel, isConsultationService, timeAgoLabel } from '@/lib/careflow-engine'
import type { Doctor, Token, WaitEstimate } from '@/lib/careflow-types'
import { PatientJourney } from './PatientJourney'
import { StatusBadge } from './StatusBadge'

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
}) {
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
