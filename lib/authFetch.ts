// Adds the signed-in user's GreekNova sign-in token to every request sent to
// the GreekNova data API, so the API can tell members from strangers.
// Runs once, at import time (before any page effect fires its first request).
import { supabase, getSessionCached } from '@/lib/supabase'

const API_HOSTS = ['api.greeknova.com']

declare global {
  interface Window {
    __gnAuthFetchInstalled?: boolean
  }
}

// Dec 6 2026: a short note of WHY this browser signed out, kept in this browser only (nothing is sent anywhere).
// A sign-out on 6 Dec came one second after two tabs refreshed at the same moment, and the logs could not say
// which part of the app asked for it. To read it: open the browser console and run
//   JSON.parse(localStorage.getItem('gn_signout_log') || '[]')
// Each line has the time, the reason, the page, and a short id for the tab that wrote it.
const TAB_ID = Math.random().toString(36).slice(2, 6)
export function noteSignOut(reason: string) {
  try {
    const raw = localStorage.getItem('gn_signout_log')
    const list: any[] = raw ? JSON.parse(raw) : []
    list.push({
      t: new Date().toISOString(),
      reason,
      page: window.location.pathname,
      tab: TAB_ID,
      visible: document.visibilityState,
      navType: (performance.getEntriesByType('navigation')[0] as any)?.type || '',
    })
    localStorage.setItem('gn_signout_log', JSON.stringify(list.slice(-20)))
  } catch (e) {
    // never let the note break a sign-out
  }
}

// If the API ever answers "sign in required" / "no access", show one small
// banner instead of letting pages silently go blank.
function showAccessBanner(code: string) {
  try {
    if (document.getElementById('gn-access-banner')) return
    const noAccess = code === 'user_not_member'
    const bar = document.createElement('div')
    bar.id = 'gn-access-banner'
    bar.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:99999;padding:10px 16px;text-align:center;' +
      'font:14px system-ui,sans-serif;background:#7a5b12;color:#fff;'
    bar.textContent = noAccess
      ? 'This email does not have GreekNova access. Contact support if you think this is a mistake.'
      : 'Your session has expired. '
    if (!noAccess) {
      const b = document.createElement('button')
      b.textContent = 'Refresh now'
      b.style.cssText = 'margin-left:8px;padding:3px 12px;border-radius:6px;border:0;cursor:pointer;'
      b.onclick = () => window.location.reload()
      bar.appendChild(b)
    }
    document.body.appendChild(bar)
  } catch (e) {
    // ignore
  }
}

// Nov 21 2026: when a trial or paid plan has ended the API answers 403 with code user_trial_expired / user_member_expired,
// which used to leave every page blank with no explanation. Show one clear card with a link to the plans instead.
// Logging in is never blocked; this only explains why the data is not loading.
const PLANS_URL = 'https://get.greeknova.com'

function showExpiredCard(code: string) {
  try {
    if (document.getElementById('gn-expired-card')) return
    const trial = code === 'user_trial_expired'
    const wrap = document.createElement('div')
    wrap.id = 'gn-expired-card'
    wrap.style.cssText =
      'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;' +
      'background:rgba(7,7,14,0.92);font-family:system-ui,sans-serif;'
    const card = document.createElement('div')
    card.style.cssText =
      'max-width:420px;width:100%;background:#12121c;border:1px solid #2a2a3a;border-radius:14px;padding:28px 24px;' +
      'text-align:center;color:#fff;'
    const h = document.createElement('h2')
    h.textContent = trial ? 'Your 7-day trial has ended' : 'Your GreekNova plan has expired'
    h.style.cssText = 'margin:0 0 10px;font-size:20px;font-weight:800;'
    const t = document.createElement('p')
    t.textContent = trial
      ? 'Thank you for trying GreekNova. To keep using the tools, choose a plan. It takes about a minute.'
      : 'Renew to keep your access.'
    t.style.cssText = 'margin:0 0 20px;font-size:14px;line-height:1.5;color:#b5b5c5;'
    const a = document.createElement('a')
    a.href = PLANS_URL
    a.textContent = trial ? 'See plans' : 'Renew your plan'
    a.style.cssText =
      'display:inline-block;padding:10px 22px;border-radius:10px;background:#6366f1;color:#fff;font-weight:700;' +
      'font-size:14px;text-decoration:none;'
    const so = document.createElement('button')
    so.textContent = 'Sign out'
    so.style.cssText =
      'display:block;margin:16px auto 0;background:none;border:0;color:#8b8b9d;font-size:12px;cursor:pointer;text-decoration:underline;'
    so.onclick = () => {
      noteSignOut('expired_card_sign_out_button')
      supabase.auth.signOut().finally(() => { window.location.href = '/login' })
    }
    card.appendChild(h); card.appendChild(t); card.appendChild(a); card.appendChild(so)
    wrap.appendChild(card)
    document.body.appendChild(wrap)
  } catch (e) {
    // ignore
  }
}

