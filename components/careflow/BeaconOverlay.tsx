'use client'

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock3,
  MapPin,
  Maximize2,
  Minimize2,
  Stethoscope,
  WifiOff,
  X,
} from 'lucide-react'
import type { BeaconDisplayModel } from '@/lib/beacon-helpers'

export function BeaconOverlay({
  open,
  model,
  borderHighlighted,
  isOffline,
  onClose,
}: {
  open: boolean
  model: BeaconDisplayModel | null
  borderHighlighted: boolean
  isOffline: boolean
  onClose: () => void
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const [canFullscreen, setCanFullscreen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    if (typeof document !== 'undefined') {
      setCanFullscreen(Boolean(document.fullscreenEnabled))
    }
  }, [])

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleFsChange)
    return () => document.removeEventListener('fullscreenchange', handleFsChange)
  }, [])

  // Focus management: save prior focus, move focus inside dialog, trap Tab, close on Escape, restore focus
  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    const focusTimer = window.setTimeout(() => {
      closeBtnRef.current?.focus()
    }, 0)

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key !== 'Tab' || !overlayRef.current) return
      const focusables = Array.from(
        overlayRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', handleKeyDown)
      if (document.fullscreenElement && overlayRef.current?.contains(document.fullscreenElement)) {
        document.exitFullscreen().catch(() => {})
      }
      previousFocusRef.current?.focus?.()
    }
  }, [open, onClose])

  if (!open || !model) return null

  const toggleFullscreen = async () => {
    if (!overlayRef.current || !canFullscreen) return
    try {
      if (!document.fullscreenElement) {
        await overlayRef.current.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      // Ignore fullscreen rejection gracefully
    }
  }

  const StatusIcon =
    model.phase === 'called'
      ? BellRing
      : model.phase === 'approaching'
        ? Clock3
        : CheckCircle2

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="cf-beacon-heading"
      aria-describedby="cf-beacon-status-desc"
      className={`cf-beacon-overlay cf-beacon-${model.palette} ${
        borderHighlighted ? 'cf-beacon-highlighted' : ''
      }`}
    >
      <div className="cf-beacon-inner">
        <header className="cf-beacon-topbar">
          <div className="cf-beacon-status-pill">
            <StatusIcon size={18} aria-hidden="true" />
            <span>{model.statusText}</span>
          </div>

          <div className="cf-beacon-top-actions">
            {canFullscreen && (
              <button
                type="button"
                className="cf-beacon-btn cf-beacon-btn-secondary"
                onClick={toggleFullscreen}
              >
                {isFullscreen ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
                <span>{isFullscreen ? 'Exit fullscreen' : 'Expand fullscreen'}</span>
              </button>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              className="cf-beacon-btn cf-beacon-btn-primary"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
              <span>Close Beacon</span>
            </button>
          </div>
        </header>

        {isOffline && (
          <div className="cf-beacon-offline" role="status">
            <WifiOff size={16} aria-hidden="true" />
            <span>Live updates unavailable — displayed status may be stale.</span>
          </div>
        )}

        <main className="cf-beacon-main">
          <h2 id="cf-beacon-heading" className="cf-beacon-heading">
            {model.heading}
          </h2>

          <div className="cf-beacon-token" aria-label={`Token ${model.tokenNumber}`}>
            {model.tokenNumber}
          </div>

          <div id="cf-beacon-status-desc" className="cf-beacon-meta">
            <div className="cf-beacon-meta-item">
              <MapPin size={20} aria-hidden="true" />
              <span>{model.department}</span>
            </div>

            <div className="cf-beacon-counter-box">
              {!model.hasAssignedCounter && <AlertTriangle size={18} aria-hidden="true" />}
              <span>{model.counterLabel}</span>
            </div>

            {model.doctorLabel && (
              <div className="cf-beacon-meta-item">
                <Stethoscope size={20} aria-hidden="true" />
                <span>{model.doctorLabel}</span>
              </div>
            )}
          </div>
        </main>

        <footer className="cf-beacon-footer">
          <p>
            Show this screen to hospital staff. Alerts appear only while this page remains open and unlocked.
          </p>
        </footer>
      </div>
    </div>
  )
}
