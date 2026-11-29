'use client'

import { Activity, ShieldCheck, Volume2, VolumeX } from 'lucide-react'
import { formatTimeLabel, sortActiveQueueDisplay } from '@/lib/careflow-engine'
import { announceTokenCall } from '@/lib/careflow-media'
import type { Token } from '@/lib/careflow-types'
import { ConnectionPill } from './StatusBadge'

/**
 * Full-screen dark navy Waiting Hall TV display.
 * Strictly privacy-safe: displays token IDs, department, counter, and status only.
 */
export function WaitingHallTvView({
  tokens,
  lastUpdated,
  sound,
  onToggleSound,
  demoMode,
  connected,
  syncError,
}: {
  tokens: Token[]
  lastUpdated: number
  sound: boolean
  onToggleSound: () => void
  demoMode: boolean
  connected: boolean
  syncError: string | null
}) {
  const activeCalled = tokens.filter((t) => t.status === 'Called')
  const primaryCalled = activeCalled[0] ?? tokens.find((t) => t.status === 'In Service') ?? null
  const publicQueue = sortActiveQueueDisplay(tokens, 'All services').filter((t) =>
    ['Waiting', 'Called', 'In Service'].includes(t.status),
  )

  return (
    <section className="cf-tv-shell" aria-label="Waiting Hall TV Display">
      <div className="cf-tv-toolbar">
        <div className="cf-tv-brand">
          <span className="cf-tv-mark" aria-hidden="true">
            <Activity size={20} />
          </span>
          <div>
            <b>careflow</b>
            <small>NORTHSTAR MEDICAL CENTER · OPD WAITING HALL</small>
          </div>
        </div>

        <div className="cf-tv-right-tools">
          <ConnectionPill demoMode={demoMode} connected={connected} syncError={syncError} />
          <div className="cf-tv-clock" aria-label="Last board update">
            <b>{formatTimeLabel(lastUpdated)}</b>
            <span>LIVE BOARD</span>
          </div>
          {primaryCalled && (
            <button
              className="cf-tv-btn"
              onClick={() =>
                announceTokenCall(primaryCalled.id, primaryCalled.service, primaryCalled.counterId, true)
              }
            >
              <Volume2 size={15} /> Callout
            </button>
          )}
          <button className="cf-tv-btn" onClick={onToggleSound}>
            {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{sound ? 'Audio On' : 'Muted'}</span>
          </button>
        </div>
      </div>

      <div className="cf-tv-grid">
        <div className="cf-tv-now-card" key={primaryCalled?.id ?? 'idle'}>
          <span className="cf-tv-eyebrow">NOW SERVING</span>
          <div className="cf-tv-huge-token">{primaryCalled?.id ?? '—'}</div>
          <div className="cf-tv-dept-line">
            {primaryCalled
              ? `${primaryCalled.service}${primaryCalled.counterId ? ` · Counter ${primaryCalled.counterId}` : ''}`
              : 'Waiting for next patient call'}
          </div>
          {primaryCalled && (
            <div className="cf-tv-proceed">
              {primaryCalled.status === 'Called' ? 'Please proceed to counter' : 'Currently in service'}
            </div>
          )}
        </div>

        <div className="cf-tv-upcoming-card">
          <div className="cf-tv-upcoming-head">
            <span>TOKEN</span>
            <span>DEPARTMENT</span>
            <span>STATUS</span>
          </div>
          {publicQueue.length === 0 ? (
            <div className="cf-tv-empty">No active tokens in waiting queue.</div>
          ) : (
            <div className="cf-tv-rows">
              {publicQueue.slice(0, 7).map((token) => (
                <div
                  className={`cf-tv-row ${token.status === 'Called' ? 'is-called' : ''}`}
                  key={token.id}
                >
                  <b>{token.id}</b>
                  <span>
                    {token.service} {token.counterId ? `(${token.counterId})` : ''}
                  </span>
                  <span className="cf-tv-status">{token.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <footer className="cf-tv-footer">
        <span>
          <ShieldCheck size={14} /> Privacy-safe public display · Token numbers &amp; counters only
        </span>
        <span>Zero names, pass-codes, or clinical data displayed</span>
      </footer>
    </section>
  )
}
