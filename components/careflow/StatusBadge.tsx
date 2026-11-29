'use client'

import type { CounterStatus, PriorityTier, TokenStatus } from '@/lib/careflow-types'

const slug = (s: string) => s.toLowerCase().replaceAll(' ', '-').replaceAll('/', '-')

export function StatusBadge({ status }: { status: TokenStatus | CounterStatus | 'Stepping Out' }) {
  return <span className={`cf-badge cf-badge-${slug(status)}`}>{status}</span>
}

export function PriorityBadge({ priority }: { priority: PriorityTier }) {
  return <span className={`cf-priority cf-priority-${slug(priority)}`}>{priority}</span>
}

export function ConnectionPill({
  demoMode,
  connected,
  syncError,
}: {
  demoMode: boolean
  connected: boolean
  syncError: string | null
}) {
  const mode = demoMode
    ? 'demo'
    : syncError
      ? 'error'
      : connected
        ? 'connected'
        : 'connecting'

  const label =
    mode === 'demo'
      ? 'Demo Mode'
      : mode === 'error'
        ? 'Connection Failed'
        : mode === 'connected'
          ? 'Connected to Supabase'
          : 'Connecting...'

  return (
    <span className={`cf-conn-pill cf-conn-${mode}`} role="status" aria-live="polite">
      <span className="cf-conn-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}
