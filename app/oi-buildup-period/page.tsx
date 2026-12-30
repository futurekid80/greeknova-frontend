'use client'
import Navbar from '@/components/Navbar'
import { SECTOR_NAMES } from '@/lib/sectors'
import SignalHistoryPopup from '@/components/SignalHistoryPopup'
import { useState, useEffect, useCallback, useRef } from 'react'
import { ALL_SYMBOLS } from '@/lib/symbols'

const API = 'https://api.greeknova.com'

interface BuildupRow {
  symbol: string
  sector?: string | null
  trading_days?: number
  start_date: string
  end_date: string
  cumulative_oi_pct: number
  cumulative_price_pct: number
  close_price: number
  avg_daily_fut_vol: number
  vol_ratio: number | null
  net_delta: number | null
  signal_type: string
  signal_label: string
  stealth_tier?: 'Elite' | 'Strong' | 'Watch' | null
  new_fno?: string | null
  recent?: { sessions: number; oi_pct: number; price_pct: number; signal_type: string | null } | null
}

interface BuildupData {
  period: string
  trading_days: number
  total: number
  results: BuildupRow[]
  long_bias: number
  short_bias: number
  rollover_week?: boolean
  stealth_total?: number
  series_bridge?: boolean
  oi_months?: { to: string; months: string }[]
}

const SIGNAL_META: Record<string, { color: string; bg: string; border: string; icon: string; badgeBg: string }> = {
  LONG_BUILDUP:   { color: 'text-emerald-400', bg: 'bg-emerald-950/20', border: 'border-emerald-700/50', icon: '🐂', badgeBg: 'bg-emerald-950/60 border-emerald-700/50' },
  SHORT_BUILDUP:  { color: 'text-red-400',     bg: 'bg-red-950/20',     border: 'border-red-700/50',     icon: '🐻', badgeBg: 'bg-red-950/60 border-red-700/50' },
  SHORT_COVERING: { color: 'text-cyan-400',    bg: 'bg-cyan-950/20',    border: 'border-cyan-700/50',     icon: '🔄', badgeBg: 'bg-cyan-950/60 border-cyan-700/50' },
  LONG_UNWINDING: { color: 'text-amber-400',   bg: 'bg-amber-950/20',   border: 'border-amber-700/50',    icon: '⚠️', badgeBg: 'bg-amber-950/60 border-amber-700/50' },
  NEUTRAL:        { color: 'text-gray-300',    bg: 'bg-gray-900/30',    border: 'border-gray-700/60',     icon: '➖', badgeBg: 'bg-gray-900/60 border-gray-700/60' },
}

function fmt(n: number) {
  return n >= 0 ? `+${n.toFixed(2)}%` : `${n.toFixed(2)}%`
}

function fmtVol(n: number) {
  if (n >= 10000000) return `${(n / 10000000).toFixed(1)}Cr`
  if (n >= 100000) return `${(n / 100000).toFixed(1)}L`
  return n.toLocaleString('en-IN')
}

function fmtCmp(n: number) {
  return n >= 1000 ? n.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : n.toFixed(2)
}

