/** Live Etherscan V2 chain catalogue, cached locally with a small offline fallback. */
import fs from 'node:fs'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { writeJsonAtomic } from './settings-store.js'
import { fetchWithTimeout } from './util.js'

export const CHAINLIST_URL = 'https://api.etherscan.io/v2/chainlist'
export const CHAIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000
export const CHAIN_FALLBACK_TTL_MS = 5 * 60 * 1000

export const NATIVE_SYMBOLS = {
  1: 'ETH', 11155111: 'ETH', 560048: 'ETH',
  137: 'POL', 80002: 'POL',
  42161: 'ETH', 421614: 'ETH',
  59144: 'ETH', 59141: 'ETH',
  199: 'BTT', 1029: 'BTT',
  42220: 'CELO', 11142220: 'CELO',
  252: 'FRAX', 2523: 'FRAX',
  5000: 'MNT', 5003: 'MNT',
  50: 'XDC', 51: 'XDC',
  480: 'WLD', 4801: 'WLD',
  146: 'S', 14601: 'S',
  130: 'UNI', 1301: 'UNI',
  80094: 'BERA', 80069: 'BERA',
  143: 'MON', 10143: 'MON',
  747474: 'KAT', 737373: 'KAT',
  1329: 'SEI', 1328: 'SEI',
}

const FALLBACK_RAW = [
  { chainname: 'Ethereum Mainnet', chainid: '1', blockexplorer: 'https://etherscan.io/', comment: 'Free-tier available' },
  { chainname: 'Polygon Mainnet', chainid: '137', blockexplorer: 'https://polygonscan.com/', comment: 'Free-tier available' },
  { chainname: 'Arbitrum One Mainnet', chainid: '42161', blockexplorer: 'https://arbiscan.io/', comment: 'Free-tier available' },
  { chainname: 'Linea Mainnet', chainid: '59144', blockexplorer: 'https://lineascan.build/', comment: 'Free-tier available' },
  { chainname: 'Celo Mainnet', chainid: '42220', blockexplorer: 'https://celoscan.io/', comment: 'Free-tier available' },
  { chainname: 'Mantle Mainnet', chainid: '5000', blockexplorer: 'https://mantlescan.xyz/', comment: 'Free-tier available' },
  { chainname: 'XDC Mainnet', chainid: '50', blockexplorer: 'https://xdcscan.com/', comment: 'Free-tier available' },
  { chainname: 'Unichain Mainnet', chainid: '130', blockexplorer: 'https://uniscan.xyz/', comment: 'Free-tier available' },
  { chainname: 'Sepolia Testnet', chainid: '11155111', blockexplorer: 'https://sepolia.etherscan.io/', comment: 'Free-tier available' },
]

/** Normalize one live or fallback chainlist row. */
export function normalizeChain(raw) {
  const id = Number(raw?.chainid)
  const name = typeof raw?.chainname === 'string' ? raw.chainname : `Chain ${raw?.chainid}`
  const comment = typeof raw?.comment === 'string' ? raw.comment : ''
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const tier = /free/i.test(comment) ? 'free' : /paid/i.test(comment) ? 'paid' : 'unknown'
  const testnet = /testnet|sepolia|hoodi|amoy|apothem|bokuto|bepolia|insectarium/i.test(name)
  return {
    id,
    name,
    network: testnet ? 'testnet' : 'mainnet',
    tier,
    free: tier === 'free',
    paid: tier === 'paid',
    explorer: typeof raw?.blockexplorer === 'string' ? raw.blockexplorer.replace(/\/+$/, '') : '',
    symbol: NATIVE_SYMBOLS[id] ?? '原生代币',
    tierNote: comment || 'tier not reported',
  }
}

