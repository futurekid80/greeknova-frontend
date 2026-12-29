'use client'

// Dec 29 2026: Zerodha returns here after the owner's daily Trading Bot login. The one-time token goes straight to our server,
// which finishes the login; it is taken out of the address bar and never stored.
import { useEffect, useRef, useState } from 'react'
import { getSessionCached } from '@/lib/supabase'

const API = 'https://api.greeknova.com'

export default function TradingBotCallbackPage() {
  const [state, setState] = useState<'working' | 'ok' | 'error'>('working')
  const [message, setMessage] = useState('Finishing the Trading Bot login…')
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const fail = (m: string) => { setState('error'); setMessage(m) }
    async function run() {
      const params = new URLSearchParams(window.location.search)
      const requestToken = params.get('request_token') || ''
      const ok = params.get('status') === 'success'
      try { window.history.replaceState(null, '', window.location.pathname) } catch { /* ignore */ }
      if (!ok || !requestToken) return fail('Zerodha did not complete the login. Please try again.')
      try {
        const { data: { session } } = await getSessionCached().catch(() => getSessionCached())
        if (!session) return fail('Please sign in to GreekNova first, then log in to the Trading Bot.')
        const r = await fetch(`${API}/admin/trading-bot`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_token: requestToken }),
        })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.ok) return fail(j.error || 'The login could not be finished. Please try again.')
        setState('ok')
        setMessage('Trading Bot is logged in for today. Taking you to GreekNova…')
        setTimeout(() => { window.location.href = '/' }, 1500)
      } catch {
        fail('Network problem. Please try again.')
      }
    }
    run()
  }, [])

  return (
    <div className="min-h-screen bg-gray-950 flex items-center justify-center px-4">
      <div className="w-full max-w-md bg-gray-900 border border-gray-800 rounded-2xl p-8 text-center">
        <h1 className="text-xl font-bold text-white mb-3">Trading Bot login</h1>
        <p className={`text-sm ${state === 'error' ? 'text-red-400' : state === 'ok' ? 'text-green-400' : 'text-gray-400'}`}>{message}</p>
        {state === 'error' && (
          <a href="/" className="inline-block mt-5 bg-blue-600 hover:bg-blue-500 text-white font-semibold px-5 py-2 rounded-lg text-sm">Back to GreekNova</a>
        )}
      </div>
    </div>
  )
}
