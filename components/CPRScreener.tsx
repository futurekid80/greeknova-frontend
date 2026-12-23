'use client'
// New CPR layout (default since Dec 7 2026; the classic page is at /signals/cpr?v=old).
// One row per stock, with Daily / Weekly / Monthly CPR side by side, so a stock that is
// narrow only on the weekly CPR (e.g. BHEL) shows up without switching timeframes.
import Navbar from '@/components/Navbar'
import ExpiryWeekNote from '@/components/ExpiryWeekNote'
import { useEffect, useMemo, useState, useCallback } from 'react'
import { RefreshCw, ExternalLink } from 'lucide-react'
import { useRouter } from 'next/navigation'

const API = 'https://api.greeknova.com'

type TF = 'D' | 'W' | 'M'
interface TFRow {
  tc: number; bc: number; pivot: number
  width_pct: number; width_label: string; width_emoji: string; width_priority: number; width_color: string
  cpr_position: string; cpr_trend: string; trend_label: string
}
interface OISignal { signal_type: string; bias: string; option_type: string; strike: number; score: number }
// Dec 23 2026: futures buildup, read from the same feed and with the same rule as Pulse's Long / Short Buildup
interface FutBuild { signal: 'LONG_BUILDUP' | 'SHORT_BUILDUP'; oi: number }
function futBuildup(p: any, basis: 'near' | 'combined'): FutBuild | null {
  if (p?.signal !== 'LONG_BUILDUP' && p?.signal !== 'SHORT_BUILDUP') return null
  const near = p.oi_chg_pct || 0, comb = p.fut_oi_chg_pct_combined ?? null
  if (basis === 'near' && comb != null && Math.abs(near) >= 5 && Math.sign(near) !== Math.sign(comb)) return null // Pulse shows "Rollover"
  const oi = basis === 'combined' && comb != null ? comb : near
  return Math.abs(oi) >= 2 ? { signal: p.signal, oi } : null
}
interface Row {
  symbol: string; is_index: boolean; cmp: number
  tf: Partial<Record<TF, TFRow>>
  is_virgin: boolean; confluence: boolean
  best_signal: OISignal | null
  fut?: FutBuild | null
}

const SIGNAL_ICONS: Record<string, string> = {
  LONG_BUILDUP: '🐂', SHORT_BUILDUP: '🐻', CALL_WRITING: '✍️', PUT_WRITING: '✍️',
  SHORT_COVERING: '🔄', LONG_UNWINDING: '⚠️', VOLUME_SURGE: '⚡',
}
const TF_NAME: Record<TF, string> = { D: 'Daily', W: 'Weekly', M: 'Monthly' }
const WIDTH_STYLES: Record<string, string> = {
  RED: 'bg-red-950/60 text-red-400 border-red-800/60',
  AMBER: 'bg-amber-950/60 text-amber-400 border-amber-800/60',
  GRAY: 'bg-gray-900/60 text-gray-400 border-gray-700',
  BLUE: 'bg-blue-950/60 text-blue-400 border-blue-800/60',
}

const isNarrow = (t?: TFRow) => !!t && t.width_priority <= 2
const narrowTFs = (r: Row): TF[] => (['D', 'W', 'M'] as TF[]).filter(k => isNarrow(r.tf[k]))
const minNarrowWidth = (r: Row) => {
  const w = narrowTFs(r).map(k => r.tf[k]!.width_pct)
  return w.length ? Math.min(...w) : 999
}

function toTF(x: any): TFRow {
  return {
    tc: x.tc, bc: x.bc, pivot: x.pivot, width_pct: x.width_pct, width_label: x.width_label,
    width_emoji: x.width_emoji, width_priority: x.width_priority, width_color: x.width_color,
    cpr_position: x.cpr_position, cpr_trend: x.cpr_trend, trend_label: x.trend_label,
  }
}

// Plain-words read for the row. Descriptive only, never an entry/exit call.
function readNote(r: Row): string {
  const n = narrowTFs(r)
  const pos = (k: TF) => {
    const p = r.tf[k]?.cpr_position
    return p === 'ABOVE_CPR' ? 'above' : p === 'BELOW_CPR' ? 'below' : 'inside'
  }
  if (n.length === 0) return ''
  const names = n.map(k => TF_NAME[k].toLowerCase()).join(' + ')
  const first = n[n.length - 1] // longest timeframe that is narrow
  return `Narrow on ${names} · price ${pos(first)} the ${TF_NAME[first].toLowerCase()} CPR`
}

