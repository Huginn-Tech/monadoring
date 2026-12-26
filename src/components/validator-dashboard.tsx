"use client"

import * as React from "react"
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from "react"
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes"
import { fetchBlockHeight, evaluateRpcHealth, parseRpcConfig, fetchUptimeStats, fetchHistory, type RpcHealthState, type ValidatorStatus } from "@/lib/api"
import { isStale, type FoundationByNetwork, type FoundationStatus } from "@/lib/foundation"

// ============ EXPORTS ============
export function ThemeProvider({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>
}

// ============ TYPES ============
type BlockStatus = "finalized" | "missed"

interface Block {
  height: number | null
  round: number
  status: BlockStatus
}

interface ValidatorState {
  id: string
  network: "mainnet" | "testnet"
  name: string
  moniker: string
  height: number
  uptime: number | null
  missed: number
  blocks: Block[]
  status: ValidatorStatus | "unknown"
}

interface RpcState {
  url: string
  name: string
  isOnline: boolean
  isPrimary: boolean
}

interface DashboardState {
  validators: ValidatorState[]
  mainnetRpcs: RpcState[]
  testnetRpcs: RpcState[]
  loading: boolean
  error: string | null
}

// ============ CONFIG ============
const CONFIG = {
  mainnetValidators: process.env.MAINNET_VALIDATORS || '',
  testnetValidators: process.env.TESTNET_VALIDATORS || '',
  mainnetRpcs: process.env.MAINNET_RPCS || '',
  testnetRpcs: process.env.TESTNET_RPCS || '',
}

// ============ CONSTANTS ============
// The RPC a browser last used, if it still exists in the configured list
// (the list can shrink after a redeploy) and storage is readable at all.
function readSavedRpcIndex(key: string, count: number): number {
  if (typeof window === 'undefined') return 0
  try {
    const saved = Number.parseInt(window.localStorage.getItem(key) ?? '', 10)
    return Number.isInteger(saved) && saved >= 0 && saved < count ? saved : 0
  } catch {
    return 0
  }
}

const DISPLAY_BLOCKS = 50
const RPC_CHECK_INTERVAL = 600000 // 10 minutes - for secondary RPCs liveliness check
const FOUNDATION_POLL_INTERVAL = 60000 // 1 minute - the source renews about every 5
const DATA_POLL_INTERVAL = 2000 // 2 seconds - for primary RPC height polling
const PRIMARY_RECOVERY_INTERVAL = 300000 // 5 minutes - check if primary is back online
const FAILOVER_THRESHOLD = 30 // After 30 polls (1 minute) of issues, failover to secondary

// ============ COMPONENTS ============
type RoundState = BlockStatus | "last" | "none"

const ROUND_LABEL: Record<RoundState, string> = {
  finalized: "Finalized",
  missed: "Missed",
  last: "Last Finalized",
  none: "No Data"
}

// Placed above its anchor and kept inside the content column. `after` is an
// element it must not cover, unless the screen is too narrow to avoid it.
function Tip({ anchor, after, onClose, children }: {
  anchor: () => Element | null | undefined
  after?: React.RefObject<HTMLElement | null>
  onClose: () => void
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = anchor()
    const column = document.querySelector(".rounds")
    if (!ref.current || !el || !column) return
    const a = el.getBoundingClientRect()
    const t = ref.current.getBoundingClientRect()
    const c = column.getBoundingClientRect()
    const min = after?.current && window.innerWidth > 760 ? after.current.getBoundingClientRect().right + 12 : c.left
    const x = Math.min(Math.max(min, a.left + a.width / 2 - t.width / 2), c.right - t.width)
    ref.current.style.transform = `translate(${Math.round(x)}px, ${Math.round(a.top - t.height - 8)}px)`
    ref.current.style.visibility = "visible"
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("scroll", onClose, { passive: true })
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("scroll", onClose)
      window.removeEventListener("keydown", onKey)
    }
  }, [onClose])

  return <div className="tip" role="tooltip" ref={ref}>{children}</div>
}