export function normalizeChainList(rows) {
  const seen = new Set()
  const chains = []
  for (const raw of Array.isArray(rows) ? rows : []) {
    const chain = normalizeChain(raw)
    if (!chain || seen.has(chain.id)) continue
    seen.add(chain.id)
    chains.push(chain)
  }
  chains.sort((a, b) => {
    if (a.network !== b.network) return a.network === 'mainnet' ? -1 : 1
    if (a.free !== b.free) return a.free ? -1 : 1
    if (a.tier !== b.tier) return a.tier === 'unknown' ? 1 : b.tier === 'unknown' ? -1 : 0
    return a.name.localeCompare(b.name, 'en')
  })
  return chains
}

export const FALLBACK_CHAINS = normalizeChainList(FALLBACK_RAW)

export class ChainCatalog {
  constructor(file, options = {}) {
    this.file = file
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.now = options.now ?? Date.now
    this.ttlMs = options.ttlMs ?? CHAIN_CACHE_TTL_MS
    this.fallbackTtlMs = Math.min(this.ttlMs, CHAIN_FALLBACK_TTL_MS)
    this.chains = null
    this.fetchedAt = 0
    this.source = 'none'
    this.warning = undefined
    this.pending = null
    if (existsSync(file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (Array.isArray(raw.chains) && Number.isFinite(raw.fetchedAt)) {
          const chains = normalizeChainList(raw.chains.map(chain => ({
            chainid: chain.id,
            chainname: chain.name,
            blockexplorer: chain.explorer,
            comment: chain.tier === 'free' ? 'Free-tier available' : chain.tier === 'paid' ? 'Paid Plan required' : '',
          })))
          if (chains.length > 0) {
            this.chains = chains
            this.fetchedAt = raw.fetchedAt
            this.source = 'cache'
          }
        }
      } catch { /* an unreadable cache falls through to the live list */ }
    }
  }

  async get({ force = false, signal } = {}) {
    const now = this.now()
    const activeTtl = this.source === 'fallback' ? this.fallbackTtlMs : this.ttlMs
    if (!force && this.chains && now - this.fetchedAt < activeTtl) {
      return { chains: this.chains, source: this.source, fetchedAt: this.fetchedAt, warning: this.warning }
    }
    // Share one in-flight fetch between the settings page, background polling and Agent tools.
    if (this.pending) return this.pending
    this.pending = (async () => {
      try {
        const response = await fetchWithTimeout(this.fetchImpl, CHAINLIST_URL, {
          method: 'GET',
          headers: { accept: 'application/json' },
        }, { timeoutMs: 15000, signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const payload = await response.json()
        // The live endpoint returns { totalcount, result } without the status/message
        // envelope used by other Etherscan endpoints. Accept both documented shapes.
        const rows = Array.isArray(payload?.result) ? payload.result : null
        if (rows === null) {
          throw new Error(typeof payload?.message === 'string' ? payload.message : 'invalid chainlist response')
        }
        const chains = normalizeChainList(rows)
        if (chains.length === 0) throw new Error('empty chainlist')
        this.chains = chains
        this.fetchedAt = now
        this.source = 'live'
        this.warning = undefined
        try {
          await writeJsonAtomic(this.file, { fetchedAt: now, chains })
        } catch { /* cache persistence is best effort */ }
        return { chains, source: 'live', fetchedAt: now }
      } catch (error) {
        if (signal?.aborted) throw error
        if (this.chains) {
          this.source = 'stale'
          this.warning = `Etherscan 链列表刷新失败，正在使用本地缓存：${error?.message ?? '网络错误'}`
          return { chains: this.chains, source: 'stale', fetchedAt: this.fetchedAt, warning: this.warning }
        }
        const fetchedAt = now
        this.chains = FALLBACK_CHAINS
        this.fetchedAt = fetchedAt
        this.source = 'fallback'
        this.warning = `无法获取 Etherscan 实时链列表，正在使用内置的免费链子集：${error?.message ?? '网络错误'}`
        return { chains: FALLBACK_CHAINS, source: 'fallback', fetchedAt, warning: this.warning }
      } finally {
        this.pending = null
      }
    })()
    return this.pending
  }
}

export function findChain(chains, chainId) {
  return chains.find(chain => chain.id === chainId)
}
