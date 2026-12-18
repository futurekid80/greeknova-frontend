'use client'
// Dec 18 2026: light Christmas touch, same safety rules as the Diwali one:
//  - no libraries, no images, no network calls
//  - Santa's sleigh crosses the screen once per browser session (~11s) with a gentle snowfall
//  - a thin strip of twinkling lights along the top edge for the festive window
//  - never blocks clicks (pointer-events none); skipped for reduced-motion and low-power devices
//  - switches itself off after 1 Jan (IST), so nothing needs cleaning up
import { useEffect, useState } from 'react'

const START_DATE = '2026-12-18' // first day shown, IST
const END_DATE = '2027-01-01' // last day shown, IST
const SEEN_KEY = 'gn_xmas_sleigh_seen'
const REPLAY_EVENT = 'gn-xmas-replay'

function active(): boolean {
  try {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    return today >= START_DATE && today <= END_DATE
  } catch { return false }
}

function reducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

function lowPower(): boolean {
  try {
    const n: any = navigator
    return (n.hardwareConcurrency && n.hardwareConcurrency <= 2) || (n.deviceMemory && n.deviceMemory <= 2) || n.connection?.saveData === true
  } catch { return false }
}

const SLEIGH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 130" width="100%" height="100%">

<g id="deer" transform="translate(0,0)">
  <path d="M52 40 L44 18 M44 18 L36 22 M44 18 L46 8 M58 40 L62 16 M62 16 L70 20 M62 16 L58 6" stroke="#6b4a2b" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  <ellipse cx="88" cy="68" rx="30" ry="14" fill="#8a5a33"/>
  <path d="M62 60 Q56 44 52 44 Q42 44 42 52 Q42 60 54 62 Q60 66 66 66 Z" fill="#8a5a33"/>
  <circle cx="46" cy="50" r="2" fill="#2b1a0e"/>
  <circle cx="40" cy="55" r="3.4" fill="#e63946"/>
  <path d="M72 80 L66 104 M82 82 L82 104 M98 82 L104 104 M110 78 L120 100" stroke="#6b4a2b" stroke-width="4" stroke-linecap="round" fill="none"/>
  <path d="M118 62 Q126 56 124 50" stroke="#8a5a33" stroke-width="5" stroke-linecap="round" fill="none"/>
</g>
<g transform="translate(112,6) scale(.88)">
  <path d="M52 40 L44 18 M44 18 L36 22 M44 18 L46 8 M58 40 L62 16 M62 16 L70 20 M62 16 L58 6" stroke="#6b4a2b" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  <ellipse cx="88" cy="68" rx="30" ry="14" fill="#9a6a3f"/>
  <path d="M62 60 Q56 44 52 44 Q42 44 42 52 Q42 60 54 62 Q60 66 66 66 Z" fill="#9a6a3f"/>
  <circle cx="46" cy="50" r="2" fill="#2b1a0e"/><circle cx="40" cy="55" r="3" fill="#2b1a0e"/>
  <path d="M72 80 L64 104 M82 82 L84 104 M98 82 L106 104 M110 78 L118 100" stroke="#6b4a2b" stroke-width="4" stroke-linecap="round" fill="none"/>
  <path d="M118 62 Q126 56 124 50" stroke="#9a6a3f" stroke-width="5" stroke-linecap="round" fill="none"/>
</g>

<path d="M220 66 L270 80" stroke="#ffd166" stroke-width="2" fill="none"/>

<path d="M250 112 Q300 118 380 112 Q396 110 398 96" stroke="#ffd166" stroke-width="4" fill="none" stroke-linecap="round"/>
<path d="M276 104 L276 88 M360 104 L360 88" stroke="#ffd166" stroke-width="3"/>
<path d="M258 62 L262 90 Q266 98 280 98 L372 98 Q386 96 392 70 L398 54 Q380 66 366 62 L330 62 Z" fill="#d62828"/>
<path d="M262 90 Q266 98 280 98 L372 98 Q386 96 390 78 L262 78 Z" fill="#a4161a"/>

<path d="M296 62 Q282 40 306 34 Q330 38 322 62 Z" fill="#c8963e"/>
<path d="M304 36 Q308 28 316 36" stroke="#8a5a1a" stroke-width="3" fill="none"/>
<rect x="318" y="46" width="18" height="16" rx="2" fill="#2a9d8f"/><path d="M327 46 V62 M318 54 H336" stroke="#ffd166" stroke-width="2"/>

<circle cx="352" cy="50" r="11" fill="#f4c7a1"/>
<path d="M341 54 Q352 74 363 54 Q352 60 341 54 Z" fill="#fff"/>
<path d="M340 46 Q352 22 366 44 L340 46 Z" fill="#d62828"/>
<circle cx="368" cy="42" r="4" fill="#fff"/>
<rect x="339" y="43" width="26" height="5" rx="2.5" fill="#fff"/>
<circle cx="357" cy="50" r="1.4" fill="#2b1a0e"/>
<circle cx="352" cy="55" r="1.6" fill="#e07a7a"/>
<path d="M345 68 Q352 62 362 66 L366 84 L342 84 Z" fill="#d62828"/>

