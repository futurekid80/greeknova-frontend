// Says which version of the app is live (the git commit Vercel built). Open tabs compare this with
// their own version and reload themselves when it is newer. Never cached.
export const dynamic = 'force-dynamic'

export async function GET() {
  return Response.json(
    { id: process.env.VERCEL_GIT_COMMIT_SHA || '' },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
