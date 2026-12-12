'use client'
// Dec 5 2026 EXPERIMENT. Admin-only rebuild of the sector view: relative strength + participation + momentum on
// PRICE, OI as a supporting column, plus market breadth. Not linked from the navbar. If it proves useful it
// replaces /sector-strength. To discard: delete this file, services/sector_rs.py and the /admin/sector-rs route.
import Navbar from '@/components/Navbar'
import { Fragment, useEffect, useState, useCallback } from 'react'
import { supabase } from '@/lib/supabase'

const API = 'https://api.greeknova.com'
const ADMIN_EMAIL = 'megha.jethmalani@gmail.com'

interface StockRow { symbol: string; ret5: number | null; ret20: number; rel20: number; above20: boolean | null; oi_state: string | null }
interface Sec {
  sector: string; stocks: number; low_confidence: boolean
  ret1?: number | null; ret5: number | null; ret20: number; ret60: number | null
  rs5: number | null; rs20: number; rs60: number | null; momentum: number | null; phase: string
  participation: number | null; trail?: { rs20: number; momentum: number }[]; early?: boolean
  stealth?: { share: number; count: number; n: number; share_5d_ago: number | null; names: { symbol: string; oi: number; px: number }[] } | null
  oi_counts: Record<string, number>; stock_rows: StockRow[]; rank20?: number
}
interface Pt { date: string; adv: number; dec: number; net: number; cum: number; pct_above20: number | null; pct_above50?: number | null; nifty?: number | null }
interface Data {
  as_of: string; history_days: number; note: string; error?: string
  market: { ret1?: number | null; ret5: number | null; ret20: number | null; ret60: number | null }
  breadth: { adv: number; dec: number; pct_above20: number | null; percentile: number | null; zone: string | null; history_days: number; series: Pt[] }
  sectors: Sec[]
  history_check?: { label: string; sector_days: number; n5: number; excess_5d_pct: number | null; beat_5d_pct: number | null; n10: number; excess_10d_pct: number | null; beat_10d_pct: number | null }[]
}

type SortKey = 'default' | 'sector' | 'ret5' | 'ret20' | 'ret60' | 'rs20' | 'momentum' | 'participation' | 'stealth'
const PHASES = ['All', 'Leading', 'Improving', 'Weakening', 'Lagging', 'Early build']
const SORT_COLS: { key: SortKey; label: string; right?: boolean }[] = [
  { key: 'sector', label: 'Sector' }, { key: 'ret5', label: '5d', right: true }, { key: 'ret20', label: '20d', right: true },
  { key: 'ret60', label: '60d', right: true }, { key: 'rs20', label: 'RS (20d)' }, { key: 'momentum', label: 'Momentum', right: true },
  { key: 'participation', label: 'Participation', right: true },
  { key: 'stealth', label: 'Quiet build', right: true },
]

const PHASE_STYLE: Record<string, string> = {
  Leading: 'text-emerald-300 border-emerald-700 bg-emerald-950/40',
  Improving: 'text-sky-300 border-sky-700 bg-sky-950/40',
  Weakening: 'text-amber-300 border-amber-700 bg-amber-950/40',
  Lagging: 'text-red-300 border-red-800 bg-red-950/40',
}
const PHASE_HELP: Record<string, string> = {
  Leading: 'ahead of the market and still improving',
  Improving: 'behind the market but turning up: the "next to turn" list',
  Weakening: 'ahead of the market but fading',
  Lagging: 'behind the market and still fading',
}
const STATE_NAME: Record<string, string> = { LB: 'Long buildup', SC: 'Short covering', SB: 'Short buildup', LU: 'Long unwinding', N: 'Neutral' }
const sign = (n: number | null | undefined, d = 1) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(d)}`)
const tone = (n: number | null | undefined) => (n == null ? 'text-gray-500' : n >= 0 ? 'text-emerald-400' : 'text-red-400')

function Spark({ pts, color, h = 56 }: { pts: number[]; color: string; h?: number }) {
  if (pts.length < 2) return null
  const w = 300
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1
  const d = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (pts.length - 1)) * w},${h - ((v - lo) / span) * (h - 6) - 3}`).join(' ')
  return <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ height: h }} preserveAspectRatio="none"><path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" /></svg>
}

function DualSpark({ a, bq }: { a: number[]; bq: (number | null)[] }) {
  const w = 300, h = 70
  const path = (arr: (number | null)[]) => {
    const vals = arr.filter((x): x is number => x != null)
    if (vals.length < 2) return ''
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1
    return arr.map((v, i) => (v == null ? '' : `${i === 0 || arr[i - 1] == null ? 'M' : 'L'}${(i / (arr.length - 1)) * w},${h - ((v - lo) / span) * (h - 6) - 3}`)).join(' ')
  }
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full mt-2" style={{ height: h }} preserveAspectRatio="none">
      <path d={path(a)} fill="none" stroke="#a78bfa" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      <path d={path(bq)} fill="none" stroke="#f59e0b" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function RsBar({ v }: { v: number }) {
  const w = Math.min(100, Math.abs(v) * 5) / 2
  return (
    <div className="relative h-1.5 w-full bg-gray-800 rounded">
      <div className="absolute top-0 bottom-0 left-1/2 w-px bg-gray-600" />
      <div className={`absolute top-0 bottom-0 rounded ${v >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`} style={v >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }} />
    </div>
  )
}


