'use client'

import { useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Clock3,
  Loader2,
  Pause,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserCheck,
  XCircle,
} from 'lucide-react'
import {
  SERVICES,
  estimateWaitForToken,
  isConsultationService,
  sortActiveQueueDisplay,
  type SurgeStatus,
} from '@/lib/careflow-engine'
import type {
  Counter,
  CounterStatus,
  Doctor,
  PriorityTier,
  ServicePoint,
  Token,
  TokenStatus,
} from '@/lib/careflow-types'
import { PriorityBadge, StatusBadge } from './StatusBadge'

export function StaffView({
  tokens,
  counters,
  doctors,
  surgeStatus,
  staffFilter,
  onFilterChange,
  doctorFilter,
  onDoctorFilterChange,
  onCallNext,
  onTransition,
  onCycleCounter,
  onOverridePriority,
  onOfferReassignment,
  pendingKey,
  highlightedTokenIds,
  visitProfiles = {},
  faceDemoEnabled = false,
  onVerifyRelinkProfile,
}: {
  tokens: Token[]
  counters: Counter[]
  doctors: Doctor[]
  surgeStatus: SurgeStatus
  staffFilter: 'All services' | ServicePoint
  onFilterChange: (f: 'All services' | ServicePoint) => void
  doctorFilter: string
  onDoctorFilterChange: (id: string) => void
  onCallNext: (svc: ServicePoint, doctorId?: string | null) => void
  onTransition: (
    tokenId: string,
    targetStatus: TokenStatus,
    nextService?: 'Discharge' | ServicePoint,
    doctorId?: string | null,
  ) => void
  onCycleCounter: (counterId: string, nextStatus: CounterStatus) => void
  onOverridePriority: (tokenId: string, newPriority: PriorityTier, reason: string) => Promise<boolean>
  onOfferReassignment: (tokenId: string, targetDoctorId: string) => void
  pendingKey: string | null
  highlightedTokenIds: Set<string>
  visitProfiles?: Record<string, { patientCode: string; fullName: string; dateOfBirth: string }>
  faceDemoEnabled?: boolean
  onVerifyRelinkProfile?: (
    patientCode: string,
    dateOfBirth: string,
    staffVerifiedInPerson: boolean,
  ) => Promise<boolean>
}) {
  const [routeTargets, setRouteTargets] = useState<Record<string, 'Discharge' | ServicePoint>>({})
  const [reassignTargets, setReassignTargets] = useState<Record<string, string>>({})
  const [overrideTokenId, setOverrideTokenId] = useState<string | null>(null)
  const [overridePriority, setOverridePriority] = useState<PriorityTier>('Senior / Assisted')
  const [overrideReason, setOverrideReason] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [quickFilter, setQuickFilter] = useState<'all' | 'waiting' | 'skipped' | 'urgent'>('all')
  const [relinkCode, setRelinkCode] = useState('')
  const [relinkDob, setRelinkDob] = useState('')
  const [relinkVerifiedInPerson, setRelinkVerifiedInPerson] = useState(false)

  const allVisible = sortActiveQueueDisplay(tokens, staffFilter)
  const visibleTokens = allVisible.filter((t) => {
    if (doctorFilter === 'all') return true
    if (doctorFilter === 'shared') return isConsultationService(t.service) && !t.preferredDoctorId
    return t.preferredDoctorId === doctorFilter || t.assignedDoctorId === doctorFilter
  })

  const currentActiveTokens = visibleTokens.filter(
    (t) => t.status === 'In Service' || t.status === 'Called',
  )
  const rawQueueTokens = visibleTokens.filter(
    (t) => t.status !== 'In Service' && t.status !== 'Called',
  )

  const waitingCount = rawQueueTokens.filter((t) => t.status === 'Waiting' || t.status === 'Registered').length
  const skippedCount = rawQueueTokens.filter((t) => t.status === 'Skipped').length
  const urgentCount = rawQueueTokens.filter((t) => t.priority !== 'Normal').length

  const q = searchQuery.trim().toLowerCase()
  const queueTokens = rawQueueTokens.filter((t) => {
    if (quickFilter === 'waiting' && t.status !== 'Waiting' && t.status !== 'Registered') return false
    if (quickFilter === 'skipped' && t.status !== 'Skipped') return false
    if (quickFilter === 'urgent' && t.priority === 'Normal') return false
    if (!q) return true
    const docName = (doctors.find((d) => d.id === t.preferredDoctorId || d.id === t.assignedDoctorId)?.name ?? '').toLowerCase()
    return (
      t.id.toLowerCase().includes(q) ||
      t.service.toLowerCase().includes(q) ||
      t.group.toLowerCase().includes(q) ||
      docName.includes(q)
    )
  })

  const filteredCounters = counters.filter(
    (c) => staffFilter === 'All services' || c.service === staffFilter,
  )
  const activeCounterCount = filteredCounters.filter((c) => c.status === 'Active').length

  const activeCallDoctorId =
    doctorFilter !== 'all' && doctorFilter !== 'shared' ? doctorFilter : null
  const nextWaitingToken =
    rawQueueTokens.find((t) => t.status === 'Waiting' || t.status === 'Registered') ?? null
  const callNextTargetService: ServicePoint | null =
    staffFilter !== 'All services' ? staffFilter : nextWaitingToken?.service ?? null

  const isPending = (key: string) => pendingKey === key
  const anyPending = pendingKey !== null

  const getDoctorName = (id?: string | null) =>
    id ? doctors.find((d) => d.id === id)?.name ?? 'Doctor' : null

  const submitOverride = async () => {
    if (!overrideTokenId) return
    const ok = await onOverridePriority(overrideTokenId, overridePriority, overrideReason)
    if (ok) {
      setOverrideTokenId(null)
      setOverrideReason('')
    }
  }

  return (
    <div className="cf-staff-stack">
      {surgeStatus.isSurge && (
        <div className="cf-alert-banner cf-alert-critical" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <b>Surge Alert Active:</b> <span>{surgeStatus.reasons.join(' · ')}</span>
          </div>
        </div>
      )}

      <section className="cf-staff-kpi-strip" aria-label="Live queue quick filters">
        <button
          type="button"
          className={`cf-staff-kpi cf-kpi-cyan ${quickFilter === 'all' ? 'is-active' : ''}`}
          onClick={() => setQuickFilter('all')}
        >
          <span>Called / In Service</span>
          <strong>{currentActiveTokens.length}</strong>
          <small>Active at counters</small>
        </button>
        <button
          type="button"
          className={`cf-staff-kpi cf-kpi-emerald ${quickFilter === 'waiting' ? 'is-active' : ''}`}
          onClick={() => setQuickFilter((p) => (p === 'waiting' ? 'all' : 'waiting'))}
        >
          <span>Waiting in Line</span>
          <strong>{waitingCount}</strong>
          <small>Tap to filter waiting</small>
        </button>
        <button
          type="button"
          className={`cf-staff-kpi cf-kpi-amber ${quickFilter === 'urgent' ? 'is-active' : ''}`}
          onClick={() => setQuickFilter((p) => (p === 'urgent' ? 'all' : 'urgent'))}
        >
          <span>Urgent / Assisted</span>
          <strong>{urgentCount}</strong>
          <small>Priority tokens</small>
        </button>
        <button
          type="button"
          className={`cf-staff-kpi cf-kpi-violet ${quickFilter === 'skipped' ? 'is-active' : ''}`}
          onClick={() => setQuickFilter((p) => (p === 'skipped' ? 'all' : 'skipped'))}
        >
          <span>Skipped (Grace)</span>
          <strong>{skippedCount}</strong>
          <small>Ready for recall</small>
        </button>
        <div className="cf-staff-kpi cf-kpi-indigo">
          <span>Active Counters</span>
          <strong>
            {activeCounterCount} / {filteredCounters.length}
          </strong>
          <small>{staffFilter === 'All services' ? 'All departments' : staffFilter}</small>
        </div>
      </section>

      <section className="cf-card cf-staff-controls" aria-label="Department and counter controls">
        <div className="cf-staff-toolbar">
          <div className="cf-filter-pills" role="tablist" aria-label="Filter by department">
            {(['All services', ...SERVICES] as const).map((item) => {
              const deptCount = tokens.filter(
                (t) =>
                  (item === 'All services' || t.service === item) &&
                  ['Registered', 'Waiting', 'Skipped'].includes(t.status),
              ).length
              return (
                <button
                  key={item}
                  role="tab"
                  aria-selected={staffFilter === item}
                  className={`cf-pill-tab ${staffFilter === item ? 'active' : ''}`}
                  onClick={() => onFilterChange(item)}
                >
                  <span>{item}</span>
                  <span className="cf-pill-count">{deptCount}</span>
                </button>
              )
            })}
          </div>

          <div className="cf-staff-right-tools">
            <select
              aria-label="Filter queue by doctor"
              className="cf-compact-select"
              value={doctorFilter}
              onChange={(e) => onDoctorFilterChange(e.target.value)}
            >
              <option value="all">All doctors</option>
              <option value="shared">Any available doctor (Shared)</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.availability})
                </option>
              ))}
            </select>

            {callNextTargetService && (
              <button
                className="cf-btn cf-btn-primary"
                disabled={anyPending || !nextWaitingToken}
                onClick={() => onCallNext(callNextTargetService, activeCallDoctorId)}
              >
                {isPending(`call-next-${callNextTargetService}`) ? (
                  <Loader2 size={14} className="cf-spin" />
                ) : (
                  <ArrowRight size={14} />
                )}
                <span>
                  {activeCallDoctorId
                    ? `Call Next (${getDoctorName(activeCallDoctorId)})`
                    : staffFilter !== 'All services'
                      ? `Call Next in ${staffFilter}`
                      : `Call Next (${nextWaitingToken?.id ?? 'Line'})`}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="cf-counter-grid">
          {filteredCounters.map((c) => (
            <div className={`cf-counter-card cf-counter-${c.status.toLowerCase()}`} key={c.id}>
              <div className="cf-counter-top">
                <b>{c.id}</b>
                <StatusBadge status={c.status} />
              </div>
              <small className="cf-counter-sub">
                {c.name} · {c.service}
              </small>
              <div className="cf-counter-serving">
                {c.currentTokenId ? `Serving ${c.currentTokenId}` : 'Idle'}
              </div>
              <div className="cf-counter-actions">
                <button
                  disabled={anyPending || c.status === 'Active'}
                  className={`cf-btn-open ${c.status === 'Active' ? 'is-selected' : ''}`}
                  onClick={() => onCycleCounter(c.id, 'Active')}
                >
                  <Play size={11} /> Active
                </button>
                <button
                  disabled={anyPending || c.status === 'Paused'}
                  className={`cf-btn-pause ${c.status === 'Paused' ? 'is-selected' : ''}`}
                  onClick={() => onCycleCounter(c.id, 'Paused')}
                >
                  <Pause size={11} /> Pause
                </button>
                <button
                  disabled={anyPending || c.status === 'Unavailable'}
                  className={`cf-btn-close ${c.status === 'Unavailable' ? 'is-selected' : ''}`}
                  onClick={() => onCycleCounter(c.id, 'Unavailable')}
                >
                  <XCircle size={11} /> Off
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="cf-card cf-current-panel" aria-label="Current patients called or in service">
        <div className="cf-card-head compact">
          <div>
            <span className="cf-kicker">CURRENT PATIENT PANEL</span>
            <h3>Called &amp; In Service ({currentActiveTokens.length})</h3>
          </div>
        </div>

        {currentActiveTokens.length === 0 ? (
          <div className="cf-empty-state">
            <UserCheck size={20} aria-hidden="true" />
            <p>No patient is currently Called or In Service for this filter. Call the next waiting token below.</p>
          </div>
        ) : (
          <div className="cf-active-cards">
            {currentActiveTokens.map((token) => {
              const nextRoute = routeTargets[token.id] ?? 'Discharge'
              const rowBusy = pendingKey?.startsWith(`token-${token.id}`) ?? false
              const highlighted = highlightedTokenIds.has(token.id)
              const docLabel = getDoctorName(token.assignedDoctorId ?? token.preferredDoctorId)

              return (
                <div
                  key={token.id}
                  className={`cf-active-patient-card ${
                    token.status === 'Called' ? 'cf-active-called' : 'cf-active-inservice'
                  } ${highlighted ? 'cf-row-updated' : ''}`}
                >
                  <div className="cf-active-patient-meta">
                    <div className="cf-active-id-row">
                      <strong className="cf-token-md">{token.id}</strong>
                      <StatusBadge status={token.status} />
                      <PriorityBadge priority={token.priority} />
                    </div>
                    <div className="cf-active-dept">
                      {token.service} {token.counterId ? `· Counter ${token.counterId}` : ''}
                      {docLabel ? ` · ${docLabel}` : ''}
                      {token.group ? ` · Group ${token.group}` : ''}
                      {visitProfiles[token.id] ? (
                        <>
                          {' '}
                          · <b>{visitProfiles[token.id].fullName}</b> ({visitProfiles[token.id].patientCode})
                        </>
                      ) : null}
                    </div>
                  </div>

                  <div className="cf-active-patient-actions">
                    {token.status === 'Called' && (
                      <>
                        <button
                          className="cf-btn cf-btn-primary cf-btn-sm"
                          disabled={anyPending}
                          onClick={() => onTransition(token.id, 'In Service')}
                        >
                          {rowBusy ? <Loader2 size={13} className="cf-spin" /> : null}
                          Start Service
                        </button>
                        <button
                          className="cf-btn cf-btn-outline cf-btn-sm"
                          disabled={anyPending}
                          onClick={() => onTransition(token.id, 'Skipped')}
                        >
                          Skip (Grace)
                        </button>
                        <button
                          className="cf-btn cf-btn-outline cf-btn-sm"
                          disabled={anyPending}
                          onClick={() => onTransition(token.id, 'No-Show')}
                        >
                          No-Show
                        </button>
                      </>
                    )}
                    {token.status === 'In Service' && (
                      <>
                        <select
                          aria-label={`Next department for ${token.id}`}
                          className="cf-compact-select"
                          value={nextRoute}
                          disabled={anyPending}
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
                        <button
                          className="cf-btn cf-btn-primary cf-btn-sm"
                          disabled={anyPending}
                          onClick={() => onTransition(token.id, 'Completed', nextRoute)}
                        >
                          {rowBusy ? <Loader2 size={13} className="cf-spin" /> : null}
                          {nextRoute === 'Discharge' ? 'Complete' : 'Route & Complete'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {overrideTokenId && (
        <div className="cf-card cf-override-bar" role="dialog" aria-label="Manual priority override">
          <b>Priority override for {overrideTokenId}</b>
          <div className="cf-override-controls">
            <select
              aria-label="Override priority tier"
              value={overridePriority}
              onChange={(e) => setOverridePriority(e.target.value as PriorityTier)}
            >
              <option value="Normal">Normal</option>
              <option value="Senior / Assisted">Senior / Assisted</option>
              <option value="Staff-flagged urgent">Staff-flagged urgent</option>
            </select>
            <input
              aria-label="Required audit reason"
              placeholder="Required audit reason (e.g. Mobility assistance)"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
            />
            <button className="cf-btn cf-btn-primary cf-btn-sm" disabled={anyPending} onClick={submitOverride}>
              {isPending(`override-${overrideTokenId}`) ? <Loader2 size={13} className="cf-spin" /> : null}
              Save Override
            </button>
            <button className="cf-btn cf-btn-outline cf-btn-sm" onClick={() => setOverrideTokenId(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <section className="cf-card cf-queue-table-card" aria-label="Waiting queue">
        <div className="cf-card-head compact">
          <div>
            <span className="cf-kicker">WAITING &amp; RECALL QUEUE · FIFO BY PRIORITY</span>
            <h3>Queued tokens ({queueTokens.length})</h3>
          </div>
          <div className="cf-queue-tools">
            <label className="cf-search-box">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search queued tokens"
                placeholder="Search token, doctor, group..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>
            <span className="cf-privacy-micro">
              <ShieldCheck size={14} /> Single-active-queue enforced
            </span>
          </div>
        </div>

        {queueTokens.length === 0 ? (
          <div className="cf-empty-state">
            <p>No waiting or skipped tokens match this department / doctor filter.</p>
          </div>
        ) : (
          <div className="cf-table-wrap">
            <table className="cf-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Token</th>
                  <th>Department</th>
                  <th>Doctor</th>
                  <th>Priority</th>
                  <th>Est. Wait</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {queueTokens.map((token, idx) => {
                  const est = estimateWaitForToken(token, tokens, counters, Date.now(), doctors)
                  const rowBusy = pendingKey?.startsWith(`token-${token.id}`) ?? false
                  const highlighted = highlightedTokenIds.has(token.id)
                  const prefDoc = token.preferredDoctorId
                    ? doctors.find((d) => d.id === token.preferredDoctorId) ?? null
                    : null
                  const activeDeptDocs = doctors.filter(
                    (d) => d.department === token.service && d.availability === 'Active' && d.id !== token.preferredDoctorId,
                  )
                  const prefUnavailable = Boolean(prefDoc && prefDoc.availability === 'Unavailable')
                  const targetTransfer = reassignTargets[token.id] ?? activeDeptDocs[0]?.id ?? ''

                  return (
                    <tr
                      key={token.id}
                      className={`${highlighted ? 'cf-row-updated' : ''} ${
                        idx === 0 && (token.status === 'Waiting' || token.status === 'Registered')
                          ? 'cf-row-next'
                          : ''
                      }`}
                    >
                      <td data-label="Line">
                        <span className="cf-line-num">#{idx + 1}</span>
                        {idx === 0 && (token.status === 'Waiting' || token.status === 'Registered') && (
                          <span className="cf-next-badge">
                            <Sparkles size={10} aria-hidden="true" /> NEXT
                          </span>
                        )}
                      </td>
                      <td data-label="Token">
                        <div className="cf-token-cell">
                          <b>{token.id}</b>
                          {visitProfiles[token.id] && (
                            <small className="cf-profile-inline">
                              {visitProfiles[token.id].fullName} · {visitProfiles[token.id].patientCode}
                            </small>
                          )}
                          {token.steppingOut && (
                            <span className="cf-stepping-tag">
                              <Clock3 size={11} /> Stepping Out
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Department">{token.service}</td>
                      <td data-label="Doctor">
                        {isConsultationService(token.service) ? (
                          <div className="cf-doc-cell">
                            <span className="cf-doc-inline">
                              <Stethoscope size={12} aria-hidden="true" />
                              {prefDoc ? prefDoc.name : 'Any available'}
                            </span>
                            {prefUnavailable && <small className="cf-doc-unavail-tag">Unavailable</small>}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Priority">
                        <div className="cf-priority-cell">
                          <PriorityBadge priority={token.priority} />
                          <button
                            className="cf-link-btn cf-link-xs"
                            disabled={anyPending}
                            onClick={() => {
                              setOverrideTokenId(token.id)
                              setOverridePriority(token.priority)
                            }}
                          >
                            Override
                          </button>
                        </div>
                      </td>
                      <td data-label="Est. Wait">
                        {est.insufficientData ? '20–40m (low data)' : `${est.minMins}–${est.maxMins}m`}
                      </td>
                      <td data-label="Status">
                        <StatusBadge status={token.status} />
                        {token.status === 'Skipped' && token.graceRemaining !== null && (
                          <small className="cf-grace-sub">Grace: {token.graceRemaining} slot(s)</small>
                        )}
                      </td>
                      <td data-label="Actions">
                        <div className="cf-row-actions">
                          {(token.status === 'Waiting' || token.status === 'Registered') && (
                            <>
                              <button
                                className="cf-btn cf-act-call cf-btn-xs"
                                disabled={anyPending || prefUnavailable}
                                title={prefUnavailable ? 'Preferred doctor is Unavailable' : undefined}
                                onClick={() => onTransition(token.id, 'Called', undefined, activeCallDoctorId)}
                              >
                                {rowBusy ? <Loader2 size={12} className="cf-spin" /> : null}
                                Call
                              </button>
                              <button
                                className="cf-btn cf-act-skip cf-btn-xs"
                                disabled={anyPending}
                                onClick={() => onTransition(token.id, 'Skipped')}
                              >
                                Skip
                              </button>
                              {prefUnavailable && activeDeptDocs.length > 0 && (
                                <div className="cf-offer-reassign">
                                  <select
                                    aria-label={`Offer transfer for ${token.id}`}
                                    className="cf-compact-select"
                                    value={targetTransfer}
                                    onChange={(e) =>
                                      setReassignTargets((p) => ({ ...p, [token.id]: e.target.value }))
                                    }
                                  >
                                    {activeDeptDocs.map((ad) => (
                                      <option key={ad.id} value={ad.id}>
                                        {ad.name}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    className="cf-btn cf-btn-secondary cf-btn-xs"
                                    disabled={anyPending || !targetTransfer}
                                    onClick={() => onOfferReassignment(token.id, targetTransfer)}
                                  >
                                    Offer Transfer
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                          {token.status === 'Skipped' && (
                            <>
                              <button
                                className="cf-btn cf-act-recall cf-btn-xs"
                                disabled={anyPending}
                                onClick={() => onTransition(token.id, 'Waiting')}
                              >
                                {rowBusy ? <Loader2 size={12} className="cf-spin" /> : null}
                                Recall (Grace)
                              </button>
                              <button
                                className="cf-btn cf-act-danger cf-btn-xs"
                                disabled={anyPending}
                                onClick={() => onTransition(token.id, 'No-Show')}
                              >
                                No-Show
                              </button>
                            </>
                          )}
                          <button
                            className="cf-btn cf-btn-ghost cf-btn-xs"
                            disabled={anyPending}
                            onClick={() => onTransition(token.id, 'Cancelled')}
                          >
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
        )}
      </section>

      {faceDemoEnabled && onVerifyRelinkProfile && (
        <section className="cf-card" aria-label="Staff verify and re-link patient profile for face kiosk">
          <div className="cf-card-head compact">
            <div>
              <span className="cf-kicker">STAFF LOOKUP &amp; IN-PERSON VERIFICATION</span>
              <h3>Verify &amp; Re-link Profile for Face Kiosk</h3>
            </div>
          </div>
          <div className="cf-override-controls">
            <input
              type="text"
              aria-label="Patient ID lookup aid (e.g. PT-8K4M2Q)"
              placeholder="Patient ID (e.g. PT-8K4M2Q)"
              value={relinkCode}
              onChange={(e) => setRelinkCode(e.target.value)}
            />
            <input
              type="date"
              aria-label="Date of Birth lookup aid"
              value={relinkDob}
              onChange={(e) => setRelinkDob(e.target.value)}
            />
            <button
              type="button"
              className="cf-btn cf-btn-primary cf-btn-sm"
              disabled={anyPending || !relinkCode.trim() || !relinkDob || !relinkVerifiedInPerson}
              onClick={async () => {
                const ok = await onVerifyRelinkProfile(relinkCode, relinkDob, relinkVerifiedInPerson)
                if (ok) {
                  setRelinkCode('')
                  setRelinkDob('')
                  setRelinkVerifiedInPerson(false)
                }
              }}
            >
              Verify &amp; Re-link
            </button>
          </div>
          <label className="cf-beacon-pref-item" style={{ marginTop: 8 }}>
            <input
              type="checkbox"
              checked={relinkVerifiedInPerson}
              onChange={(e) => setRelinkVerifiedInPerson(e.target.checked)}
            />
            <span>
              I verified the participant&apos;s identity in person (Patient ID + DOB is a lookup aid only, not standalone identity proof).
            </span>
          </label>
        </section>
      )}
    </div>
  )
}
