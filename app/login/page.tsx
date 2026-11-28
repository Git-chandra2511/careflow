'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Activity, ArrowRight, Lock, ShieldCheck } from 'lucide-react'
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client'

export default function StaffLoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const configured = isSupabaseConfigured()

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const supabase = getSupabaseBrowserClient()
    if (!supabase) {
      setError('Supabase is not configured. Running in Demo Mode — return to main dashboard.')
      return
    }
    setLoading(true)
    const { error: authErr } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)
    if (authErr) {
      setError(authErr.message)
      return
    }
    router.push('/')
    router.refresh()
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
      <div className="card max-w-md w-full p-8 space-y-6">
        <div className="flex items-center gap-3">
          <span className="brand-mark">
            <Activity size={21} strokeWidth={2.6} />
          </span>
          <div>
            <h1 className="text-xl font-bold text-slate-900">CareFlow Staff Sign-In</h1>
            <p className="text-sm text-slate-500">
              Roles: registration_staff · counter_staff · administrator
            </p>
          </div>
        </div>

        {!configured && (
          <div className="surge-banner warn">
            <span>
              <b>Demo Mode Active:</b> Configure <code>.env.local</code> with Supabase keys to enable staff authentication.
            </span>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div className="form-field">
            <label htmlFor="email">Staff Email</label>
            <input
              id="email"
              type="email"
              required
              placeholder="staff@northstar-opd.example"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              required
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && <p className="inline-error">{error}</p>}

          <button type="submit" className="button-primary full-button" disabled={loading}>
            <Lock size={15} /> {loading ? 'Signing in...' : 'Sign In'} <ArrowRight size={15} />
          </button>
        </form>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-500">
          <span className="flex items-center gap-1">
            <ShieldCheck size={14} /> Synthetic demo environment
          </span>
          <button className="text-button" onClick={() => router.push('/')}>
            Back to CareFlow →
          </button>
        </div>
      </div>
    </main>
  )
}
