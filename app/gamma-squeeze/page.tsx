'use client'
import { useEffect, useState, useCallback, useMemo } from 'react'
import { RefreshCw, Zap, ArrowUp, ArrowDown, ArrowRight, Search, X, CheckCircle2 } from 'lucide-react'
import Navbar from '@/components/Navbar'
import SymbolResult from '@/components/SymbolResult'
import { useAutoRefresh } from '@/lib/useAutoRefresh'
import { useAlerts } from '@/contexts/AlertsContext'

const API = 'https://api.greeknova.com'
const PAGE_SIZE = 20

interface AlertConfirmation {
  signal: string | null
  oi_pct: number | null
  vol_pct: number | null
  ltp: number | null
  created_at: string | null
}

interface StrikeRung {
  strike: number
  is_atm: boolean
  is_call_wall: boolean
  is_put_wall: boolean
  call_oi: number | null
  call_oi_trend_pct: number | null
  call_oi_trend_label: 'BUILDING' | 'UNWINDING' | 'STEADY' | null
  put_oi: number | null
  put_oi_trend_pct: number | null
  put_oi_trend_label: 'BUILDING' | 'UNWINDING' | 'STEADY' | null
}

interface WallTrendPoint {
  t: string
  cmp: number | null
  regime: string | null
  net_gex: number | null
  net_gex_near_spot: number | null
  net_dex_near_spot: number | null
  call_wall_strike: number | null
  put_wall_strike: number | null
}

interface WallTrend {
  symbol: string
  points: WallTrendPoint[]
  call_wall_trend: 'flat' | 'up' | 'down' | null
  put_wall_trend: 'flat' | 'up' | 'down' | null
  net_gex_trend: 'flat' | 'up' | 'down' | null
  net_dex_trend: 'flat' | 'up' | 'down' | null
  net_dex_swing: number | null
  delta_flow: 'building' | 'absorbed' | null
  call_wall_pinned_count: number
}

interface GexRow {
  symbol: string
  cmp: number
  expiry: string | null
  days_to_expiry: number | null
  call_wall_strike: number | null
  call_wall_gamma_oi: number | null
  put_wall_strike: number | null
  put_wall_gamma_oi: number | null
  flip_point: number | null
  local_flip_point: number | null
  net_gex: number
  net_gex_near_spot: number
  lot_size: number | null
  net_gex_rupees_cr: number | null
  net_gex_near_spot_rupees_cr: number | null
  regime: 'SHORT_GAMMA' | 'LONG_GAMMA'
  atm_iv: number | null
  realized_vol: number | null
  iv_rv_ratio: number | null
  iv_regime: 'RICH' | 'FAIR' | 'CHEAP' | null
  pct_to_call_wall: number | null
  pct_to_put_wall: number | null
  pct_to_flip: number | null
  squeeze: boolean
  stage: 'ACTIVE_SQUEEZE' | 'ON_THE_VERGE' | null
  squeeze_strike: number | null
  squeeze_option_type: 'CE' | 'PE' | null
  confirmed_by_alerts: boolean
  confirmations: AlertConfirmation[]
  oi_open: number | null
  oi_current: number | null
  oi_trend_pct: number | null
  oi_trend_label: 'BUILDING' | 'UNWINDING' | 'STEADY' | null
  next_wall_strike: number | null
  next_wall_gamma_oi: number | null
  runway_pct: number | null
  runway_clear: boolean | null
  bias: 'BULLISH' | 'BEARISH' | null
  label: string
  desc: string
  strike_ladder: StrikeRung[]
}

function runwaySign(v: number) {
  return v > 0 ? '+' : v < 0 ? '-' : ''
}

type RegimeFilter = 'ALL' | 'SHORT_GAMMA' | 'LONG_GAMMA'
type StageFilter = 'ALL' | 'ACTIVE_SQUEEZE' | 'ON_THE_VERGE'

function fmtNum(n: number | null) {
  if (n === null || n === undefined) return '—'
  const abs = Math.abs(n)
  if (abs >= 10000000) return (n / 10000000).toFixed(2) + 'Cr'
  if (abs >= 100000) return (n / 100000).toFixed(2) + 'L'
  if (abs >= 1000) return (n / 1000).toFixed(1) + 'K'
  return n.toLocaleString('en-IN')
}

function fmtStrike(n: number | null) {
  return n === null || n === undefined ? '—' : n.toLocaleString('en-IN')
}

function fmtRupeesCr(n: number | null) {
  if (n === null || n === undefined) return '—'
  const sign = n > 0 ? '+' : ''
  const abs = Math.abs(n)
  // Index-level notional GEX can run into tens of thousands of Crores, while
  // most stocks sit under a few hundred — scale the precision so both stay
  // readable in a narrow table column instead of a long string of digits.
  if (abs >= 10000) return `${sign}₹${(n / 1000).toFixed(1)}K Cr`
  if (abs >= 100) return `${sign}₹${Math.round(n).toLocaleString('en-IN')}Cr`
  return `${sign}₹${n.toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}Cr`
}

function closestWallPct(r: GexRow): number {
  const vals = [r.pct_to_call_wall, r.pct_to_put_wall].filter((v): v is number => v !== null)
  if (!vals.length) return 999
  return Math.min(...vals.map(v => Math.abs(v)))
}

function closestWallInfo(r: GexRow) {
  const useCall = r.pct_to_call_wall !== null && (r.pct_to_put_wall === null || Math.abs(r.pct_to_call_wall) <= Math.abs(r.pct_to_put_wall))
  return {
    wallStrike: useCall ? r.call_wall_strike : r.put_wall_strike,
    wallSide: useCall ? 'CE' : 'PE',
    dist: useCall ? r.pct_to_call_wall : r.pct_to_put_wall,
  }
}

// The wall tied to this row's bias/stage/OI-trend badge (squeeze_strike,
// squeeze_option_type from the backend) -- NOT necessarily the nearer of the
// two walls by raw distance. Closest to Trigger must show this one, so the
// "Wall" cell and the "OI @ Wall" badge next to it are always describing the
// same strike (previously they could silently mismatch: e.g. bias BULLISH ->
// OI-trend computed off the call wall, while the Wall cell showed whichever
// wall happened to be physically closer, sometimes the put wall instead).
function squeezeWallInfo(r: GexRow) {
  if (r.squeeze_option_type === 'CE') {
    return { wallStrike: r.call_wall_strike, wallSide: 'CE' as const, dist: r.pct_to_call_wall }
  }
  if (r.squeeze_option_type === 'PE') {
    return { wallStrike: r.put_wall_strike, wallSide: 'PE' as const, dist: r.pct_to_put_wall }
  }
  return closestWallInfo(r)
}

const CT_STAGE_RANK: Record<string, number> = { ACTIVE_SQUEEZE: 0, ON_THE_VERGE: 1 }

function fmtOi(n: number | null): string {
  if (n === null || n === undefined) return '—'
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(1)}L`
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}K`
  return `${n}`
}

