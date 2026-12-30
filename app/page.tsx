'use client'
import { SECTOR_MAP } from '@/lib/sectors'
import Navbar from '@/components/Navbar'
export const dynamic = 'force-dynamic'
import { useEffect, useState, useRef } from 'react'
import { supabase, getSessionCached } from '@/lib/supabase'
import { TrendingUp, TrendingDown, Minus, RefreshCw, Clock, Database, Search, X, Zap, Eye, Moon, ChevronDown, ChevronUp, Flame, BarChart2, Volume2 } from 'lucide-react'
import { useAutoRefresh } from "@/lib/useAutoRefresh"
import PulseFeedDashboard from '@/components/PulseFeedDashboard'
import PulseNowStrip from '@/components/PulseNowStrip'
import PulseScreens from '@/components/PulseScreens'
import DataStatusTag, { useDataStatus, finalStamp } from '@/components/DataStatusTag'
import DiwaliVibe, { Diya } from '@/components/DiwaliVibe'
import { XmasTree } from '@/components/ChristmasVibe'

import { ALL_SYMBOLS as _CANON_SYMBOLS } from '@/lib/symbols'
import { reconnectDelay } from '@/lib/reconnect'
const API = 'https://api.greeknova.com'

const ALL_SYMBOLS = _CANON_SYMBOLS

// Oct 15 2026: fix for the homepage getting stuck on its loading skeleton
// indefinitely -- traced to /oi-pulse occasionally never responding at all
// during market hours (confirmed live: showed "pending" in the network
// panel, no response, no error) rather than failing fast. The Sep 12 2026
// fix below (Promise.allSettled) only protects against a fetch REJECTING;
// it still waits forever for one that never settles either way. A plain
// fetch() has no built-in timeout, so one hung request blocked
// setLoading(false) for the whole page. Every fetch that feeds that
// Promise.allSettled now races against this timeout instead.
function fetchWithTimeout(url: string, ms = 8000): Promise<Response> {
  const controller = new AbortController()
  const t = setTimeout(() => controller.abort(), ms)
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(t))
}

// A server error (5xx) counts as "no answer", so it is tried again like a dropped connection.
function answerOrThrow(r: Response) {
  if (r.status >= 500) throw new Error('server error ' + r.status)
  return r.json()
}

// Oct 10 2026: Pulse homepage's card row is deliberately the 3 most-liquid
// indices only, not every tracked index -- FINNIFTY and MIDCPNIFTY are
// thinner and stay off this glance view by Manish's call (they're still
// fully live on every other page: Gamma Exposure, GEX chart, OI Profile,
// Vega, etc).
const PULSE_CARD_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'SENSEX']

interface OIRecord { symbol:string; strike:number; option_type:string; oi:number; volume:number; last_price:number; timestamp:string; expiry?:string }
interface IndexAnalysis { symbol:string; pcr:number; totalCEOI:number; totalPEOI:number; maxPain:number; posture:'BULLISH'|'BEARISH'|'NEUTRAL'; postureStrength:number; topCEStrike:number; topPEStrike:number; pcrNear?:number }
interface CPRRow { symbol:string; tc:number; bc:number; pivot:number; width_pct:number; width_label:string; width_color:string; width_emoji:string; cpr_trend:string; is_virgin:boolean; cpr_position:string; position_label:string; cmp:number; last_cmp?:number; has_oi_signal?:boolean; confluence?:boolean; width_pts?:number }
interface PulseStock { symbol:string; cmp:number; oi_chg_pct:number; price_chg_pct:number; signal:string; label:string; confluence?:boolean; width_pct?:number; width_pts?:number; width_emoji?:string; cpr_position?:string; has_oi_signal?:boolean; oi_now?:number; oi_prev?:number; vol_surge?:boolean; vol_ratio?:number; week52_high?:number; pct_from_52w_high?:number; at_52w_high?:boolean; oi_comb?:number|null }

// ── Sector Performance ────────────────────────────────────────────────────────

function getSectorPerf(stocks: PulseStock[]) {
  return Object.entries(SECTOR_MAP).map(([sector, symbols]) => {
    const members = stocks.filter(s => symbols.includes(s.symbol) && s.price_chg_pct != null)
    if (!members.length) return { sector, avg: 0, count: 0 }
    const avg = members.reduce((sum, s) => sum + (s.price_chg_pct || 0), 0) / members.length
    return { sector, avg: parseFloat(avg.toFixed(2)), count: members.length }
  }).sort((a, b) => b.avg - a.avg)
}

function fmtOI(n: number) {
  const abs = Math.abs(n)
  if (abs >= 10000000) return `${(n/10000000).toFixed(2)}Cr`
  if (abs >= 100000) return `${(n/100000).toFixed(1)}L`
  return n.toLocaleString()
}

function analyzeIndex(data: OIRecord[], symbol: string, cmp: number = 0): IndexAnalysis | null {
  const allRows = data.filter(d => d.symbol === symbol)
  if (!allRows.length) return null
  const expiries = [...new Set(allRows.map(d => d.expiry).filter(Boolean))].sort() as string[]
  const nearestExpiry = expiries[0]
  const rows = nearestExpiry ? allRows.filter(d => d.expiry === nearestExpiry) : allRows
  const ce = rows.filter(d => d.option_type === 'CE')
  const pe = rows.filter(d => d.option_type === 'PE')
  const strikes_sorted = [...new Set(rows.map(d => d.strike))].sort((a, b) => a - b)
  let totalCEOI: number, totalPEOI: number
  if (cmp > 0 && strikes_sorted.length > 0) {
    const atmStrike = strikes_sorted.reduce((a, b) => Math.abs(b - cmp) < Math.abs(a - cmp) ? b : a)
    const atmIdx = strikes_sorted.indexOf(atmStrike)
    const pcrStrikeSet = new Set(strikes_sorted.slice(Math.max(0, atmIdx - 10), atmIdx + 11))
    totalCEOI = ce.filter(d => pcrStrikeSet.has(d.strike)).reduce((s, d) => s + d.oi, 0)
    totalPEOI = pe.filter(d => pcrStrikeSet.has(d.strike)).reduce((s, d) => s + d.oi, 0)
  } else {
    totalCEOI = ce.reduce((s, d) => s + d.oi, 0)
    totalPEOI = pe.reduce((s, d) => s + d.oi, 0)
  }
  const pcr = totalCEOI > 0 ? totalPEOI / totalCEOI : 0
  const allStrikes = strikes_sorted
  let maxPain = allStrikes[0] || 0, minLoss = Infinity
  for (const s of allStrikes) {
    let loss = 0
    ce.forEach(r => { if (s > r.strike) loss += (s - r.strike) * r.oi })
    pe.forEach(r => { if (s < r.strike) loss += (r.strike - s) * r.oi })
    if (loss < minLoss) { minLoss = loss; maxPain = s }
  }
  const topCE = [...ce].sort((a, b) => b.oi - a.oi)[0]
  const topPE = [...pe].sort((a, b) => b.oi - a.oi)[0]
  let posture: 'BULLISH'|'BEARISH'|'NEUTRAL' = 'NEUTRAL', postureStrength = 50
  if (pcr > 1.2) { posture = 'BULLISH'; postureStrength = Math.min(95, 55 + (pcr - 1.2) * 25) }
  else if (pcr < 0.8) { posture = 'BEARISH'; postureStrength = Math.min(95, 55 + (0.8 - pcr) * 40) }
  return { symbol, pcr: Math.round(pcr * 100) / 100, totalCEOI, totalPEOI, maxPain, posture, postureStrength: Math.round(postureStrength), topCEStrike: topCE?.strike || 0, topPEStrike: topPE?.strike || 0 }
}

