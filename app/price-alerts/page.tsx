'use client'
// Dec 11 2026 TRIAL page (not linked anywhere): personal price alerts.
// A reminder for the member's own level, with their own note. Not a recommendation.
import { useCallback, useEffect, useState } from 'react'
import Navbar from '@/components/Navbar'

const API = 'https://api.greeknova.com'

type Alert = { id: number; symbol: string; direction: 'above' | 'below'; price: number; message: string | null; active: boolean; created_at: string; triggered_at: string | null; trigger_price: number | null; current: number | null }

async function myEndpoint(): Promise<string> {
  try {
    if (!('serviceWorker' in navigator)) return ''
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    return sub?.endpoint || ''
  } catch { return '' }
}

export default function PriceAlerts() {
  const [list, setList] = useState<Alert[] | null>(null)
  const [maxActive, setMaxActive] = useState(10)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [symbol, setSymbol] = useState('')
  const [direction, setDirection] = useState<'above' | 'below'>('above')
  const [price, setPrice] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)

  const load = useCallback(() => {
    fetch(`${API}/price-alerts`).then(r => r.json()).then(j => { if (Array.isArray(j?.alerts)) { setList(j.alerts); setMaxActive(j.max_active || 10) } else setList([]) }).catch(() => setList([]))
  }, [])

  useEffect(() => { load(); myEndpoint().then(setEndpoint); const id = setInterval(load, 60000); return () => clearInterval(id) }, [load])

  const create = async () => {
    setMsg(null)
    if (!symbol.trim() || !price.trim()) { setMsg({ ok: false, t: 'Enter a symbol and a price.' }); return }
    setBusy(true)
    try {
      const r = await fetch(`${API}/price-alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, direction, price: Number(price), message: note, endpoint }) })
      const j = await r.json()
      if (!r.ok) setMsg({ ok: false, t: j?.error || 'Could not save the alert.' })
      else { setMsg({ ok: true, t: 'Alert set.' }); setSymbol(''); setPrice(''); setNote(''); load() }
    } catch { setMsg({ ok: false, t: 'Could not reach the server. Try again.' }) }
    setBusy(false)
  }
  const del = async (id: number) => { await fetch(`${API}/price-alerts/${id}`, { method: 'DELETE' }).catch(() => {}); load() }

  const active = (list || []).filter(a => a.active)
  const done = (list || []).filter(a => !a.active)

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <Navbar />
      <div className="max-w-2xl mx-auto px-4 py-5">
        <h1 className="text-lg font-semibold mb-1">Price alerts <span className="text-xs text-amber-400 font-normal ml-2">TRIAL</span></h1>
        <p className="text-xs text-gray-500 mb-4">Get a notification when a stock or index reaches your level. Prices are checked every 5 minutes, so a very quick move between checks can be missed. Each alert fires once. Your own reminder, not a recommendation.</p>

        {endpoint === '' && (
          <div className="rounded-lg border border-amber-700/50 bg-amber-950/30 p-3 text-sm mb-4">
            Notifications are not switched on for this device. Turn them on from the <a href="/alerts" className="underline">Alerts page</a>, then come back here. Alerts are delivered to the device you set them on.
          </div>
        )}

        <div className="rounded-xl border border-gray-800 p-4 mb-5">
          <div className="grid grid-cols-2 gap-3 mb-3">
            <label className="text-xs text-gray-400">Symbol
              <input value={symbol} onChange={e => setSymbol(e.target.value.toUpperCase())} placeholder="HINDALCO" className="mt-1 w-full rounded-md bg-gray-900 border border-gray-800 px-2 py-1.5 text-sm text-gray-100" />
            </label>
            <label className="text-xs text-gray-400">Price level
              <input value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" placeholder="910" className="mt-1 w-full rounded-md bg-gray-900 border border-gray-800 px-2 py-1.5 text-sm text-gray-100" />
            </label>
          </div>
          <div className="flex gap-2 mb-3">
            {(['above', 'below'] as const).map(d => (
              <button key={d} onClick={() => setDirection(d)} className={`px-3 py-1.5 rounded-lg border text-xs ${direction === d ? 'border-white/40 bg-white/10' : 'border-gray-800 text-gray-400'}`}>{d === 'above' ? 'Goes above' : 'Falls below'}</button>
            ))}
          </div>
          <label className="text-xs text-gray-400 block mb-3">Your note (optional)
            <input value={note} onChange={e => setNote(e.target.value.slice(0, 100))} placeholder="e.g. my watch level" className="mt-1 w-full rounded-md bg-gray-900 border border-gray-800 px-2 py-1.5 text-sm text-gray-100" />
          </label>
          <div className="flex items-center gap-3">
            <button onClick={create} disabled={busy || endpoint === ''} className="px-4 py-1.5 rounded-lg bg-emerald-600 disabled:opacity-40 text-sm">Set alert</button>
            {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-400' : 'text-red-400'}`}>{msg.t}</span>}
          </div>
        </div>

        <div className="text-xs text-gray-500 mb-2">Active ({active.length} of {maxActive})</div>
        {list === null && <p className="text-sm text-gray-500">Loading…</p>}
        {list && active.length === 0 && <p className="text-sm text-gray-600 mb-4">No active alerts.</p>}
        <div className="space-y-2 mb-6">
          {active.map(a => (
            <div key={a.id} className="rounded-lg border border-gray-800 px-3 py-2 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm"><span className="font-medium">{a.symbol}</span> {a.direction === 'above' ? 'goes above' : 'falls below'} <span className="tabular-nums">{a.price}</span>{a.current != null && <span className="text-gray-500"> · now {a.current}</span>}</div>
                {a.message && <div className="text-xs text-gray-500 truncate">{a.message}</div>}
              </div>
              <button onClick={() => del(a.id)} className="text-xs text-gray-500 hover:text-red-400">Delete</button>
            </div>
          ))}
        </div>

        {done.length > 0 && (
          <>
            <div className="text-xs text-gray-500 mb-2">Triggered</div>
            <div className="space-y-2">
              {done.slice(0, 15).map(a => (
                <div key={a.id} className="rounded-lg border border-gray-900 px-3 py-2 flex items-center justify-between gap-3 text-gray-500">
                  <div className="text-sm">{a.symbol} {a.direction === 'above' ? 'above' : 'below'} {a.price}{a.trigger_price != null && ` · hit at ${a.trigger_price}`}{a.triggered_at && ` · ${new Date(a.triggered_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}</div>
                  <button onClick={() => del(a.id)} className="text-xs hover:text-red-400">Remove</button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
