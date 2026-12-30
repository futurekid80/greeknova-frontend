'use client'
import { useEffect, useState, useCallback } from 'react'
import Navbar from '@/components/Navbar'
import ExpiryWeekNote from '@/components/ExpiryWeekNote'
import { supabase } from '@/lib/supabase'
import { RefreshCw, Download } from 'lucide-react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, ReferenceLine, PieChart, Pie
} from 'recharts'

const API = 'https://api.greeknova.com'
const ADMIN_EMAIL = 'megha.jethmalani@gmail.com'

interface RolloverSymbol {
  symbol: string
  curr_oi: number; next_oi: number
  rollover_pct: number; prev_rollover_pct: number | null
  vs_prev: number | null
  roll_signal: string; roll_label: string; roll_color: string
  speed_label: string | null
  price: number; price_chg_pct: number | null; fut_signal: string
}

interface RolloverData {
  last_report?: { expiry: string; label: string; filename: string } | null
  curr_expiry: string; next_expiry: string; prev_bench_date: string
  dte: number
  market_rollover_pct: number; prev_market_rollover: number | null
  vs_prev_market: number | null
  total_curr_oi: number; total_next_oi: number
  signal_counts: Record<string, number>
  top_rollers: RolloverSymbol[]
  symbols: RolloverSymbol[]
  total_symbols: number
  vs_date?: string | null; data_date?: string; is_final?: boolean
}

function fmtOI(n: number) {
  const abs = Math.abs(n)
  if (abs >= 10000000) return `${(n/10000000).toFixed(2)}Cr`
  if (abs >= 100000) return `${(n/100000).toFixed(1)}L`
  return n.toLocaleString()
}
function fmtChg(v: number | null) {
  return v === null || v === undefined ? '–' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
}
function chgColor(v: number | null) {
  return v === null || v === undefined ? 'text-gray-600' : v >= 0 ? 'text-emerald-400' : 'text-red-400'
}
function fmtDate(d: string) {
  return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

const SIGNAL_META: Record<string, { color: string; bg: string; border: string; icon: string }> = {
  BULLISH_ROLL: { color: 'text-emerald-400', bg: 'bg-emerald-950/30', border: 'border-emerald-800/40', icon: '🐂' },
  BEARISH_ROLL: { color: 'text-red-400',     bg: 'bg-red-950/30',     border: 'border-red-800/40',     icon: '🐻' },
  ROLLING:      { color: 'text-amber-400',   bg: 'bg-amber-950/30',   border: 'border-amber-800/40',   icon: '🔄' },
  SQUARING:     { color: 'text-gray-400',    bg: 'bg-gray-900/30',    border: 'border-gray-700/40',    icon: '❌' },
  NO_DATA:      { color: 'text-gray-500',    bg: 'bg-gray-900/30',    border: 'border-gray-700/40',    icon: '–' },
  EARLY:        { color: 'text-blue-400',    bg: 'bg-blue-950/30',    border: 'border-blue-800/40',    icon: '⏳' },
}

function RolloverRow({ s, rank }: { s: RolloverSymbol; rank: number }) {
  const meta = SIGNAL_META[s.roll_signal] || SIGNAL_META['ROLLING']
  const barW = Math.min(s.rollover_pct / 60 * 100, 100)
  const prevBarW = s.prev_rollover_pct ? Math.min(s.prev_rollover_pct / 60 * 100, 100) : 0

  return (
    <tr className="border-b border-gray-800/50 hover:bg-gray-800/20 transition-colors">
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-600 w-5">{rank}</span>
          <span className="text-sm font-black text-white">{s.symbol}</span>
        </div>
        <p className="text-xs text-gray-600 ml-7">₹{s.price.toLocaleString()}</p>
      </td>
      <td className="px-4 py-3">
        <div className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-lg border ${meta.color} ${meta.bg} ${meta.border}`}>
          {meta.icon} {s.roll_label}
        </div>
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <div className="w-20 h-1.5 bg-gray-800 rounded-full overflow-hidden">
              <div className="h-full bg-blue-500 rounded-full" style={{ width: `${barW}%` }} />
            </div>
            <span className="text-sm font-black text-white">{s.rollover_pct}%</span>
          </div>
          {s.prev_rollover_pct !== null && (
            <div className="flex items-center gap-2">
              <div className="w-20 h-1 bg-gray-800 rounded-full overflow-hidden">
                <div className="h-full bg-gray-600 rounded-full" style={{ width: `${prevBarW}%` }} />
              </div>
              <span className="text-xs text-gray-600">{s.prev_rollover_pct}% last</span>
            </div>
          )}
        </div>
      </td>
      <td className="px-4 py-3 text-right">
        {s.vs_prev !== null ? (
          <span className={`text-sm font-bold ${s.vs_prev >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {s.vs_prev >= 0 ? '+' : ''}{s.vs_prev}%
          </span>
        ) : <span className="text-gray-600 text-xs">—</span>}
      </td>
      <td className="px-4 py-3 text-right">
        <span className="text-xs text-gray-500">{fmtOI(s.curr_oi)}</span>
      </td>
      <td className="px-4 py-3 text-right">
        <span className="text-xs text-blue-400">{fmtOI(s.next_oi)}</span>
      </td>
      <td className="px-4 py-3 text-right">
        <span className={`text-sm font-semibold ${chgColor(s.price_chg_pct)}`}>{fmtChg(s.price_chg_pct)}</span>
      </td>
      <td className="px-4 py-3 text-right">
        {s.speed_label && (
          <span className={`text-[10px] px-2 py-0.5 rounded-full border ${
            s.speed_label.includes('Faster') ? 'text-emerald-400 border-emerald-800/50 bg-emerald-950/30' :
            s.speed_label.includes('Slower') ? 'text-red-400 border-red-800/50 bg-red-950/30' :
            'text-gray-400 border-gray-700 bg-gray-900/30'
          }`}>
            {s.speed_label.includes('Faster') ? '⚡ Faster' : s.speed_label.includes('Slower') ? '🐢 Slower' : '≈ Similar'}
          </span>
        )}
      </td>
    </tr>
  )
}

