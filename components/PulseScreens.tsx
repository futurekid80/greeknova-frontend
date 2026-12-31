'use client'
// Oct 31 2026: "Screens" block for the Pulse preview (?v=new): a Scans grid (top-5 lists)
// and a buildup Heatmap. Pure client-side over the stocks the Pulse page already loads.
// Educational only -- describes positioning, not a prediction.
import { useEffect, useMemo, useState } from 'react'
import { NIFTY50_WEIGHTS, NIFTY50_AS_OF } from '@/lib/niftyWeights'

const API = 'https://api.greeknova.com'
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']

interface Props {
  stocks: any[]
  onSymbolClick?: (sym: string) => void
  sectors?: Record<string, string[]>
}

type Row = { symbol: string; v: number; txt: string; tone: 'up' | 'down' | 'amber' | 'blue' | 'cyan' | 'violet' }

const TONE: Record<Row['tone'], { bar: string; text: string }> = {
  up: { bar: 'bg-emerald-600/60', text: 'text-emerald-300' },
  down: { bar: 'bg-rose-600/60', text: 'text-rose-300' },
  amber: { bar: 'bg-amber-600/60', text: 'text-amber-300' },
  blue: { bar: 'bg-sky-600/60', text: 'text-sky-300' },
  cyan: { bar: 'bg-cyan-600/60', text: 'text-cyan-300' },
  violet: { bar: 'bg-violet-600/60', text: 'text-violet-300' },
}

const pct = (n: number, d = 1) => `${n > 0 ? '+' : ''}${n.toFixed(d)}%`

function ScanList({ title, hint, rows, onClick }: { title: string; hint?: string; rows: Row[]; onClick?: (s: string) => void }) {
  const max = Math.max(...rows.map(r => Math.abs(r.v)), 0.0001)
  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900/30 p-3 min-w-0">
      <p className="text-xs font-bold text-gray-200">{title}</p>
      {hint && <p className="text-[10px] text-gray-500 mb-2">{hint}</p>}
      {!hint && <div className="mb-2" />}
      {rows.length ? (
        <div className="space-y-1">
          {rows.map(r => (
            <button key={r.symbol} onClick={() => onClick?.(r.symbol)}
              className="relative w-full flex items-center justify-between gap-2 rounded-md overflow-hidden px-2 py-1 text-[11px] text-left hover:ring-1 hover:ring-gray-600">
              <span className={`absolute inset-y-0 left-0 ${TONE[r.tone].bar}`} style={{ width: `${Math.max(8, (Math.abs(r.v) / max) * 100)}%` }} />
              <span className="relative font-bold text-white truncate">{r.symbol}</span>
              <span className={`relative font-semibold whitespace-nowrap ${TONE[r.tone].text}`}>{r.txt}</span>
            </button>
          ))}
        </div>
      ) : <p className="text-[11px] text-gray-600 py-3 text-center">None right now</p>}
    </div>
  )
}

// ── tiny squarified treemap ────────────────────────────────────────────────
type Item = { symbol: string; area: number; col: string; label: string; war: boolean; stealth: boolean; tip: string }
type Rect = { x: number; y: number; w: number; h: number; it: Item }

