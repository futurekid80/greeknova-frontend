'use client'
// Dec 10 2026 TRIAL page (not linked anywhere): index ratio view, e.g. Bank Nifty / Nifty.
// Descriptive only: who is leading or lagging. Not a trade signal.
import { useEffect, useMemo, useState } from 'react'
import Navbar from '@/components/Navbar'

const API = 'https://api.greeknova.com'
const IDX: Record<string, string> = { NIFTY: 'Nifty', BANKNIFTY: 'Bank Nifty', FINNIFTY: 'Fin Nifty', MIDCPNIFTY: 'Midcap Select' }
const PAIRS: [string, string][] = [['BANKNIFTY', 'NIFTY'], ['FINNIFTY', 'NIFTY'], ['MIDCPNIFTY', 'NIFTY'], ['BANKNIFTY', 'FINNIFTY']]
const RANGES = [{ l: '1M', d: 22 }, { l: '3M', d: 66 }, { l: '6M', d: 132 }, { l: '1Y', d: 250 }]

type Daily = { d: string; a: number; b: number; r: number }
type Pt = { t: string; r: number }

function Line({ pts, w = 640, h = 180 }: { pts: number[]; w?: number; h?: number }) {
  if (pts.length < 2) return <div className="text-xs text-gray-500 py-6">Not enough data yet.</div>
  const mn = Math.min(...pts), mx = Math.max(...pts), pad = (mx - mn) * 0.1 || mx * 0.001
  const lo = mn - pad, hi = mx + pad
  const x = (i: number) => (i / (pts.length - 1)) * (w - 8) + 4
  const y = (v: number) => h - 4 - ((v - lo) / (hi - lo)) * (h - 8)
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const up = pts[pts.length - 1] >= pts[0]
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ maxHeight: 200 }}>
      <path d={d} fill="none" stroke={up ? '#34d399' : '#f87171'} strokeWidth={2} />
      <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1])} r={3.5} fill={up ? '#34d399' : '#f87171'} />
    </svg>
  )
}

export default function RatioLab() {
  const [pair, setPair] = useState(0)
  const [rng, setRng] = useState(1)
  const [data, setData] = useState<{ daily: Daily[]; today: Pt[]; error?: string } | null>(null)
  const [a, b] = PAIRS[pair]

  useEffect(() => {
    let live = true
    setData(null)
    const load = () => fetch(`${API}/index-ratio?a=${a}&b=${b}&days=250`).then(r => r.json()).then(j => { if (live) setData(j) }).catch(() => { if (live) setData({ daily: [], today: [], error: 'Failed to load' }) })
    load()
    const id = setInterval(load, 120000)
    return () => { live = false; clearInterval(id) }
  }, [a, b])

  const v = useMemo(() => {
    if (!data?.daily?.length) return null
    const daily = data.daily
    const win = daily.slice(-RANGES[rng].d)
    const liveR = data.today.length ? data.today[data.today.length - 1].r : null
    const nowR = liveR ?? daily[daily.length - 1].r
    const prev = data.today.length ? daily[daily.length - 1].r : (daily[daily.length - 2]?.r ?? nowR)
    const dayChg = ((nowR / prev) - 1) * 100
    const rs = win.map(x => x.r)
    const below = rs.filter(x => x <= nowR).length
    const pctl = Math.round((below / rs.length) * 100)
    const startChg = ((nowR / rs[0]) - 1) * 100
    return { win, nowR, dayChg, pctl, startChg, hasLive: liveR != null, series: liveR != null ? [...rs, liveR] : rs }
  }, [data, rng])

  const A = IDX[a], B = IDX[b]
  const read = v ? (Math.abs(v.dayChg) < 0.05 ? `${A} and ${B} are moving about equally today.` : v.dayChg > 0 ? `${A} is outperforming ${B} today.` : `${A} is lagging ${B} today.`) : ''
  const read2 = v ? (v.startChg > 0.3 ? `Over ${RANGES[rng].l} it has been gaining on ${B}.` : v.startChg < -0.3 ? `Over ${RANGES[rng].l} it has been losing ground to ${B}.` : `Over ${RANGES[rng].l} the two have moved roughly together.`) : ''

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <Navbar />
      <div className="max-w-3xl mx-auto px-4 py-5">
        <div className="flex items-baseline justify-between mb-1">
          <h1 className="text-lg font-semibold">Index ratio <span className="text-xs text-amber-400 font-normal ml-2">TRIAL</span></h1>
        </div>
        <p className="text-xs text-gray-500 mb-4">Who is leading and who is lagging. Educational view, not a recommendation.</p>

        <div className="flex flex-wrap gap-2 mb-4">
          {PAIRS.map(([x, y], i) => (
            <button key={i} onClick={() => setPair(i)} className={`px-3 py-1.5 rounded-lg border text-xs ${pair === i ? 'border-white/40 bg-white/10' : 'border-gray-800 text-gray-400'}`}>{IDX[x]} ÷ {IDX[y]}</button>
          ))}
        </div>

        {!data && <p className="text-sm text-gray-500">Loading…</p>}
        {data?.error && <p className="text-sm text-red-400">{data.error}</p>}
        {v && (
          <>
            <div className="rounded-xl border border-gray-800 p-4 mb-4">
              <div className="flex flex-wrap items-end gap-x-6 gap-y-1 mb-2">
                <div><div className="text-[11px] text-gray-500">{A} ÷ {B}{v.hasLive ? ' (live)' : ' (last close)'}</div><div className="text-2xl font-semibold tabular-nums">{v.nowR.toFixed(4)}</div></div>
                <div><div className="text-[11px] text-gray-500">Today vs yesterday</div><div className={`text-lg tabular-nums ${v.dayChg > 0 ? 'text-emerald-400' : v.dayChg < 0 ? 'text-red-400' : 'text-gray-400'}`}>{v.dayChg > 0 ? '+' : ''}{v.dayChg.toFixed(2)}%</div></div>
                <div><div className="text-[11px] text-gray-500">Position in {RANGES[rng].l} range</div><div className="text-lg tabular-nums">{v.pctl}<span className="text-xs text-gray-500"> / 100</span></div></div>
              </div>
              <p className="text-sm text-gray-300">{read} {read2}</p>
            </div>

            <div className="rounded-xl border border-gray-800 p-4 mb-4">
              <div className="flex gap-2 mb-2">
                {RANGES.map((r, i) => <button key={r.l} onClick={() => setRng(i)} className={`px-2.5 py-1 rounded-md text-xs border ${rng === i ? 'border-white/40 bg-white/10' : 'border-gray-800 text-gray-400'}`}>{r.l}</button>)}
              </div>
              <Line pts={v.series} />
              <p className="text-[11px] text-gray-600 mt-1">Rising line = {A} gaining on {B}. Falling line = {A} lagging. Daily closes{v.hasLive ? ', plus today’s live point' : ''}.</p>
            </div>

            {data!.today.length > 2 && (
              <div className="rounded-xl border border-gray-800 p-4">
                <div className="text-xs text-gray-400 mb-1">Today, every 5 minutes</div>
                <Line pts={data!.today.map(p => p.r)} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