const INDEX_SYMS = ['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX','BANKEX','NIFTYNXT50']

const FUT_LABEL: Record<string, string> = {
  LONG_BUILDUP: 'Long Buildup', SHORT_BUILDUP: 'Short Buildup',
  SHORT_COVERING: 'Short Covering', LONG_UNWINDING: 'Long Unwinding',
}

function MiniList({ title, sub, rows, accent }: {
  title: string; sub: string; accent: string; rows: RolloverSymbol[]
}) {
  return (
    <div className="bg-gray-900/40 border border-gray-800 rounded-2xl overflow-hidden min-w-0">
      <div className={`px-4 py-3 border-b border-gray-800 ${accent}`}>
        <p className="text-sm font-black text-white">{title}</p>
        <p className="text-[11px] text-gray-400">{sub}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-gray-500 border-b border-gray-800/60">
              <th className="px-3 py-2 text-left font-semibold">Symbol</th>
              <th className="px-3 py-2 text-right font-semibold">Price chg</th>
              <th className="px-3 py-2 text-right font-semibold">Rollover</th>
              <th className="px-3 py-2 text-right font-semibold">vs last</th>
              <th className="px-3 py-2 text-left font-semibold">Futures</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-gray-600">Nothing to show</td></tr>
            )}
            {rows.map(r => (
              <tr key={r.symbol} className="border-b border-gray-800/40">
                <td className="px-3 py-2 font-bold text-white">{r.symbol}</td>
                <td className={`px-3 py-2 text-right font-semibold ${chgColor(r.price_chg_pct)}`}>{fmtChg(r.price_chg_pct)}</td>
                <td className="px-3 py-2 text-right text-gray-200">{r.rollover_pct.toFixed(1)}%</td>
                <td className={`px-3 py-2 text-right font-semibold ${(r.vs_prev ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {r.vs_prev === null ? '–' : `${r.vs_prev >= 0 ? '+' : ''}${r.vs_prev.toFixed(1)}`}
                </td>
                <td className="px-3 py-2 text-gray-400">{FUT_LABEL[r.fut_signal] || 'No OI signal'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function RolloverSummary({ data }: { data: RolloverData }) {
  const asOf = data.vs_date && !data.is_final ? `vs last series, as of ${fmtDate(data.vs_date)} close (stocks)` : 'vs last series (stocks)'
  const all = data.symbols
  const stocks = all.filter(s => !INDEX_SYMS.includes(s.symbol))
  const indices = all.filter(s => INDEX_SYMS.includes(s.symbol))
  const sc = data.signal_counts
  const bull = sc['BULLISH_ROLL'] || 0
  const bear = sc['BEARISH_ROLL'] || 0
  const flat = sc['ROLLING'] || 0
  const other = (sc['SQUARING'] || 0) + (sc['EARLY'] || 0) + (sc['NO_DATA'] || 0)
  const breadth = bear > 0 ? (bull / bear).toFixed(2) : '–'
  const high = all.filter(s => s.rollover_pct >= 90).length
  const highPct = all.length ? (high / all.length * 100).toFixed(1) : '0'
  const avgPace = all.length ? (all.reduce((a, s) => a + s.rollover_pct, 0) / all.length).toFixed(1) : '0'

  const donut = [
    { name: 'Bullish Roll', value: bull, fill: '#10b981' },
    { name: 'Bearish Roll', value: bear, fill: '#ef4444' },
    { name: 'Flat Roll',    value: flat, fill: '#f59e0b' },
    { name: 'Other',        value: other, fill: '#6b7280' },
  ].filter(d => d.value > 0)

  const sigCounts: Record<string, number> = {}
  all.forEach(s => { if (FUT_LABEL[s.fut_signal]) sigCounts[s.fut_signal] = (sigCounts[s.fut_signal] || 0) + 1 })
  const neutralCount = all.filter(s => !FUT_LABEL[s.fut_signal]).length
  const sigData = Object.keys(FUT_LABEL).map(k => ({
    name: FUT_LABEL[k], count: sigCounts[k] || 0,
    fill: k === 'LONG_BUILDUP' || k === 'SHORT_COVERING' ? '#10b981' : '#ef4444',
  }))

  const withPrev = stocks.filter(s => s.vs_prev !== null)
  const accel = [...withPrev].sort((a, b) => (b.vs_prev as number) - (a.vs_prev as number)).slice(0, 5)
  const contr = [...withPrev].sort((a, b) => (a.vs_prev as number) - (b.vs_prev as number)).slice(0, 5)
  const bullLead = stocks.filter(s => s.fut_signal === 'LONG_BUILDUP' || s.fut_signal === 'SHORT_COVERING')
    .sort((a, b) => (b.price_chg_pct ?? -999) - (a.price_chg_pct ?? -999)).slice(0, 5)
  const shortSurge = stocks.filter(s => s.fut_signal === 'SHORT_BUILDUP' && s.vs_prev !== null)
    .sort((a, b) => (b.vs_prev as number) - (a.vs_prev as number)).slice(0, 5)

  return (
    <div className="mb-8 space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
          <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Bull / Bear Breadth</p>
          <p className={`text-3xl font-black ${bull >= bear ? 'text-emerald-400' : 'text-red-400'}`}>{breadth}x</p>
          <p className="text-xs text-gray-600 mt-1">{bull} bullish vs {bear} bearish rolls</p>
        </div>
        <div className="bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
          <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Rolled 90% or more</p>
          <p className="text-3xl font-black text-white">{highPct}%</p>
          <p className="text-xs text-gray-600 mt-1">{high} of {all.length} symbols</p>
        </div>
        <div className="bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
          <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Average Stock Pace</p>
          <p className="text-3xl font-black text-white">{avgPace}%</p>
          <p className="text-xs text-gray-600 mt-1">simple average across symbols</p>
        </div>
        <div className="bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
          <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Flat Rolls</p>
          <p className="text-3xl font-black text-amber-400">{flat}</p>
          <p className="text-xs text-gray-600 mt-1">rolled, price flat</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-gray-900/40 border border-gray-800 rounded-2xl p-5 min-w-0">
          <p className="text-sm font-black text-white">Rollover Direction</p>
          <p className="text-[11px] text-gray-500 mb-2">How many symbols rolled with rising, falling or flat price</p>
          <div className="flex items-center gap-4 flex-wrap">
            <div style={{ width: 170, height: 170 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={donut} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} stroke="#07070e" strokeWidth={2} />
                  <Tooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 8, fontSize: 11, color: '#fff' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1.5 text-xs">
              {donut.map(d => (
                <p key={d.name} className="flex items-center gap-2 text-gray-300">
                  <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: d.fill }} />
                  {d.name} <span className="text-gray-500">{d.value}</span>
                </p>
              ))}
            </div>
          </div>
        </div>
        <div className="bg-gray-900/40 border border-gray-800 rounded-2xl p-5 min-w-0">
          <p className="text-sm font-black text-white">Futures Positioning</p>
          <p className="text-[11px] text-gray-500 mb-2">Symbols by buildup or unwinding · {neutralCount} neutral not shown</p>
          <ResponsiveContainer width="100%" height={170}>
            <BarChart data={sigData} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
              <XAxis dataKey="name" tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false} interval={0} />
              <YAxis tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 8, fontSize: 11, color: '#fff' }} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                {sigData.map((d, i) => <Cell key={i} fill={d.fill} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <MiniList title="⚡ Rollover Accelerating" sub={`Biggest rise in rollover ${asOf}`} accent="bg-blue-950/50" rows={accel} />
        <MiniList title="🔻 Rollover Slowing" sub={`Biggest fall in rollover ${asOf}`} accent="bg-slate-800/60" rows={contr} />
        <MiniList title="🐂 Bullish Roll, OI Confirmed" sub="Long buildup or short covering with the biggest price gains (stocks)" accent="bg-emerald-950/50" rows={bullLead} />
        <MiniList title="🐻 Short Buildup Rolls" sub="Short buildup with the biggest rise in rollover (stocks)" accent="bg-red-950/50" rows={shortSurge} />
      </div>

      {indices.length > 0 && (
        <div className="bg-gray-900/40 border border-gray-800 rounded-2xl p-4">
          <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Index futures (shown separately, not ranked above)</p>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
            {indices.map(i => (
              <span key={i.symbol} className="text-gray-300">
                <span className="font-bold text-white">{i.symbol}</span> {i.rollover_pct.toFixed(1)}%
                {i.vs_prev !== null && (
                  <span className={i.vs_prev >= 0 ? 'text-emerald-400' : 'text-red-400'}> ({i.vs_prev >= 0 ? '+' : ''}{i.vs_prev.toFixed(1)})</span>
                )}
              </span>
            ))}
          </div>
        </div>
      )}
      <p className="text-[11px] text-gray-600">
        Market rollover above is weighted by open interest; Average Stock Pace is a simple average, so the two differ.
        Educational data only, not investment advice. GreekNova is not SEBI registered.
      </p>
    </div>
  )
}

export default function RolloverPage() {
  const [data, setData] = useState<RolloverData | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string>('all')
  const [sortCol, setSortCol] = useState<string>('rollover_pct')
  const [sortDir, setSortDir] = useState<1|-1>(-1)
  // Summary section is admin-only until approved for members
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setIsAdmin(session?.user?.email === ADMIN_EMAIL))
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => setIsAdmin(session?.user?.email === ADMIN_EMAIL))
    return () => listener.subscription.unsubscribe()
  }, [])

  // Excel of the last finished expiry, made on the server (the page itself has moved on to the new series by then)
  const [reportState, setReportState] = useState<'idle' | 'busy' | 'failed'>('idle')
  async function downloadReport() {
    if (!data?.last_report || reportState === 'busy') return
    setReportState('busy')
    try {
      const res = await fetch(`${API}/rollover/report`)
      if (!res.ok) throw new Error(String(res.status))
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = data.last_report.filename
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      setReportState('idle')
    } catch (e) {
      console.error(e)
      setReportState('failed')
    }
  }

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`${API}/rollover`)
      const json = await res.json()
      setData(json)
    } catch (e) { console.error(e) }
    setLoading(false)
  }, [])

  useEffect(() => { fetchData() }, [fetchData])

  if (loading) return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/rollover" />
      <div className="max-w-7xl mx-auto px-6 py-10 space-y-4">
        {[1,2,3].map(i => <div key={i} className="h-32 bg-gray-900/40 rounded-2xl animate-pulse" />)}
      </div>
    </div>
  )

  if (!data) return (
    <div className="min-h-screen bg-[#07070e] text-white flex items-center justify-center">
      <p className="text-red-400">Failed to load rollover data</p>
    </div>
  )

  const sc = data.signal_counts
  const bullish = (sc['BULLISH_ROLL'] || 0)
  const bearish = (sc['BEARISH_ROLL'] || 0)
  const rolling = (sc['ROLLING'] || 0)
  const squaring = (sc['SQUARING'] || 0) + (sc['EARLY'] || 0)

  const biasLabel = bearish > bullish * 2 ? '🔴 Bearish Rollover' : bullish > bearish ? '🟢 Bullish Rollover' : '🟡 Mixed'
  const biasColor = bearish > bullish * 2 ? 'text-red-400' : bullish > bearish ? 'text-emerald-400' : 'text-amber-400'

  // Chart data — top 15 by rollover %
  const chartData = data.top_rollers.slice(0, 15).map(s => ({
    name: s.symbol,
    current: s.rollover_pct,
    last: s.prev_rollover_pct ?? 0,
    signal: s.roll_signal,
  }))

  // Filter + sort symbols
  const filtered = data.symbols
    .filter(s => {
      if (filter === 'all') return true
      if (filter === 'SQUARING') return s.roll_signal === 'SQUARING' || s.roll_signal === 'EARLY'
      return s.roll_signal === filter
    })
    .sort((a, b) => {
      const av = sortCol === 'rollover_pct' ? a.rollover_pct :
                 sortCol === 'vs_prev' ? (a.vs_prev ?? -999) :
                 sortCol === 'price_chg_pct' ? (a.price_chg_pct ?? -999) : a.rollover_pct
      const bv = sortCol === 'rollover_pct' ? b.rollover_pct :
                 sortCol === 'vs_prev' ? (b.vs_prev ?? -999) :
                 sortCol === 'price_chg_pct' ? (b.price_chg_pct ?? -999) : b.rollover_pct
      return (bv - av) * sortDir
    })

  function downloadCSV() {
    if (!data) return
    const head = ['Symbol','Current series OI','Next series OI','Rollover %','Last series rollover %','Change vs last series (pts)','Roll signal','Price','Price change %','Futures signal']
    const esc = (v: string | number | null) => {
      const t = v === null || v === undefined ? '' : String(v)
      return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
    }
    const rows = data.symbols.map(s => [
      s.symbol, s.curr_oi, s.next_oi, s.rollover_pct, s.prev_rollover_pct, s.vs_prev,
      s.roll_label, s.price, s.price_chg_pct, FUT_LABEL[s.fut_signal] || 'No OI signal',
    ])
    const meta = [
      `GreekNova Rollover Tracker - ${data.curr_expiry} to ${data.next_expiry} series`,
      `Market rollover ${data.market_rollover_pct}% | ${data.total_symbols} symbols | vs last series: ${data.vs_date || 'not available'} close against ${data.prev_bench_date} close`,
      'Educational data only. Not investment advice. GreekNova is not SEBI registered.',
    ]
    const csv = [...meta.map(m => esc(m)), '', head.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `greeknova-rollover-${data.curr_expiry}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    URL.revokeObjectURL(url)
  }

  function toggleSort(col: string) {
    if (sortCol === col) setSortDir(d => d === -1 ? 1 : -1)
    else { setSortCol(col); setSortDir(-1) }
  }

  function SortIcon({ col }: { col: string }) {
    return sortCol === col
      ? <span className="ml-1">{sortDir === -1 ? '↓' : '↑'}</span>
      : <span className="ml-1 opacity-20">↕</span>
  }

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/rollover" />
      <div className="max-w-7xl mx-auto px-6 py-8">

        {/* Header */}
        <div className="flex items-start justify-between mb-8 flex-wrap gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                data.dte <= 0
                  ? 'bg-amber-950/60 border border-amber-800/50 text-amber-400'
                  : 'bg-blue-950/60 border border-blue-800/50 text-blue-400'
              }`}>
                {data.dte <= 0 ? 'Final — Series Closed' : 'Series Rollover (Live)'}
              </span>
              <span className="text-xs text-gray-600 bg-gray-900 border border-gray-800 px-2 py-0.5 rounded-full">
                {data.dte <= 0 ? 'Expired today' : `${data.dte} days to expiry`}
              </span>
            </div>
            <h1 className="text-3xl font-black tracking-tight text-white mb-1">Rollover Tracker</h1>
            <p className="text-gray-500 text-sm">
              {data.dte <= 0 ? (
                <>Final {fmtDate(data.curr_expiry)} → {fmtDate(data.next_expiry)} split · {data.total_symbols} symbols · this series has settled — next refresh (after today) will track {fmtDate(data.next_expiry)}'s own rollover as it begins</>
              ) : (
                <>{fmtDate(data.curr_expiry)} → {fmtDate(data.next_expiry)} · {data.total_symbols} symbols{data.vs_date ? <> · vs last series: {fmtDate(data.vs_date)} close against {fmtDate(data.prev_bench_date)} close</> : null}</>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {data.last_report && (
              <button onClick={downloadReport} disabled={reportState === 'busy'}
                title={`Final rollover of the ${data.last_report.label} expiry: summary, every stock, and day by day`}
                className="flex items-center gap-2 px-4 py-2 bg-emerald-900/40 hover:bg-emerald-900/60 text-sm font-medium text-emerald-300 rounded-lg border border-emerald-800/50 transition-all disabled:opacity-50">
                <Download size={13} />
                {reportState === 'busy' ? 'Preparing…' : reportState === 'failed' ? 'Failed, tap to retry' : `${data.last_report.label} expiry report (Excel)`}
              </button>
            )}
            <button onClick={downloadCSV}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-900/40 hover:bg-emerald-900/60 text-sm font-medium text-emerald-300 rounded-lg border border-emerald-800/50 transition-all">
              <Download size={13} />{data.last_report ? 'Current series (CSV)' : 'Download CSV'}
            </button>
            <button onClick={fetchData} disabled={loading}
              className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-sm font-medium text-white rounded-lg border border-gray-700 transition-all disabled:opacity-50">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />Refresh
            </button>
          </div>
        </div>

        <ExpiryWeekNote shownDate={data.data_date} className="mb-6" />

        {/* Series Overview Banner */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <div className="col-span-2 md:col-span-1 bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
            <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">{data.dte <= 0 ? 'Market Rollover (Final)' : 'Market Rollover'}</p>
            <p className="text-3xl font-black text-white">{data.market_rollover_pct}%</p>
            {data.vs_prev_market !== null && (
              <p className={`text-xs mt-1 font-semibold ${data.vs_prev_market >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {data.vs_prev_market >= 0 ? '+' : ''}{data.vs_prev_market}% vs last series{data.vs_date && !data.is_final ? `, as of ${fmtDate(data.vs_date)} close` : ''} ({data.prev_market_rollover}%)
              </p>
            )}
          </div>
          <div className="bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
            <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Overall Bias</p>
            <p className={`text-xl font-black ${biasColor}`}>{biasLabel}</p>
            <p className="text-xs text-gray-600 mt-1">{bullish}🐂 · {bearish}🐻 · {rolling}🔄 · {squaring}⏳</p>
          </div>
          <div className="bg-gray-900/50 border border-gray-800 rounded-2xl p-5">
            <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Current Series OI</p>
            <p className="text-xl font-black text-white">{fmtOI(data.total_curr_oi)}</p>
            <p className="text-xs text-gray-600 mt-1">{fmtDate(data.curr_expiry)} expiry</p>
          </div>
          <div className="bg-blue-950/30 border border-blue-800/40 rounded-2xl p-5">
            <p className="text-xs text-gray-500 mb-1 uppercase tracking-wider">Next Series OI</p>
            <p className="text-xl font-black text-blue-400">{fmtOI(data.total_next_oi)}</p>
            <p className="text-xs text-gray-600 mt-1">{fmtDate(data.next_expiry)} expiry</p>
          </div>
        </div>

        {isAdmin && <RolloverSummary data={data} />}

        {/* How to read */}
        <details className="bg-blue-950/20 border border-blue-800/30 rounded-2xl p-5 mb-8 group">
          <summary className="text-sm font-bold text-blue-400 cursor-pointer flex items-center gap-2 select-none">
            <span>📖 How to read this page</span>
            <span className="text-xs text-gray-500 font-normal ml-1">click to expand</span>
          </summary>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-gray-400 leading-relaxed">
            <div>
              <p className="text-white font-bold mb-2">What is Rollover?</p>
              <p className="mb-2">As expiry approaches, traders who want to keep their positions move (roll) from the current month contract to next month. Rollover % = Next OI ÷ (Current + Next) × 100.</p>
              <p>A higher rollover % means more positions are being carried forward into next month. Low rollover means traders are squaring off and not continuing.</p>
            </div>
            <div>
              <p className="text-white font-bold mb-2">What do the signals mean?</p>
              <div className="space-y-1.5">
                <p><span className="text-emerald-400 font-bold">🐂 Bullish Roll</span> — OI rolling + price stable/up → longs maintaining positions into next series</p>
                <p><span className="text-red-400 font-bold">🐻 Bearish Roll</span> — OI rolling + price down → shorts maintaining pressure into next series</p>
                <p><span className="text-amber-400 font-bold">🔄 Flat Roll</span> — Rolled over, price flat, no clear direction</p>
                <p><span className="text-gray-400 font-bold">❌ Squaring Off</span> — Both expiries losing OI, positions closing, no continuation</p>
                <p><span className="text-blue-400 font-bold">⏳ Early Stage</span> — Very little next month OI, rollover just starting</p>
              </div>
            </div>
            <div>
              <p className="text-white font-bold mb-2">vs Last Series</p>
              <p>Compares the latest final close with last series' close at the same number of trading days before expiry. During the day it stays on the previous close, and moves to today once the final data is in. If rollover is slower than last series, market is less committed to carrying positions forward — typically bearish.</p>
            </div>
            <div>
              <p className="text-white font-bold mb-2">Speed Badge</p>
              <p><span className="text-emerald-400">⚡ Faster</span> — Rolling quicker than last series at same DTE (more conviction)</p>
              <p className="mt-1"><span className="text-red-400">🐢 Slower</span> — Rolling slower than last series (less conviction, more uncertainty)</p>
              <p className="mt-1"><span className="text-gray-400">≈ Similar</span> — Within 5% of last series pace</p>
            </div>
          </div>
        </details>

        {/* Top Rollers Chart */}

        {/* Top Rollers Chart */}
        <div className="bg-gray-900/40 border border-gray-800 rounded-2xl p-6 mb-8">
          <h2 className="text-base font-black text-white mb-1">Top Rollers</h2>
          <p className="text-xs text-gray-500 mb-5">
            Coloured = current series rollover % · Gray = last series same DTE · Taller = more rolled
          </p>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 30 }}>
              <XAxis dataKey="name" tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false}
                angle={-45} textAnchor="end" interval={0} />
              <YAxis tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false}
                tickFormatter={v => `${v}%`} domain={[0, 100]} />
              <Tooltip
                contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 8, fontSize: 11, color: '#fff' }}
              labelStyle={{ color: '#9ca3af', fontWeight: 'bold' }}
              itemStyle={{ color: '#e5e7eb' }}
                formatter={(v: any, name: any) => [`${v}%`, name === 'current' ? 'This Series' : 'Last Series']}
                cursor={{ fill: 'rgba(255,255,255,0.03)' }}
              />
              <ReferenceLine y={50} stroke="#374151" strokeDasharray="3 3" />
              <Bar dataKey="last" fill="#374151" radius={[2,2,0,0]} maxBarSize={16} />
              <Bar dataKey="current" radius={[3,3,0,0]} maxBarSize={16}>
                {chartData.map((entry, i) => (
                  <Cell key={i} fill={
                    entry.signal === 'BULLISH_ROLL' ? '#10b981' :
                    entry.signal === 'BEARISH_ROLL' ? '#ef4444' :
                    entry.signal === 'ROLLING'      ? '#f59e0b' : '#6b7280'
                  } />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <div className="flex items-center gap-4 mt-2 text-[10px] text-gray-600">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-emerald-500 inline-block"/>Bullish Roll</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-red-500 inline-block"/>Bearish Roll</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-amber-500 inline-block"/>Flat Roll</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-gray-600 inline-block"/>Last Series</span>
          </div>
        </div>

        {/* Signal counts */}
        <div className="grid grid-cols-5 gap-3 mb-6">
          {[
            { key: 'all',          label: '◈ All',           count: data.total_symbols, color: 'text-white' },
            { key: 'BULLISH_ROLL', label: '🐂 Bullish Roll',  count: bullish,           color: 'text-emerald-400' },
            { key: 'BEARISH_ROLL', label: '🐻 Bearish Roll',  count: bearish,           color: 'text-red-400' },
            { key: 'ROLLING',      label: '🔄 Flat Roll',      count: rolling,           color: 'text-amber-400' },
            { key: 'SQUARING',     label: '❌ Squaring/Early', count: squaring,          color: 'text-gray-400' },
          ].map(item => (
            <button key={item.key}
              onClick={() => setFilter(item.key)}
              className={`rounded-xl border p-3 text-left transition-all ${filter === item.key ? 'bg-gray-800 border-gray-600' : 'bg-gray-900/30 border-gray-800 hover:border-gray-700'}`}>
              <p className="text-xs text-gray-500 mb-1">{item.label}</p>
              <p className={`text-2xl font-black ${item.color}`}>{item.count}</p>
            </button>
          ))}
        </div>

        {/* Full Table */}
        <div className="bg-gray-900/40 border border-gray-800 rounded-2xl overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="bg-gray-900/80 border-b border-gray-700">
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-left pl-5">Symbol</th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-left">Signal</th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-left cursor-pointer hover:text-white select-none"
                  onClick={() => toggleSort('rollover_pct')}>
                  Rollover %<SortIcon col="rollover_pct"/>
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-right cursor-pointer hover:text-white select-none"
                  onClick={() => toggleSort('vs_prev')}>
                  vs Last Series<SortIcon col="vs_prev"/>
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-right">Curr OI</th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-right">Next OI</th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-right cursor-pointer hover:text-white select-none"
                  onClick={() => toggleSort('price_chg_pct')}>
                  Price Δ<SortIcon col="price_chg_pct"/>
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-gray-500 text-right pr-5">Speed</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s, i) => (
                <RolloverRow key={s.symbol} s={s} rank={i+1} />
              ))}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="border-t border-gray-800 pt-6 mt-8 text-center">
          <p className="text-xs text-gray-600">
            Rollover % = Next series OI / (Current + Next) × 100 · Historical benchmark from {fmtDate(data.prev_bench_date)} (same DTE, May series) ·
            For educational purposes only · Not SEBI registered · Not investment advice
          </p>
        </div>

      </div>
    </div>
  )
}
