'use client'

// Dec 29 2026: owner only. A thin bar until the Trading Bot app (daily price history) is logged in for the day. Nobody else's browser
// even asks the server, and the server answers only the owner.
import { useEffect, useState } from 'react'
import { supabase, getSessionCached } from '@/lib/supabase'

const API = 'https://api.greeknova.com'
const ADMIN_EMAIL = 'megha.jethmalani@gmail.com'

export default function TradingBotLogin() {
  const [loginUrl, setLoginUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false, asked = false
    async function check(email?: string | null) {
      if (cancelled || asked || (email || '').toLowerCase().trim() !== ADMIN_EMAIL) return
      asked = true
      try {
        const r = await fetch(`${API}/admin/trading-bot`)
        const j = await r.json()
        if (!cancelled && r.ok && j.is_owner && j.configured && !j.connected && j.login_url) setLoginUrl(j.login_url)
      } catch { /* not worth a message */ }
    }
    getSessionCached().then(({ data: { session } }) => check(session?.user?.email)).catch(() => {})
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => { check(s?.user?.email) })
    return () => { cancelled = true; subscription.unsubscribe() }
  }, [])

  if (!loginUrl) return null
  return (
    <div className="bg-amber-950/60 border-b border-amber-800/50 px-4 py-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-amber-200">
      <span>Trading Bot is not logged in today (daily bars, index and commodity history).</span>
      <a href={loginUrl} className="font-semibold px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-gray-950">Log in</a>
    </div>
  )
}