// Oct 15 2026: this banner was only ever added, never removed. A
// token/dashboard_prefs race at page load (two tabs open, lock stolen)
// could 401 the FIRST gated request on a page even with the retries above
// -- one real failure, after which the session is perfectly fine again
// (confirmed live: the very next call to the same endpoint succeeds) --
// but the banner stayed on screen regardless, because nothing ever told
// it the problem had passed. That's "this message keeps popping" even
// though the account was never actually signed out. Clear it the moment
// any gated call succeeds.
function clearAccessBanner() {
  try {
    document.getElementById('gn-access-banner')?.remove()
  } catch (e) {
    // ignore
  }
}

// Oct 14 2026: pages cache real market data (CPR, breadth, etc.) in
// sessionStorage for a few minutes so the homepage doesn't look empty while
// a fresh fetch is in flight. That cache has its own clock -- it doesn't
// care whether the person is still signed in -- so on its own it's a hole
// Zerodha could fault us for: sign out, don't close the tab, and the last
// few minutes of real data are still sitting there to be shown again. Any
// place that signs someone out (forced or voluntary) must also wipe this,
// so "signed out" and "no cached data visible" are the same moment. Keep
// this list in sync with the sessionStorage keys pages write real data to.
const CACHED_MARKET_DATA_KEYS = [
  'gn_cpr_cache', 'gn_cpr_time',
  'gn_breadth_cache', 'gn_breadth_stocks',
]
export function clearCachedMarketData() {
  try {
    for (const k of CACHED_MARKET_DATA_KEYS) sessionStorage.removeItem(k)
  } catch {}
}

// Dec 4 2026: several members were logged out 3 times in a morning. The logs showed 4 to 6 token
// refreshes about 4 seconds apart and then a sign-out: every failed call forced its OWN refresh,
// the refreshes tripped each other up, and the app gave up. Now all failed calls share ONE refresh,
// a call whose token is already out of date just uses the newer token, and forced refreshes are
// spaced at least 30 seconds apart.
let refreshInFlight: Promise<string | null> | null = null
let lastForcedRefreshAt = 0
async function sharedRefresh(staleToken: string | null, respectCooldown: boolean): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession()
    const current = data.session?.access_token || null
    if (current && staleToken && current !== staleToken) return current
  } catch (e) {
    // fall through to a real refresh
  }
  if (refreshInFlight) return refreshInFlight
  if (respectCooldown && Date.now() - lastForcedRefreshAt < 30000) return null
  lastForcedRefreshAt = Date.now()
  refreshInFlight = (async () => {
    try {
      const { data } = await supabase.auth.refreshSession()
      return data.session?.access_token || null
    } catch (e) {
      return null
    } finally {
      setTimeout(() => { refreshInFlight = null }, 0)
    }
  })()
  return refreshInFlight
}

// A late answer meant for an OLD sign-in (the person has logged in again since) must never
// sign out the NEW one. True only when the answer belongs to the sign-in that is live now.
async function isCurrentToken(usedToken?: string): Promise<boolean> {
  if (!usedToken) return true
  try {
    const { data } = await supabase.auth.getSession()
    const current = data.session?.access_token
    return !current || current === usedToken
  } catch (e) {
    return true
  }
}

// Oct 14 2026: kite_session_stale means the GreekNova (Supabase) session is
// still technically valid but the Zerodha login behind it isn't current for
// today -- Zerodha requires data to stop the moment that's true, not just
// show a dismissible banner the person can ignore. Sign out of Supabase
// (so every other tab/request stops being treated as authenticated too),
// wipe any cached market data sitting in this tab, and send them back to
// /login to reconnect Zerodha.
let signingOutForStaleKite = false
function forceReLoginForStaleKite() {
  if (signingOutForStaleKite) return
  signingOutForStaleKite = true
  try {
    sessionStorage.setItem('gn_login_return_to', window.location.pathname + window.location.search)
  } catch {}
  clearCachedMarketData()
  noteSignOut('kite_session_stale')
  // Dec 4 2026: was a global sign-out, which also killed a fresh login made a moment earlier on
  // another tab or device. The API itself already blocks data while the Zerodha login is stale,
  // so signing out this browser only is enough.
  supabase.auth.signOut({ scope: 'local' }).finally(() => {
    window.location.href = '/login?error=kite_session_stale'
  })
}

