'use client'
// Dec 22 2026 TRIAL page (not linked anywhere): how a few well-known price rules behaved
// in the past. The user picks the rule. No GreekNova signals, no ranking, no stock picks.
import { useEffect, useState } from 'react'
import Navbar from '@/components/Navbar'

const API = 'https://api.greeknova.com'
type Rule = { id: string; name: string; dir: number; group: string }
type Res = { n: number; per_month?: number; pos?: number; base_pos?: number; avg?: number; base_avg?: number; median?: number; worst_typ?: number | null; bad_run?: number; verdict: 'better' | 'worse' | 'same' | 'few' }
type Data = {
  error?: string; symbol: string; rules: Rule[]; horizons: number[]; symbols: string[]; from: string; to: string
  sessions: number; stocks: number; full_history: number; results: Record<string, Record<string, Res>>
  events?: Record<string, Record<string, { d: string; m: number; from: number; to: number; end: string }[]>>
}
const pct = (v?: number | null) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`)
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const short = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
const tday = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })
const inr = (v: number) => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const GROUPS: { label: string; items: [string, string][] }[] = [
  { label: 'Goes above the previous high', items: [['pdh', 'Day high (PDH)'], ['pwh', 'Week high (PWH)'], ['pmh', 'Month high (PMH)']] },
  { label: 'Goes below the previous low', items: [['pdl', 'Day low (PDL)'], ['pwl', 'Week low (PWL)'], ['pml', 'Month low (PML)']] },
  { label: 'Indicators', items: [['rsi60', 'RSI above 60'], ['rsi40', 'RSI below 40'], ['adx_up', 'ADX above 25, buyers stronger'], ['adx_dn', 'ADX above 25, sellers stronger']] },
]
const often = (m?: number) => {
  if (!m) return '–'
  if (m >= 1.5) return `About ${Math.round(m)} times a month`
  if (m >= 0.75) return 'About once a month'
  return `About once in ${Math.round(1 / m)} months`
}
const DEF: Record<string, string> = {
  level: 'Counted from the moment price crosses the level, with a small slip added because nobody gets the exact price. Week and month levels count once, on the first day that week or month they are crossed.',
  rsi: 'RSI 14 on daily candles. It is known only after the close, so we count from the next morning’s open.',
  adx: 'ADX 14 on daily candles. It is known only after the close, so we count from the next morning’s open.',
}

function Card({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-gray-800 p-3">
      <div className="text-xs text-gray-400">{label}</div>
      <div className="text-lg font-semibold tabular-nums mt-0.5">{value}</div>
      {note && <div className="text-xs text-gray-500 mt-0.5">{note}</div>}
    </div>
  )
}

export default function MethodStudy() {
  const [sym, setSym] = useState('ALL')
  const [rule, setRule] = useState('pdh')
  const [h, setH] = useState(5)
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    fetch(`${API}/method-study?symbol=${encodeURIComponent(sym)}`).then(r => r.json())
      .then((j: Data) => { if (!live) return; if (j.error || !j.results) setErr(j.error || 'Could not load the study right now'); else { setErr(''); setData(j) } })
      .catch(() => { if (live) setErr('Could not load the study right now') })
    return () => { live = false }
  }, [sym])

  const loading = !err && data?.symbol !== sym
  const r = data?.rules.find(x => x.id === rule)
  const v = data?.results[rule]?.[String(h)]
  const ev = data?.events?.[rule]?.[String(h)]
  const who = data?.symbol === 'ALL' ? 'these stocks' : data?.symbol
  const way = r?.dir === -1 ? 'down' : 'up'
  const held = h === 1 ? 'by the same day’s close' : `by the close of day ${h}`
  const start = r?.group === 'level' ? 'Broke on' : 'Started on'
  const verdict = !v ? '' : v.verdict === 'few'
    ? `Too few cases (${v.n}) to say anything reliable. Treat these numbers as a rough look only.`
    : v.verdict === 'same' ? `No clear difference from any ordinary day in ${who}.`
      : v.verdict === 'better' ? `The move ${way} was clearly bigger than on an ordinary day in ${who}, in this period.`
        : `This did clearly worse than an ordinary day in ${who}, in this period.`
  const chip = (on: boolean) => `px-3 py-2 rounded-lg border text-sm ${on ? 'border-white/40 bg-white/10 text-white' : 'border-gray-800 text-gray-400'}`

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <Navbar />
      <div className="max-w-3xl mx-auto px-4 py-5">
        <h1 className="text-lg font-semibold">Study a Method <span className="text-xs text-amber-400 font-normal ml-2">TRIAL</span></h1>
        <p className="text-sm text-gray-400 mb-5">Pick a well-known price rule and see how it behaved in the past, so you can judge whether it suits your style. For learning only, not a recommendation.</p>

        {err && <p className="text-sm text-red-400 mb-4">{err}</p>}
        {!data && !err && <p className="text-sm text-gray-400">Loading… the first visit of the day can take up to 30 seconds.</p>}

        {data && r && v && (
          <>
            <div className="text-sm font-medium mb-2">1. Pick a rule</div>
            {GROUPS.map(g => (
              <div key={g.label} className="mb-3">
                <div className="text-xs text-gray-400 mb-1.5">{g.label}</div>
                <div className="flex flex-wrap gap-2">
                  {g.items.filter(([id]) => data.results[id]).map(([id, l]) => <button key={id} aria-pressed={rule === id} onClick={() => setRule(id)} className={chip(rule === id)}>{l}</button>)}
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-x-6 gap-y-4 mb-5 mt-4">
              <label className="block">
                <span className="block text-sm font-medium mb-2">2. Pick a stock</span>
                <select value={sym} onChange={e => { setErr(''); setSym(e.target.value) }} className="bg-gray-900 border border-gray-800 rounded-lg px-3 py-2 text-sm">
                  <option value="ALL">All F&amp;O stocks</option>
                  {data.symbols.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <div>
                <div className="text-sm font-medium mb-2">3. When it happens, check the price at</div>
                <div className="flex flex-wrap gap-2">
                  {data.horizons.map(x => <button key={x} aria-pressed={h === x} onClick={() => setH(x)} className={chip(h === x)}>{x === 1 ? 'Same day’s close' : `Day ${x} close`}</button>)}
                </div>
              </div>
            </div>

            <div className={loading ? 'opacity-40' : ''} aria-busy={loading}>
              <div className="rounded-xl border border-gray-700 bg-white/5 p-4 mb-3">
                <div className="text-xs text-gray-400 mb-1">{r.name} · {data.symbol === 'ALL' ? 'All F&O stocks' : data.symbol} · {held}</div>
                <p className="text-base">{verdict}</p>
              </div>
              {v.n > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                  <Card label={data.symbol === 'ALL' ? 'How often, in one stock' : 'How often'} value={often(v.per_month)} note={`${v.n.toLocaleString('en-IN')} past cases`} />
                  <Card label={`Price was ${way} ${held}`} value={`${v.pos}% of the time`} note={`Any ordinary day: ${v.base_pos}%`} />
                  <Card label={`Average move, counted ${way === 'up' ? 'upward' : 'downward'}`} value={pct(v.avg)} note={`Any ordinary day: ${pct(v.base_avg)}. A minus means it went the other way.`} />
                  {v.worst_typ != null && <Card label="Usual move against the rule along the way" value={pct(v.worst_typ)} note="Half the cases were worse than this" />}
                  <Card label={data.symbol === 'ALL' ? 'Longest run of misses, typical stock' : 'Longest run of misses'} value={`${v.bad_run} in a row`} note="Times it did not go the rule’s way, back to back" />
                </div>
              )}
              {data.symbol === 'ALL' && <p className="text-sm text-gray-400 mb-4">Pick a single stock above to see each past case with its dates and prices.</p>}
              {ev && ev.length > 0 && (
                <div className="rounded-xl border border-gray-800 p-3 sm:p-4 mb-4">
                  <div className="text-sm font-medium">{ev.length === v.n ? `All ${v.n} times` : `The last ${ev.length} times`} this happened in {data.symbol}</div>
                  <p className="text-xs text-gray-400 mt-1 mb-3">
                    It happens only on some days, so the dates have gaps. Example: on {short(ev[0].d)} the count started at {inr(ev[0].from)}. {h === 1 ? 'The same day' : `On day ${h} (${short(ev[0].end)})`} it closed at {inr(ev[0].to)}, so the {way === 'up' ? 'rise' : 'fall'} counted is {pct(ev[0].m)}.{r.dir === -1 && ' For a low break, plus means price fell.'}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm tabular-nums">
                      <thead><tr className="text-xs text-gray-400 text-right">
                        <th className="text-left font-normal pb-2 pr-1 sm:pr-3">{start}</th><th className="font-normal pb-2 px-1 sm:px-2">From</th>
                        <th className="font-normal pb-2 px-1 sm:px-2">{h === 1 ? 'Close that day' : `Close on day ${h}`}</th><th className="font-normal pb-2 pl-1 sm:pl-2">Move</th>
                      </tr></thead>
                      <tbody>{ev.map(e => (
                        <tr key={e.d} className="border-t border-gray-800/70 text-right">
                          <td className="text-left py-2 pr-1 sm:pr-3 whitespace-nowrap">{tday(e.d)}</td><td className="py-2 px-1 sm:px-2 text-gray-300">{inr(e.from)}</td>
                          <td className="py-2 px-1 sm:px-2 text-gray-300">{inr(e.to)}{h > 1 && <span className="block text-xs text-gray-500">{short(e.end)}</span>}</td>
                          <td className={`py-2 pl-1 sm:pl-2 ${e.m > 0 ? 'text-emerald-400' : 'text-red-400'}`}>{pct(e.m)}</td>
                        </tr>))}</tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="text-xs text-gray-500 space-y-1.5">
              <p>{DEF[r.group]}</p>
              <p>Daily prices from {day(data.from)} to {day(data.to)}. {data.symbol === 'ALL' && data.full_history < data.stocks && `${data.stocks} stocks; ${data.stocks - data.full_history} of them have a shorter history. `}This covers one stretch of the market only; other conditions can behave very differently.</p>
              <p>These are moves in the stock price, not in option premiums, and brokerage and taxes are not deducted. Only stocks in F&amp;O today are included. Past behaviour does not tell you what happens next.</p>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
