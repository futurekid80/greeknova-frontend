'use client'
import Navbar from '@/components/Navbar'
import { useEffect, useState, useCallback, useRef } from 'react'
import { RefreshCw, Zap, Search, Download } from 'lucide-react'
import StrikeZoneFilter from '@/components/StrikeZoneFilter'
import StealthDashboard, { liveGreeksKey } from '@/components/StealthDashboard'
import { labelUnclear, neighbourUnclearKeys, hitKey } from '@/lib/stealthLabel'
import { buyerShortlist } from '@/lib/stealthShortlist'
import { useAdxDirections, adxFire, fireTitle } from '@/lib/adxFire'
import { SECTOR_NAMES, sectorOf } from '@/lib/sectors'

const API = 'https://api.greeknova.com'

// Same canonical index list used across Jungle/OI Profile/PCR/Strike History etc.
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']
const PAGE_SIZE = 20

// Dec 6 2026 (member ask, Pawan): see one group's option activity together instead of checking each stock.
// Uses the same sector list as OI Buildup / Positional, plus a "Banks" group (private + PSU banks and BANKNIFTY),
// because Financial Services also holds insurers, NBFCs and brokers.
const BANKS_GROUP = new Set(['AXISBANK', 'AUBANK', 'BANDHANBNK', 'BANKBARODA', 'BANKINDIA', 'CANBK', 'FEDERALBNK', 'HDFCBANK', 'ICICIBANK', 'IDFCFIRSTB', 'INDIANB', 'INDUSINDBK', 'KOTAKBANK', 'MAHABANK', 'PNB', 'RBLBANK', 'SBIN', 'UNIONBANK', 'YESBANK', 'CUB', 'KARURVYSYA', 'UJJIVANSFB', 'BANKNIFTY'])
const SECTOR_CHOICES = ['Banks', ...SECTOR_NAMES]

interface StealthHit {
  symbol: string
  is_confluence: boolean
  strike: number
  expiry: string | null
  option_type: 'CE' | 'PE'
  strikes_away: number | null
  cmp: number | null
  atm_strike: number | null
  tier: 'ELITE' | 'STRONG' | 'WATCH'
  tier_label: string
  oi_pct: number
  old_oi: number
  new_oi: number
  premium_pct: number
  old_premium: number
  new_premium: number
  // Oct 31 2026: Writing vs Buying label + fields from the saved-hits log
  activity?: 'WRITING' | 'BUYING' | 'NEUTRAL'
  activity_label?: string
  freshness?: 'Fresh Now' | 'Still Active' | 'Seen Earlier Today'
  first_seen?: string
  last_seen?: string
  times_seen?: number
  peak_oi_pct?: number
}

interface ScanResult {
  date?: string
  ts_new?: string
  ts_old?: string
  total?: number
  confluence_count?: number
  hits?: StealthHit[]
  error?: string
  window?: string
  window_label?: string
  tiers?: [string, number, number][]  // [tier, min_oi_pct, max_premium_pct] -- drives the legend text per window
}

const WINDOW_OPTIONS: { value: string; label: string }[] = [
  { value: '5min', label: '5-min' },
  { value: 'hourly', label: 'Hourly' },
  { value: 'eod', label: 'EOD / vs prev close' },
]

const ACTIVITY_STYLE: Record<string, string> = {
  WRITING: 'text-rose-300 border-rose-700/50 bg-rose-950/30',
  BUYING:  'text-teal-300 border-teal-700/50 bg-teal-950/30',
  NEUTRAL: 'text-gray-300 border-gray-600 bg-gray-800/40',
}

const FRESH_STYLE: Record<string, string> = {
  'Fresh Now':          'text-lime-300 border-lime-700/60 bg-lime-950/30',
  'Still Active':       'text-cyan-300 border-cyan-700/60 bg-cyan-950/30',
  'Seen Earlier Today': 'text-gray-400 border-gray-700 bg-gray-800/40',
}

const TIER_STYLE: Record<string, string> = {
  ELITE:  'text-amber-400 border-amber-700/50 bg-amber-950/20',
  STRONG: 'text-emerald-400 border-emerald-700/50 bg-emerald-950/20',
  WATCH:  'text-sky-400 border-sky-700/50 bg-sky-950/20',
}

function fmtOI(n: number) {
  if (Math.abs(n) >= 10000000) return `${(n / 10000000).toFixed(1)}Cr`
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(1)}L`
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(0)}K`
  return n.toLocaleString()
}

function fmtExpiry(expiry: string | null) {
  if (!expiry) return null
  try {
    return new Date(expiry + 'T00:00:00').toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short',
    })
  } catch { return expiry }
}

function fmtDateTime(ts?: string) {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
    })
  } catch { return ts }
}

function fmtTime(ts?: string) {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
    })
  } catch { return ts }
}

