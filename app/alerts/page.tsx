'use client'
import { alertScreen, SCREEN_CHIP } from '@/lib/alertScreen'
import Navbar from '@/components/Navbar'
import { useEffect, useRef, useState } from 'react'
import { Bell, BellOff, RefreshCw, Trash2, Clock, Search, X, ExternalLink } from 'lucide-react'
import { useAlerts, sortKey, type Alert } from '@/contexts/AlertsContext'
import AlertThresholds from '@/components/AlertThresholds'
import StrikeZoneFilter from '@/components/StrikeZoneFilter'
import { SIGNAL_META, DEFAULT_META } from '@/lib/alertMeta'
import { formatReceivedAt } from '@/lib/formatTime'
import AlertToggle from '@/components/AlertToggle'
import AlertScreens from '@/components/AlertScreens'

// Oct 12 2026 (mentee feedback via Manish): same ATM/±1/±2/±5/±10/All filter
// as Jungle/UOA/OI Profile, mirroring services/strike_zones.py's in_zone()
// client-side -- strikesAway is already computed server-side at the moment
// each alert fires (see push_notifications.py), so this is just the same
// "does n fall in this zone" check, not a recompute.
function inStrikeZone(n: number | null | undefined, zone: string): boolean {
  if (!zone || zone === 'all') return true
  if (n === null || n === undefined) return false
  if (zone === 'ATM') return n === 0
  const bound = parseInt(zone, 10)
  return Number.isFinite(bound) ? Math.abs(n) <= bound : true
}

// (Oct 27 2026, Vinod feedback): symbol-level signals -- PDH/PDL/PWH/PWL,
// EMA crosses -- aren't about any one option strike at all (no `strike` on
// the alert, see push_checker.py's _check_technical_levels), so a Strike
// Zone filter has nothing to evaluate them against. inStrikeZone() already
// returned false for these (null strikesAway treated as "unknown, exclude"
// -- correct for an option alert with missing data), which was right for
// that case but wrong here: it silently hid every symbol-level alert the
// moment any zone other than "All" was picked, instead of just leaving
// them untouched by a filter that doesn't apply to them.
function passesStrikeZone(a: Alert, zone: string): boolean {
  if (a.strike === null || a.strike === undefined) return true
  return inStrikeZone(a.strikesAway, zone)
}

