'use client'

import { ArrowRight, ChevronDown, Copy, Eye, Loader2, Plus, Printer, ShieldCheck, Stethoscope, Ticket } from 'lucide-react'
import {
  SERVICES,
  estimateWaitForDoctor,
  estimateWaitForToken,
  isConsultationService,
  sortServiceQueue,
} from '@/lib/careflow-engine'
import type {
  AuditEntry,
  Counter,
  Doctor,
  PriorityTier,
  ServicePoint,
  Token,
  WaitEstimate,
} from '@/lib/careflow-types'
import { StatusBadge } from './StatusBadge'

export function RegistrationView({
  service,
  onServiceChange,
  priority,
  onPriorityChange,
  group,
  onGroupChange,
  preferredDoctorId,
  onPreferredDoctorChange,
  doctors,
  formError,
  submitting,
  onRegister,
  tokens,
  counters,
  audit,
  currentToken,
  currentWait,
  onCopySlip,
  onOpenPatientView,
  onOpenStaffView,
}: {
  service: ServicePoint
  onServiceChange: (v: ServicePoint) => void
  priority: PriorityTier
  onPriorityChange: (v: PriorityTier) => void
  group: string
  onGroupChange: (v: string) => void
  preferredDoctorId: string | null
  onPreferredDoctorChange: (id: string | null) => void
  doctors: Doctor[]
  formError: string
  submitting: boolean
  onRegister: () => void
  tokens: Token[]
  counters: Counter[]
  audit: AuditEntry[]
  currentToken: Token | null
  currentWait: WaitEstimate | null
  onCopySlip: (t: Token) => void
  onOpenPatientView: () => void
  onOpenStaffView: () => void
}) {
  const showDoctorPicker = isConsultationService(service)
  const deptDoctors = doctors.filter((d) => d.department === service)
  const anyDocEst = estimateWaitForDoctor(null, service, tokens, counters, doctors)

  const receiptDoctorName = currentToken
    ? currentToken.assignedDoctorId
      ? doctors.find((d) => d.id === currentToken.assignedDoctorId)?.name ?? 'Assigned Doctor'
      : currentToken.preferredDoctorId
        ? doctors.find((d) => d.id === currentToken.preferredDoctorId)?.name ?? 'Selected Doctor'
        : isConsultationService(currentToken.service)
          ? 'Any available doctor'
          : 'Counter queue'
    : '—'

  return (
    <div className="cf-reg-grid">
      <div className="cf-reg-main">
        <section className="cf-card" aria-labelledby="reg-form-title">
          <div className="cf-card-head">
            <div>
              <span className="cf-kicker">NEW OPD VISIT</span>
              <h2 id="reg-form-title">Register synthetic visit</h2>
              <p>Select a department first; consultation visits support doctor preference.</p>
            </div>
          </div>

          <form
            className="cf-form-stack"
            onSubmit={(e) => {
              e.preventDefault()
              onRegister()
            }}
          >
            <div className="cf-field">
              <label htmlFor="reg-service">Department / service point</label>
              <div className="cf-select-wrap">
                <select
                  id="reg-service"
                  value={service}
                  onChange={(e) => {
                    const nextSvc = e.target.value as ServicePoint
                    onServiceChange(nextSvc)
                    if (!isConsultationService(nextSvc)) {
                      onPreferredDoctorChange(null)
                    }
                  }}
                >
                  {SERVICES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </div>
            </div>

            {showDoctorPicker && (
              <div className="cf-field">
                <label>
                  Doctor preference <span className="cf-hint-inline">({service})</span>
                </label>
                <div className="cf-doc-grid" role="radiogroup" aria-label="Select consultation doctor">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={preferredDoctorId === null}
                    className={`cf-doc-card ${preferredDoctorId === null ? 'is-selected' : ''}`}
                    onClick={() => onPreferredDoctorChange(null)}
                  >
                    <div className="cf-doc-top">
                      <span className="cf-doc-name">
                        <Stethoscope size={14} aria-hidden="true" /> Any available doctor
                      </span>
                      <span className="cf-badge cf-badge-active">Shared Queue</span>
                    </div>
                    <small className="cf-doc-spec">First available consultation room</small>
                    <div className="cf-doc-wait">
                      Est. {anyDocEst.label} · {anyDocEst.queueCount} in shared queue
                    </div>
                  </button>

                  {deptDoctors.map((doc) => {
                    const isUnavail = doc.availability === 'Unavailable'
                    const docEst = estimateWaitForDoctor(doc, service, tokens, counters, doctors)
                    const selected = preferredDoctorId === doc.id

                    return (
                      <button
                        key={doc.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={isUnavail}
                        className={`cf-doc-card ${selected ? 'is-selected' : ''} ${isUnavail ? 'is-disabled' : ''}`}
                        onClick={() => !isUnavail && onPreferredDoctorChange(doc.id)}
                      >
                        <div className="cf-doc-top">
                          <span className="cf-doc-name">{doc.name}</span>
                          <StatusBadge status={doc.availability} />
                        </div>
                        <small className="cf-doc-spec">
                          {doc.specialty} {doc.assignedCounterId ? `· ${doc.assignedCounterId}` : ''}
                        </small>
                        <div className="cf-doc-wait">
                          {isUnavail
                            ? 'Unavailable — cannot be selected right now'
                            : `Est. ${docEst.label} · ${docEst.queueCount} direct`}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="cf-field-row">
              <div className="cf-field">
                <label htmlFor="reg-priority">
                  Staff-assigned priority <span className="cf-hint-inline">Human selection</span>
                </label>
                <div className="cf-select-wrap">
                  <select
                    id="reg-priority"
                    value={priority}
                    onChange={(e) => onPriorityChange(e.target.value as PriorityTier)}
                  >
                    <option value="Normal">Normal</option>
                    <option value="Senior / Assisted">Senior / Assisted</option>
                    <option value="Staff-flagged urgent">Staff-flagged urgent</option>
                  </select>
                  <ChevronDown size={16} aria-hidden="true" />
                </div>
                <small className="cf-field-note">Priority is staff-assigned only; CareFlow never diagnoses.</small>
              </div>

              <div className="cf-field">
                <label htmlFor="reg-group">
                  Family-Sync Group ID <span className="cf-hint-inline">Optional</span>
                </label>
                <input
                  id="reg-group"
                  placeholder="e.g. FAM-08"
                  value={group}
                  onChange={(e) => onGroupChange(e.target.value)}
                />
                <small className="cf-field-note">Linked family tokens are buffered by 10–15 min to prevent overlap.</small>
              </div>
            </div>

            {formError && (
              <div className="cf-inline-error" role="alert">
                {formError}
              </div>
            )}

            <div className="cf-form-actions">
              <button type="submit" className="cf-btn cf-btn-primary cf-btn-lg" disabled={submitting}>
                {submitting ? <Loader2 size={16} className="cf-spin" /> : <Plus size={16} />}
                <span>{submitting ? 'Registering visit...' : 'Register visit & issue token'}</span>
                {!submitting && <ArrowRight size={16} />}
              </button>
              <span className="cf-privacy-micro">
                <ShieldCheck size={14} /> Synthetic data only · No names or clinical notes stored.
              </span>
            </div>
          </form>
        </section>

        {currentToken && (
          <section className="cf-card cf-receipt-card" aria-label="Private token receipt">
            <div className="cf-receipt-top">
              <div>
                <span className="cf-kicker">PRIVATE TOKEN RECEIPT</span>
                <div className="cf-receipt-token">{currentToken.id}</div>
              </div>
              <StatusBadge status={currentToken.status} />
            </div>

            <div className="cf-receipt-grid">
              <div>
                <span>Department</span>
                <b>{currentToken.service}</b>
              </div>
              <div>
                <span>Doctor preference</span>
                <b>{receiptDoctorName}</b>
              </div>
              <div>
                <span>Estimated wait</span>
                <b>{currentWait?.label ?? '—'}</b>
              </div>
              <div>
                <span>Caregiver Pass-Code (private)</span>
                <b className="cf-passcode">{currentToken.code}</b>
              </div>
            </div>

            <div className="cf-receipt-actions">
              <button className="cf-btn cf-btn-outline" onClick={() => onCopySlip(currentToken)}>
                <Copy size={14} /> Copy receipt
              </button>
              <button className="cf-btn cf-btn-outline" onClick={() => window.print()}>
                <Printer size={14} /> Print slip
              </button>
              <button className="cf-btn cf-btn-secondary" onClick={onOpenPatientView}>
                <Eye size={14} /> Open Patient View
              </button>
            </div>
          </section>
        )}
      </div>

      <aside className="cf-reg-side">
        <section className="cf-card">
          <div className="cf-card-head compact">
            <div>
              <span className="cf-kicker">LIVE DEPARTMENT QUEUES</span>
              <h3>Current waits &amp; counters</h3>
            </div>
            <button className="cf-link-btn" onClick={onOpenStaffView}>
              Staff console <ArrowRight size={14} />
            </button>
          </div>

          <div className="cf-dept-list">
            {SERVICES.map((svc) => {
              const queue = sortServiceQueue(tokens, svc)
              const svcCounters = counters.filter((c) => c.service === svc)
              const activeCount = svcCounters.filter((c) => c.status === 'Active').length
              const sampleToken = queue[queue.length - 1]
              const waitLabel = sampleToken
                ? estimateWaitForToken(sampleToken, tokens, counters, Date.now(), doctors).label
                : activeCount > 0
                  ? '0–5 mins'
                  : 'No active counter'

              return (
                <div className="cf-dept-row" key={svc}>
                  <div className="cf-dept-main">
                    <div className="cf-dept-title">
                      <Ticket size={15} aria-hidden="true" />
                      <b>{svc}</b>
                    </div>
                    <small>
                      {activeCount}/{svcCounters.length} active · Est. {waitLabel}
                    </small>
                  </div>
                  <div className="cf-dept-count">
                    <strong>{String(queue.length).padStart(2, '0')}</strong>
                    <span>waiting</span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="cf-card">
          <div className="cf-card-head compact">
            <div>
              <span className="cf-kicker">RECENT ACTIVITY</span>
              <h3>Latest events</h3>
            </div>
          </div>
          {audit.length === 0 ? (
            <p className="cf-empty-note">Sign in as staff to view live facility audit events.</p>
          ) : (
            <ul className="cf-audit-mini">
              {audit.slice(0, 5).map((ev) => (
                <li key={ev.id}>
                  <span className={`cf-dot cf-dot-${ev.kind}`} aria-hidden="true" />
                  <div>
                    <b>{ev.action}</b> · {ev.detail}
                    <small>{ev.timeLabel}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  )
}