function fmtDate(d: string) {
  return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

function noteDate(d: string) {
  return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

const STEALTH_STYLE: Record<string, { label: string; color: string; bg: string; border: string }> = {
  Elite:  { label: 'Elite Stealth',  color: 'text-amber-300',  bg: 'bg-amber-950',  border: 'border-amber-700/60' },
  Strong: { label: 'Strong Stealth', color: 'text-purple-300', bg: 'bg-purple-950', border: 'border-purple-700/60' },
  Watch:  { label: 'Watch Stealth',  color: 'text-sky-300',    bg: 'bg-sky-950',    border: 'border-sky-700/60' },
}

function BuildupCard({ r, stealthDay, onSymbolClick }: { r: BuildupRow; stealthDay?: string | null; onSymbolClick: (sym: string) => void }) {
  const m = SIGNAL_META[r.signal_type] || SIGNAL_META.LONG_BUILDUP
  const stealth = r.stealth_tier ? STEALTH_STYLE[r.stealth_tier] : null

  return (
    <div className={`rounded-xl border ${stealth ? stealth.border : m.border} ${m.bg} p-4 relative`}>
      {stealth && (
        <div className={`absolute -top-2.5 left-4 text-[10px] font-bold px-2 py-0.5 rounded-full border ${stealth.color} ${stealth.bg} ${stealth.border}`}>
          🕵️ {stealth.label}
        </div>
      )}
      <div className="flex items-start justify-between mb-3">
        <div>
          <button
            onClick={() => onSymbolClick(r.symbol)}
            className="text-lg font-bold text-white hover:text-emerald-400 transition-colors underline-offset-2 hover:underline text-left"
          >
            {r.symbol}
          </button>
          <p className="text-sm text-gray-300 mt-0.5">₹{fmtCmp(r.close_price)}</p>
          {r.sector && <p className="text-[10px] text-gray-500 mt-0.5">{r.sector}</p>}
          {stealthDay && <p className="text-[11px] text-purple-300 mt-1">Also in Positional Stealth {stealthDay}</p>}
          {r.new_fno && <p className="text-[11px] text-sky-300 mt-1">New in F&amp;O since {fmtDate(r.new_fno)}: OI started near zero</p>}
        </div>
        <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${m.color} ${m.badgeBg}`}>
          {m.icon} {r.signal_label}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="bg-black/30 rounded-lg p-2 text-center">
          <p className="text-[10px] text-gray-400 uppercase tracking-wide">FUT OI Chg</p>
          <p className={`text-sm font-bold ${r.cumulative_oi_pct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {fmt(r.cumulative_oi_pct)}
          </p>
        </div>
        <div className="bg-black/30 rounded-lg p-2 text-center">
          <p className="text-[10px] text-gray-400 uppercase tracking-wide">Price Chg</p>
          <p className={`text-sm font-bold ${r.cumulative_price_pct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {fmt(r.cumulative_price_pct)}
          </p>
        </div>
        <div className="bg-black/30 rounded-lg p-2 text-center">
          <p className="text-[10px] text-gray-400 uppercase tracking-wide">Vol vs Prev</p>
          {r.vol_ratio !== null ? (
            <>
              <p className={`text-sm font-bold ${r.vol_ratio >= 1.5 ? 'text-emerald-400' : r.vol_ratio <= 0.7 ? 'text-red-400' : 'text-amber-400'}`}>
                {r.vol_ratio}x
              </p>
              <p className="text-[9px] text-gray-500">{fmtVol(r.avg_daily_fut_vol)}</p>
            </>
          ) : (
            <p className="text-sm font-bold text-amber-400">{fmtVol(r.avg_daily_fut_vol)}</p>
          )}
        </div>
        <div className="bg-black/30 rounded-lg p-2 text-center">
          <p className="text-[10px] text-gray-400 uppercase tracking-wide flex items-center justify-center gap-1">
            Net Delta
            <span title="PE OI minus CE OI at ATM±5 strikes. Positive = more put writing (bullish bias). Negative = more call writing (bearish bias). Latest snapshot, not averaged across the period."
              className="cursor-help text-gray-600 hover:text-gray-400 transition-colors">ⓘ</span>
          </p>
          {r.net_delta !== null && r.net_delta !== undefined ? (
            <p className={`text-sm font-bold ${r.net_delta >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {r.net_delta >= 0 ? '+' : ''}{(r.net_delta / 100000).toFixed(1)}L
            </p>
          ) : (
            <p className="text-sm font-bold text-gray-600">—</p>
          )}
        </div>
      </div>

      {r.recent && (() => {
        const rm = r.recent.signal_type ? SIGNAL_META[r.recent.signal_type] : null
        const differs = r.recent.signal_type !== r.signal_type
        return (
          <div className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] border ${differs ? 'border-amber-700/50 bg-amber-950/20' : 'border-gray-700/50 bg-black/20'}`}>
            <p className="text-gray-300">
              Last {r.recent.sessions} sessions: price <span className={r.recent.price_pct >= 0 ? 'text-emerald-400' : 'text-red-400'}>{fmt(r.recent.price_pct)}</span>
              {' · '}OI <span className={r.recent.oi_pct >= 0 ? 'text-emerald-400' : 'text-red-400'}>{fmt(r.recent.oi_pct)}</span>
              {' · '}<span className={rm ? rm.color : 'text-gray-400'}>{rm && r.recent.signal_type ? rm.icon + ' ' + r.recent.signal_type.split('_').map(w => w[0] + w.slice(1).toLowerCase()).join(' ') : 'no clear direction'}</span>
            </p>
            {differs && <p className="text-amber-300/80 mt-0.5">Recent trend differs from the full window above.</p>}
          </div>
        )
      })()}
    </div>
  )
}

export default function OIBuildupPeriod() {
  const [period, setPeriod] = useState<'weekly' | 'monthly'>('weekly')
  const [data, setData]     = useState<BuildupData | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'STEALTH' | 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING'>('all')
  const [historySymbol, setHistorySymbol] = useState<string | null>(null)
  // Dec 4 2026: one-sector view for the Sunday sector review. The server applies it before its top-30 cut.
  const [sector, setSector] = useState<string>('all')
  // Stock search: look up any stock, even one below the list's +/-2% cut-off or outside the top 30
  const [query, setQuery] = useState('')
  const [searched, setSearched] = useState<string | null>(null)
  const [searchRow, setSearchRow] = useState<BuildupRow | null>(null)
  const [searching, setSearching] = useState(false)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [corpAction, setCorpAction] = useState(false)

  // Stocks in Positional's own Stealth list right now. Read once in the background; the page works without it.
  const [posStealth, setPosStealth] = useState<{ day: string; names: Set<string> } | null>(null)
  useEffect(() => {
    fetch(`${API}/positional-intelligence`).then(x => x.json()).then(j => {
      if (!Array.isArray(j?.stealth_all) || !j?.date) return
      const d = String(j.date).slice(0, 10)
      const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
      setPosStealth({ day: d === today ? 'today' : `on ${fmtDate(d)}`, names: new Set(j.stealth_all.map((x: { symbol: string }) => x.symbol)) })
    }).catch(() => {})
  }, [])
  const stealthDay = (sym: string) => (posStealth?.names.has(sym) ? posStealth.day : null)

  const runSearch = useCallback(async (sym: string, p: string) => {
    const s = sym.trim().toUpperCase()
    if (!s) return
    setSearching(true)
    setSearched(s)
    try {
      const res = await fetch(`${API}/oi-buildup-period?period=${p}&symbol=${encodeURIComponent(s)}`)
      const json = await res.json()
      // only trust the answer if the server confirms it searched this exact symbol
      setSearchRow(json?.searched_symbol === s ? ((json?.results && json.results[0]) || null) : null)
      setSuggestions(json?.searched_symbol === s && Array.isArray(json?.suggestions) ? json.suggestions : [])
      setCorpAction(json?.searched_symbol === s && !!json?.corp_action_skipped)
    } catch (e) {
      console.error(e)
      setSearchRow(null)
      setSuggestions([])
    }
    setSearching(false)
  }, [])

  const clearSearch = () => { setSearched(null); setSearchRow(null); setSuggestions([]); setCorpAction(false); setQuery('') }

  const reqNo = useRef(0)  // a slow earlier answer must not replace a newer one
  const fetchData = useCallback(async (p: string, sec: string, st: boolean) => {
    const me = ++reqNo.current
    setLoading(true)
    try {
      const res = await fetch(`${API}/oi-buildup-period?period=${p}${sec !== 'all' ? `&sector=${encodeURIComponent(sec)}` : ''}${st ? '&stealth=1' : ''}`)
      const json = await res.json()
      if (me !== reqNo.current) return
      setData(json)
    } catch (e) {
      console.error(e)
    }
    if (me === reqNo.current) setLoading(false)
  }, [])

  const stealthOnly = filter === 'STEALTH'  // the server looks through every stock for this one, not only the 30 biggest OI moves
  useEffect(() => { fetchData(period, sector, stealthOnly) }, [period, sector, stealthOnly, fetchData])
  useEffect(() => { if (searched) runSearch(searched, period) }, [period])  // keep the searched stock in step with Weekly/Monthly

  const filtered = (data?.results || []).filter(r => {
    if (filter === 'all') return true
    if (filter === 'STEALTH') return !!r.stealth_tier
    return r.signal_type === filter
  })

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/oi-buildup-period" />

      {historySymbol && (
        <SignalHistoryPopup symbol={historySymbol} onClose={() => setHistorySymbol(null)} />
      )}

      <div className="max-w-6xl mx-auto px-6 py-8">

        <div className="flex items-end justify-between mb-6 flex-wrap gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-black tracking-tight mb-1">
              📊 {period === 'weekly' ? 'Weekly' : 'Monthly'} OI Buildup
            </h1>
            <p className="text-gray-500 text-sm">
              Cumulative FUT OI change over {data?.results?.[0]?.trading_days ? (period === 'monthly' ? 'the' : 'the last') : 'the last'} {data?.results?.[0]?.trading_days || data?.trading_days || (period === 'weekly' ? 5 : 20)} trading days
              {data && data.results[0] ? ` · ${fmtDate(data.results[0].start_date)} → ${fmtDate(data.results[0].end_date)}` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setPeriod('weekly')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold border transition-all ${
                period === 'weekly' ? 'bg-white text-gray-900 border-white' : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
              }`}
            >
              Weekly (5d)
            </button>
            <button
              onClick={() => setPeriod('monthly')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold border transition-all ${
                period === 'monthly' ? 'bg-white text-gray-900 border-white' : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
              }`}
            >
              This series
            </button>
          </div>
        </div>

        {data?.rollover_week && (
          <p className="text-xs text-amber-300/90 bg-amber-950/20 border border-amber-800/40 rounded-lg px-3 py-2 mb-4">
            Rollover week: traders are moving positions from the near to the next month, so OI change here is shown near + next month combined to avoid misleading drops.
          </p>
        )}

        {data?.series_bridge && (
          <p className="text-xs text-amber-300/90 bg-amber-950/20 border border-amber-800/40 rounded-lg px-3 py-2 mb-4">
            {data.results[0] && data.oi_months?.length === 2 ? (
              <>{noteDate(data.results[0].start_date)} to {noteDate(data.results[0].end_date)}. OI is {data.oi_months[0].months} contracts up to the {noteDate(data.oi_months[0].to)} expiry, and {data.oi_months[1].months} after it.</>
            ) : data.results[0] && data.oi_months?.length === 1 ? (
              <>{noteDate(data.results[0].start_date)} to {noteDate(data.results[0].end_date)}. OI is {data.oi_months[0].months} contracts together.</>
            ) : (
              <>A new series has just started, so this view looks back across the expiry and shows OI change near + next month combined until there are enough trading days in the new series.</>
            )}
          </p>
        )}

        {period === 'monthly' && data && !data.series_bridge && (
          <p className="text-xs text-gray-400 bg-gray-900/40 border border-gray-800 rounded-lg px-3 py-2 mb-4">
            Counted from the first day of the current expiry series. Other sites may count the last 20–21 trading days, so their figures can differ.
          </p>
        )}

        {data && (
          <div className="grid grid-cols-3 gap-3 mb-6">
            <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4">
              <p className="text-xs text-gray-400 mb-1">Total Signals</p>
              <p className="text-2xl font-black text-white">{data.total}</p>
            </div>
            <div className="bg-emerald-950/20 border border-emerald-800/30 rounded-xl p-4">
              <p className="text-xs text-gray-400 mb-1">Long Bias</p>
              <p className="text-2xl font-black text-emerald-400">{data.long_bias}</p>
            </div>
            <div className="bg-red-950/20 border border-red-800/30 rounded-xl p-4">
              <p className="text-xs text-gray-400 mb-1">Short Bias</p>
              <p className="text-2xl font-black text-red-400">{data.short_bias}</p>
            </div>
          </div>
        )}

        {/* Stock search */}
        <form
          onSubmit={e => { e.preventDefault(); runSearch(query, period) }}
          className="flex items-center gap-2 mb-5 flex-wrap"
        >
          {/* Same type-ahead as the stock page: type a few letters, pick a name from the list, the result appears at once */}
          <input
            list="gn-buildup-symbols"
            value={query}
            onChange={e => {
              const v = e.target.value.toUpperCase()
              setQuery(v)
              const ne = (e.nativeEvent as any)?.inputType
              if (ne === 'insertReplacementText' || (!ne && ALL_SYMBOLS.includes(v))) runSearch(v, period)
            }}
            placeholder="Type a stock, e.g. APOLLO…"
            autoComplete="off"
            className="bg-gray-900 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 w-64 focus:outline-none focus:border-gray-500"
          />
          <datalist id="gn-buildup-symbols">{ALL_SYMBOLS.map(x => <option key={x} value={x} />)}</datalist>
          <button type="submit" disabled={!query.trim() || searching}
            className="px-4 py-2 rounded-lg text-sm font-semibold border bg-white text-gray-900 border-white disabled:opacity-40">
            {searching ? 'Searching…' : 'Search'}
          </button>
          {searched && (
            <button type="button" onClick={clearSearch} className="text-xs text-gray-400 hover:text-white underline">Clear</button>
          )}
        </form>

        {searched && (
          <div className="mb-6">
            <p className="text-xs text-gray-500 mb-2">
              {period === 'weekly' ? 'Weekly' : 'Monthly'} result for <span className="text-gray-300 font-semibold">{searched}</span>
            </p>
            {searching ? (
              <div className="h-32 md:w-1/3 bg-gray-900/40 rounded-xl animate-pulse" />
            ) : searchRow ? (
              <div className="md:w-1/3">
                <BuildupCard r={searchRow} stealthDay={stealthDay(searchRow.symbol)} onSymbolClick={setHistorySymbol} />
                {(searchRow.signal_type === 'NEUTRAL' || Math.abs(searchRow.cumulative_oi_pct) < 2) && (
                  <p className="text-[11px] text-gray-500 mt-2">This stock is not in the list below: its OI move is under ±2% or has no clear signal in this period.</p>
                )}
                <p className="text-[11px] text-gray-600 mt-1">{fmtDate(searchRow.start_date)} → {fmtDate(searchRow.end_date)}{searchRow.trading_days ? ` · ${searchRow.trading_days} trading days` : ""}</p>
              </div>
            ) : (
              <p className="text-sm text-gray-500 border border-gray-800/60 rounded-xl px-4 py-3 md:w-2/3">
                {corpAction
                  ? `${searched} had a corporate action (split, bonus or similar) in this period, so its price and OI changes are not comparable across it and it is left out here.`
                  : <>No {period} data for {searched}. Check the spelling (use the NSE symbol), or the stock may be newly added to F&amp;O. New stocks are left out until they have enough history.</>}
                {!corpAction && suggestions.length > 0 && (
                  <span className="block mt-2 text-gray-400">
                    Did you mean:{' '}
                    {suggestions.map(x => (
                      <button key={x} type="button" onClick={() => { setQuery(x); runSearch(x, period) }}
                        className="mr-2 mt-1 px-2 py-0.5 rounded-md border border-gray-700 text-xs font-semibold text-white hover:border-gray-400">
                        {x}
                      </button>
                    ))}
                  </span>
                )}
              </p>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <label htmlFor="sector-filter" className="text-xs text-gray-400 font-semibold">Sector</label>
          <select
            id="sector-filter"
            value={sector}
            onChange={e => setSector(e.target.value)}
            className="text-xs bg-gray-900 border border-gray-700 text-white rounded-lg px-3 py-1.5 focus:outline-none focus:border-gray-500"
          >
            <option value="all">All sectors</option>
            {SECTOR_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          {sector !== 'all' && (
            <button onClick={() => setSector('all')} className="text-xs text-gray-400 hover:text-white underline underline-offset-2">Clear</button>
          )}
        </div>

        <div className="flex items-center gap-2 mb-5 flex-wrap">
          {(['all', 'STEALTH', 'LONG_BUILDUP', 'SHORT_BUILDUP', 'SHORT_COVERING', 'LONG_UNWINDING'] as const).map(f => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`text-xs px-3 py-1.5 rounded-lg border transition-all font-medium ${
                filter === f ? 'bg-white text-gray-900 border-white' : 'bg-gray-900/40 text-gray-400 border-gray-800 hover:text-white'
              }`}
            >
              {f === 'all' ? 'All' : f === 'STEALTH' ? `🕵️ Stealth${data?.stealth_total ? ` (${data.stealth_total})` : ''}` : (SIGNAL_META[f]?.icon + ' ' + f.replace('_', ' '))}
            </button>
          ))}
        </div>

        {stealthOnly && (
          <p className="text-xs text-gray-300 bg-gray-900/40 border border-gray-800 rounded-lg px-3 py-2 mb-6">
            OI has been added over this period while the price is still close to where it started. It shows where positions are building quietly, not which way the price will move.
          </p>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1,2,3,4,5,6].map(i => <div key={i} className="h-32 bg-gray-900/40 rounded-xl animate-pulse" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 border border-gray-800/50 rounded-2xl">
            <p className="text-gray-500 text-sm">No {period} buildup signals{sector !== 'all' ? ` in ${sector}` : ''} match this filter right now.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {filtered.map(r => <BuildupCard key={r.symbol} r={r} stealthDay={stealthDay(r.symbol)} onSymbolClick={setHistorySymbol} />)}
          </div>
        )}

        <div className="mt-8 bg-gray-900/20 border border-gray-800/40 rounded-xl p-4">
          <p className="text-xs text-gray-600">
            <span className="text-gray-400 font-semibold">How this works:</span> Daily FUT OI % changes are compounded (not simply summed) across {period === 'weekly' ? 'the 5 trading day window' : 'the period shown above'} to get a true cumulative change. The list shows the top 30 symbols with at least ±2% cumulative OI movement (Stealth looks through all F&O stocks); use the search box to check any other stock.{period === 'weekly' ? ' The window is always the full last 5 trading sessions; other sites may start from the new series after expiry, so their numbers can differ in expiry weeks.' : ''} For educational purposes only — not investment advice.
          </p>
        </div>
      </div>
    </div>
  )
}