function getWarZoneTag(stock: PulseStock) {
  const isIndex = ['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(stock.symbol)
  if (isIndex) return { label: 'Quiet', icon: '😴', color: 'text-gray-600', bg: 'bg-gray-900/10', border: 'border-gray-800/20' }
  const isNarrow = (stock.width_pct || 1) < 0.3
  const hasSignal = stock.has_oi_signal
  if (isNarrow && hasSignal) return { label: 'War Zone', icon: '⚡', color: 'text-orange-300', bg: 'bg-orange-950/50', border: 'border-orange-700/60' }
  if (isNarrow) return { label: 'Watch', icon: '👀', color: 'text-amber-400', bg: 'bg-amber-950/30', border: 'border-amber-800/40' }
  return { label: 'Quiet', icon: '😴', color: 'text-gray-600', bg: 'bg-gray-900/10', border: 'border-gray-800/20' }
}

// ── Expiry Countdown ──────────────────────────────────────────────────────────
function ExpiryCountdown() {
  const [timeLeft, setTimeLeft] = useState('')
  const [daysLeft, setDaysLeft] = useState(0)
  const [label, setLabel] = useState('')
  useEffect(() => {
    function calc() {
      const now = new Date()
      const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
      const day = ist.getDay()
      let daysToExpiry = (2 - day + 7) % 7
      if (daysToExpiry === 0) { const e = new Date(ist); e.setHours(15,30,0,0); if (ist >= e) daysToExpiry = 7 }
      const expiry = new Date(ist); expiry.setDate(ist.getDate() + daysToExpiry); expiry.setHours(15,30,0,0)
      const diff = expiry.getTime() - ist.getTime()
      if (diff <= 0) { setTimeLeft('EXPIRED'); return }
      const days = Math.floor(diff/(1000*60*60*24)), hours = Math.floor((diff%(1000*60*60*24))/(1000*60*60)), mins = Math.floor((diff%(1000*60*60))/(1000*60)), secs = Math.floor((diff%(1000*60))/1000)
      setDaysLeft(days)
      if (days === 0) { setLabel('EXPIRY TODAY'); setTimeLeft(`${hours.toString().padStart(2,'0')}:${mins.toString().padStart(2,'0')}:${secs.toString().padStart(2,'0')}`) }
      else if (days === 1) { setLabel('EXPIRY TOMORROW'); setTimeLeft(`${hours}h ${mins}m`) }
      else { setLabel(`EXPIRY IN ${days}D`); setTimeLeft(`${days}d ${hours}h`) }
    }
    calc(); const t = setInterval(calc, 1000); return () => clearInterval(t)
  }, [])
  const isToday = daysLeft === 0, isTomorrow = daysLeft === 1
  return (
    <div className={`flex-shrink-0 flex items-center gap-2 px-4 h-full border-l ml-auto ${isToday ? 'border-red-800/50 bg-red-950/30' : isTomorrow ? 'border-orange-800/50 bg-orange-950/20' : 'border-gray-800/50'}`}>
      <div className={`w-1.5 h-1.5 rounded-full animate-pulse ${isToday ? 'bg-red-400' : isTomorrow ? 'bg-orange-400' : 'bg-gray-600'}`} />
      <div>
        <p className={`text-xs font-black ${isToday ? 'text-red-400' : isTomorrow ? 'text-orange-400' : 'text-gray-500'}`}>{label}</p>
        <p className={`text-sm font-black font-mono ${isToday ? 'text-red-300' : isTomorrow ? 'text-orange-300' : 'text-gray-400'}`}>{timeLeft}</p>
      </div>
    </div>
  )
}

// ── Index Card ────────────────────────────────────────────────────────────────
function IndexCard({ a, cpr, cmp, iv }: { a: IndexAnalysis; cpr?: CPRRow; cmp?: number; iv?: {atm_iv:number, iv_min:number, iv_max:number} }) {
  const bull = a.posture === 'BULLISH', bear = a.posture === 'BEARISH'
  const ceP = Math.round((a.totalCEOI / (a.totalCEOI + a.totalPEOI)) * 100)
  const cprTrendColor: Record<string,string> = { ASCENDING:'text-emerald-400', DESCENDING:'text-red-400', SIDEWAYS:'text-gray-400', UNKNOWN:'text-gray-600' }
  const cprTrendLabel: Record<string,string> = { ASCENDING:'↑ Ascending', DESCENDING:'↓ Descending', SIDEWAYS:'→ Sideways', UNKNOWN:'— Unknown' }
  const cprPosColor: Record<string,string> = { ABOVE_CPR:'text-emerald-400', BELOW_CPR:'text-red-400', INSIDE_CPR:'text-amber-400' }
  const cprPosLabel: Record<string,string> = { ABOVE_CPR:'↑ Above CPR', BELOW_CPR:'↓ Below CPR', INSIDE_CPR:'⟷ Inside CPR' }
  return (
    <div className={`relative rounded-2xl border bg-gray-900/40 p-5 overflow-hidden hover:bg-gray-900/60 transition-all duration-300 cursor-pointer ${bull ? 'border-emerald-800/40' : bear ? 'border-red-800/40' : 'border-gray-800'}`}>
      <div className={`absolute -top-8 -right-8 w-32 h-32 rounded-full blur-2xl opacity-10 ${bull ? 'bg-emerald-500' : bear ? 'bg-red-500' : 'bg-amber-500'}`} />
      <div className="relative z-10">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-white">{a.symbol}</h3>
            {cmp && <p className="text-lg font-black text-amber-400">₹{cmp.toLocaleString()}</p>}
          </div>
          <span className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border ${bull ? 'bg-emerald-950/80 text-emerald-400 border-emerald-800/60' : bear ? 'bg-red-950/80 text-red-400 border-red-800/60' : 'bg-amber-950/80 text-amber-400 border-amber-800/60'}`}>
            {bull ? <TrendingUp size={11}/> : bear ? <TrendingDown size={11}/> : <Minus size={11}/>}{a.posture}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 mb-3">
          {[
            { label: 'PCR', value: a.pcr.toFixed(2), colored: true },
            { label: 'Max Pain', value: a.maxPain.toLocaleString(), colored: false },
            { label: 'Conviction', value: `${a.postureStrength}%`, colored: false },
          ].map(m => (
            <div key={m.label} className="bg-gray-800/50 rounded-xl p-2.5 border border-gray-700/40">
              <p className="text-xs text-gray-500 mb-1">{m.label}</p>
              <p className={`text-base font-bold ${m.colored ? (bull ? 'text-emerald-400' : bear ? 'text-red-400' : 'text-amber-400') : 'text-white'}`}>{m.value}</p>
              {m.label === 'PCR' && a.pcrNear !== undefined && Math.abs(a.pcrNear - a.pcr) >= 0.01 && (
                <p className="text-[10px] text-gray-500 mt-0.5">Near-ATM {a.pcrNear.toFixed(2)}</p>
              )}
            </div>
          ))}
        </div>
        <div className="mb-3">
          <div className="flex justify-between text-xs mb-1">
            <span className="text-red-400 font-medium">CE {ceP}%</span>
            <span className="text-emerald-400 font-medium">PE {100-ceP}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-gray-800 overflow-hidden flex">
            <div className="bg-red-500/80 h-full rounded-l-full transition-all duration-700" style={{width:`${ceP}%`}}/>
            <div className="bg-emerald-500/80 h-full rounded-r-full transition-all duration-700" style={{width:`${100-ceP}%`}}/>
          </div>
        </div>
        <div className="flex gap-2 mb-3">
          <div className="flex-1 flex items-center justify-between bg-red-950/20 border border-red-900/30 rounded-lg px-3 py-1.5">
            <span className="text-xs text-gray-500">CE Wall</span>
            <span className="text-xs font-bold text-red-400">{a.topCEStrike.toLocaleString()}</span>
          </div>
          <div className="flex-1 flex items-center justify-between bg-emerald-950/20 border border-emerald-900/30 rounded-lg px-3 py-1.5">
            <span className="text-xs text-gray-500">PE Wall</span>
            <span className="text-xs font-bold text-emerald-400">{a.topPEStrike.toLocaleString()}</span>
          </div>
        </div>
        {iv && (() => {
          const range = iv.iv_max - iv.iv_min
          const pct = range > 0 ? (iv.atm_iv - iv.iv_min) / range : 0.5
          const tag = pct >= 0.75 ? { label: 'Elevated', color: 'text-red-400' } : pct <= 0.25 ? { label: 'Depressed', color: 'text-emerald-400' } : { label: 'Normal', color: 'text-amber-400' }
          return (
            <div className="flex items-center justify-between bg-gray-800/30 border border-gray-700/30 rounded-lg px-3 py-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500">ATM IV</span>
                <span className="text-xs font-bold text-white">{iv.atm_iv.toFixed(1)}%</span>
                <span className={`text-[10px] font-bold ${tag.color}`}>{tag.label}</span>
              </div>
              <span className="text-[10px] text-gray-600">{iv.iv_min.toFixed(1)}–{iv.iv_max.toFixed(1)}%</span>
            </div>
          )
        })()}
        {cpr && (
          <div className="flex items-center justify-between bg-gray-800/30 border border-gray-700/30 rounded-lg px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500">CPR</span>
              {cpr.is_virgin && <span className="text-xs text-blue-400 font-bold">🔵 Virgin</span>}
              {cpr.cpr_position && <span className={`text-xs font-bold ${cprPosColor[cpr.cpr_position] || 'text-gray-500'}`}>{cprPosLabel[cpr.cpr_position]}</span>}
            </div>
            <span className={`text-xs font-semibold ${cprTrendColor[cpr.cpr_trend] || 'text-gray-600'}`}>{cprTrendLabel[cpr.cpr_trend] || '—'}</span>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Today's Spotlight ─────────────────────────────────────────────────────────
function Spotlight({ stocks, cprData }: { stocks: PulseStock[]; cprData: CPRRow[] }) {
  const stocksOnly = stocks.filter(s => !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(s.symbol))
  const isMarketData = stocksOnly.some(s => (s.oi_chg_pct||0) !== 0)
  // Only real directional signals qualify -- a flat-price OI jump (or a brand-new contract
  // starting from a tiny base) is Stealth territory, not a headline buildup.
  const buildPool = stocksOnly.filter(s => s.signal === 'LONG_BUILDUP' || s.signal === 'SHORT_BUILDUP')
  const unwindPool = stocksOnly.filter(s => s.signal === 'SHORT_COVERING' || s.signal === 'LONG_UNWINDING')
  const topOIBuilder  = isMarketData
    ? [...(buildPool.length ? buildPool : stocksOnly)].sort((a,b) => (b.oi_chg_pct||0) - (a.oi_chg_pct||0))[0]
    : [...stocksOnly].filter(s => s.cpr_position === 'ABOVE_CPR').sort((a,b) => (a.width_pct||1) - (b.width_pct||1))[0]
  const topOIUnwinder = isMarketData
    ? [...(unwindPool.length ? unwindPool : stocksOnly)].sort((a,b) => (a.oi_chg_pct||0) - (b.oi_chg_pct||0))[0]
    : [...stocksOnly].filter(s => s.cpr_position === 'BELOW_CPR').sort((a,b) => (a.width_pct||1) - (b.width_pct||1))[0]
  const usedSymbols = new Set([topOIBuilder?.symbol, topOIUnwinder?.symbol])
  const narrowestCPR = [...cprData.filter(c => !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(c.symbol) && !usedSymbols.has(c.symbol))].sort((a,b) => (a.width_pct||1) - (b.width_pct||1))[0]
  const cards = [
    {
      label: isMarketData ? '🔥 Highest OI Buildup' : '🟢 Narrowest Above CPR',
      symbol: topOIBuilder?.symbol,
      value: topOIBuilder?.oi_chg_pct !== undefined ? `+${topOIBuilder.oi_chg_pct.toFixed(1)}% OI` : '—',
      sub: topOIBuilder?.cmp ? `₹${topOIBuilder.cmp.toLocaleString()}` : '',
      color: 'text-emerald-400', bg: 'bg-emerald-950/20', border: 'border-emerald-800/30',
    },
    {
      label: isMarketData
        ? ((topOIUnwinder?.price_chg_pct||0) >= 0 ? '🔵 Highest Short Covering' : '📉 Highest Long Unwinding')
        : '🔴 Narrowest Below CPR',
      symbol: topOIUnwinder?.symbol,
      value: topOIUnwinder?.oi_chg_pct !== undefined ? `${topOIUnwinder.oi_chg_pct.toFixed(1)}% OI` : '—',
      sub: topOIUnwinder?.cmp
        ? `₹${topOIUnwinder.cmp.toLocaleString()}${topOIUnwinder?.price_chg_pct !== undefined ? ` · ${topOIUnwinder.price_chg_pct >= 0 ? '+' : ''}${topOIUnwinder.price_chg_pct.toFixed(1)}% price` : ''}`
        : '',
      color: (topOIUnwinder?.price_chg_pct||0) >= 0 ? 'text-cyan-400' : 'text-amber-400',
      bg: (topOIUnwinder?.price_chg_pct||0) >= 0 ? 'bg-cyan-950/20' : 'bg-amber-950/20',
      border: (topOIUnwinder?.price_chg_pct||0) >= 0 ? 'border-cyan-800/30' : 'border-amber-800/30',
    },
    {
      label: '⚡ Narrowest CPR',
      symbol: narrowestCPR?.symbol,
      value: narrowestCPR?.width_pct !== undefined ? `${narrowestCPR.width_pct.toFixed(3)}% wide` : '—',
      sub: narrowestCPR?.width_pts !== undefined ? `${narrowestCPR.width_pts.toFixed(1)} pts` : '',
      color: 'text-orange-400', bg: 'bg-orange-950/20', border: 'border-orange-800/30',
    },
  ]
  if (!topOIBuilder && !narrowestCPR) return null
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
      {cards.map(c => (
        <div key={c.label} className={`rounded-xl border p-4 ${c.bg} ${c.border}`}>
          <p className="text-xs text-gray-500 mb-2">{c.label}</p>
          <p className="text-xl font-black text-white">{c.symbol || '—'}</p>
          <p className={`text-sm font-bold ${c.color} mt-1`}>{c.value}</p>
          {c.sub && <p className="text-xs text-gray-600 mt-0.5">{c.sub}</p>}
        </div>
      ))}
    </div>
  )
}

// ── Activity Leaders ──────────────────────────────────────────────────────────
function ActivityLeaders({ stocks, uoaSignals, onSymbolClick }: {
  stocks: PulseStock[]
  uoaSignals: any[]
  onSymbolClick: (sym: string) => void
}) {
  const stocksOnly = stocks.filter(s => !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(s.symbol))
  const isMarketData = stocksOnly.some(s => (s.oi_chg_pct||0) !== 0)
  const cmpMap = Object.fromEntries(stocks.map(s => [s.symbol, s.cmp]))
  const dayHighBreakouts = isMarketData
    ? [...stocksOnly].filter(s => (s.price_chg_pct||0) > 0.5).sort((a,b) => (b.price_chg_pct||0) - (a.price_chg_pct||0)).slice(0,3)
    : []
  const putWriters = uoaSignals
    .filter(s => s.signal_type === 'PUT_WRITING' && s.score >= 3)
    .map(s => ({ ...s, otm_distance_pct: (() => { const c = cmpMap[s.symbol] || 0; return c > 0 ? Math.round(Math.abs(s.strike - c) / c * 1000) / 10 : null })() }))
    .sort((a,b) => { const dA = a.otm_distance_pct ?? 99; const dB = b.otm_distance_pct ?? 99; return dA !== dB ? dA - dB : b.score - a.score })
    .slice(0,3)
  const callWriters = uoaSignals
    .filter(s => s.signal_type === 'CALL_WRITING' && s.score >= 3)
    .map(s => ({ ...s, otm_distance_pct: (() => { const c = cmpMap[s.symbol] || 0; return c > 0 ? Math.round(Math.abs(s.strike - c) / c * 1000) / 10 : null })() }))
    .sort((a,b) => { const dA = a.otm_distance_pct ?? 99; const dB = b.otm_distance_pct ?? 99; return dA !== dB ? dA - dB : b.score - a.score })
    .slice(0,3)
  const volSurge = [...stocksOnly]
    .filter(s => s.vol_ratio && s.vol_ratio >= 1.5)
    .sort((a,b) => (b.vol_ratio||0) - (a.vol_ratio||0))
    .slice(0,3)
  if (!isMarketData && putWriters.length === 0 && callWriters.length === 0) return null
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
      <div className="bg-emerald-950/20 border border-emerald-800/30 rounded-xl p-4">
        <p className="text-xs text-gray-500 mb-3">🔝 Day High Breakouts</p>
        {dayHighBreakouts.length > 0 ? (
          <div className="space-y-2">
            {dayHighBreakouts.map(s => (
              <button key={s.symbol} onClick={() => onSymbolClick(s.symbol)} className="w-full flex items-center justify-between hover:opacity-80 transition-opacity">
                <span className="text-xs font-bold text-white">{s.symbol}</span>
                <span className="text-xs font-bold text-emerald-400">+{s.price_chg_pct?.toFixed(2)}%</span>
              </button>
            ))}
          </div>
        ) : <p className="text-xs text-gray-600">{isMarketData ? 'No breakouts yet' : 'Available during market hours'}</p>}
      </div>
      <div className="bg-emerald-950/10 border border-emerald-800/20 rounded-xl p-4">
        <p className="text-xs text-gray-500 mb-3">✍️ Top Put Writers</p>
        {putWriters.length > 0 ? (
          <div className="space-y-2">
            {putWriters.map((s,i) => (
              <button key={i} onClick={() => onSymbolClick(s.symbol)} className="w-full flex items-center justify-between hover:opacity-80 transition-opacity">
                <div className="text-left">
                  <p className="text-xs font-bold text-white">{s.symbol}</p>
                  <p className="text-[10px] text-gray-500">{s.strike} PE · {s.score}/5</p>
                  <p className="text-[10px] text-amber-500">Vol +{s.vol_chg_30min?.toFixed(0)}%</p>
                </div>
                <span className={`text-[10px] font-bold ${s.otm_distance_pct != null ? s.otm_distance_pct <= 2 ? 'text-emerald-400' : s.otm_distance_pct <= 5 ? 'text-amber-400' : 'text-red-400' : 'text-gray-500'}`}>
                  {s.otm_distance_pct != null ? `${s.otm_distance_pct <= 2 ? '✅' : s.otm_distance_pct <= 5 ? '⚠️' : '🔴'} ${s.otm_distance_pct}% away` : '—'}
                </span>
              </button>
            ))}
          </div>
        ) : <p className="text-xs text-gray-600">No put writing signals</p>}
      </div>
      <div className="bg-red-950/10 border border-red-800/20 rounded-xl p-4">
        <p className="text-xs text-gray-500 mb-3">✍️ Top Call Writers</p>
        {callWriters.length > 0 ? (
          <div className="space-y-2">
            {callWriters.map((s,i) => (
              <button key={i} onClick={() => onSymbolClick(s.symbol)} className="w-full flex items-center justify-between hover:opacity-80 transition-opacity">
                <div className="text-left">
                  <p className="text-xs font-bold text-white">{s.symbol}</p>
                  <p className="text-[10px] text-gray-500">{s.strike} CE · {s.score}/5</p>
                  <p className="text-[10px] text-amber-500">Vol +{s.vol_chg_30min?.toFixed(0)}%</p>
                </div>
                <span className={`text-[10px] font-bold ${s.otm_distance_pct != null ? s.otm_distance_pct <= 2 ? 'text-emerald-400' : s.otm_distance_pct <= 5 ? 'text-amber-400' : 'text-red-400' : 'text-gray-500'}`}>
                  {s.otm_distance_pct != null ? `${s.otm_distance_pct <= 2 ? '✅' : s.otm_distance_pct <= 5 ? '⚠️' : '🔴'} ${s.otm_distance_pct}% away` : '—'}
                </span>
              </button>
            ))}
          </div>
        ) : <p className="text-xs text-gray-600">No call writing signals</p>}
      </div>
      <div className="bg-amber-950/20 border border-amber-800/30 rounded-xl p-4">
        <p className="text-xs text-gray-500 mb-3">⚡ Vol Surge Leaders</p>
        {volSurge.length > 0 ? (
          <div className="space-y-2">
            {volSurge.map(s => (
              <button key={s.symbol} onClick={() => onSymbolClick(s.symbol)} className="w-full flex items-center justify-between hover:opacity-80 transition-opacity">
                <span className="text-xs font-bold text-white">{s.symbol}</span>
                <span className="text-xs font-bold text-amber-400">{s.vol_ratio?.toFixed(1)}x vol</span>
              </button>
            ))}
          </div>
        ) : <p className="text-xs text-gray-600">{isMarketData ? 'No volume surges yet' : 'Available during market hours'}</p>}
      </div>
    </div>
  )
}

// ── Vol + OI Breakout Widget ──────────────────────────────────────────────────
const VOL_SIGNAL_COLORS: Record<string, string> = {
  LONG_BUILDUP: 'text-emerald-400', SHORT_BUILDUP: 'text-red-400',
  SHORT_COVERING: 'text-cyan-400',  LONG_UNWINDING: 'text-orange-400',
}
const VOL_SIGNAL_ICONS: Record<string, string> = {
  LONG_BUILDUP: '🐂', SHORT_BUILDUP: '🐻',
  SHORT_COVERING: '🔄', LONG_UNWINDING: '⚠️',
}
const VOL_CTX_COLORS: Record<string, string> = {
  EMERALD: 'text-emerald-400', RED: 'text-red-400',
  AMBER: 'text-amber-400', CYAN: 'text-cyan-400', GRAY: 'text-gray-500',
}
const VOL_CPR_COLORS: Record<string, string> = {
  'Above CPR': 'text-emerald-400', 'Below CPR': 'text-red-400', 'Inside CPR': 'text-amber-400',
}

function VolOIBreakout({ onSymbolClick }: { onSymbolClick: (sym: string) => void }) {
  const [data, setData]       = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [stale, setStale]     = useState<any>(null)
  // BUG FIX (Oct 3 2026): was computed inline during render with new Date(),
  // which can differ between the server-rendered HTML and the client's
  // hydration render -- a hydration-mismatch source. Default false matches
  // what SSR would compute at a stable baseline; real value is set client-only
  // in the effect below, after hydration, so no mismatch is possible.
  const [isMarketOpen, setIsMarketOpen] = useState(false)

  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const res  = await fetch(`${API}/vol-oi-breakout`)
        const json = await res.json()
        setData(json)
        if (json?.signals?.length > 0) setStale(json)
      } catch(e) { console.error(e) }
      setLoading(false)
    }
    let last = Date.now()
    const run = () => { last = Date.now(); load() }
    run()
    const t = setInterval(run, 5 * 60 * 1000)
    // Nov 14 2026: a sleeping tab/phone freezes the timer; refresh as soon as the page is back if it is >3 min old.
    const wake = () => { if (document.visibilityState === 'visible' && Date.now() - last > 3 * 60 * 1000) run() }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake) }
  }, [])

  useEffect(() => {
    function calc() {
      const now = new Date()
      const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
      const day = ist.getDay()
      if (day === 0 || day === 6) { setIsMarketOpen(false); return }
      const mins = ist.getHours() * 60 + ist.getMinutes()
      setIsMarketOpen(mins >= 555 && mins <= 930)
    }
    calc()
    const t = setInterval(calc, 60 * 1000)
    return () => clearInterval(t)
  }, [])

  const display = (data?.signals?.length === 0 && stale && !isMarketOpen) ? stale : data
  const signals = display?.signals || []
  const isEOD   = display?.is_eod_snapshot
  const noSignalsYet = isMarketOpen && signals.length === 0 && !loading

  if (loading && !stale) return (
    <div className="bg-gray-900/20 border border-gray-800 rounded-2xl p-5 mb-6 animate-pulse">
      <div className="h-5 w-56 bg-gray-800 rounded mb-4"/>
      <div className="space-y-2">{[1,2,3].map(i => <div key={i} className="h-12 bg-gray-800 rounded-xl"/>)}</div>
    </div>
  )

  if (!signals.length && !noSignalsYet) return null

  return (
    <div className="bg-gray-900/20 border border-gray-800 rounded-2xl p-5 mb-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-black text-white">📊 Volume + OI Breakout</h2>
            {isEOD && (
              <span className="text-[10px] px-2 py-0.5 bg-gray-800 text-gray-400 border border-gray-700 rounded-full">
                🌙 EOD Snapshot{display?.date ? ` · ${new Date(display.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
              </span>
            )}
            {isMarketOpen && !isEOD && !noSignalsYet && (
              <span className="text-[10px] px-2 py-0.5 bg-emerald-950 text-emerald-400 border border-emerald-800 rounded-full">
                🟢 Live
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 mt-0.5">
            Volume {'>'} 1.5× 5-day avg + OI building · {noSignalsYet ? 'scanning...' : `${display?.total || 0} qualifying${isEOD ? '' : ' today'}`}{isEOD && display?.oi_basis === 'near_next' ? ' · expiry week: near + next month OI together' : ''}
          </p>
        </div>
      </div>

      {noSignalsYet && (
        <div className="flex items-center justify-center py-8 text-center">
          <div>
            <p className="text-gray-500 text-sm font-medium">🔍 No qualifying stocks yet today</p>
            <p className="text-gray-700 text-xs mt-1">Watching for volume {'>'} 1.5× avg + OI change {'>'} 2%</p>
          </div>
        </div>
      )}

      {/* Column headers */}
      <div className="grid grid-cols-12 gap-2 px-3 py-2 text-xs text-gray-600 font-medium border-b border-gray-800/50 mb-1">
        <div className="col-span-2">Symbol</div>
        <div className="col-span-2 text-center">Vol Ratio</div>
        <div className="col-span-2 text-center">OI Chg</div>
        <div className="col-span-2">Signal</div>
        <div className="col-span-3">Price Context</div>
        <div className="col-span-1">CPR</div>
      </div>

      {/* Rows — top 5 */}
      <div className="space-y-0.5">
        {signals.slice(0, 5).map((s: any) => (
          <div key={s.symbol}
            className="grid grid-cols-12 gap-2 px-3 py-2.5 rounded-lg items-center hover:bg-gray-800/30 transition-colors cursor-pointer"
            onClick={() => onSymbolClick(s.symbol)}>
            <div className="col-span-2">
              <p className="text-xs font-black text-white hover:underline">{s.symbol}</p>
              <p className="text-[10px] text-gray-500">₹{s.cmp?.toLocaleString()}</p>
            </div>
            <div className="col-span-2 text-center">
              <p className={`text-xs font-bold ${s.vol_ratio >= 3 ? 'text-purple-400' : s.vol_ratio >= 2 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {s.vol_ratio}× avg
              </p>
              <p className="text-[10px] text-gray-600">{(s.vol_latest/100000).toFixed(1)}L today</p>
            </div>
            <div className="col-span-2 text-center">
              <p className={`text-xs font-bold ${s.oi_chg_pct > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {s.oi_chg_pct > 0 ? '+' : ''}{s.oi_chg_pct}%
              </p>
              <p className={`text-[10px] ${s.price_chg_pct >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                Price {s.price_chg_pct >= 0 ? '+' : ''}{s.price_chg_pct}%
              </p>
            </div>
            <div className="col-span-2">
              <span className={`text-xs font-bold ${VOL_SIGNAL_COLORS[s.signal_type] || 'text-gray-400'}`}>
                {VOL_SIGNAL_ICONS[s.signal_type]} {s.signal_label}
              </span>
            </div>
            <div className="col-span-3">
              <p className={`text-[10px] font-bold ${VOL_CTX_COLORS[s.price_ctx_color] || 'text-gray-400'}`}>
                {s.price_context}
              </p>
              <p className="text-[10px] text-gray-600">
                H:{s.day_high?.toLocaleString()} L:{s.day_low?.toLocaleString()}
              </p>
            </div>
            <div className="col-span-1">
              {s.cpr_position ? (
                <p className={`text-[10px] font-bold ${VOL_CPR_COLORS[s.cpr_position] || 'text-gray-400'}`}>
                  {s.cpr_position === 'Above CPR' ? '↑ Above' : s.cpr_position === 'Below CPR' ? '↓ Below' : '⟷ Inside'}
                </p>
              ) : <span className="text-gray-600 text-[10px]">—</span>}
              {s.cpr_width_label && (
                <p className="text-[10px] text-gray-600">{s.cpr_width_emoji}</p>
              )}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-gray-700 mt-3 px-1">
        Vol ratio = today's volume ÷ 5-day avg · Price context shows where CMP sits in today's range · Informational only
      </p>
    </div>
  )
}

// ── Market Pulse Feed ─────────────────────────────────────────────────────────
function MarketPulseFeed({ stocks, cprData }: { stocks: PulseStock[]; cprData: CPRRow[] }) {
  const [tab, setTab] = useState<'warzone'|'oi_build'|'oi_unwind'|'week52'|'all'>('warzone')
  const [search, setSearch] = useState('')
  const cprMap = Object.fromEntries(cprData.map(c => [c.symbol, c]))
  const enriched = stocks.map(s => ({
    ...s,
    width_pct:    s.width_pct    ?? cprMap[s.symbol]?.width_pct,
    width_pts:    s.width_pts    ?? cprMap[s.symbol]?.width_pts,
    width_emoji:  s.width_emoji  ?? cprMap[s.symbol]?.width_emoji,
    cpr_position: s.cpr_position ?? cprMap[s.symbol]?.cpr_position,
    has_oi_signal: s.has_oi_signal ?? cprMap[s.symbol]?.has_oi_signal ?? false,
    confluence:   s.confluence   ?? cprMap[s.symbol]?.confluence ?? false,
  }))
  const isMarketData = enriched.some(s => (s.oi_chg_pct||0) !== 0)
  const warZone  = enriched.filter(s => (s.width_pct||1) < 0.3 && s.has_oi_signal)
  const oiBuild  = isMarketData
    ? [...enriched].filter(s => (s.oi_chg_pct||0) > 0).sort((a,b) => (b.oi_chg_pct||0) - (a.oi_chg_pct||0))
    : [...enriched].sort((a,b) => (a.width_pct||1) - (b.width_pct||1))
  const oiUnwind = isMarketData
    ? [...enriched].filter(s => (s.oi_chg_pct||0) < 0).sort((a,b) => (a.oi_chg_pct||0) - (b.oi_chg_pct||0))
    : [...enriched].filter(s => s.cpr_position === 'BELOW_CPR').sort((a,b) => (a.width_pct||1) - (b.width_pct||1))
  const all = [...enriched].sort((a,b) => {
    const aW = (a.width_pct||1)<0.3 && a.has_oi_signal ? 0 : (a.width_pct||1)<0.3 ? 1 : 2
    const bW = (b.width_pct||1)<0.3 && b.has_oi_signal ? 0 : (b.width_pct||1)<0.3 ? 1 : 2
    if (aW !== bW) return aW - bW
    return Math.abs(b.oi_chg_pct||0) - Math.abs(a.oi_chg_pct||0)
  })
  // Near/at 52-week high -- within 2% of the high, closest first, so the
  // stocks actually worth watching aren't buried in a column across all
  // 120 rows. (5% pulled in too many names to be useful as a watchlist.)
  const week52 = enriched
    .filter(s => s.pct_from_52w_high !== undefined && s.pct_from_52w_high !== null && s.pct_from_52w_high >= -2)
    .sort((a,b) => (b.pct_from_52w_high||-100) - (a.pct_from_52w_high||-100))
  const tabData: Record<string, PulseStock[]> = { warzone: warZone, oi_build: oiBuild, oi_unwind: oiUnwind, week52, all }
  const filtered = (tabData[tab] || all).filter(s => search ? s.symbol.includes(search.toUpperCase()) : true)
  const signalColors: Record<string, string> = {
    LONG_BUILDUP:'text-emerald-400', SHORT_BUILDUP:'text-red-400',
    SHORT_COVERING:'text-cyan-400', LONG_UNWINDING:'text-amber-400',
    PUT_WRITING:'text-emerald-400', CALL_WRITING:'text-red-400', NEUTRAL:'text-gray-500',
  }
  const tabs = [
    { key: 'warzone',   label: `⚡ War Zone`,                                      count: warZone.length },
    { key: 'oi_build',  label: isMarketData ? `📈 OI Builders` : `📈 Narrow CPR`, count: oiBuild.length },
    { key: 'oi_unwind', label: isMarketData ? `📉 OI Unwinders` : `📉 Below CPR`, count: oiUnwind.length },
    { key: 'week52',    label: `🔥 52W High`,                                      count: week52.length },
    { key: 'all',       label: `📊 All`,                                            count: all.length },
  ]
  return (
    <div>
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key as any)}
            className={`text-xs px-3 py-1.5 rounded-lg border transition-all font-medium ${tab === t.key ? 'bg-white text-gray-900 border-white' : 'bg-gray-900/40 text-gray-400 border-gray-800 hover:text-white'}`}>
            {t.label} <span className="opacity-60">({t.count})</span>
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500"/>
          <input value={search} onChange={e => setSearch(e.target.value.toUpperCase())} placeholder="Search..."
            className="bg-gray-900 border border-gray-700 text-white text-xs rounded-lg pl-7 pr-3 py-1.5 w-28 focus:outline-none focus:border-emerald-500"/>
          {search && <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500"><X size={10}/></button>}
        </div>
      </div>
      <p className="text-xs text-gray-600 mb-3">
        {tab === 'warzone'   && 'Narrow CPR (<0.30%) + active OI signal — highest conviction setups'}
        {tab === 'oi_build'  && (isMarketData ? 'Stocks with increasing Open Interest today — fresh positioning' : 'OI change: previous close vs latest close')}
        {tab === 'oi_unwind' && (isMarketData ? 'Stocks with decreasing Open Interest today — positions being squared off' : 'Stocks below CPR with narrow range')}
        {tab === 'week52'    && 'Trading within 2% of their 52-week high, closest first — 🔥 marks stocks at/within 0.5% of it'}
        {tab === 'all'       && `All ${all.length} F&O symbols ranked by War Zone status then OI activity`}
      </p>
      <p className="text-[10px] text-gray-600 -mt-2 mb-3">
        Price % is against the official NSE previous close (including the closing auction). Sites that use the pre-auction price can show a different %.
      </p>
      <div className="grid grid-cols-[repeat(14,minmax(0,1fr))] gap-2 px-3 py-2 text-xs text-gray-600 font-medium border-b border-gray-800/50 mb-1">
        <div className="col-span-2">Symbol</div>
        <div className="col-span-2 text-right">CMP</div>
        <div className="col-span-2 text-right">52W High</div>
        <div className="col-span-2 text-right">OI Chg</div>
        <div className="col-span-2">Signal</div>
        <div className="col-span-2">CPR</div>
        <div className="col-span-2 text-right">Zone</div>
      </div>
      <div className="space-y-0.5">
        {filtered.length === 0 ? (
          <div className="text-center py-10 text-gray-600 text-sm">
            {tab === 'warzone' ? 'No War Zone stocks right now' : 'No data available'}
          </div>
        ) : filtered.map(s => {
          const tag = getWarZoneTag(s)
          const isIndex = ['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(s.symbol)
          const cprPosColor: Record<string,string> = { ABOVE_CPR:'text-emerald-400', BELOW_CPR:'text-red-400', INSIDE_CPR:'text-amber-400' }
          const cprPosShort: Record<string,string> = { ABOVE_CPR:'↑ Above', BELOW_CPR:'↓ Below', INSIDE_CPR:'⟷ Inside' }
          return (
            <div key={s.symbol} className={`grid grid-cols-[repeat(14,minmax(0,1fr))] gap-2 px-3 py-2.5 rounded-lg items-center hover:bg-gray-800/30 transition-colors ${isIndex ? 'bg-gray-900/20' : ''}`}>
              <div className="col-span-2 flex items-center gap-1.5">
                <span className="font-bold text-white text-xs">{s.symbol}</span>
                {isIndex && <span className="text-[10px] text-gray-600 bg-gray-800 px-1 rounded">IDX</span>}
              </div>
              <div className="col-span-2 text-right">
                <span className="text-xs font-bold text-amber-400">{s.cmp ? `₹${s.cmp.toLocaleString()}` : '—'}</span>
                {s.price_chg_pct !== undefined && s.price_chg_pct !== 0 && (
                  <div className={`text-[10px] ${s.price_chg_pct >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                    {s.price_chg_pct >= 0 ? '+' : ''}{s.price_chg_pct?.toFixed(1)}%
                  </div>
                )}
              </div>
              <div className="col-span-2 text-right">
                {s.week52_high ? (
                  <>
                    <span className={`text-xs font-bold ${s.at_52w_high ? 'text-fuchsia-400' : 'text-gray-400'}`}>
                      {s.at_52w_high && '🔥 '}₹{s.week52_high.toLocaleString()}
                    </span>
                    {s.pct_from_52w_high !== undefined && s.pct_from_52w_high !== null && (
                      <div className={`text-[10px] ${s.at_52w_high ? 'text-fuchsia-500 font-semibold' : 'text-gray-600'}`}>
                        {s.at_52w_high ? 'At 52W High' : `${s.pct_from_52w_high.toFixed(1)}% away`}
                      </div>
                    )}
                  </>
                ) : <span className="text-gray-700 text-xs">—</span>}
              </div>
              <div className="col-span-2 text-right">
                {s.oi_chg_pct !== undefined && s.oi_chg_pct !== 0 ? (
                  <span className={`text-xs font-bold ${s.oi_chg_pct > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {s.oi_chg_pct > 0 ? '+' : ''}{s.oi_chg_pct?.toFixed(1)}%
                  </span>
                ) : <span className="text-gray-700 text-xs">—</span>}
              </div>
              <div className="col-span-2">
                <span className={`text-xs font-medium ${signalColors[s.signal] || 'text-gray-500'}`}>{s.label || '—'}</span>
              </div>
              <div className="col-span-2">
                <div className="flex items-center gap-1">
                  {s.width_emoji && <span className="text-xs">{s.width_emoji}</span>}
                  <span className={`text-xs font-medium ${cprPosColor[s.cpr_position||''] || 'text-gray-600'}`}>
                    {cprPosShort[s.cpr_position||''] || '—'}
                  </span>
                </div>
                {s.width_pts !== undefined && s.width_pts > 0 && (
                  <div className="text-[10px] text-gray-600">{s.width_pts.toFixed(1)} pts</div>
                )}
              </div>
              <div className="col-span-2 flex justify-end">
                {tag.label !== 'Quiet' ? (
                  <span className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${tag.color} ${tag.bg} ${tag.border}`}>
                    {tag.icon} {tag.label}
                  </span>
                ) : <span className="text-[10px] text-gray-700">—</span>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Extended Market View ──────────────────────────────────────────────────────
function ExtendedView({ stocks }: { stocks: PulseStock[] }) {
  const [open, setOpen] = useState(true)
  const [activeTab, setActiveTab] = useState<'gainers'|'losers'|'active'>('gainers')
  const stocksOnly = stocks.filter(s => !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(s.symbol))
  const gainers = [...stocksOnly].filter(s => (s.price_chg_pct||0) > 0).sort((a,b) => (b.price_chg_pct||0) - (a.price_chg_pct||0)).slice(0,10)
  const losers  = [...stocksOnly].filter(s => (s.price_chg_pct||0) < 0).sort((a,b) => (a.price_chg_pct||0) - (b.price_chg_pct||0)).slice(0,10)
  const active  = [...stocksOnly].sort((a,b) => Math.abs(b.oi_chg_pct||0) - Math.abs(a.oi_chg_pct||0)).slice(0,10)
  const tabData = { gainers, losers, active }
  const rows = tabData[activeTab] || []
  return (
    <div className="border border-gray-800/50 rounded-2xl overflow-hidden mt-4">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between px-5 py-3.5 bg-gray-900/30 hover:bg-gray-900/60 transition-colors">
        <div className="flex items-center gap-2">
          <BarChart2 size={14} className="text-gray-500"/>
          <span className="text-sm font-bold text-gray-400">Extended Market View</span>
          <span className="text-xs text-gray-600">Gainers · Losers · Most Active</span>
        </div>
        {open ? <ChevronUp size={14} className="text-gray-500"/> : <ChevronDown size={14} className="text-gray-500"/>}
      </button>
      {open && (
        <div className="p-5 bg-gray-900/10">
          <div className="flex gap-2 mb-4">
            {[{ key: 'gainers', label: '📈 Top Gainers' }, { key: 'losers', label: '📉 Top Losers' }, { key: 'active', label: '🔄 Most Active OI' }].map(t => (
              <button key={t.key} onClick={() => setActiveTab(t.key as any)}
                className={`text-xs px-3 py-1.5 rounded-lg border transition-all ${activeTab === t.key ? 'bg-white text-gray-900 border-white' : 'bg-gray-900/40 text-gray-400 border-gray-800 hover:text-white'}`}>
                {t.label}
              </button>
            ))}
          </div>
          {rows.length === 0 ? (
            <p className="text-center text-gray-600 text-sm py-6">No intraday data — market may be closed</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {rows.map((s, i) => (
                <div key={s.symbol} className="flex items-center justify-between bg-gray-900/30 border border-gray-800/50 rounded-lg px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-600 w-4">{i+1}</span>
                    <span className="text-sm font-bold text-white">{s.symbol}</span>
                    {s.cmp > 0 && <span className="text-xs text-gray-500">₹{s.cmp.toLocaleString()}</span>}
                  </div>
                  <div className="text-right">
                    {activeTab !== 'active' ? (
                      <span className={`text-sm font-black ${(s.price_chg_pct||0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {(s.price_chg_pct||0) >= 0 ? '+' : ''}{s.price_chg_pct?.toFixed(2)}%
                      </span>
                    ) : (
                      <span className={`text-sm font-black ${(s.oi_chg_pct||0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {(s.oi_chg_pct||0) >= 0 ? '+' : ''}{s.oi_chg_pct?.toFixed(1)}% OI
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Stock Command Centre ──────────────────────────────────────────────────────
function StockCommandCentre({ symbol, onClose, showFull }: { symbol: string; onClose: () => void; showFull?: boolean }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const [intelRes, oiRes] = await Promise.all([
          fetchWithTimeout(`${API}/stock-intel/${symbol}`),
          fetchWithTimeout(`${API}/oi-history/${symbol}`)
        ])
        const [intel, oi] = await Promise.all([intelRes.json(), oiRes.json()])
        const mpItem = intel.max_pain || null
        const uoaItems = intel.uoa || []
        const rows = oi.rows || []
        const totalCE = rows.reduce((s: number, r: any) => s + (r.ce_a || 0), 0)
        const totalPE = rows.reduce((s: number, r: any) => s + (r.pe_a || 0), 0)
        const pcr = totalCE > 0 ? Math.round((totalPE/totalCE)*100)/100 : null
        const topCEStrikes = [...rows].sort((a: any, b: any) => b.ce_a - a.ce_a).slice(0,5)
        const topPEStrikes = [...rows].sort((a: any, b: any) => b.pe_a - a.pe_a).slice(0,5)
        setData({ ...intel, mpItem, oi, pcr, topCEStrikes, topPEStrikes, uoaItems })
      } catch(e) { console.error(e) }
      setLoading(false)
    }
    load()
  }, [symbol])
  return (
    <div className="bg-gray-900/60 border border-gray-700 rounded-2xl mb-6 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 border-b border-gray-800 bg-gray-900/80">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-black text-white">{symbol}</h2>
          <a href={`/oiprofile?symbol=${symbol}`} className="text-xs text-emerald-400 hover:text-emerald-300 border border-emerald-800/50 px-2 py-1 rounded-lg">OI Profile →</a>
          {showFull && <a href={`/stock/${encodeURIComponent(symbol)}?v=new`} className="text-xs text-indigo-300 hover:text-indigo-200 border border-indigo-800/50 px-2 py-1 rounded-lg">Open full dashboard →</a>}
        </div>
        <button onClick={onClose} className="text-gray-600 hover:text-white p-1"><X size={16}/></button>
      </div>
      {/* Oct 29 2026: Price Chart dropped here too -- Kite's Historical Data
          API isn't available on this app (personal-type Connect app, no
          add-on), so this always errored with "Insufficient permission for
          that call." Already pulled from the nav for the same reason on
          Oct 22 2026; this was the one other place still rendering it. */}
      {loading && <div className="p-6 text-center text-gray-500 text-sm">Loading...</div>}
      {data && (
        <div className="grid grid-cols-2 gap-3 p-4">
          <div className="bg-red-950/20 border border-red-800/30 rounded-xl p-4">
            <p className="text-xs text-red-400 font-bold mb-1">🎯 Max Pain</p>
            {data?.mpItem ? (<>
              <p className="text-2xl font-black text-white">₹{data.mpItem.max_pain?.toLocaleString()}</p>
              <p className={`text-xs mt-1 font-bold ${data.mpItem.direction === 'BELOW' ? 'text-emerald-400' : 'text-orange-400'}`}>
                CMP {data.mpItem.direction === 'ABOVE' ? `↑ ${data.mpItem.dist_from_mp?.toFixed(1)}% above` : `↓ ${Math.abs(data.mpItem.dist_from_mp??0).toFixed(1)}% below`} Max Pain
              </p>
            </>) : <p className="text-gray-600 text-sm">No data</p>}
          </div>
          <div className="bg-blue-950/20 border border-blue-800/30 rounded-xl p-4">
            <p className="text-xs text-blue-400 font-bold mb-1">📊 PCR</p>
            {data.pcr !== null ? (<>
              <p className={`text-2xl font-black ${data.pcr < 0.8 ? 'text-red-400' : data.pcr > 1.2 ? 'text-emerald-400' : 'text-amber-400'}`}>{data.pcr}</p>
              <p className="text-xs text-gray-500 mt-1">{data.pcr < 0.8 ? 'CE OI > PE OI' : data.pcr > 1.2 ? 'PE OI > CE OI' : 'Balanced'}</p>
            </>) : <p className="text-gray-600 text-sm">No data</p>}
          </div>
          {data.topCEStrikes?.length > 0 && (
            <div className="bg-red-950/10 border border-red-900/30 rounded-xl p-4">
              <p className="text-xs text-red-400 font-bold mb-2">🔴 CE Strikes</p>
              <div className="space-y-1">{data.topCEStrikes.slice(0,3).map((r: any, i: number) => (
                <div key={i} className="flex justify-between text-xs"><span className="text-white">{r.strike}</span><span className="text-red-300">{r.ce_a >= 10000000 ? `${(r.ce_a/10000000).toFixed(1)}Cr` : `${(r.ce_a/100000).toFixed(1)}L`}</span></div>
              ))}</div>
            </div>
          )}
          {data.topPEStrikes?.length > 0 && (
            <div className="bg-emerald-950/10 border border-emerald-900/30 rounded-xl p-4">
              <p className="text-xs text-emerald-400 font-bold mb-2">🟢 PE Strikes</p>
              <div className="space-y-1">{data.topPEStrikes.slice(0,3).map((r: any, i: number) => (
                <div key={i} className="flex justify-between text-xs"><span className="text-white">{r.strike}</span><span className="text-emerald-300">{r.pe_a >= 10000000 ? `${(r.pe_a/10000000).toFixed(1)}Cr` : `${(r.pe_a/100000).toFixed(1)}L`}</span></div>
              ))}</div>
            </div>
          )}
          {data?.fut_signal && (
            <div className="col-span-2 bg-blue-950/20 border border-blue-800/30 rounded-xl p-4">
              <p className="text-xs text-blue-400 font-bold mb-2">📊 FUT Signal · {data.fut_signal.trade_date}</p>
              <div className="grid grid-cols-3 gap-2">
                <div className="text-center">
                  <p className="text-[10px] text-gray-500">Signal</p>
                  <p className={`text-xs font-bold ${data.fut_signal.fut_signal==='LONG_BUILDUP'?'text-emerald-400':data.fut_signal.fut_signal==='SHORT_BUILDUP'?'text-red-400':data.fut_signal.fut_signal==='SHORT_COVERING'?'text-cyan-400':data.fut_signal.fut_signal==='LONG_UNWINDING'?'text-orange-400':'text-gray-500'}`}>
                    {(data.fut_signal.fut_signal||'NEUTRAL').replace(/_/g,' ')}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] text-gray-500">FUT OI</p>
                  <p className={`text-xs font-bold ${(data.fut_signal.fut_oi_chg_pct||0)>=0?'text-emerald-400':'text-red-400'}`}>
                    {(data.fut_signal.fut_oi_chg_pct||0)>0?'+':''}{Number(data.fut_signal.fut_oi_chg_pct||0).toFixed(2)}%
                    {data.fut_signal.fut_oi_close !== null && data.fut_signal.fut_oi_close !== undefined && (
                      <span className="text-[9px] text-gray-500 font-normal ml-1">({fmtOI(data.fut_signal.fut_oi_close)})</span>
                    )}
                  </p>
                  {data.fut_signal.fut_oi_chg_pct_next !== null && data.fut_signal.fut_oi_chg_pct_next !== undefined && (
                    <p className="text-[9px] mt-0.5 leading-tight" title="Next-month FUT OI change. If also strongly positive, the current-month figure is likely genuine positioning, not just expiry-week rollover.">
                      <span className={data.fut_signal.fut_oi_chg_pct_next>=0?'text-emerald-500/70':'text-red-500/70'}>
                        Next {data.fut_signal.fut_oi_chg_pct_next>0?'+':''}{Number(data.fut_signal.fut_oi_chg_pct_next).toFixed(1)}%
                        {data.fut_signal.fut_oi_close_next !== null && data.fut_signal.fut_oi_close_next !== undefined && (
                          <span className="text-gray-600"> ({fmtOI(data.fut_signal.fut_oi_close_next)})</span>
                        )}
                      </span>
                      {data.fut_signal.fut_oi_chg_pct_combined !== null && data.fut_signal.fut_oi_chg_pct_combined !== undefined && (
                        <span className="text-gray-600"> · Σ{data.fut_signal.fut_oi_chg_pct_combined>0?'+':''}{Number(data.fut_signal.fut_oi_chg_pct_combined).toFixed(1)}%</span>
                      )}
                    </p>
                  )}
                </div>
                <div className="text-center">
                  <p className="text-[10px] text-gray-500">Price</p>
                  <p className={`text-xs font-bold ${(data.fut_signal.price_chg_pct||0)>=0?'text-emerald-400':'text-red-400'}`}>{(data.fut_signal.price_chg_pct||0)>0?'+':''}{Number(data.fut_signal.price_chg_pct||0).toFixed(2)}%</p>
                </div>
              </div>
            </div>
          )}
          {data?.delivery?.length > 0 && (
            <div className="bg-purple-950/20 border border-purple-800/30 rounded-xl p-4">
              <p className="text-xs text-purple-400 font-bold mb-2">🚚 Delivery</p>
              <div className="flex gap-2">
                {data.delivery.slice(0,3).map((d: any, i: number) => (
                  <div key={i} className="text-center flex-1">
                    <p className="text-[10px] text-gray-500">{d.trade_date?.slice(5)}</p>
                    <p className="text-xs font-bold text-white">{Number(d.delivery_pct).toFixed(1)}%</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          {data?.cpr && (
            <div className="bg-orange-950/20 border border-orange-800/30 rounded-xl p-4">
              <p className="text-xs text-orange-400 font-bold mb-2">📐 CPR · {data.cpr.trade_date}</p>
              <div className="grid grid-cols-3 gap-1">
                <div className="text-center">
                  <p className="text-[10px] text-gray-500">Width</p>
                  <p className="text-xs font-bold text-amber-400">{Number(data.cpr.width_pct||0).toFixed(3)}%</p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] text-gray-500">Trend</p>
                  <p className="text-[10px] font-bold text-white">{data.cpr.cpr_trend||'—'}</p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] text-gray-500">TC/BC</p>
                  <p className="text-[10px] font-bold text-white">{Number(data.cpr.tc||0).toFixed(1)}/{Number(data.cpr.bc||0).toFixed(1)}</p>
                </div>
              </div>
            </div>
          )}
          {data?.uoaItems?.length > 0 && (
            <div className="col-span-2 bg-yellow-950/20 border border-yellow-800/30 rounded-xl p-4">
              <p className="text-xs text-yellow-400 font-bold mb-2">🐋 Unusual Options Activity</p>
              <div className="space-y-1">{data.uoaItems.slice(0,3).map((u: any, i: number) => (
                <div key={i} className="flex justify-between text-xs"><span className="text-white">{u.tradingsymbol} · {u.signal_desc}</span><span className="text-yellow-400">Score {u.score}/5</span></div>
              ))}</div>
            </div>
          )}
          {data?.signal_history?.length > 0 && (
            <div className="col-span-2 bg-gray-900/40 border border-gray-800/30 rounded-xl p-4">
              <p className="text-xs text-gray-400 font-bold mb-2">📈 Signal History · last {data.signal_history.length} days</p>
              <div className="flex gap-1 flex-wrap">
                {[...data.signal_history].reverse().map((h: any, i: number) => (
                  <div key={i} title={`${h.date}: ${h.signal?.replace(/_/g,' ')}`} className={`w-5 h-5 rounded-sm ${h.signal==='LONG_BUILDUP'?'bg-emerald-500':h.signal==='SHORT_BUILDUP'?'bg-red-500':h.signal==='SHORT_COVERING'?'bg-cyan-500':h.signal==='LONG_UNWINDING'?'bg-orange-500':'bg-gray-700'}`}/>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function MarketPulse() {
  const [analyses, setAnalyses]       = useState<IndexAnalysis[]>([])
  const [cmps, setCmps]               = useState<Record<string,number>>({})
  const [cprData, setCprData]         = useState<CPRRow[]>([])
  // BUG FIX (Oct 3 2026): pulseStocks/breadth used to read sessionStorage
  // synchronously in the useState lazy initializer, which runs during the
  // initial render. SSR has no sessionStorage (falls back to the empty
  // default), but the client's first render DOES see real cached data when
  // a returning visitor has it -- so the client's first-paint markup didn't
  // match the server-rendered HTML, which is exactly what triggers React's
  // hydration-mismatch crash (#418/#423) and left the whole page frozen on
  // "Loading...". Fix: keep the SSR-safe default here, and only read the
  // real cached value inside a useEffect below (client-only, after mount),
  // so hydration always starts from a matching empty state.
  const [pulseStocks, setPulseStocks] = useState<PulseStock[]>([])
  const [pulseMeta, setPulseMeta] = useState<{ date?: string; live?: boolean; snapshots?: number }>({})
  // Oct 16 2026: "sectors are 0" -- /oi-pulse occasionally comes back empty
  // or slow (same root cause as the fetchWithTimeout fix above), and when
  // that happens the page silently falls back to the CPR-only feed, which
  // has no real price-change data, so Sector Performance reads "0%" for
  // everything with no sign anything is wrong. The old fix was a single
  // blind retry 4s after first load -- fine for a brief blip, but useless
  // if the backend hiccup runs longer than that. retryAttemptsRef tracks
  // how many times fetchData has had to retry because pulse data came back
  // empty, so it can keep trying (with a growing delay) instead of giving
  // up silently after one shot.
  const retryAttemptsRef = useRef(0)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Dec 25 2026: a load that fails is tried again after ~3s, 4s, 6s, 9s and so on for about a minute, with a
  // "Reconnecting…" note; only then does the error and Retry button show (lib/reconnect.ts has the timing).
  const [reconnecting, setReconnecting] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)      // goes up after a recovery, so the small cards reload too
  const failSinceRef = useRef(0)
  const runRef = useRef(0)                            // only the newest load may decide "failed" or "recovered"
  // 'ok' = data came; 'empty' = the server answered but has nothing yet (try again quietly); 'fail' = no answer
  type LoadResult = 'ok' | 'empty' | 'fail'
  function loadFinished(run: number, result: LoadResult) {
    if (run !== runRef.current) return
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null }
    if (result === 'ok') {
      if (failSinceRef.current) setReloadKey(k => k + 1)
      failSinceRef.current = 0
      retryAttemptsRef.current = 0
      setReconnecting(false)
      return
    }
    if (!failSinceRef.current) failSinceRef.current = Date.now()
    const delay = reconnectDelay(retryAttemptsRef.current, Date.now() - failSinceRef.current, result === 'empty')
    if (delay === null) {
      failSinceRef.current = 0
      retryAttemptsRef.current = 0
      setReconnecting(false)
      setFetchAttempted(true)
      return
    }
    retryAttemptsRef.current += 1
    setReconnecting(result === 'fail')
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null
      if (document.visibilityState === 'visible') { fetchRef.current(); return }
      // Hidden tab: do nothing until the member is back on it
      const onShow = () => {
        if (document.visibilityState !== 'visible') return
        document.removeEventListener('visibilitychange', onShow)
        if (run === runRef.current) { failSinceRef.current = 0; retryAttemptsRef.current = 0; fetchRef.current() }
      }
      document.addEventListener('visibilitychange', onShow)
    }, delay)
  }
  useEffect(() => () => { if (retryTimerRef.current) clearTimeout(retryTimerRef.current) }, [])
  const [breadth, setBreadth] = useState({ bullish:0, bearish:0, neutral:0, total:0 })

  // Oct 14 2026: this used to run unconditionally on mount, so the cached
  // breadth numbers from an earlier, genuinely-logged-in visit would paint
  // on screen before the separate checkAuth() effect below had a chance to
  // notice the session is gone and redirect away -- a real, if brief,
  // "data visible without a current login" gap. Folded into the auth check
  // itself so cached data only ever applies once a live session is
  // confirmed; no session means this never runs at all.
  function applyBreadthCache() {
    try {
      const cached = sessionStorage.getItem('gn_breadth_stocks')
      const dateCached = sessionStorage.getItem('gn_breadth_cache')
      if (cached && dateCached) {
        const today = new Date().toISOString().slice(0, 10)
        const meta = JSON.parse(dateCached)
        const ageMs = Date.now() - (meta.savedAt || 0)
        if (meta.date === today && ageMs < 10 * 60 * 1000) setPulseStocks(JSON.parse(cached))
      }
    } catch {}
    try {
      const cached = sessionStorage.getItem('gn_breadth_cache')
      if (cached) {
        const parsed = JSON.parse(cached)
        const today = new Date().toISOString().slice(0, 10)
        const ageMs = Date.now() - (parsed.savedAt || 0)
        if (parsed.date === today && ageMs < 10 * 60 * 1000) {
          setBreadth({ bullish: parsed.bullish, bearish: parsed.bearish, neutral: parsed.neutral, total: parsed.total })
        }
      }
    } catch {}
  }
  const [loading, setLoading]         = useState(true)
  // Oct 31 2026: new dashboard-format feed is previewable with ?v=new while Manish reviews it.
  const [newFeed, setNewFeed]         = useState(false)
  const [diwaliReplay, setDiwaliReplay] = useState(0) // Nov 7 2026: Diwali touch, see components/DiwaliVibe.tsx
  // Customisable Pulse blocks (new layout only): hidden block ids, remembered per browser.
  const [hiddenBlocks, setHiddenBlocks] = useState<string[]>([])
  const [showCustomise, setShowCustomise] = useState(false)
  useEffect(() => {
    try { const raw = localStorage.getItem('gn_pulse_hidden'); if (raw) setHiddenBlocks(JSON.parse(raw)) } catch {}
  }, [])
  const toggleBlock = (id: string) => setHiddenBlocks(prev => {
    const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    try { localStorage.setItem('gn_pulse_hidden', JSON.stringify(next)) } catch {}
    return next
  })
  const vis = (id: string) => !newFeed || !hiddenBlocks.includes(id)
  // Nov 2 2026: OI basis for the new layout. 'combined' = near + next month futures OI together
  // (matches how other tools show it, and stays meaningful during the roll week); 'near' = near month only.
  const [oiBasis, setOiBasis] = useState<'near' | 'combined'>('combined')
  useEffect(() => {
    try { const v = localStorage.getItem('gn_oi_basis'); if (v === 'near' || v === 'combined') setOiBasis(v) } catch {}
  }, [])
  const chooseOiBasis = (v: 'near' | 'combined') => { setOiBasis(v); try { localStorage.setItem('gn_oi_basis', v) } catch {} }
  useEffect(() => {
    try { setNewFeed(new URLSearchParams(window.location.search).get('v') !== 'old') } catch { setNewFeed(true) }  // Nov 5 2026: new Pulse is the default; ?v=old keeps the legacy layout
  }, [])
  const [lastUpdate, setLastUpdate]   = useState('')
  const [closes, setCloses]           = useState<Record<string,number>>({})
  const dataStatus = useDataStatus()
  const finalAt = finalStamp(dataStatus)
  const [searchedSymbol, setSearchedSymbol] = useState<string|null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [uoaSignals, setUoaSignals]   = useState<any[]>([])
  const [activeSector, setActiveSector] = useState<string|null>(null)
  const [activeBreadth, setActiveBreadth] = useState<'bullish'|'bearish'|'neutral'|null>(null)
  const [ivData, setIvData] = useState<Record<string, {atm_iv:number, iv_min:number, iv_max:number}>>({})
  // BUG FIX (Oct 3 2026): was an inline IIFE in JSX using new Date() at
  // render time -- same hydration-mismatch class as isMarketOpen above.
  // Default false matches SSR; real value set client-only post-mount.
  const [isPreOpen, setIsPreOpen] = useState(false)
  // FIX (Oct 24 2026): the top ticker bar used to say "LIVE" unconditionally,
  // any day, any hour -- flagged by Manish as misleading on a Saturday when
  // there's no live capture running at all. Mirrors the same
  // weekday+9:15-15:30 IST check already used in contexts/AlertsContext.tsx.
  const [marketOpen, setMarketOpen] = useState(false)
  // FIX (Oct 24 2026): "Loading index data..." used to render forever
  // whenever /index-data genuinely came back with zero rows or failed (not
  // just while a request was in flight) -- indistinguishable from an
  // actually-stuck spinner, and the single biggest driver of "this page
  // loading is very repetitive and unsolved" reports. fetchAttempted flips
  // true once the independent index-data fetch below settles (success or
  // failure), so the empty state can tell "still loading" apart from
  // "tried, nothing to show."
  const [fetchAttempted, setFetchAttempted] = useState(false)
  // ADX map fetch removed (Jul 27 2026) — built and shipped, but results
  // weren't giving the desired signal quality, so it's turned off for now
  // rather than kept running (it was also the single slowest fetch on this
  // page by a wide margin — 12+s vs under 1.5s for everything else).

  useEffect(() => {
    async function checkAuth() {
      // Oct 15 2026: getSessionCached() can reject on a one-off cross-tab
      // lock race (see lib/supabase.ts) -- retry once rather than leaving
      // this page stuck with no redirect and no cached data applied.
      let session
      try {
        ({ data: { session } } = await getSessionCached())
      } catch {
        try {
          ({ data: { session } } = await getSessionCached())
        } catch {
          return
        }
      }
      if (!session) { window.location.href = '/login'; return }
      // Only once a live session is confirmed does cached data get applied.
      applyBreadthCache()
    }
    checkAuth()
  }, [])

  useEffect(() => {
    function calc() {
      const now = new Date()
      const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
      const h = ist.getHours(), m = ist.getMinutes(), day = ist.getDay()
      setIsPreOpen(day !== 0 && day !== 6 && (h < 9 || (h === 9 && m < 15)))
      const totalMin = h * 60 + m
      setMarketOpen(day !== 0 && day !== 6 && totalMin >= 555 && totalMin <= 930)
    }
    calc()
    const t = setInterval(calc, 60 * 1000)
    return () => clearInterval(t)
  }, [])

  // BUG FIX (Sep 12 2026): fetchData used to fetch cpr/oi-pulse/uoa/52wh
  // with Promise.all and one shared try/catch around everything down to
  // /index-data -- so if ANY single endpoint failed (e.g. a transient
  // Supabase timeout during the 5-min capture cycle), the whole function
  // bailed before ever calling setAnalyses(), leaving the homepage stuck
  // on "Loading index data..." forever even after loading finished. Each
  // fetch now degrades independently (Promise.allSettled) so one flaky
  // endpoint no longer blanks the rest of the page, and /index-data (the
  // data that unsticks "Loading index data...") is fetched unconditionally
  // regardless of whether the other four succeeded.
  async function fetchData() {
    lastFetchRef.current = Date.now()
    const run = ++runRef.current
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null }
    setLoading(true)
    // Oct 14 2026: same reasoning as applyBreadthCache() above -- don't let
    // a cached, possibly-real CPR snapshot paint before we know there's a
    // live session to show it to. checkAuth() redirects away the moment it
    // finds none, but it runs in its own effect, so this guard is what
    // actually stops the cache read here from racing ahead of it.
    let session
    try {
      ({ data: { session } } = await getSessionCached())
    } catch {
      try {
        ({ data: { session } } = await getSessionCached())
      } catch {
        setLoading(false)
        loadFinished(run, 'fail')
        return
      }
    }
    if (!session) { setLoading(false); return }
    try {
      const cached = sessionStorage.getItem('gn_cpr_cache')
      const cacheTime = sessionStorage.getItem('gn_cpr_time')
      const cacheAge = cacheTime ? Date.now() - Number(cacheTime) : Infinity
      if (cached && cacheAge < 5 * 60 * 1000) { setCprData(JSON.parse(cached)); setLoading(false) }
    } catch {}
    // Oct 20 2026 (second pass -- "still slow"): UOA and index-data don't
    // feed into the cpr/oi-pulse/52wh enrichment below, but were still
    // awaited in the SAME Promise.allSettled as those three -- so the main
    // Pulse table (and the global `loading` flag) waited on the SLOWEST of
    // all five calls, even for the two that have nothing to do with it.
    // Each independent group now fires, resolves, and paints on its own:
    // a slow UOA or index-data response no longer holds up the CPR/Pulse
    // table (and vice versa), so the page's main content shows as soon as
    // ITS OWN three calls are back, not whichever of all five is slowest.
    fetchWithTimeout(`${API}/uoa`).then(r => r.json()).then(uoaJson => {
      setUoaSignals(uoaJson?.signals || [])
    }).catch(e => console.error('uoa failed:', e))

    const indexDone: Promise<LoadResult> = fetchWithTimeout(`${API}/index-data`).then(answerOrThrow).then(indexJson => {
      if (indexJson?.timestamp) {
        const ts = indexJson.timestamp
        // Nov 6 2026: backend sends a true UTC timestamp, so show it in IST (was labelled UTC, i.e. 5.5h behind)
        setLastUpdate(new Date(ts).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}))
        lastOkRef.current = Date.now()  // Dec 1 2026: last time live data really arrived (used by the wake-up catch-up below)
        const cmpMap2: Record<string,number> = {}
        const seen = new Set<string>()
        ;(indexJson.cmps || []).forEach((c:any) => { if(!seen.has(c.symbol)){cmpMap2[c.symbol]=c.cmp;seen.add(c.symbol)} })
        setCmps(cmpMap2)
        // Dec 30 2026: after hours the cards show the official close; PCR near ATM keeps the price the options were read at
        setCloses(indexJson.closes || {})
        const indexData = indexJson.rows || []
        const idxResults = PULSE_CARD_SYMBOLS
          .map(s => analyzeIndex(indexData as OIRecord[], s, cmpMap2[s]||0))
          .filter(Boolean) as IndexAnalysis[]
        setAnalyses(idxResults)
        // Nov 12 2026: switch index-card PCR to the whole-chain figure (every strike of the
        // nearest expiry, same as brokers/Sensibull) from /pcr-trend. Falls back silently
        // to the figure above when the whole-chain series isn't available yet.
        Promise.all(PULSE_CARD_SYMBOLS.map(sym =>
          fetchWithTimeout(`${API}/pcr-trend/${sym}?last_session=1`).then(r => r.json()).catch(() => null)
        )).then(trends => {
          const wc: Record<string, number> = {}
          PULSE_CARD_SYMBOLS.forEach((sym, i) => {
            const t = trends[i]
            const last = t?.basis === 'whole_chain' ? t.points?.[t.points.length - 1] : null
            if (last && last.pcr > 0) wc[sym] = Math.round(last.pcr * 100) / 100
          })
          if (!Object.keys(wc).length) return
          setAnalyses(prev => prev.map(a => {
            const v = wc[a.symbol]
            if (v === undefined) return a
            let posture: 'BULLISH'|'BEARISH'|'NEUTRAL' = 'NEUTRAL', strength = 50
            if (v > 1.2) { posture = 'BULLISH'; strength = Math.min(95, 55 + (v - 1.2) * 25) }
            else if (v < 0.8) { posture = 'BEARISH'; strength = Math.min(95, 55 + (0.8 - v) * 40) }
            return { ...a, pcrNear: a.pcr, pcr: v, posture, postureStrength: Math.round(strength) }
          }))
        })
      }
      setFetchAttempted(true)
      return indexJson?.timestamp ? 'ok' : 'empty'
    }).catch(e => { console.error('index-data failed:', e); return 'fail' })

    try {
      // CPR / OI-pulse / 52-week-high enrich each other (CPR + 52wh data is
      // merged onto each pulse row below), so these three stay batched
      // together -- but no longer wait on uoa/index-data above.
      const results = await Promise.allSettled([
        fetchWithTimeout(`${API}/cpr-scanner`).then(r => r.json()),
        fetchWithTimeout(`${API}/oi-pulse`).then(answerOrThrow),
        fetchWithTimeout(`${API}/52-week-high`).then(r => r.json()),
      ])
      const ok = (r: PromiseSettledResult<any>) => r.status === 'fulfilled' ? r.value : null
      const [cprJson, pulseJson, week52Json] = results.map(ok)
      results.forEach((r, i) => {
        if (r.status === 'rejected') {
          console.error(['cpr-scanner','oi-pulse','52-week-high'][i], 'failed:', r.reason)
        }
      })
      const week52Map = Object.fromEntries((week52Json?.rows || []).map((r: any) => [r.symbol, r]))
      const cprRows: CPRRow[] = cprJson?.data || []
      if (cprJson) setCprData(cprRows)
      if (cprJson) try {
        sessionStorage.setItem('gn_cpr_cache', JSON.stringify(cprRows))
        sessionStorage.setItem('gn_cpr_time', String(Date.now()))
      } catch {}
      // Dec 25 2026: a refresh that got no pulse data must not wipe the numbers already on screen
      if (!(pulseJson?.items || []).length) {
        setLoading(false)
        const idx = await indexDone
        loadFinished(run, idx === 'fail' || results[1].status === 'rejected' ? 'fail' : 'empty')
        return
      }
      const cprMap = Object.fromEntries(cprRows.map((c: CPRRow) => [c.symbol, c]))
      const pulseItems = pulseJson?.items || []
      if (pulseJson) setPulseMeta({ date: pulseJson.active_date, live: !!pulseJson.is_live, snapshots: pulseJson.snapshots })
      const enrichedPulse: PulseStock[] = pulseItems.map((p: any) => ({
        symbol: p.symbol, cmp: p.ltp || p.cmp || 0,
        oi_chg_pct: p.oi_chg_pct || 0, oi_comb: p.fut_oi_chg_pct_combined ?? null, price_chg_pct: p.price_chg_pct || 0,
        signal: p.signal || 'NEUTRAL', label: p.label || '—',
        oi_now: p.oi_now, oi_prev: p.oi_prev, vol_surge: p.vol_surge || false, vol_ratio: p.vol_ratio,
        has_oi_signal: (cprMap[p.symbol] as CPRRow)?.has_oi_signal || false,
        width_pct: (cprMap[p.symbol] as CPRRow)?.width_pct,
        width_pts: (cprMap[p.symbol] as CPRRow)?.width_pts,
        width_emoji: (cprMap[p.symbol] as CPRRow)?.width_emoji,
        cpr_position: (cprMap[p.symbol] as CPRRow)?.cpr_position,
        confluence: (cprMap[p.symbol] as CPRRow)?.confluence || false,
        week52_high: week52Map[p.symbol]?.week52_high,
        pct_from_52w_high: week52Map[p.symbol]?.pct_from_52w_high,
        at_52w_high: week52Map[p.symbol]?.at_52w_high || false,
      }))
      setPulseStocks(enrichedPulse)
      setLoading(false)
      indexDone.then(res => loadFinished(run, res))
      let bull=0, bear=0, neut=0
      pulseItems.forEach((s: any) => {
        if (s.price_chg_pct > 0) bull++
        else if (s.price_chg_pct < 0) bear++
        else neut++
      })
      const newBreadth = { bullish:bull, bearish:bear, neutral:neut, total:pulseItems.length }
      setBreadth(newBreadth)
      // Persist EOD breadth so it survives post-market page refreshes
      if (pulseItems.length > 0) {
        try {
          const today = new Date().toISOString().slice(0, 10)
          sessionStorage.setItem('gn_breadth_cache', JSON.stringify({ ...newBreadth, date: today, savedAt: Date.now() }))
          sessionStorage.setItem('gn_breadth_stocks', JSON.stringify(pulseItems))
        } catch {}
      }
    } catch(e) {
      console.error('cpr/oi-pulse/52wh block failed:', e)
      setLoading(false)
      loadFinished(run, 'fail')
    }
  }

  // Nov 4 2026: auto-refresh is now ON by default (every 3 min) but only while
  // the tab is visible and the market is open, so the homepage no longer goes
  // stale. The old 'Auto' button still works as a manual on/off.
  // Nov 14 2026: (1) a tick is skipped if a fetch started less than 20s ago (no double-fetch when a tab
  // wakes up and a timer fires together); (2) after the close the tab keeps refreshing, at most every
  // 10 minutes until 22:30 IST, so a page left open picks up the evening's final data without a reload.
  const lastFetchRef = useRef(0)
  const autoTick = () => {
    try {
      if (document.visibilityState !== 'visible') return
      const ist = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
      const d = ist.getDay(), m = ist.getHours() * 60 + ist.getMinutes()
      if (d === 0 || d === 6 || m < 540 || m > 22 * 60 + 30) return
      const sinceLast = Date.now() - lastFetchRef.current
      if (sinceLast < 20000) return
      if (m > 945 && sinceLast < 10 * 60 * 1000) return
    } catch {}
    fetchData()
  }
  const { enabled: autoEnabled, toggle: toggleAuto, countdownStr } = useAutoRefresh(autoTick, 3 * 60 * 1000, true)

  // Dec 1 2026: a tab left in the background (or a laptop that slept) came back showing old numbers until the
  // member pressed Refresh. The 3-minute timer does try on wake-up, but that first request often goes out before
  // the network or the login session is back, fails quietly, and then nothing tries again for 3 minutes. Now,
  // whenever the tab is shown again and the last SUCCESSFUL load is older than 2.5 minutes (10 minutes after the
  // close), it refreshes after a short pause and keeps re-trying (10s, 25s, 60s) until a load actually succeeds.
  const lastOkRef = useRef(0)
  const fetchRef = useRef<() => void>(() => {})
  fetchRef.current = fetchData
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = []
    const clearAll = () => { timers.forEach(clearTimeout); timers = [] }
    const maxAgeMs = (): number | null => {
      try {
        const ist = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
        const d = ist.getDay(), m = ist.getHours() * 60 + ist.getMinutes()
        if (d === 0 || d === 6 || m < 540 || m > 22 * 60 + 30) return null
        return m > 945 ? 10 * 60 * 1000 : 2.5 * 60 * 1000
      } catch { return 2.5 * 60 * 1000 }
    }
    const catchUp = (attempt: number) => {
      if (document.visibilityState !== 'visible') return
      const maxAge = maxAgeMs()
      if (maxAge === null) return
      if (lastOkRef.current && Date.now() - lastOkRef.current <= maxAge) return
      if (Date.now() - lastFetchRef.current >= 5000) { try { fetchRef.current() } catch {} }  // the 3-min timer may just have fired
      const delays = [10000, 25000, 60000]
      if (attempt < delays.length) timers.push(setTimeout(() => catchUp(attempt + 1), delays[attempt]))
    }
    const wake = () => {
      if (document.visibilityState !== 'visible') return
      clearAll()
      timers.push(setTimeout(() => catchUp(0), 1200))
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    window.addEventListener('pageshow', wake)
    window.addEventListener('online', wake)
    return () => {
      clearAll()
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      window.removeEventListener('pageshow', wake)
      window.removeEventListener('online', wake)
    }
  }, [])
  useEffect(() => {
    fetchData()
    // BUG FIX (Oct 18 2026): removed the old unconditional "blind retry"
    // that always re-ran fetchData() 4s after every single mount (Sep 12
    // 2026 note below), regardless of whether the first call succeeded --
    // confirmed live it was doubling every request on this page
    // (cpr-scanner/oi-pulse/uoa/52-week-high/index-data all firing twice
    // per load) and was the single biggest contributor to the homepage
    // feeling slow, on top of being needless extra backend load. The Oct
    // 16 2026 retryAttemptsRef mechanism below already covers the real
    // failure case this was meant for (oi-pulse coming back empty) --
    // it only retries when something actually needs it, with backoff,
    // capped at 3 attempts -- so the blind one was pure redundancy once
    // that landed.
    // Fetch IV range for index cards
    supabase.from('iv_history')
      .select('symbol, atm_iv, trade_date')
      .in('symbol', PULSE_CARD_SYMBOLS)
      .order('trade_date', { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (!data) return
        const grouped: Record<string, number[]> = {}
        data.forEach((r: any) => {
          if (!grouped[r.symbol]) grouped[r.symbol] = []
          grouped[r.symbol].push(parseFloat(r.atm_iv))
        })
        const result: Record<string, {atm_iv:number, iv_min:number, iv_max:number}> = {}
        Object.entries(grouped).forEach(([sym, vals]) => {
          result[sym] = { atm_iv: vals[0], iv_min: Math.min(...vals), iv_max: Math.max(...vals) }
        })
        setIvData(result)
      })
    return () => { if (retryTimerRef.current) clearTimeout(retryTimerRef.current) }
  }, [])

  const cprMap = Object.fromEntries(cprData.map(c => [c.symbol, c]))
  const warZoneCount = pulseStocks.filter(s => (s.width_pct||1)<0.3 && s.has_oi_signal).length
  const feedStocks: PulseStock[] = pulseStocks.length > 0
    ? (newFeed && oiBasis === 'combined'
        ? pulseStocks.map(s => (s.oi_comb != null ? { ...s, oi_chg_pct: s.oi_comb } : s))
        // Nov 20 2026: in rollover week the near-month figure falls (OI moves to next month) while the stock's
        // label is worked out on near + next month, so the table could show "Long Buildup" next to a big negative
        // near-month OI change. When the two figures point opposite ways, label the row "Rollover" instead.
        : (newFeed ? pulseStocks.map(s => (
            s.oi_comb != null && Math.abs(s.oi_chg_pct) >= 5 && Math.sign(s.oi_chg_pct) !== Math.sign(s.oi_comb) && s.signal !== 'NEUTRAL'
              ? { ...s, signal: 'ROLLOVER', label: 'Rollover' } : s)) : pulseStocks))
    : cprData.map(c => ({
    symbol: c.symbol, cmp: c.last_cmp||c.cmp||0, oi_chg_pct:0, price_chg_pct:0,
    signal:'NEUTRAL', label:'—', has_oi_signal:c.has_oi_signal||false,
    width_pct:c.width_pct, width_pts:c.width_pts, width_emoji:c.width_emoji,
    cpr_position:c.cpr_position, confluence:c.confluence||false,
  }))
  // Nov 21 2026: rollover week = near-month OI is falling hard for many stocks at once (positions moving to next month).
  const rolloverWeek = pulseStocks.length > 0 &&
    pulseStocks.filter(s => s.oi_comb != null && s.oi_chg_pct <= -5).length >= Math.max(20, Math.floor(0.15 * pulseStocks.length))
  const suggestions = searchQuery.length >= 1 ? ALL_SYMBOLS.filter(s => s.startsWith(searchQuery.toUpperCase())).slice(0,8) : []

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/"/>
      {isPreOpen && (
        <a href="/premarket" className="flex items-center justify-between px-4 py-2.5 bg-amber-950/60 border-b border-amber-700/50 hover:bg-amber-950/80 transition-colors group">
          <div className="flex items-center gap-3">
            <span className="text-amber-400 text-sm font-black animate-pulse">⚡ PRE-OPEN</span>
            <span className="text-amber-200/80 text-xs">Market opens at 9:15 AM · View CPR setups, OI buildup &amp; confluence picks</span>
          </div>
          <span className="text-amber-400 text-xs font-bold group-hover:translate-x-1 transition-transform">View Report →</span>
        </a>
      )}
      <div className="bg-gray-950 border-b border-gray-800/50 overflow-hidden">
        <div className="flex items-center h-9">
          <div className={`flex-shrink-0 border-r px-3 h-full flex items-center gap-1.5 ${marketOpen ? 'bg-emerald-950 border-emerald-800/50' : 'bg-gray-900 border-gray-800'}`}>
            {marketOpen && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"/>}
            <span className={`text-xs font-black tracking-wider ${marketOpen ? 'text-emerald-400' : 'text-gray-500'}`}>
              {marketOpen ? 'LIVE' : 'MARKET CLOSED'}
            </span>
          </div>
          <DataStatusTag st={dataStatus}/>
          <div className="flex items-center gap-6 px-4 overflow-x-auto scrollbar-hide">
            {analyses.map(a => (
              <button key={a.symbol} onClick={() => setSearchedSymbol(a.symbol)} className="flex items-center gap-2 flex-shrink-0 hover:opacity-80">
                <span className="text-xs font-black text-white">{a.symbol}</span>
                <span className="text-xs font-bold text-amber-400">₹{(closes[a.symbol] ?? cmps[a.symbol])?.toLocaleString()||'—'}</span>
                <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${a.pcr>1?'text-emerald-400 bg-emerald-950':'text-red-400 bg-red-950'}`}>PCR {a.pcr.toFixed(2)}</span>
              </button>
            ))}
            {warZoneCount > 0 && (
              <span className="flex items-center gap-1 text-xs text-orange-400 font-bold flex-shrink-0">
                <Zap size={10}/>{warZoneCount} War Zone
              </span>
            )}
          </div>
          <ExpiryCountdown/>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-6 py-6 md:py-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-6 gap-3">
          <div>
            <h1 className="text-3xl font-black text-white tracking-tight mb-1">Market Pulse<Diya onClick={() => setDiwaliReplay(n => n + 1)}/><DiwaliVibe replayKey={diwaliReplay}/><XmasTree/></h1>
            <p className="text-gray-500 text-sm">Live OI flow · CPR context · War zone detection</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
              {reconnecting && analyses.length > 0 && (
              <div role="status" className="flex items-center gap-1.5 text-xs text-amber-400 bg-amber-950/40 border border-amber-800/50 rounded-lg px-3 py-2">
                <RefreshCw size={11} className="animate-spin"/>Reconnecting…
              </div>
            )}
              {finalAt ? (
              <div className="flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-950/40 border border-emerald-800/50 rounded-lg px-3 py-2">
                <Clock size={11}/>Final data · {finalAt}
              </div>
            ) : lastUpdate && (
              <div className="flex items-center gap-1.5 text-xs text-gray-600 bg-gray-900 border border-gray-800 rounded-lg px-3 py-2">
                <Clock size={11}/>📸 {lastUpdate}
              </div>
            )}
            <button onClick={toggleAuto} className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border transition-all ${autoEnabled?'bg-emerald-950/60 text-emerald-400 border-emerald-800/60':'bg-gray-900/40 text-gray-500 border-gray-800'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${autoEnabled?'bg-emerald-400 animate-pulse':'bg-gray-600'}`}/>
              {autoEnabled ? countdownStr : 'Auto'}
            </button>
            <button onClick={fetchData} disabled={loading} className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-sm font-medium text-white rounded-lg border border-gray-700 transition-all">
              <RefreshCw size={13} className={loading?'animate-spin':''}/>Refresh
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-6">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"/>
              <input value={searchQuery} onChange={e => setSearchQuery(e.target.value.toUpperCase())}
                onKeyDown={e => e.key==='Enter' && searchQuery && setSearchedSymbol(searchQuery)}
                placeholder="Deep dive any F&O stock… RELIANCE, TCS, NIFTY"
                className="w-full bg-gray-900 border border-gray-700 text-white text-sm rounded-xl pl-9 pr-4 py-3 focus:outline-none focus:border-emerald-500 placeholder:text-gray-600"/>
              {suggestions.length > 0 && !searchedSymbol && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-gray-900 border border-gray-700 rounded-xl overflow-hidden z-50 shadow-xl">
                  {suggestions.map(s => (
                    <button key={s} onClick={() => { setSearchedSymbol(s); setSearchQuery(s) }}
                      className="w-full text-left px-4 py-2.5 text-sm text-gray-300 hover:bg-gray-800 hover:text-white font-medium">{s}</button>
                  ))}
                </div>
              )}
            </div>
            <button onClick={() => searchQuery && setSearchedSymbol(searchQuery)} disabled={!searchQuery}
              className="flex items-center gap-2 px-5 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm rounded-xl">
              <Search size={14}/>Search
            </button>
          </div>
        </div>

        {/* Stock command centre */}
        {searchedSymbol && <StockCommandCentre symbol={searchedSymbol} showFull={newFeed} onClose={() => { setSearchedSymbol(null); setSearchQuery('') }}/>}

        {/* Index cards */}
        {reconnecting && analyses.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center mb-6" role="status">
            <div className="flex items-center gap-2 text-amber-400/90 text-sm">
              <RefreshCw size={14} className="animate-spin"/>Reconnecting…
            </div>
          </div>
        ) : loading && analyses.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            {[1,2,3].map(i => (
              <div key={i} className="rounded-2xl border border-gray-800 bg-gray-900/30 p-5 animate-pulse space-y-4">
                <div className="flex justify-between"><div className="h-5 w-24 bg-gray-800 rounded"/><div className="h-6 w-20 bg-gray-800 rounded-full"/></div>
                <div className="grid grid-cols-3 gap-2">{[1,2,3].map(j=><div key={j} className="h-16 bg-gray-800 rounded-xl"/>)}</div>
              </div>
            ))}
          </div>
        ) : analyses.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            {analyses.map(a => (
              <div key={a.symbol} onClick={() => setSearchedSymbol(a.symbol)} className="cursor-pointer">
                <IndexCard a={a} cpr={cprMap[a.symbol]} cmp={closes[a.symbol] ?? cmps[a.symbol]} iv={ivData[a.symbol]}/>
              </div>
            ))}
          </div>
        ) : fetchAttempted ? (
          // FIX (Oct 24 2026): this used to render the loading spinner text
          // ("Loading index data...") forever whenever the fetch genuinely
          // came back with nothing -- a stale/empty /index-data response, a
          // swallowed error, an expired session -- which read as the page
          // being permanently stuck. Now that a real attempt has finished
          // and still has nothing to show, say so plainly and offer Retry
          // instead of lying about still loading.
          <div className="flex flex-col items-center justify-center py-8 text-center mb-6 gap-2">
            <p className="text-gray-500 text-sm">
              {marketOpen ? "Couldn't load live index data." : "No index data available right now."}
            </p>
            <button onClick={fetchData} className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-xs font-medium text-white rounded-lg border border-gray-700">
              <RefreshCw size={12}/>Retry
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-8 text-center mb-6">
            <div className="flex items-center gap-2 text-gray-600 text-sm">
              <RefreshCw size={14} className="animate-spin"/>Loading index data...
            </div>
          </div>
        )}
        
        {/* Customise (preview) */}
        {newFeed && (
          <div className="mb-3 flex flex-col items-end">
            <div className="flex items-center gap-2 flex-wrap justify-end">
            <div className="flex items-center gap-1 text-[11px] text-gray-400">
              <span>OI basis:</span>
              {(['combined', 'near'] as const).map(v => (
                <button key={v} onClick={() => chooseOiBasis(v)}
                  className={`px-2 py-1 rounded-md border ${oiBasis === v ? 'border-indigo-500 text-indigo-200 bg-indigo-500/10' : 'border-gray-700 text-gray-400 hover:text-white'}`}>
                  {v === 'combined' ? 'Near + next month' : 'Near month'}
                </button>
              ))}
            </div>
            <button onClick={() => setShowCustomise(v => !v)}
              className="text-xs text-gray-300 border border-gray-700 rounded-lg px-3 py-1.5 hover:text-white">⚙ Customise this page{hiddenBlocks.length ? ` · ${hiddenBlocks.length} hidden` : ''}</button>
            </div>
            {oiBasis === 'near' && rolloverWeek && (
              <p className="mt-2 max-w-xl text-right text-[11px] text-amber-300/90">
                Rollover week: near-month OI is falling as positions move to the next month. Switch to Near + next month to see real positioning.
              </p>
            )}
            {showCustomise && (
              <div className="mt-2 w-full sm:w-auto rounded-xl border border-gray-700 bg-gray-900/60 p-3">
                <p className="text-[11px] text-gray-500 mb-2">Choose which sections to show. Saved on this browser.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                  {([['now', "What's happening right now"], ['screens', 'Screens (Scans & Heatmap)'], ['sectors', 'Sector performance'], ['spotlight', 'Spotlight'], ['leaders', 'Activity leaders'], ['breakout', 'Volume + OI breakout'], ['breadth', 'Market breadth']] as const).map(([id, label]) => (
                    <label key={id} className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={!hiddenBlocks.includes(id)} onChange={() => toggleBlock(id)} className="accent-indigo-500" />{label}
                    </label>
                  ))}
                </div>
                {hiddenBlocks.length > 0 && <button onClick={() => { setHiddenBlocks([]); try { localStorage.removeItem('gn_pulse_hidden') } catch {} }} className="mt-2 text-[11px] text-indigo-300 hover:text-indigo-200">Show everything again</button>}
              </div>
            )}
          </div>
        )}

        {/* What's happening right now (preview) */}
        {newFeed && vis('now') && <PulseNowStrip stocks={feedStocks} loading={loading || reconnecting} reloadKey={reloadKey} day={pulseMeta?.date || null} onSymbolClick={(sym) => { setSearchedSymbol(sym); setSearchQuery(sym); try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {} }}/>}

        {newFeed && vis('screens') && feedStocks.length > 0 && <PulseScreens stocks={feedStocks} sectors={SECTOR_MAP} onSymbolClick={(sym) => { setSearchedSymbol(sym); setSearchQuery(sym); try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {} }}/>}

        {/* Sector Performance */}
{vis('sectors') && feedStocks.length > 0 && (() => {
  const sectorPerf = getSectorPerf(feedStocks.filter(s => !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(s.symbol)))
  const hasData = sectorPerf.some(s => s.avg !== 0)
  
  const sectorStocks = activeSector
    ? feedStocks.filter(s => (SECTOR_MAP[activeSector] || []).includes(s.symbol))
        .sort((a, b) => (b.price_chg_pct || 0) - (a.price_chg_pct || 0))
    : []

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Sector Performance</h2>
        <span className="text-xs text-gray-600">{hasData ? 'Avg % change · click sector to drill down' : 'CPR-based ranking'}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {sectorPerf.map(({ sector, avg, count }) => (
          <button key={sector}
            onClick={() => { const next = activeSector === sector ? null : sector; setActiveSector(next); if (newFeed && next) setTimeout(() => { try { document.getElementById('pulse-feed')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) } catch {} }, 80) }}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-all
              ${activeSector === sector
                ? 'ring-1 ring-white/30 scale-105'
                : 'hover:scale-105'
              }
              ${avg > 0 ? 'bg-emerald-950/40 border-emerald-800/50' : avg < 0 ? 'bg-red-950/40 border-red-800/50' : 'bg-gray-900/40 border-gray-800/50'}`}>
            <span className="text-gray-300 font-normal">{sector}</span>
            <span className={avg > 0 ? 'text-emerald-400 font-bold' : avg < 0 ? 'text-red-400 font-bold' : 'text-gray-500'}>
              {avg > 0 ? '+' : ''}{avg}%
            </span>
            <span className="text-gray-600">({count})</span>
            <span className="text-gray-600 text-[10px]">{activeSector === sector ? '▲' : '▼'}</span>
          </button>
        ))}
      </div>

      {/* Drill-down panel */}
      {activeSector && !newFeed && sectorStocks.length > 0 && (
        <div className="mt-3 bg-gray-900/30 border border-gray-700/50 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-bold text-white">{activeSector} — {sectorStocks.length} stocks</p>
            <button onClick={() => setActiveSector(null)} className="text-gray-600 hover:text-white text-xs">✕ close</button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {sectorStocks.map(s => (
              <button key={s.symbol}
                onClick={() => { setSearchedSymbol(s.symbol); setSearchQuery(s.symbol) }}
                className="flex items-center justify-between bg-gray-800/50 border border-gray-700/40 rounded-lg px-3 py-2 hover:bg-gray-800 transition-colors text-left">
                <div>
                  <p className="text-xs font-bold text-white">{s.symbol}</p>
                  <p className="text-[10px] text-gray-500">{s.cmp ? `₹${s.cmp.toLocaleString()}` : '—'}</p>
                </div>
                <span className={`text-xs font-bold ${(s.price_chg_pct||0) > 0 ? 'text-emerald-400' : (s.price_chg_pct||0) < 0 ? 'text-red-400' : 'text-gray-500'}`}>
                  {(s.price_chg_pct||0) > 0 ? '+' : ''}{s.price_chg_pct?.toFixed(2) ?? '0.00'}%
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})()}

        {/* Spotlight */}
        {vis('spotlight') && feedStocks.length > 0 && <Spotlight stocks={feedStocks} cprData={cprData}/>}

        {/* Activity Leaders */}
        {vis('leaders') && feedStocks.length > 0 && (
          <ActivityLeaders
            stocks={feedStocks}
            uoaSignals={uoaSignals}
            onSymbolClick={(sym) => { setSearchedSymbol(sym); setSearchQuery(sym) }}
          />
        )}

        {/* Vol + OI Breakout */}
        {vis('breakout') && <VolOIBreakout onSymbolClick={(sym) => { setSearchedSymbol(sym); setSearchQuery(sym) }}/>}

        {/* Market Breadth */}
        {vis('breadth') && breadth.total > 0 && (
          <div className="bg-gray-900/30 border border-gray-800 rounded-xl p-4 mb-6">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-sm font-bold text-white">Market Breadth</h3>
                <p className="text-xs text-gray-500">{breadth.total} F&O symbols</p>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <button onClick={() => setActiveBreadth(activeBreadth === 'bullish' ? null : 'bullish')}
                  className={`font-bold transition-all px-2 py-1 rounded-lg ${activeBreadth === 'bullish' ? 'bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700' : 'text-emerald-400 hover:bg-emerald-950/40'}`}>
                  {breadth.bullish} Bullish
                </button>
                <button onClick={() => setActiveBreadth(activeBreadth === 'neutral' ? null : 'neutral')}
                  className={`font-bold transition-all px-2 py-1 rounded-lg ${activeBreadth === 'neutral' ? 'bg-amber-950 text-amber-300 ring-1 ring-amber-700' : 'text-amber-400 hover:bg-amber-950/40'}`}>
                  {breadth.neutral} Neutral
                </button>
                <button onClick={() => setActiveBreadth(activeBreadth === 'bearish' ? null : 'bearish')}
                  className={`font-bold transition-all px-2 py-1 rounded-lg ${activeBreadth === 'bearish' ? 'bg-red-950 text-red-300 ring-1 ring-red-700' : 'text-red-400 hover:bg-red-950/40'}`}>
                  {breadth.bearish} Bearish
                </button>
              </div>
            </div>
            <div className="h-2 rounded-full overflow-hidden flex">
              <div className="bg-emerald-500 h-full transition-all" style={{width:`${Math.round(breadth.bullish/breadth.total*100)}%`}}/>
              <div className="bg-amber-500/70 h-full transition-all" style={{width:`${Math.round(breadth.neutral/breadth.total*100)}%`}}/>
              <div className="bg-red-500 h-full transition-all" style={{width:`${Math.round(breadth.bearish/breadth.total*100)}%`}}/>
            </div>

            {/* Drill-down panel */}
            {activeBreadth && (() => {
              const filtered = pulseStocks.filter(s => {
                if (activeBreadth === 'bullish') return s.price_chg_pct > 0
                if (activeBreadth === 'bearish') return s.price_chg_pct < 0
                return s.price_chg_pct === 0
              }).sort((a, b) => Math.abs(b.price_chg_pct || 0) - Math.abs(a.price_chg_pct || 0))

              const titleColor = activeBreadth === 'bullish' ? 'text-emerald-400' : activeBreadth === 'bearish' ? 'text-red-400' : 'text-amber-400'
              const title = activeBreadth === 'bullish' ? '🐂 Advancing — Price up vs prev close'
                : activeBreadth === 'bearish' ? '🐻 Declining — Price down vs prev close'
                : '⚖️ Unchanged — flat vs prev close'

              return (
                <div className="mt-3 border-t border-gray-800/50 pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className={`text-xs font-bold ${titleColor}`}>{title} · {filtered.length} stocks</p>
                    <button onClick={() => setActiveBreadth(null)} className="text-gray-600 hover:text-white text-xs">✕</button>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 max-h-64 overflow-y-auto pr-1">
                    {filtered.map(s => (
                      <button key={s.symbol}
                        onClick={() => { setSearchedSymbol(s.symbol); setSearchQuery(s.symbol) }}
                        className="flex items-center justify-between bg-gray-800/50 border border-gray-700/40 rounded-lg px-3 py-2 hover:bg-gray-800 transition-colors text-left">
                        <div>
                          <p className="text-xs font-bold text-white">{s.symbol}</p>
                          <p className="text-[10px] text-gray-500">
                            {s.signal === 'LONG_BUILDUP' ? '🐂' : s.signal === 'SHORT_COVERING' ? '🔄' : s.signal === 'SHORT_BUILDUP' ? '🐻' : s.signal === 'LONG_UNWINDING' ? '⚠️' : '—'} OI {s.oi_chg_pct > 0 ? '+' : ''}{s.oi_chg_pct?.toFixed(1)}%
                          </p>
                        </div>
                        <span className={`text-xs font-bold ${(s.price_chg_pct||0) > 0 ? 'text-emerald-400' : (s.price_chg_pct||0) < 0 ? 'text-red-400' : 'text-gray-500'}`}>
                          {(s.price_chg_pct||0) > 0 ? '+' : ''}{s.price_chg_pct?.toFixed(2)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })()}
          </div>
        )}

        {/* Market Pulse Feed */}
        <div id="pulse-feed" className="bg-gray-900/20 border border-gray-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-lg font-black text-white">Market Pulse Feed</h2>
              <p className="text-xs text-gray-500 mt-0.5">All {breadth.total} F&O symbols · CPR + OI combined · War Zone ranked first · OI = prev close vs latest close</p>
            </div>
            {warZoneCount > 0 && (
              <div className="flex items-center gap-1.5 bg-orange-950/40 border border-orange-800/50 rounded-lg px-3 py-1.5">
                <Zap size={12} className="text-orange-400"/>
                <span className="text-xs font-bold text-orange-400">{warZoneCount} War Zone active</span>
              </div>
            )}
          </div>
          {feedStocks.length > 0
            ? (newFeed
                ? <PulseFeedDashboard stocks={feedStocks} cprData={cprData} sectors={SECTOR_MAP} loading={loading} asOf={pulseMeta} sectorFilter={activeSector}
                    onSymbolClick={(sym) => { setSearchedSymbol(sym); setSearchQuery(sym); try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {} }}/>
                : <MarketPulseFeed stocks={feedStocks} cprData={cprData}/>)
            : <div className="text-center py-12 text-gray-600 text-sm">{loading ? 'Loading…' : 'No data available'}</div>
          }
          {feedStocks.length > 0 && <ExtendedView stocks={feedStocks}/>}
        </div>

        {/* Disclaimer */}
        <div className="mt-6 bg-gray-900/20 border border-gray-800/40 rounded-xl p-3">
          <p className="text-xs text-gray-600">
            <span className="text-gray-400 font-semibold">Disclaimer:</span> All data is informational only. Not investment advice. GreekNova is not SEBI-registered. Always consult a SEBI-registered advisor before trading.
          </p>
        </div>
      </div>
    </div>
  )
}
