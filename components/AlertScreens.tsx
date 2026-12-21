'use client'
import { useEffect, useState, useCallback, type ReactNode } from 'react'
import AlertToggle from '@/components/AlertToggle'

const API = 'https://api.greeknova.com'
const OI_CHOICES = [100, 200, 500, 1000]
const MONEY_CHOICES: [number, string][] = [[0, 'Any'], [1000000, '₹10 L'], [2500000, '₹25 L'], [5000000, '₹50 L'], [10000000, '₹1 Cr'], [50000000, '₹5 Cr']]

type Screens = { muted_screens: string[]; stealth_enabled: boolean; stealth_min_oi_pct: number; stealth_min_money: number | null; fut_oi_min_pct: number; fut_oi_quadrants: string[] }

async function myEndpoint(): Promise<string> {
  try {
    if (!('serviceWorker' in navigator)) return ''
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    return sub?.endpoint || ''
  } catch { return '' }
}

function announce(m: unknown) {
  if (!Array.isArray(m)) return
  try { localStorage.setItem('gn_muted_screens', JSON.stringify(m)) } catch {}
  window.dispatchEvent(new CustomEvent('gn-muted-screens', { detail: m }))
}

function Switch({ on, onClick, label, hint }: { on: boolean; onClick: () => void; label: string; hint?: string }) {
  return (
    <button onClick={onClick}
      className={`w-full flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-all ${on ? 'bg-emerald-950/40 border-emerald-700/50' : 'bg-gray-900/40 border-gray-800'}`}>
      <span>
        <span className={`text-sm font-medium ${on ? 'text-emerald-300' : 'text-gray-400'}`}>{label}</span>
        {hint && <span className="block text-[11px] text-gray-500">{hint}</span>}
      </span>
      <span className={`text-xs px-2 py-0.5 rounded-full ${on ? 'bg-emerald-600 text-white' : 'bg-gray-800 text-gray-400'}`}>{on ? 'On' : 'Off'}</span>
    </button>
  )
}