// Dec 2 2026: "Your session has expired. Refresh now" kept showing up during the day and
// Refresh never fixed it -- the logs showed the sign-in itself had been deleted on the server
// ("Session not found" / "Refresh Token Not Found"), so reloading just failed again and
// people had to find the login page on their own. When the API says "sign in required",
// wait a moment (a one-off hiccup passes by itself), try one real refresh, and if there is
// still no valid session, send the person to the login page and bring them back here after.
let recoveringDeadSession = false
// True only when Supabase clearly says this sign-in no longer exists (not a timeout, lock wait or network blip).
function isDefinitiveAuthFailure(err: any): boolean {
  if (!err) return false
  if (String(err.name || '') === 'AuthSessionMissingError') return true
  const code = String(err.code || '')
  if (['session_not_found', 'refresh_token_not_found', 'refresh_token_already_used', 'bad_jwt', 'user_not_found', 'session_expired'].includes(code)) return true
  const st = Number(err.status || 0)
  return st === 400 || st === 401 || st === 403
}
async function recoverFromDeadSession() {
  if (recoveringDeadSession) return
  // Never bounce from the login / Zerodha-return pages themselves (would loop).
  if (/^\/(login|auth|connect-kite|kite-connect|demo)/.test(window.location.pathname)) return
  recoveringDeadSession = true
  try {
    await new Promise((r) => setTimeout(r, 1500))
    let alive = false
    try {
      alive = !!(await sharedRefresh(null, false))
    } catch (e) {
      alive = false
    }
    if (alive) {
      clearAccessBanner()
      return
    }
    // Dec 8 2026: a refresh that merely failed (many hidden tabs fighting over the sign-in lock, a slow network)
    // is not proof the session is gone, and signing out here ends the sign-in for EVERY tab of this browser. On
    // 8 Dec at 3:44 PM two refreshes had just succeeded and one tab still signed everyone out. Ask the server
    // directly; sign out only when it clearly says the session is gone.
    try {
      const { data: ud, error: ue } = await supabase.auth.getUser()
      if (ud?.user) {
        clearAccessBanner()
        return
      }
      if (ue && !isDefinitiveAuthFailure(ue)) {
        noteSignOut('skipped_sign_out_refresh_failed_but_not_proven_dead')
        return
      }
    } catch (e) {
      noteSignOut('skipped_sign_out_check_failed')
      return
    }
    const back = window.location.pathname + window.location.search
    try { sessionStorage.setItem('gn_login_return_to', back) } catch {}
    clearCachedMarketData()
    noteSignOut('dead_session_after_failed_refresh')
    try { await supabase.auth.signOut({ scope: 'local' }) } catch (e) {}
    window.location.href = '/login?error=session_expired&returnTo=' + encodeURIComponent(back)
  } finally {
    recoveringDeadSession = false
  }
}

async function watchAccess(p: Promise<Response>, gated: boolean, usedToken?: string): Promise<Response> {
  const res = await p
  if (gated && (res.status === 401 || res.status === 403)) {
    try {
      const j = await res.clone().json()
      if (j && j.code === 'kite_session_stale') {
        if (await isCurrentToken(usedToken)) forceReLoginForStaleKite()
      } else if (j && (j.code === 'user_trial_expired' || j.code === 'user_member_expired')) {
        showExpiredCard(j.code)
      } else if (j && (j.code === 'user_no_token' || j.code === 'user_bad_token' || j.code === 'user_not_member')) {
        showAccessBanner(j.code)
        if (j.code !== 'user_not_member') recoverFromDeadSession()
      }
    } catch (e) {
      // not a gate response
    }
  } else if (gated && res.ok) {
    // A gated call just succeeded -- whatever transient auth hiccup
    // triggered the banner (if any) has passed, so stop telling the
    // person their session expired.
    clearAccessBanner()
  }
  return res
}

