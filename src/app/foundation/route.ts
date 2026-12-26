import { foundationStatuses } from '@/lib/foundation-feed'

// The configured validators' Foundation status, for the dashboard. Read-only:
// it takes no input and answers from memory.
export const dynamic = 'force-dynamic'

export function GET() {
  return Response.json(foundationStatuses(), { headers: { 'Cache-Control': 'public, max-age=30' } })
}