function useTip() {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return {
    open,
    close,
    // A tap keeps it open until the next tap elsewhere
    bind: {
      onPointerEnter: () => setOpen(true),
      onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType !== "touch") setOpen(false) },
      onFocus: () => setOpen(true),
      onBlur: close
    }
  }
}

function health(v: ValidatorState): { mark: string; text: string } {
  if (v.blocks.length === 0 || v.height === 0) return { mark: "none", text: "No data available" }
  if (v.blocks[v.blocks.length - 1].status === "finalized") return { mark: "", text: "Validator is online" }
  if (v.missed >= 50) return { mark: "crit", text: `Critical: ${v.missed} blocks missed in 24hr` }
  return { mark: "warn", text: `Timeout: last block missed (${v.missed} missed in 24hr)` }
}

function StatusDot({ validator }: { validator: ValidatorState }) {
  const ref = useRef<HTMLSpanElement>(null)
  const tip = useTip()
  const { mark, text } = health(validator)
  return (
    <>
      <span ref={ref} className={`dot ${mark}`} role="img" aria-label={text} {...tip.bind} />
      {tip.open && <Tip anchor={() => ref.current} onClose={tip.close}>{text}</Tip>}
    </>
  )
}

function RoundsRow({ validator: v }: { validator: ValidatorState }) {
  const [at, setAt] = useState<number | null>(null)
  const close = useCallback(() => setAt(null), [])
  const stripRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLSpanElement>(null)

  const lastFinalized = v.blocks.findLastIndex(b => b.status === "finalized")
  const rounds: { state: RoundState; block?: Block }[] = [
    ...Array.from({ length: DISPLAY_BLOCKS - v.blocks.length }, () => ({ state: "none" as const })),
    ...v.blocks.map((block, i) => ({ state: i === lastFinalized ? "last" as const : block.status, block }))
  ]
  const missed = v.blocks.filter(b => b.status === "missed").length
  const shown = at !== null ? rounds[at] : null

  const onKeyDown = (e: React.KeyboardEvent) => {
    const from = at ?? DISPLAY_BLOCKS
    const to = ({ ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: DISPLAY_BLOCKS - 1 } as Record<string, number>)[e.key]
    if (to === undefined) return
    e.preventDefault()
    setAt(Math.min(DISPLAY_BLOCKS - 1, Math.max(0, to)))
  }

  return (
    <div className="row">
      <div className="who">
        <StatusDot validator={v} />
        <b>{v.name}</b>
        <span className="mute" ref={nameRef}>{v.moniker}</span>
      </div>
      <div
        className="strip"
        ref={stripRef}
        tabIndex={0}
        role="group"
        aria-label={`${v.name}, last ${DISPLAY_BLOCKS} rounds: ${v.blocks.length - missed} finalized, ${missed} missed, ${DISPLAY_BLOCKS - v.blocks.length} no data`}
        onPointerLeave={(e) => { if (e.pointerType !== "touch") close() }}
        onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) setAt(DISPLAY_BLOCKS - 1) }}
        onBlur={close}
        onKeyDown={onKeyDown}
      >
        {rounds.map((r, i) => (
          <div key={i} className={`cell ${r.state}${i === at ? " on" : ""}`} onPointerEnter={() => setAt(i)}>
            <i className="mark" />
          </div>
        ))}
      </div>
      {at !== null && shown && (
        <Tip anchor={() => stripRef.current?.children[at]} after={nameRef} onClose={close}>
          <div className="round">
            <b className={shown.state}><i className="mark" />{ROUND_LABEL[shown.state]}</b>
            {shown.block && (
              <>
                <span>Height<em>{shown.block.height !== null ? formatNumber(shown.block.height) : "N/A"}</em></span>
                <span>Round<em>{formatNumber(shown.block.round)}</em></span>
              </>
            )}
          </div>
        </Tip>
      )}
    </div>
  )
}

const formatNumber = (n: number) => n.toLocaleString("en-US")