function LadderMovePill({ pct, label }: { pct: number | null, label: 'BUILDING' | 'UNWINDING' | 'STEADY' | null }) {
  if (label !== 'BUILDING' && label !== 'UNWINDING') return null
  const isDrop = label === 'UNWINDING'
  const title = isDrop
    ? `OI ${pct}% since open — unwinding, writers leaving, level weakening`
    : `OI +${pct}% since open — building, level still being defended`
  return (
    <span title={title}
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none ${
        isDrop ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
      }`}>
      {isDrop ? '▼' : '▲'}{Math.abs(pct as number)}%
    </span>
  )
}

function StrikeLadderCard({ r }: { r: GexRow }) {
  if (!r.strike_ladder || r.strike_ladder.length === 0) return null
  return (
    <div className="bg-gray-900/60 border border-gray-800 rounded-xl px-3 py-2.5 min-w-[220px]">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-black text-white">{r.symbol}</span>
        <span className="text-[11px] text-gray-500">₹{r.cmp.toLocaleString('en-IN')}</span>
      </div>
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-gray-600">
            <th className="text-left font-medium pb-1">CE</th>
            <th className="text-center font-medium pb-1">Strike</th>
            <th className="text-right font-medium pb-1">PE</th>
          </tr>
        </thead>
        <tbody>
          {[...r.strike_ladder].reverse().map(rung => {
            const ceMoved = rung.call_oi_trend_label === 'BUILDING' || rung.call_oi_trend_label === 'UNWINDING'
            const peMoved = rung.put_oi_trend_label === 'BUILDING' || rung.put_oi_trend_label === 'UNWINDING'
            return (
              <tr key={rung.strike}
                className={`${rung.is_atm ? 'bg-sky-950/40' : ''}`}>
                <td className="py-1 text-left align-top">
                  <div className="flex flex-col gap-0.5 items-start">
                    <span className={ceMoved ? 'text-gray-500' : rung.is_call_wall ? 'text-amber-300 font-bold' : 'text-gray-400'}>{fmtOi(rung.call_oi)}</span>
                    <LadderMovePill pct={rung.call_oi_trend_pct} label={rung.call_oi_trend_label} />
                  </div>
                </td>
                <td className={`py-1 text-center font-semibold align-top ${rung.is_atm ? 'text-sky-300' : 'text-gray-300'}`}>
                  {fmtStrike(rung.strike)}{rung.is_atm && <span className="text-[9px] text-sky-500 ml-1">ATM</span>}
                </td>
                <td className="py-1 text-right align-top">
                  <div className="flex flex-col gap-0.5 items-end">
                    <span className={peMoved ? 'text-gray-500' : rung.is_put_wall ? 'text-amber-300 font-bold' : 'text-gray-400'}>{fmtOi(rung.put_oi)}</span>
                    <LadderMovePill pct={rung.put_oi_trend_pct} label={rung.put_oi_trend_label} />
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function OiTrendBadge({ label, pct }: { label: 'BUILDING' | 'UNWINDING' | 'STEADY' | null, pct: number | null }) {
  if (!label) return null
  const pctStr = pct !== null && pct !== undefined ? `${pct > 0 ? '+' : ''}${pct.toFixed(0)}%` : ''
  if (label === 'UNWINDING') {
    return (
      <span title="OI draining at the wall strike since open — wall dissolving, break looks real" className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-900/60 text-red-300 whitespace-nowrap">
        📉 UNWINDING {pctStr}
      </span>
    )
  }
  if (label === 'BUILDING') {
    return (
      <span title="OI still being added at the wall strike since open — wall being defended, rebound risk" className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-900/60 text-emerald-300 whitespace-nowrap">
        🧱 BUILDING {pctStr}
      </span>
    )
  }
  return (
    <span title="OI at the wall strike roughly flat since open" className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-800/70 text-gray-400 whitespace-nowrap">
      STEADY {pctStr}
    </span>
  )
}

// Wall velocity badge — Oct 9 2026. 'flat' (pinned, writers reloading at the
// same strike — squeeze likely absorbed) reads very differently from the
// wall strike actually stepping away from spot ('up' for a call wall
// retreating higher, 'down' for a put wall retreating lower). Kept
// deliberately terse (one glyph + tiny label) since it sits inline next to
// a stat value, not as its own card.
function WallVelocity({ trend, pinnedCount, kind }: { trend: 'flat' | 'up' | 'down' | null | undefined, pinnedCount?: number, kind: 'call' | 'put' | 'gex' }) {
  if (!trend) return null
  if (trend === 'flat') {
    return (
      <span title="Wall strike unchanged across recent refreshes — writers likely reloading right at this level rather than giving ground" className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-gray-500">
        <ArrowRight size={10} /> pinned{pinnedCount && pinnedCount > 2 ? ` ${pinnedCount}x` : ''}
      </span>
    )
  }
  // For a call wall, "up" (retreating higher, away from spot pushing up) is
  // the genuine-squeeze read; for a put wall, "down" is the equivalent. For
  // Net GEX, "down" (more negative) means the short-gamma condition is
  // deepening — the real accelerating setup.
  const isGenuine =
    (kind === 'call' && trend === 'up') ||
    (kind === 'put' && trend === 'down') ||
    (kind === 'gex' && trend === 'down')
  const Icon = trend === 'up' ? ArrowUp : ArrowDown
  return (
    <span title={isGenuine ? 'Moving away from spot across recent refreshes — a sign of a genuine squeeze, not just absorption' : 'Moving back toward neutral/spot across recent refreshes — the short-gamma condition is easing'}
      className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${isGenuine ? 'text-yellow-400' : 'text-gray-500'}`}>
      <Icon size={10} /> {isGenuine ? 'moving' : 'easing'}
    </span>
  )
}

// Delta Flow (Oct 9 2026): the GEX+DEX companion badge. Wall Velocity
// above tells you whether a wall is holding its ground or retreating;
// Delta Flow answers the question that caused today's "squeeze through
// the wall but no rally" confusion — whether dealers' net delta exposure
// near spot actually moved (real fresh hedge-buying pressure) or stayed
// flat despite the wall being crossed (writers reloading, absorbing the
// move as fast as it comes). Only meaningful in SHORT_GAMMA — null
// otherwise, same as the backend's own gating.
function DeltaFlow({ flow }: { flow: 'building' | 'absorbed' | null | undefined }) {
  if (!flow) return null
  if (flow === 'building') {
    return (
      <span title="Net delta exposure near spot is genuinely swinging with the move — real hedge-buying pressure, not just absorption" className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-yellow-400">
        <Zap size={10} /> delta building
      </span>
    )
  }
  return (
    <span title="Net delta exposure near spot has stayed flat even as price tests/crosses the wall — writers are likely reloading and absorbing the move rather than a real squeeze playing out" className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-gray-500">
      <ArrowRight size={10} /> delta absorbed
    </span>
  )
}

function StageBadge({ stage }: { stage: 'ACTIVE_SQUEEZE' | 'ON_THE_VERGE' | null }) {
  if (stage === 'ACTIVE_SQUEEZE') {
    return (
      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-yellow-500/90 text-black animate-pulse">
        🔥 ACTIVE SQUEEZE
      </span>
    )
  }
  if (stage === 'ON_THE_VERGE') {
    return (
      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-900/60 text-orange-300">
        ⏳ ON THE VERGE
      </span>
    )
  }
  return null
}

