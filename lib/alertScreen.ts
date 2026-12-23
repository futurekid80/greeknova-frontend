// Dec 23 2026: which GreekNova screen an alert comes from. The same signal name (e.g. PUT_WRITING) is sent by both UOA and
// Options Jungle, so the name alone can't tell them apart: only UOA alerts carry a score.
export type AlertScreen = 'UOA' | 'Options Jungle' | 'Near-Strike Unwind' | 'Strike Stealth' | 'Futures OI' | 'Price Level' | 'EMA Cross' | 'PCR' | 'Other'

const JUNGLE = new Set(['OI_SPIKE', 'FRESH_BUILD', 'LONG_BUILDUP', 'SHORT_BUILDUP', 'CALL_WRITING', 'PUT_WRITING', 'SHORT_COVERING', 'LONG_UNWINDING'])

export function alertScreen(a: { signal?: string | null; score?: number | string | null; url?: string | null }): AlertScreen {
  const s = a.signal || ''
  if (s === 'NEAR_STRIKE_UNWIND') return 'Near-Strike Unwind'
  if (s.startsWith('STEALTH')) return 'Strike Stealth'
  if (s === 'FUT_OI_BUILD') return 'Futures OI'
  if (s === 'PCR_CROSSOVER') return 'PCR'
  if (s.startsWith('EMA_')) return 'EMA Cross'
  if (/^(PD|PW|PM)[HL]_CROSS$/.test(s) || /^DAY_(HIGH|LOW)_BREAK$/.test(s)) return 'Price Level'
  if ((a.score != null && a.score !== '') || a.url === '/uoa') return 'UOA'
  return JUNGLE.has(s) ? 'Options Jungle' : 'Other'
}

export const SCREEN_CHIP: Partial<Record<AlertScreen, string>> = {
  'UOA': 'text-fuchsia-300 border-fuchsia-700/60 bg-fuchsia-950/40',
  'Options Jungle': 'text-lime-300 border-lime-700/60 bg-lime-950/40',
}
