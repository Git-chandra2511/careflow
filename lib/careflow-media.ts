/**
 * Browser-native SpeechSynthesis & Vibration accessibility helpers (Section 9).
 * Gracefully degrades when running in headless or unsupported browsers.
 */

export function announceTokenCall(tokenId: string, service: string, counterName?: string | null, enabled = true): void {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return
  try {
    window.speechSynthesis.cancel()
    const counterText = counterName ? `, ${counterName}` : ''
    const utterance = new SpeechSynthesisUtterance(
      `Token ${tokenId.replace('-', ' ')}, please proceed to ${service}${counterText}.`,
    )
    utterance.rate = 0.95
    utterance.pitch = 1
    window.speechSynthesis.speak(utterance)
  } catch {
    // Ignore speech synthesis errors in restricted environments
  }
}

export function triggerQuietZonePulse(pattern: number[] = [180, 90, 180]): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      return navigator.vibrate(pattern)
    } catch {
      return false
    }
  }
  return false
}