function Stat({ label, className = "", title, children }: {
  label: string
  className?: string
  title?: string
  children: React.ReactNode
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={className} title={title}>{children}</dd>
    </div>
  )
}

function RpcStat({ rpcs }: { rpcs: RpcState[] }) {
  const ref = useRef<HTMLButtonElement>(null)
  const tip = useTip()
  if (rpcs.length === 0) return <Stat label="RPC" className="mute">-</Stat>

  const online = rpcs.filter(r => r.isOnline).length
  return (
    <Stat label="RPC" className={online === rpcs.length ? "" : online > 0 ? "warn-t" : "bad"}>
      <button type="button" className="rpc" ref={ref} {...tip.bind}>{online}/{rpcs.length}</button>
      {tip.open && (
        <Tip anchor={() => ref.current} onClose={tip.close}>
          <div className="rpcs">
            {rpcs.map((r) => (
              <React.Fragment key={r.url}>
                <span>{r.name}{r.isPrimary && <small>Primary</small>}</span>
                <span className={r.isOnline ? "mute" : "bad"}>{r.isOnline ? "Online" : "Offline"}</span>
              </React.Fragment>
            ))}
          </div>
        </Tip>
      )}
    </Stat>
  )
}

// Hidden when the Foundation does not list the validator.
function NodeSyncStat({ foundation }: { foundation?: FoundationStatus }) {
  if (!foundation) return null
  const [text, className] =
    foundation.in_sync === null ? ["No metrics", "mute"] : foundation.in_sync ? ["In sync", ""] : ["Out of sync", "bad"]
  return isStale(foundation)
    ? <Stat label="Node Sync" className="mute" title={`Last updated ${new Date(foundation.generated_at * 1000).toUTCString()}`}>{text}</Stat>
    : <Stat label="Node Sync" className={className}>{text}</Stat>
}

function ValidatorCard({ validator: v, rpcs, foundation: f, showMoniker }: {
  validator: ValidatorState
  rpcs: RpcState[]
  foundation?: FoundationStatus
  showMoniker: boolean
}) {
  const live = v.height > 0
  const uptime = live ? v.uptime : null
  const updateTo = f && !isStale(f) && f.reasons.includes("wrong_version") ? f.expected_version : null
  return (
    <article className="surface card">
      <h2>
        {v.name}
        {showMoniker && <span>{v.moniker}</span>}
        {v.status !== "unknown" && (
          <span className={`set ${v.status === "active" ? "" : "bad"}`}>{v.status === "active" ? "Active" : "Inactive"}</span>
        )}
        {updateTo && <span className="set warn-t">Update to {updateTo}</span>}
      </h2>
      <dl className="cols">
        <Stat label="Block Height">{live ? formatNumber(v.height) : "-"}</Stat>
        <Stat label="Validator Uptime (24h)" className={uptime === null ? "mute" : uptime >= 99 ? "" : uptime >= 95 ? "warn-t" : "bad"}>
          {uptime === null ? "-" : `${uptime.toFixed(2)}%`}
        </Stat>
        <Stat label="Missed Blocks" className={uptime !== null && v.missed > 0 ? "bad" : ""}>
          {uptime === null ? "-" : formatNumber(v.missed)}
        </Stat>
        <RpcStat rpcs={rpcs} />
        <NodeSyncStat foundation={f} />
      </dl>
    </article>
  )
}

function Header({ error }: { error: string | null }) {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <header>
      <h1>Monadoring Dashboard</h1>
      {error && <span className="error">{error}</span>}
      <div className="tools">
        <ul className="legend">
          {(Object.keys(ROUND_LABEL) as RoundState[]).map((s) => (
            <li key={s} className={s}><i className="mark" />{ROUND_LABEL[s]}</li>
          ))}
        </ul>
        <button className="icon-btn" type="button" aria-label="Switch theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          <svg className="sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </svg>
          <svg className="moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
            <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" />
          </svg>
        </button>
      </div>
    </header>
  )
}