type Period = 'ret1' | 'ret5' | 'ret20'
const PERIODS: { key: Period; label: string; long: string }[] = [
  { key: 'ret1', label: 'Today', long: 'last session' }, { key: 'ret5', label: '1 Week', long: 'last 5 sessions' }, { key: 'ret20', label: '1 Month', long: 'last 20 sessions' },
]

function Performance({ sectors, market }: { sectors: Sec[]; market: Data['market'] }) {
  const [period, setPeriod] = useState<Period>('ret1')
  const [all, setAll] = useState(false)
  const list = sectors.filter(s => !s.low_confidence && (s[period] as number | null | undefined) != null)
    .slice().sort((a, b) => (b[period] as number) - (a[period] as number))
  const mk = market[period] as number | null | undefined
  const N = 6
  const shown = all || list.length <= N * 2 ? list : [...list.slice(0, N), ...list.slice(-N)]
  const cut = !all && list.length > N * 2 ? N : -1
  const absSorted = list.map(s => Math.abs(s[period] as number)).sort((a, b) => a - b)
  const mx = Math.max(0.5, absSorted.length ? absSorted[Math.min(absSorted.length - 1, Math.floor(absSorted.length * 0.9))] : 1)
  const long = PERIODS.find(p => p.key === period)!.long
  return (
    <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4 mb-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <p className="text-sm font-bold">How sectors performed</p>
        <div className="flex gap-1.5">
          {PERIODS.map(p => (
            <button key={p.key} onClick={() => setPeriod(p.key)}
              className={`text-[11px] font-bold px-3 py-1.5 rounded-full border ${period === p.key ? 'bg-white text-black border-white' : 'text-gray-300 border-gray-700 hover:text-white'}`}>{p.label}</button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-gray-500 mb-3">Typical stock move in each sector over the {long}. Typical F&amp;O stock: <span className={tone(mk)}>{sign(mk, 2)}%</span>. Sectors with under 5 stocks are left out. Bars are scaled so one extreme sector does not flatten the rest.</p>
      <div className="space-y-1">
        {shown.map((s, i) => {
          const v = s[period] as number
          const w = Math.max(1.5, Math.min(1, Math.abs(v) / mx) * 50)
          return (
            <Fragment key={s.sector}>
              {cut > 0 && i === cut && <p className="text-[10px] text-gray-600 text-center py-1">· · ·</p>}
              <div className="grid grid-cols-[minmax(0,9rem)_1fr_3.5rem] md:grid-cols-[12rem_1fr_4rem] items-center gap-2 text-xs">
                <span className="truncate text-gray-200">{s.sector}</span>
                <span className="relative h-2 rounded bg-gray-800">
                  <span className="absolute top-0 bottom-0 left-1/2 w-px bg-gray-600" />
                  <span className={`absolute top-0 bottom-0 rounded ${v >= 0 ? 'bg-emerald-500/80' : 'bg-red-500/80'}`} style={v >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }} />
                </span>
                <span className={`text-right font-bold ${tone(v)}`}>{sign(v, 2)}%</span>
              </div>
            </Fragment>
          )
        })}
      </div>
      {list.length > N * 2 && (
        <button onClick={() => setAll(a => !a)} className="mt-3 text-[11px] text-indigo-300 hover:text-indigo-200">{all ? 'Show only best and worst' : `Show all ${list.length} sectors`}</button>
      )}
    </div>
  )
}

function zoneOf(v: number): { name: string; cls: string } {
  if (v >= 80) return { name: 'Overbought', cls: 'text-amber-300 border-amber-700 bg-amber-950/40' }
  if (v >= 60) return { name: 'Strong', cls: 'text-emerald-300 border-emerald-700 bg-emerald-950/40' }
  if (v > 40) return { name: 'Neutral', cls: 'text-gray-300 border-gray-700 bg-gray-800/40' }
  if (v > 20) return { name: 'Weak', cls: 'text-orange-300 border-orange-700 bg-orange-950/40' }
  return { name: 'Oversold', cls: 'text-sky-300 border-sky-700 bg-sky-950/40' }
}

function Gauge({ title, sub, vals }: { title: string; sub: string; vals: number[] }) {
  if (!vals.length) return null
  const v = vals[vals.length - 1]
  const z = zoneOf(v)
  const w = 300, h = 70
  const d = vals.map((x, i) => `${i === 0 ? 'M' : 'L'}${(i / Math.max(1, vals.length - 1)) * w},${h - (x / 100) * h}`).join(' ')
  return (
    <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4">
      <p className="text-[10px] uppercase tracking-wide text-gray-500">{title}</p>
      <div className="flex items-baseline gap-2 mt-1">
        <p className="text-3xl font-black">{v.toFixed(0)}<span className="text-base text-gray-500">%</span></p>
        <span className={`text-[10px] font-bold uppercase border rounded px-2 py-0.5 ${z.cls}`}>{z.name}</span>
      </div>
      <div className="relative h-2.5 rounded mt-3 overflow-hidden flex">
        <span className="bg-sky-700/70" style={{ width: '20%' }} /><span className="bg-orange-700/50" style={{ width: '20%' }} /><span className="bg-gray-600/60" style={{ width: '20%' }} /><span className="bg-emerald-700/60" style={{ width: '20%' }} /><span className="bg-amber-600/70" style={{ width: '20%' }} />
        <span className="absolute top-0 bottom-0 w-1 bg-white rounded" style={{ left: `calc(${Math.min(99, Math.max(0, v))}% - 2px)` }} />
      </div>
      <div className="flex justify-between text-[9px] text-gray-600 mt-0.5"><span>0 oversold</span><span>20</span><span>40</span><span>60</span><span>80</span><span>100 overbought</span></div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full mt-2" style={{ height: h }} preserveAspectRatio="none">
        <line x1="0" x2={w} y1={h * 0.2} y2={h * 0.2} stroke="#d97706" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <line x1="0" x2={w} y1={h * 0.8} y2={h * 0.8} stroke="#0284c7" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={d} fill="none" stroke="#a5b4fc" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="text-[11px] text-gray-500 mt-1">{sub}</p>
    </div>
  )
}

function BreadthGauges({ series }: { series: Pt[] }) {
  const a20 = series.map(p => p.pct_above20).filter((x): x is number => x != null)
  const a50 = series.map(p => p.pct_above50).filter((x): x is number => x != null)
  return (
    <div className="grid gap-3 md:grid-cols-2 mb-3">
      <Gauge title="Short-term breadth: stocks above 20-day average" vals={a20} sub="Above 80 = stretched, many stocks already up a lot. Below 20 = washed out, most stocks beaten down. Dashed lines mark 80 and 20. Last 60 sessions." />
      <Gauge title="Medium-term breadth: stocks above 50-day average" vals={a50} sub="The slower read. Moves less often than the 20-day, so a turn here carries more weight. Last 60 sessions." />
    </div>
  )
}

const PHASE_COLOR: Record<string, string> = { Leading: '#10b981', Improving: '#38bdf8', Weakening: '#f59e0b', Lagging: '#ef4444' }

function RotationMap({ sectors, selected, onPick }: { sectors: Sec[]; selected: string | null; onPick: (name: string) => void }) {
  const [trails, setTrails] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  const W = 900, H = 520, L = 20, R = 20, T = 20, B = 20
  const pts = sectors.filter(s => !s.low_confidence && s.momentum != null)
  if (pts.length < 3) return null
  const mx = Math.max(4, ...pts.map(s => Math.abs(s.rs20))) * 1.15
  const my = Math.max(3, ...pts.map(s => Math.abs(s.momentum as number))) * 1.15
  const X = (v: number) => L + ((v + mx) / (2 * mx)) * (W - L - R)
  const Y = (v: number) => T + ((my - v) / (2 * my)) * (H - T - B)
  const cx = X(0), cy = Y(0)
  const clampX = (v: number) => Math.max(L + 4, Math.min(W - R - 4, X(v)))
  const clampY = (v: number) => Math.max(T + 4, Math.min(H - B - 4, Y(v)))

  // place labels greedily so they never sit on a bubble, a quadrant title, another label, or run off the map
  const bub = pts.map(s => { const r = 6 + Math.sqrt(s.stocks) * 1.1; return { x: X(s.rs20) - r, y: Y(s.momentum as number) - r, w: 2 * r, h: 2 * r } })
  const placed: { x: number; y: number; w: number; h: number }[] = [
    ...bub,
    { x: L, y: T, w: 150, h: 46 }, { x: W - R - 150, y: T, w: 150, h: 46 },
    { x: L, y: H - B - 48, w: 190, h: 48 }, { x: W - R - 150, y: H - B - 48, w: 150, h: 48 },
  ]
  const hit = (a: { x: number; y: number; w: number; h: number }) =>
    a.x < L || a.x + a.w > W - R || a.y < T || a.y + a.h > H - B ||
    placed.some(b => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y)
  const items = [...pts].sort((a, b) => b.stocks - a.stocks).map(s => {
    const x = X(s.rs20), y = Y(s.momentum as number)
    const r = 6 + Math.sqrt(s.stocks) * 1.1
    const w = s.sector.length * 6.4 + 4, h = 13
    const cands = [
      { tx: x + r + 4, ty: y + 4, a: 'start', box: { x: x + r + 2, y: y - 8, w, h } },
      { tx: x - r - 4, ty: y + 4, a: 'end', box: { x: x - r - 2 - w, y: y - 8, w, h } },
      { tx: x, ty: y - r - 6, a: 'middle', box: { x: x - w / 2, y: y - r - 17, w, h } },
      { tx: x, ty: y + r + 14, a: 'middle', box: { x: x - w / 2, y: y + r + 3, w, h } },
      { tx: x + r + 4, ty: y - r - 4, a: 'start', box: { x: x + r + 2, y: y - r - 15, w, h } },
      { tx: x - r - 4, ty: y + r + 14, a: 'end', box: { x: x - r - 2 - w, y: y + r + 3, w, h } },
    ]
    const pick = cands.find(c => !hit(c.box)) || cands[0]
    placed.push(pick.box)
    return { s, x, y, r, pick }
  })

  return (
    <div className="mb-5">
      <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-3 md:p-4">
        <p className="text-sm font-bold mb-1">Sector map: where is each sector heading?</p>
        <p className="text-[11px] text-gray-500 mb-2">Each bubble is a sector. <b className="text-gray-300">Right</b> = ahead of the market. <b className="text-gray-300">Up</b> = gaining on the market. Tap a bubble to jump to its row. A purple ring means quiet OI build-up. Bigger bubble = more stocks. Hover a bubble to see where that sector was 10 and 5 sessions ago (the arrow shows its path).</p>
        <label className="flex items-center gap-1.5 text-[11px] text-gray-400 mb-1 cursor-pointer w-fit"><input type="checkbox" checked={trails} onChange={e => setTrails(e.target.checked)} /> Show paths for all sectors at once (busy)</label>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Sector rotation map">
          <rect x={cx} y={T} width={W - R - cx} height={cy - T} fill="rgba(16,185,129,0.07)" />
          <rect x={L} y={T} width={cx - L} height={cy - T} fill="rgba(56,189,248,0.07)" />
          <rect x={cx} y={cy} width={W - R - cx} height={H - B - cy} fill="rgba(245,158,11,0.07)" />
          <rect x={L} y={cy} width={cx - L} height={H - B - cy} fill="rgba(239,68,68,0.07)" />
          <line x1={cx} y1={T} x2={cx} y2={H - B} stroke="#4b5563" strokeWidth="1" />
          <line x1={L} y1={cy} x2={W - R} y2={cy} stroke="#4b5563" strokeWidth="1" />
          <text x={W - R - 8} y={T + 22} textAnchor="end" fontSize="20" fontWeight="800" fill="#10b981" opacity="0.85">LEADING</text>
          <text x={W - R - 8} y={T + 40} textAnchor="end" fontSize="11" fill="#10b981" opacity="0.7">ahead and gaining</text>
          <text x={L + 8} y={T + 22} fontSize="20" fontWeight="800" fill="#38bdf8" opacity="0.85">IMPROVING</text>
          <text x={L + 8} y={T + 40} fontSize="11" fill="#38bdf8" opacity="0.7">behind but waking up</text>
          <text x={W - R - 8} y={H - B - 26} textAnchor="end" fontSize="20" fontWeight="800" fill="#f59e0b" opacity="0.85">WEAKENING</text>
          <text x={W - R - 8} y={H - B - 8} textAnchor="end" fontSize="11" fill="#f59e0b" opacity="0.7">ahead but tiring</text>
          <text x={L + 8} y={H - B - 26} fontSize="20" fontWeight="800" fill="#ef4444" opacity="0.85">LAGGING</text>
          <text x={L + 8} y={H - B - 8} fontSize="11" fill="#ef4444" opacity="0.7">behind and still falling back</text>
          <defs>
            <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#9ca3af" /></marker>
          </defs>
          {items.map(({ s, x, y, r }) => {
            if (!(trails || hover === s.sector || selected === s.sector)) return null
            if (!s.trail || s.trail.length < 2) return null
            const p0 = s.trail[0], p1 = s.trail[1]
            const pts2 = [[clampX(p0.rs20), clampY(p0.momentum)], [clampX(p1.rs20), clampY(p1.momentum)], [x, y]]
            const col = PHASE_COLOR[s.phase] || '#9ca3af'
            // stop the final segment at the bubble edge so the arrowhead is visible
            const dx = x - pts2[1][0], dy = y - pts2[1][1], len = Math.hypot(dx, dy) || 1
            const ex = x - (dx / len) * (r + 2), ey = y - (dy / len) * (r + 2)
            return (
              <g key={s.sector + '-t'} opacity="0.75" style={{ pointerEvents: 'none' }}>
                <polyline points={`${pts2[0][0]},${pts2[0][1]} ${pts2[1][0]},${pts2[1][1]}`} fill="none" stroke={col} strokeWidth="1.2" strokeDasharray="3 3" opacity="0.55" />
                <line x1={pts2[1][0]} y1={pts2[1][1]} x2={ex} y2={ey} stroke={col} strokeWidth="1.8" markerEnd="url(#arr)" />
                <circle cx={pts2[0][0]} cy={pts2[0][1]} r="2.2" fill={col} opacity="0.5" />
                <circle cx={pts2[1][0]} cy={pts2[1][1]} r="3" fill={col} opacity="0.7" />
              </g>
            )
          })}
          {items.map(({ s, x, y, r, pick }) => {
            const on = selected === s.sector
            return (
              <g key={s.sector} onClick={() => onPick(s.sector)} onMouseEnter={() => setHover(s.sector)} onMouseLeave={() => setHover(null)} style={{ cursor: 'pointer' }}>
                <title>{`${s.sector}: RS ${sign(s.rs20)}, momentum ${sign(s.momentum)}, participation ${s.participation ?? '—'}%${s.stealth ? `, quiet build ${s.stealth.share}%` : ''}`}</title>
                <circle cx={x} cy={y} r={r} fill={PHASE_COLOR[s.phase] || '#9ca3af'} fillOpacity="0.55" stroke={s.early ? '#a78bfa' : on ? '#ffffff' : PHASE_COLOR[s.phase]} strokeWidth={s.early ? 3.5 : on ? 2.5 : 1.2} />
                <text x={pick.tx} y={pick.ty} textAnchor={pick.a as 'start' | 'end' | 'middle'} fontSize="11.5" fontWeight="600" fill="#e5e7eb" stroke="#07070e" strokeWidth="3" paintOrder="stroke">{s.sector}</text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

export default function SectorRsPage() {
  const [checking, setChecking] = useState(true)
  const [authorized, setAuthorized] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [showAllFor, setShowAllFor] = useState<string | null>(null)
  const [phaseFilter, setPhaseFilter] = useState<string>('All')
  const [hideSmall, setHideSmall] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('default')
  const [sortDir, setSortDir] = useState<1 | -1>(-1)

  const load = useCallback(async (refresh = false) => {
    setLoading(true); setErr('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`${API}/admin/sector-rs${refresh ? '?refresh=1' : ''}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      })
      const j = await res.json()
      if (!res.ok || j.error) setErr(j.error || 'Could not load')
      else setData(j)
    } catch {
      setErr('Network error. Try again.')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    async function check() {
      const { data: { session } } = await supabase.auth.getSession()
      const email = (session?.user?.email || '').toLowerCase().trim()
      if (cancelled) return
      setAuthorized(email === ADMIN_EMAIL)
      setChecking(false)
      if (email === ADMIN_EMAIL) load()
    }
    check()
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => {
      const email = (session?.user?.email || '').toLowerCase().trim()
      setAuthorized(email === ADMIN_EMAIL)
      setChecking(false)
      if (email === ADMIN_EMAIL) load()
    })
    return () => { cancelled = true; listener.subscription.unsubscribe() }
  }, [load])

  if (checking) return <div className="min-h-screen bg-[#07070e] text-white flex items-center justify-center"><p className="text-gray-500">Checking access…</p></div>
  if (!authorized) return (
    <div className="min-h-screen bg-[#07070e] text-white"><Navbar />
      <div className="flex flex-col items-center justify-center py-32"><h2 className="text-xl font-bold text-gray-400 mb-2">Not authorized</h2><p className="text-sm text-gray-600">This page is restricted.</p></div>
    </div>
  )

  const visible = (data?.sectors ?? [])
    .filter(s => (phaseFilter === 'All' || (phaseFilter === 'Early build' ? !!s.early : s.phase === phaseFilter)) && !(hideSmall && s.low_confidence))
    .slice()
  if (sortKey !== 'default') {
    visible.sort((a, b) => {
      if (sortKey === 'sector') return sortDir * a.sector.localeCompare(b.sector)
      const val = (x: Sec) => (sortKey === 'stealth' ? (x.stealth ? x.stealth.share : null) : (x[sortKey] as number | null))
      const av = val(a), bv = val(b)
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return sortDir * (av - bv)
    })
  }
  const clickSort = (k: SortKey) => {
    if (sortKey === k) setSortDir(d => (d === 1 ? -1 : 1))
    else { setSortKey(k); setSortDir(k === 'sector' ? 1 : -1) }
  }
  const improving = data?.sectors.filter(s => s.phase === 'Improving' && !s.low_confidence) ?? []
  const early = data?.sectors.filter(s => s.early) ?? []
  const weakening = data?.sectors.filter(s => s.phase === 'Weakening' && !s.low_confidence) ?? []
  const b = data?.breadth
  const zoneStyle = b?.zone === 'Washed out' ? 'text-sky-300 border-sky-700 bg-sky-950/40' : b?.zone === 'Stretched' ? 'text-amber-300 border-amber-700 bg-amber-950/40' : 'text-gray-300 border-gray-700 bg-gray-800/40'

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar />
      <div className="max-w-6xl mx-auto px-4 md:px-6 py-6 md:py-8">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
          <div>
            <h1 className="text-xl font-black">Sector Rotation <span className="ml-2 text-[10px] font-bold uppercase tracking-wide border border-amber-700 text-amber-300 rounded px-1.5 py-0.5 align-middle">experiment · admin only</span></h1>
            <p className="text-sm text-gray-400 mt-1">Which sectors are ahead of the market, which are turning up, and how broad the market is. Built on price, with OI as a side check.</p>
          </div>
          <button onClick={() => load(true)} disabled={loading} className="text-xs px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300 hover:text-white disabled:opacity-50">{loading ? 'Loading…' : 'Refresh'}</button>
        </div>

        {err && <p className="text-red-400 text-sm my-4">{err}</p>}
        {loading && !data && <p className="text-gray-500 text-sm my-6">Calculating… the first load can take 20 to 30 seconds.</p>}

        {data && b && (
          <>
            <p className="text-xs text-gray-500 mb-4">As of {data.as_of} · {data.history_days} trading days of price history · typical F&amp;O stock: {sign(data.market.ret5)}% (5d), {sign(data.market.ret20)}% (20d), {sign(data.market.ret60)}% (60d)</p>

            {/* Breadth */}
            <BreadthGauges series={b.series} />

            <div className="grid gap-3 md:grid-cols-2 mb-5">
              <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4">
                <p className="text-[10px] uppercase tracking-wide text-gray-500">Stocks up vs down today</p>
                <p className="text-2xl font-black mt-1"><span className="text-emerald-400">{b.adv}</span> <span className="text-gray-600 text-base">up</span> · <span className="text-red-400">{b.dec}</span> <span className="text-gray-600 text-base">down</span></p>
                <p className="text-[11px] text-gray-500 mt-1">How many F&amp;O stocks closed higher versus lower on the last session. More up than down means a broad rise.</p>
                <p className="text-[10px] uppercase tracking-wide text-gray-500 mt-3 mb-1">Last 5 sessions (up minus down)</p>
                <div className="flex gap-1.5">
                  {b.series.slice(-5).map(p => (
                    <div key={p.date} className="flex-1 text-center">
                      <div className={`text-xs font-bold rounded py-1 ${p.net >= 0 ? 'bg-emerald-950/60 text-emerald-300' : 'bg-red-950/60 text-red-300'}`}>{sign(p.net, 0)}</div>
                      <div className="text-[9px] text-gray-600 mt-0.5">{p.date.slice(5)}</div>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-gray-500 mt-2">Five sessions in a row of the same colour = a one-sided market.</p>
              </div>
              <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4">
                <p className="text-[10px] uppercase tracking-wide text-gray-500">Breadth running total vs Nifty</p>
                {(() => { const base = (b.series[0]?.cum ?? 0) - (b.series[0]?.net ?? 0); const tot = (b.series[b.series.length - 1]?.cum ?? 0) - base; return <p className={`text-2xl font-black mt-1 ${tone(tot)}`}>{sign(tot, 0)} <span className="text-xs font-normal text-gray-500">over the last {b.series.length} sessions (from {b.series[0]?.date})</span></p> })()}
                <p className="text-[11px] text-gray-500 mt-1">Each day, stocks up minus stocks down, added to a running total. Watch the slope, not the number.</p>
                <DualSpark a={b.series.map(p => p.cum)} bq={b.series.map(p => p.nifty ?? null)} />
                <div className="flex gap-4 text-[10px] mt-1"><span className="text-violet-300">━ Breadth running total</span><span className="text-amber-300">━ Nifty</span></div>
                <p className="text-[11px] text-gray-500 mt-2">Both lines rising = healthy, broad rally. Nifty rising while the purple line falls = few big stocks carrying the index. Both lines are stretched to the same height, so compare direction only.</p>
              </div>
            </div>

            <Performance sectors={data.sectors} market={data.market} />

            <details className="mb-5">
              <summary className="cursor-pointer text-sm font-bold text-gray-200 mb-3">Detailed rotation view: map, phases, stocks (for deeper study)</summary>
            <RotationMap sectors={data.sectors} selected={selected} onPick={(name) => {
              setPhaseFilter('All'); setSelected(name)
              setTimeout(() => document.getElementById('sector-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
            }} />

            {/* Next to turn */}
            <div className="grid gap-3 md:grid-cols-3 mb-5">
              <div className="border border-sky-800/60 bg-sky-950/20 rounded-xl p-4">
                <p className="text-xs font-bold text-sky-300 mb-1">Improving: behind the market but turning up</p>
                <p className="text-sm text-gray-200">{improving.length ? improving.map(s => s.sector).join(' · ') : 'None right now'}</p>
              </div>
              <div className="border border-violet-800/60 bg-violet-950/20 rounded-xl p-4">
                <p className="text-xs font-bold text-violet-300 mb-1">Early build: OI building quietly, price not yet ahead</p>
                <p className="text-sm text-gray-200">{early.length ? early.map(s => s.sector).join(' · ') : 'None right now'}</p>
              </div>
              <div className="border border-amber-800/60 bg-amber-950/20 rounded-xl p-4">
                <p className="text-xs font-bold text-amber-300 mb-1">Weakening: ahead of the market but fading</p>
                <p className="text-sm text-gray-200">{weakening.length ? weakening.map(s => s.sector).join(' · ') : 'None right now'}</p>
              </div>
            </div>

            <details className="bg-gray-900/60 border border-gray-800 rounded-xl p-4 mb-5 text-xs text-gray-400 leading-relaxed">
              <summary className="cursor-pointer text-sm font-bold text-gray-200">How to read this page</summary>
              <ol className="list-decimal pl-5 mt-3 space-y-1.5">
                <li><b className="text-gray-200">Breadth gauges (top):</b> what share of F&amp;O stocks sit above their own 20-day and 50-day average price, on a 0 to 100 scale. Above 80 = stretched (most stocks have already run). Below 20 = washed out (most are beaten down). In between is normal. It says how broad the market is, not where it goes next.</li>
                <li><b className="text-gray-200">Up vs down and running total:</b> how many stocks rose versus fell, today and over the last 5 sessions, and the running total set against Nifty to spot an index held up by a few stocks.</li>
                <li><b className="text-gray-200">How sectors performed:</b> the typical stock in each sector over the last session, week or month, best and worst first.</li>
                <li><b className="text-gray-200">Phase</b> shows where a sector stands against the typical F&amp;O stock. <b className="text-gray-200">Leading</b> = ahead and still gaining. <b className="text-gray-200">Improving</b> = behind but gaining (the &quot;next to turn&quot; list). <b className="text-gray-200">Weakening</b> = ahead but fading. <b className="text-gray-200">Lagging</b> = behind and still fading.</li>
                <li><b className="text-gray-200">RS</b> = the sector&apos;s typical stock move over 20 days minus the typical F&amp;O stock. Above 0 means ahead of the market. <b className="text-gray-200">Momentum</b> = how that RS changed over the last 5 sessions (▲ gaining, ▼ losing).</li>
                <li><b className="text-gray-200">Participation</b> = share of the sector&apos;s stocks above their own 20-day average. High means the move is broad. Low means a few stocks are doing the work.</li>
                <li><b className="text-gray-200">Quiet build</b> = share of the sector&apos;s stocks whose futures OI rose clearly over 5 sessions while price stayed in a narrow range. A purple dot (early build) means this is high while the sector&apos;s price has not yet moved ahead. This is the early signal we are testing.</li>
                <li><b className="text-gray-200">OI mix</b> = a side check. LB long buildup, SC short covering, SB short buildup, LU long unwinding, counted over the last 5 sessions.</li>
                <li><b className="text-gray-200">Click a sector</b> to see its stocks: each stock&apos;s 20-day move, how far it is ahead of or behind its sector, its last 5 days, and its OI pattern.</li>
                <li><b className="text-gray-200">History check</b> (bottom) tests whether early build has actually shown up before sectors did better. Sectors with under 5 stocks are shown faded because one stock can flip them.</li>
              </ol>
              <p className="mt-3 text-gray-500">This page shows what is changing. It is not a buy or sell signal.</p>
            </details>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {PHASES.map(p => {
                const n = p === 'All' ? data.sectors.length : p === 'Early build' ? data.sectors.filter(x => x.early).length : data.sectors.filter(x => x.phase === p).length
                const on = phaseFilter === p
                return (
                  <button key={p} onClick={() => setPhaseFilter(p)}
                    className={`text-[11px] font-bold px-3 py-1.5 rounded-full border ${on ? 'bg-white text-black border-white' : 'text-gray-300 border-gray-700 hover:text-white'}`}>
                    {p} <span className={on ? 'text-gray-600' : 'text-gray-500'}>{n}</span>
                  </button>
                )
              })}
              <label className="flex items-center gap-1.5 text-[11px] text-gray-400 ml-2 cursor-pointer">
                <input type="checkbox" checked={hideSmall} onChange={e => setHideSmall(e.target.checked)} /> Hide sectors with under 5 stocks
              </label>
              <span className="text-[11px] text-gray-600 ml-auto">Tap a column heading to sort</span>
            </div>

            {/* Table */}
            <div id="sector-table" className="overflow-x-auto border border-gray-800 rounded-xl">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wide text-gray-500 text-left border-b border-gray-800">
                    {SORT_COLS.map(c => (
                      <th key={c.key} onClick={() => clickSort(c.key)}
                        className={`px-3 py-2 cursor-pointer select-none hover:text-gray-300 ${c.right ? 'text-right' : ''} ${c.key === 'rs20' ? 'w-36' : ''}`}>
                        {c.label}{sortKey === c.key ? (sortDir === -1 ? ' ↓' : ' ↑') : ''}
                      </th>
                    ))}
                    <th className="px-3 py-2">Phase</th><th className="px-3 py-2">OI mix (5d)</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(s => (
                    <Fragment key={s.sector}>
                      <tr onClick={() => setSelected(selected === s.sector ? null : s.sector)} className={`border-b border-gray-800/60 cursor-pointer hover:bg-gray-900/60 ${s.low_confidence ? 'opacity-60' : ''}`}>
                        <td className="px-3 py-2 font-bold">{s.sector} <span className="text-gray-500 font-normal">· {s.stocks}{s.low_confidence ? ' · few stocks' : ''}</span></td>
                        <td className={`px-2 py-2 text-right ${tone(s.ret5)}`}>{sign(s.ret5)}%</td>
                        <td className={`px-2 py-2 text-right ${tone(s.ret20)}`}>{sign(s.ret20)}%</td>
                        <td className={`px-2 py-2 text-right ${tone(s.ret60)}`}>{sign(s.ret60)}%</td>
                        <td className="px-3 py-2"><div className="flex items-center gap-2"><div className="flex-1"><RsBar v={s.rs20} /></div><span className={`w-10 text-right ${tone(s.rs20)}`}>{sign(s.rs20)}</span></div></td>
                        <td className={`px-2 py-2 text-right ${tone(s.momentum)}`}>{s.momentum == null ? '—' : `${s.momentum > 0.3 ? '▲' : s.momentum < -0.3 ? '▼' : '►'} ${sign(s.momentum)}`}</td>
                        <td className="px-2 py-2 text-right text-gray-300">{s.participation != null ? `${s.participation}%` : '—'}</td>
                        <td className="px-2 py-2 text-right whitespace-nowrap">
                          {s.stealth ? (
                            <span className={s.early ? 'text-violet-300 font-bold' : 'text-gray-300'} title={s.stealth.share_5d_ago != null ? `5 sessions ago: ${s.stealth.share_5d_ago}%` : ''}>
                              {s.stealth.share}% <span className="text-gray-500 font-normal">({s.stealth.count}/{s.stealth.n})</span>{s.early ? ' ●' : ''}
                            </span>
                          ) : <span className="text-gray-600">—</span>}
                        </td>
                        <td className="px-3 py-2"><span className={`text-[10px] font-bold uppercase border rounded px-2 py-0.5 ${PHASE_STYLE[s.phase] || 'text-gray-400 border-gray-700'}`}>{s.phase}</span></td>
                        <td className="px-3 py-2 text-[10px] text-gray-400 whitespace-nowrap"><span className="text-emerald-400">{s.oi_counts.LB} LB</span> · <span className="text-cyan-400">{s.oi_counts.SC} SC</span> · <span className="text-red-400">{s.oi_counts.SB} SB</span> · <span className="text-orange-400">{s.oi_counts.LU} LU</span></td>
                      </tr>
                      {selected === s.sector && (
                        <tr className="border-b border-gray-800/60 bg-gray-950/60">
                          <td colSpan={10} className="px-4 py-3">
                            {s.stealth && s.stealth.names.length > 0 && (
                              <p className="text-[11px] text-violet-300 mb-2">Quiet build-up now: {s.stealth.names.map(x => `${x.symbol} (OI ${sign(x.oi, 0)}%, price ${sign(x.px, 1)}%)`).join(' · ')}</p>
                            )}
                            <p className="text-[11px] text-gray-500 mb-2">● above its own 20-day average, ○ below. The bar shows how far ahead of (right) or behind (left) the sector&apos;s typical stock. Hover a stock for its 20-day and 5-day moves.</p>
                            {(() => {
                              // Dec 9 2026: one line per stock (dot, bar vs sector, OI pattern); moves in the hover; top 5 first.
                              const mx = Math.max(1, ...s.stock_rows.map(r => Math.abs(r.rel20 || 0)))
                              const rows = showAllFor === s.sector ? s.stock_rows : s.stock_rows.slice(0, 5)
                              const OI_CLS: Record<string, string> = { LB: 'bg-emerald-950/60 text-emerald-300', SC: 'bg-cyan-950/60 text-cyan-300', SB: 'bg-red-950/60 text-red-300', LU: 'bg-orange-950/60 text-orange-300' }
                              return (
                                <div className="max-w-xl">
                                  <div className="grid grid-cols-[16px_minmax(0,1fr)_120px_120px] gap-3 text-[10px] text-gray-600 pb-1"><span /><span>Stock</span><span>Vs sector</span><span>OI, last 5 sessions</span></div>
                                  {rows.map(r => (
                                    <div key={r.symbol} className="grid grid-cols-[16px_minmax(0,1fr)_120px_120px] items-center gap-3 text-[12px] py-1.5 border-t border-gray-800/60"
                                      title={`${r.symbol}: 20-day move ${sign(r.ret20)}%, ${sign(r.rel20)} pts vs sector, last 5 sessions ${r.ret5 == null ? '—' : sign(r.ret5) + '%'}`}>
                                      <span className={r.above20 ? 'text-emerald-400' : 'text-gray-600'}>{r.above20 == null ? '·' : r.above20 ? '●' : '○'}</span>
                                      <span className="font-bold truncate">{r.symbol}</span>
                                      <span className="relative h-1.5 rounded bg-gray-800">
                                        <span className={`absolute top-0 h-1.5 rounded ${(r.rel20 || 0) >= 0 ? 'bg-emerald-500/70' : 'bg-red-500/70'}`}
                                          style={{ left: (r.rel20 || 0) >= 0 ? '50%' : `${50 - (Math.abs(r.rel20 || 0) / mx) * 50}%`, width: `${Math.max(2, (Math.abs(r.rel20 || 0) / mx) * 50)}%` }} />
                                      </span>
                                      <span className={`text-[11px] rounded px-2 py-0.5 text-center ${r.oi_state && OI_CLS[r.oi_state] ? OI_CLS[r.oi_state] : 'bg-gray-800/60 text-gray-400'}`}>{r.oi_state ? STATE_NAME[r.oi_state] : '—'}</span>
                                    </div>
                                  ))}
                                  {s.stock_rows.length > 5 && (
                                    <button onClick={() => setShowAllFor(showAllFor === s.sector ? null : s.sector)} className="mt-2 text-[11px] text-indigo-300 hover:text-indigo-200">
                                      {showAllFor === s.sector ? 'Show fewer' : `Show ${s.stock_rows.length - 5} more`}
                                    </button>
                                  )}
                                </div>
                              )
                            })()}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              {visible.length === 0 && <p className="text-sm text-gray-500 px-4 py-6">No sectors match this filter right now.</p>}
            </div>

            </details>

            {data.history_check && data.history_check.length > 0 && (
              <div className="mt-6">
                <h2 className="text-sm font-bold mb-1">History check: does "early build" show up before sectors do better? (for you only)</h2>
                <p className="text-[11px] text-gray-500 mb-2">For every past day and sector with 5 or more stocks: what the sector did over the next 5 and 10 sessions versus the average F&amp;O stock. Early build = 30% or more of the sector&apos;s stocks in quiet build-up while its 20-day RS is 1.0 or below. About 64 days of OI history, overlapping windows, so indicative only. If early build does not beat the rest here, we drop the idea.</p>
                <div className="overflow-x-auto border border-gray-800 rounded-xl">
                  <table className="w-full text-xs">
                    <thead><tr className="text-[10px] uppercase tracking-wide text-gray-500 text-left border-b border-gray-800">
                      <th className="px-3 py-2">State</th><th className="px-2 py-2 text-right">Sector-days</th>
                      <th className="px-2 py-2 text-right">Next 5d vs market</th><th className="px-2 py-2 text-right">Beat market</th>
                      <th className="px-2 py-2 text-right">Next 10d vs market</th><th className="px-2 py-2 text-right">Beat market</th>
                    </tr></thead>
                    <tbody>
                      {data.history_check.map(h => (
                        <tr key={h.label} className="border-b border-gray-800/60">
                          <td className="px-3 py-2">{h.label}</td>
                          <td className="px-2 py-2 text-right text-gray-300">{h.sector_days}</td>
                          <td className={`px-2 py-2 text-right ${tone(h.excess_5d_pct)}`}>{sign(h.excess_5d_pct, 2)}% <span className="text-gray-600">({h.n5})</span></td>
                          <td className="px-2 py-2 text-right text-gray-300">{h.beat_5d_pct != null ? `${h.beat_5d_pct}%` : '—'}</td>
                          <td className={`px-2 py-2 text-right ${tone(h.excess_10d_pct)}`}>{sign(h.excess_10d_pct, 2)}% <span className="text-gray-600">({h.n10})</span></td>
                          <td className="px-2 py-2 text-right text-gray-300">{h.beat_10d_pct != null ? `${h.beat_10d_pct}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <p className="text-[11px] text-gray-500 mt-3">{data.note}</p>
            <p className="text-[11px] text-gray-600 mt-3">Educational analytics only. Not investment advice. Experiment for internal testing.</p>
          </>
        )}
      </div>
    </div>
  )
}
