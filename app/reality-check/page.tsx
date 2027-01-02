'use client'
// Jan 1 2027 PREVIEW (not linked anywhere, owner only on the server): what an option needs, what waiting can cost,
// and what the stored data shows. Arithmetic and facts only. Not a recommendation.
import { useCallback, useEffect, useState } from 'react'
import Navbar from '@/components/Navbar'

const API = 'https://api.greeknova.com'

type Leg = { oi_change: number; oi_pct?: number; from: number; to: number; tag: string | null }
type Card = {
  error?: string; symbol: string; strike: number; option_type: 'CE' | 'PE'; expiry: string; as_of: string; spot: number; premium: number; days_left: number; strikes: number[]
  cost?: { wait_days: number; need_points: number | null; need_pct: number | null; still_1d: number; still_wait: number; against_1pct: number; iv: number; iv_usual: number | null; iv_to_usual: number | null }
  normal_range?: number; normal_range_pct?: number; thin: boolean
  facts: { day?: Leg; hour?: Leg; futures?: { oi_pct: number; price_pct: number } }
  levels?: { since: string | null; rows: Level[]; beyond: number } | null
  view?: View; writer?: Writer; index?: boolean; hedge?: Hedge | null; past?: Past
  signals: { direction: string; event: string; timeframe: string; time: string; price: number | null; cases: number | null }[]
}
type Level = { name: string; level: number; crossed_at: string | null; beyond: boolean; points: number }
type Writer = {
  room_points: number; room_pct: number; room_days: number | null; results: string | null; wait_days?: number; still_1d?: number; still_wait?: number
  normal_day_against?: number; worst_day_pct?: number; worst_day_against?: number; priced_move?: number; actual_move?: number; reach?: { hit: number; of: number; days: number }
}
type Hedge = { strike: number; premium: number; net: number; max_loss: number; lot: number; rows: { key: string; points?: number; days?: number; pct?: number; from?: string; to?: string; naked: number; hedged: number }[] }
type Past = { from: string; to: string; day: { n: number; won: number; avg: number; worst: number }; weeks?: { n: number; naked: { avg: number; worst: number }; hedged: { avg: number; worst: number }; helped: number } }
type View = 'buyer' | 'writer'
const INDEX_NAMES = ['NIFTY', 'BANKNIFTY']
type Names = { date: string | null; names: { symbol: string; direction: string; time: string }[] }

