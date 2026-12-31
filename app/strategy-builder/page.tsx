'use client'
import Navbar from '@/components/Navbar'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ALL_SYMBOLS, getLotSize } from '@/lib/symbols'
import { AreaChart, Area, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts'
import { chartColors } from '@/lib/chartColors'

const API = 'https://api.greeknova.com'

interface Greeks { ltp: number; iv: number | null; oi: number; volume: number; tradingsymbol?: string | null }
interface ChainRow { strike: number; is_atm: boolean; ce: Greeks; pe: Greeks }
interface ChainData { symbol: string; spot: number; expiry: string; days_left: number; expiries: string[]; chain: ChainRow[]; timestamp?: string; is_stale?: boolean }

type Action = 'BUY' | 'SELL'
type OptType = 'CE' | 'PE'
interface Leg { id: string; action: Action; optType: OptType; strike: number; premium: number; lots: number; tradingsymbol?: string | null; expiry?: string }

interface GammaHistoryPoint {
  date: string
  spot: number
  regime: 'LONG_GAMMA' | 'SHORT_GAMMA'
  local_net_gex: number | null
  call_wall_strike: number | null
  put_wall_strike: number | null
  expiry: string | null
}

// Oct 16 2026 (Zerodha Publisher basket-order button): Zerodha's condition
// for enabling full multi-user market-data access is that GreekNova add a
// real order-placement flow via Kite Connect's "Publisher" feature -- a
// free, no-approval-needed basket-order redirect (kite.trade/publisher/).
// We never see the user's token or confirm the order ourselves; we just
// build the basket JSON from the already-computed strategy legs and submit
// a hidden form to Kite, where the user reviews and places it themselves.
// Needs NEXT_PUBLIC_KITE_PUBLISHER_API_KEY set once Manish creates the
// Publisher app in the Kite Connect developer console.
const KITE_PUBLISHER_API_KEY = process.env.NEXT_PUBLIC_KITE_PUBLISHER_API_KEY || ''
const KITE_BASKET_URL = 'https://kite.zerodha.com/connect/basket'

function exchangeFor(symbol: string): 'NFO' | 'BFO' {
  return symbol === 'SENSEX' ? 'BFO' : 'NFO'
}

function placeViaZerodha(symbol: string, legs: Leg[], lotSize: number) {
  if (!KITE_PUBLISHER_API_KEY) {
    alert('Zerodha order placement isn\'t configured yet on this deployment.')
    return
  }
  const missing = legs.filter((l) => !l.tradingsymbol)
  if (missing.length) {
    alert('One or more legs are missing their Zerodha trading symbol -- try re-picking the strike, or refresh the chain.')
    return
  }
  const exchange = exchangeFor(symbol)
  const orders = legs.map((l) => ({
    variety: 'regular',
    tradingsymbol: l.tradingsymbol,
    exchange,
    transaction_type: l.action,
    order_type: 'LIMIT',
    quantity: l.lots * lotSize,
    product: 'NRML',
    price: l.premium,
    validity: 'DAY',
  }))
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = KITE_BASKET_URL
  form.target = '_blank'
  const apiKeyInput = document.createElement('input')
  apiKeyInput.type = 'hidden'
  apiKeyInput.name = 'api_key'
  apiKeyInput.value = KITE_PUBLISHER_API_KEY
  const dataInput = document.createElement('input')
  dataInput.type = 'hidden'
  dataInput.name = 'data'
  dataInput.value = JSON.stringify(orders)
  form.appendChild(apiKeyInput)
  form.appendChild(dataInput)
  document.body.appendChild(form)
  form.submit()
  document.body.removeChild(form)
}

// Dec 31 2026: changing the expiry left the legs on the old expiry's premiums and contracts, so the payoff was wrong and
// "Place via Zerodha" would have sent the old expiry. Each leg now remembers its expiry; when another one loads, the leg keeps its
// strike and takes that expiry's premium and contract. A strike that expiry doesn't have (or has no price for) is removed and named.
function moveLegsToExpiry(legs: Leg[], chain: ChainRow[], expiry: string): { legs: Leg[]; removed: string[] } {
  const moved: Leg[] = [], removed: string[] = []
  for (const l of legs) {
    if (l.expiry === expiry) { moved.push(l); continue }
    const row = chain.find((r) => r.strike === l.strike)
    const side = l.optType === 'CE' ? row?.ce : row?.pe
    if (!side?.ltp) removed.push(`${l.action} ${l.strike} ${l.optType}`)
    else moved.push({ ...l, premium: side.ltp, tradingsymbol: side.tradingsymbol, expiry })
  }
  return { legs: moved, removed }
}

let legIdCounter = 0
const newLegId = () => `leg-${++legIdCounter}-${Date.now()}`

const fmtINR = (n: number) => (n < 0 ? '-₹' : '₹') + Math.abs(Math.round(n)).toLocaleString('en-IN')
const fmtNum = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

// Templates each describe: name, one-line market view, and how to pick legs
// relative to the ATM strike index (n = how many strikes away; +n = above spot / OTM call side,
// -n = below spot / OTM put side).
type TemplateLeg = { action: Action; optType: OptType; offset: number }
interface Template { key: string; name: string; view: string; risk: 'Defined' | 'Undefined'; legs: TemplateLeg[] }

const TEMPLATES: Template[] = [
  { key: 'long_straddle', name: 'Long Straddle', view: 'Expect a big move, either direction', risk: 'Defined',
    legs: [{ action: 'BUY', optType: 'CE', offset: 0 }, { action: 'BUY', optType: 'PE', offset: 0 }] },
  { key: 'short_straddle', name: 'Short Straddle', view: 'Expect calm, price to stay near current level', risk: 'Undefined',
    legs: [{ action: 'SELL', optType: 'CE', offset: 0 }, { action: 'SELL', optType: 'PE', offset: 0 }] },
  { key: 'long_strangle', name: 'Long Strangle', view: 'Expect a big move, cheaper than a straddle', risk: 'Defined',
    legs: [{ action: 'BUY', optType: 'CE', offset: 2 }, { action: 'BUY', optType: 'PE', offset: -2 }] },
  { key: 'short_strangle', name: 'Short Strangle', view: 'Expect calm, wider comfort range than short straddle', risk: 'Undefined',
    legs: [{ action: 'SELL', optType: 'CE', offset: 2 }, { action: 'SELL', optType: 'PE', offset: -2 }] },
  { key: 'bull_call_spread', name: 'Bull Call Spread', view: 'Moderately bullish, defined risk', risk: 'Defined',
    legs: [{ action: 'BUY', optType: 'CE', offset: 0 }, { action: 'SELL', optType: 'CE', offset: 3 }] },
  { key: 'bear_put_spread', name: 'Bear Put Spread', view: 'Moderately bearish, defined risk', risk: 'Defined',
    legs: [{ action: 'BUY', optType: 'PE', offset: 0 }, { action: 'SELL', optType: 'PE', offset: -3 }] },
  { key: 'bull_put_spread', name: 'Bull Put Spread (credit)', view: 'Moderately bullish, collects premium upfront', risk: 'Defined',
    legs: [{ action: 'SELL', optType: 'PE', offset: 0 }, { action: 'BUY', optType: 'PE', offset: -3 }] },
  { key: 'bear_call_spread', name: 'Bear Call Spread (credit)', view: 'Moderately bearish, collects premium upfront', risk: 'Defined',
    legs: [{ action: 'SELL', optType: 'CE', offset: 0 }, { action: 'BUY', optType: 'CE', offset: 3 }] },
  { key: 'iron_condor', name: 'Iron Condor', view: 'Expect calm, wide range, defined risk on both sides', risk: 'Defined',
    legs: [{ action: 'SELL', optType: 'CE', offset: 2 }, { action: 'BUY', optType: 'CE', offset: 4 },
           { action: 'SELL', optType: 'PE', offset: -2 }, { action: 'BUY', optType: 'PE', offset: -4 }] },
  { key: 'iron_butterfly', name: 'Iron Butterfly', view: 'Expect price to pin near current level, defined risk', risk: 'Defined',
    legs: [{ action: 'SELL', optType: 'CE', offset: 0 }, { action: 'SELL', optType: 'PE', offset: 0 },
           { action: 'BUY', optType: 'CE', offset: 3 }, { action: 'BUY', optType: 'PE', offset: -3 }] },
]

function payoffAt(spot: number, legs: Leg[], lotSize: number): number {
  let total = 0
  for (const leg of legs) {
    const intrinsic = leg.optType === 'CE' ? Math.max(spot - leg.strike, 0) : Math.max(leg.strike - spot, 0)
    const perShare = leg.action === 'BUY' ? intrinsic - leg.premium : leg.premium - intrinsic
    total += perShare * leg.lots * lotSize
  }
  return total
}

function StrategyBuilderInner() {
  const searchParams = useSearchParams()
  const urlSymbol = searchParams.get('symbol')?.toUpperCase() || 'NIFTY'
  const urlSellCE = searchParams.get('sellCE')
  const urlSellPE = searchParams.get('sellPE')
  // Screening context carried over from the Premium Screen (Oct 12 2026,
  // external-review ask) — display only, nothing here feeds back into the
  // chain fetch or payoff math.
  const urlRv1 = searchParams.get('rv1')
  const urlRv2 = searchParams.get('rv2')
  const urlRv2Ver = searchParams.get('rv2ver')
  const urlRv21 = searchParams.get('rv21')
  const urlRv21Q = searchParams.get('rv21q')
  const urlRv21Ver = searchParams.get('rv21ver')
  const urlAsOf = searchParams.get('asOf')
  const urlVerdict = searchParams.get('verdict')
  const urlGamma = searchParams.get('gamma')
  const urlStress = searchParams.get('stress')
  const urlWallFlags = searchParams.get('wallFlags')
  const appliedFromUrl = useRef(false)

  const [symbol, setSymbol] = useState(urlSymbol)
  const [symbolInput, setSymbolInput] = useState(urlSymbol)
  const [expiry, setExpiry] = useState('')
  const [data, setData] = useState<ChainData | null>(null)
  const [loading, setLoading] = useState(true)
  const [legs, setLegs] = useState<Leg[]>([])
  const [activeTemplate, setActiveTemplate] = useState<string | null>(null)
  const [legNote, setLegNote] = useState('')
  const legsRef = useRef<Leg[]>([])
  legsRef.current = legs

  // Oct 16 2026: gamma-regime history for the current symbol -- works for
  // any stock or index, not just the 5 gex_regime_log-tracked indices --
  // so legs can be checked against where the regime/walls have actually
  // been sitting, not just today's snapshot. See /gamma-history/{symbol}
  // on the backend (computed on demand, no new storage).
  const [gammaHistory, setGammaHistory] = useState<GammaHistoryPoint[] | null>(null)
  const [gammaHistoryLoading, setGammaHistoryLoading] = useState(false)
  const [showGammaHistory, setShowGammaHistory] = useState(false)

  const lotSize = getLotSize(symbol)

  // Dec 31 2026: changing from Nifty to a stock asked for the stock with Nifty's weekly expiry still selected. The server had nothing for
  // that date, the reply had no chain in it, and the whole page went down ("Application error"). The expiry is now cleared in the same
  // step as the symbol (changeSymbol), only the newest request counts, and a reply without a chain shows "no data" instead.
  const reqId = useRef(0)
  const fetchData = useCallback(async () => {
    const mine = ++reqId.current
    setLoading(true)
    const none: ChainData = { symbol, spot: 0, expiry: '', days_left: 0, expiries: [], chain: [] }
    try {
      const url = expiry ? `${API}/option-chain/${symbol}?expiry=${expiry}` : `${API}/option-chain/${symbol}`
      const res = await fetch(url)
      const json = await res.json().catch(() => null)
      if (mine !== reqId.current) return
      if (!res.ok || !Array.isArray(json?.chain)) setData(none)
      else {
        // Futures rows are stored at strike 0, so an expiry with futures but no options yet (Feb, March) came as one "0" strike.
        // Without it that expiry says "no option chain", and the legs wait untouched for an expiry that has options.
        json.chain = json.chain.filter((r: ChainRow) => r.strike > 0)
        setData(json)
        if (json.expiry && json.chain.length && legsRef.current.some((l) => l.expiry !== json.expiry)) {
          const m = moveLegsToExpiry(legsRef.current, json.chain, json.expiry)
          setLegs(m.legs)
          if (m.removed.length) setActiveTemplate(null)
          setLegNote(m.removed.length
            ? `Not available in the ${json.expiry} expiry, so removed: ${m.removed.join(', ')}. ${m.legs.length ? 'Check the remaining legs, the risk may have changed.' : ''}`.trim()
            : '')
        }
        if (json.expiry && json.expiry !== expiry) setExpiry(json.expiry)
      }
    } catch (e) {
      console.error(e)
      if (mine !== reqId.current) return
      setData(none)
    }
    setLoading(false)
  }, [symbol, expiry])

  function changeSymbol(next: string) {
    if (next === symbol || !ALL_SYMBOLS.includes(next)) return
    setExpiry(''); setLegs([]); setActiveTemplate(null); setData(null); setLegNote('')
    setSymbol(next)
  }
  useEffect(() => { fetchData() }, [symbol, expiry])

  useEffect(() => {
    if (!showGammaHistory || !symbol) return
    let cancelled = false
    setGammaHistoryLoading(true)
    fetch(`${API}/gamma-history/${symbol}?days=20`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) setGammaHistory(j?.points ?? []) })
      .catch(() => { if (!cancelled) setGammaHistory([]) })
      .finally(() => { if (!cancelled) setGammaHistoryLoading(false) })
    return () => { cancelled = true }
  }, [symbol, showGammaHistory])

  // Coming from the Premium Screen's "Build" link: once the chain loads, sell the
  // exact call-wall / put-wall strikes it linked to (nearest available strike),
  // instead of an ATM-offset template. Runs once per page load.
  useEffect(() => {
    if (appliedFromUrl.current || !data?.chain.length || (!urlSellCE && !urlSellPE)) return
    appliedFromUrl.current = true
    const nearest = (target: number) =>
      data.chain.reduce((best, row) => (Math.abs(row.strike - target) < Math.abs(best.strike - target) ? row : best), data.chain[0])
    const built: Leg[] = []
    if (urlSellCE) {
      const row = nearest(Number(urlSellCE))
      built.push({ id: newLegId(), action: 'SELL', optType: 'CE', strike: row.strike, premium: row.ce.ltp || 0, lots: 1, tradingsymbol: row.ce.tradingsymbol, expiry: data.expiry })
    }
    if (urlSellPE) {
      const row = nearest(Number(urlSellPE))
      built.push({ id: newLegId(), action: 'SELL', optType: 'PE', strike: row.strike, premium: row.pe.ltp || 0, lots: 1, tradingsymbol: row.pe.tradingsymbol, expiry: data.expiry })
    }
    if (built.length) { setLegs(built); setActiveTemplate(null) }
  }, [data, urlSellCE, urlSellPE])

  const strikes = useMemo(() => data?.chain.map((r) => r.strike) ?? [], [data])
  const atmIndex = useMemo(() => {
    if (!data?.chain.length) return -1
    let best = 0, bestDiff = Infinity
    data.chain.forEach((r, i) => {
      const diff = Math.abs(r.strike - data.spot)
      if (diff < bestDiff) { bestDiff = diff; best = i }
    })
    return best
  }, [data])

  function strikeAt(offset: number): ChainRow | null {
    if (!data?.chain.length || atmIndex < 0) return null
    const idx = Math.max(0, Math.min(data.chain.length - 1, atmIndex + offset))
    return data.chain[idx]
  }

  function applyTemplate(t: Template) {
    if (!data?.chain.length) return
    const built: Leg[] = []
    for (const tl of t.legs) {
      const row = strikeAt(tl.offset)
      if (!row) continue
      const premium = tl.optType === 'CE' ? row.ce.ltp : row.pe.ltp
      const tsym = tl.optType === 'CE' ? row.ce.tradingsymbol : row.pe.tradingsymbol
      built.push({ id: newLegId(), action: tl.action, optType: tl.optType, strike: row.strike, premium: premium || 0, lots: 1, tradingsymbol: tsym, expiry: data.expiry })
    }
    setLegs(built)
    setActiveTemplate(t.key)
    setLegNote('')
  }

  function addLeg() {
    const atmRow = strikeAt(0)
    setLegs((prev) => [...prev, {
      id: newLegId(), action: 'BUY', optType: 'CE',
      strike: atmRow?.strike ?? (data?.spot ?? 0),
      premium: atmRow?.ce.ltp ?? 0, lots: 1,
      tradingsymbol: atmRow?.ce.tradingsymbol, expiry: data?.expiry,
    }])
    setActiveTemplate(null)
  }
  function updateLeg(id: string, patch: Partial<Leg>) {
    setLegs((prev) => prev.map((l) => {
      if (l.id !== id) return l
      const merged = { ...l, ...patch }
      // if strike or optType changed, re-pull the live premium (and the
      // matching Zerodha tradingsymbol -- Oct 16 2026 Publisher button) for that strike
      if ((patch.strike !== undefined || patch.optType !== undefined) && data) {
        const row = data.chain.find((r) => r.strike === merged.strike)
        if (row) {
          merged.premium = merged.optType === 'CE' ? row.ce.ltp : row.pe.ltp
          merged.tradingsymbol = merged.optType === 'CE' ? row.ce.tradingsymbol : row.pe.tradingsymbol
        }
      }
      return merged
    }))
    setActiveTemplate(null)
  }
  function removeLeg(id: string) {
    setLegs((prev) => prev.filter((l) => l.id !== id))
    setActiveTemplate(null)
  }

  // ── Payoff curve, breakevens, max profit/loss, unlimited-risk detection ──
  const analysis = useMemo(() => {
    if (!legs.length || !data?.spot) return null
    const spot = data.spot
    const lo = spot * 0.85, hi = spot * 1.15
    const steps = 80
    const points: { spot: number; pnl: number }[] = []
    for (let i = 0; i <= steps; i++) {
      const s = lo + ((hi - lo) * i) / steps
      points.push({ spot: Math.round(s * 100) / 100, pnl: Math.round(payoffAt(s, legs, lotSize)) })
    }
    const pnls = points.map((p) => p.pnl)
    let maxProfit = Math.max(...pnls)
    let maxLoss = Math.min(...pnls)

    // unlimited-risk detection: compare payoff at two points further out on each side
    const farLo1 = payoffAt(spot * 0.4, legs, lotSize)
    const farLo2 = payoffAt(spot * 0.15, legs, lotSize)
    const farHi1 = payoffAt(spot * 1.6, legs, lotSize)
    const farHi2 = payoffAt(spot * 2.5, legs, lotSize)
    const stillFallingLeft = Math.abs(farLo2 - farLo1) > lotSize * 0.5
    const stillMovingRight = Math.abs(farHi2 - farHi1) > lotSize * 0.5
    const unlimitedLossLeft = stillFallingLeft && farLo2 < farLo1
    const unlimitedProfitLeft = stillFallingLeft && farLo2 > farLo1
    const unlimitedLossRight = stillMovingRight && farHi2 < farHi1
    const unlimitedProfitRight = stillMovingRight && farHi2 > farHi1
    const unlimitedProfit = unlimitedProfitLeft || unlimitedProfitRight
    const unlimitedLoss = unlimitedLossLeft || unlimitedLossRight

    // breakevens: sign changes in the sampled curve, linearly interpolated
    const breakevens: number[] = []
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      if ((a.pnl <= 0 && b.pnl > 0) || (a.pnl >= 0 && b.pnl < 0)) {
        const frac = a.pnl === b.pnl ? 0 : -a.pnl / (b.pnl - a.pnl)
        breakevens.push(Math.round((a.spot + frac * (b.spot - a.spot)) * 100) / 100
        )
      }
    }
    const netPremium = legs.reduce((acc, l) => acc + (l.action === 'SELL' ? 1 : -1) * l.premium * l.lots * lotSize, 0)

    return { points, maxProfit, maxLoss, unlimitedProfit, unlimitedLoss, breakevens, netPremium }
  }, [legs, data, lotSize])

  // Synthetic-position check: a BUY CE + SELL PE at the same strike/lots behaves
  // exactly like a long futures position (and the reverse = short futures) --
  // Put-Call Parity. Flagging it helps spot cheaper/simpler execution and
  // avoid double-counting risk that's really just a disguised directional bet.
  const syntheticNotes = useMemo(() => {
    const notes: string[] = []
    const byStrike = new Map<number, Leg[]>()
    for (const l of legs) {
      if (!byStrike.has(l.strike)) byStrike.set(l.strike, [])
      byStrike.get(l.strike)!.push(l)
    }
    for (const [strike, group] of byStrike) {
      const ce = group.find(l => l.optType === 'CE')
      const pe = group.find(l => l.optType === 'PE')
      if (!ce || !pe || ce.lots !== pe.lots) continue
      if (ce.action === 'BUY' && pe.action === 'SELL') {
        notes.push(`BUY ${strike}CE + SELL ${strike}PE = Synthetic Long (same payoff as going long ${ce.lots} lot${ce.lots > 1 ? 's' : ''} at ${strike})`)
      } else if (ce.action === 'SELL' && pe.action === 'BUY') {
        notes.push(`SELL ${strike}CE + BUY ${strike}PE = Synthetic Short (same payoff as going short ${ce.lots} lot${ce.lots > 1 ? 's' : ''} at ${strike})`)
      }
    }
    return notes
  }, [legs])

  const inputCls = 'bg-gray-900 border border-gray-800 rounded-lg px-2 py-1.5 text-xs text-gray-200'

  return (
    <div className="min-h-screen bg-[#07070e] text-gray-200">
      <Navbar active="/strategy-builder" />
      <div className="px-4 sm:px-8 py-8 max-w-[1400px] mx-auto">
        <h1 className="text-2xl font-black text-white">Strategy Builder</h1>
        <p className="text-sm text-gray-500 mt-1 mb-5">
          Pick a premade strategy or build your own from the live option chain — see the payoff before you place anything.
        </p>
        {(urlSellCE || urlSellPE) && (
          <p className="text-xs text-cyan-400 mb-2 -mt-3">
            Pre-filled from the Premium Screen: selling {urlSellPE ? `PE ${urlSellPE}` : ''}{urlSellPE && urlSellCE ? ' and ' : ''}{urlSellCE ? `CE ${urlSellCE}` : ''} — the strikes carrying the most gamma-weighted OI on each side.
          </p>
        )}
        {data?.is_stale && (
          <p className="text-xs text-amber-400 mb-2 -mt-3">
            Market is closed — showing the last captured chain{data.timestamp ? ` (${new Date(data.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST)` : ''}, not live prices.
          </p>
        )}
        {(urlRv1 || urlVerdict) && (
          <div className="flex items-center gap-3 flex-wrap mb-5 px-3 py-2 rounded-lg border border-gray-800 bg-gray-900/40 text-[11px] text-gray-400">
            <span className="text-gray-500 uppercase tracking-wide">Screening context:</span>
            {urlVerdict && <span>Verdict <b className="text-gray-200">{urlVerdict}</b></span>}
            {urlRv1 && <span title="Range score from the Premium Screen">Range score <b className="text-gray-200">{urlRv1}/100</b></span>}
            {urlRv2 && (
              <span title={`Range Score V2 — shadow mode, stock-specific only (no VIX). Formula ${urlRv2Ver || 'unversioned'}, from data as of ${urlAsOf || 'an earlier snapshot'} — opening-range/OI-skew/max-pain inputs are intraday, so don't compare this number against one pulled at a different time of day without checking the formula version matches too.`}>
                Range V2 (shadow{urlRv2Ver ? ` ${urlRv2Ver}` : ''}) <b className="text-gray-200">{urlRv2}/100</b>
              </span>
            )}
            {urlRv21Q === 'UNKNOWN' ? (
              <span title={`Range Score V2.1 — shadow mode, continuous scoring. Formula ${urlRv21Ver || 'unversioned'}. UNKNOWN: no usable data for any of the three components at screening time — never read this as a clean/safe score, it means not enough data, not scored.`}>
                Range V2.1 (shadow{urlRv21Ver ? ` ${urlRv21Ver}` : ''}) <b className="text-gray-500">UNKNOWN</b>
              </span>
            ) : urlRv21 && (
              <span title={`Range Score V2.1 — shadow mode, continuous scoring (same three components as V2, graduated instead of binary). Formula ${urlRv21Ver || 'unversioned'}, data quality ${urlRv21Q || 'unknown'}, from data as of ${urlAsOf || 'an earlier snapshot'} — don't compare against a number pulled at a different time without checking the formula version matches too.`}>
                Range V2.1 (shadow{urlRv21Ver ? ` ${urlRv21Ver}` : ''}) <b className="text-gray-200">{urlRv21}/100</b>{urlRv21Q === 'PARTIAL' && <span className="text-amber-400 text-[10px] ml-1">partial data</span>}
              </span>
            )}
            {urlGamma && <span>Gamma <b className="text-gray-200">{urlGamma}</b></span>}
            {urlStress && urlStress !== 'NORMAL' && urlStress !== 'UNKNOWN' && (
              <span className={urlStress === 'ELEVATED' ? 'text-red-400 font-semibold' : 'text-amber-400 font-semibold'}>
                Market Stress: {urlStress === 'ELEVATED' ? 'Elevated' : 'Watch'}
              </span>
            )}
            {urlWallFlags && <span className="text-red-400 font-semibold">{urlWallFlags}</span>}
            <span className="text-gray-600">from the Premium Screen, read-only here{urlAsOf ? ` · data as of ${urlAsOf} IST` : ''}</span>
          </div>
        )}

        {/* Symbol + expiry */}
        <div className="flex items-end gap-3 flex-wrap mb-5">
          <label className="text-[11px] text-gray-500">Stock / Index
            <input
              list="sb-symbols" value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              onBlur={() => changeSymbol(symbolInput)}
              onKeyDown={(e) => { if (e.key === 'Enter') changeSymbol(symbolInput) }}
              className={inputCls + ' block mt-1 w-40'} />
            <datalist id="sb-symbols">{ALL_SYMBOLS.map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          {data?.expiries && data.expiries.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-gray-500">Expiry:</span>
              {data.expiries.map((e) => (
                <button key={e} onClick={() => setExpiry(e)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${expiry === e ? 'bg-cyan-950/60 text-cyan-400 border-cyan-800/60' : 'bg-gray-900/40 text-gray-500 border-gray-800 hover:text-white'}`}>
                  {e}
                </button>
              ))}
            </div>
          )}
          {!!data?.spot && (
            <span className="text-xs text-gray-500 pb-2">Spot {fmtNum(data.spot)} · {data.days_left}d to expiry · lot size {lotSize}</span>
          )}
        </div>

        {loading ? (
          <p className="text-gray-500 text-sm">Loading…</p>
        ) : !data?.chain.length ? (
          <p className="text-gray-500 text-sm">No option chain data yet for this symbol/expiry.</p>
        ) : (
          <>
            {/* Templates */}
            <div className="mb-6">
              <p className="text-[11px] text-gray-500 mb-2 uppercase tracking-wide">Premade strategies</p>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                {TEMPLATES.map((t) => (
                  <button key={t.key} onClick={() => applyTemplate(t)}
                    className={`text-left px-3 py-2.5 rounded-lg border transition ${activeTemplate === t.key ? 'bg-white text-gray-900 border-white' : 'bg-gray-900/40 text-gray-300 border-gray-800 hover:border-gray-600'}`}>
                    <div className="text-xs font-bold">{t.name}</div>
                    <div className={`text-[10px] mt-0.5 ${activeTemplate === t.key ? 'text-gray-600' : 'text-gray-500'}`}>{t.view}</div>
                    <div className={`text-[9px] mt-1 font-semibold ${t.risk === 'Defined' ? (activeTemplate === t.key ? 'text-emerald-700' : 'text-emerald-400') : (activeTemplate === t.key ? 'text-amber-700' : 'text-amber-400')}`}>{t.risk} risk</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Legs editor */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] text-gray-500 uppercase tracking-wide">Legs</p>
                <div className="flex items-center gap-2">
                  {legs.length > 0 && (
                    <button
                      onClick={() => placeViaZerodha(symbol, legs, lotSize)}
                      title="Opens Kite with this basket pre-filled -- you review and place it yourself, we never see your order"
                      className="text-xs px-3 py-1.5 rounded-lg border border-emerald-700/50 bg-emerald-950/40 text-emerald-400 font-semibold hover:bg-emerald-950/60">
                      Place via Zerodha ↗
                    </button>
                  )}
                  <button onClick={addLeg} className="text-xs px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300 hover:border-gray-500">+ Add leg</button>
                </div>
              </div>
              {legNote && <p className="text-xs text-amber-400 mb-2">{legNote}</p>}
              {legs.length === 0 ? (
                <p className="text-xs text-gray-600">Pick a premade strategy above, or add a leg to build your own.</p>
              ) : (
                <div className="rounded-xl border border-gray-800 overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-gray-900/60 text-gray-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Action</th>
                        <th className="px-3 py-2 text-left">Type</th>
                        <th className="px-3 py-2 text-left">Strike</th>
                        <th className="px-3 py-2 text-right">Premium</th>
                        <th className="px-3 py-2 text-right">Lots</th>
                        <th className="px-3 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {legs.map((leg) => (
                        <tr key={leg.id} className="border-t border-gray-800/70">
                          <td className="px-3 py-2">
                            <select value={leg.action} onChange={(e) => updateLeg(leg.id, { action: e.target.value as Action })}
                              className={inputCls}>
                              <option value="BUY">BUY</option>
                              <option value="SELL">SELL</option>
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <select value={leg.optType} onChange={(e) => updateLeg(leg.id, { optType: e.target.value as OptType })}
                              className={inputCls}>
                              <option value="CE">CE</option>
                              <option value="PE">PE</option>
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <select value={leg.strike} onChange={(e) => updateLeg(leg.id, { strike: Number(e.target.value) })}
                              className={inputCls}>
                              {strikes.map((s) => <option key={s} value={s}>{s}</option>)}
                            </select>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input type="number" step="0.05" value={leg.premium}
                              onChange={(e) => updateLeg(leg.id, { premium: Number(e.target.value) || 0 })}
                              className={inputCls + ' w-20 text-right'} />
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input type="number" min={1} step="1" value={leg.lots}
                              onChange={(e) => updateLeg(leg.id, { lots: Math.max(1, Number(e.target.value) || 1) })}
                              className={inputCls + ' w-16 text-right'} />
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button onClick={() => removeLeg(leg.id)} className="text-gray-500 hover:text-red-400 text-xs">✕</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Gamma regime history -- Oct 16 2026: lets you check your legs
                against where this symbol's gamma regime and walls have
                actually been sitting over the last ~20 sessions, not just
                today's snapshot. Works for any symbol (on-demand reconstruction
                from oi_snapshots), not just the 5 indices Session Replay covers. */}
            <div className="mb-6">
              <button
                onClick={() => setShowGammaHistory((v) => !v)}
                className="text-xs px-3 py-1.5 rounded-lg border border-gray-700 text-gray-300 hover:border-gray-500">
                {showGammaHistory ? 'Hide' : 'Show'} gamma regime history ({symbol}) {showGammaHistory ? '▲' : '▼'}
              </button>

              {showGammaHistory && (
                <div className="mt-3 rounded-xl border border-gray-800 bg-gray-900/20 p-4">
                  {gammaHistoryLoading ? (
                    <p className="text-xs text-gray-500">Loading gamma history…</p>
                  ) : !gammaHistory?.length ? (
                    <p className="text-xs text-gray-500">No gamma history available yet for {symbol}.</p>
                  ) : (
                    <>
                      <div className="h-64">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={gammaHistory} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" />
                            <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#6b7280' }}
                              tickFormatter={(d) => d.slice(5)} />
                            <YAxis tick={{ fontSize: 10, fill: '#6b7280' }} tickFormatter={(v) => fmtNum(v)}
                              domain={['auto', 'auto']} />
                            <Tooltip
                              contentStyle={{ background: '#0c0c16', border: '1px solid #1f2937', fontSize: 11 }}
                              formatter={(v: any, name: any) => [typeof v === 'number' ? fmtNum(v) : v, name]}
                              labelFormatter={(l) => `${l}`} />
                            {/* Current leg strikes, so you can see at a glance whether a leg sits inside
                                the historical call/put wall band or outside it. */}
                            {Array.from(new Set(legs.map((l) => l.strike))).map((strike) => (
                              <ReferenceLine key={strike} y={strike} stroke="#9ca3af" strokeDasharray="2 4"
                                label={{ value: `leg ${strike}`, position: 'insideRight', fill: '#9ca3af', fontSize: 9 }} />
                            ))}
                            <Line type="monotone" dataKey="spot" name="Spot" stroke={chartColors.spot} strokeWidth={2}
                              dot={(props: any) => {
                                const pt = gammaHistory[props.index]
                                const color = pt?.regime === 'SHORT_GAMMA' ? chartColors.put : chartColors.call
                                return <circle key={props.index} cx={props.cx} cy={props.cy} r={3} fill={color} stroke="none" />
                              }} />
                            <Line type="monotone" dataKey="call_wall_strike" name="Call wall" stroke={chartColors.callWall}
                              strokeWidth={1} strokeDasharray="4 3" dot={false} />
                            <Line type="monotone" dataKey="put_wall_strike" name="Put wall" stroke={chartColors.putWall}
                              strokeWidth={1} strokeDasharray="4 3" dot={false} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="flex items-center gap-4 mt-2 text-[10px] text-gray-500">
                        <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full" style={{ background: chartColors.call }} /> Long Gamma session</span>
                        <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full" style={{ background: chartColors.put }} /> Short Gamma session</span>
                        <span className="flex items-center gap-1"><span className="inline-block w-3 border-t border-dashed" style={{ borderColor: chartColors.callWall }} /> Call wall</span>
                        <span className="flex items-center gap-1"><span className="inline-block w-3 border-t border-dashed" style={{ borderColor: chartColors.putWall }} /> Put wall</span>
                      </div>
                      <p className="mt-2 text-[10px] text-gray-600">
                        Reconstructed on demand from captured option-chain snapshots — not a live recommendation.
                        Long Gamma dampens moves (dealer hedging works against the trend); Short Gamma amplifies them.
                        A trending move can still happen in either regime.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Payoff + summary */}
            {analysis && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
                <div className="lg:col-span-2 rounded-xl border border-gray-800 bg-gray-900/20 p-4 h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={analysis.points} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                      <defs>
                        {(() => {
                          const yMax = Math.max(0, analysis.maxProfit)
                          const yMin = Math.min(0, analysis.maxLoss)
                          const span = yMax - yMin
                          // fraction of the chart's height (0 = top) where the curve crosses zero,
                          // so the fill can switch from green (profit) to red (loss) right at that line
                          const zeroOffset = span <= 0 ? 0.5 : Math.max(0, Math.min(1, yMax / span))
                          return (
                            <linearGradient id="pnlSplit" x1="0" y1="0" x2="0" y2="1">
                              <stop offset={0} stopColor="#22c55e" stopOpacity={0.9} />
                              <stop offset={zeroOffset} stopColor="#22c55e" stopOpacity={0.9} />
                              <stop offset={zeroOffset} stopColor="#ef4444" stopOpacity={0.9} />
                              <stop offset={1} stopColor="#ef4444" stopOpacity={0.9} />
                            </linearGradient>
                          )
                        })()}
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" />
                      <XAxis dataKey="spot" tick={{ fontSize: 10, fill: '#6b7280' }} tickFormatter={(v) => fmtNum(v)} />
                      <YAxis tick={{ fontSize: 10, fill: '#6b7280' }} tickFormatter={(v) => fmtNum(v)} />
                      <Tooltip
                        contentStyle={{ background: '#0c0c16', border: '1px solid #1f2937', fontSize: 11 }}
                        formatter={(v: any) => [fmtINR(Number(v)), 'P&L at expiry']}
                        labelFormatter={(l) => `Spot ${fmtNum(Number(l))}`} />
                      <ReferenceLine y={0} stroke="#4b5563" />
                      <ReferenceLine x={data.spot} stroke="#f59e0b" strokeDasharray="4 4" label={{ value: 'Spot', position: 'insideTopRight', fill: '#f59e0b', fontSize: 10 }} />
                      <Area type="monotone" dataKey="pnl" stroke="url(#pnlSplit)" strokeWidth={2} fill="url(#pnlSplit)" fillOpacity={0.25} dot={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-3">
                  <div className="rounded-xl border border-gray-800 bg-gray-900/20 p-4">
                    <p className="text-[11px] text-gray-500 mb-1">Net premium</p>
                    <p className={`text-lg font-black ${analysis.netPremium >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {analysis.netPremium >= 0 ? 'Credit ' : 'Debit '}{fmtINR(Math.abs(analysis.netPremium))}
                    </p>
                  </div>
                  <div className="rounded-xl border border-gray-800 bg-gray-900/20 p-4">
                    <p className="text-[11px] text-gray-500 mb-1">Max profit</p>
                    <p className="text-lg font-black text-emerald-400">{analysis.unlimitedProfit ? 'Unlimited' : fmtINR(analysis.maxProfit)}</p>
                  </div>
                  <div className="rounded-xl border border-gray-800 bg-gray-900/20 p-4">
                    <p className="text-[11px] text-gray-500 mb-1">Max loss</p>
                    <p className="text-lg font-black text-red-400">{analysis.unlimitedLoss ? 'Unlimited' : fmtINR(analysis.maxLoss)}</p>
                  </div>
                  <div className="rounded-xl border border-gray-800 bg-gray-900/20 p-4">
                    <p className="text-[11px] text-gray-500 mb-1">Breakeven{analysis.breakevens.length > 1 ? 's' : ''}</p>
                    <p className="text-sm font-bold text-white">
                      {analysis.breakevens.length ? analysis.breakevens.map((b) => fmtNum(b)).join(' · ') : '—'}
                    </p>
                  </div>
                  {syntheticNotes.length > 0 && (
                    <div className="rounded-xl border border-amber-800/50 bg-amber-950/20 p-4">
                      <p className="text-[11px] text-amber-500 mb-1 font-semibold">⚡ Synthetic position detected</p>
                      {syntheticNotes.map((n, i) => (
                        <p key={i} className="text-xs text-amber-200/90 leading-snug">{n}</p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <details className="rounded-lg border border-gray-800 bg-[#0c0c16] p-4 text-xs text-gray-400 leading-relaxed">
              <summary className="cursor-pointer text-gray-300 font-semibold">How to read this</summary>
              <ul className="mt-3 space-y-2 list-disc pl-5">
                <li>The chart shows profit/loss <b>at expiry</b> across a range of possible closing prices — it does not show what the position is worth today, before expiry.</li>
                <li><b>Net premium</b>: Credit means you receive money upfront (you're a net seller); Debit means you pay upfront (you're a net buyer).</li>
                <li><b>Undefined risk</b> strategies (short straddle/strangle) have no built-in cap on loss if price moves far enough — position sizing and a stop plan matter more here than on defined-risk trades.</li>
                <li>Premiums shown are pulled live from the option chain when you pick a strike; editing them lets you test "what if I get a better/worse fill."</li>
                <li>This is a calculator, not a recommendation — it shows the mechanics of a structure you choose. Always account for margin requirements, liquidity at each strike, and your own risk tolerance separately.</li>
              </ul>
            </details>

            <p className="mt-4 text-[11px] text-gray-600">Informational and educational only. Not SEBI registered. Not investment advice. "Place via Zerodha" opens your own Kite account with these legs pre-filled for you to review and place yourself — GreekNova never sees or confirms the order.</p>
          </>
        )}
      </div>
    </div>
  )
}

export default function StrategyBuilder() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#07070e]" />}>
      <StrategyBuilderInner />
    </Suspense>
  )
}