function Footer() {
  return (
    <footer>
      <a href="https://monval.huginn.tech/monad-validator-api" target="_blank" rel="noopener noreferrer">Validator API</a>
      <a href="https://github.com/Huginn-Tech/monadoring" target="_blank" rel="noopener noreferrer">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.5 11.5 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12Z" />
        </svg>
        GitHub
      </a>
    </footer>
  )
}

// ============ MAIN ============
export function ValidatorDashboard() {
  const [state, setState] = useState<DashboardState>({
    validators: [],
    mainnetRpcs: [],
    testnetRpcs: [],
    loading: true,
    error: null
  })

  // Kept when a request fails; the card greys it once it is too old
  const [foundation, setFoundation] = useState<FoundationByNetwork | null>(null)
  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/foundation")
        if (res.ok) setFoundation(await res.json())
      } catch {}
    }
    load()
    const interval = setInterval(load, FOUNDATION_POLL_INTERVAL)
    return () => clearInterval(interval)
  }, [])

  const mainnetRpcConfigs = useMemo(() => parseRpcConfig(CONFIG.mainnetRpcs), [])
  const testnetRpcConfigs = useMemo(() => parseRpcConfig(CONFIG.testnetRpcs), [])

  const [activeMainnetRpcIndex, setActiveMainnetRpcIndex] = useState(() =>
    readSavedRpcIndex('monadoring_mainnet_rpc', mainnetRpcConfigs.length)
  )
  const [activeTestnetRpcIndex, setActiveTestnetRpcIndex] = useState(() =>
    readSavedRpcIndex('monadoring_testnet_rpc', testnetRpcConfigs.length)
  )

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('monadoring_mainnet_rpc', activeMainnetRpcIndex.toString())
    }
  }, [activeMainnetRpcIndex])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('monadoring_testnet_rpc', activeTestnetRpcIndex.toString())
    }
  }, [activeTestnetRpcIndex])

  const mainnetRpcsRef = useRef<RpcState[]>([])
  const testnetRpcsRef = useRef<RpcState[]>([])

  const lastMainnetHeightRef = useRef<number>(0)
  const lastTestnetHeightRef = useRef<number>(0)
  const mainnetIssueCountRef = useRef<number>(0)
  const testnetIssueCountRef = useRef<number>(0)

  // Last seen height per RPC, so an endpoint that answers but never advances
  // is reported as offline instead of healthy
  const rpcHealthStatesRef = useRef<Map<string, RpcHealthState>>(new Map())

  const checkAllRpcs = useCallback(async () => {
    const probeAll = (configs: { url: string; name: string }[], activeIndex: number) =>
      Promise.all(configs.map(async (rpc, i) => {
        const height = await fetchBlockHeight(rpc.url, 5000)
        const { healthy, state } = evaluateRpcHealth(rpcHealthStatesRef.current.get(rpc.url), height)
        rpcHealthStatesRef.current.set(rpc.url, state)

        return {
          url: rpc.url,
          name: rpc.name,
          isOnline: healthy,
          isPrimary: i === activeIndex
        }
      }))

    const [mainnetResults, testnetResults] = await Promise.all([
      probeAll(mainnetRpcConfigs, activeMainnetRpcIndex),
      probeAll(testnetRpcConfigs, activeTestnetRpcIndex)
    ])

    mainnetRpcsRef.current = mainnetResults
    testnetRpcsRef.current = testnetResults

    setState(prev => ({
      ...prev,
      mainnetRpcs: mainnetResults,
      testnetRpcs: testnetResults
    }))
  }, [mainnetRpcConfigs, testnetRpcConfigs, activeMainnetRpcIndex, activeTestnetRpcIndex])

  const updateRpcDisplayState = useCallback((
    network: "mainnet" | "testnet",
    failedIndex: number,
    newActiveIndex: number,
    isRecovery: boolean = false
  ) => {
    setState(prev => {
      const oldRpcs = network === "mainnet" ? prev.mainnetRpcs : prev.testnetRpcs

      const rpcs = oldRpcs.map((rpc, i) => {
        let isOnline = rpc.isOnline

        if (isRecovery) {
          if (i === newActiveIndex) {
            isOnline = true
          }
        } else {
          if (i === failedIndex) {
            isOnline = false
          }
        }

        return {
          ...rpc,
          isOnline,
          isPrimary: i === newActiveIndex
        }
      })

      return {
        ...prev,
        ...(network === "mainnet" ? { mainnetRpcs: rpcs } : { testnetRpcs: rpcs })
      }
    })
  }, [])

  // Switching RPCs here only keeps the dashboard showing live data. Failover and
  // recovery alerts are sent from src/instrumentation.ts, which runs on the server
  // whether or not anyone has this page open.
  const fetchCurrentHeight = useCallback(async (network: "mainnet" | "testnet"): Promise<number> => {
    const rpcConfigs = network === "mainnet" ? mainnetRpcConfigs : testnetRpcConfigs
    const activeIndex = network === "mainnet" ? activeMainnetRpcIndex : activeTestnetRpcIndex
    const setActiveIndex = network === "mainnet" ? setActiveMainnetRpcIndex : setActiveTestnetRpcIndex
    const lastHeightRef = network === "mainnet" ? lastMainnetHeightRef : lastTestnetHeightRef
    const issueCountRef = network === "mainnet" ? mainnetIssueCountRef : testnetIssueCountRef

    if (rpcConfigs.length === 0) return 0

    const height = await fetchBlockHeight(rpcConfigs[activeIndex].url)

    const hasIssue = height === 0 || height === lastHeightRef.current

    if (hasIssue) {
      issueCountRef.current++

      if (issueCountRef.current < FAILOVER_THRESHOLD) {
        return lastHeightRef.current || height
      }

      const reason = height === 0 ? 'offline' : `stale (stuck at ${height})`
      console.log(`[Monadoring] ${network} RPC ${reason} for 1 minute, trying failover...`)

      for (let i = 1; i < rpcConfigs.length; i++) {
        const nextIndex = (activeIndex + i) % rpcConfigs.length
        const fallbackHeight = await fetchBlockHeight(rpcConfigs[nextIndex].url)
        const isValidFallback = height === 0
          ? fallbackHeight > 0
          : fallbackHeight > 0 && fallbackHeight > height

        if (isValidFallback) {
          console.log(`[Monadoring] ${network} switched to ${rpcConfigs[nextIndex].name} (height: ${fallbackHeight})`)
          updateRpcDisplayState(network, activeIndex, nextIndex)
          setActiveIndex(nextIndex)
          lastHeightRef.current = fallbackHeight
          issueCountRef.current = 0
          return fallbackHeight
        }
      }

      return height === 0 ? lastHeightRef.current : height
    }

    issueCountRef.current = 0
    lastHeightRef.current = height
    return height
  }, [mainnetRpcConfigs, testnetRpcConfigs, activeMainnetRpcIndex, activeTestnetRpcIndex, updateRpcDisplayState])

  const fetchData = useCallback(async () => {
    const mainnetIds = CONFIG.mainnetValidators.split(",").map(s => s.trim()).filter(Boolean)
    const testnetIds = CONFIG.testnetValidators.split(",").map(s => s.trim()).filter(Boolean)

    try {
      const [mainnetHeight, testnetHeight] = await Promise.all([
        fetchCurrentHeight("mainnet"),
        fetchCurrentHeight("testnet")
      ])

      const load = async (id: string, network: "mainnet" | "testnet", height: number): Promise<ValidatorState> => {
        const [histData, uptimeData] = await Promise.all([
          fetchHistory(id, network, DISPLAY_BLOCKS),
          fetchUptimeStats(id, network)
        ])
        return {
          id,
          network,
          name: network === "mainnet" ? "Monad Mainnet" : "Monad Testnet",
          moniker: histData?.validatorName || "-",
          height,
          uptime: uptimeData?.uptime_percent ?? null,
          missed: uptimeData?.timeout_count || 0,
          blocks: (histData?.history ?? []).slice(0, DISPLAY_BLOCKS).reverse().map(h => ({
            height: h.height,
            round: h.round,
            status: h.status === "timeout" ? "missed" : "finalized"
          })),
          status: uptimeData?.status ?? "unknown"
        }
      }

      const validators: ValidatorState[] = []
      for (const id of mainnetIds) validators.push(await load(id, "mainnet", mainnetHeight))
      for (const id of testnetIds) validators.push(await load(id, "testnet", testnetHeight))

      if (testnetIds.length === 0) {
        validators.push({
          id: "-",
          network: "testnet",
          name: "Monad Testnet",
          moniker: "-",
          height: 0,
          uptime: null,
          missed: 0,
          blocks: [],
          status: "unknown"
        })
      }

      setState(prev => ({
        ...prev,
        validators,
        loading: false,
        error: null
      }))
    } catch (err) {
      console.error("Fetch error:", err)
      setState(prev => ({
        ...prev,
        error: "Connection error",
        loading: false
      }))
    }
  }, [fetchCurrentHeight])

  useEffect(() => {
    checkAllRpcs()
    const interval = setInterval(checkAllRpcs, RPC_CHECK_INTERVAL)
    return () => clearInterval(interval)
  }, [checkAllRpcs])

  useEffect(() => {
    const checkPrimaryRecovery = async () => {
      if (activeMainnetRpcIndex !== 0 && mainnetRpcConfigs.length > 0) {
        const primaryHeight = await fetchBlockHeight(mainnetRpcConfigs[0].url)
        if (primaryHeight > 0 && primaryHeight > lastMainnetHeightRef.current) {
          console.log(`[Monadoring] Mainnet primary recovered (height: ${primaryHeight}), switching back`)
          updateRpcDisplayState("mainnet", activeMainnetRpcIndex, 0, true)
          setActiveMainnetRpcIndex(0)
          lastMainnetHeightRef.current = primaryHeight
          mainnetIssueCountRef.current = 0
        }
      }
      if (activeTestnetRpcIndex !== 0 && testnetRpcConfigs.length > 0) {
        const primaryHeight = await fetchBlockHeight(testnetRpcConfigs[0].url)
        if (primaryHeight > 0 && primaryHeight > lastTestnetHeightRef.current) {
          console.log(`[Monadoring] Testnet primary recovered (height: ${primaryHeight}), switching back`)
          updateRpcDisplayState("testnet", activeTestnetRpcIndex, 0, true)
          setActiveTestnetRpcIndex(0)
          lastTestnetHeightRef.current = primaryHeight
          testnetIssueCountRef.current = 0
        }
      }
    }

    const interval = setInterval(checkPrimaryRecovery, PRIMARY_RECOVERY_INTERVAL)
    return () => clearInterval(interval)
  }, [activeMainnetRpcIndex, activeTestnetRpcIndex, mainnetRpcConfigs, testnetRpcConfigs, updateRpcDisplayState])

  useEffect(() => {
    let mounted = true

    async function poll() {
      if (mounted) await fetchData()
    }

    poll()
    const interval = setInterval(poll, DATA_POLL_INTERVAL)

    return () => {
      mounted = false
      clearInterval(interval)
    }
  }, [fetchData])

  if (state.loading && state.validators.length === 0) {
    return <div className="loading" role="status" aria-label="Loading" />
  }

  return (
    <div className="wrap">
      <Header error={state.error} />
      <main>
        <section className="surface rounds" aria-label={`Last ${DISPLAY_BLOCKS} rounds`}>
          {state.validators.map(v => <RoundsRow key={`${v.network}-${v.id}`} validator={v} />)}
        </section>
        <section aria-label="Validators">
          {state.validators.map(v => (
            <ValidatorCard
              key={`${v.network}-${v.id}`}
              validator={v}
              rpcs={v.network === "mainnet" ? state.mainnetRpcs : state.testnetRpcs}
              foundation={foundation?.[v.network][v.id]}
              showMoniker={state.validators.filter(o => o.network === v.network).length > 1}
            />
          ))}
        </section>
      </main>
      <Footer />
    </div>
  )
}