const n0 = (x: number) => Math.round(x).toLocaleString('en-IN')
const pts = (x: number) => (Math.abs(x) < 10 ? x.toFixed(1) : n0(x))
const rs = (x: number) => x.toFixed(x < 1000 ? 2 : 0)
const sg = (x: number, d = 1) => `${x > 0 ? '+' : ''}${x.toFixed(d)}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })

function Row({ l, r, sub, red, green }: { l: string; r: string; sub?: string; red?: boolean; green?: boolean }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-gray-400">{l}{sub && <span className="block text-xs text-gray-500">{sub}</span>}</span>
      <span className={`text-right font-medium whitespace-nowrap ${red ? 'text-red-400' : green ? 'text-emerald-400' : 'text-gray-100'}`}>{r}</span>
    </div>
  )
}

// One lot of the sold index option, alone and with a further option bought against it.
function HedgePart({ c, h }: { c: Card; h: Hedge }) {
  const call = c.option_type === 'CE', inr = (x: number) => `${x < 0 ? '−' : '+'}₹${n0(Math.abs(x) * h.lot)}`, tone = (x: number) => (x < 0 ? 'text-red-400' : 'text-emerald-400')
  const dd = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
  const label = (r: Hedge['rows'][number]): [string, string] => r.key === 'still' ? ['Index stands still, 1 day', '']
    : r.key === 'normal_day' ? ['One normal day against', `${call ? 'Rises' : 'Falls'} ${n0(r.points!)} points`]
    : [`Worst ${r.days === 1 ? 'day' : `${r.days} trading days`} of the past year`, `${sg(r.pct!)}%, ${dd(r.from!)} to ${dd(r.to!)}`]
  return (
    <div className="border-t border-gray-800 mt-4 pt-3">
      <p className="text-sm font-medium">Naked or hedged, one lot ({h.lot})</p>
      <p className="text-xs text-gray-500 mb-2">Hedged means the {h.strike} {c.option_type} is also bought, at ₹{rs(h.premium)}.</p>
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-gray-500"><th className="text-left font-normal pb-1"><span className="sr-only">Case</span></th><th className="text-right font-normal pb-1">Naked</th><th className="text-right font-normal pb-1 pl-3">Hedged</th></tr></thead>
        <tbody>
          <tr><td className="py-1.5 text-gray-400">Premium received</td><td className="text-right font-medium whitespace-nowrap">₹{n0(c.premium * h.lot)}</td><td className="text-right font-medium whitespace-nowrap pl-3">₹{n0(h.net * h.lot)}</td></tr>
          {h.rows.map(r => { const [l, sub] = label(r); return (
            <tr key={r.key} className="align-top"><td className="py-1.5 text-gray-400">{l}{sub && <span className="block text-xs text-gray-500">{sub}</span>}</td>
              <td className={`py-1.5 pl-3 text-right font-medium whitespace-nowrap ${tone(r.naked)}`}>{inr(r.naked)}</td><td className={`py-1.5 text-right font-medium whitespace-nowrap pl-3 ${tone(r.hedged)}`}>{inr(r.hedged)}</td></tr>) })}
          <tr><td className="py-1.5 text-gray-400">Most it can lose</td><td className="text-right font-medium text-red-400">{call ? 'No limit' : 'Very large'}</td><td className="text-right font-medium whitespace-nowrap text-red-400 pl-3">−₹{n0(h.max_loss * h.lot)}</td></tr>
        </tbody>
      </table>
      <p className="text-xs text-gray-500 mt-1">Before brokerage and taxes. The worst-case row is at expiry. The one-day rows assume IV stays the same; in a fast move it usually rises, which hurts more.</p>
    </div>
  )
}

function PastPart({ name, p }: { name: string; p: Past }) {
  const dd = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
  const w = p.weeks, pc = (x: number) => `${sg(x, 2).replace(/0$/, '')}%`
  return (
    <div className="border-t border-gray-800 mt-4 pt-3">
      <p className="text-sm font-medium">What the past showed</p>
      <p className="text-xs text-gray-500 mb-1">{name}, {dd(p.from)} to {dd(p.to)}. At-the-money call and put sold together, after costs, as % of the index.</p>
      {w && <>
        <Row l={`Held to weekly expiry, naked`} sub={`${w.n} weeks. Worst week ${pc(w.naked.worst)}`} r={`${pc(w.naked.avg)} average`} />
        <Row l={`Held to weekly expiry, hedged`} sub={`Bought legs about 2.5% away. Worst week ${pc(w.hedged.worst)}`} r={`${pc(w.hedged.avg)} average`} />
      </>}
      <Row l="Open to 3:15 pm, same day" sub={`${p.day.n} days, ${p.day.won}% ended in profit. Worst day ${pc(p.day.worst)}`} r={`${pc(p.day.avg)} average`} />
      <p className="text-xs text-amber-300 mt-1">{w ? `The hedge helped in only ${w.helped} of ${w.n} weeks, but those weeks covered its cost in all the others.` : 'Most days ended in profit, but a few big days took it back.'}</p>
      <p className="text-xs text-gray-500 mt-1">Seven months with one big rally: a guide, not proof.</p>
    </div>
  )
}

// A page opened from a link can ask a moment before the sign-in is ready (two tabs open): try again twice.
async function getWithRetry(url: string): Promise<Response> {
  let r = await fetch(url)
  for (let i = 0; i < 2 && r.status === 401; i++) { await new Promise(f => setTimeout(f, 2000)); r = await fetch(url) }
  return r
}

// The same option for someone who sold it.
function WriterPart({ c, w }: { c: Card; w: Writer }) {
  const it = c.index ? 'index' : 'stock', It = c.index ? 'Index' : 'Stock'
  const call = c.option_type === 'CE', pc = (x: number) => `${sg(x)} (${sg(x / c.premium * 100, 0)}%)`
  const ratio = w.priced_move && w.actual_move ? w.priced_move / w.actual_move : null
  const rich = ratio == null ? '' : ratio >= 1.15 ? 'Rich' : ratio <= 0.9 ? 'Low' : 'Normal'
  const days = w.normal_day_against && w.still_1d && w.still_1d > 0 ? -w.normal_day_against / w.still_1d : null
  return (
    <>
      <div className="mt-4 rounded-lg bg-white/5 p-3">
        <p className="text-xs text-gray-400">Room before the {it} reaches the strike</p>
        {w.room_points > 0
          ? <p className="text-2xl font-semibold mt-0.5">{pts(w.room_points)} points <span className="text-sm font-normal text-gray-400">({w.room_pct.toFixed(1)}%)</span></p>
          : <p className="text-base font-semibold mt-0.5">None: already past it by {pts(-w.room_points)} points</p>}
        {w.room_points > 0 && w.room_days != null && c.normal_range != null && <p className="text-xs text-gray-400 mt-1">{w.room_days < 1 ? 'Less than one normal day' : `About ${w.room_days.toFixed(1)} normal days`}. The {it} usually covers {pts(c.normal_range)} points between its high and low in a day.</p>}
        {w.reach && <p className="text-xs text-gray-400 mt-1">Over the past year, it {call ? 'rose' : 'fell'} this far at some point within {w.reach.days} trading days <span className="text-gray-100 font-medium">{Math.round(w.reach.hit / w.reach.of * 100)}% of the time</span>.</p>}
      </div>
      {w.still_1d != null && !(c.index && c.hedge) && (
        <>
          <p className="text-sm font-medium mt-4 mb-1">For someone who sold at ₹{rs(c.premium)}</p>
          <Row l={`${It} stands still, 1 day`} r={sg(w.still_1d)} green />
          {(w.wait_days || 0) > 1 && <Row l={`${It} stands still, ${w.wait_days} days`} sub="Weekends count" r={pc(w.still_wait!)} green />}
          {w.normal_day_against != null && <Row l="One normal day against" sub={`${It} ${call ? 'rises' : 'falls'} ${pts(c.normal_range!)} points`} r={pc(w.normal_day_against)} red />}
          {w.worst_day_against != null && <Row l="Worst day of the past year" sub={`${It} moves ${sg(w.worst_day_pct!)}%`} r={pc(w.worst_day_against)} red />}
          {days != null && days >= 1 && <p className="text-xs text-amber-300 mt-1">One normal day against takes away what about {n0(days)} quiet day{Math.round(days) === 1 ? '' : 's'} would earn.</p>}
        </>
      )}
      {c.index && c.hedge && <HedgePart c={c} h={c.hedge} />}
      {c.index && c.hedge && days != null && days >= 1 && <p className="text-xs text-amber-300 mt-1">Naked, one normal day against takes away what about {n0(days)} quiet day{Math.round(days) === 1 ? '' : 's'} would earn.</p>}
      {c.index && !c.hedge && <p className="text-xs text-gray-500 mt-3">No further strike is stored to compare a hedge with this one.</p>}
      {c.index && c.past && <PastPart name={c.symbol === 'NIFTY' ? 'Nifty' : 'Bank Nifty'} p={c.past} />}
      <div className="border-t border-gray-800 mt-4 pt-3">
        <p className="text-sm font-medium mb-1">Is the premium rich?</p>
        {ratio != null && <Row l={`Premium for this ${it}`} sub={`Priced for ${pts(w.priced_move!)} points a day. It has moved ${pts(w.actual_move!)} a day lately.`} r={rich} />}
        {!c.index && <Row l="Results before expiry" r={w.results ? day(w.results) : 'None listed yet'} red={!!w.results} />}
        {w.results && <p className="text-xs text-gray-500 mt-1">A premium can look rich because of a result. The stock can jump past the strike overnight.</p>}
      </div>
    </>
  )
}

export default function RealityCheck() {
  const [names, setNames] = useState<Names | null>(null)
  const [syms, setSyms] = useState<string[]>([])
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState<{ symbol: string; type: 'CE' | 'PE'; strike: number | null } | null>(null)
  const [view, setView] = useState<View>('buyer')
  const [c, setC] = useState<Card | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const open = useCallback((symbol: string, type: 'CE' | 'PE' = 'CE', strike: number | null = null) => {
    const s = symbol.trim().toUpperCase()
    if (!s) return
    setTyped(s); setQ({ symbol: s, type, strike })
  }, [])

  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    const s = p.get('symbol'), k = Number(p.get('strike'))
    if (p.get('view') === 'writer') setView('writer')
    if (s) open(s, p.get('type') === 'PE' ? 'PE' : 'CE', k > 0 ? k : null)
    fetch(`${API}/reality-check`).then(r => r.json()).then(j => { if (Array.isArray(j?.names)) setNames(j) }).catch(() => {})
    fetch(`${API}/price-alerts/symbols`).then(r => r.json()).then(j => { if (Array.isArray(j?.symbols)) setSyms(j.symbols) }).catch(() => {})
  }, [open])

  useEffect(() => {
    if (!q) return
    let live = true
    setBusy(true); setErr('')
    getWithRetry(`${API}/reality-check/${encodeURIComponent(q.symbol)}?type=${q.type}${q.strike ? `&strike=${q.strike}` : ''}${view === 'writer' ? '&view=writer' : ''}`)
      .then(r => r.json())
      .then((j: Card) => { if (!live) return; if (j?.error || !j?.symbol) { setC(null); setErr(j?.error || 'Could not load this stock.') } else setC(j) })
      .catch(() => { if (live) { setC(null); setErr('Could not reach the server. Try again.') } })
      .finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [q, view])

  const call = c?.option_type === 'CE'
  const wr = c?.view === 'writer' ? c.writer : undefined
  const up = call !== !!wr   // which way helps this view: a sold call is helped by a fall
  const k = wr ? undefined : c?.cost
  const ivHigh = !!(k?.iv_usual && k.iv > k.iv_usual * 1.1)
  const chip = (on: boolean) => `px-3 py-1.5 rounded-lg border text-xs ${on ? 'border-white/40 bg-white/10 text-white' : 'border-gray-800 text-gray-400'}`

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <Navbar />
      <div className="max-w-xl mx-auto px-4 py-5">
        <h1 className="text-lg font-semibold">Reality check <span className="text-xs text-amber-400 font-normal ml-2">PREVIEW</span></h1>
        <p className="text-xs text-gray-500 mb-4">A signal says something may be happening. This shows what the option needs, and what can go wrong.</p>
        <div className="flex gap-2 mb-3" role="group" aria-label="View">
          {(['buyer', 'writer'] as const).map(v => (
            <button key={v} aria-pressed={view === v} onClick={() => { if (v !== view) { setView(v); if (v === 'buyer' && q && INDEX_NAMES.includes(q.symbol)) { setQ(null); setC(null); setErr(''); setTyped('') } else if (q) setQ({ ...q, strike: null }) } }}
              className={`flex-1 py-2 rounded-lg border text-sm ${view === v ? 'border-white/40 bg-white/10 text-white' : 'border-gray-800 text-gray-400'}`}>{v === 'buyer' ? 'Option buyer' : 'Option writer'}</button>
          ))}
        </div>

        <form onSubmit={e => { e.preventDefault(); open(typed, q?.type || 'CE') }} className="flex gap-2 mb-3">
          <input list="rc-symbols" value={typed} onChange={e => setTyped(e.target.value.toUpperCase())} placeholder={view === 'writer' ? 'NIFTY, BANKNIFTY or a stock' : 'Stock, e.g. M&M'} aria-label="Stock"
            className="flex-1 min-w-0 bg-gray-900 border border-gray-800 rounded-lg px-3 py-2 text-sm" />
          <datalist id="rc-symbols">{[...(view === 'writer' ? INDEX_NAMES : []), ...syms.filter(x => !INDEX_NAMES.includes(x))].map(s => <option key={s} value={s} />)}</datalist>
          <button type="submit" className="px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-sm">Check</button>
        </form>
        {view === 'writer' && <div className="flex gap-2 mb-4">{INDEX_NAMES.map(x => <button key={x} onClick={() => open(x)} className={chip(q?.symbol === x)}>{x === 'NIFTY' ? 'Nifty' : 'Bank Nifty'}</button>)}</div>}
        {!!names?.names.length && (
          <div className="mb-5">
            <p className="text-xs text-gray-500 mb-2">On Wolves (ADX) and Strike Stealth, {names.date ? day(names.date) : ''}</p>
            <div className="flex flex-wrap gap-2">
              {names.names.slice(0, 16).map(x => (
                <button key={x.symbol} onClick={() => open(x.symbol, (x.direction === 'Bearish') !== (view === 'writer') ? 'PE' : 'CE')} className={chip(q?.symbol === x.symbol)}>
                  <span className={x.direction === 'Bearish' ? 'text-red-400' : 'text-emerald-400'}>{x.direction === 'Bearish' ? '▼' : '▲'}</span> {x.symbol}
                </button>
              ))}
            </div>
          </div>
        )}

        {err && <p className="text-sm text-gray-400 py-4">{err}</p>}
        {!c && busy && <p className="text-sm text-gray-500 py-4">Loading…</p>}

        {c && (
          <div className={`rounded-xl border border-gray-800 bg-gray-900/60 p-4 ${busy ? 'opacity-60' : ''}`}>
            <div className="flex justify-between gap-3 items-start">
              <div>
                <p className="text-base font-semibold">{c.symbol} {c.strike} {c.option_type}</p>
                <p className="text-xs text-gray-500">{day(c.expiry)} expiry · {c.index ? 'index' : 'stock'} {rs(c.spot)} · {day(c.as_of)}, {clock(c.as_of)}</p>
              </div>
              <div className="text-right"><p className="text-base font-semibold">₹{rs(c.premium)}</p><p className="text-xs text-gray-500">premium</p></div>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {(['CE', 'PE'] as const).map(t => <button key={t} onClick={() => open(c.symbol, t)} className={chip(c.option_type === t)}>{t === 'CE' ? 'Call' : 'Put'}</button>)}
              <select aria-label="Strike" value={c.strike} onChange={e => open(c.symbol, c.option_type, Number(e.target.value))} className="bg-gray-950 border border-gray-800 rounded-lg px-2 py-1.5 text-xs">
                {(c.strikes.includes(c.strike) ? c.strikes : [...c.strikes, c.strike].sort((a, b) => a - b)).map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {c.thin && <p className="mt-3 text-xs text-amber-300 bg-amber-500/10 rounded-lg px-3 py-2">Thinly traded: the last price may be old, so read these numbers with care.</p>}

            {wr ? <WriterPart c={c} w={wr} /> : k ? (
              <>
                <div className="mt-4 rounded-lg bg-white/5 p-3">
                  <p className="text-xs text-gray-400">{call ? 'Rise' : 'Fall'} needed in {k.wait_days} day{k.wait_days > 1 ? 's' : ''}, just to hold the premium</p>
                  {k.need_points == null
                    ? <p className="text-sm mt-1">More than any normal move.</p>
                    : <p className="text-2xl font-semibold mt-0.5">{k.need_points < 0.05 ? 'None' : `${pts(k.need_points)} points`} {k.need_points >= 0.05 && <span className="text-sm font-normal text-gray-400">({k.need_pct!.toFixed(1)}%)</span>}</p>}
                  {c.normal_range != null && <p className="text-xs text-gray-400 mt-1">This stock usually covers {pts(c.normal_range)} points between its high and low in a day.</p>}
                </div>
                <p className="text-sm font-medium mt-4 mb-1">What can happen to the ₹{rs(c.premium)}</p>
                <Row l="Stock stands still, 1 day" r={sg(k.still_1d)} red />
                {k.wait_days > 1 && <Row l={`Stock stands still, ${k.wait_days} days`} sub="Weekends count" r={`${sg(k.still_wait)} (${sg(k.still_wait / c.premium * 100, 0)}%)`} red />}
                <Row l={`Stock ${call ? 'falls' : 'rises'} 1%`} r={`${sg(k.against_1pct)} (${sg(k.against_1pct / c.premium * 100, 0)}%)`} red />
                {ivHigh && k.iv_to_usual != null && <Row l="IV returns to its usual level" sub={`Now ${n0(k.iv)}%, usually ${n0(k.iv_usual!)}%`} r={`${sg(k.iv_to_usual)} (${sg(k.iv_to_usual / c.premium * 100, 0)}%)`} red />}
                {!ivHigh && k.iv_usual != null && <p className="text-xs text-gray-500 mt-1">IV is {n0(k.iv)}%, {k.iv < k.iv_usual * 0.9 ? 'below' : 'close to'} its usual {n0(k.iv_usual)}%.</p>}
              </>
            ) : <p className="text-sm text-gray-400 mt-4">This option&apos;s last price does not fit the stock&apos;s price, so the cost of waiting cannot be worked out.</p>}

            {!!c.levels?.rows.length && (
              <div className="border-t border-gray-800 mt-4 pt-3">
                <p className="text-sm font-medium mb-1">{wr ? `Has price moved the writer's way?` : `Has price crossed a ${up ? 'high' : 'low'}?`}</p>
                <p className={`text-xs mb-1 ${c.levels.beyond ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {c.levels.beyond === 0 ? `In between: not ${up ? 'above' : 'below'} any of these levels.` : `${up ? 'Above' : 'Below'} ${c.levels.beyond} of ${c.levels.rows.length} levels.`}
                  {c.levels.since && <span className="text-gray-500"> Hour and day {up ? 'high' : 'low'} are from before the {c.levels.since} signal.</span>}
                </p>
                {c.levels.rows.map(x => (
                  <div key={x.name} className="flex justify-between gap-4 py-1.5 text-sm">
                    <span className="text-gray-400">{x.name} <span className="text-gray-500">{rs(x.level)}</span></span>
                    <span className={`text-right font-medium ${x.beyond ? 'text-emerald-400' : 'text-gray-100'}`}>
                      {x.beyond ? `✓ ${up ? 'Above' : 'Below'}${x.crossed_at ? `, crossed ${x.crossed_at}` : ''}` : x.points < 0.05 ? 'At the level' : `${pts(x.points)} points away`}
                      {!x.beyond && x.crossed_at && <span className="block text-xs font-normal text-amber-300">crossed {x.crossed_at}, back inside</span>}
                    </span>
                  </div>
                ))}
                {call && !wr && <p className="text-xs text-gray-500 mt-1">In 552 past bullish ADX signals, about half never crossed the day&apos;s high afterwards. Two in three of those ended the day lower.</p>}
              </div>
            )}

            {(c.facts.day || c.facts.hour || c.facts.futures) && (
              <div className="border-t border-gray-800 mt-4 pt-3">
                <p className="text-sm font-medium mb-1">What the data shows</p>
                {c.facts.day && <Row l="This strike, today" sub={`OI ${sg(c.facts.day.oi_change / 1e5, 2)} lakh · premium ${rs(c.facts.day.from)} to ${rs(c.facts.day.to)}`} r={c.facts.day.tag || 'Unclear'} />}
                {c.facts.hour && <Row l="This strike, last hour" sub={`OI ${sg(c.facts.hour.oi_change / 1e5, 2)} lakh · premium ${rs(c.facts.hour.from)} to ${rs(c.facts.hour.to)}`} r={c.facts.hour.tag || 'Unclear'} />}
                {c.facts.futures && <Row l="Futures, today" r={`OI ${sg(c.facts.futures.oi_pct)}%, price ${sg(c.facts.futures.price_pct)}%`} />}
              </div>
            )}

            {!!c.signals.length && (
              <div className="border-t border-gray-800 mt-4 pt-3">
                <p className="text-sm font-medium mb-1">Wolves signals today, and their past</p>
                {c.signals.slice(0, 5).map((s, i) => (
                  <Row key={i} l={`${s.timeframe} ${s.event}`} sub={`${s.direction}, ${s.time}${s.price ? ` at ${rs(s.price)}` : ''}`} r={s.cases ? `${n0(s.cases)} past cases` : 'Too few cases'} />
                ))}
                {c.signals.some(s => s.cases) && <p className="text-xs text-gray-500 mt-1">On average, the next day was about the same as for any other F&amp;O stock. A signal tells you where to look, not what will happen.</p>}
              </div>
            )}
            <p className="text-xs text-gray-500 border-t border-gray-800 mt-4 pt-3">{wr && 'A sold option can lose far more than the premium received. '}Estimates from the latest stored prices, not a forecast. For education only. Not a recommendation.</p>
          </div>
        )}
      </div>
    </div>
  )
}
