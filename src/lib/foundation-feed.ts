// Reads the Monad Foundation's public validator data: one file per network,
// renewed about every five minutes. Server only, the bucket cannot be read from
// a browser. Asked every minute with If-None-Match, an unchanged file costs an
// empty 304. Only the configured validators are kept.
import type { FoundationByNetwork, FoundationStatus } from './foundation'

type Network = 'mainnet' | 'testnet'

const FEED = {
  mainnet: { url: 'https://bucket.monadinfra.com/validator-data/mainnet.json', chainId: '143' },
  testnet: { url: 'https://bucket.monadinfra.com/validator-data/testnet.json', chainId: '10143' }
}

// A file that suddenly marks this share of the active set as failing is the
// Foundation's collector failing, not the validators: keep the previous one.
const MAX_FAILING_SHARE = 0.25

const CODE = /^[a-z0-9_]{1,40}$/
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/

interface FeedState {
  etag: Record<Network, string | null>
  validators: FoundationByNetwork
}

// On globalThis because Next.js bundles the poller and the route separately
const shared = globalThis as typeof globalThis & { monadoringFoundation?: FeedState }
const state = (shared.monadoringFoundation ??= {
  etag: { mainnet: null, testnet: null },
  validators: { mainnet: {}, testnet: {} }
})

export const foundationStatuses = (): FoundationByNetwork => state.validators

const secpKey = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/^0x/, '')

function readFile(feed: any, chainId: string, validatorIds: string[]): Record<string, FoundationStatus> {
  if (String(feed?.chain_id) !== chainId) throw new Error('unexpected chain_id')
  if (!Number.isSafeInteger(feed.generated_at_ts)) throw new Error('no generated_at_ts')
  if (!Array.isArray(feed.validators) || feed.validators.length === 0) throw new Error('no validators')

  const out: Record<string, FoundationStatus> = {}
  let active = 0
  let failing = 0
  for (const v of feed.validators) {
    const reasons: string[] = (Array.isArray(v?.compliance?.reasons) ? v.compliance.reasons : [])
      .map((r: { code?: unknown } | null) => r?.code)
      .filter((code: unknown) => typeof code === 'string' && CODE.test(code))
    if (v?.staking?.active === true) {
      active++
      if (reasons.includes('no_metrics') || reasons.includes('out_of_sync')) failing++
    }
    // Configured by numeric ID or secp key
    const id = validatorIds.find((c) => c === String(v?.id) || secpKey(c) === secpKey(v?.secp))
    if (!id) continue
    out[id] = {
      reasons,
      in_sync: v.metrics?.has_metrics === true && typeof v.metrics.in_sync === 'boolean' ? v.metrics.in_sync : null,
      expected_version: VERSION.test(String(feed.expected_version)) ? String(feed.expected_version) : null,
      generated_at: feed.generated_at_ts
    }
  }
  if (active > 0 && failing / active > MAX_FAILING_SHARE) {
    throw new Error(`${failing} of ${active} active validators failing at once`)
  }
  return out
}

export async function pollFoundation(network: Network, validatorIds: string[]): Promise<void> {
  const { url, chainId } = FEED[network]
  try {
    const etag = state.etag[network]
    const res = await fetch(url, {
      headers: etag ? { 'If-None-Match': etag } : {},
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000)
    })
    if (res.status === 304) return
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const feed = await res.json()
    // Remembered even if the file is rejected below: the same bytes stay rejected
    state.etag[network] = res.headers.get('etag')
    state.validators[network] = readFile(feed, chainId, validatorIds)
  } catch (err) {
    console.warn(`[Monadoring] Foundation data for ${network} not updated: ${(err as Error)?.message}`)
  }
}
