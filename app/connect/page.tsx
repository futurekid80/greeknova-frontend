'use client'

// Dec 31 2026: the link in the morning Telegram message. It goes straight to Zerodha's own login page, also when this browser is still
// signed in to GreekNova (the site counts a login just after midnight as today's, but Zerodha ends that session early in the morning).
// The rest happens on /auth/callback, which for the data account carries on to the price history login. Not linked from any page.
import { useEffect } from 'react'

const KITE_API_KEY = process.env.NEXT_PUBLIC_KITE_API_KEY || ''
const URL_ = KITE_API_KEY ? `https://kite.zerodha.com/connect/login?v=3&api_key=${KITE_API_KEY}` : '/login'

export default function ConnectPage() {
  useEffect(() => {
    const id = setTimeout(() => { window.location.replace(URL_) }, 400)
    return () => clearTimeout(id)
  }, [])
  return (
    <div className="min-h-screen bg-gray-950 flex items-center justify-center px-4">
      <div className="w-full max-w-md bg-gray-900 border border-gray-800 rounded-2xl p-8 text-center">
        <h1 className="text-xl font-bold text-white mb-3">Opening Zerodha…</h1>
        <a href={URL_} className="inline-block bg-blue-600 hover:bg-blue-500 text-white font-semibold px-5 py-2.5 rounded-lg text-sm">Log in with Zerodha</a>
        <p className="text-[11px] text-gray-500 mt-5 leading-relaxed">GreekNova is an analytics tool for educational and informational purposes only. It is not a SEBI-registered investment adviser.</p>
      </div>
    </div>
  )
}
