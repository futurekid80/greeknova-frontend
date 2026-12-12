'use client'
// Dec 12 2026: Sector Strength was replaced by Sector Rotation. Old links and bookmarks land here and move on.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export default function SectorStrengthMoved() {
  const router = useRouter()
  useEffect(() => { router.replace('/sector-rotation') }, [router])
  return <div className="min-h-screen bg-[#07070e] text-white flex items-center justify-center"><p className="text-gray-500 text-sm">Sector Strength is now Sector Rotation. Taking you there…</p></div>
}
