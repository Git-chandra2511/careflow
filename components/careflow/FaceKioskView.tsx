'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FlaskConical,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserRoundPlus,
  XCircle,
} from 'lucide-react'
import {
  SERVICES,
  estimateWaitForToken,
  isConsultationService,
} from '@/lib/careflow-engine'
import {
  ACTIVE_KIOSK_STATUSES,
  DEFAULT_FACE_MATCH_CONFIG,
  describeCameraError,
  evaluateFaceMatch,
  validateProfileInputs,
  type FaceEnrolment,
} from '@/lib/face-kiosk'
import type { Counter, Doctor, ServicePoint, Token } from '@/lib/careflow-types'
import { StatusBadge } from './StatusBadge'

type KioskFlow = 'register' | 'find'

type PublicTokenCard = {
  id: string
  patientCode?: string
  service: ServicePoint
  counterId: string | null
  status: Token['status']
  waitLabel: string
  subjectKey?: string
}

export interface RelinkedProfileCandidate {
  patientProfileId: string
  patientCode: string
  fullName: string
  activeTokenId: string | null
}

const INACTIVITY_TIMEOUT_MS = 45000

export function FaceKioskView({
  tokens,
  counters,
  doctors,
  roster,
  relinkedProfile,
  onRegisterProfileAndVisit,
  onCreateVisitForProfile,
  onRelinkFaceEnrolment,
  onDeleteEnrolment,
  onClearRoster,
  onOpenNonFaceFallback,
}: {
  tokens: Token[]
  counters: Counter[]
  doctors: Doctor[]
  roster: FaceEnrolment[]
  relinkedProfile: RelinkedProfileCandidate | null
  onRegisterProfileAndVisit: (params: {
    fullName: string
    dateOfBirth: string
    service: ServicePoint
    preferredDoctorId: string | null
    embedding: number[]
    subjectKey: string
  }) => Promise<{ token: Token; patientCode: string; patientProfileId: string } | { error: string }>
  onCreateVisitForProfile: (params: {
    patientProfileId: string
    patientCode: string
    service: ServicePoint
    preferredDoctorId: string | null
  }) => Promise<{ token: Token; created: boolean } | { error: string }>
  onRelinkFaceEnrolment: (params: {
    patientProfileId: string
    patientCode: string
    tokenId: string
    department: ServicePoint
    embedding: number[]
    subjectKey: string
  }) => void
  onDeleteEnrolment: (subjectKey: string) => void
  onClearRoster: () => void
  onOpenNonFaceFallback: () => void
}) {
  const [flow, setFlow] = useState<KioskFlow>('register')
  const [fullName, setFullName] = useState('')
  const [dateOfBirth, setDateOfBirth] = useState('')
  const [reviewConfirmed, setReviewConfirmed] = useState(false)
  const [consentChecked, setConsentChecked] = useState(false)
  const [service, setService] = useState<ServicePoint>('General Consultation')
  const [preferredDoctorId, setPreferredDoctorId] = useState<string | null>(null)

  const [modelsReady, setModelsReady] = useState(false)
  const [modelLoading, setModelLoading] = useState(false)
  const [cameraActive, setCameraActive] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [statusError, setStatusError] = useState('')
  const [resultCard, setResultCard] = useState<PublicTokenCard | null>(null)
  const [duplicateToken, setDuplicateToken] = useState<Token | null>(null)
  const [returningMatchedProfile, setReturningMatchedProfile] = useState<{
    patientProfileId: string
    patientCode: string
    subjectKey: string
  } | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const faceApiRef = useRef<typeof import('@vladmandic/face-api') | null>(null)
  const submitLockRef = useRef(false)
  const timeoutRef = useRef<number | null>(null)

  const todayIso = new Date().toISOString().slice(0, 10)

  const stopCamera = useCallback(() => {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
  }, [])

  useEffect(() => {
    return () => {
      stopCamera()
    }
  }, [stopCamera])

  const loadModelsIfNeeded = async () => {
    if (faceApiRef.current && modelsReady) return faceApiRef.current
    setModelLoading(true)
    try {
      const faceapi = await import('@vladmandic/face-api')
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri('/models/face-api'),
        faceapi.nets.faceLandmark68Net.loadFromUri('/models/face-api'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/models/face-api'),
      ])
      faceApiRef.current = faceapi
      setModelsReady(true)
      return faceapi
    } finally {
      setModelLoading(false)
    }
  }

  const startCamera = async () => {
    setStatusError('')
    setDuplicateToken(null)
    if (!consentChecked) {
      setStatusError('Please read and accept the temporary face-scan consent first.')
      return
    }
    if (flow === 'register' && !relinkedProfile) {
      const check = validateProfileInputs(fullName, dateOfBirth, todayIso)
      if (!check.ok) {
        setStatusError(check.error)
        return
      }
      if (!reviewConfirmed) {
        setStatusError('Please review and confirm your fictional profile details before starting the camera.')
        return
      }
    }

    const isSecureContext = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false
    const hasMediaDevices =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getUserMedia === 'function'

    if (!isSecureContext || !hasMediaDevices) {
      const info = describeCameraError(null, { isSecureContext, hasMediaDevices })
      console.warn(`[FaceKiosk] ${info.logName}: ${info.logMessage}`)
      setStatusError(info.userMessage)
      return
    }

    try {
      await loadModelsIfNeeded()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Model load error'
      console.warn(`[FaceKiosk] ModelLoadError: ${msg}`)
      setStatusError('Could not load on-device face model files. Please refresh or use non-face registration.')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      })
      streamRef.current = stream
      setCameraActive(true)
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      timeoutRef.current = window.setTimeout(() => {
        clearForNextPerson()
        setStatusError('Session timed out for privacy. Details cleared — start again or ask staff.')
      }, INACTIVITY_TIMEOUT_MS)
    } catch (err) {
      stopCamera()
      const info = describeCameraError(err, { isSecureContext, hasMediaDevices })
      console.warn(`[FaceKiosk] ${info.logName}: ${info.logMessage}`)
      setStatusError(info.userMessage)
    }
  }

  const captureAndProcess = async () => {
    if (!videoRef.current || !faceApiRef.current || capturing || submitLockRef.current) return
    setStatusError('')
    setCapturing(true)
    try {
      const faceapi = faceApiRef.current
      const detections = await faceapi
        .detectAllFaces(
          videoRef.current,
          new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }),
        )
        .withFaceLandmarks()
        .withFaceDescriptors()

      stopCamera()

      if (detections.length === 0) {
        setStatusError('No clear face detected (check lighting and look toward the camera).')
        return
      }
      if (detections.length > 1) {
        setStatusError('Multiple faces detected. Only one person should be in front of the kiosk.')
        return
      }

      const embedding = Array.from(detections[0].descriptor)

      // Staff-verified re-link flow after refresh
      if (relinkedProfile) {
        const subjectKey =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `subj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

        let activeTok = relinkedProfile.activeTokenId
          ? tokens.find((t) => t.id === relinkedProfile.activeTokenId && ACTIVE_KIOSK_STATUSES.has(t.status)) ?? null
          : null

        if (!activeTok) {
          const createdRes = await onCreateVisitForProfile({
            patientProfileId: relinkedProfile.patientProfileId,
            patientCode: relinkedProfile.patientCode,
            service,
            preferredDoctorId: isConsultationService(service) ? preferredDoctorId : null,
          })
          if ('error' in createdRes) {
            setStatusError(createdRes.error)
            return
          }
          activeTok = createdRes.token
        }

        onRelinkFaceEnrolment({
          patientProfileId: relinkedProfile.patientProfileId,
          patientCode: relinkedProfile.patientCode,
          tokenId: activeTok.id,
          department: activeTok.service,
          embedding,
          subjectKey,
        })

        const est = estimateWaitForToken(activeTok, tokens, counters, Date.now(), doctors)
        setResultCard({
          id: activeTok.id,
          patientCode: relinkedProfile.patientCode,
          service: activeTok.service,
          counterId: activeTok.counterId,
          status: activeTok.status,
          waitLabel: est.label,
          subjectKey,
        })
        setConsentChecked(false)
        return
      }

      if (flow === 'register') {
        const dupCheck = evaluateFaceMatch(embedding, roster, tokens, DEFAULT_FACE_MATCH_CONFIG)
        if (dupCheck.status === 'matched') {
          const existing = tokens.find((t) => t.id === dupCheck.match.tokenId) ?? null
          if (existing) {
            setDuplicateToken(existing)
            return
          }
        }
        if (dupCheck.status === 'ambiguous') {
          setStatusError(
            'A similar active enrolment may already exist (ambiguous match). Please check Find My Token or ask staff.',
          )
          return
        }

        submitLockRef.current = true
        window.setTimeout(() => {
          submitLockRef.current = false
        }, 4000)

        const subjectKey =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `subj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

        const res = await onRegisterProfileAndVisit({
          fullName,
          dateOfBirth,
          service,
          preferredDoctorId: isConsultationService(service) ? preferredDoctorId : null,
          embedding,
          subjectKey,
        })

        if ('error' in res) {
          setStatusError(res.error)
          return
        }

        const est = estimateWaitForToken(res.token, [...tokens, res.token], counters, Date.now(), doctors)
        setResultCard({
          id: res.token.id,
          patientCode: res.patientCode,
          service: res.token.service,
          counterId: res.token.counterId,
          status: res.token.status,
          waitLabel: est.label,
          subjectKey,
        })
        setFullName('')
        setDateOfBirth('')
        setReviewConfirmed(false)
        setConsentChecked(false)
        return
      }

      // Flow B: Find My Token (compare against in-memory roster, including completed profiles if needing a new visit)
      const activeMatch = evaluateFaceMatch(embedding, roster, tokens, DEFAULT_FACE_MATCH_CONFIG)
      if (activeMatch.status === 'matched') {
        const found = tokens.find((t) => t.id === activeMatch.match.tokenId)
        if (!found) {
          setStatusError('Matching enrolment has no active token. Please ask staff for assistance.')
          return
        }
        const est = estimateWaitForToken(found, tokens, counters, Date.now(), doctors)
        setResultCard({
          id: found.id,
          service: found.service,
          counterId: found.counterId,
          status: found.status,
          waitLabel: est.label,
          subjectKey: activeMatch.match.subjectKey,
        })
        setConsentChecked(false)
        return
      }

      if (activeMatch.status === 'ambiguous') {
        setStatusError(
          'Ambiguous face match (top candidates are too close). Please retry in better lighting or ask staff.',
        )
        return
      }

      // Check if face matches a consented roster member whose previous visit ended (allow issuing a new visit token!)
      const syntheticAllActive = roster.map((r) => ({ ...tokens[0], id: r.tokenId, status: 'Waiting' as const }))
      const priorMatch =
        roster.length > 0 && tokens.length > 0
          ? evaluateFaceMatch(embedding, roster, syntheticAllActive, DEFAULT_FACE_MATCH_CONFIG)
          : null

      if (priorMatch && priorMatch.status === 'matched' && priorMatch.match.patientProfileId && priorMatch.match.patientCode) {
        setReturningMatchedProfile({
          patientProfileId: priorMatch.match.patientProfileId,
          patientCode: priorMatch.match.patientCode,
          subjectKey: priorMatch.match.subjectKey,
        })
        setConsentChecked(false)
        return
      }

      setStatusError(
        'No matching active enrolment found in temporary memory. If you refreshed the page, ask staff to verify your Patient ID & DOB before re-enrolling.',
      )
    } catch {
      stopCamera()
      setStatusError('Face processing failed. Please try again or use non-face registration.')
    } finally {
      setCapturing(false)
    }
  }

  const clearForNextPerson = () => {
    stopCamera()
    setFullName('')
    setDateOfBirth('')
    setReviewConfirmed(false)
    setResultCard(null)
    setDuplicateToken(null)
    setReturningMatchedProfile(null)
    setStatusError('')
    setConsentChecked(false)
  }

  const handleIssueReturningVisit = async () => {
    if (!returningMatchedProfile) return
    setStatusError('')
    const res = await onCreateVisitForProfile({
      patientProfileId: returningMatchedProfile.patientProfileId,
      patientCode: returningMatchedProfile.patientCode,
      service,
      preferredDoctorId: isConsultationService(service) ? preferredDoctorId : null,
    })
    if ('error' in res) {
      setStatusError(res.error)
      return
    }
    onRelinkFaceEnrolment({
      patientProfileId: returningMatchedProfile.patientProfileId,
      patientCode: returningMatchedProfile.patientCode,
      tokenId: res.token.id,
      department: res.token.service,
      embedding:
        roster.find((r) => r.subjectKey === returningMatchedProfile.subjectKey)?.embedding ?? [],
      subjectKey: returningMatchedProfile.subjectKey,
    })
    const est = estimateWaitForToken(res.token, [...tokens, res.token], counters, Date.now(), doctors)
    setResultCard({
      id: res.token.id,
      service: res.token.service,
      counterId: res.token.counterId,
      status: res.token.status,
      waitLabel: est.label,
      subjectKey: returningMatchedProfile.subjectKey,
    })
    setReturningMatchedProfile(null)
  }

  const deptDoctors = doctors.filter((d) => d.department === service)

  return (
    <div className="cf-kiosk-shell">
      <section className="cf-card cf-kiosk-banner" aria-label="Experimental face-access demo notice">
        <div className="cf-kiosk-banner-head">
          <span className="cf-kicker">
            <FlaskConical size={13} aria-hidden="true" /> EXPERIMENTAL FACE-ACCESS DEMO · SYNTHETIC PROFILES ONLY
          </span>
          <div className="cf-kiosk-top-actions">
            <button
              type="button"
              className="cf-btn cf-btn-outline cf-btn-sm"
              onClick={() => {
                clearForNextPerson()
                onOpenNonFaceFallback()
              }}
            >
              Non-face registration / Staff help
            </button>
            <button
              type="button"
              className="cf-btn cf-btn-outline cf-btn-sm"
              onClick={() => {
                clearForNextPerson()
                onClearRoster()
              }}
              disabled={roster.length === 0}
            >
              <Trash2 size={13} /> Clear demo enrolments ({roster.length})
            </button>
          </div>
        </div>
        <p className="cf-kiosk-notice">
          Patient IDs/profiles persist in protected staff storage, while face templates remain temporary in browser memory
          only (refreshing clears face enrolments, not patient profiles; ask staff to verify &amp; re-link after a refresh).
          Basic webcam matching can be fooled by photos/screens and is <b>not</b> production authentication.
        </p>
      </section>

      {relinkedProfile && (
        <div className="cf-feedback is-success" role="status">
          <RefreshCw size={16} aria-hidden="true" />
          <span>
            Staff verified profile <b>{relinkedProfile.patientCode}</b> for temporary face re-enrolment. Accept consent below
            and scan to link your face template.
          </span>
        </div>
      )}

      <div className="cf-kiosk-tabs" role="tablist" aria-label="Kiosk demo mode">
        <button
          type="button"
          role="tab"
          aria-selected={flow === 'register'}
          className={`cf-btn ${flow === 'register' ? 'cf-btn-primary' : 'cf-btn-outline'}`}
          onClick={() => {
            clearForNextPerson()
            setFlow('register')
          }}
        >
          <UserRoundPlus size={16} /> First-Time Registration
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={flow === 'find'}
          className={`cf-btn ${flow === 'find' ? 'cf-btn-primary' : 'cf-btn-outline'}`}
          onClick={() => {
            clearForNextPerson()
            setFlow('find')
          }}
        >
          <Search size={16} /> Returning Face Scan
        </button>
      </div>

      {resultCard ? (
        <section className="cf-card cf-kiosk-result" aria-label="Kiosk token result">
          <span className="cf-kicker">
            <CheckCircle2 size={14} aria-hidden="true" /> SYNTHETIC DEMO TOKEN
          </span>
          <div className="cf-token-huge">{resultCard.id}</div>
          {resultCard.patientCode && (
            <p className="cf-kiosk-notice">
              Patient ID (identifier only, not a password): <b>{resultCard.patientCode}</b>
            </p>
          )}
          <p className="cf-kiosk-result-meta">
            <b>{resultCard.service}</b> ·{' '}
            {resultCard.counterId ? `Counter ${resultCard.counterId}` : 'Counter assignment pending'}
          </p>
          <div className="cf-kiosk-result-badges">
            <StatusBadge status={resultCard.status} />
            <span className="cf-chip">Est. wait: {resultCard.waitLabel}</span>
          </div>
          <div className="cf-kiosk-result-actions">
            <button type="button" className="cf-btn cf-btn-primary" onClick={clearForNextPerson}>
              Done (Clear Screen)
            </button>
            {resultCard.subjectKey && (
              <button
                type="button"
                className="cf-btn cf-btn-outline"
                onClick={() => {
                  onDeleteEnrolment(resultCard.subjectKey!)
                  clearForNextPerson()
                }}
              >
                <Trash2 size={15} /> Delete my face enrolment
              </button>
            )}
          </div>
        </section>
      ) : returningMatchedProfile ? (
        <section className="cf-card cf-kiosk-panel" aria-label="Returning visit department selection">
          <h3>Face Matched — Start a New Visit</h3>
          <p className="cf-kiosk-notice">
            No active visit is currently open for this enrolment. Select your department and doctor to issue a new visit token.
          </p>
          <div className="cf-kiosk-fields">
            <label>
              <span>Department</span>
              <select
                value={service}
                onChange={(e) => {
                  const nextSvc = e.target.value as ServicePoint
                  setService(nextSvc)
                  if (!isConsultationService(nextSvc)) setPreferredDoctorId(null)
                }}
              >
                {SERVICES.map((svc) => (
                  <option key={svc} value={svc}>
                    {svc}
                  </option>
                ))}
              </select>
            </label>
            {isConsultationService(service) && (
              <label>
                <span>Doctor (optional)</span>
                <select
                  value={preferredDoctorId ?? ''}
                  onChange={(e) => setPreferredDoctorId(e.target.value || null)}
                >
                  <option value="">Any available doctor</option>
                  {deptDoctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.availability})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {statusError && (
            <div className="cf-feedback is-error" role="alert">
              <XCircle size={16} aria-hidden="true" />
              <span>{statusError}</span>
            </div>
          )}
          <div className="cf-kiosk-actions">
            <button type="button" className="cf-btn cf-btn-primary" onClick={handleIssueReturningVisit}>
              Issue New Visit Token
            </button>
            <button type="button" className="cf-btn cf-btn-outline" onClick={clearForNextPerson}>
              Cancel
            </button>
          </div>
        </section>
      ) : duplicateToken ? (
        <section className="cf-card cf-kiosk-result" role="alert">
          <AlertTriangle size={24} aria-hidden="true" />
          <h3>Possible Active Visit Already Exists</h3>
          <p>
            A matching active demo visit (<b>{duplicateToken.id}</b> · {duplicateToken.service}) is already in the queue.
            Duplicate visits are not created automatically.
          </p>
          <div className="cf-kiosk-result-actions">
            <button
              type="button"
              className="cf-btn cf-btn-primary"
              onClick={() => {
                const est = estimateWaitForToken(duplicateToken, tokens, counters, Date.now(), doctors)
                setResultCard({
                  id: duplicateToken.id,
                  service: duplicateToken.service,
                  counterId: duplicateToken.counterId,
                  status: duplicateToken.status,
                  waitLabel: est.label,
                })
                setDuplicateToken(null)
              }}
            >
              View Active Token ({duplicateToken.id})
            </button>
            <button type="button" className="cf-btn cf-btn-outline" onClick={onOpenNonFaceFallback}>
              Ask Staff for Help
            </button>
            <button type="button" className="cf-btn cf-btn-ghost" onClick={clearForNextPerson}>
              Cancel
            </button>
          </div>
        </section>
      ) : (
        <section className="cf-card cf-kiosk-panel">
          {flow === 'register' && !relinkedProfile && (
            <div className="cf-kiosk-fields">
              <label>
                <span>Fictional Full Name *</span>
                <input
                  type="text"
                  placeholder="e.g. Aarav Demo"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value)
                    setReviewConfirmed(false)
                  }}
                />
              </label>

              <label>
                <span>Fictional Date of Birth *</span>
                <input
                  type="date"
                  max={todayIso}
                  value={dateOfBirth}
                  onChange={(e) => {
                    setDateOfBirth(e.target.value)
                    setReviewConfirmed(false)
                  }}
                />
              </label>

              <label>
                <span>Department</span>
                <select
                  value={service}
                  onChange={(e) => {
                    const nextSvc = e.target.value as ServicePoint
                    setService(nextSvc)
                    if (!isConsultationService(nextSvc)) setPreferredDoctorId(null)
                    setReviewConfirmed(false)
                  }}
                >
                  {SERVICES.map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>
              </label>

              {isConsultationService(service) && (
                <label>
                  <span>Doctor (optional)</span>
                  <select
                    value={preferredDoctorId ?? ''}
                    onChange={(e) => {
                      setPreferredDoctorId(e.target.value || null)
                      setReviewConfirmed(false)
                    }}
                  >
                    <option value="">Any available doctor</option>
                    {deptDoctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.availability})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {flow === 'register' && !relinkedProfile && (
            <div className="cf-kiosk-consent">
              <label className="cf-beacon-pref-item">
                <input
                  type="checkbox"
                  checked={reviewConfirmed}
                  onChange={(e) => setReviewConfirmed(e.target.checked)}
                />
                <span>
                  I reviewed my fictional details: <b>{fullName.trim() || '—'}</b> · DOB{' '}
                  <b>{dateOfBirth || '—'}</b> · <b>{service}</b>
                </span>
              </label>
            </div>
          )}

          <div className="cf-kiosk-consent">
            <h3>
              <ShieldAlert size={17} aria-hidden="true" />{' '}
              {flow === 'register' ? 'Consent for Demo Profile & Face Capture' : 'Consent for Returning Face Scan'}
            </h3>
            <ul>
              <li>Your camera turns on only when you press <b>Start Camera</b> and turns off right after capture.</li>
              <li>Your fictional name, DOB, and random Patient ID are stored only in protected staff records; the face template stays temporary in memory only.</li>
              <li>Participation is voluntary; you can use non-face registration or delete your enrolment at any time.</li>
            </ul>
            <label className="cf-beacon-pref-item">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <span>I am an adult consenting to this temporary on-device face-access demo.</span>
            </label>
          </div>

          {statusError && (
            <div className="cf-feedback is-error" role="alert">
              <XCircle size={16} aria-hidden="true" />
              <span>{statusError}</span>
            </div>
          )}

          <div className="cf-kiosk-camera-box">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`cf-kiosk-video ${cameraActive ? 'is-visible' : ''}`}
              aria-label="Kiosk camera preview"
            />
            {!cameraActive && (
              <div className="cf-kiosk-camera-placeholder">
                <Camera size={28} aria-hidden="true" />
                <p>Camera is off until you give consent and press Start Camera.</p>
              </div>
            )}
          </div>

          <div className="cf-kiosk-actions">
            {!cameraActive ? (
              <button
                type="button"
                className="cf-btn cf-btn-primary"
                disabled={!consentChecked || modelLoading}
                onClick={startCamera}
              >
                {modelLoading ? <Loader2 size={16} className="cf-spin" /> : <Camera size={16} />}
                <span>{modelLoading ? 'Loading on-device model...' : 'Start Camera'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="cf-btn cf-btn-primary"
                  disabled={capturing}
                  onClick={captureAndProcess}
                >
                  {capturing ? <Loader2 size={16} className="cf-spin" /> : <CheckCircle2 size={16} />}
                  <span>
                    {relinkedProfile
                      ? 'Capture & Re-link Face'
                      : flow === 'register'
                        ? 'Capture & Issue Demo Token'
                        : 'Scan & Find My Token'}
                  </span>
                </button>
                <button type="button" className="cf-btn cf-btn-outline" onClick={stopCamera}>
                  Cancel Camera
                </button>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
