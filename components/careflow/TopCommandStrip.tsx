'use client'

import { ArrowRight, Columns2, Monitor, RefreshCw, UserRoundPlus } from 'lucide-react'
import { SERVICES, sortServiceQueue } from '@/lib/careflow-engine'
import type { Counter, ServicePoint, Token } from '@/lib/careflow-types'

const SHORT_DEPT: Record<ServicePoint, string> = {
  Registration: 'Registration',
  'General Consultation': 'Consultation',
  Diagnostics: 'Diagnostics',
  Pharmacy: 'Pharmacy',
}

/**
 * Interactive top strip with hospital visual and quick department/action triggers.
 */
export function TopCommandStrip({
  tokens,
  counters,
  onOpenDepartment,
  onRegisterClick,
  onOpenTv,
  onToggleSplit,
  splitMode,
  onRefresh,
  refreshing,
}: {
  tokens: Token[]
  counters: Counter[]
  onOpenDepartment: (svc: ServicePoint) => void
  onRegisterClick: () => void
  onOpenTv: () => void
  onToggleSplit: () => void
  splitMode: boolean
  onRefresh: () => void
  refreshing: boolean
}) {
  return (
    <section className="cf-top-strip cf-card" aria-label="Hospital flow quick actions">
      <div className="cf-top-strip-left">
        <div className="cf-top-thumb-wrap">
          <img
            src="/careflow-hospital-banner.jpg"
            alt="Calm outpatient hospital reception flow"
            className="cf-top-thumb"
          />
        </div>

        <div className="cf-top-strip-info">
          <span className="cf-kicker">REAL-TIME OPD PULSE</span>
          <h2>A calmer hospital, in real time</h2>
          <div className="cf-top-dept-chips">
            {SERVICES.map((svc) => {
              const waiting = sortServiceQueue(tokens, svc).length
              const activeC = counters.filter((c) => c.service === svc && c.status === 'Active').length
              return (
                <button
                  key={svc}
                  type="button"
                  className="cf-dept-chip-btn"
                  onClick={() => onOpenDepartment(svc)}
                  title={`Open ${svc} in Staff Console`}
                >
                  <span>{SHORT_DEPT[svc]}</span>
                  <b>{waiting}</b>
                  <small>{activeC} ctr</small>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <div className="cf-top-strip-actions">
        <button type="button" className="cf-btn cf-btn-primary cf-btn-sm" onClick={onRegisterClick}>
          <UserRoundPlus size={14} /> New Visit <ArrowRight size={13} />
        </button>
        <button type="button" className="cf-btn cf-btn-outline cf-btn-sm" onClick={onOpenTv}>
          <Monitor size={14} /> TV Board
        </button>
        <button
          type="button"
          className={`cf-btn cf-btn-sm ${splitMode ? 'cf-btn-secondary' : 'cf-btn-outline'}`}
          onClick={onToggleSplit}
        >
          <Columns2 size={14} /> {splitMode ? 'Single View' : 'Split View'}
        </button>
        <button
          type="button"
          className="cf-btn cf-btn-outline cf-btn-sm"
          onClick={onRefresh}
          disabled={refreshing}
          title="Refresh live queue"
        >
          <RefreshCw size={14} className={refreshing ? 'cf-spin' : ''} /> Sync
        </button>
      </div>
    </section>
  )
}