export default function CPRScreener() {
  const router = useRouter()
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [asOf, setAsOf] = useState<{ D?: string; W?: string; M?: string }>({})
  const [stale, setStale] = useState(false)

  const [search, setSearch] = useState('')
  const [narrowOn, setNarrowOn] = useState<'any' | TF | 'multi'>('any')
  const [pos, setPos] = useState<'all' | 'ABOVE_CPR' | 'BELOW_CPR' | 'INSIDE_CPR'>('all')
  const [kind, setKind] = useState<'all' | 'stocks' | 'index'>('all')
  const [moreOpen, setMoreOpen] = useState(false)
  const [trend, setTrend] = useState<'all' | 'ASCENDING' | 'DESCENDING' | 'SIDEWAYS'>('all')
  const [virginOnly, setVirginOnly] = useState(false)
  const [oiOnly, setOiOnly] = useState(false)
  const [build, setBuild] = useState<'all' | 'LONG_BUILDUP' | 'SHORT_BUILDUP'>('all')
  const [futDate, setFutDate] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<'squeeze' | TF>('squeeze')
  const [view, setView] = useState<'list' | 'map'>('list')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [d, w, m, p] = await Promise.all([
        fetch(`${API}/cpr-scanner`).then(r => r.json()).catch(() => null),
        fetch(`${API}/cpr-scanner-timeframe?timeframe=weekly`).then(r => r.json()).catch(() => null),
        fetch(`${API}/cpr-scanner-timeframe?timeframe=monthly`).then(r => r.json()).catch(() => null),
        fetch(`${API}/oi-pulse`).then(r => r.json()).catch(() => null),
      ])
      const map: Record<string, Row> = {}
      const add = (k: TF, list: any[] | undefined) => {
        for (const x of list || []) {
          const s = x.symbol
          if (!map[s]) {
            map[s] = { symbol: s, is_index: !!x.is_index, cmp: x.cmp, tf: {}, is_virgin: false, confluence: false, best_signal: null }
          }
          map[s].tf[k] = toTF(x)
          if (k === 'D') {
            map[s].cmp = x.cmp
            map[s].is_virgin = !!x.is_virgin
            map[s].confluence = !!x.confluence
            map[s].best_signal = x.best_signal || null
          }
        }
      }
      add('D', d?.data); add('W', w?.data); add('M', m?.data)
      let basis: 'near' | 'combined' = 'combined' // same choice as "OI basis" on Pulse
      try { if (localStorage.getItem('gn_oi_basis') === 'near') basis = 'near' } catch {}
      for (const x of p?.items || []) if (map[x.symbol]) map[x.symbol].fut = futBuildup(x, basis)
      setFutDate(p?.active_date || null)
      setRows(Object.values(map))
      setAsOf({ D: d?.trade_date, W: w?.trade_date, M: m?.trade_date })
      setStale(!!d?.is_stale)
    } catch (e) { console.error(e) }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const id = setInterval(load, 5 * 60 * 1000)
    return () => clearInterval(id)
  }, [load])

  const counts = useMemo(() => ({
    D: rows.filter(r => isNarrow(r.tf.D)).length,
    W: rows.filter(r => isNarrow(r.tf.W)).length,
    M: rows.filter(r => isNarrow(r.tf.M)).length,
    multi: rows.filter(r => narrowTFs(r).length >= 2).length,
    total: rows.length,
  }), [rows])

  const shown = useMemo(() => {
    const q = search.trim().toUpperCase()
    const f = rows
      .filter(r => !q || r.symbol.includes(q))
      .filter(r => narrowOn === 'any' ? true : narrowOn === 'multi' ? narrowTFs(r).length >= 2 : isNarrow(r.tf[narrowOn]))
      .filter(r => pos === 'all' || r.tf.D?.cpr_position === pos)
      .filter(r => kind === 'all' || (kind === 'index' ? r.is_index : !r.is_index))
      .filter(r => trend === 'all' || r.tf.D?.cpr_trend === trend)
      .filter(r => !virginOnly || r.is_virgin)
      .filter(r => !oiOnly || !!r.best_signal)
      .filter(r => build === 'all' || r.fut?.signal === build)
    const w = (r: Row, k: TF) => r.tf[k]?.width_pct ?? 999
    f.sort((a, b) => {
      if (sortBy !== 'squeeze') return w(a, sortBy) - w(b, sortBy)
      const d = narrowTFs(b).length - narrowTFs(a).length
      return d !== 0 ? d : minNarrowWidth(a) - minNarrowWidth(b)
    })
    return f
  }, [rows, search, narrowOn, pos, kind, trend, virginOnly, oiOnly, build, sortBy])

  const pill = (on: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${on ? 'bg-white text-gray-900 border-white' : 'bg-gray-900/40 text-gray-400 border-gray-800 hover:text-white'}`

  const Cell = ({ t, cmp, k }: { t?: TFRow; cmp: number; k: TF }) => {
    if (!t) return <span className="text-xs text-gray-700">—</span>
    const arrow = t.cpr_position === 'ABOVE_CPR' ? '↑' : t.cpr_position === 'BELOW_CPR' ? '↓' : '⟷'
    const arrowCls = t.cpr_position === 'ABOVE_CPR' ? 'text-emerald-400' : t.cpr_position === 'BELOW_CPR' ? 'text-red-400' : 'text-amber-400'
    return (
      <div>
        <div className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-bold ${WIDTH_STYLES[t.width_color] || WIDTH_STYLES.GRAY}`}>
          {t.width_emoji} {t.width_pct}%
        </div>
        <p className="text-[10px] mt-1 text-gray-500">
          <span className={arrowCls}>{arrow}</span> {t.width_label}
        </p>
        {(() => {
          // Strip: CPR band in the middle, dot = where price is now. Fixed window per timeframe
          // (Daily ±2%, Weekly ±4%, Monthly ±8% of price) so strips are comparable across rows.
          const half = (k === 'D' ? 0.02 : k === 'W' ? 0.04 : 0.08) * (cmp || 1)
          const mid = (t.tc + t.bc) / 2
          const dot = Math.max(3, Math.min(97, 50 + ((cmp - mid) / half) * 50))
          const bandW = Math.max(1.5, ((t.tc - t.bc) / (2 * half)) * 100)
          const dotCls = t.cpr_position === 'ABOVE_CPR' ? 'bg-emerald-400' : t.cpr_position === 'BELOW_CPR' ? 'bg-red-400' : 'bg-amber-400'
          return (
            <div className="relative h-1.5 w-24 mt-1.5 rounded-full bg-gray-800" title={`Price vs ${TF_NAME[k].toLowerCase()} CPR (window ±${k === 'D' ? 2 : k === 'W' ? 4 : 8}% of price)`}>
              <div className="absolute top-0 h-full bg-gray-400/70 rounded-sm" style={{ left: `${50 - bandW / 2}%`, width: `${bandW}%` }} />
              <div className={`absolute -top-[2px] w-2 h-2.5 rounded-full ${dotCls}`} style={{ left: `calc(${dot}% - 4px)` }} />
            </div>
          )
        })()}
      </div>
    )
  }

  const SortTh = ({ k, label }: { k: TF; label: string }) => (
    <th className="px-3 py-3 text-left">
      <button onClick={() => setSortBy(sortBy === k ? 'squeeze' : k)}
        className={`text-xs font-semibold ${sortBy === k ? 'text-white' : 'text-gray-500 hover:text-gray-300'}`}
        title="Click to sort by narrowest first">
        {label} {sortBy === k ? '▲' : ''}
      </button>
    </th>
  )

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/signals/cpr" />
      <div className="max-w-7xl mx-auto px-6 py-8">

        <div className="flex items-end justify-between mb-5 flex-wrap gap-3">
          <div>
            <h1 className="text-3xl font-black tracking-tight mb-1">📐 CPR Scanner</h1>
            <p className="text-gray-500 text-sm">Daily, Weekly and Monthly CPR side by side, most compressed first. Narrow CPR = a tight range, so a bigger move is more likely than usual (direction not implied).</p>
          </div>
          <div className="flex items-center gap-2">
            {asOf.D && (
              <div className={`text-xs border rounded-lg px-3 py-2 ${stale ? 'bg-amber-950/40 border-amber-700 text-amber-300' : 'bg-gray-900 border-gray-700 text-gray-400'}`}>
                Data as of {asOf.D}{stale ? ' · ⚠️ stale' : ''}
              </div>
            )}
            <button onClick={load} disabled={loading}
              className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-sm font-medium text-white rounded-lg border border-gray-700 disabled:opacity-50">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />Refresh
            </button>
          </div>
        </div>

        {/* Summary: tap a box to filter */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
          {([
            ['any', 'All symbols', counts.total, 'text-white'],
            ['D', 'Narrow · Daily', counts.D, 'text-amber-400'],
            ['W', 'Narrow · Weekly', counts.W, 'text-amber-400'],
            ['M', 'Narrow · Monthly', counts.M, 'text-amber-400'],
            ['multi', 'Narrow on 2+', counts.multi, 'text-orange-400'],
          ] as const).map(([k, label, n, cls]) => (
            <button key={k} onClick={() => setNarrowOn(k as any)}
              className={`text-left border rounded-xl p-4 transition-all ${narrowOn === k ? 'bg-gray-800/70 border-gray-500' : 'bg-gray-900/30 border-gray-800 hover:border-gray-600'}`}>
              <p className="text-xs text-gray-500 mb-1">{label}</p>
              <p className={`text-2xl font-black ${cls}`}>{n}</p>
            </button>
          ))}
        </div>

        {/* Main filters */}
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search symbol (e.g. BHEL)"
            className="bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-600 w-56 focus:outline-none focus:border-gray-500" />
          <div className="w-px h-5 bg-gray-800 mx-1" />
          {(['all', 'ABOVE_CPR', 'BELOW_CPR', 'INSIDE_CPR'] as const).map(f => (
            <button key={f} onClick={() => setPos(f)} className={pill(pos === f)}>
              {f === 'all' ? 'Any daily position' : f === 'ABOVE_CPR' ? '↑ Above daily CPR' : f === 'BELOW_CPR' ? '↓ Below daily CPR' : '⟷ Inside daily CPR'}
            </button>
          ))}
          <div className="w-px h-5 bg-gray-800 mx-1" />
          {(['all', 'stocks', 'index'] as const).map(f => (
            <button key={f} onClick={() => setKind(f)} className={`${pill(kind === f)} capitalize`}>{f === 'all' ? 'Stocks + Index' : f}</button>
          ))}
          <div className="w-px h-5 bg-gray-800 mx-1" />
          {(['LONG_BUILDUP', 'SHORT_BUILDUP'] as const).map(b => (
            <button key={b} onClick={() => setBuild(v => (v === b ? 'all' : b))} className={pill(build === b)} title="Futures buildup, the same reading as on Pulse">
              {b === 'LONG_BUILDUP' ? '🟢 Long Buildup' : '🔴 Short Buildup'}
            </button>
          ))}
          <button onClick={() => setMoreOpen(v => !v)} className="text-xs text-gray-500 hover:text-gray-300 ml-1">
            {moreOpen ? '▾' : '▸'} More filters
          </button>
        </div>
        <ExpiryWeekNote shownDate={futDate} className="mb-3" />
        {moreOpen && (
          <div className="flex items-center gap-2 mb-3 flex-wrap bg-gray-900/30 border border-gray-800 rounded-xl p-3">
            {(['all', 'ASCENDING', 'DESCENDING', 'SIDEWAYS'] as const).map(f => (
              <button key={f} onClick={() => setTrend(f)} className={pill(trend === f)}>
                {f === 'all' ? 'Any daily trend' : f === 'ASCENDING' ? '↑ Ascending' : f === 'DESCENDING' ? '↓ Descending' : '→ Sideways'}
              </button>
            ))}
            <div className="w-px h-5 bg-gray-800 mx-1" />
            <button onClick={() => setVirginOnly(v => !v)} className={pill(virginOnly)}>🔵 Virgin daily CPR</button>
            <button onClick={() => setOiOnly(v => !v)} className={pill(oiOnly)} title="Unusual activity at one option strike, not futures buildup">With an option-strike OI signal</button>
          </div>
        )}

        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="flex items-center bg-gray-900 border border-gray-700 rounded-lg overflow-hidden">
            {(['list', 'map'] as const).map(v => (
              <button key={v} onClick={() => setView(v)}
                className={`px-3 py-1.5 text-xs font-bold ${view === v ? 'bg-white text-gray-900' : 'text-gray-400 hover:text-white'}`}>
                {v === 'list' ? '☰ List' : '🫧 Squeeze map'}
              </button>
            ))}
          </div>
        </div>
        <p className="text-xs text-gray-600 mb-3">
          {shown.length} symbols · {sortBy === 'squeeze' ? 'Narrow on most timeframes first, then narrowest' : `Narrowest ${TF_NAME[sortBy].toLowerCase()} CPR first`}
        </p>


        {view === 'map' && shown.length > 0 && (() => {
          const LANES: [string, string][] = [
            ['DWM', 'Narrow on all 3 (Daily + Weekly + Monthly)'],
            ['WM', 'Weekly + Monthly'], ['DW', 'Daily + Weekly'], ['DM', 'Daily + Monthly'],
            ['W', 'Weekly only'], ['M', 'Monthly only'], ['D', 'Daily only'],
          ]
          const groups: Record<string, Row[]> = {}
          for (const r of shown) {
            const key = narrowTFs(r).join('')
            if (key) (groups[key] ||= []).push(r)
          }
          // strongest first inside each lane: extremely narrow, then narrowest
          const strength = (r: Row) => (narrowTFs(r).some(k => r.tf[k]!.width_priority === 1) ? 0 : 1) * 1000 + minNarrowWidth(r)
          for (const k of Object.keys(groups)) groups[k].sort((a, b) => strength(a) - strength(b))
          const chip = (r: Row) => {
            const n = narrowTFs(r)
            const ref = r.tf[n[n.length - 1]]!
            const tone = ref.cpr_position === 'ABOVE_CPR' ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
              : ref.cpr_position === 'BELOW_CPR' ? 'bg-red-950/70 border-red-700 text-red-300'
              : 'bg-amber-950/60 border-amber-700 text-amber-300'
            const extreme = n.some(k => r.tf[k]!.width_priority === 1)
            const arrow = ref.cpr_position === 'ABOVE_CPR' ? '↑' : ref.cpr_position === 'BELOW_CPR' ? '↓' : '⟷'
            return (
              <button key={r.symbol} onClick={() => router.push(`/stock/${r.symbol}`)}
                title={`${r.symbol} · ${readNote(r)}`}
                className={`border rounded-full pl-3 pr-2.5 py-1 text-xs font-bold hover:brightness-125 inline-flex items-center gap-1.5 ${tone} ${extreme ? 'shadow-[0_0_12px_rgba(239,68,68,0.55)] border-red-500' : ''}`}>
                {r.symbol} <span className="opacity-80">{arrow}</span>
                <span className="inline-flex gap-[3px] ml-0.5" title="Narrow on: Daily, Weekly, Monthly">
                  {(['D', 'W', 'M'] as TF[]).map(k => (
                    <span key={k} className={`w-1.5 h-1.5 rounded-full ${isNarrow(r.tf[k]) ? 'bg-current' : 'border border-current opacity-40'}`} />
                  ))}
                </span>
              </button>
            )
          }
          const any = LANES.some(([k]) => groups[k]?.length)
          return (
            <div className="space-y-3">
              {LANES.filter(([k]) => groups[k]?.length).map(([k, label]) => (
                <div key={k} className="bg-gray-900/30 border border-gray-800 rounded-xl p-4">
                  <p className="text-xs font-semibold text-gray-400 mb-2">{label} <span className="text-gray-600">· {groups[k].length}</span></p>
                  <div className="flex flex-wrap gap-2">{groups[k].map(chip)}</div>
                </div>
              ))}
              {!any && <p className="text-xs text-gray-600">No narrow CPR among the symbols shown.</p>}
              <p className="text-[11px] text-gray-600">
                Chip colour = where price sits versus the longest narrow CPR: <span className="text-emerald-400">green ↑ above</span> · <span className="text-red-400">red ↓ below</span> · <span className="text-amber-400">amber ⟷ inside</span>. Red glow = extremely narrow (listed first). Dots D·W·M = which timeframes are narrow. Tap a chip to open the stock.
              </p>
            </div>
          )
        })()}

        {view === 'map' ? null : loading && rows.length === 0 ? (
          <div className="space-y-2">{[1, 2, 3, 4, 5, 6].map(i => <div key={i} className="h-14 bg-gray-900/30 border border-gray-800 rounded-xl animate-pulse" />)}</div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 border border-gray-800/50 rounded-2xl">
            <div className="text-4xl mb-3">📐</div>
            <p className="text-gray-500">No symbols match these filters</p>
          </div>
        ) : (
          <div className="rounded-2xl border border-gray-800 overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead>
                <tr className="bg-gray-900/60 border-b border-gray-800">
                  <th className="text-xs font-semibold text-gray-500 px-4 py-3 text-left pl-5">Symbol</th>
                  <SortTh k="D" label="Daily CPR" />
                  <SortTh k="W" label="Weekly CPR" />
                  <SortTh k="M" label="Monthly CPR" />
                  <th className="text-xs font-semibold text-gray-500 px-3 py-3 text-left">Read</th>
                  <th className="text-xs font-semibold text-gray-500 px-3 py-3 text-left">OI signal<span className="block text-[10px] font-normal text-gray-600">futures · option strike</span></th>
                  <th className="text-xs font-semibold text-gray-500 px-3 py-3 text-center pr-5"> </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => {
                  const n = narrowTFs(r).length
                  return (
                    <tr key={r.symbol} className={`border-b border-gray-800/50 hover:bg-gray-800/20 ${n >= 2 ? 'bg-amber-950/5' : i % 2 ? 'bg-gray-900/10' : ''}`}>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-black text-white">{r.symbol}</span>
                          {r.is_index && <span className="text-[10px] px-1 py-0.5 bg-cyan-950 text-cyan-400 border border-cyan-800/50 rounded">IDX</span>}
                          {n >= 2 && <span className="text-[10px] px-1.5 py-0.5 bg-orange-950 text-orange-400 border border-orange-800/50 rounded-md font-bold">{n}× narrow</span>}
                          {r.is_virgin && <span className="text-[10px] px-1.5 py-0.5 bg-cyan-950/60 text-cyan-400 border border-cyan-800/50 rounded-md">🔵V</span>}
                        </div>
                        <p className="text-xs text-amber-400 font-bold mt-0.5">₹{r.cmp?.toLocaleString()}</p>
                      </td>
                      <td className="px-3 py-3"><Cell t={r.tf.D} cmp={r.cmp} k="D" /></td>
                      <td className="px-3 py-3"><Cell t={r.tf.W} cmp={r.cmp} k="W" /></td>
                      <td className="px-3 py-3"><Cell t={r.tf.M} cmp={r.cmp} k="M" /></td>
                      <td className="px-3 py-3 text-[11px] text-gray-400 max-w-[220px]">{readNote(r) || <span className="text-gray-700">—</span>}</td>
                      <td className="px-3 py-3">
                        {r.fut && (
                          <p className={`text-xs font-bold whitespace-nowrap ${r.best_signal ? 'mb-1' : ''} ${r.fut.signal === 'LONG_BUILDUP' ? 'text-emerald-400' : 'text-red-400'}`}>
                            {r.fut.signal === 'LONG_BUILDUP' ? '🟢 Long Buildup' : '🔴 Short Buildup'} <span className="font-normal text-gray-500">fut OI {r.fut.oi > 0 ? '+' : ''}{r.fut.oi.toFixed(1)}%</span>
                          </p>
                        )}
                        {r.best_signal ? (
                          <div className="text-xs">
                            <span>{SIGNAL_ICONS[r.best_signal.signal_type] || '👁️'} </span>
                            <span className={`font-bold ${r.best_signal.bias === 'BULLISH' ? 'text-emerald-400' : r.best_signal.bias === 'BEARISH' ? 'text-red-400' : 'text-gray-400'}`}>
                              {r.best_signal.signal_type.replace(/_/g, ' ')}
                            </span>
                            <p className="text-[10px] text-gray-500 mt-0.5">{r.best_signal.strike.toLocaleString()} {r.best_signal.option_type}</p>
                          </div>
                        ) : r.fut ? null : <span className="text-xs text-gray-700">—</span>}
                      </td>
                      <td className="px-3 py-3 text-center pr-5">
                        <button onClick={() => router.push(`/stock/${r.symbol}`)}
                          className="flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 border border-cyan-800/40 px-2 py-1 rounded-lg mx-auto">
                          <ExternalLink size={10} />Open
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-6 bg-gray-900/20 border border-gray-800/40 rounded-xl p-4">
          <p className="text-xs text-gray-600 leading-relaxed">
            <span className="text-gray-400 font-semibold">How to read: </span>
            🔴 extremely narrow · 🟡 narrow · ⚪ normal · 🔵 wide (width as % of price) ·
            ↑ price above that CPR, ↓ below, ⟷ inside ·
            <span className="text-orange-400"> N× narrow</span> = narrow on more than one timeframe ·
            Informational only · Not investment advice
          </p>
        </div>
      </div>
    </div>
  )
}