function squarify(items: Item[], x: number, y: number, w: number, h: number): Rect[] {
  const out: Rect[] = []
  const total = items.reduce((a, b) => a + b.area, 0)
  if (!total || w <= 0 || h <= 0) return out
  const sc = (w * h) / total
  const q = items.map(i => ({ ...i, a: i.area * sc })).sort((a, b) => b.a - a.a)
  let rx = x, ry = y, rw = w, rh = h
  const worst = (row: typeof q, side: number) => {
    const s = row.reduce((a, b) => a + b.a, 0)
    const mx = Math.max(...row.map(r => r.a)), mn = Math.min(...row.map(r => r.a))
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn))
  }
  let i = 0
  while (i < q.length) {
    const side = Math.min(rw, rh)
    let row = [q[i]]
    let j = i + 1
    while (j < q.length && worst([...row, q[j]], side) <= worst(row, side)) { row.push(q[j]); j++ }
    const s = row.reduce((a, b) => a + b.a, 0)
    if (rw >= rh) {
      const cw = s / rh; let cy = ry
      row.forEach(r => { const hh = r.a / cw; out.push({ x: rx, y: cy, w: cw, h: hh, it: r }); cy += hh })
      rx += cw; rw -= cw
    } else {
      const ch = s / rw; let cx = rx
      row.forEach(r => { const ww = r.a / ch; out.push({ x: cx, y: ry, w: ww, h: ch, it: r }); cx += ww })
      ry += ch; rh -= ch
    }
    i = j
  }
  return out
}

const GROUPS: { sig: string; label: string; hue: string }[] = [
  { sig: 'LONG_BUILDUP', label: 'Long Buildup', hue: 'g' },
  { sig: 'SHORT_BUILDUP', label: 'Short Buildup', hue: 'r' },
  { sig: 'SHORT_COVERING', label: 'Short Covering', hue: 'b' },
  { sig: 'LONG_UNWINDING', label: 'Long Unwinding', hue: 'a' },
]
const HUE: Record<string, [number, number, number]> = { g: [16, 150, 100], r: [200, 60, 70], b: [40, 120, 200], a: [190, 140, 30], n: [110, 116, 140] }
const SIG_PLAIN: Record<string, string> = {
  LONG_BUILDUP: 'Long buildup (OI up, price up)',
  SHORT_BUILDUP: 'Short buildup (OI up, price down)',
  SHORT_COVERING: 'Short covering (OI down, price up)',
  LONG_UNWINDING: 'Long unwinding (OI down, price down)',
}
const hueOf = (sig: string) => GROUPS.find(g => g.sig === sig)?.hue || 'n'

function tileColor(hue: string, move: number) {
  const [r, g, b] = HUE[hue]
  const k = 0.35 + Math.min(1, Math.abs(move) / 5) * 0.65
  return `rgba(${r},${g},${b},${k})`
}

