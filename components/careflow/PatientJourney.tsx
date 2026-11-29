'use client'

import { ArrowRight, Check, Circle, CircleDot } from 'lucide-react'
import { SERVICES } from '@/lib/careflow-engine'
import type { ServicePoint, Token } from '@/lib/careflow-types'

const SHORT_LABEL: Record<ServicePoint, string> = {
  Registration: 'Registration',
  'General Consultation': 'Consultation',
  Diagnostics: 'Diagnostics',
  Pharmacy: 'Pharmacy',
}

/**
 * Patient Visit Journey:
 * Distinguishes completed stages, current stage, staff-confirmed next stage,
 * and neutral unassigned stages ("If ordered").
 */
export function PatientJourney({ token }: { token: Token }) {
  return (
    <div className="cf-journey" aria-label="Patient visit journey">
      {SERVICES.map((svc, idx) => {
        const isCompleted = token.completedServices.includes(svc)
        const isCurrent = token.service === svc && token.status !== 'Completed'
        const isDoneCurrent = token.service === svc && token.status === 'Completed'
        const isConfirmedNext = token.confirmedNextService === svc

        const state: 'done' | 'current' | 'confirmed' | 'unassigned' =
          isCompleted || isDoneCurrent
            ? 'done'
            : isCurrent
              ? 'current'
              : isConfirmedNext
                ? 'confirmed'
                : 'unassigned'

        const subLabel =
          state === 'done'
            ? 'Completed'
            : state === 'current'
              ? token.status
              : state === 'confirmed'
                ? 'Confirmed next'
                : 'If ordered'

        return (
          <div className="cf-journey-step-wrap" key={svc}>
            <div className={`cf-journey-node cf-journey-${state}`}>
              <span className="cf-journey-icon" aria-hidden="true">
                {state === 'done' ? (
                  <Check size={14} strokeWidth={2.5} />
                ) : state === 'current' ? (
                  <CircleDot size={14} />
                ) : state === 'confirmed' ? (
                  <ArrowRight size={14} />
                ) : (
                  <Circle size={12} />
                )}
              </span>
              <div className="cf-journey-text">
                <b>{SHORT_LABEL[svc]}</b>
                <small>{subLabel}</small>
              </div>
            </div>
            {idx < SERVICES.length - 1 && (
              <div
                className={`cf-journey-line ${state === 'done' ? 'cf-line-done' : ''}`}
                aria-hidden="true"
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
