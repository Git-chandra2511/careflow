'use client'

import { AlertTriangle, Columns2, RotateCcw, ScanFace, SlidersHorizontal, X, XCircle } from 'lucide-react'
import type { SeedName } from '@/lib/careflow-types'

export function DemoControlsDrawer({
  open,
  onClose,
  activeSeed,
  splitMode,
  onToggleSplit,
  onLoadSeed,
  onQuickSplit,
  demoMode,
  supabaseReady,
  onToggleDemoMode,
  faceDemoEnabled,
  onToggleFaceDemo,
  pending,
}: {
  open: boolean
  onClose: () => void
  activeSeed: SeedName | 'Custom'
  splitMode: boolean
  onToggleSplit: () => void
  onLoadSeed: (seed: SeedName) => void
  onQuickSplit: (primary: 'staff' | 'patient', secondary: 'hall' | 'staff') => void
  demoMode: boolean
  supabaseReady: boolean
  onToggleDemoMode: () => void
  faceDemoEnabled: boolean
  onToggleFaceDemo: () => void
  pending: boolean
}) {
  if (!open) return null

  return (
    <div className="cf-demo-drawer" role="region" aria-label="Demo controls">
      <div className="cf-demo-drawer-head">
        <div className="cf-demo-title">
          <SlidersHorizontal size={15} />
          <span>Demo controls</span>
          <small>Active seed: {activeSeed}</small>
        </div>
        <button className="cf-icon-btn" onClick={onClose} aria-label="Close demo controls">
          <X size={16} />
        </button>
      </div>

      <div className="cf-demo-drawer-actions">
        <button className="cf-btn cf-btn-outline cf-btn-sm" disabled={pending} onClick={() => onLoadSeed('Normal Flow')}>
          <RotateCcw size={13} /> Reset (Normal Flow)
        </button>
        <button className="cf-btn cf-btn-outline cf-btn-sm" disabled={pending} onClick={() => onLoadSeed('Sudden OPD Surge')}>
          <AlertTriangle size={13} /> Patient Surge
        </button>
        <button className="cf-btn cf-btn-outline cf-btn-sm" disabled={pending} onClick={() => onLoadSeed('Counter Outage')}>
          <XCircle size={13} /> Counter Unavailable
        </button>
        <button
          className={`cf-btn cf-btn-sm ${splitMode ? 'cf-btn-primary' : 'cf-btn-outline'}`}
          onClick={onToggleSplit}
        >
          <Columns2 size={13} /> {splitMode ? 'Exit Split View' : 'Split Screen'}
        </button>
        <button className="cf-btn cf-btn-outline cf-btn-sm" onClick={() => onQuickSplit('staff', 'hall')}>
          <Columns2 size={13} /> Staff + TV
        </button>
        <button className="cf-btn cf-btn-outline cf-btn-sm" onClick={() => onQuickSplit('patient', 'staff')}>
          <Columns2 size={13} /> Patient + Staff
        </button>
        {supabaseReady && (
          <button className="cf-btn cf-btn-outline cf-btn-sm" onClick={onToggleDemoMode}>
            {demoMode ? 'Switch to Live Supabase' : 'Switch to Demo Mode'}
          </button>
        )}
        <button
          className={`cf-btn cf-btn-sm ${faceDemoEnabled ? 'cf-btn-primary' : 'cf-btn-outline'}`}
          onClick={onToggleFaceDemo}
          aria-pressed={faceDemoEnabled}
        >
          <ScanFace size={13} />{' '}
          {faceDemoEnabled ? 'Disable Face-Access Demo' : 'Experimental face-access demo'}
        </button>
      </div>
    </div>
  )
}