function Heatmap({ stocks, onClick, mode, stealth, sectors }: {
  stocks: any[]; onClick?: (s: string) => void; mode: 'signal' | 'sector' | 'nifty'; stealth: Set<string>; sectors?: Record<string, string[]>
}) {
  // Height shrinks when few stocks match the filters, so tiles stay compact instead of huge empty boxes
  const W = 1000
  const H = Math.round(Math.min(520, Math.max(150, 110 + stocks.length * 20)))
  const [tip, setTip] = useState<{ x: number; y: number; it: Item } | null>(null)

  const mk = (s: any): Item => {
    const px = s.price_chg_pct || 0, oi = s.oi_chg_pct || 0
    const war = (s.width_pct ?? 1) < 0.3 && !!s.has_oi_signal
    const st = stealth.has(s.symbol)
    const bits = [
      SIG_PLAIN[s.signal] || 'Neutral',
      `Price ${pct(px, 2)} · OI ${pct(oi, 1)}`,
      s.vol_surge && s.vol_ratio ? `Volume ${Number(s.vol_ratio).toFixed(1)}× usual` : '',
      war ? 'War Zone: narrow CPR with an OI signal. A bigger range is possible, direction unknown' : '',
      st ? 'Elite Stealth strike today (₹1 crore+ of premium added)' : '',
    ].filter(Boolean)
    if (mode === 'nifty') {
      // Dec 9 2026: Nifty 50 view. Size = weight in the index, colour = price move only (green up, red down).
      const w = NIFTY50_WEIGHTS[s.symbol] || 0.3
      return {
        symbol: s.symbol, area: w, col: tileColor(px >= 0 ? 'g' : 'r', px * 2), label: pct(px, 2), war: false, stealth: false,
        tip: `Weight in Nifty 50: ${w.toFixed(2)}%\nPrice ${pct(px, 2)}`,
      }
    }
    return {
      symbol: s.symbol,
      area: Math.max(1, Math.abs(px) * 2 + Math.abs(oi)),
      col: tileColor(hueOf(s.signal), px),
      label: pct(px, 2), war, stealth: st, tip: bits.join('\n'),
    }
  }

  const groups = useMemo(() => {
    if (mode === 'nifty') {
      const items = stocks.map(mk)
      return [{ key: 'NIFTY50', label: 'NIFTY 50 · size = weight in the index', items, total: items.reduce((a, b) => a + b.area, 0) }]
    }
    if (mode === 'signal') {
      return GROUPS.map(g => {
        const items = stocks.filter(s => s.signal === g.sig).map(mk)
        return { key: g.sig, label: g.label, items, total: items.reduce((a, b) => a + b.area, 0) }
      }).filter(g => g.items.length)
    }
    const used = new Set<string>()
    const bySym: Record<string, any> = Object.fromEntries(stocks.map(s => [s.symbol, s]))
    return Object.entries(sectors || {}).map(([name, syms]) => {
      const rows = syms.filter(sym => bySym[sym] && !used.has(sym)).map(sym => { used.add(sym); return bySym[sym] })
      const avg = rows.length ? rows.reduce((a, b) => a + (b.price_chg_pct || 0), 0) / rows.length : 0
      const items = rows.map(mk)
      return { key: name, label: `${name} · ${pct(avg, 2)}`, items, total: items.reduce((a, b) => a + b.area, 0) }
    }).filter(g => g.items.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocks, mode, stealth, sectors])

  const layout = useMemo(() => {
    const tot = groups.reduce((a, b) => a + b.total, 0)
    if (!tot) return []
    // Nov 3 2026: a group with only a few small moves (e.g. Long unwinding / Short covering on a strong-up day) was squeezed into an
    // unreadable sliver. Give every group at least ~9% of the layout so its name and tiles stay visible (tiles inside are drawn larger than
    // strictly proportional for those small groups).
    const floor = tot * 0.09
    const big = squarify(groups.map(g => ({ symbol: g.key, area: Math.max(g.total, floor), col: '', label: g.label, war: false, stealth: false, tip: '' })), 0, 0, W, H)
    return big.map(b => {
      const g = groups.find(x => x.key === b.it.symbol)!
      const pad = 3, head = 16
      const inner = squarify(g.items, b.x + pad, b.y + head + pad, b.w - 2 * pad, b.h - head - 2 * pad)
      return { g, b, inner }
    })
  }, [groups, H])

  if (!layout.length) return <p className="text-xs text-gray-500 py-10 text-center">No signals to draw yet.</p>
  return (
    <div className="w-full overflow-x-auto">
      <div className="relative min-w-[640px]" onMouseLeave={() => setTip(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 'auto' }}>
          {layout.map(({ g, b, inner }) => (
            <g key={g.key}>
              <rect x={b.x + 1} y={b.y + 1} width={Math.max(0, b.w - 2)} height={Math.max(0, b.h - 2)} fill="rgba(99,102,241,0.04)" stroke="rgba(129,140,248,0.22)" rx="5" />
              {b.w > 44 && (() => { const full = `${g.label.toUpperCase()}${mode === 'signal' ? ` · ${g.items.length}` : ''}`; const fit = Math.floor((b.w - 12) / 6.4); return <text x={b.x + 7} y={b.y + 13} fontSize="10" fontWeight="700" fill="#a5b4fc">{full.length > fit ? full.slice(0, Math.max(3, fit - 1)) + '…' : full}</text> })()}
              {inner.map(r => (
                <g key={r.it.symbol} style={{ cursor: 'pointer' }} onClick={() => onClick?.(r.it.symbol)}
                  onMouseMove={e => { const bb = (e.currentTarget.ownerSVGElement?.parentElement as HTMLElement).getBoundingClientRect(); setTip({ x: e.clientX - bb.left, y: e.clientY - bb.top, it: r.it }) }}>
                  <rect x={r.x + 1} y={r.y + 1} width={Math.max(0, r.w - 2)} height={Math.max(0, r.h - 2)} fill={r.it.col} rx="4"
                    stroke={r.it.war ? '#fbbf24' : 'none'} strokeWidth={r.it.war ? 1.8 : 0} />
                  {r.w > 30 && r.h > 24 && (
                    <>
                      <text x={r.x + 5} y={r.y + 13} fontSize="10" fontWeight="700" fill="#fff">{r.it.symbol.length > Math.floor((r.w - 8) / 7.4) ? r.it.symbol.slice(0, Math.max(2, Math.floor((r.w - 8) / 7.4))) : r.it.symbol}</text>
                      <text x={r.x + 5} y={r.y + 24} fontSize="9" fill="rgba(255,255,255,0.8)">{r.it.label}</text>
                    </>
                  )}
                  {r.it.stealth && r.w > 26 && r.h > 18 && <text x={r.x + r.w - 15} y={r.y + 14} fontSize="10">🎯</text>}
                </g>
              ))}
            </g>
          ))}
        </svg>
        {tip && (
          <div className="pointer-events-none absolute z-10 max-w-[240px] rounded-lg border border-gray-700 bg-[#0b0b16]/95 px-3 py-2 text-[11px] text-gray-200 shadow-xl whitespace-pre-line"
            style={{ left: Math.min(tip.x + 14, 640), top: tip.y + 14 }}>
            <p className="font-bold text-white mb-0.5">{tip.it.symbol}</p>{tip.it.tip}
          </div>
        )}
      </div>
    </div>
  )
}

export default function PulseScreens({ stocks, onSymbolClick, sectors }: Props) {
  const [tab, setTab] = useState<'scans' | 'heat'>('scans')
  const [mode, setMode] = useState<'signal' | 'sector'>('signal')
  const [idx, setIdx] = useState<'all' | 'nifty'>('all')
  const [stealth, setStealth] = useState<Set<string>>(new Set())
  useEffect(() => {
    let dead = false
    fetch(`${API}/option-stealth-buildup/saved?window=eod&zone=5`).then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(d => {
        // Nov 2 2026: only Elite strikes with at least Rs 25 lakh (raised to Rs 1 crore on Nov 3 2026) of premium added get the marker (was: any saved hit,
        // which tagged ~160 of 216 stocks and said nothing).
        if (!dead) setStealth(new Set((d?.events || [])
          .filter((e: any) => (e.best_tier || e.tier) === 'ELITE' && (Number(e.new_oi) - Number(e.old_oi)) * Number(e.new_premium) >= 10000000)
          .map((e: any) => e.symbol)))
      })
    return () => { dead = true }
  }, [])
  const eq = useMemo(() => (stocks || []).filter(s => !INDICES.includes(s.symbol)), [stocks])

  // Nov 2 2026: heatmap filters -- show fewer tiles. All are "and" filters; OI and price use the size of the move (+/-).
  const [hSig, setHSig] = useState<'all' | 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING'>('all')
  const [hOi, setHOi] = useState(0)
  const [hPx, setHPx] = useState(0)
  const [hVol, setHVol] = useState(false)
  const [hWar, setHWar] = useState(false)
  const [hSt, setHSt] = useState(false)
  const heatStocks = useMemo(() => eq.filter(s =>
    (hSig === 'all' || s.signal === hSig) &&
    Math.abs(s.oi_chg_pct || 0) >= hOi &&
    Math.abs(s.price_chg_pct || 0) >= hPx &&
    (!hVol || !!s.vol_surge) &&
    (!hWar || ((s.width_pct ?? 1) < 0.3 && !!s.has_oi_signal)) &&
    (!hSt || stealth.has(s.symbol))
  ), [eq, hSig, hOi, hPx, hVol, hWar, hSt, stealth])
  const heatFiltered = hSig !== 'all' || hOi > 0 || hPx > 0 || hVol || hWar || hSt
  const resetHeat = () => { setHSig('all'); setHOi(0); setHPx(0); setHVol(false); setHWar(false); setHSt(false) }
  const chip = (on: boolean) => `text-[11px] px-2.5 py-1 rounded-md border ${on ? 'border-indigo-500 bg-indigo-950/50 text-indigo-200' : 'border-gray-700 text-gray-400 hover:text-white'}`

  // Dec 9 2026: Nifty 50 view. Each member's rough pull on the index = weight x its price move, turned into points with the
  // index's previous close. Approximate: weights are from a monthly list and drift a little each day.
  const niftyStocks = useMemo(() => eq.filter(s => NIFTY50_WEIGHTS[s.symbol] != null && s.price_chg_pct != null), [eq])
  const niftyPull = useMemo(() => {
    const row = (stocks || []).find(s => s.symbol === 'NIFTY')
    const spot = Number(row?.cmp) || 0
    const chg = Number(row?.price_chg_pct) || 0
    const prev = spot && chg > -99 ? spot / (1 + chg / 100) : 0
    const list = niftyStocks.map(s => {
      const pctOfIndex = (NIFTY50_WEIGHTS[s.symbol] * (s.price_chg_pct || 0)) / 100
      return { symbol: s.symbol, move: s.price_chg_pct || 0, pts: prev ? (pctOfIndex / 100) * prev : 0, pctOfIndex }
    })
    const hasPts = prev > 0
    const key = (r: typeof list[number]) => (hasPts ? r.pts : r.pctOfIndex)
    const down = list.filter(r => key(r) < 0).sort((a, b) => key(a) - key(b)).slice(0, 5)
    const up = list.filter(r => key(r) > 0).sort((a, b) => key(b) - key(a)).slice(0, 5)
    return { down, up, hasPts, covered: niftyStocks.length }
  }, [niftyStocks, stocks])

  const top = (arr: any[], key: (s: any) => number, desc: boolean, tone: Row['tone'], fmt: (s: any) => string): Row[] =>
    arr.slice().sort((a, b) => (desc ? key(b) - key(a) : key(a) - key(b))).slice(0, 5).map(s => ({ symbol: s.symbol, v: key(s), txt: fmt(s), tone }))

  const lists = useMemo(() => {
    const px = (s: any) => s.price_chg_pct || 0
    const oi = (s: any) => s.oi_chg_pct || 0
    return [
      { t: 'Price up', h: 'Biggest gainers', rows: top(eq.filter(s => px(s) > 0), px, true, 'up', s => pct(px(s), 1)) },
      { t: 'Price down', h: 'Biggest decliners', rows: top(eq.filter(s => px(s) < 0), px, false, 'down', s => pct(px(s), 1)) },
      { t: 'OI up', h: 'Open interest rising most', rows: top(eq.filter(s => oi(s) > 0), oi, true, 'amber', s => pct(oi(s), 1)) },
      { t: 'OI down', h: 'Open interest falling most', rows: top(eq.filter(s => oi(s) < 0), oi, false, 'amber', s => pct(oi(s), 1)) },
      { t: 'Volume surge', h: 'Volume vs its usual level', rows: top(eq.filter(s => s.vol_surge && (s.vol_ratio || 0) > 0), s => s.vol_ratio || 0, true, 'blue', s => `${(s.vol_ratio || 0).toFixed(1)}×`) },
      { t: 'Long buildup', h: 'OI up, price up', rows: top(eq.filter(s => s.signal === 'LONG_BUILDUP'), oi, true, 'up', s => `OI ${pct(oi(s), 1)}`) },
      { t: 'Short buildup', h: 'OI up, price down', rows: top(eq.filter(s => s.signal === 'SHORT_BUILDUP'), oi, true, 'down', s => `OI ${pct(oi(s), 1)}`) },
      { t: 'Short covering', h: 'OI down, price up', rows: top(eq.filter(s => s.signal === 'SHORT_COVERING'), oi, false, 'cyan', s => `OI ${pct(oi(s), 1)} · ${pct(px(s), 1)}`) },
      { t: 'Long unwinding', h: 'OI down, price down', rows: top(eq.filter(s => s.signal === 'LONG_UNWINDING'), oi, false, 'amber', s => `OI ${pct(oi(s), 1)}`) },
      { t: 'Near 52W high', h: 'Closest to the 52-week high', rows: top(eq.filter(s => s.pct_from_52w_high != null && s.pct_from_52w_high >= -15), s => Math.abs(s.pct_from_52w_high), false, 'violet', s => (s.at_52w_high || Math.abs(s.pct_from_52w_high) < 0.05 ? 'At high' : `${Math.abs(Number(s.pct_from_52w_high)).toFixed(1)}% below`)) },
      { t: 'Narrowest CPR', h: 'Tightest pivot range', rows: top(eq.filter(s => (s.width_pct || 0) > 0), s => s.width_pct, false, 'violet', s => `${Number(s.width_pct).toFixed(2)}% wide`) },
      { t: 'War Zone', h: 'Narrow CPR + OI move: bigger range possible, direction unknown', rows: top(eq.filter(s => (s.width_pct ?? 1) < 0.3 && !!s.has_oi_signal), oi, true, 'amber', s => `OI ${pct(oi(s), 1)}`) },
    ]
  }, [eq])

  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Screens</h2>
        <div className="flex gap-1.5">
          {([['scans', '🔎 Scans'], ['heat', '🟩 Heatmap']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`text-xs px-3 py-1.5 rounded-lg border ${tab === k ? 'border-indigo-500 bg-indigo-950/50 text-indigo-200' : 'border-gray-700 text-gray-400 hover:text-white'}`}>{l}</button>
          ))}
        </div>
      </div>
      {tab === 'scans' ? (
        <>
          <p className="text-[11px] text-gray-500 mb-2">Top 5 in each list, across all F&amp;O stocks. Click any stock to open its dashboard. A very large OI % on a flat price, or on a brand-new contract, is Stealth territory rather than a trend.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {lists.map(l => <ScanList key={l.t} title={l.t} hint={l.h} rows={l.rows} onClick={onSymbolClick} />)}
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-gray-800 bg-gray-900/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            {idx === 'nifty' && <p className="text-[11px] text-gray-500 min-w-0 flex-1">The 50 stocks that make up Nifty. Bigger tile = bigger weight in the index; green = up today, red = down today. Click a stock to open its dashboard.</p>}
            {idx === 'all' && <p className="text-[11px] text-gray-500 min-w-0 flex-1">Every F&amp;O stock as a tile. Colour = what OI and price are doing; stronger colour = bigger price move; bigger tile = bigger move. <span className="text-amber-300">Gold outline</span> = War Zone · 🎯 = Elite Stealth strike today (₹1 crore+ premium added). Hover for a plain reading, click to open.</p>}
            <div className="flex gap-1.5">
              {([['all', `All ${eq.length}`], ['nifty', 'Nifty 50']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setIdx(k)}
                  className={`text-[11px] px-2.5 py-1 rounded-md border ${idx === k ? 'border-cyan-500 bg-cyan-950/50 text-cyan-200' : 'border-gray-700 text-gray-400 hover:text-white'}`}>{l}</button>
              ))}
              {idx === 'all' && <span className="w-px bg-gray-800 mx-1" />}
              {idx === 'all' && ([['signal', 'By signal'], ['sector', 'By sector']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setMode(k)}
                  className={`text-[11px] px-2.5 py-1 rounded-md border ${mode === k ? 'border-indigo-500 bg-indigo-950/50 text-indigo-200' : 'border-gray-700 text-gray-400 hover:text-white'}`}>{l}</button>
              ))}
            </div>
          </div>
          {idx === 'nifty' ? (
            niftyStocks.length === 0
              ? <p className="text-xs text-gray-500 py-10 text-center">Nifty 50 prices are not loaded yet.</p>
              : (
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
                  <Heatmap stocks={niftyStocks} onClick={onSymbolClick} mode="nifty" stealth={stealth} sectors={sectors} />
                  <div className="min-w-0 space-y-3">
                    {([['Pulling Nifty down', niftyPull.down, 'text-rose-300'], ['Lifting Nifty', niftyPull.up, 'text-emerald-300']] as const).map(([t, rows, cls]) => (
                      <div key={t} className="rounded-lg border border-gray-800 p-2.5">
                        <p className="text-xs font-bold text-gray-200 mb-1">{t}</p>
                        {rows.length ? rows.map(r => (
                          <button key={r.symbol} onClick={() => onSymbolClick?.(r.symbol)} className="w-full flex items-center justify-between gap-2 py-1 text-[11px] border-t border-gray-800/70 first:border-0 hover:text-white">
                            <span className="font-bold text-white truncate">{r.symbol}</span>
                            <span className={`whitespace-nowrap ${cls}`}>{pct(r.move, 2)}{niftyPull.hasPts ? ` · ${r.pts > 0 ? '+' : ''}${r.pts.toFixed(0)} pts` : ''}</span>
                          </button>
                        )) : <p className="text-[11px] text-gray-600 py-1">None right now</p>}
                      </div>
                    ))}
                    <p className="text-[10px] text-gray-500">Points are approximate: each stock&apos;s weight in Nifty 50 (list as of {NIFTY50_AS_OF}) times its price move. Educational view of what is moving the index, not a recommendation.</p>
                  </div>
                </div>
              )
          ) : (<>
          <div className="mb-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-gray-500 w-16">Signal</span>
              {([['all', 'All'], ['LONG_BUILDUP', 'Long buildup'], ['SHORT_BUILDUP', 'Short buildup'], ['SHORT_COVERING', 'Short covering'], ['LONG_UNWINDING', 'Long unwinding']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setHSig(k)} className={chip(hSig === k)}>{l}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-gray-500 w-16">OI move</span>
              {[0, 2, 5, 10].map(v => <button key={v} onClick={() => setHOi(v)} className={chip(hOi === v)}>{v === 0 ? 'Any' : `±${v}%+`}</button>)}
              <span className="text-[11px] text-gray-500 w-16 ml-3">Price move</span>
              {[0, 1, 2, 3].map(v => <button key={v} onClick={() => setHPx(v)} className={chip(hPx === v)}>{v === 0 ? 'Any' : `±${v}%+`}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-gray-500 w-16">Only</span>
              <button onClick={() => setHVol(v => !v)} className={chip(hVol)}>Volume surge</button>
              <button onClick={() => setHWar(v => !v)} className={chip(hWar)}>⚡ War Zone</button>
              <button onClick={() => setHSt(v => !v)} className={chip(hSt)}>🎯 Elite Stealth</button>
              <span className="text-[11px] text-gray-500 ml-2">Showing {heatStocks.length} of {eq.length} stocks</span>
              {heatFiltered && <button onClick={resetHeat} className="text-[11px] text-indigo-300 hover:text-indigo-200 ml-1">Reset</button>}
            </div>
          </div>
          {heatStocks.length === 0
            ? <p className="text-xs text-gray-500 py-10 text-center">No stocks match these filters. Try loosening one.</p>
            : <Heatmap stocks={heatStocks} onClick={onSymbolClick} mode={mode} stealth={stealth} sectors={sectors} />}
          </>)}
        </div>
      )}
    </div>
  )
}
