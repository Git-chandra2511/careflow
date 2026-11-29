'use client'

import { useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock3,
  HeartHandshake,
  Loader2,
  Pill,
  Plus,
  RotateCcw,
  Sparkles,
  Stethoscope,
  Users,
} from 'lucide-react'
import {
  CONSULTATION_SERVICES,
  SERVICES,
  estimateWaitForToken,
  runCounterfactualSimulation,
  sortActiveQueueDisplay,
  type SurgeStatus,
} from '@/lib/careflow-engine'
import type {
  AuditEntry,
  Counter,
  CounterStatus,
  Doctor,
  SeedName,
  ServicePoint,
  SimulationResult,
  Token,
} from '@/lib/careflow-types'
import { StatusBadge } from './StatusBadge'

const SHORT_DEPT: Record<ServicePoint, string> = {
  Registration: 'Registration',
  'General Consultation': 'Consultation',
  Diagnostics: 'Diagnostics',
  Pharmacy: 'Pharmacy',
}

const SEEDS: SeedName[] = ['Normal Flow', 'Sudden OPD Surge', 'Counter Outage']

function DeptIcon({ service }: { service: ServicePoint }) {
  if (service === 'Registration') return <ClipboardList size={17} aria-hidden="true" />
  if (service === 'General Consultation') return <HeartHandshake size={17} aria-hidden="true" />
  if (service === 'Diagnostics') return <Activity size={17} aria-hidden="true" />
  return <Pill size={17} aria-hidden="true" />
}