<g fill="#ffe9a8"><circle cx="236" cy="108" r="2"/><circle cx="226" cy="116" r="1.5"/></g>
</svg>`

function runSnow(canvas: HTMLCanvasElement, onDone: () => void) {
  const ctx = canvas.getContext('2d')
  if (!ctx) { onDone(); return }
  const w = (canvas.width = window.innerWidth)
  const h = (canvas.height = window.innerHeight)
  const n = w < 640 ? 45 : 90
  const flakes = Array.from({ length: n }, () => ({
    x: Math.random() * w, y: Math.random() * -h, r: 1 + Math.random() * 2.2,
    vy: 0.7 + Math.random() * 1.3, ph: Math.random() * Math.PI * 2, sw: 0.3 + Math.random() * 0.7,
  }))
  const DUR = 14000
  const start = performance.now()
  let raf = 0
  const frame = (t: number) => {
    const el = t - start
    ctx.clearRect(0, 0, w, h)
    const fade = el > DUR - 2500 ? Math.max(0, (DUR - el) / 2500) : 1
    ctx.fillStyle = '#ffffff'
    for (const f of flakes) {
      f.y += f.vy
      f.x += Math.sin(f.ph + el / 900) * f.sw
      if (f.y > h + 4 && el < DUR - 2500) { f.y = -4; f.x = Math.random() * w }
      ctx.globalAlpha = 0.75 * fade
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill()
    }
    ctx.globalAlpha = 1
    if (el < DUR) raf = requestAnimationFrame(frame)
    else onDone()
  }
  raf = requestAnimationFrame(frame)
  return () => cancelAnimationFrame(raf)
}

function Snow({ onDone }: { onDone: () => void }) {
  const [el, setEl] = useState<HTMLCanvasElement | null>(null)
  useEffect(() => {
    if (!el) return
    const stop = runSnow(el, onDone)
    return () => { if (stop) stop() }
  }, [el])
  return <canvas ref={setEl} aria-hidden="true" style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 39 }} />
}

// Inline tree for the page title. Click it to replay the sleigh.
export function XmasTree() {
  const [on, setOn] = useState(false)
  useEffect(() => { setOn(active()) }, [])
  if (!on) return null
  return (
    <>
      <style>{`
        @keyframes gnTwinkle { 0%,100%{opacity:1;filter:drop-shadow(0 0 5px rgba(120,255,160,.55))} 50%{opacity:.85;filter:drop-shadow(0 0 9px rgba(255,214,102,.8))} }
        .gn-tree { display:inline-block; cursor:pointer; animation: gnTwinkle 2.2s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .gn-tree { animation: none } }
      `}</style>
      <span className="gn-tree ml-2" role="img" aria-label="Christmas tree" title="Merry Christmas from GreekNova" onClick={() => { try { window.dispatchEvent(new Event(REPLAY_EVENT)) } catch {} }}>🎄</span>
    </>
  )
}

// Mount once (in the root layout). Plays the sleigh once per session; the tree replays it.
export default function ChristmasVibe() {
  const [on, setOn] = useState(false)
  const [fly, setFly] = useState(0) // bump to (re)start the sleigh + snow

  useEffect(() => {
    if (!active()) return
    setOn(true)
    if (reducedMotion() || lowPower()) return
    let seen = false
    try { seen = sessionStorage.getItem(SEEN_KEY) === '1' } catch {}
    if (seen) return
    try { sessionStorage.setItem(SEEN_KEY, '1') } catch {}
    const t = setTimeout(() => setFly(k => k + 1), 1200)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    const replay = () => { if (active() && !reducedMotion()) setFly(k => k + 1) }
    window.addEventListener(REPLAY_EVENT, replay)
    return () => window.removeEventListener(REPLAY_EVENT, replay)
  }, [])

  if (!on) return null
  return (
    <>
      <style>{`
        @keyframes gnSleighX { from { transform: translateX(0) } to { transform: translateX(calc(-100vw - 520px)) } }
        @keyframes gnSleighBob { 0%,100% { transform: translateY(0) rotate(-1.5deg) } 50% { transform: translateY(-14px) rotate(1.5deg) } }
        @keyframes gnLights { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        .gn-sleigh-x { position: fixed; top: 70px; right: -500px; width: min(380px, 62vw); aspect-ratio: 420 / 130; pointer-events: none; z-index: 40; animation: gnSleighX 11s linear forwards; }
        .gn-sleigh-bob { width: 100%; height: 100%; animation: gnSleighBob 1.6s ease-in-out infinite; filter: drop-shadow(0 4px 10px rgba(0,0,0,.45)); }
        .gn-lights { position: fixed; top: 0; left: 0; right: 0; height: 6px; pointer-events: none; z-index: 41; opacity: .95;
          background:
            radial-gradient(circle at 3px 3px, #ff4d5a 2.6px, transparent 3.4px) 0 0 / 88px 6px repeat-x,
            radial-gradient(circle at 3px 3px, #ffd166 2.6px, transparent 3.4px) 22px 0 / 88px 6px repeat-x,
            radial-gradient(circle at 3px 3px, #5eead4 2.6px, transparent 3.4px) 44px 0 / 88px 6px repeat-x,
            radial-gradient(circle at 3px 3px, #60a5fa 2.6px, transparent 3.4px) 66px 0 / 88px 6px repeat-x;
          animation: gnLights 2.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .gn-lights { animation: none } }
      `}</style>
      <div className="gn-lights" aria-hidden="true" />
      {fly > 0 && <SleighFlight key={fly} />}
    </>
  )
}

function SleighFlight() {
  const [sleighDone, setSleighDone] = useState(false)
  const [snowDone, setSnowDone] = useState(false)
  return (
    <>
      {!sleighDone && (
        <div className="gn-sleigh-x" aria-hidden="true" onAnimationEnd={() => setSleighDone(true)}>
          <div className="gn-sleigh-bob" dangerouslySetInnerHTML={{ __html: SLEIGH_SVG }} />
        </div>
      )}
      {!snowDone && <Snow onDone={() => setSnowDone(true)} />}
    </>
  )
}