if (typeof window !== 'undefined' && !window.__gnAuthFetchInstalled) {
  window.__gnAuthFetchInstalled = true
  try {
    // Every tab records the sign-out it SEES; the tab that caused it also writes its own reason above.
    supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') noteSignOut('saw_signed_out_event')
    })
  } catch (e) {
    // ignore
  }
  const originalFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let gatedCall = false
    try {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const u = new URL(rawUrl, window.location.href)
      const isApi = API_HOSTS.includes(u.hostname)
      const isOwnProxy = u.origin === window.location.origin && u.pathname.startsWith('/api/')
      if ((isApi || isOwnProxy) && !u.pathname.startsWith('/public/')) {
        gatedCall = true
        // Oct 15 2026: a cross-tab lock-steal can reject this call even
        // after getSessionCached() clears its own cache on failure (see
        // lib/supabase.ts) -- the first call after a steal still throws,
        // it just no longer poisons later calls. One retry here is what
        // keeps THIS request from going out unauthenticated and tripping
        // the "session expired" banner for no real reason.
        let data
        try {
          ;({ data } = await getSessionCached())
        } catch (e) {
          // A short pause before retrying gives a same-tick burst of
          // concurrent getSession() calls (several components mounting
          // on the same page load, each racing for the same lock) a
          // moment to settle, instead of the retry landing right back in
          // the same storm it just lost to.
          await new Promise((r) => setTimeout(r, 400))
          ;({ data } = await getSessionCached())
        }
        const token = data.session?.access_token
        if (token) {
          const headers = new Headers(
            init?.headers || (input instanceof Request ? input.headers : undefined)
          )
          if (!headers.has('Authorization')) {
            headers.set('Authorization', `Bearer ${token}`)
          }
          const res = await originalFetch(input, { ...init, headers })
          // Oct 29 2026 ("alerts missing/yesterday shows empty" report): a
          // signed-in session's access_token can go stale server-side (long-
          // idle tab, a background refresh that silently didn't land) while
          // the client still happily attaches it -- that 401s every gated
          // call using it, and several callers (alert history/date-picker
          // fetches especially) swallow the failure silently and just render
          // "no data" instead of an error, which looks exactly like "really
          // nothing happened" even though alert_log has thousands of rows.
          // One forced refreshSession()+retry here fixes it transparently
          // for every gated call site at once, instead of patching each
          // caller's error handling individually.
          if (res.status === 401) {
            try {
              const newToken = await sharedRefresh(token, true)
              if (newToken && newToken !== token) {
                const retryHeaders = new Headers(
                  init?.headers || (input instanceof Request ? input.headers : undefined)
                )
                retryHeaders.set('Authorization', `Bearer ${newToken}`)
                return watchAccess(originalFetch(input, { ...init, headers: retryHeaders }), true, newToken)
              }
            } catch (e) {
              // refresh itself failed (e.g. truly signed out) -- fall through
              // to the original 401 response, same as before this fix
            }
          }
          return watchAccess(Promise.resolve(res), true, token)
        }
      }
    } catch (e) {
      // never let the sign-in helper break a page: fall through to a plain request
    }
    return watchAccess(originalFetch(input, init), gatedCall)
  }
}

// Hand the current token to the background alert worker (it cannot read the
// browser session itself). Re-sent on every sign-in change and every 4 minutes.
async function pushTokenToWorker() {
  try {
    if (!('serviceWorker' in navigator)) return
    const { data } = await getSessionCached()
    const token = data.session?.access_token
    if (!token) return
    const reg = await navigator.serviceWorker.ready
    reg.active?.postMessage({ type: 'TOKEN', data: { token } })
  } catch (e) {
    // ignore
  }
}

if (typeof window !== 'undefined') {
  pushTokenToWorker()
  supabase.auth.onAuthStateChange(() => { pushTokenToWorker() })
  setInterval(pushTokenToWorker, 4 * 60 * 1000)
}

// Dec 6 2026: a tab left open for days keeps running the OLD app code after a new version goes live,
// and old code was a suspect in the surprise sign-outs. When a tab wakes up (or every 10 minutes while
// visible) it asks /build-id which version is live and, if it is newer than this tab's own, reloads once.
// Skipped on login / Zerodha-return pages so nobody loses a half-finished login, and never more than
// one reload a minute so it can never loop. Does nothing on a local build (no build id).
const MY_BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID || ''
async function reloadIfNewVersionLive() {
  try {
    if (!MY_BUILD_ID || document.visibilityState !== 'visible') return
    if (/^\/(login|auth|connect-kite|kite-connect)/.test(window.location.pathname)) return
    const last = Number(sessionStorage.getItem('gn_build_reload_at') || '0')
    if (Date.now() - last < 60000) return
    const res = await window.fetch('/build-id', { cache: 'no-store' })
    if (!res.ok) return
    const j = await res.json()
    if (j && j.id && j.id !== MY_BUILD_ID) {
      sessionStorage.setItem('gn_build_reload_at', String(Date.now()))
      window.location.reload()
    }
  } catch (e) {
    // never let the version check break a page
  }
}
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => { reloadIfNewVersionLive() })
  setInterval(reloadIfNewVersionLive, 10 * 60 * 1000)
  setTimeout(reloadIfNewVersionLive, 5000)
}

export {}