function IvRegimeBadge({ regime, ratio, atmIv, realizedVol }: { regime: 'RICH' | 'FAIR' | 'CHEAP' | null, ratio: number | null, atmIv?: number | null, realizedVol?: number | null }) {
  if (!regime) return null
  const ratioStr = ratio !== null ? ` ${ratio.toFixed(1)}x` : ''
  const numbers = (atmIv !== undefined && atmIv !== null && realizedVol !== undefined && realizedVol !== null)
    ? `ATM IV ${atmIv.toFixed(1)}% vs RV ${realizedVol.toFixed(1)}% — `
    : ''
  if (regime === 'RICH') {
    return (
      <span title={`${numbers}ATM IV is running well above realized vol — likely pricing in event risk (earnings, corporate action), expensive premium, and IV-crush risk on resolution. Not the clean mechanical squeeze setup.`}
        className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-900/50 text-amber-300 whitespace-nowrap">
        ⚠️ IV RICH{ratioStr}
      </span>
    )
  }
  if (regime === 'CHEAP') {
    return (
      <span title={`${numbers}ATM IV is at or below realized vol — the mechanically clean setup: real gamma amplification without paying a rich premium.`}
        className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-900/50 text-sky-300 whitespace-nowrap">
        💎 IV CHEAP{ratioStr}
      </span>
    )
  }
  return (
    <span title={`${numbers}ATM IV is roughly in line with realized vol.`} className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-800/70 text-gray-400 whitespace-nowrap">
      IV FAIR{ratioStr}
    </span>
  )
}

