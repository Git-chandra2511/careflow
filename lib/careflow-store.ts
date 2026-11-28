import type { CareFlowState, SeedName } from './careflow-types'
import { buildSeedState } from './careflow-engine'

export const STORAGE_KEY = 'careflow_state_v1'

export function loadCareFlowState(): CareFlowState {
  if (typeof window === 'undefined') {
    return buildSeedState('Normal Flow')
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const initial = buildSeedState('Normal Flow')
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(initial))
      return initial
    }
    const parsed = JSON.parse(raw) as CareFlowState
    if (!Array.isArray(parsed.tokens) || !Array.isArray(parsed.counters)) {
      return buildSeedState('Normal Flow')
    }
    return parsed
  } catch {
    return buildSeedState('Normal Flow')
  }
}

export function saveCareFlowState(state: CareFlowState): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore quota/private-mode storage failures
  }
}

export function resetCareFlowState(seed: SeedName = 'Normal Flow'): CareFlowState {
  const fresh = buildSeedState(seed)
  saveCareFlowState(fresh)
  return fresh
}

export function generatePassCode(existingCodes: string[]): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  for (let attempt = 0; attempt < 25; attempt++) {
    let suffix = ''
    for (let i = 0; i < 4; i++) {
      suffix += chars[Math.floor(Math.random() * chars.length)]
    }
    const candidate = `CF-${suffix}`
    if (!existingCodes.includes(candidate)) return candidate
  }
  return `CF-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
}