export default function Alerts() {
  const {
    alerts, priorityAlerts, enabled, permission, swReady, marketOpen, lastCheck,
    spikeThreshold, volThreshold, strikeZone: pushStrikeZone, saveThresholds,
    enableAlerts, disableAlerts, checkNow, clearAlerts, playSound,
    enabledSignals, toggleSignal,
  } = useAlerts()

  // Oct 7 2026: there used to be TWO separate threshold systems on this page
  // -- this tab's own in-browser "Alert Engine" (OI-only, defaulted to 30%,
  // ignored vol% and signal mutes entirely) and a server-saved "Push alerts
  // when..." box, each with its OWN usePushPreferences() fetch, so saving
  // one didn't update the other without a page reload. Now this page reads
  // spikeThreshold/volThreshold/saveThresholds straight from AlertsContext's
  // single shared instance -- the same one that drives the in-browser
  // engine -- so there's one number, one Save button, and it takes effect
  // immediately, no refresh needed.

  const [screensPreview, setScreensPreview] = useState(true) // Dec 19 2026: "Alerts by screen" is now the default for everyone; ?v=old shows the previous panel
  useEffect(() => { try { setScreensPreview(new URLSearchParams(window.location.search).get('v') !== 'old') } catch {} }, [])
  const [search, setSearch]           = useState('')
  const [typeFilter, setTypeFilter]   = useState('all')
  const [sortOrder, setSortOrder]     = useState<'newest'|'oldest'>('newest')
  const [strikeZone, setStrikeZone]   = useState('all')

  // Watchlist filter -- reads the same 'gn_watchlist' list the /watchlist
  // page writes to localStorage, so "only alerts for stocks I'm tracking"
  // works without a separate watchlist just for this page. Read-only here;
  // managing the list itself still happens on /watchlist.
  const [watchlist, setWatchlist] = useState<string[]>([])
  const [watchlistOnly, setWatchlistOnly] = useState(false)
  useEffect(() => {
    try {
      const saved = localStorage.getItem('gn_watchlist')
      setWatchlist(saved ? JSON.parse(saved) : [])
    } catch { setWatchlist([]) }
  }, [])

  // Date picker: `/alerts` defaults to TODAY only when no `since_id` is given,
  // for every query -- symbol search, signal filter, the lot. That silently
  // made yesterday's alerts (or any past day's) unreachable the moment
  // midnight passed, even though alert_log still has them -- e.g. reviewing a
  // trade the next day, or on a market holiday with zero alerts of its own.
  // '' means "today, live" (the usual rolling view from context); any other
  // value switches the whole page to a point-in-time read of that past day.
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const dateOptions = Array.from({ length: 10 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - i)
    const iso = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    const label = i === 0 ? 'Today' : i === 1 ? 'Yesterday' : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })
    return { iso, label }
  })
  const [selectedDate, setSelectedDate] = useState('')   // '' = today/live
  const viewingPast = selectedDate !== '' && selectedDate !== todayIso

  // Whole-page past-day read: replaces the live `alerts` feed entirely when
  // viewingPast is true.
  const [dateAlerts, setDateAlerts] = useState<typeof alerts>([])
  const [dateLoading, setDateLoading] = useState(false)
  // Oct 29 2026: this used to collapse "request failed" (network hiccup,
  // a 401 from a stale token) and "genuinely zero alerts that day" into the
  // exact same empty-array state -- the page then confidently told someone
  // "No alerts logged that day" when really the fetch just errored, hiding
  // real history (alert_log had 6,775 rows for the day a user hit this).
  // Tracking the failure separately lets the empty-state message below say
  // which one actually happened.
  const [dateFetchFailed, setDateFetchFailed] = useState(false)
  const [dateRetryTick, setDateRetryTick] = useState(0)

  // Oct 31 2026 (Vinod): full-day CSV (all signals, no 200-row cap) for the
  // day shown in the date picker, to analyse in Excel after the close.
  // Oct 31 2026 (Pawan/Vinod, alert noise): collapse same stock+signal+strike
  // repeats within 30 min into one row with a x N badge. Default on, remembered
  // per browser; the server log and the CSV keep every alert.
  const [hideRepeats, setHideRepeats] = useState(true)
  useEffect(() => {
    try { if (localStorage.getItem('gn_hide_repeats') === '0') setHideRepeats(false) } catch {}
  }, [])
  const toggleHideRepeats = () => {
    setHideRepeats(v => {
      try { localStorage.setItem('gn_hide_repeats', v ? '0' : '1') } catch {}
      return !v
    })
  }
  const [csvBusy, setCsvBusy] = useState(false)
  const downloadDayCsv = async () => {
    setCsvBusy(true)
    try {
      const day = selectedDate || todayIso
      const res = await fetch(`https://api.greeknova.com/alerts/day?date=${day}`)
      const j = await res.json()
      const rows: any[] = j.alerts || []
      const esc = (v: any) => {
        const t = v == null ? '' : String(v)
        return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
      }
      const head = ['Time(IST)','Symbol','Signal','Screen','Strike','Type','Spot','OptionLTP','OI%','Vol%','Score','Bias','Direction','StrikesFromATM','Message']
      const lines = [head.join(',')]
      for (const r of rows) {
        const t = new Date(r.receivedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
        lines.push([t, r.symbol, r.signal, alertScreen(r), r.strike, r.optionType, r.spot, r.ltp, r.oiPct, r.volPct, r.score, r.bias, r.direction, r.strikesAway, r.message].map(esc).join(','))
      }
      const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `greeknova-alerts-${day}.csv`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    } catch (e) {
      console.error('alerts csv failed', e)
    } finally {
      setCsvBusy(false)
    }
  }
  useEffect(() => {
    if (!viewingPast) { setDateAlerts([]); setDateFetchFailed(false); return }
    setDateLoading(true)
    setDateFetchFailed(false)
    fetch(`https://api.greeknova.com/alerts?date=${selectedDate}&limit=200`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((j) => {
        if (j.error) throw new Error(j.error)
        setDateAlerts(j.alerts || [])
      })
      .catch(() => { setDateAlerts([]); setDateFetchFailed(true) })
      .finally(() => setDateLoading(false))
  }, [viewingPast, selectedDate, dateRetryTick])

  // The live `alerts` list from context is capped at the last ~100 across every
  // stock, so on a busy morning an older alert for one symbol falls out of it
  // within minutes. Once someone searches a specific symbol, pull that
  // symbol's full day straight from alert_log instead of just filtering
  // whatever happens to still be in the capped list.
  const [symbolDayAlerts, setSymbolDayAlerts] = useState<typeof alerts>([])
  const [symbolDayLoading, setSymbolDayLoading] = useState(false)
  const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Oct 6 2026: search box now also accepts strike+type, e.g. "435CE" or
  // "BHEL435CE" (Manish's ask -- scrolling a long list to find one strike was
  // painful). The day-fetch below still needs a real stock SYMBOL though (the
  // backend's /alerts?symbol= expects one), so pull just the leading letters
  // off the query as the symbol guess -- "BHEL435CE" -> "BHEL", "435CE" -> ''
  // (no day-fetch, falls back to whatever's in the live capped list). The
  // actual strike/type matching happens client-side in `filtered` below.
  const symbolGuess = search.trim().toUpperCase().match(/^[A-Z&-]+/)?.[0] || ''

  useEffect(() => {
    if (searchDebounce.current) clearTimeout(searchDebounce.current)
    if (symbolGuess.length < 2) { setSymbolDayAlerts([]); return }
    searchDebounce.current = setTimeout(() => {
      setSymbolDayLoading(true)
      fetch(`https://api.greeknova.com/alerts?symbol=${encodeURIComponent(symbolGuess)}&partial=1&limit=500${viewingPast ? `&date=${selectedDate}` : ''}`)
        .then((r) => r.json())
        .then((j) => setSymbolDayAlerts(j.alerts || []))
        .catch(() => setSymbolDayAlerts([]))
        .finally(() => setSymbolDayLoading(false))
    }, 400)
    return () => { if (searchDebounce.current) clearTimeout(searchDebounce.current) }
  }, [symbolGuess, viewingPast, selectedDate])

  // Near-Strike Unwind box: `priorityAlerts` from context is a ROLLING top-20
  // window across the whole day (refetched every 60s), so once more than 20
  // fire, morning events (e.g. the first stock that triggered it) silently
  // fall out of view even though they're still in alert_log -- same rolling-
  // cap pattern as the old 100-item bug on the main feed. Pull the FULL day
  // for this one signal directly instead, so nothing recorded today goes
  // missing from this box.
  const [unwindDayAlerts, setUnwindDayAlerts] = useState<typeof alerts>([])
  // Dec 21 2026: stock -> Long/Short gamma, from the same data the Gamma Squeeze page uses, shown as a tag on each Near-Strike Unwind row
  const [gammaRegime, setGammaRegime] = useState<Record<string, string>>({})
  useEffect(() => {
    let dead = false
    const load = async () => {
      try {
        const r = await fetch(`https://api.greeknova.com/gamma-squeeze?t=${Date.now()}`, { cache: 'no-store' })
        const j = await r.json()
        const m: Record<string, string> = {}
        for (const w of (j.watchlist || [])) if (w?.symbol && w?.regime) m[w.symbol] = w.regime
        if (!dead) setGammaRegime(m)
      } catch {}
    }
    load()
    const t = setInterval(load, 5 * 60 * 1000)
    return () => { dead = true; clearInterval(t) }
  }, [])
  useEffect(() => {
    const url = `https://api.greeknova.com/alerts?signal=NEAR_STRIKE_UNWIND&limit=200${viewingPast ? `&date=${selectedDate}` : ''}`
    const fetchUnwind = () => {
      fetch(url)
        .then((r) => r.json())
        .then((j) => setUnwindDayAlerts(j.alerts || []))
        .catch(() => {})
    }
    fetchUnwind()
    if (viewingPast) return   // a past day is static, no need to poll it
    const t = setInterval(fetchUnwind, 60 * 1000)
    return () => clearInterval(t)
  }, [viewingPast, selectedDate])
  // Merge with the live context list too (only while viewing today live), so
  // an alert that just fired this second (before it's in alert_log's own
  // query response) still shows up.
  const unwindAll = viewingPast
    ? unwindDayAlerts
    : [
        ...unwindDayAlerts,
        ...priorityAlerts.filter(a => a.signal === 'NEAR_STRIKE_UNWIND' && !unwindDayAlerts.some(b => b.id === a.id)),
      ]

  // Base feed: a past date replaces the live context feed outright (it's a
  // static point-in-time read); today stays the usual live rolling list.
  const baseAlerts = viewingPast ? dateAlerts : alerts

  const uniqueSymbols = [...new Set(baseAlerts.map(a => a.symbol))].sort()
  const uniqueTypes   = [...new Set(baseAlerts.map(a => a.signal))]

  // Once a symbol-day search has results, that's the full day for this stock --
  // merge it with the live list (deduped by id) rather than replacing it, so a
  // fresh alert that just fired (and isn't in alert_log's search response yet
  // on this exact tick) doesn't disappear while typing. While viewing a past
  // date there's no "live" list to merge with -- the search result is already
  // the full answer for that day.
  const searchIsSymbol = symbolGuess.length >= 2
  const merged = searchIsSymbol
    ? (viewingPast ? symbolDayAlerts : [...symbolDayAlerts, ...alerts.filter((a) => !symbolDayAlerts.some((b) => b.id === a.id))])
    : baseAlerts

  const filtered = merged
    .filter(a => {
      if (search) {
        // Match symbol, strike and option type together as one string so a
        // query like "435CE" or "BHEL435CE" finds the right row without
        // needing separate strike/type inputs -- see symbolGuess comment above.
        const s = search.trim().toUpperCase().replace(/\s+/g, '')
        const composite = `${a.symbol || ''}${a.strike ?? ''}${a.optionType || ''}`.toUpperCase()
        return composite.includes(s) || a.signal?.includes(s)
      }
      return true
    })
    .filter(a => typeFilter === 'all' || a.signal === typeFilter)
    .filter(a => !watchlistOnly || watchlist.includes(a.symbol))
    .filter(a => passesStrikeZone(a, strikeZone))
    .sort((a, b) => sortOrder === 'newest' ? sortKey(b) - sortKey(a) : sortKey(a) - sortKey(b))

  // Collapse repeats (newest of each 30-min cluster is shown; count kept).
  const repeatCounts = new Map<number, number>()
  let shown = filtered
  if (hideRepeats) {
    const chrono = [...filtered].sort((x, y) => sortKey(x) - sortKey(y))
    const last = new Map<string, { idx: number; t: number }>()
    const kept: typeof filtered = []
    for (const al of chrono) {
      const k = `${al.symbol}|${al.signal}|${al.strike ?? ''}|${al.optionType ?? ''}`
      const t = sortKey(al)
      const prev = last.get(k)
      if (prev && t - prev.t <= 30 * 60 * 1000) {
        const was = kept[prev.idx]
        repeatCounts.set(al.id, (repeatCounts.get(was.id) || 1) + 1)
        repeatCounts.delete(was.id)
        kept[prev.idx] = al
        last.set(k, { idx: prev.idx, t })
      } else {
        last.set(k, { idx: kept.length, t })
        kept.push(al)
      }
    }
    shown = kept.sort((x, y) => sortOrder === 'newest' ? sortKey(y) - sortKey(x) : sortKey(x) - sortKey(y))
  }

  const statusText = () => {
    if (!swReady) return 'Loading service worker...'
    if (permission === 'denied') return '⚠️ Notifications blocked — enable in browser settings'
    if (!enabled) return 'Click Enable to start background monitoring'
    if (!marketOpen) return '⏸️ Active — market closed, checks auto-resume at 9:15 AM IST'
    return '✅ Running — self-scheduling every 5 min, works across all tabs'
  }

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/alerts" />

      <div className="max-w-7xl mx-auto px-6 py-8">

        <div className="flex items-end justify-between mb-6">
          <div>
            <h1 className="text-3xl font-black tracking-tight mb-1">🔔 Signal Alerts</h1>
            <p className="text-gray-500 text-sm">Background monitoring · Works across all tabs · Also visible via the bell icon on every page</p>
          </div>
          <div className="flex items-center gap-2">
            <div className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border ${marketOpen ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-400' : 'bg-gray-900 border-gray-800 text-gray-500'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${marketOpen ? 'bg-emerald-400 animate-pulse' : 'bg-gray-600'}`} />
              {marketOpen ? 'Market Open' : 'Market Closed'}
            </div>
            {lastCheck && (
              <div className="flex items-center gap-1.5 text-xs text-gray-600 bg-gray-900 border border-gray-800 rounded-lg px-3 py-2">
                <Clock size={11} />Last: {lastCheck}
              </div>
            )}
            {enabled && (
              <button onClick={checkNow}
                className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white bg-gray-900 border border-gray-800 hover:border-gray-700 rounded-lg px-3 py-2 transition-all">
                <RefreshCw size={11} />Check Now
              </button>
            )}
          </div>
        </div>

        <div className="bg-gray-900/30 border border-gray-800 rounded-2xl p-6 mb-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-lg font-bold text-white mb-1">Alert Engine</h2>
              <div className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full ${enabled && marketOpen ? 'bg-emerald-400 animate-pulse' : enabled ? 'bg-amber-400' : 'bg-gray-600'}`} />
                <p className="text-sm text-gray-500">{statusText()}</p>
              </div>
            </div>
            <button onClick={enabled ? disableAlerts : enableAlerts}
              disabled={!swReady || permission === 'denied'}
              className={`flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-bold transition-all ${
                enabled
                  ? 'bg-red-950/60 text-red-400 border border-red-800/60 hover:bg-red-950'
                  : !swReady || permission === 'denied'
                  ? 'bg-gray-800 text-gray-600 border border-gray-700 cursor-not-allowed'
                  : 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/60 hover:bg-emerald-950'
              }`}>
              {enabled ? <><BellOff size={16} />Disable</> : <><Bell size={16} />Enable Alerts</>}
            </button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <div className="bg-orange-950/20 rounded-xl p-4 border border-orange-800/30">
              <p className="text-xs text-gray-500 mb-1">🔥 OI Spikes</p>
              <p className="text-sm text-gray-300">OI changes &gt;{spikeThreshold}% in 5 mins — Options Jungle</p>
            </div>
            <div className="bg-emerald-950/20 rounded-xl p-4 border border-emerald-800/30">
              <p className="text-xs text-gray-500 mb-1">🌱 Fresh Builds</p>
              <p className="text-sm text-gray-300">Volume &gt;{volThreshold}% + OI building simultaneously</p>
            </div>
            <div className="bg-blue-950/20 rounded-xl p-4 border border-blue-800/30">
              <p className="text-xs text-gray-500 mb-1">🐋 UOA Whales</p>
              <p className="text-sm text-gray-300">High conviction signals (score 4+) from UOA scanner</p>
            </div>
            <div className="bg-fuchsia-950/20 rounded-xl p-4 border border-fuchsia-500/40">
              <p className="text-xs text-gray-500 mb-1">💥 Near-Strike Unwind</p>
              <p className="text-sm text-gray-300">Near-ATM strike OI drops &gt;40% in 20 mins — support/resistance breaking</p>
            </div>
          </div>

          <div className="flex items-center gap-4 flex-wrap">
            <span className="text-xs text-gray-500">
              Currently alerting at OI ≥ <span className="text-orange-400 font-bold">{spikeThreshold}%</span>, Vol ≥ <span className="text-orange-400 font-bold">{volThreshold}%</span> — edit in the box below
            </span>
            <button onClick={playSound}
              className="text-xs text-gray-500 hover:text-white border border-gray-700 hover:border-gray-600 px-3 py-1.5 rounded-lg transition-all ml-2">
              🔔 Preview Sound
            </button>
            {permission === 'denied' && (
              <span className="text-xs text-red-400 ml-2">⚠️ Notifications blocked in browser — go to browser settings to allow</span>
            )}
          </div>
        </div>

        {unwindAll.length > 0 && (
          <div className="mb-6">
            <h2 className="text-lg font-bold text-fuchsia-300 flex items-center gap-2 mb-1">
              💥 Near-Strike Unwind — Tradeable Breaks
            </h2>
            <p className="text-xs text-gray-500 mb-3">Near-ATM OI collapsing fast — a support/resistance wall is breaking right now. Higher conviction than routine OI spikes. Showing today's full list, not just the latest few.</p>
            <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
              {unwindAll
                .filter(a => inStrikeZone(a.strikesAway, strikeZone))
                .sort((a, b) => sortKey(b) - sortKey(a))
                .map(alert => (
                  <div key={alert.id}
                    className="flex items-start justify-between p-4 rounded-xl border-2 border-fuchsia-500/60 bg-fuchsia-950/30 shadow-[0_0_20px_-8px_rgba(217,70,239,0.5)]">
                    <div className="flex items-start gap-4 flex-1 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-fuchsia-900/40 flex items-center justify-center text-lg flex-shrink-0">
                        💥
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className="text-base font-black text-white">{alert.symbol}</span>
                          {alert.strike && (
                            <span className="text-sm font-bold text-amber-400">{alert.strike}</span>
                          )}
                          {alert.optionType && (
                            <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${alert.optionType === 'CE' ? 'bg-red-950/50 text-red-400' : 'bg-emerald-950/50 text-emerald-400'}`}>
                              {alert.optionType}
                            </span>
                          )}
                          {gammaRegime[alert.symbol] === 'SHORT_GAMMA' && (
                            <span title="Short gamma: dealer hedging tends to amplify moves in this stock" className="text-xs font-bold px-1.5 py-0.5 rounded bg-red-950/60 border border-red-800/60 text-red-300">🔴 Short γ</span>
                          )}
                          {gammaRegime[alert.symbol] === 'LONG_GAMMA' && (
                            <span title="Long gamma: dealer hedging tends to dampen moves (pinning) in this stock" className="text-xs font-bold px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/60 text-emerald-300">🟢 Long γ</span>
                          )}
                          {alert.direction && (
                            <span className={`text-xs font-semibold ${alert.direction === 'bullish' ? 'text-emerald-400' : 'text-red-400'}`}>
                              {alert.direction === 'bullish' ? '↑ Bullish' : '↓ Bearish'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-fuchsia-100/90 leading-relaxed">{alert.message}</p>
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0 ml-4">
                      <p className="text-xs text-gray-500 mb-1">{formatReceivedAt(alert.receivedAt)}</p>
                      {alert.spot != null && (
                        <p className="text-[11px] text-cyan-300 mb-1">Spot {Number(alert.spot).toLocaleString('en-IN', { maximumFractionDigits: 1 })}</p>
                      )}
                      <a href={alert.url}
                        className="flex items-center gap-1 text-xs text-fuchsia-300 hover:text-fuchsia-200 transition-colors justify-end">
                        View <ExternalLink size={10}/>
                      </a>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Clock size={13} className="text-gray-600"/>
            <span className="text-xs text-gray-500">Viewing:</span>
            <select
              value={selectedDate || todayIso}
              onChange={(e) => setSelectedDate(e.target.value === todayIso ? '' : e.target.value)}
              className="bg-gray-900 border border-gray-800 text-white text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-cyan-700"
            >
              {dateOptions.map(d => <option key={d.iso} value={d.iso}>{d.label}</option>)}
            </select>
            {viewingPast && (
              <span className="text-[11px] text-amber-400">
                {dateLoading ? 'Loading that day…' : `Past day — static snapshot, not live`}
              </span>
            )}
            <button
              onClick={downloadDayCsv}
              disabled={csvBusy}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-800 bg-gray-900 text-cyan-300 hover:border-cyan-700 disabled:opacity-50"
              title="Download every alert logged for the selected day (all signals) as a CSV for Excel"
            >
              {csvBusy ? 'Preparing…' : '⬇ Download day CSV'}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            Alert Feed
            {baseAlerts.length > 0 && (
              <>
                <span className="text-sm font-normal text-gray-500">({shown.length}{hideRepeats && shown.length !== filtered.length ? ` (${filtered.length} before collapsing repeats)` : ''} of {baseAlerts.length})</span>
                {searchIsSymbol && (
                  <span className="text-xs font-normal text-cyan-400 ml-1">
                    {symbolDayLoading ? 'Searching full day…' : `· full day for "${search.toUpperCase()}"${viewingPast ? '' : ' incl. alerts no longer in the live list'}`}
                  </span>
                )}
              </>
            )}
          </h2>
          {!viewingPast && alerts.length > 0 && (
            <button onClick={clearAlerts}
              className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-red-400 transition-colors">
              <Trash2 size={12} />Clear all
            </button>
          )}
        </div>

        {/* (Oct 27 2026, Vinod feedback): OI Spikes/Call Writing/Put Writing/etc
            all measure the SAME fixed 5-min window -- said once here instead of
            repeated on every single alert row. Near-Strike Unwind alerts use a
            different (~20min) window and still state that per-alert below, since
            it genuinely varies from this. */}
        {baseAlerts.length > 0 && (
          <p className="text-[11px] text-gray-500 mb-3">
            OI % changes below are measured over a 5-min rolling window (Near-Strike Unwind alerts use ~20min instead, noted per alert).
          </p>
        )}

        {screensPreview && <AlertScreens enabledSignals={enabledSignals} onToggle={toggleSignal} thresholds={<AlertThresholds spikeThreshold={spikeThreshold} volThreshold={volThreshold} strikeZone={pushStrikeZone} onSave={saveThresholds} />} />}

        <details className="mb-4 bg-gray-900/40 border border-gray-800 rounded-xl px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-gray-300">
            ⚙️ {screensPreview ? 'Advanced: choose individual signal types' : 'Choose which alerts you get'} <span className="text-xs text-gray-500 font-normal">(applies to this device — tap to mute what you don&apos;t need)</span>
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <div>
              <p className="text-[11px] text-gray-500 mb-1.5">On by default</p>
              <div className="flex flex-wrap gap-2">
                {([
                  [['OI_SPIKE'], 'OI Spikes'], [['FRESH_BUILD'], 'Fresh Builds'],
                  [['LONG_BUILDUP'], 'Long Buildup'], [['SHORT_BUILDUP'], 'Short Buildup'],
                  [['CALL_WRITING'], 'Call Writing'], [['PUT_WRITING'], 'Put Writing'],
                  [['SHORT_COVERING'], 'Short Covering'], [['LONG_UNWINDING'], 'Long Unwinding'],
                  [['BUYER_DOMINATED'], 'Buyer Dominated'], [['SELLER_DOMINATED'], 'Seller Dominated'],
                  [['FAR_OTM_ACTIVITY'], 'Far OTM Activity'], [['VOLUME_SURGE'], 'Volume Surge'],
                  [['NEAR_STRIKE_UNWIND'], 'Near-Strike Unwind'],
                ] as [string[], string][]).map(([sigs, label]) => (
                  <AlertToggle key={label} signals={sigs} label={label} enabledSignals={enabledSignals} onToggle={toggleSignal} />
                ))}
              </div>
            </div>
            <div>
              <p className="text-[11px] text-gray-500 mb-1.5">Opt-in (off until you turn them on)</p>
              <div className="flex flex-wrap gap-2">
                {([
                  [['EMA_BULLISH_CROSS', 'EMA_BEARISH_CROSS'], '9/21 EMA Cross'],
                  [['PDH_CROSS', 'PDL_CROSS'], 'Prev Day High/Low Cross'],
                  [['PWH_CROSS', 'PWL_CROSS'], 'Prev Week High/Low Cross'],
                  [['PMH_CROSS', 'PML_CROSS'], 'Prev Month High/Low Cross'],
                  [['PCR_CROSSOVER'], 'PCR Crossover'],
                ] as [string[], string][]).map(([sigs, label]) => (
                  <AlertToggle key={label} signals={sigs} label={label} enabledSignals={enabledSignals} onToggle={toggleSignal} />
                ))}
              </div>
            </div>
            <p className="text-[11px] text-gray-600">
              Repeat alerts for the same stock, signal and strike are held back for 30 minutes (unless the OI move grows by half again). OI% / Vol% minimums and strike zone are set in the box above.
            </p>
          </div>
        </details>

        <div className="mb-3">
          <button onClick={toggleHideRepeats}
            className={`text-xs px-3 py-1.5 rounded-lg border transition-all font-medium ${hideRepeats ? 'bg-cyan-950/40 text-cyan-300 border-cyan-800/50' : 'bg-gray-900/40 text-gray-500 border-gray-800'}`}
            title="Show one row per stock+signal+strike per 30 minutes, with a × count">
            {hideRepeats ? '✓ Repeats collapsed' : 'Repeats shown'}
          </button>
        </div>

        {baseAlerts.length > 0 && (
          <div className="mb-4">
            <StrikeZoneFilter value={strikeZone} onChange={setStrikeZone} label="🎯 Strike zone:" />
          </div>
        )}

        {baseAlerts.length > 0 && (
          <div className="flex items-center gap-3 mb-4 flex-wrap">
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"/>
              <input
                value={search}
                onChange={e => setSearch(e.target.value.toUpperCase())}
                placeholder="e.g. BHEL, 435CE..."
                className="bg-gray-900 border border-gray-700 text-white text-xs rounded-lg pl-8 pr-8 py-2 focus:outline-none focus:border-emerald-500 w-44"
              />
              {search && (
                <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white">
                  <X size={11}/>
                </button>
              )}
            </div>

            <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
              className="bg-gray-900 border border-gray-700 text-white text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-emerald-500">
              <option value="all">All Types</option>
              {uniqueTypes.map(t => (
                <option key={t} value={t}>{(SIGNAL_META[t] || DEFAULT_META).label}</option>
              ))}
            </select>

            <button
              onClick={() => setWatchlistOnly(v => !v)}
              disabled={watchlist.length === 0}
              title={watchlist.length === 0 ? 'Add stocks on the Watchlist page first' : `Watchlist: ${watchlist.join(', ')}`}
              className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border transition-all ${
                watchlistOnly
                  ? 'bg-amber-950/50 text-amber-400 border-amber-700/60'
                  : watchlist.length === 0
                  ? 'bg-gray-900 border-gray-800 text-gray-600 cursor-not-allowed'
                  : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
              }`}>
              ⭐ {watchlistOnly ? 'Watchlist only' : 'My watchlist'}
            </button>

            <button onClick={() => setSortOrder(s => s === 'newest' ? 'oldest' : 'newest')}
              className="text-xs bg-gray-900 border border-gray-700 text-gray-400 hover:text-white px-3 py-2 rounded-lg transition-all">
              {sortOrder === 'newest' ? '↓ Newest first' : '↑ Oldest first'}
            </button>

            {uniqueSymbols.slice(0, 5).map(sym => (
              <button key={sym} onClick={() => setSearch(search === sym ? '' : sym)}
                className={`text-xs px-2.5 py-1.5 rounded-lg border transition-all ${search === sym ? 'bg-white text-gray-900 border-white' : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'}`}>
                {sym}
              </button>
            ))}
          </div>
        )}

        {!screensPreview && (
        <div className="mb-4">
            <AlertThresholds spikeThreshold={spikeThreshold} volThreshold={volThreshold} strikeZone={pushStrikeZone} onSave={saveThresholds} />
          </div>
        )}

        {baseAlerts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center border border-gray-800/50 rounded-2xl bg-gray-900/20">
            <div className="text-4xl mb-4">🔔</div>
            <h3 className="text-lg font-bold text-gray-400 mb-2">
              {viewingPast ? (dateLoading ? 'Loading…' : dateFetchFailed ? 'Couldn\'t load that day' : 'No alerts logged that day') : enabled ? 'Monitoring in background' : 'Alerts disabled'}
            </h3>
            <p className="text-sm text-gray-600 max-w-sm">
              {viewingPast
                ? dateFetchFailed
                  ? 'The request to load this day failed — this is likely a temporary issue, not actually zero alerts. Try again.'
                  : 'Either a non-trading day, or nothing crossed the alert thresholds that session.'
                : enabled
                ? marketOpen
                  ? 'Service worker is running across all tabs. Alerts will appear here, as browser notifications, and via the bell icon on any page.'
                  : 'Market is closed. Checks will auto-resume at 9:15 AM IST on next trading day.'
                : 'Enable alerts to start monitoring OI spikes, fresh builds and UOA whale activity.'}
            </p>
            {viewingPast && dateFetchFailed && (
              <button onClick={() => setDateRetryTick(t => t + 1)}
                className="mt-4 flex items-center gap-1.5 text-xs text-emerald-400 hover:text-emerald-300 bg-emerald-950/30 border border-emerald-800/50 rounded-lg px-3 py-2 transition-all">
                <RefreshCw size={11} />Retry
              </button>
            )}
            {!viewingPast && enabled && marketOpen && (
              <div className="mt-4 flex items-center gap-2 text-xs text-emerald-500">
                <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                Self-scheduling every 5 minutes · Works across all tabs
              </div>
            )}
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center border border-gray-800/50 rounded-2xl">
            <p className="text-gray-500 text-sm">No alerts match current filters</p>
            <button onClick={() => { setSearch(''); setTypeFilter('all'); setStrikeZone('all') }}
              className="mt-3 text-xs text-emerald-400 hover:text-emerald-300">
              Clear filters
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {shown.map(alert => {
              const m = SIGNAL_META[alert.signal] || DEFAULT_META
              return (
                <div key={alert.id}
                  className={`flex items-start justify-between p-4 rounded-xl border transition-all hover:brightness-110 ${m.bg} ${m.border}`}>
                  <div className="flex items-start gap-4 flex-1 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-gray-900/50 flex items-center justify-center text-lg flex-shrink-0">
                      {m.icon}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="text-base font-black text-white">{alert.symbol}</span>
                        {alert.strike && (
                          <span className="text-sm font-bold text-amber-400">{alert.strike}</span>
                        )}
                        {alert.optionType && (
                          <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${alert.optionType === 'CE' ? 'bg-red-950/50 text-red-400' : 'bg-emerald-950/50 text-emerald-400'}`}>
                            {alert.optionType}
                          </span>
                        )}
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-lg border ${m.color} ${m.bg} ${m.border}`}>
                          {m.label}
                        </span>
                        {(() => {
                          const scr = alertScreen(alert)
                          return scr === 'Other' ? null : (
                            <span title="The screen this alert comes from" className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${SCREEN_CHIP[scr] || 'text-gray-300 border-gray-700 bg-gray-900/50'}`}>{scr}</span>
                          )
                        })()}
                        {alert.score && (
                          <span className="text-xs text-orange-400 font-bold">{alert.score}/5</span>
                        )}
                        {alert.bias && (
                          <span className={`text-xs font-semibold ${alert.bias === 'BULLISH' ? 'text-emerald-400' : 'text-red-400'}`}>
                            {alert.bias === 'BULLISH' ? '↑' : '↓'} {alert.bias}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 leading-relaxed">{alert.message}</p>
                    </div>
                  </div>

                  <div className="text-right flex-shrink-0 ml-4">
                    <p className="text-xs text-gray-500 mb-1">{formatReceivedAt(alert.receivedAt)}</p>
                      {alert.spot != null && (
                        <p className="text-[11px] text-cyan-300 mb-1">Spot {Number(alert.spot).toLocaleString('en-IN', { maximumFractionDigits: 1 })}</p>
                      )}
                      {(repeatCounts.get(alert.id) || 0) > 1 && (
                        <p className="text-[11px] text-amber-300 mb-1" title="Same stock, signal and strike fired this many times within 30 minutes">× {repeatCounts.get(alert.id)} in 30 min</p>
                      )}
                    <a href={alert.url}
                      className="flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 transition-colors justify-end">
                      View <ExternalLink size={10}/>
                    </a>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="mt-8 bg-gray-900/20 border border-gray-800/40 rounded-xl p-4">
          <p className="text-xs text-gray-600">
            <span className="text-gray-400 font-semibold">Disclaimer:</span> Alerts are based on observed options activity patterns. Not investment advice. GreekNova is not SEBI-registered.
          </p>
        </div>
      </div>
    </div>
  )
}
