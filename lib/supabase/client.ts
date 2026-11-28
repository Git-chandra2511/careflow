import { createBrowserClient } from '@supabase/ssr'

let client: ReturnType<typeof createBrowserClient> | null = null

/**
 * Browser-side Supabase client (singleton).
 * Returns null when Supabase is not configured (demo mode).
 */
export function getSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !anonKey) return null

  if (!client) {
    client = createBrowserClient(url, anonKey)
  }
  return client
}

/**
 * Returns true when a valid Supabase config is present AND demo mode is off.
 */
export function isSupabaseConfigured(): boolean {
  if (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_DEMO_MODE === 'true') return false
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
}