// (Oct 27 2026, Manish's ask): export whatever's currently filtered -- not
// just the visible/capped rows -- so he can mark up / sort in Excel for his
// own EOD analysis. Pure client-side, no backend round-trip: builds a CSV
// Blob from the hits array already in hand and triggers a normal browser
// download via a throwaway anchor tag.
function downloadHitsCSV(hits: StealthHit[], window: string, zone: string, view: string = 'live', greeks?: Record<string, any> | null) {
  if (hits.length === 0) return
  const cols: (keyof StealthHit)[] = [
    'symbol', 'strike', 'option_type', 'expiry', 'strikes_away', 'atm_strike',
    'tier', 'activity_label', 'is_confluence', 'oi_pct', 'old_oi', 'new_oi',
    'premium_pct', 'old_premium', 'new_premium', 'cmp',
    'freshness', 'first_seen', 'last_seen', 'times_seen', 'peak_oi_pct',
  ]
  const header = ['Symbol', 'Strike', 'Type', 'Expiry', 'StrikesAway', 'ATMStrike', 'Tier', 'Activity', 'Confluence', 'OI%', 'OldOI', 'NewOI', 'Premium%', 'OldPremium', 'NewPremium', 'CMP', 'Freshness', 'FirstSeen', 'LastSeen', 'TimesSeen', 'PeakOI%', 'ChainShare%', 'MoneyAddedRs', 'DayLow', 'DayHigh', 'ActualPremium%', 'LastHourNote', 'BuiltNote']
  // Dec 1 2026 (Manish): when the Greeks view is on, its remarks come with the download too, at the very END
  // (raw rupee amount as a plain number so it sorts in Excel, then the same words shown on screen).
  if (greeks) header.push('GreeksSizeRs', 'GreeksSize', 'GreeksOptionPrices', 'GreeksMoveNeededPct', 'GreeksNormalMovePct', 'GreeksRemarks')
  const escapeCsv = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  // Nov 30 2026 (member ask): the same notes shown under each row on screen now come with the download, added at the END
  // so existing column positions in members' own sheets do not move.
  const tm = (x?: string) => x ? new Date(x).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }) : ''
  const extra = (h: any): unknown[] => {
    const lastHour = h.activity_conflict && h.hr_activity
      ? `Last hour: ${h.hr_activity_label ?? h.hr_activity}${h.hr_share_pct != null ? ` (${h.hr_share_pct}% of build)` : ''}`
      : ''
    let built = ''
    if (h.bw_spread) built = 'Built through the day'
    else if (h.bw_start && h.bw_end) {
      const word = (h.bw_prem_pct ?? 0) >= 1 ? 'premium rising' : (h.bw_prem_pct ?? 0) <= -1 ? 'premium falling' : 'premium flat'
      built = `Built ${tm(h.bw_start)}-${tm(h.bw_end)}: ${word}${h.bw_activity_label ? ` -> ${h.bw_activity_label}` : ''}`
    }
    const money = h.money_added ?? Math.max((h.new_oi ?? 0) - (h.old_oi ?? 0), 0) * (h.new_premium ?? 0)
    const base: unknown[] = [h.chain_share_added, money != null ? Math.round(money) : '', h.prem_low, h.prem_high, h.premium_pct_raw, lastHour, built]
    if (!greeks) return base
    const g = greeks[h.event_key] ?? greeks[liveGreeksKey(h)]
    if (!g) return [...base, '', '', '', '', '', '']
    const sizeWord = g.size_tag === 'very_large' ? 'Very large for this stock' : g.size_tag === 'large' ? 'Large for this stock' : ''
    const priceWord = g.iv_tag === 'low' ? 'Options cheap for this stock' : g.iv_tag === 'high' ? 'Options expensive for this stock' : g.iv_tag ? 'Option prices normal for this stock' : ''
    const sizeRs = g.size_rs != null ? Math.round(g.size_rs) : ''
    const moveTxt = g.move_needed_pct != null && g.normal_move_pct != null
      ? `Needs ${g.move_needed_pct >= 0 ? '+' : ''}${g.move_needed_pct}% by expiry, normal range +/-${g.normal_move_pct}%` : ''
    const remarks = [sizeRs !== '' ? `Size Rs ${sizeRs.toLocaleString('en-IN')}${sizeWord ? ' - ' + sizeWord : ''}` : '', priceWord, moveTxt].filter(Boolean).join(' | ')
    return [...base, sizeRs, sizeWord, priceWord, g.move_needed_pct ?? '', g.normal_move_pct ?? '', remarks]
  }
  // Dec 14 2026 (member ask): FirstSeen / LastSeen used to export as raw UTC text (2026-12-14T06:40:04.37+00:00); now plain IST date and time that Excel reads as a time
  const istStamp = (x?: unknown) => {
    if (!x) return ''
    const d = new Date(String(x))
    if (isNaN(d.getTime())) return String(x)
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d)
    const g = (t: string) => p.find(q => q.type === t)?.value ?? ''
    return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`
  }
  const rows = hits.map(h => [...cols.map(c => escapeCsv(c === 'first_seen' || c === 'last_seen' ? istStamp(h[c]) : h[c])), ...extra(h).map(escapeCsv)].join(','))
  const csv = [header.join(','), ...rows].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const today = new Date().toISOString().slice(0, 10)
  a.href = url
  a.download = `strike-stealth_${view}_${window}_zone${zone}_${today}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export default function StrikeStealthBuildup() {
  const [data, setData] = useState<ScanResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [tierFilter, setTierFilter] = useState<'all' | 'ELITE' | 'STRONG' | 'WATCH'>('all')
  const [confluenceOnly, setConfluenceOnly] = useState(false)
  // (Oct 27 2026, Manish's ask): extra client-side filters so the list stays
  // scannable without endless scrolling -- these slice the already-fetched
  // `hits` array, no extra round-trip to the backend.
  const adxDirs = useAdxDirections()
  const [instrumentFilter, setInstrumentFilter] = useState<'all' | 'index' | 'stocks'>('all')
  const [sectorFilter, setSectorFilter] = useState<string>('all') // Dec 6 2026: one-sector view
  const [optionTypeFilter, setOptionTypeFilter] = useState<'all' | 'CE' | 'PE'>('all')
  const [expiryFilter, setExpiryFilter] = useState<'all' | string>('all')
  const [search, setSearch] = useState('')
  const [showAll, setShowAll] = useState(false)
  // (Oct 27 2026, Manish's ask): same selectable ATM/+-1/+-2/+-5/+-10/All
  // zone used on Jungle/UOA/OI Profile/Alerts, SERVER-SIDE here (changes
  // which strikes the scan even considers, not a client-side list filter)
  // -- defaults to "5" to stay quiet out of the box.
  const [zone, setZone] = useState('5')
  // (Oct 27 2026, Manish's ask): which comparison baseline to scan against --
  // 5-min (original instant pulse), hourly (intraday monitoring), or EOD/
  // since-open (live-running cumulative, for next-day trade planning the
  // same way Positional Intelligence's Elite Setups are used). SERVER-SIDE,
  // changes the whole scan, not a client-side filter.
  const [timeWindow, setTimeWindow] = useState('5min')
  // (Oct 31 2026): 'live' = the on-demand scan (as before); 'saved' = every hit
  // the background job caught today (Fresh Now / Still Active / Seen Earlier Today).
  const [view, setView] = useState<'live' | 'saved'>('live')
  const [savedDate, setSavedDate] = useState<string | null>(null)
  // Oct 31 2026: Dashboard (Manish's Sheets-template layout) vs the original List.
  const [layout, setLayout] = useState<'dashboard' | 'list'>('dashboard')
  useEffect(() => {
    try { if (localStorage.getItem('gn_stealth_layout') === 'list') setLayout('list') } catch {}
  }, [])
  const pickLayout = (l: 'dashboard' | 'list') => {
    setLayout(l)
    try { localStorage.setItem('gn_stealth_layout', l) } catch {}
  }
  const [writingFilter, setWritingFilter] = useState<'all' | 'WRITING' | 'BUYING'>('all')
  const [freshFilter, setFreshFilter] = useState<'all' | 'Fresh Now' | 'Still Active' | 'Seen Earlier Today'>('all')

  // Nov 2 2026: silent=true is the background auto-refresh (no spinner flash, keeps the table in place).
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  // Nov 2 2026: "Best of the day" -- for the saved EOD view, show only Elite/Strong hits with at least
  // Rs 25 lakh of premium money added (OI added x premium). Today that is ~140 rows instead of ~600.
  const [bestOfDay, setBestOfDay] = useState(true)
  // Nov 3 2026: EOD list defaults to strikes that still qualify on the latest scan; ones frozen from earlier in the day are opt-in.
  const [showEarlier, setShowEarlier] = useState(true)
  // Nov 3 2026: simplified page is the default (?v=old for the legacy layout): opens on Saved today / Day / Best of the day / latest scan, advanced filters tucked away.
  const [simple, setSimple] = useState(true)
  const [advOpen, setAdvOpen] = useState(false)
  // Dec 23 2026: both panels fold and remember it on this device. "Where the money is" starts open, Bias starts folded.
  const [biasOpen, setBiasOpen] = useState(false)
  const [moneyOpen, setMoneyOpen] = useState(true)
  const [openSector, setOpenSector] = useState<string | null>(null)
  const [allSectors, setAllSectors] = useState(false) // Dec 24 2026: top 4 first, tap to see every sector
  const [biasSel, setBiasSel] = useState<string | null>(null)
  const [pickSym, setPickSym] = useState<{ sym: string; n: number } | null>(null)
  useEffect(() => {
    try {
      if (localStorage.getItem('gn_ss_money') === '0') setMoneyOpen(false)
      if (localStorage.getItem('gn_ss_bias') === '1') setBiasOpen(true)
    } catch {}
  }, [])
  const fold = (k: 'money' | 'bias') => {
    const next = !(k === 'money' ? moneyOpen : biasOpen)
    if (k === 'money') setMoneyOpen(next); else setBiasOpen(next)
    try { localStorage.setItem(`gn_ss_${k}`, next ? '1' : '0') } catch {}
  }
  const toStrikes = () => setTimeout(() => { try { document.getElementById('ss-strikes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) } catch {} }, 60)
  const pickStock = (sym: string, go: boolean) => { setSearch(sym); setPickSym(v => ({ sym, n: (v?.n || 0) + 1 })); if (go) { setSectorFilter('all'); toStrikes() } }
  // Nov 28 2026 PREVIEW (?v=greeks): three extra reads per saved EOD hit from the option's Greeks -- size in rupees,
  // whether the stock's IV is cheap or rich for itself, and the move a buyer needs. Preview only; nothing else changes.
  const [greeksOn, setGreeksOn] = useState(false)
  const [gk, setGk] = useState<Record<string, any>>({})
  const [sectorStrip, setSectorStrip] = useState(false) // Dec 7 2026 PREVIEW (?v=sectors): where the money is, by sector
  const [prev, setPrev] = useState(false) // Nov 7 2026 PREVIEW (?v=simple): simpler top-of-page layout, for Manish's review only
  useEffect(() => {
    try {
      const vq = new URLSearchParams(window.location.search).get('v')
      if (vq === 'adj') { adjRef.current = true; setAdjMode(true); setSimple(true); setView('live'); setTimeWindow('eod'); setBestOfDay(false) }
      else if (vq === 'nb') { setNbMode(true); setSimple(true); setView('saved'); setTimeWindow('eod') }
      else if (vq === 'simple') { setPrev(true); setShortlist(true); setSimple(true); setView('saved'); setTimeWindow('eod') }
      else if (vq === 'greeks') { setGreeksOn(true); setSimple(true); setView('saved'); setTimeWindow('eod') }
      else if (vq === 'sectors') { setSectorStrip(true); setSimple(true); setView('saved'); setTimeWindow('eod') }
      else if (vq === 'old') setSimple(false)
      else { setSimple(true); setView('saved'); setTimeWindow('eod'); setSectorStrip(true) } // Dec 19 2026: sector strip is now part of the default view
    } catch {}
  }, [])
  // Nov 3 2026: only the most recent request may update the page, so a slow reply for an earlier
  // window / view (5-min, Hourly, Live) can never overwrite the EOD data after you've switched.
  const reqId = useRef(0)
  // Nov 5 2026 PREVIEW (?v=adj): live EOD scan with the market's own move removed from the premium test.
  const adjRef = useRef(false)
  const [adjMode, setAdjMode] = useState(false)
  // Nov 7 2026: visible switch for the market-move adjusted EOD view (same live scan as ?v=adj). Off = the normal saved view.
  const toggleAdj = () => {
    if (adjRef.current) { adjRef.current = false; setAdjMode(false); setView('saved'); setTimeWindow('eod') }
    else { adjRef.current = true; setAdjMode(true); setView('live'); setTimeWindow('eod'); setBestOfDay(false) }
  }
  const [shortlist, setShortlist] = useState(false) // Nov 7 2026: Buyer's shortlist toggle (off by default)
  // Dec 23 2026: newest price per stock / index, used only when every saved row of that symbol is from earlier in the day
  const [feedCmp, setFeedCmp] = useState<Record<string, number>>({})
  useEffect(() => {
    let off = false
    const go = () => fetch(`${API}/cpr-scanner`).then(r => (r.ok ? r.json() : null)).then(j => {
      if (off || !Array.isArray(j?.data)) return
      const m: Record<string, number> = {}
      for (const x of j.data) { const c = Number(x.cmp); if (c > 0) m[x.symbol] = c }
      setFeedCmp(m)
    }).catch(() => {})
    go()
    const id = setInterval(go, 60 * 1000)
    return () => { off = true; clearInterval(id) }
  }, [])
  const [nbMode, setNbMode] = useState(false) // Nov 7 2026 PREVIEW (?v=nb): neighbour-check for unclear labels
  // Nov 7 2026: day range + last-hour read for the shortlist rows only (saved view), fetched on demand.
  const [intraday, setIntraday] = useState<Record<string, any>>({})
  // Nov 14 2026: a background refresh must never replace good data with an error or an empty list.
  // Before this, a 401/429/500 reply with a JSON body (or a hung request) was accepted as "the new data",
  // so the table could blank out or the page could look refreshed while showing nothing. Now a bad
  // reply is ignored, the old table stays, and a small "retrying" note appears next to the time.
  const [refreshFailed, setRefreshFailed] = useState(false)
  const lastOkRef = useRef(0)
  const getJson = (url: string) => {
    const ctl = new AbortController()
    const tm = setTimeout(() => ctl.abort(), 20000)
    return fetch(url, { signal: ctl.signal })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .finally(() => clearTimeout(tm))
  }
  const load = useCallback((z: string, w: string, v: 'live' | 'saved', silent = false) => {
    const myReq = ++reqId.current
    const fresh = () => myReq === reqId.current
    if (!silent) setLoading(true)
    const ok = () => { lastOkRef.current = Date.now(); setRefreshFailed(false) }
    const bad = () => { if (fresh()) { if (silent) setRefreshFailed(true); else setData({ error: 'Failed to load' }) } }
    if (v === 'saved') {
      getJson(`${API}/option-stealth-buildup/saved?zone=${encodeURIComponent(z)}&window=${encodeURIComponent(w)}`)
        .then(j => {
          if (!fresh()) return
          if (!Array.isArray(j?.events)) throw new Error('unexpected reply')
          ok()
          setSavedDate(j.date ?? null)
          const hits: StealthHit[] = (j.events || []).map((e: any) => ({
            ...e,
            tier: e.tier || e.best_tier,
            best_tier: e.best_tier || e.tier,
            tier_label: ((e.tier || e.best_tier) as string).charAt(0) + ((e.tier || e.best_tier) as string).slice(1).toLowerCase(),
            oi_pct: Number(e.oi_pct), premium_pct: Number(e.premium_pct),
            old_premium: Number(e.old_premium), new_premium: Number(e.new_premium),
          }))
          setData({ date: j.date, total: hits.length, confluence_count: hits.filter(h => h.is_confluence).length, hits, window: j.window, window_label: j.window_label })
          setUpdatedAt(new Date())
        })
        .catch(bad)
        .finally(() => { if (fresh()) setLoading(false) })
      return
    }
    getJson(`${API}/option-stealth-buildup?zone=${encodeURIComponent(z)}&window=${encodeURIComponent(w)}${adjRef.current && w === 'eod' ? '&adj=1' : ''}`)
      .then(j => {
        if (!fresh()) return
        if (!Array.isArray(j?.hits)) throw new Error('unexpected reply')
        ok(); setData(j); setUpdatedAt(new Date())
      })
      .catch(bad)
      .finally(() => { if (fresh()) setLoading(false) })
  }, [])

  useEffect(() => { load(zone, timeWindow, view) }, [load, zone, timeWindow, view, adjMode])

  useEffect(() => {
    if (!shortlist || view !== 'saved' || timeWindow !== 'eod' || !savedDate) { setIntraday({}); return }
    const rows: any[] = ((data as any)?.hits || [])
    const syms = Array.from(new Set(rows.map(h => h.tradingsymbol).filter(Boolean))).slice(0, 60)
    if (!syms.length) return
    let live = true
    fetch(`${API}/option-stealth-buildup/intraday?date=${encodeURIComponent(savedDate)}&symbols=${encodeURIComponent(syms.join(','))}`)
      .then(r => r.json()).then(j => { if (live) setIntraday(j?.data || {}) }).catch(() => {})
    return () => { live = false }
  }, [shortlist, view, timeWindow, savedDate, data])

  // Nov 30 2026: the Greeks notes now also show on the 5-min / Hourly saved lists and on the Live view.
  // Saved lists: matched by the saved event_key. Live: the hits on screen are sent to the server, which returns notes keyed by contract.
  const liveHitsSig = view === 'live' ? ((data as any)?.hits || []).map((h: any) => liveGreeksKey(h)).join(',') : ''
  useEffect(() => {
    if (!greeksOn && !sectorStrip) { setGk({}); return }
    let live = true
    if (view === 'saved') {
      if (!savedDate) { setGk({}); return }
      fetch(`${API}/option-stealth-buildup/greeks?date=${encodeURIComponent(savedDate)}&window=${encodeURIComponent(timeWindow)}`)
        .then(r => r.json()).then(j => { if (live) setGk(j?.rows || {}) }).catch(() => {})
    } else {
      const rows: any[] = ((data as any)?.hits || []).slice(0, 400).map((h: any) => ({
        symbol: h.symbol, tradingsymbol: h.tradingsymbol, strike: h.strike, expiry: h.expiry, option_type: h.option_type,
        cmp: h.cmp, new_premium: h.new_premium, new_oi: h.new_oi, old_oi: h.old_oi,
      }))
      if (!rows.length) { setGk({}); return }
      fetch(`${API}/option-stealth-buildup/greeks-live`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hits: rows }),
      }).then(r => r.json()).then(j => { if (live) setGk(j?.rows || {}) }).catch(() => {})
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [greeksOn, sectorStrip, view, timeWindow, savedDate, liveHitsSig])

  // Auto-refresh every 60s while the market is open and the tab is visible.
  // Nov 14 2026: a 15-second check compares against the real clock instead of trusting one 60s timer
  // (browsers slow/freeze timers in background tabs and sleeping phones), and the same check runs the
  // moment the tab becomes visible, regains focus, comes back from the back/forward cache, or the
  // network returns. A refresh is only skipped if the last good one is under 45 seconds old.
  useEffect(() => {
    const marketOpenNow = () => {
      const ist = new Date(Date.now() + (5.5 * 60 + new Date().getTimezoneOffset()) * 60000)
      const day = ist.getDay(), mins = ist.getHours() * 60 + ist.getMinutes()
      return day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 35
    }
    const check = () => {
      if (document.visibilityState !== 'visible' || !marketOpenNow()) return
      if (Date.now() - lastOkRef.current < 45000) return
      load(zone, timeWindow, view, true)
    }
    const id = setInterval(check, 15000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('online', check)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('online', check)
    }
  }, [load, zone, timeWindow, view])
  useEffect(() => {
    setShowAll(false)
  }, [tierFilter, confluenceOnly, instrumentFilter, sectorFilter, optionTypeFilter, expiryFilter, search, zone, timeWindow, view, writingFilter, freshFilter, showEarlier])

  const rawHits = data?.hits || []
  const bestOn = bestOfDay && view === 'saved' && timeWindow === 'eod'
  const earlierHidden = view === 'saved' && timeWindow === 'eod' && !showEarlier && freshFilter === 'all'
  const freshOk = (h: { freshness?: string }) => view !== 'saved' ? true : freshFilter !== 'all' ? h.freshness === freshFilter : !(earlierHidden && h.freshness === 'Seen Earlier Today')
  const earlierCount = view === 'saved' && timeWindow === 'eod' ? rawHits.filter(h => h.freshness === 'Seen Earlier Today').length : 0
  const sectorOk = (sym: string) => sectorFilter === 'all' || (sectorFilter === 'Banks' ? BANKS_GROUP.has(sym) : sectorOf(sym) === sectorFilter)
  const allHitsBase = bestOn
    ? rawHits.filter(h => (((h as any).best_tier || h.tier) === 'ELITE' || ((h as any).best_tier || h.tier) === 'STRONG') && (h.new_oi - h.old_oi) * h.new_premium >= 2500000)
    : rawHits
  const allHits = sectorFilter === 'all' ? allHitsBase : allHitsBase.filter(h => sectorOk(h.symbol))
  const expiryOptions = Array.from(new Set(allHits.map(h => h.expiry).filter((e): e is string => !!e))).sort()

  const filteredHits = allHits
    .filter(h => tierFilter === 'all' || h.tier === tierFilter)
    .filter(h => !confluenceOnly || h.is_confluence)
    .filter(h => writingFilter === 'all' || h.activity === writingFilter)
    .filter(h => freshOk(h))
    .filter(h => instrumentFilter === 'all' || (instrumentFilter === 'index' ? INDICES.includes(h.symbol) : !INDICES.includes(h.symbol)))
    .filter(h => optionTypeFilter === 'all' || h.option_type === optionTypeFilter)
    .filter(h => expiryFilter === 'all' || h.expiry === expiryFilter)
    .filter(h => {
      const q = search.trim().toLowerCase()
      if (!q) return true
      // exact symbol (e.g. NIFTY) must not also match BANKNIFTY / MIDCPNIFTY
      const exact = rawHits.some(x => x.symbol.toLowerCase() === q)
      return exact ? h.symbol.toLowerCase() === q : h.symbol.toLowerCase().includes(q)
    })

  const hits = showAll ? filteredHits : filteredHits.slice(0, PAGE_SIZE)
  // Nov 7 2026: the shortlist rows, worked out once so the list, the status line and Bias all use the same set.
  const nbKeys0 = nbMode ? neighbourUnclearKeys(allHits as any) : null
  const shortlistRows: any[] = shortlist
    ? buyerShortlist(allHits.filter(h => freshOk(h)) as any[], (h: any) => (nbKeys0 ? nbKeys0.has(hitKey(h)) : labelUnclear(h.activity, h.premium_pct)))
    : []
  const mixedOut = shortlist ? Math.max(0, buyerShortlist(allHits.filter(h => freshOk(h)) as any[], (h: any) => (nbKeys0 ? nbKeys0.has(hitKey(h)) : labelUnclear(h.activity, h.premium_pct)), false).length - shortlistRows.length) : 0
  const shownForStatus = shortlist ? shortlistRows : allHits.filter(h => freshOk(h) && (instrumentFilter === 'all' || (instrumentFilter === 'index' ? INDICES.includes(h.symbol) : !INDICES.includes(h.symbol))))
  const lastSeenMax = rawHits.reduce((m, h) => (h.last_seen && h.last_seen > m ? h.last_seen : m), '')
  const lastSeenTxt = lastSeenMax ? new Date(lastSeenMax).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : ''
  const simpleStatus = `${view === 'saved' ? `Latest scan${lastSeenTxt ? ` ${lastSeenTxt} IST` : ''} · ` : ''}${shownForStatus.length} ${shortlist ? `on your shortlist (from ${allHits.filter(h => freshOk(h)).length} scanned${mixedOut > 0 ? `, ${mixedOut} left out for mixed signals` : ''})` : bestOn ? 'strong hits' : 'hits'} across ${new Set(shownForStatus.map(h => h.symbol)).size} symbols${bestOn && !shortlist ? ' (Elite/Strong, ₹25 lakh+ added)' : ''}`

  // Dec 7 2026 (preview ?v=sectors): where the money is, by sector. Added OI valued as if held in the stock
  // (the same "Size" rupee figure as the Greeks notes), summed per sector and split into the four kinds.
  // Stocks only (index sizes are not shown), unclear labels left out, banks counted as "Banks".
  type Split = { total: number; pw: number; cw: number; pb: number; cb: number }
  type SecRow = Split & { name: string; syms: Record<string, Split> }
  const leadOf = (v: Split) => {
    const k = ([['Put Writing', v.pw], ['Call Writing', v.cw], ['Put Buying', v.pb], ['Call Buying', v.cb]] as [string, number][]).sort((a, b) => b[1] - a[1])
    return v.total <= 0 ? '' : k[0][1] >= v.total * 0.999 ? k[0][0] : k[0][1] / v.total >= 0.5 ? `mostly ${k[0][0]}` : `mixed, led by ${k[0][0]}`
  }
  const sectorRows: SecRow[] = (() => {
    if (!sectorStrip) return []
    const m = new Map<string, SecRow>()
    for (const h of allHitsBase) {
      if (INDICES.includes(h.symbol) || !freshOk(h)) continue
      if (h.activity !== 'BUYING' && h.activity !== 'WRITING') continue
      if (labelUnclear(h.activity, h.premium_pct)) continue
      const g = gk[(h as any).event_key] ?? gk[liveGreeksKey(h)]
      const v = g?.size_rs
      if (v == null || v <= 0) continue
      const name = BANKS_GROUP.has(h.symbol) ? 'Banks' : (sectorOf(h.symbol) === 'Financial Services' ? 'Financials (non-bank)' : sectorOf(h.symbol))
      if (!name) continue
      const r = m.get(name) ?? { name, total: 0, pw: 0, cw: 0, pb: 0, cb: 0, syms: {} }
      const y = (r.syms[h.symbol] ||= { total: 0, pw: 0, cw: 0, pb: 0, cb: 0 })
      const kind = h.activity === 'WRITING' ? (h.option_type === 'PE' ? 'pw' : 'cw') : (h.option_type === 'CE' ? 'cb' : 'pb')
      for (const t of [r, y]) { t.total += v; t[kind] += v }
      m.set(name, r)
    }
    return Array.from(m.values()).sort((a, b) => b.total - a.total)
  })()
  const secRs = (n: number) => n >= 10000000 ? `₹${(n / 10000000).toFixed(1)} Cr` : `₹${(n / 100000).toFixed(1)} L`

  // (Oct 31 2026): per-symbol Bias. Bullish signs = Call Buying + Put Writing;
  // bearish signs = Put Buying + Call Writing ("Quiet" hits are ignored).
  // CONFIRMED = both bullish kinds (or both bearish kinds) present on the same
  // symbol. A symbol with signs on both sides is a range/mixed read, not a bias.
  const nbKeys = nbMode ? neighbourUnclearKeys(allHits as any) : null
  type BiasRow = { symbol: string; cb: number; pw: number; pb: number; cw: number; bull: number; bear: number }
  const biasMap = new Map<string, BiasRow>()
  for (const h of (shortlist ? shortlistRows : allHits)) {
    if (h.activity !== 'BUYING' && h.activity !== 'WRITING') continue
    if (nbKeys ? nbKeys.has(hitKey(h as any)) : labelUnclear(h.activity, h.premium_pct)) continue // Nov 7 2026: unclear labels don't count toward bias
    const r = biasMap.get(h.symbol) ?? { symbol: h.symbol, cb: 0, pw: 0, pb: 0, cw: 0, bull: 0, bear: 0 }
    if (h.activity === 'BUYING') { if (h.option_type === 'CE') r.cb++; else r.pb++ }
    else { if (h.option_type === 'PE') r.pw++; else r.cw++ }
    r.bull = r.cb + r.pw
    r.bear = r.pb + r.cw
    biasMap.set(h.symbol, r)
  }
  const biasAll = Array.from(biasMap.values())
  const biasRows = biasAll
    .filter(r => (r.bull > 0) !== (r.bear > 0))
    .map(r => ({ ...r, dir: r.bull > 0 ? 'BULLISH' as const : 'BEARISH' as const,
      confirmed: r.bull > 0 ? (r.cb > 0 && r.pw > 0) : (r.pb > 0 && r.cw > 0) }))
    .sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || Math.max(b.bull, b.bear) - Math.max(a.bull, a.bear))
  const mixedCount = biasAll.filter(r => r.bull > 0 && r.bear > 0).length

  const latestCmp: Record<string, number> = (() => {
    if (view !== 'saved') return {}
    const best: Record<string, { t: string; c: number }> = {}
    for (const h of rawHits) {
      const frozen = h.freshness === 'Seen Earlier Today' && !(h as any).close_refreshed_at
      if (frozen || h.cmp == null) continue
      const t = String((h as any).close_refreshed_at || h.last_seen || '')
      if (!best[h.symbol] || t > best[h.symbol].t) best[h.symbol] = { t, c: Number(h.cmp) }
    }
    // the live price feed is only for the same trading day: once a new session is on, yesterday's list keeps its own prices
    const ist = new Date(Date.now() + 19800000)
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes(), wd = ist.getUTCDay()
    const newSession = !!savedDate && savedDate < ist.toISOString().slice(0, 10) && wd >= 1 && wd <= 5 && mins >= 555
    const out: Record<string, number> = newSession ? {} : { ...feedCmp }
    for (const s of Object.keys(best)) out[s] = best[s].c
    return out
  })()

  const windowBlock = (
    <div className="flex items-center gap-2 mb-4">
          <span className="text-xs text-gray-400 mr-1">⏱️ Window:</span>
          {WINDOW_OPTIONS.map(w => (
            <button key={w.value} onClick={() => setTimeWindow(w.value)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                timeWindow === w.value
                  ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                  : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
              }`}>
              {w.label}
            </button>
          ))}
        </div>
  )

  return (
    <div className="min-h-screen bg-[#07070e] text-white">
      <Navbar active="/strike-stealth" />

      <div className="max-w-6xl mx-auto px-4 py-6">
        <div className="flex items-center justify-between mb-1">
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Zap size={20} className="text-amber-400" /> Option Strike Stealth Buildup
          </h1>
          <div className="flex items-center gap-2">
            <button onClick={() => downloadHitsCSV(filteredHits, timeWindow, zone, view, greeksOn ? gk : null)}
              disabled={filteredHits.length === 0}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white border border-gray-700 rounded-lg px-3 py-1.5 disabled:opacity-40 disabled:hover:text-gray-400">
              <Download size={12} /> Download CSV
            </button>
            {updatedAt && (
              <span className="text-[11px] text-gray-500 whitespace-nowrap hidden sm:inline">
                Updated {updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })} · auto-refresh 1 min in market hours{refreshFailed ? ' · couldn\'t refresh just now, retrying' : ''}
              </span>
            )}
            <button onClick={() => load(zone, timeWindow, view)}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white border border-gray-700 rounded-lg px-3 py-1.5">
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        </div>
        {simple ? (
          <p className="text-sm text-gray-400 mb-4">Strikes where big OI was added but the price barely moved — strongest first, as of the latest scan. Educational only, not a recommendation.</p>
        ) : (
        <p className="text-xs text-gray-500 mb-4">
          OI piling up hard at a single strike (within the zone picked below) while that strike&apos;s own premium
          barely moves — size going on without moving the tape, measured over whichever window you pick: 5-min for
          an instant pulse, Hourly for intraday monitoring, or EOD (measured against yesterday&apos;s close) for a next-day trade read, the same
          way you&apos;d use Positional Intelligence&apos;s Elite Setups. 🔗 Confluence marks a symbol that also has
          a live FUT-level Stealth Buildup right now (always within ATM±5, regardless of the zone picked below) —
          the strongest version of this signal.
        </p>
        )}

        {simple && (
          <div className="mb-4 rounded-xl border border-gray-800 bg-gray-900/40 p-3">
            {prev && (
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <button onClick={() => setShortlist(true)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${shortlist ? 'bg-amber-950/50 text-amber-300 border-amber-600' : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'}`}>🎯 Buyer&apos;s shortlist</button>
                <button onClick={() => setShortlist(false)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${!shortlist ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700' : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'}`}>Everything</button>
              </div>
            )}
            {windowBlock}
            <div className={`flex flex-wrap items-center gap-2 mb-3 ${prev && !advOpen ? 'hidden' : ''}`}>
              <span className="text-xs text-gray-400 mr-1">Show:</span>
              {([['all', 'All'], ['index', 'Indices'], ['stocks', 'Stocks']] as const).map(([v, label]) => (
                <button key={v} onClick={() => setInstrumentFilter(v)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                    instrumentFilter === v ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700' : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
                  }`}>{label}</button>
              ))}
              <select value={sectorFilter} onChange={e => setSectorFilter(e.target.value)} aria-label="Sector"
                className="bg-gray-800/40 border border-gray-700 text-gray-300 text-xs font-bold rounded-lg px-3 py-1.5 focus:outline-none focus:border-cyan-700">
                <option value="all">All sectors</option>
                {SECTOR_CHOICES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              {!prev && <button onClick={() => setShortlist(v => !v)}
                title="Only the clearest, largest positions that are still active, with the strongest strike per stock and side. Works best on the live scan and the latest saved scan."
                className={`ml-2 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                  shortlist ? 'bg-amber-950/50 text-amber-300 border-amber-600' : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
                }`}>🎯 Buyer&apos;s shortlist{shortlist ? ' · ON' : ''}</button>}
              <button onClick={toggleAdj}
                title="Judges how quiet the premium is after removing the part caused by the stock's own move, so a stock that ran up or down does not hide real put or call writing. Shows the live end-of-day scan."
                className={`ml-2 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                  adjMode ? 'bg-cyan-950/60 text-cyan-300 border-cyan-600' : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
                }`}>⚖️ Adjust for the stock&apos;s own move{adjMode ? ' · ON' : ''}</button>
            </div>
            <p className="text-xs text-gray-400">
              {loading && !data ? 'Loading…' : simpleStatus}
            </p>
            <button onClick={() => setAdvOpen(v => !v)} className="mt-2 text-[11px] text-cyan-400 hover:text-cyan-300">
              {prev ? (advOpen ? '▾ Hide more options' : '▸ More options (live or saved, indices or stocks, strike zone, freshness, adjust for the stock\'s own move)') : advOpen ? '▾ Hide advanced filters' : '▸ Advanced filters (zone, freshness, tier, layout, earlier-today strikes)'}
            </button>
          </div>
        )}

        {(!simple || advOpen) && (
          <>
        <div className="flex items-center gap-2 mb-4">
          <span className="text-xs text-gray-400 mr-1">📋 View:</span>
          {([['live', 'Live scan'], ['saved', 'Saved today']] as const).map(([v, label]) => (
            <button key={v} onClick={() => { setView(v); if (v === 'saved' && adjRef.current) { adjRef.current = false; setAdjMode(false) } }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                view === v
                  ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                  : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
              }`}>
              {label}
            </button>
          ))}
          {view === 'saved' && (
            <span className="text-[11px] text-gray-500 ml-1">
              Every hit caught by the 5-minute background scan{savedDate ? ` on ${savedDate}` : ''} — nothing is lost if you weren&apos;t watching.
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 mb-4">
          <span className="text-xs text-gray-400 mr-1">🖼️ Layout:</span>
          {([['dashboard', 'Dashboard'], ['list', 'List']] as const).map(([l, label]) => (
            <button key={l} onClick={() => pickLayout(l)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                layout === l
                  ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                  : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
              }`}>
              {label}
            </button>
          ))}
        </div>

        {view === 'live' && data?.ts_new && (
          <p className="text-[11px] text-gray-500 mb-4">
            {data.window_label ?? 'Window'}: {data.window === 'eod' ? fmtDateTime(data.ts_old) : fmtTime(data.ts_old)} → {fmtTime(data.ts_new)} IST ·{' '}
            {data.total ?? 0} hits, {data.confluence_count ?? 0} with Confluence
          </p>
        )}

        {!simple && windowBlock}

        <div className="mb-4">
          <StrikeZoneFilter value={zone} onChange={setZone} label="🎯 Strike zone:" />
        </div>

        {view === 'saved' && (
          <div className="flex flex-wrap items-center gap-2 mb-4">
            {(['all', 'Fresh Now', 'Still Active', 'Seen Earlier Today'] as const).map(f => (
              <button key={f} onClick={() => setFreshFilter(f)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                  freshFilter === f
                    ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                    : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
                }`}>
                {f === 'all' ? 'Any freshness' : f}
              </button>
            ))}
          </div>
        )}

        {view === 'saved' && timeWindow === 'eod' && !(prev && shortlist) && (
          <div className="flex items-center gap-2 mb-4 flex-wrap">
            <button onClick={() => setBestOfDay(v => !v)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                bestOfDay ? 'bg-amber-950/50 text-amber-300 border-amber-700' : 'bg-gray-800/40 text-gray-400 border-gray-700 hover:text-white'
              }`}>
              {bestOfDay ? '⭐ Best of the day' : 'Showing all hits'}
            </button>
            <button onClick={() => setShowEarlier(v => !v)}
              title="Strikes that qualified earlier today but no longer pass on the latest scan are frozen at their old prices"
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                showEarlier ? 'bg-cyan-950/60 text-cyan-300 border-cyan-700' : 'bg-gray-800/40 text-gray-400 border-gray-700 hover:text-white'
              }`}>
              {showEarlier ? `Including ${earlierCount} seen earlier today` : `Latest scan only · ${earlierCount} earlier hidden`}
            </button>
            <span className="text-[11px] text-gray-500">
              {bestOfDay
                ? `Elite + Strong only, with at least ₹25 lakh of premium added. Hiding ${Math.max(rawHits.length - allHits.length, 0)} smaller or weaker hits — click to show all.`
                : 'Every hit saved today, including small and weak ones — click for Best of the day.'}
            </span>
          </div>
        )}
          </>
        )}

        {sectorStrip && sectorRows.length > 0 && (
          <div className="mb-5 rounded-xl border border-gray-800 bg-gray-900/30">
            <button onClick={() => fold('money')} aria-expanded={moneyOpen} className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left">
              <span className="text-xs font-bold text-gray-300">🏭 Where the money is</span>
              <span className="text-[11px] text-cyan-400">{moneyOpen ? '▾ Hide' : `▸ Show ${sectorRows.length} sectors`}</span>
            </button>
            {moneyOpen && (
              <div className="px-4 pb-4">
                <p className="text-[11px] text-gray-500 mb-2">
                  Added open interest by sector, valued as if held in the stock (stocks, not indices). Describes where positions were added, not a view. Tap a sector to see its stocks.
                </p>
                <div className="divide-y divide-gray-800/70">
                  {(allSectors ? sectorRows : sectorRows.slice(0, 4)).map(r => {
                    const isOpen = openSector === r.name
                    const list = Object.entries(r.syms).sort((x, y) => y[1].total - x[1].total)
                    return (
                      <div key={r.name}>
                        <button onClick={() => setOpenSector(isOpen ? null : r.name)} aria-expanded={isOpen} className="w-full text-left py-2.5 group">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="text-sm font-semibold text-gray-100 group-hover:text-white min-w-0 truncate"><span className="text-gray-600 text-[10px] mr-1.5">{isOpen ? '▾' : '▸'}</span>{r.name} <span className="text-[11px] font-normal text-gray-500">{list.length} stock{list.length > 1 ? 's' : ''}</span></span>
                            <span className="text-sm font-bold text-amber-300 tabular-nums whitespace-nowrap">{secRs(r.total)}</span>
                          </span>
                          <span className="block h-1 mt-1.5 rounded-full bg-gray-800 overflow-hidden"><span className="block h-full rounded-full bg-amber-400/70" style={{ width: `${Math.max(2, (r.total / sectorRows[0].total) * 100)}%` }} /></span>
                        </button>
                        {isOpen && (
                          <div className="pb-3 pl-4">
                            {list.map(([sym, v]) => (
                              <button key={sym} onClick={() => pickStock(sym, true)} className="w-full flex flex-wrap items-baseline gap-x-2 py-1.5 text-left text-xs hover:bg-gray-800/40 rounded px-2">
                                <span className="font-bold text-white">{sym}</span>
                                <span className="text-amber-300/90 tabular-nums">· {secRs(v.total)}</span>
                                <span className="text-gray-400">· {leadOf(v)}</span>
                              </button>
                            ))}
                            <button onClick={() => { pickStock('', false); setSectorFilter(r.name === 'Financials (non-bank)' ? 'Financial Services' : r.name); toStrikes() }}
                              className="mt-1 px-2 text-[11px] text-cyan-400 hover:text-cyan-300">See all {r.name} strikes →</button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
                {sectorRows.length > 4 && (
                  <button onClick={() => setAllSectors(v => !v)} aria-expanded={allSectors} className="mt-2 text-xs font-semibold text-cyan-400 hover:text-cyan-300">
                    {allSectors ? '▴ Show top 4 only' : `▾ See all ${sectorRows.length} sectors`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {biasRows.length > 0 && (
          <div className="mb-5 rounded-xl border border-gray-800 bg-gray-900/30">
            <button onClick={() => fold('bias')} aria-expanded={biasOpen} className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left">
              <span className="text-xs font-bold text-gray-300">🧭 Bias by symbol{shortlist ? ' · based on shortlist' : ''}
                <span className="font-normal text-gray-500"> · <span className="text-emerald-300">{biasRows.filter(r => r.dir === 'BULLISH').length} bullish</span> · <span className="text-rose-300">{biasRows.filter(r => r.dir === 'BEARISH').length} bearish</span></span>
              </span>
              <span className="text-[11px] text-cyan-400 whitespace-nowrap">{biasOpen ? '▾ Hide' : '▸ Show'}</span>
            </button>
            {biasOpen && (
              <div className="px-4 pb-4">
                <p className="text-[11px] text-gray-500 mb-3">
                  Bullish = Call Buying + Put Writing · Bearish = Put Buying + Call Writing. ✓ Confirmed = both kinds agree on the same symbol.
                  Tap a symbol to see its strikes. {mixedCount > 0 ? `${mixedCount} symbol${mixedCount > 1 ? 's' : ''} with signs on both sides (range/mixed) not shown.` : ''}
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {(['BULLISH', 'BEARISH'] as const).map(dir => {
                    const list = biasRows.filter(r => r.dir === dir)
                    const sel = list.find(r => r.symbol === biasSel)
                    const up = dir === 'BULLISH'
                    return (
                      <div key={dir} className="min-w-0">
                        <p className={`text-[11px] font-bold mb-2 ${up ? 'text-emerald-300' : 'text-rose-300'}`}>{up ? '▲ Bullish' : '▼ Bearish'} · {list.length}</p>
                        {list.length === 0 && <p className="text-[11px] text-gray-600">None right now</p>}
                        <div className="flex flex-wrap gap-1.5">
                          {list.map(r => (
                            <button key={r.symbol} aria-pressed={biasSel === r.symbol}
                              onClick={() => { if (biasSel === r.symbol) { setBiasSel(null); pickStock('', false) } else { setBiasSel(r.symbol); pickStock(r.symbol, false) } }}
                              className={`text-[11px] font-bold border rounded-md px-2 py-1 text-gray-100 ${up ? 'border-emerald-700/50 bg-emerald-950/20' : 'border-rose-700/50 bg-rose-950/20'} ${biasSel === r.symbol ? (up ? 'ring-1 ring-emerald-400' : 'ring-1 ring-rose-400') : ''}`}>
                              {r.symbol}{r.confirmed ? <span className={up ? 'text-emerald-300' : 'text-rose-300'}> ✓</span> : ''}
                            </button>
                          ))}
                        </div>
                        {sel && (
                          <p className="text-[11px] text-gray-300 mt-2"><b className="text-white">{sel.symbol}</b> · {up
                            ? [sel.cb ? `${sel.cb} Call Buying` : '', sel.pw ? `${sel.pw} Put Writing` : ''].filter(Boolean).join(' + ')
                            : [sel.pb ? `${sel.pb} Put Buying` : '', sel.cw ? `${sel.cw} Call Writing` : ''].filter(Boolean).join(' + ')}
                            <button onClick={toStrikes} className="ml-2 text-cyan-400 hover:text-cyan-300">See strikes ↓</button>
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div id="ss-strikes" className="scroll-mt-20" />
        {layout === 'dashboard' && (
          <>
          {adjMode && (
            <div className="mb-3 rounded-lg border border-cyan-800/60 bg-cyan-950/30 px-3 py-2 text-xs text-cyan-200">
              <b>Market-move adjusted view.</b> Live EOD scan where the premium test ignores the part of the premium change caused by the market's own move
              (it re-prices each option at yesterday's implied volatility with today's spot and time). The small "Raw" figure under each premium is the plain change vs yesterday's close.
              Switch it off above to return to the normal saved view; nothing here is saved.
            </div>
          )}
          <StealthDashboard
            key={shortlist ? 'sl' : 'all'}
            initialSort={shortlist ? 'money' : undefined}
            hits={((shortlist ? shortlistRows.map((h: any) => (intraday[h.tradingsymbol] ? { ...h, ...intraday[h.tradingsymbol] } : h)) : allHits.filter(h => freshOk(h))) as any[]).filter((h: any) => instrumentFilter === 'all' || (instrumentFilter === 'index' ? INDICES.includes(h.symbol) : !INDICES.includes(h.symbol))) as any}
            showSince={shortlist}
            pickSymbol={pickSym}
            latestCmp={latestCmp}
            adxDirs={adxDirs}
            foldSliders={prev}
            greeks={greeksOn ? gk : null}
            unclearKeys={nbKeys}
            loading={loading}
            error={data?.error}
            emptyHint={shortlist ? 'Nothing meets the shortlist right now. It keeps only the clearest, largest positions that are still active, so on a quiet day or a thin session it can be empty. Turn it off to see everything.' : view === 'saved'
              ? (rawHits.length > 0 ? 'No hits match the current filters — loosen a filter or turn off “Best of the day”.' : 'Nothing saved yet — the background scan starts saving hits at the next market open (9:15 IST on a trading day). Use Live scan to see current hits.')
              : (view === 'live' && timeWindow !== 'eod' && (() => { const n = new Date(Date.now() + 19800000); const m = n.getUTCHours() * 60 + n.getUTCMinutes(); const d = n.getUTCDay(); return d >= 1 && d <= 5 && m >= 555 && m < 585 })())
              ? 'The market just opened. Hourly and 5-min activity fills in over the first 15–30 minutes, as today\'s data builds up. This page refreshes on its own. For the whole day\'s picture, see "EOD / vs prev close".'
              : `No hits in the ${(data?.window_label ?? 'selected').toLowerCase()} window right now. The 5-min and Hourly windows only show fresh activity while the market is open — pick "EOD / vs prev close" above to see the whole day's picture.`}
            onDownload={(rows) => downloadHitsCSV(rows as any, timeWindow, zone, view, greeksOn ? gk : null)}
          />
          </>
        )}

        {layout === 'list' && (
          <>
        <div className="flex items-center gap-2 mb-4">
          {(['all', 'WRITING', 'BUYING'] as const).map(a => (
            <button key={a} onClick={() => setWritingFilter(a)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                writingFilter === a
                  ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                  : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
              }`}>
              {a === 'all' ? 'Writing + Buying' : a === 'WRITING' ? 'Writing only' : 'Buying only'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 mb-4">
          {(['all', 'ELITE', 'STRONG', 'WATCH'] as const).map(t => (
            <button key={t} onClick={() => setTierFilter(t)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                tierFilter === t
                  ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                  : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
              }`}>
              {t === 'all' ? 'All' : t.charAt(0) + t.slice(1).toLowerCase()}
            </button>
          ))}
          <button onClick={() => setConfluenceOnly(v => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ml-2 ${
              confluenceOnly
                ? 'bg-fuchsia-950/60 text-fuchsia-400 border-fuchsia-700'
                : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
            }`}>
            🔗 Confluence only
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-4">
          {(['all', 'index', 'stocks'] as const).map(v => (
            <button key={v} onClick={() => setInstrumentFilter(v)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                instrumentFilter === v
                  ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                  : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
              }`}>
              {v === 'all' ? 'Index + Stocks' : v === 'index' ? 'Index only' : 'Stocks only'}
            </button>
          ))}
          <div className="flex items-center gap-1 ml-1">
            {(['all', 'CE', 'PE'] as const).map(v => (
              <button key={v} onClick={() => setOptionTypeFilter(v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all ${
                  optionTypeFilter === v
                    ? 'bg-cyan-950/60 text-cyan-400 border-cyan-700'
                    : 'bg-gray-800/40 text-gray-500 border-gray-700 hover:text-white'
                }`}>
                {v === 'all' ? 'CE + PE' : v}
              </button>
            ))}
          </div>
          <select value={sectorFilter} onChange={e => setSectorFilter(e.target.value)} aria-label="Sector"
            className="bg-gray-800/40 border border-gray-700 text-gray-300 text-xs font-bold rounded-lg px-3 py-1.5 focus:outline-none focus:border-cyan-700">
            <option value="all">All sectors</option>
            {SECTOR_CHOICES.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          {expiryOptions.length > 1 && (
            <select value={expiryFilter} onChange={e => setExpiryFilter(e.target.value)}
              className="bg-gray-800/40 border border-gray-700 text-gray-300 text-xs font-bold rounded-lg px-3 py-1.5 ml-1 focus:outline-none focus:border-cyan-700">
              <option value="all">All expiries</option>
              {expiryOptions.map(exp => (
                <option key={exp} value={exp}>{fmtExpiry(exp)}</option>
              ))}
            </select>
          )}
          <div className="relative ml-auto">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search symbol…"
              className="bg-gray-800/40 border border-gray-700 text-gray-200 text-xs rounded-lg pl-7 pr-7 py-1.5 w-40 focus:outline-none focus:border-cyan-700 placeholder:text-gray-600" />
            {search && (
              <button type="button" aria-label="Clear search" onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white text-sm leading-none">×</button>
            )}
          </div>
        </div>

        {loading && !data && <p className="text-gray-500 text-sm">Loading…</p>}
        {data?.error && <p className="text-red-400 text-sm">{data.error}</p>}

        {!loading && filteredHits.length === 0 && !data?.error && (
          <p className="text-gray-500 text-sm">
            {allHits.length === 0
              ? (sectorFilter !== 'all' && rawHits.length > 0 ? `No hits in ${sectorFilter} right now. Pick All sectors to see everything.` : view === 'saved' ? (rawHits.length > 0 ? 'No hits match the current filters — loosen a filter or turn off “Best of the day”.' : 'Nothing saved yet — the background scan starts saving hits at the next market open (9:15 IST on a trading day). Use Live scan to see current hits.') : 'No stealth buildup hits in this snapshot window.')
              : 'No hits match the current filters — try widening them.'}
          </p>
        )}

        <div className="space-y-2">
          {hits.map((h, i) => (
            <div key={`${h.symbol}-${h.strike}-${h.option_type}-${i}`}
              className={`rounded-xl border p-4 flex items-center justify-between ${TIER_STYLE[h.tier]}`}>
              <div className="flex items-center gap-4 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wide border rounded px-2 py-0.5 shrink-0">
                  {h.tier_label}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-white">{h.symbol}</span>
                    {(() => { const f = adxFire(h, adxDirs); return f ? <span title={fireTitle(f)} className="cursor-help">🔥</span> : null })()}
                    <span className="text-gray-300">{h.strike} {h.option_type}</span>
                    {h.expiry && (
                      <span className="text-[11px] text-gray-500 border border-gray-700 rounded px-1.5 py-0.5">
                        exp {fmtExpiry(h.expiry)}
                      </span>
                    )}
                    {h.strikes_away !== null && (
                      <span className="text-[11px] text-gray-500">
                        {h.strikes_away === 0 ? 'ATM' : `${h.strikes_away > 0 ? '+' : ''}${h.strikes_away} from ATM`}
                      </span>
                    )}
                    {h.activity_label && (
                      <span className={`text-[10px] font-bold border rounded px-1.5 py-0.5 ${ACTIVITY_STYLE[h.activity ?? 'NEUTRAL']}`}>
                        {h.activity_label}
                      </span>
                    )}
                    {h.freshness && (
                      <span className={`text-[10px] font-bold border rounded px-1.5 py-0.5 ${FRESH_STYLE[h.freshness]}`}>
                        {h.freshness}
                      </span>
                    )}
                    {h.is_confluence && (
                      <span className="text-[10px] font-bold text-fuchsia-400 border border-fuchsia-700/50 bg-fuchsia-950/30 rounded px-1.5 py-0.5">
                        🔗 Confluence
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5">
                    OI +{h.oi_pct}% ({fmtOI(h.old_oi)} → {fmtOI(h.new_oi)}) · Premium {h.premium_pct >= 0 ? '+' : ''}{h.premium_pct}%
                    (₹{h.old_premium} → ₹{h.new_premium}) · CMP ₹{h.cmp}
                  </p>
                  {greeksOn && (() => {
                    const g = gk[(h as any).event_key] ?? gk[liveGreeksKey(h)]
                    if (!g) return null
                    const rs = (n: number) => n >= 10000000 ? `₹${(n / 10000000).toFixed(1)} Cr` : n >= 100000 ? `₹${(n / 100000).toFixed(1)} L` : `₹${Math.round(n).toLocaleString('en-IN')}`
                    return (
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {g.size_rs != null && (
                          <span className={`text-[10px] font-bold border rounded px-1.5 py-0.5 ${g.size_tag ? 'text-amber-300 border-amber-700/50 bg-amber-950/30' : 'text-gray-400 border-gray-700'}`}
                            title="Added OI valued as if held in the stock itself (adjusted for how much the option moves with the stock)">
                            Size {rs(g.size_rs)}{g.size_tag === 'very_large' ? ' · Very large for this stock' : g.size_tag === 'large' ? ' · Large for this stock' : ''}
                          </span>
                        )}
                        {g.iv_tag && (
                          <span className={`text-[10px] font-bold border rounded px-1.5 py-0.5 ${g.iv_tag === 'low' ? 'text-emerald-300 border-emerald-700/50 bg-emerald-950/30' : g.iv_tag === 'high' ? 'text-rose-300 border-rose-700/50 bg-rose-950/30' : 'text-gray-400 border-gray-700'}`}
                            title="This stock's option prices today, compared with its own last six months">
                            {g.iv_tag === 'low' ? 'Options cheap for this stock' : g.iv_tag === 'high' ? 'Options expensive for this stock' : 'Option prices normal for this stock'}
                          </span>
                        )}
                        {g.move_needed_pct != null && g.normal_move_pct != null && (
                          <span className={`text-[10px] font-bold border rounded px-1.5 py-0.5 ${g.move_tag === 'easy' ? 'text-emerald-300 border-emerald-700/50 bg-emerald-950/30' : g.move_tag === 'hard' ? 'text-rose-300 border-rose-700/50 bg-rose-950/30' : 'text-gray-300 border-gray-600'}`}
                            title="Move needed for a buyer at today's price to break even at expiry, against the stock's normal move to expiry">
                            Needs {g.move_needed_pct >= 0 ? '+' : ''}{g.move_needed_pct}% by expiry · normal range ±{g.normal_move_pct}%
                          </span>
                        )}
                      </div>
                    )
                  })()}
                  {h.first_seen && (
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      First seen {fmtTime(h.first_seen)} · last {fmtTime(h.last_seen)} · caught {h.times_seen ?? 1}× · peak OI +{h.peak_oi_pct}%
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {!showAll && filteredHits.length > PAGE_SIZE && (
          <button onClick={() => setShowAll(true)}
            className="mt-3 w-full text-center text-xs text-gray-400 hover:text-white border border-gray-700 rounded-lg py-2">
            Show {filteredHits.length - PAGE_SIZE} more
          </button>
        )}

          </>
        )}

        <div className="mt-6 p-4 rounded-xl border border-gray-800 bg-gray-900/30">
          {data?.tiers ? (
            data.tiers.map(([tier, minOi, maxPrem]) => (
              <p key={tier} className="text-xs text-gray-400">
                <span className={`font-semibold ${tier === 'ELITE' ? 'text-amber-400' : tier === 'STRONG' ? 'text-emerald-400' : 'text-sky-400'}`}>
                  {tier.charAt(0) + tier.slice(1).toLowerCase()}
                </span>{' '}= OI growth ≥{minOi}%, premium move ≤{maxPrem}% — both measured over the {(data.window_label ?? 'current').toLowerCase()} window
              </p>
            ))
          ) : (
            <>
              <p className="text-xs text-gray-400"><span className="text-amber-400 font-semibold">Elite</span> = strongest OI growth with the quietest premium</p>
              <p className="text-xs text-gray-400"><span className="text-emerald-400 font-semibold">Strong</span> = strong OI growth, quiet premium</p>
              <p className="text-xs text-gray-400"><span className="text-sky-400 font-semibold">Watch</span> = notable OI growth, fairly quiet premium</p>
            </>
          )}
          <p className="text-xs text-gray-500 mt-2">
            First-pass thresholds — may need tuning after a few live sessions, independently per window (5-min/Hourly/EOD each have their own cutoffs above, since OI/premium naturally move by very different amounts over 5 minutes vs an hour vs a full day).
            Strike zone scanned is whatever you pick above (defaults to ATM±5).
          </p>
        </div>
      </div>
    </div>
  )
}
