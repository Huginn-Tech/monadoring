// Node status the Monad Foundation publishes about every five minutes, as the
// validator API passes it on for one validator (uptime.foundation).

export interface FoundationStatus {
  /** Why the status is not green, e.g. out_of_sync, wrong_version, no_metrics. */
  reasons: string[]
  /** null: the Foundation has no metrics to judge by. */
  in_sync: boolean | null
  expected_version: string | null
  /** Unix seconds of the publication. */
  generated_at: number
}

const STALE_AFTER_SECONDS = 20 * 60

export function isStale(status: FoundationStatus): boolean {
  return Date.now() / 1000 - status.generated_at > STALE_AFTER_SECONDS
}

export function parseFoundation(raw: unknown): FoundationStatus | null {
  const f = raw as Record<string, unknown> | null | undefined
  if (!f || !Number.isSafeInteger(f.generated_at) || !Array.isArray(f.reasons)) return null
  return {
    reasons: f.reasons.filter((r): r is string => typeof r === 'string' && /^[a-z0-9_]{1,40}$/.test(r)),
    in_sync: typeof f.in_sync === 'boolean' ? f.in_sync : null,
    expected_version:
      typeof f.expected_version === 'string' && /^[0-9A-Za-z.+-]{1,40}$/.test(f.expected_version) ? f.expected_version : null,
    generated_at: f.generated_at as number
  }
}

// Publications in a row that must show a reason before it is reported. Metrics
// need longer, so a reboot does not send a message.
const PUBLICATIONS_TO_REPORT = 2
const PUBLICATIONS_TO_REPORT_NO_METRICS = 6
const PUBLICATIONS_TO_CLEAR = 2
// Set by the operator, not a fault.
const IGNORED_REASONS = new Set(['decommissioned'])

interface ReasonState {
  present: number
  absent: number
  reported: boolean
}

export interface FoundationState {
  generatedAt: number
  reasons: Map<string, ReasonState>
}

export interface FoundationNotice {
  reason: string
  cleared: boolean
}

// Count one publication and return what is due. The same publication seen again
// changes nothing, so a feed that stops never raises or clears an alert. The
// caller sets `reported` once a message is delivered; until then it stays due.
export function trackFoundation(state: FoundationState, status: FoundationStatus): FoundationNotice[] {
  if (status.generated_at <= state.generatedAt) return []
  state.generatedAt = status.generated_at

  const due: FoundationNotice[] = []
  for (const reason of new Set([...state.reasons.keys(), ...status.reasons])) {
    if (IGNORED_REASONS.has(reason)) continue
    const r = state.reasons.get(reason) ?? { present: 0, absent: 0, reported: false }
    if (status.reasons.includes(reason)) {
      r.present += 1
      r.absent = 0
    } else {
      r.present = 0
      r.absent += 1
    }
    const needed = reason === 'no_metrics' ? PUBLICATIONS_TO_REPORT_NO_METRICS : PUBLICATIONS_TO_REPORT
    if (!r.reported && r.present >= needed) due.push({ reason, cleared: false })
    if (r.reported && r.absent >= PUBLICATIONS_TO_CLEAR) due.push({ reason, cleared: true })
    if (r.present === 0 && !r.reported) state.reasons.delete(reason)
    else state.reasons.set(reason, r)
  }
  return due
}

export function foundationLine(
  notice: FoundationNotice,
  who: string,
  expectedVersion: string | null,
  bold: (s: string) => string
): string {
  const version = expectedVersion ? bold(expectedVersion) : 'the recommended version'
  const [fault, clear] = ({
    out_of_sync: ['is out of sync, more than 3000 blocks from the chain tip', 'is back in sync'],
    wrong_version: [`is not on the recommended Monad version. Update the node to ${version}`, 'is on the recommended Monad version'],
    no_metrics: ['sends no metrics to the Monad Foundation', 'sends metrics to the Monad Foundation again']
  } as Record<string, [string, string]>)[notice.reason] ?? [
    `is flagged by the Monad Foundation: ${notice.reason.replace(/_/g, ' ')}`,
    `is no longer flagged by the Monad Foundation: ${notice.reason.replace(/_/g, ' ')}`
  ]
  return `${notice.cleared ? '🟢' : '🟠'} ${who} ${notice.cleared ? clear : fault}`
}