export function AdminView({
  tokens,
  counters,
  doctors,
  audit,
  activeSeed,
  surgeStatus,
  candidateCounts,
  onCandidateChange,
  simResult,
  onRunSimulation,
  onApproveSimulation,
  onRejectSimulation,
  onCycleCounter,
  onLoadSeed,
  onUpsertDoctor,
  onUpdateDoctorAvailability,
  pendingKey,
  demoMode,
  connected,
  syncError,
  highlightedTokenIds,
}: {
  tokens: Token[]
  counters: Counter[]
  doctors: Doctor[]
  audit: AuditEntry[]
  activeSeed: SeedName | 'Custom'
  surgeStatus: SurgeStatus
  candidateCounts: Record<ServicePoint, number>
  onCandidateChange: (svc: ServicePoint, val: number) => void
  simResult: SimulationResult | null
  onRunSimulation: () => void
  onApproveSimulation: () => void
  onRejectSimulation: () => void
  onCycleCounter: (counterId: string, nextStatus: CounterStatus) => void
  onLoadSeed: (seed: SeedName) => void
  onUpsertDoctor: (doc: {
    id?: string
    name: string
    specialty: string
    department: ServicePoint
    assignedCounterId: string | null
    availability: CounterStatus
  }) => Promise<boolean>
  onUpdateDoctorAvailability: (doctorId: string, availability: CounterStatus) => void
  pendingKey: string | null
  demoMode: boolean
  connected: boolean
  syncError: string | null
  highlightedTokenIds: Set<string>
}) {
  const [showDocForm, setShowDocForm] = useState(false)
  const [docName, setDocName] = useState('')
  const [docSpec, setDocSpec] = useState('General Medicine')
  const [docDept, setDocDept] = useState<ServicePoint>('General Consultation')
  const [docCounter, setDocCounter] = useState<string>('CON-1')
  const [docAvail, setDocAvail] = useState<CounterStatus>('Active')

  const handleCreateDoctor = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await onUpsertDoctor({
      name: docName,
      specialty: docSpec,
      department: docDept,
      assignedCounterId: docCounter || null,
      availability: docAvail,
    })
    if (ok) {
      setDocName('')
      setShowDocForm(false)
    }
  }
  const waitingTokens = tokens.filter((t) => t.status === 'Waiting' || t.status === 'Registered')
  const completedTokens = tokens.filter((t) => t.status === 'Completed')
  const activeCountersCount = counters.filter((c) => c.status === 'Active').length
  const totalCountersCount = counters.length

  const livePreviewSim = runCounterfactualSimulation(tokens, counters, candidateCounts)
  const hasWaitData = waitingTokens.length > 0 && totalCountersCount > 0
  const anyPending = pendingKey !== null

  const currentActiveByService: Record<ServicePoint, number> = {
    Registration: counters.filter((c) => c.service === 'Registration' && c.status === 'Active').length,
    'General Consultation': counters.filter(
      (c) => c.service === 'General Consultation' && c.status === 'Active',
    ).length,
    Diagnostics: counters.filter((c) => c.service === 'Diagnostics' && c.status === 'Active').length,
    Pharmacy: counters.filter((c) => c.service === 'Pharmacy' && c.status === 'Active').length,
  }

  const totalCurrentActive = SERVICES.reduce((s, svc) => s + currentActiveByService[svc], 0)
  const totalProposedActive = SERVICES.reduce(
    (s, svc) => s + Math.min(counters.filter((c) => c.service === svc).length, candidateCounts[svc]),
    0,
  )

  const displaySim = simResult ?? livePreviewSim
  const maxBarWait = Math.max(10, displaySim.baseline.avgWaitMins, displaySim.candidate.avgWaitMins)

  const liveQueueRows = sortActiveQueueDisplay(tokens, 'All services')
  const maxDeptQueue = Math.max(
    1,
    ...SERVICES.map(
      (svc) =>
        tokens.filter((t) => t.service === svc && ['Registered', 'Waiting', 'Called', 'In Service'].includes(t.status))
          .length,
    ),
  )

  const liveStateLabel = demoMode
    ? 'Demo'
    : syncError
      ? 'Disconnected'
      : connected
        ? 'Live'
        : 'Connecting'

  return (
    <div className="cf-admin-stack">
      {/* Top Metric Row (4 equal cards with left tinted icon tile) */}
      <section className="cf-metrics-grid" aria-label="Hospital summary metrics">
        <div className="cf-card cf-metric-tile">
          <div className="cf-metric-icon cf-tile-teal" aria-hidden="true">
            <Users size={19} />
          </div>
          <div className="cf-metric-body">
            <span>Waiting</span>
            <strong>{String(waitingTokens.length).padStart(2, '0')}</strong>
          </div>
        </div>

        <div className="cf-card cf-metric-tile">
          <div className="cf-metric-icon cf-tile-indigo" aria-hidden="true">
            <Clock3 size={19} />
          </div>
          <div className="cf-metric-body">
            <span>Estimated average wait</span>
            <strong>{hasWaitData ? `${livePreviewSim.baseline.avgWaitMins} min` : 'Unavailable'}</strong>
          </div>
        </div>

        <div className="cf-card cf-metric-tile">
          <div className="cf-metric-icon cf-tile-teal" aria-hidden="true">
            <Activity size={19} />
          </div>
          <div className="cf-metric-body">
            <span>Active counters</span>
            <strong>
              {totalCountersCount > 0 ? `${activeCountersCount} / ${totalCountersCount}` : 'Unavailable'}
            </strong>
          </div>
        </div>

        <div className="cf-card cf-metric-tile">
          <div className="cf-metric-icon cf-tile-green" aria-hidden="true">
            <CheckCircle2 size={19} />
          </div>
          <div className="cf-metric-body">
            <span>Completed today</span>
            <strong>{String(completedTokens.length).padStart(2, '0')}</strong>
          </div>
        </div>
      </section>

      {/* Live Patient Flow (4 pale teal department blocks) */}
      <section className="cf-card" aria-label="Live patient flow">
        <div className="cf-card-head compact">
          <div>
            <h2>Live patient flow</h2>
            <p>Current queue counts by department (overview only — visits route only as clinically needed).</p>
          </div>
          <span className="cf-chip">Seed: {activeSeed}</span>
        </div>

        <div className="cf-flow-strip">
          {SERVICES.map((svc, idx) => {
            const waiting = tokens.filter(
              (t) => t.service === svc && (t.status === 'Waiting' || t.status === 'Registered'),
            ).length
            return (
              <div className="cf-flow-item-wrap" key={svc}>
                <div className="cf-flow-block">
                  <div className="cf-flow-block-left">
                    <DeptIcon service={svc} />
                    <b>{SHORT_DEPT[svc]}</b>
                  </div>
                  <span className="cf-flow-badge">{waiting}</span>
                </div>
                {idx < SERVICES.length - 1 && (
                  <ArrowRight size={16} className="cf-flow-arrow" aria-hidden="true" />
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Main Content Row: 65% Live Queue | 35% Queue Optimization */}
      <div className="cf-admin-main-grid">
        <section className="cf-card" aria-label="Live queue">
          <div className="cf-card-head compact">
            <h2>Live queue</h2>
            <span className={`cf-live-mini cf-live-${liveStateLabel.toLowerCase()}`}>
              <i aria-hidden="true" /> {liveStateLabel}
            </span>
          </div>

          {liveQueueRows.length === 0 ? (
            <div className="cf-empty-state">
              <p>No active tokens in the queue right now.</p>
            </div>
          ) : (
            <div className="cf-table-wrap">
              <table className="cf-table">
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Department</th>
                    <th>Status</th>
                    <th>Wait</th>
                    <th>Counter</th>
                  </tr>
                </thead>
                <tbody>
                  {liveQueueRows.map((token) => {
                    const est = estimateWaitForToken(token, tokens, counters)
                    const elapsedMins = Math.max(0, Math.round((Date.now() - token.created) / 60000))
                    const waitDisplay =
                      token.status === 'Called' || token.status === 'In Service'
                        ? `Elapsed: ${elapsedMins}m`
                        : est.insufficientData
                          ? `Est. 20–40m (${elapsedMins}m elapsed)`
                          : `Est. ${est.minMins}–${est.maxMins}m (${elapsedMins}m elapsed)`
                    const highlighted = highlightedTokenIds.has(token.id)

                    return (
                      <tr key={token.id} className={highlighted ? 'cf-row-updated' : ''}>
                        <td data-label="Token">
                          <b className="cf-token-bold">{token.id}</b>
                        </td>
                        <td data-label="Department">{SHORT_DEPT[token.service]}</td>
                        <td data-label="Status">
                          <StatusBadge status={token.steppingOut ? 'Stepping Out' : token.status} />
                        </td>
                        <td data-label="Wait">
                          <span className="cf-wait-text">{waitDisplay}</span>
                        </td>
                        <td data-label="Counter">{token.counterId ?? '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* RIGHT: Queue Optimization */}
        <section className="cf-card" aria-label="Queue optimization">
          <div className="cf-card-head compact">
            <h2>Queue optimization</h2>
            <span className="cf-sim-tag">Simulation estimate</span>
          </div>

          {surgeStatus.isSurge && (
            <div className="cf-alert-amber" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{surgeStatus.reasons.join(' · ')}</span>
            </div>
          )}

          {/* Side-by-side Current vs Proposed counter counts */}
          <div className="cf-opt-compare">
            <div className="cf-opt-box">
              <span>Current active</span>
              <strong>{totalCurrentActive}</strong>
            </div>
            <ArrowRight size={18} className="cf-opt-arrow" aria-hidden="true" />
            <div className="cf-opt-box proposed">
              <span>Proposed counters</span>
              <strong>{totalProposedActive}</strong>
            </div>
          </div>

          <div className="cf-sim-sliders">
            {SERVICES.map((svc) => {
              const maxCompatible = counters.filter((c) => c.service === svc).length
              const proposedVal = Math.min(maxCompatible, candidateCounts[svc])
              return (
                <div className="cf-sim-row" key={svc}>
                  <div className="cf-sim-row-labels">
                    <label htmlFor={`admin-sim-${svc}`}>{SHORT_DEPT[svc]}</label>
                    <small>
                      {proposedVal}/{maxCompatible} max
                    </small>
                  </div>
                  <input
                    id={`admin-sim-${svc}`}
                    type="range"
                    min={0}
                    max={maxCompatible}
                    value={proposedVal}
                    onChange={(e) => onCandidateChange(svc, Number(e.target.value))}
                  />
                </div>
              )
            })}
          </div>

          {/* Two horizontal comparison bars */}
          <div className="cf-opt-bars">
            <div className="cf-opt-bar-row">
              <div className="cf-opt-bar-label">
                <span>Current waiting time</span>
                <b>{displaySim.baseline.avgWaitMins} min</b>
              </div>
              <div className="cf-opt-track">
                <div
                  className="cf-opt-fill fill-baseline"
                  style={{ width: `${Math.min(100, Math.round((displaySim.baseline.avgWaitMins / maxBarWait) * 100))}%` }}
                />
              </div>
            </div>

            <div className="cf-opt-bar-row">
              <div className="cf-opt-bar-label">
                <span>Projected waiting time</span>
                <b>{displaySim.candidate.avgWaitMins} min</b>
              </div>
              <div className="cf-opt-track">
                <div
                  className="cf-opt-fill fill-projected"
                  style={{ width: `${Math.min(100, Math.round((displaySim.candidate.avgWaitMins / maxBarWait) * 100))}%` }}
                />
              </div>
            </div>
          </div>

          <button
            className="cf-btn cf-btn-primary cf-btn-full"
            disabled={anyPending}
            onClick={onRunSimulation}
          >
            {pendingKey === 'sim-run' ? <Loader2 size={15} className="cf-spin" /> : <Sparkles size={15} />}
            <span>Preview scenario</span>
          </button>

          {simResult && (
            <div className={`cf-sim-result ${simResult.feasible ? 'is-feasible' : 'is-infeasible'}`}>
              <p>{simResult.reason}</p>
              <div className="cf-sim-actions">
                <button
                  className="cf-btn cf-btn-primary cf-btn-sm"
                  disabled={!simResult.feasible || anyPending}
                  onClick={onApproveSimulation}
                >
                  {pendingKey === 'sim-approve' ? <Loader2 size={13} className="cf-spin" /> : <Check size={14} />}
                  Approve &amp; Apply
                </button>
                <button
                  className="cf-btn cf-btn-outline cf-btn-sm"
                  disabled={anyPending}
                  onClick={onRejectSimulation}
                >
                  Reject
                </button>
              </div>
            </div>
          )}

          <div className="cf-counter-quick-wrap">
            <span className="cf-kicker">COUNTER AVAILABILITY</span>
            <div className="cf-counter-pills">
              {counters.map((c) => {
                const nextSt: CounterStatus =
                  c.status === 'Active' ? 'Paused' : c.status === 'Paused' ? 'Unavailable' : 'Active'
                return (
                  <button
                    key={c.id}
                    disabled={anyPending}
                    className="cf-counter-pill-btn"
                    onClick={() => onCycleCounter(c.id, nextSt)}
                    title={`Click to set ${c.id} to ${nextSt}`}
                  >
                    <span>{c.id}</span>
                    <StatusBadge status={c.status} />
                  </button>
                )
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Row: Department workload (vertical bars) + Recent activity */}
      <div className="cf-admin-two-col">
        <section className="cf-card" aria-label="Department workload">
          <div className="cf-card-head compact">
            <h2>Department workload</h2>
            <div className="cf-seed-mini">
              {SEEDS.map((seed) => (
                <button
                  key={seed}
                  disabled={anyPending}
                  className={`cf-btn cf-btn-xs ${activeSeed === seed ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                  onClick={() => onLoadSeed(seed)}
                >
                  <RotateCcw size={11} /> {seed}
                </button>
              ))}
            </div>
          </div>

          <div className="cf-vchart" role="img" aria-label="Patients in queue per department">
            <div className="cf-vchart-y">
              <span>{maxDeptQueue}</span>
              <span>{Math.ceil(maxDeptQueue / 2)}</span>
              <span>0</span>
            </div>
            <div className="cf-vchart-bars">
              {SERVICES.map((svc) => {
                const count = tokens.filter(
                  (t) => t.service === svc && ['Registered', 'Waiting', 'Called', 'In Service'].includes(t.status),
                ).length
                const heightPct = Math.round((count / maxDeptQueue) * 100)
                return (
                  <div className="cf-vbar-col" key={svc}>
                    <div className="cf-vbar-track">
                      <div className="cf-vbar-fill" style={{ height: `${Math.max(4, heightPct)}%` }}>
                        <span>{count}</span>
                      </div>
                    </div>
                    <label>{SHORT_DEPT[svc]}</label>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        <section className="cf-card" aria-label="Recent activity">
          <div className="cf-card-head compact">
            <h2>Recent activity</h2>
          </div>

          {audit.length === 0 ? (
            <p className="cf-empty-note">
              No audit events visible. Sign in with an authorized staff or administrator account to view recent activity.
            </p>
          ) : (
            <ul className="cf-audit-mini">
              {audit.slice(0, 7).map((ev) => (
                <li key={ev.id}>
                  <span className={`cf-dot cf-dot-${ev.kind}`} aria-hidden="true" />
                  <div className="cf-audit-text">
                    <span>
                      <b>{ev.action}:</b> {ev.detail}
                    </span>
                    <small>{ev.timeLabel}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Doctors & Room Assignments */}
      <section className="cf-card" aria-label="Doctor management">
        <div className="cf-card-head compact">
          <div>
            <h2>Doctors &amp; room assignments</h2>
            <p>Manage consultation doctors, assigned rooms, and availability (kept separate from staff logins).</p>
          </div>
          <button
            className="cf-btn cf-btn-primary cf-btn-sm"
            onClick={() => setShowDocForm(!showDocForm)}
          >
            <Plus size={14} /> {showDocForm ? 'Close' : 'Add Doctor'}
          </button>
        </div>

        {showDocForm && (
          <form className="cf-doc-form" onSubmit={handleCreateDoctor}>
            <input
              required
              placeholder="Doctor name (e.g. Dr. Priya Sharma (Demo))"
              value={docName}
              onChange={(e) => setDocName(e.target.value)}
            />
            <input
              placeholder="Specialty (e.g. General Medicine)"
              value={docSpec}
              onChange={(e) => setDocSpec(e.target.value)}
            />
            <select value={docDept} onChange={(e) => setDocDept(e.target.value as ServicePoint)}>
              {CONSULTATION_SERVICES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select value={docCounter} onChange={(e) => setDocCounter(e.target.value)}>
              <option value="">No room assigned</option>
              {counters
                .filter((c) => c.service === docDept)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} ({c.name})
                  </option>
                ))}
            </select>
            <select value={docAvail} onChange={(e) => setDocAvail(e.target.value as CounterStatus)}>
              <option value="Active">Active</option>
              <option value="Paused">Paused</option>
              <option value="Unavailable">Unavailable</option>
            </select>
            <button type="submit" className="cf-btn cf-btn-primary cf-btn-sm" disabled={anyPending}>
              Save Doctor
            </button>
          </form>
        )}

        <div className="cf-doc-admin-list">
          {doctors.map((doc) => {
            const waitingForDoc = tokens.filter(
              (t) =>
                t.preferredDoctorId === doc.id &&
                (t.status === 'Waiting' || t.status === 'Registered'),
            ).length
            return (
              <div className="cf-doc-admin-row" key={doc.id}>
                <div>
                  <div className="cf-doc-name">
                    <Stethoscope size={14} aria-hidden="true" />
                    <b>{doc.name}</b>
                    <StatusBadge status={doc.availability} />
                  </div>
                  <small className="cf-doc-spec">
                    {doc.department} · {doc.specialty}{' '}
                    {doc.assignedCounterId ? `· Room ${doc.assignedCounterId}` : '· Unassigned room'}
                    {waitingForDoc > 0 ? ` · ${waitingForDoc} waiting` : ''}
                  </small>
                </div>
                <div className="cf-doc-admin-actions">
                  {(['Active', 'Paused', 'Unavailable'] as CounterStatus[]).map((st) => (
                    <button
                      key={st}
                      disabled={anyPending || doc.availability === st}
                      className={`cf-btn cf-btn-xs ${doc.availability === st ? 'cf-btn-primary' : 'cf-btn-outline'}`}
                      onClick={() => onUpdateDoctorAvailability(doc.id, st)}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