export default function GammaSqueeze() {
  const [watchlist, setWatchlist] = useState<GexRow[]>([])
  const [signals, setSignals]     = useState<GexRow[]>([])
  const [sortCol, setSortCol] = useState<string>('regime')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [asOf, setAsOf] = useState('')
  const [loading, setLoading]     = useState(true)
  const [error, setError]         = useState<string | null>(null)

  // Filters — shared across signal cards and the watchlist table
  const [search, setSearch] = useState('')
  const [regimeFilter, setRegimeFilter] = useState<RegimeFilter>('ALL')
  const [stageFilter, setStageFilter] = useState<StageFilter>('ALL')
  const [maxWallDist, setMaxWallDist] = useState<number>(100) // % — 100 = no filter
  const [confirmedOnly, setConfirmedOnly] = useState(false)
  const [ivFilter, setIvFilter] = useState<'ANY' | 'HIDE_RICH' | 'CHEAP_ONLY'>('ANY')
  const [page, setPage] = useState(1)
  const [showAllSignals, setShowAllSignals] = useState(false)

  const { priorityAlerts, marketOpen } = useAlerts()

  // priorityAlerts from context is a rolling top-20 window across the whole
  // day, so once more than 20 Near-Strike Unwind events fire, earlier ones
  // (the first stock of the morning, say) silently drop out even though
  // they're still logged. Pull the full day for this one signal directly so
  // this box doesn't lose stocks as the day goes on.
  const [unwindDayAlerts, setUnwindDayAlerts] = useState<typeof priorityAlerts>([])
  useEffect(() => {
    const fetchUnwindDay = () => {
      fetch('https://api.greeknova.com/alerts?signal=NEAR_STRIKE_UNWIND&limit=200')
        .then((r) => r.json())
        .then((j) => setUnwindDayAlerts(j.alerts || []))
        .catch(() => {})
    }
    fetchUnwindDay()
    const t = setInterval(fetchUnwindDay, 60 * 1000)
    return () => clearInterval(t)
  }, [])

  const nearStrikeAlerts = useMemo(() => {
    const merged = [
      ...unwindDayAlerts,
      ...priorityAlerts.filter(a => a.signal === 'NEAR_STRIKE_UNWIND' && !unwindDayAlerts.some(b => b.id === a.id)),
    ]
    return merged.sort((a, b) => b.id - a.id)
  }, [priorityAlerts, unwindDayAlerts])


  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`${API}/gamma-squeeze?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`Server returned ${res.status}`)
      const json = await res.json()
      setWatchlist(json.watchlist || [])
      setSignals(json.signals || [])
      setAsOf(json.as_of ? `${json.date ? json.date + ' ' : ''}${json.as_of}` : '')
    } catch (e: any) {
      console.error(e)
      setError(e?.message || 'Failed to load gamma exposure data')
    }
    setLoading(false)
  }, [])

  useEffect(() => { fetchData() }, [fetchData])
  const { enabled: autoOn, toggle: toggleAuto, countdownStr } = useAutoRefresh(fetchData, 5 * 60 * 1000, false)

  // Wall velocity — Oct 9 2026: whether the Call/Put Wall strike itself is
  // moving session-over-session, not just distance-to-wall. Scoped to the
  // three indices (matches what the backend's gex_regime_log tracks), and
  // refetched on the same cadence as the main data so it stays in sync.
  const [wallTrends, setWallTrends] = useState<Record<string, WallTrend>>({})
  const fetchWallTrends = useCallback(async () => {
    const symbols = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']
    try {
      const results = await Promise.all(
        symbols.map(s =>
          fetch(`${API}/gamma-wall-trend/${s}?t=${Date.now()}`, { cache: 'no-store' })
            .then(r => r.ok ? r.json() : null)
            .catch(() => null)
        )
      )
      const next: Record<string, WallTrend> = {}
      results.forEach((j, i) => { if (j && j.points) next[symbols[i]] = j })
      setWallTrends(next)
    } catch { /* best-effort — page works fine without trend data */ }
  }, [])
  useEffect(() => { fetchWallTrends() }, [fetchWallTrends])
  useAutoRefresh(fetchWallTrends, 5 * 60 * 1000, false)

  // Dec 21 2026: stock -> current gamma regime, shown as a tag on each Near-Strike Unwind card
  const regimeOf = useMemo(() => { const m: Record<string, string> = {}; watchlist.forEach(r => { m[r.symbol] = r.regime }); return m }, [watchlist])
  const shortGamma = watchlist.filter(r => r.regime === 'SHORT_GAMMA')
  const longGamma  = watchlist.filter(r => r.regime === 'LONG_GAMMA')
  const activeSqueezeCount = watchlist.filter(r => r.stage === 'ACTIVE_SQUEEZE').length
  const onVergeCount = watchlist.filter(r => r.stage === 'ON_THE_VERGE').length

  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(d => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortCol(col)
      setSortDir('desc')
    }
  }

  const searchTerm = search.trim().toUpperCase()
  const filtersActive = searchTerm !== '' || regimeFilter !== 'ALL' || stageFilter !== 'ALL' || maxWallDist < 100 || confirmedOnly || ivFilter !== 'ANY'

  const passesIvFilter = (r: GexRow) => {
    if (ivFilter === 'HIDE_RICH') return r.iv_regime !== 'RICH'
    if (ivFilter === 'CHEAP_ONLY') return r.iv_regime === 'CHEAP'
    return true
  }

  const filteredWatchlist = useMemo(() => {
    return watchlist.filter(r => {
      if (searchTerm && !r.symbol.includes(searchTerm)) return false
      if (regimeFilter !== 'ALL' && r.regime !== regimeFilter) return false
      if (stageFilter !== 'ALL' && r.stage !== stageFilter) return false
      if (maxWallDist < 100 && closestWallPct(r) > maxWallDist) return false
      if (confirmedOnly && !r.confirmed_by_alerts) return false
      if (!passesIvFilter(r)) return false
      return true
    })
  }, [watchlist, searchTerm, regimeFilter, stageFilter, maxWallDist, confirmedOnly, ivFilter])

  const sortedWatchlist = useMemo(() => {
    const arr = [...filteredWatchlist]
    arr.sort((a: any, b: any) => {
      let av = a[sortCol]
      let bv = b[sortCol]
      if (['pct_to_call_wall', 'pct_to_put_wall', 'pct_to_flip', 'net_gex_near_spot', 'net_gex_near_spot_rupees_cr'].includes(sortCol)) {
        av = Math.abs(av ?? 0)
        bv = Math.abs(bv ?? 0)
      }
      if (typeof av === 'string' && typeof bv === 'string') {
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
      }
      av = av ?? 0
      bv = bv ?? 0
      return sortDir === 'asc' ? av - bv : bv - av
    })
    return arr
  }, [filteredWatchlist, sortCol, sortDir])

  // Reset to page 1 whenever the filtered set or sort changes underneath the current page
  useEffect(() => { setPage(1) }, [searchTerm, regimeFilter, stageFilter, maxWallDist, confirmedOnly, ivFilter, sortCol, sortDir])

  const totalPages = Math.max(1, Math.ceil(sortedWatchlist.length / PAGE_SIZE))
  const pageSafe = Math.min(page, totalPages)
  const pagedWatchlist = sortedWatchlist.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE)

  const filteredSignals = useMemo(() => {
    return signals.filter(r => {
      if (searchTerm && !r.symbol.includes(searchTerm)) return false
      if (regimeFilter === 'LONG_GAMMA') return false // signals are always short-gamma
      if (stageFilter !== 'ALL' && r.stage !== stageFilter) return false
      if (confirmedOnly && !r.confirmed_by_alerts) return false
      if (!passesIvFilter(r)) return false
      return true
    })
  }, [signals, searchTerm, regimeFilter, stageFilter, confirmedOnly, ivFilter])

  // Active squeezes (already through the wall) surface above ones still on the verge
  const sortedSignals = useMemo(() => {
    const arr = [...filteredSignals]
    arr.sort((a, b) => {
      const rank = (r: GexRow) => (r.stage === 'ACTIVE_SQUEEZE' ? 0 : r.stage === 'ON_THE_VERGE' ? 1 : 2)
      return rank(a) - rank(b)
    })
    return arr
  }, [filteredSignals])

  const visibleSignals = showAllSignals ? sortedSignals : sortedSignals.slice(0, 8)

  // Stocks nearest to triggering (or already triggered) a squeeze, regardless of
  // page/pagination — this is the "what's about to move" quick-glance panel
  const [ctSortCol, setCtSortCol] = useState<string>('default')
  const [ctSortDir, setCtSortDir] = useState<'asc' | 'desc'>('asc')
  const handleCtSort = (col: string) => {
    if (ctSortCol === col) {
      setCtSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setCtSortCol(col)
      setCtSortDir('asc')
    }
  }

  const ladderStocks = useMemo(() => {
    const hasUnwind = (r: GexRow) =>
      (r.strike_ladder || []).some(k => k.call_oi_trend_label === 'UNWINDING' || k.put_oi_trend_label === 'UNWINDING')
    const biggestDrop = (r: GexRow) =>
      Math.min(
        0,
        ...(r.strike_ladder || [])
          .flatMap(k => [k.call_oi_trend_pct, k.put_oi_trend_pct])
          .filter((p): p is number => p !== null)
      )
    return [...watchlist]
      .filter(hasUnwind)
      .sort((a, b) => biggestDrop(a) - biggestDrop(b))  // biggest drop (most negative) first
      .slice(0, 12)
  }, [watchlist])

  const closestToTrigger = useMemo(() => {
    const rows = [...watchlist]
      .filter(r => r.regime === 'SHORT_GAMMA' && closestWallPct(r) <= 3)
      .filter(r => !confirmedOnly || r.confirmed_by_alerts)

    if (ctSortCol === 'default') {
      return rows
        .sort((a, b) => {
          const rank = (r: GexRow) => (r.stage === 'ACTIVE_SQUEEZE' ? 0 : r.stage === 'ON_THE_VERGE' ? 1 : 2)
          const rankDiff = rank(a) - rank(b)
          if (rankDiff !== 0) return rankDiff
          return closestWallPct(a) - closestWallPct(b)
        })
        .slice(0, 10)
    }

    const dir = ctSortDir === 'asc' ? 1 : -1
    const nullsLast = (v: number | null | undefined) => v === null || v === undefined
    return rows
      .sort((a, b) => {
        switch (ctSortCol) {
          case 'symbol':
            return dir * a.symbol.localeCompare(b.symbol)
          case 'stage': {
            const ra = CT_STAGE_RANK[a.stage ?? ''] ?? 2
            const rb = CT_STAGE_RANK[b.stage ?? ''] ?? 2
            return dir * (ra - rb)
          }
          case 'cmp':
            return dir * (a.cmp - b.cmp)
          case 'wall': {
            const wa = squeezeWallInfo(a).wallStrike, wb = squeezeWallInfo(b).wallStrike
            if (nullsLast(wa) && nullsLast(wb)) return 0
            if (nullsLast(wa)) return 1
            if (nullsLast(wb)) return -1
            return dir * (wa! - wb!)
          }
          case 'distance': {
            const da = squeezeWallInfo(a).dist, db = squeezeWallInfo(b).dist
            const absA = da === null ? 999 : Math.abs(da)
            const absB = db === null ? 999 : Math.abs(db)
            return dir * (absA - absB)
          }
          case 'bias':
            return dir * (a.bias ?? '').localeCompare(b.bias ?? '')
          case 'oi': {
            const oa = a.oi_trend_pct, ob = b.oi_trend_pct
            if (nullsLast(oa) && nullsLast(ob)) return 0
            if (nullsLast(oa)) return 1
            if (nullsLast(ob)) return -1
            return dir * (oa! - ob!)
          }
          default:
            return 0
        }
      })
      .slice(0, 10)
  }, [watchlist, confirmedOnly, ctSortCol, ctSortDir])

  const clearFilters = () => {
    setSearch('')
    setRegimeFilter('ALL')
    setStageFilter('ALL')
    setMaxWallDist(100)
    setConfirmedOnly(false)
    setIvFilter('ANY')
  }

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/gamma-squeeze" />
      <div className="max-w-6xl mx-auto px-6 py-8">

        {/* Header */}
        <div className="flex items-end justify-between mb-6 flex-wrap gap-3">
          <div>
            <h1 className="text-3xl font-black tracking-tight mb-1 flex items-center gap-2">
              <Zap size={26} className="text-yellow-400" /> Gamma Exposure
            </h1>
            <p className="text-gray-500 text-sm">
              Real dealer gamma per stock — Call Wall / Put Wall from IV-solved option gamma weighted by OI, and whether dealer hedging is currently amplifying or dampening moves
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={toggleAuto} className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border transition-all ${autoOn ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/60' : 'bg-gray-900/40 text-gray-500 border-gray-800'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${autoOn ? 'bg-emerald-400 animate-pulse' : 'bg-gray-600'}`}/>
              {autoOn ? countdownStr : 'Auto'}
            </button>
            <button onClick={fetchData} disabled={loading}
              className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-sm font-medium text-white rounded-lg border border-gray-700 disabled:opacity-50 transition-all">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>Refresh
            </button>
          </div>
        </div>

        {nearStrikeAlerts.length === 0 && !marketOpen && (
          <div className="mb-5 bg-gray-900/20 border border-gray-800 rounded-2xl p-4 flex items-center gap-2 text-xs text-gray-500">
            <span className="text-sm">💤</span>
            Market closed — no live Near-Strike Unwind signals today. This panel fills in during market hours; it's not missing data, there's just nothing happening right now.
          </div>
        )}

        {nearStrikeAlerts.length > 0 && (
          <div className="mb-5 bg-fuchsia-950/25 border-2 border-fuchsia-500/50 rounded-2xl p-4">
            <h2 className="text-sm font-black text-fuchsia-300 flex items-center gap-2 mb-2">
              💥 Near-Strike Unwind — a wall is breaking right now
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[420px] overflow-y-auto pr-1">
              {nearStrikeAlerts.map(alert => (
                <div key={alert.id} className="flex items-start gap-2 bg-fuchsia-950/30 border border-fuchsia-500/40 rounded-xl px-3 py-2">
                  <span className="text-base flex-shrink-0">💥</span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-black text-white">{alert.symbol}</span>
                      {alert.strike && <span className="text-xs font-bold text-amber-400">{alert.strike}</span>}
                      {alert.optionType && (
                        <span className={`text-[10px] font-bold px-1 py-0.5 rounded ${alert.optionType === 'CE' ? 'bg-red-950/50 text-red-400' : 'bg-emerald-950/50 text-emerald-400'}`}>
                          {alert.optionType}
                        </span>
                      )}
                      {regimeOf[alert.symbol] === 'SHORT_GAMMA' && (
                        <span title="Short gamma: dealer hedging tends to amplify moves in this stock" className="text-[10px] font-bold px-1 py-0.5 rounded bg-red-950/60 border border-red-800/60 text-red-300">🔴 Short γ</span>
                      )}
                      {regimeOf[alert.symbol] === 'LONG_GAMMA' && (
                        <span title="Long gamma: dealer hedging tends to dampen moves (pinning) in this stock" className="text-[10px] font-bold px-1 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/60 text-emerald-300">🟢 Long γ</span>
                      )}
                    </div>
                    <p className="text-[11px] text-fuchsia-100/80 leading-snug line-clamp-2">{alert.message}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {asOf && (
          <p className="text-xs text-gray-600 mb-5">As of {asOf} IST · nearest active expiry per stock · walls & regime computed from IV-implied gamma × OI across the live chain</p>
        )}

        {error && (
          <div className="mb-4 bg-red-950/30 border border-red-800/40 rounded-xl px-4 py-3 text-sm text-red-400">
            {error}
          </div>
        )}

        {!loading && !error && watchlist.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-5">
            <button onClick={() => setStageFilter(stageFilter === 'ACTIVE_SQUEEZE' ? 'ALL' : 'ACTIVE_SQUEEZE')}
              className={`text-left bg-yellow-500/10 border rounded-xl px-4 py-3 transition-all ${stageFilter === 'ACTIVE_SQUEEZE' ? 'border-yellow-400' : 'border-yellow-600/40 hover:border-yellow-500/70'}`}>
              <p className="text-[10px] text-yellow-500 uppercase tracking-wide mb-1">🔥 Active Squeeze</p>
              <p className="text-lg font-black text-yellow-400">{activeSqueezeCount}</p>
            </button>
            <button onClick={() => setStageFilter(stageFilter === 'ON_THE_VERGE' ? 'ALL' : 'ON_THE_VERGE')}
              className={`text-left bg-orange-950/30 border rounded-xl px-4 py-3 transition-all ${stageFilter === 'ON_THE_VERGE' ? 'border-orange-400' : 'border-orange-900/40 hover:border-orange-700/60'}`}>
              <p className="text-[10px] text-orange-500 uppercase tracking-wide mb-1">⏳ On The Verge</p>
              <p className="text-lg font-black text-orange-400">{onVergeCount}</p>
            </button>
            <button onClick={() => setStageFilter('ALL')}
              className={`text-left bg-gray-900/30 border rounded-xl px-4 py-3 transition-all ${stageFilter === 'ALL' ? 'border-gray-500' : 'border-gray-800 hover:border-gray-600'}`}>
              <p className="text-[10px] text-gray-500 uppercase tracking-wide mb-1">Squeeze Signals</p>
              <p className="text-lg font-black text-white">{signals.length}</p>
            </button>
            <button onClick={() => setRegimeFilter(regimeFilter === 'SHORT_GAMMA' ? 'ALL' : 'SHORT_GAMMA')}
              className={`text-left bg-red-950/30 border rounded-xl px-4 py-3 transition-all ${regimeFilter === 'SHORT_GAMMA' ? 'border-red-500' : 'border-red-900/40 hover:border-red-700/60'}`}>
              <p className="text-[10px] text-red-600 uppercase tracking-wide mb-1">Short Gamma — Amplifying</p>
              <p className="text-lg font-black text-red-400">{shortGamma.length}</p>
            </button>
            <button onClick={() => setRegimeFilter(regimeFilter === 'LONG_GAMMA' ? 'ALL' : 'LONG_GAMMA')}
              className={`text-left bg-emerald-950/30 border rounded-xl px-4 py-3 transition-all ${regimeFilter === 'LONG_GAMMA' ? 'border-emerald-500' : 'border-emerald-900/40 hover:border-emerald-700/60'}`}>
              <p className="text-[10px] text-emerald-600 uppercase tracking-wide mb-1">Long Gamma — Pinning</p>
              <p className="text-lg font-black text-emerald-400">{longGamma.length}</p>
            </button>
          </div>
        )}

        {/* Closest to Trigger — always visible, no scrolling/paging needed */}
        {!loading && !error && closestToTrigger.length > 0 && (
          <div className="mb-6">
            <h2 className="text-sm font-black text-gray-300 mb-1 flex items-center gap-2">
              🎯 Closest to Trigger
            </h2>
            <p className="text-xs text-gray-600 mb-3">
              Short-gamma stocks nearest their wall right now (within 3%), closest first — the ones most likely to flip stage on the next move.
            </p>
            <div className="overflow-x-auto rounded-xl border border-gray-800">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-900/60 text-gray-500 text-left">
                    <SortTh label="Stock" col="symbol" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <SortTh label="Stage" col="stage" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <th className="px-3 py-2 font-semibold">IV / RV</th>
                    <th className="px-3 py-2 font-semibold">Flip</th>
                    <SortTh label="CMP" col="cmp" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <SortTh label="Wall" col="wall" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <SortTh label="Distance" col="distance" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <SortTh label="Bias" col="bias" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <SortTh label="OI @ Wall" col="oi" sortCol={ctSortCol} sortDir={ctSortDir} onSort={handleCtSort} />
                    <th className="px-3 py-2 font-semibold">Runway</th>
                  </tr>
                </thead>
                <tbody>
                  {closestToTrigger.map(r => {
                    const { wallStrike, wallSide, dist } = squeezeWallInfo(r)
                    return (
                      <tr key={r.symbol} className={`border-t border-gray-800/60 hover:bg-gray-900/30 ${r.stage === 'ACTIVE_SQUEEZE' ? 'bg-yellow-500/5' : ''}`}>
                        <td className="px-3 py-2 font-bold text-white">
                          {r.symbol}<SymbolResult symbol={r.symbol} />
                          {r.confirmed_by_alerts && <CheckCircle2 size={11} className="inline ml-1.5 text-sky-400" />}
                        </td>
                        <td className="px-3 py-2"><StageBadge stage={r.stage} /></td>
                        <td className="px-3 py-2"><IvRegimeBadge regime={r.iv_regime} ratio={r.iv_rv_ratio} atmIv={r.atm_iv} realizedVol={r.realized_vol} /></td>
                        <td className="px-3 py-2">
                          {r.pct_to_flip !== null ? (
                            <span className={`font-bold ${Math.abs(r.pct_to_flip) <= 1.5 ? 'text-yellow-400' : 'text-gray-400'}`}>
                              {r.pct_to_flip > 0 ? '+' : ''}{r.pct_to_flip.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-gray-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-300">₹{r.cmp.toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-gray-300">{fmtStrike(wallStrike)} {wallSide}</td>
                        <td className="px-3 py-2">
                          <span className="text-orange-400 font-bold">
                            {dist !== null ? `${dist > 0 ? '+' : ''}${dist.toFixed(1)}%` : '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${r.bias === 'BULLISH' ? 'bg-emerald-900/60 text-emerald-400' : r.bias === 'BEARISH' ? 'bg-red-900/60 text-red-400' : 'bg-gray-800 text-gray-400'}`}>
                            {r.bias ?? '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <OiTrendBadge label={r.oi_trend_label} pct={r.oi_trend_pct} />
                        </td>
                        <td className="px-3 py-2">
                          {r.next_wall_strike !== null && r.runway_pct !== null ? (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${r.runway_clear ? 'bg-emerald-900/60 text-emerald-400' : 'bg-red-900/60 text-red-400'}`}>
                              {r.runway_clear ? 'CLEAR' : 'BLOCKED'} · {fmtStrike(r.next_wall_strike)} ({runwaySign(r.runway_pct)}{Math.abs(r.runway_pct).toFixed(1)}%)
                            </span>
                          ) : (
                            <span className="text-gray-600">—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Filter bar */}
        {!loading && !error && watchlist.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-6 bg-gray-900/20 border border-gray-800/40 rounded-xl px-3 py-2.5">
            <div className="relative flex-1 min-w-[160px]">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-600" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search symbol…"
                className="w-full bg-gray-900/60 border border-gray-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-gray-600"
              />
            </div>
            <div className="flex items-center gap-1 bg-gray-900/60 border border-gray-800 rounded-lg p-0.5">
              {(['ALL', 'SHORT_GAMMA', 'LONG_GAMMA'] as RegimeFilter[]).map(opt => (
                <button key={opt} onClick={() => setRegimeFilter(opt)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                    regimeFilter === opt
                      ? opt === 'SHORT_GAMMA' ? 'bg-red-900/60 text-red-300' : opt === 'LONG_GAMMA' ? 'bg-emerald-900/60 text-emerald-300' : 'bg-gray-700 text-white'
                      : 'text-gray-500 hover:text-gray-300'
                  }`}>
                  {opt === 'ALL' ? 'All' : opt === 'SHORT_GAMMA' ? 'Short' : 'Long'}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-gray-500">
              Within
              <select
                value={maxWallDist}
                onChange={e => setMaxWallDist(Number(e.target.value))}
                className="bg-gray-900/60 border border-gray-800 rounded-lg px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-gray-600"
              >
                <option value={100}>any distance</option>
                <option value={5}>5%</option>
                <option value={3}>3%</option>
                <option value={1.5}>1.5%</option>
                <option value={1}>1%</option>
                <option value={0.5}>0.5%</option>
              </select>
              of a wall
            </label>
            <button onClick={() => setConfirmedOnly(v => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all ${
                confirmedOnly ? 'bg-sky-900/50 text-sky-300 border-sky-700/60' : 'bg-gray-900/60 text-gray-500 border-gray-800 hover:text-gray-300'
              }`}>
              <CheckCircle2 size={12} /> Confirmed by order flow
            </button>
            <div className="flex items-center gap-1 bg-gray-900/60 border border-gray-800 rounded-lg p-0.5">
              {([
                { key: 'ANY', label: 'Any IV' },
                { key: 'HIDE_RICH', label: '⚠️ Hide rich' },
                { key: 'CHEAP_ONLY', label: '💎 Cheap only' },
              ] as const).map(opt => (
                <button key={opt.key} onClick={() => setIvFilter(opt.key)}
                  title={
                    opt.key === 'HIDE_RICH' ? 'Hide names where ATM IV is running well above realized vol — likely event risk / expensive premium rather than a clean mechanical squeeze'
                    : opt.key === 'CHEAP_ONLY' ? 'Show only names where ATM IV is at or below realized vol — the mechanically clean setup, without an inflated premium'
                    : undefined
                  }
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all whitespace-nowrap ${
                    ivFilter === opt.key
                      ? opt.key === 'HIDE_RICH' ? 'bg-amber-900/60 text-amber-300' : opt.key === 'CHEAP_ONLY' ? 'bg-sky-900/60 text-sky-300' : 'bg-gray-700 text-white'
                      : 'text-gray-500 hover:text-gray-300'
                  }`}>
                  {opt.label}
                </button>
              ))}
            </div>
            {filtersActive && (
              <button onClick={clearFilters} className="flex items-center gap-1 text-[11px] text-gray-500 hover:text-white px-2 py-1.5">
                <X size={12} /> Clear
              </button>
            )}
            <span className="ml-auto text-[11px] text-gray-600">{filteredWatchlist.length} of {watchlist.length} stocks</span>
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-28 bg-gray-900/30 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : !error && filteredSignals.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 border border-gray-800/50 rounded-2xl mb-8">
            <div className="text-4xl mb-4">⚡</div>
            <p className="text-gray-500">{signals.length === 0 ? 'No squeeze signals right now' : 'No squeeze signals match your filters'}</p>
            <p className="text-gray-700 text-xs mt-1">
              {signals.length === 0
                ? "Nothing is both in a short-gamma regime and pressing into its call or put wall — check the watchlist below for what's closest"
                : 'Try clearing the search or regime filter above'}
            </p>
          </div>
        ) : (
          <div className="mb-8">
            <div className="space-y-3">
              {visibleSignals.map(r => (
                <div key={r.symbol}
                  className={`rounded-xl border p-4 ${r.stage === 'ACTIVE_SQUEEZE' ? 'ring-1 ring-yellow-500/40' : ''} ${r.bias === 'BULLISH' ? 'bg-emerald-950/20 border-emerald-900/40' : 'bg-red-950/20 border-red-900/40'}`}>
                  <div className="flex items-start justify-between flex-wrap gap-2 mb-2">
                    <div>
                      <p className="font-black text-white text-sm flex items-center flex-wrap gap-1.5">
                        {r.symbol}<SymbolResult symbol={r.symbol} />
                        <StageBadge stage={r.stage} />
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${r.bias === 'BULLISH' ? 'bg-emerald-900/60 text-emerald-400' : 'bg-red-900/60 text-red-400'}`}>
                          {r.bias}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-900/40 text-red-400">
                          SHORT GAMMA
                        </span>
                        {r.confirmed_by_alerts && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-900/50 text-sky-300">
                            <CheckCircle2 size={11} /> Confirmed by live order flow
                          </span>
                        )}
                        <IvRegimeBadge regime={r.iv_regime} ratio={r.iv_rv_ratio} atmIv={r.atm_iv} realizedVol={r.realized_vol} />
                        <DeltaFlow flow={wallTrends[r.symbol]?.delta_flow} />
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">{r.label}</p>
                      {r.squeeze_strike !== null && (
                        <p className="text-xs mt-1 flex items-center flex-wrap gap-1.5">
                          <span className="text-gray-600">Strike being squeezed: </span>
                          <span className="font-bold text-yellow-400">{fmtStrike(r.squeeze_strike)} {r.squeeze_option_type}</span>
                          <OiTrendBadge label={r.oi_trend_label} pct={r.oi_trend_pct} />
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-gray-500 uppercase tracking-wide">Spot (CMP)</p>
                      <p className="text-xl font-black text-yellow-400">₹{r.cmp.toLocaleString('en-IN')}</p>
                    </div>
                  </div>
                  <p className="text-xs text-gray-400 mb-3">{r.desc}</p>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
                    <div>
                      <p className="text-gray-600 flex items-center gap-1.5">Call Wall <WallVelocity trend={wallTrends[r.symbol]?.call_wall_trend} pinnedCount={wallTrends[r.symbol]?.call_wall_pinned_count} kind="call" /></p>
                      <p className="text-white font-semibold">{fmtStrike(r.call_wall_strike)}</p>
                      <p className="text-gray-500">{r.pct_to_call_wall !== null ? `${r.pct_to_call_wall > 0 ? '+' : ''}${r.pct_to_call_wall.toFixed(1)}% away` : '—'}</p>
                    </div>
                    <div>
                      <p className="text-gray-600 flex items-center gap-1.5">Put Wall <WallVelocity trend={wallTrends[r.symbol]?.put_wall_trend} kind="put" /></p>
                      <p className="text-white font-semibold">{fmtStrike(r.put_wall_strike)}</p>
                      <p className="text-gray-500">{r.pct_to_put_wall !== null ? `${r.pct_to_put_wall > 0 ? '+' : ''}${r.pct_to_put_wall.toFixed(1)}% away` : '—'}</p>
                    </div>
                    <div>
                      <p className="text-gray-600">Flip Point</p>
                      <p className="text-white font-semibold">{fmtStrike(r.flip_point)}</p>
                      <p className="text-gray-500">
                        nearby: {fmtStrike(r.local_flip_point)}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-600 flex items-center gap-1.5">Net GEX (near spot) <WallVelocity trend={wallTrends[r.symbol]?.net_gex_trend} kind="gex" /></p>
                      <p className={`font-semibold ${r.net_gex_near_spot < 0 ? 'text-red-400' : 'text-emerald-400'}`}>{fmtNum(r.net_gex_near_spot)}</p>
                    </div>
                    <div>
                      <p className="text-gray-600">Days to Expiry</p>
                      <p className="text-white font-semibold">{r.days_to_expiry ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-gray-600">IV vs RV</p>
                      <p className="text-white font-semibold">{r.atm_iv !== null ? `${r.atm_iv.toFixed(0)}%` : '—'} / {r.realized_vol !== null ? `${r.realized_vol.toFixed(0)}%` : '—'}</p>
                    </div>
                  </div>
                  {r.confirmations.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-gray-800/60">
                      <p className="text-[10px] text-sky-400 uppercase tracking-wide mb-1.5">Live order-flow confirmation at this strike</p>
                      <div className="flex flex-wrap gap-2">
                        {r.confirmations.map((c, i) => (
                          <span key={i} className="text-[11px] bg-sky-950/40 border border-sky-900/50 text-sky-300 rounded-lg px-2 py-1">
                            {c.signal || 'Alert'}
                            {c.oi_pct !== null ? ` · OI ${c.oi_pct > 0 ? '+' : ''}${c.oi_pct}%` : ''}
                            {c.vol_pct !== null ? ` · Vol ${c.vol_pct > 0 ? '+' : ''}${c.vol_pct}%` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {filteredSignals.length > 8 && (
              <button onClick={() => setShowAllSignals(v => !v)}
                className="mt-3 text-xs font-semibold text-gray-400 hover:text-white px-3 py-1.5 rounded-lg border border-gray-800 hover:border-gray-600 transition-all">
                {showAllSignals ? 'Show fewer' : `Show all ${filteredSignals.length} signals`}
              </button>
            )}
          </div>
        )}

        {/* Watchlist — every stock's gamma profile */}
        {!loading && watchlist.length > 0 && (
          <div className="mt-2">
            <h2 className="text-sm font-black text-gray-300 mb-1 flex items-center gap-2">
              👀 Watchlist — Gamma Profile by Stock
            </h2>
            <p className="text-xs text-gray-600 mb-3">
              Every stock's call wall, put wall, flip point and current gamma regime. Click any column header to sort, or use the filters above to narrow the list.
            </p>
            {sortedWatchlist.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 border border-gray-800/50 rounded-xl">
                <p className="text-gray-500 text-sm">No stocks match your filters</p>
                <button onClick={clearFilters} className="mt-2 text-xs text-gray-400 hover:text-white underline">Clear filters</button>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto rounded-xl border border-gray-800">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-gray-900/60 text-gray-500 text-left">
                        <SortTh label="Stock" col="symbol" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Stage</th>
                        <SortTh label="CMP" col="cmp" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="Call Wall" col="call_wall_strike" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="% to Call Wall" col="pct_to_call_wall" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="Put Wall" col="put_wall_strike" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="% to Put Wall" col="pct_to_put_wall" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="Flip Point" col="flip_point" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="Net GEX" col="net_gex_near_spot" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="Notional GEX" col="net_gex_near_spot_rupees_cr" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="IV / RV" col="iv_rv_ratio" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                        <SortTh label="Regime" col="regime" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {pagedWatchlist.map(w => (
                        <tr key={w.symbol} className={`border-t border-gray-800/60 hover:bg-gray-900/30 ${w.stage === 'ACTIVE_SQUEEZE' ? 'bg-yellow-500/5' : ''}`}>
                          <td className="px-3 py-2 font-bold text-white">
                            {w.symbol}
                            {w.squeeze_strike !== null && (
                              <span className="block text-[10px] font-normal text-gray-500">@ {fmtStrike(w.squeeze_strike)} {w.squeeze_option_type}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1 flex-wrap">
                              <StageBadge stage={w.stage} />
                              {w.confirmed_by_alerts && <CheckCircle2 size={12} className="text-sky-400" />}
                            </div>
                            {w.stage === 'ACTIVE_SQUEEZE' && <div className="mt-1"><OiTrendBadge label={w.oi_trend_label} pct={w.oi_trend_pct} /></div>}
                            <div className="mt-1"><DeltaFlow flow={wallTrends[w.symbol]?.delta_flow} /></div>
                          </td>
                          <td className="px-3 py-2 text-gray-300">₹{w.cmp.toLocaleString('en-IN')}</td>
                          <td className="px-3 py-2 text-gray-300">
                            <span className="inline-flex items-center gap-1.5">{fmtStrike(w.call_wall_strike)} <WallVelocity trend={wallTrends[w.symbol]?.call_wall_trend} pinnedCount={wallTrends[w.symbol]?.call_wall_pinned_count} kind="call" /></span>
                          </td>
                          <td className="px-3 py-2">
                            <span className={w.pct_to_call_wall !== null && Math.abs(w.pct_to_call_wall) <= 1.5 ? 'text-orange-400 font-bold' : 'text-gray-400'}>
                              {w.pct_to_call_wall !== null ? `${w.pct_to_call_wall > 0 ? '+' : ''}${w.pct_to_call_wall.toFixed(1)}%` : '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-300">
                            <span className="inline-flex items-center gap-1.5">{fmtStrike(w.put_wall_strike)} <WallVelocity trend={wallTrends[w.symbol]?.put_wall_trend} kind="put" /></span>
                          </td>
                          <td className="px-3 py-2">
                            <span className={w.pct_to_put_wall !== null && Math.abs(w.pct_to_put_wall) <= 1.5 ? 'text-orange-400 font-bold' : 'text-gray-400'}>
                              {w.pct_to_put_wall !== null ? `${w.pct_to_put_wall > 0 ? '+' : ''}${w.pct_to_put_wall.toFixed(1)}%` : '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-400">
                            {fmtStrike(w.flip_point)}
                            {w.local_flip_point !== null && (
                              <span className="block text-[10px] text-gray-600">nearby: {fmtStrike(w.local_flip_point)}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              <span className={w.net_gex_near_spot < 0 ? 'text-red-400' : 'text-emerald-400'}>{fmtNum(w.net_gex_near_spot)}</span>
                              <WallVelocity trend={wallTrends[w.symbol]?.net_gex_trend} kind="gex" />
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            {w.net_gex_near_spot_rupees_cr !== null ? (
                              <span className={`font-bold ${w.net_gex_near_spot_rupees_cr < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                                {fmtRupeesCr(w.net_gex_near_spot_rupees_cr)}
                              </span>
                            ) : (
                              <span className="text-gray-600" title="No live lot size for this symbol yet">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <IvRegimeBadge regime={w.iv_regime} ratio={w.iv_rv_ratio} atmIv={w.atm_iv} realizedVol={w.realized_vol} />
                          </td>
                          <td className="px-3 py-2">
                            <span className={`font-bold px-2 py-0.5 rounded-full text-[10px] ${w.regime === 'SHORT_GAMMA' ? 'bg-red-900/40 text-red-400' : 'bg-emerald-900/40 text-emerald-400'}`}>
                              {w.regime === 'SHORT_GAMMA' ? 'SHORT' : 'LONG'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 && (
                  <div className="flex items-center justify-between mt-3 text-xs text-gray-500">
                    <span>Showing {(pageSafe - 1) * PAGE_SIZE + 1}–{Math.min(pageSafe * PAGE_SIZE, sortedWatchlist.length)} of {sortedWatchlist.length}</span>
                    <div className="flex items-center gap-1">
                      <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={pageSafe === 1}
                        className="px-2.5 py-1 rounded-md border border-gray-800 hover:border-gray-600 disabled:opacity-30 disabled:hover:border-gray-800">
                        Prev
                      </button>
                      <span className="px-2 text-gray-400">{pageSafe} / {totalPages}</span>
                      <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={pageSafe === totalPages}
                        className="px-2.5 py-1 rounded-md border border-gray-800 hover:border-gray-600 disabled:opacity-30 disabled:hover:border-gray-800">
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="mt-6 bg-gray-900/20 border border-gray-800/40 rounded-xl p-4">
          <p className="text-xs text-gray-600 leading-relaxed">
            <span className="text-gray-400 font-semibold">How to read (Gamma Exposure): </span>
            For every stock we back out implied volatility from each strike's live premium, compute that strike's Black-Scholes gamma, and weight it by
            open interest across the whole nearest-expiry chain. The <span className="text-gray-400">Call Wall</span> and <span className="text-gray-400">Put Wall</span> are
            the strikes carrying the most gamma-weighted OI on each side — real dealer hedging concentration, not just raw OI — and tend to act as resistance /
            support respectively. <span className="text-gray-400">Regime</span> is whether dealers are net <span className="text-red-400">short gamma</span> (their
            hedging amplifies moves — buying into strength, selling into weakness) or net <span className="text-emerald-400">long gamma</span> (hedging dampens
            moves, price tends to pin) right now, read from the gamma balance near the current spot. A squeeze fires when a stock is short-gamma AND spot is
            pressing into its call or put wall: <span className="text-orange-400 font-semibold">⏳ On The Verge</span> means the wall is still ahead and price is
            approaching it, <span className="text-yellow-400 font-semibold">🔥 Active Squeeze</span> means price has already pushed through the wall and the move
            may still be accelerating. A <span className="text-sky-400">Confirmed by live order flow</span> tag means the live Alerts feed picked up a real OI/volume
            event at that exact strike in the last 45 minutes — the modeled squeeze lining up with actual order flow, not just the math.
            Net GEX is shown in relative "gamma × OI" units — exactly right for comparing walls and regime within one stock. <span className="text-gray-400">Notional GEX</span> converts
            that into real rupees (gamma × OI × live lot size × spot² × 1%), so it's the one to use for ranking squeeze magnitude across different stocks — a bigger notional number
            means a bigger dealer-hedging flow for the same 1% move, regardless of share price or lot size. <span className="text-amber-300">IV / RV</span> compares ATM implied vol to the
            stock's own 10-session realized vol — <span className="text-amber-300">⚠️ IV RICH</span> means the option premium is pricing in more move than the stock's actually been making
            (often event risk like earnings, and expensive besides), while <span className="text-sky-300">💎 IV CHEAP</span> is the mechanically clean setup: real gamma amplification without
            an inflated premium or IV-crush risk on resolution · Not investment advice
          </p>
        </div>
      </div>
    </div>
  )
}

function SortTh({ label, col, sortCol, sortDir, onSort }: {
  label: string
  col: string
  sortCol: string
  sortDir: 'asc' | 'desc'
  onSort: (col: string) => void
}) {
  const active = sortCol === col
  return (
    <th
      onClick={() => onSort(col)}
      className={`px-3 py-2 font-semibold cursor-pointer select-none whitespace-nowrap hover:text-white transition-colors ${active ? 'text-white' : ''}`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {active ? (
          sortDir === 'desc' ? <ArrowDown size={11} /> : <ArrowUp size={11} />
        ) : (
          <span className="w-[11px]" />
        )}
      </span>
    </th>
  )
}
