'use client'
// Dec 23 2026: one expiry-week note, shared by Pulse and CPR. It shows only while the futures OI on screen is newer than
// the last day confirmed by NSE's final files (backend /expiry-week-state), so it stays off on holidays and after the final numbers.
import { useEffect, useState } from 'react'

const API = process.env.NEXT_PUBLIC_API_URL || 'https://api.greeknova.com'
export const EXPIRY_WEEK_TEXT = 'Expiry week: live futures OI reads too high during the day because of rollover. Please wait for the final numbers after about 7:30 pm.'

export default function ExpiryWeekNote({ shownDate, className = '' }: { shownDate?: string | null; className?: string }) {
  const [st, setSt] = useState<{ window?: boolean; hold?: boolean; data_date?: string | null } | null>(null)
  useEffect(() => {
    let off = false
    const load = () => fetch(`${API}/expiry-week-state`).then(r => (r.ok ? r.json() : null)).then(j => { if (!off && j) setSt(j) }).catch(() => {})
    load()
    const id = setInterval(load, 5 * 60 * 1000)
    return () => { off = true; clearInterval(id) }
  }, [])
  if (!st?.window || !st.hold || !st.data_date || !shownDate || shownDate.slice(0, 10) <= st.data_date) return null
  return <p className={`text-xs text-amber-300/90 bg-amber-900/20 border border-amber-800/40 rounded-lg px-3 py-2 ${className}`}>{EXPIRY_WEEK_TEXT}</p>
}