export default function AlertScreens({ enabledSignals, onToggle, thresholds }: { enabledSignals: string[] | null; onToggle: (signal: string, on: boolean) => void; thresholds?: ReactNode }) {
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [s, setS] = useState<Screens | null>(null)
  const [msg, setMsg] = useState<string>('')
  const [owner, setOwner] = useState(false)
  const [mirror, setMirror] = useState(false)

  useEffect(() => {
    let dead = false
    myEndpoint().then(async ep => {
      if (dead) return
      setEndpoint(ep)
      if (!ep) return
      try {
        const r = await fetch(`${API}/push-screens?endpoint=${encodeURIComponent(ep)}`)
        const j = await r.json()
        if (!dead && !j.error) { setS(j); announce(j.muted_screens) }
      } catch {}
      try {
        const t = await fetch(`${API}/push-telegram?endpoint=${encodeURIComponent(ep)}`)
        const tj = await t.json()
        if (!dead && tj?.is_owner) { setOwner(true); setMirror(!!tj.mirror) }
      } catch {}
    })
    return () => { dead = true }
  }, [])

  const save = useCallback(async (patch: Partial<Screens>) => {
    if (!endpoint || !s) return
    const prev = s
    setS({ ...s, ...patch })
    setMsg('')
    try {
      const r = await fetch(`${API}/push-screens`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint, ...patch }) })
      if (!r.ok) throw new Error('x')
      setMsg('Saved for this device.')
      if (patch.muted_screens) announce(patch.muted_screens)
    } catch { setS(prev); setMsg('Could not save. Try again.') }
  }, [endpoint, s])

  const setTg = async (on: boolean) => {
    if (!endpoint) return
    setMsg('')
    try {
      const r = await fetch(`${API}/push-telegram`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint, on }) })
      if (!r.ok) throw new Error('x')
      setMirror(on); setMsg(on ? 'Telegram will now show what this device is set to receive.' : 'Telegram mirror is off.')
    } catch { setMsg('Could not change Telegram. Try again.') }
  }
  const testTg = async () => {
    setMsg('')
    try {
      const r = await fetch(`${API}/push-telegram`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ test: true }) })
      setMsg(r.ok ? 'Test sent to Telegram.' : 'Telegram did not accept the test.')
    } catch { setMsg('Could not reach the server.') }
  }

  if (endpoint === '') {
    return (
      <div className="mb-4 rounded-xl border border-gray-800 bg-gray-900/40 px-4 py-3 text-xs text-gray-400">
        Alerts by screen (preview): turn on notifications for this device above first, then choose what you want here.
      </div>
    )
  }
  if (!s) return null

  const muted = (n: string) => s.muted_screens.includes(n)
  const flip = (n: string) => save({ muted_screens: muted(n) ? s.muted_screens.filter(x => x !== n) : [...s.muted_screens, n] })

  return (
    <div className="mb-4 rounded-xl border border-cyan-900/50 bg-gray-900/40 px-4 py-3">
      <p className="text-sm font-semibold text-gray-200 mb-0.5">Alerts by screen</p>
      <p className="text-[11px] text-gray-500 mb-3">Pick the screens you want notifications from. Applies to this device only.</p>
      <div className="flex flex-col gap-2">
        <Switch on={!muted('jungle')} onClick={() => flip('jungle')} label="Options Jungle" hint="OI and volume activity in the last 5 minutes" />
        <Switch on={!muted('uoa')} onClick={() => flip('uoa')} label="UOA (unusual activity)" hint="Large unusual option activity" />
        {thresholds && (
          <div className="ml-2 pl-3 border-l border-gray-800">
            <p className="text-[11px] text-gray-500 mb-1">Jungle and UOA alerts: send only when OI or volume changes by at least the % you set (5-minute change), within your strike zone.</p>
            {thresholds}
          </div>
        )}
        <Switch on={s.stealth_enabled} onClick={() => save({ stealth_enabled: !s.stealth_enabled })} label="Strike Stealth (Elite only)" hint="Tagged Buying or Writing. Off until you turn it on." />
        {s.stealth_enabled && (
          <div className="ml-2 pl-3 border-l border-gray-800 flex flex-col gap-2">
            <label className="text-xs text-gray-400">OI build of at least
              <select value={s.stealth_min_oi_pct} onChange={e => save({ stealth_min_oi_pct: Number(e.target.value) })}
                className="ml-2 rounded-md bg-gray-900 border border-gray-800 px-2 py-1 text-sm text-gray-100">
                {OI_CHOICES.map(v => <option key={v} value={v}>{v}%</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-400">Money added (OI × premium) of at least
              <select value={s.stealth_min_money ?? 0} onChange={e => save({ stealth_min_money: Number(e.target.value) || null })}
                className="ml-2 rounded-md bg-gray-900 border border-gray-800 px-2 py-1 text-sm text-gray-100">
                {MONEY_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <p className="text-[11px] text-gray-600">Both limits apply together. Your strike zone setting below also applies.</p>
          </div>
        )}
        <Switch on={!!enabledSignals?.includes('FUT_OI_BUILD')} onClick={() => onToggle('FUT_OI_BUILD', !enabledSignals?.includes('FUT_OI_BUILD'))}
          label="Futures OI build (stocks and indices)" hint="Futures open interest moving by your % since yesterday's close, tagged Long build-up, Short build-up, Long unwinding or Short covering. Off until you turn it on." />
        {enabledSignals?.includes('FUT_OI_BUILD') && (
          <div className="ml-2 pl-3 border-l border-gray-800 flex flex-col gap-2">
            <label className="text-xs text-gray-400">Alert when futures OI has moved at least
              <select value={s.fut_oi_min_pct} onChange={e => save({ fut_oi_min_pct: Number(e.target.value) })}
                className="ml-2 rounded-md bg-gray-900 border border-gray-800 px-2 py-1 text-sm text-gray-100">
                {[3, 5, 10, 15, 20].map(v => <option key={v} value={v}>{v}%</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              {([['LB', 'Long build-up'], ['SB', 'Short build-up'], ['LU', 'Long unwinding'], ['SC', 'Short covering']] as [string, string][]).map(([k, l]) => {
                const on = s.fut_oi_quadrants.includes(k)
                return (
                  <button key={k} onClick={() => save({ fut_oi_quadrants: on ? s.fut_oi_quadrants.filter(x => x !== k) : [...s.fut_oi_quadrants, k] })}
                    className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition-all ${on ? 'bg-emerald-950/40 text-emerald-400 border-emerald-700/50' : 'bg-gray-900/40 text-gray-500 border-gray-800'}`}>
                    {on ? '🔔' : '🔕'} {l}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-gray-600">One alert each time a stock or index moves past 3, 5, 10, 15, 20 or 30% in either direction (once per level per day). You get the levels at or above your choice. Newly listed F&amp;O stocks are left out for their first month.</p>
          </div>
        )}
        <div>
          <p className="text-[11px] text-gray-500 mb-1.5 mt-1">Price levels (off until you turn them on)</p>
          <div className="flex flex-wrap gap-2">
            <AlertToggle signals={['PDH_CROSS', 'PDL_CROSS']} label="Prev Day High/Low Cross" enabledSignals={enabledSignals} onToggle={onToggle} />
            <AlertToggle signals={['PWH_CROSS', 'PWL_CROSS']} label="Prev Week High/Low Cross" enabledSignals={enabledSignals} onToggle={onToggle} />
            <AlertToggle signals={['PMH_CROSS', 'PML_CROSS']} label="Prev Month High/Low Cross" enabledSignals={enabledSignals} onToggle={onToggle} />
            <AlertToggle signals={['DAY_HIGH_BREAK', 'DAY_LOW_BREAK']} label="Day High/Low Break" enabledSignals={enabledSignals} onToggle={onToggle} />
          </div>
          <p className="text-[11px] text-gray-600 mt-1">Day High/Low Break: once a day per stock, the first time its price moves past the day&apos;s high or low so far (after 9:45 AM; based on 5-minute readings).</p>
        </div>
      </div>
      {owner && (
        <div className="mt-3 flex flex-col gap-2">
          <Switch on={mirror} onClick={() => setTg(!mirror)} label="Also send to my Telegram (owner only)" hint="Telegram shows exactly what this device is set to receive above. The old fixed Telegram alerts are switched off." />
          {mirror && <button onClick={testTg} className="self-start text-xs px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300">Send a test to Telegram</button>}
        </div>
      )}
      {msg && <p className="text-[11px] text-gray-500 mt-2">{msg}</p>}
      <p className="text-[11px] text-gray-600 mt-2">For your own reading of where positions are building. Not a recommendation.</p>
    </div>
  )
}
