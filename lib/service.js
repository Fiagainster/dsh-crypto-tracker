/** Application operations shared by the Agent tools and the Browser settings routes. */
import fs from 'node:fs'
import { existsSync } from 'node:fs'
import { CryptoTrackerError, errorInfo } from './errors.js'
import { EtherscanClient, ETHERSCAN_TEST_ADDRESS } from './etherscan.js'
import { MetaSleuthClient, METASLEUTH_TEST_ADDRESS, normalizeLabel } from './metasleuth.js'
import {
  BlockscoutClient, BLOCKSCOUT_TEST_ADDRESS, blockscoutTxToFlowRow, blockscoutTokenTransferToFlowRow,
  blockscoutInternalToFlowRow, normalizeBlockscoutAddress, normalizeBlockscoutTransactionDecoding,
} from './blockscout.js'
import { ChainCatalog, findChain } from './chain-catalog.js'
import { aggregateFlows, normalizeNormalTx, normalizeTokenTransfer, normalizeTransaction } from './analysis.js'
import { PriceClient, coinIdForAsset, usdAmount, solanaCoinId, tronCoinId } from './pricing.js'
import {
  HeliusClient, isSolanaAddress, requireSolanaAddress, normalizeSolanaTransfer, filterSolanaTransfers,
  SOLANA_NATIVE_MINT, SOLANA_WRAPPED_SOL_MINT,
} from './helius.js'
import {
  TronGridClient, isTronAddress, requireTronAddress, normalizeTronTransfer, normalizeTronNativeTransfers, filterTronTransfers,
  TRONGRID_TEST_CONTRACT, TRON_BALANCE_META_LIMIT,
} from './tron.js'
import {
  MempoolClient, requireBitcoinAddress, normalizeBitcoinTransaction, filterBitcoinTransactions,
  normalizeBitcoinUtxo, isBitcoinAddress, BITCOIN_PRICE_ID,
} from './bitcoin.js'
import { CrossChainClient, normalizeLiFiStatus } from './crosschain.js'
import {
  GoPlusClient, TokenSecurityCache, normalizeTokenSecurity, GOPLUS_CAVEATS,
  GOPLUS_TOKEN_SECURITY_TTL_MS, GOPLUS_TAX_SIGNAL_THRESHOLD_PERCENT, normalizeSolanaTokenSecurity,
} from './goplus.js'
import { formatUnits, optionalInteger, requireAddress, requireTxHash, isEvmAddress } from './util.js'
import { writeJsonAtomic } from './settings-store.js'
import { BLOCKSCOUT_DAILY_CREDITS, ETHERSCAN_DAILY_LIMIT, ETHERSCAN_RATE_PER_SECOND } from './usage-store.js'

export const CREDENTIAL_REFS = {
  etherscan: 'CRYPTO_TRACKER_ETHERSCAN_API_KEY',
  blockscout: 'CRYPTO_TRACKER_BLOCKSCOUT_API_KEY',
  helius: 'CRYPTO_TRACKER_HELIUS_API_KEY',
  trongrid: 'CRYPTO_TRACKER_TRONGRID_API_KEY',
  metasleuthKey: 'CRYPTO_TRACKER_METASLEUTH_API_KEY',
  metasleuthSecret: 'CRYPTO_TRACKER_METASLEUTH_API_SECRET',
}

export const LABEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const FLOW_SCAN_LIMIT = 200
const MAX_PRICED_ASSETS = 60

export const METASLEUTH_SLUGS = {
  1: 'ethereum',
  56: 'bsc',
  137: 'polygon',
  42161: 'arbitrum',
  10: 'optimism',
  43114: 'avalanche',
  8453: 'base',
  59144: 'linea',
  5000: 'mantle',
}

function labelCacheKey(chainId, address) {
  // EVM addresses are case-insensitive; Solana/Tron/Bitcoin Base58 strings are not.
  const value = typeof chainId === 'number' && chainId > 0 ? String(address).toLowerCase() : String(address)
  return `${chainId}:${value}`
}

function labelFamilyForChainId(chainId) {
  if (chainId === -3) return 'solana'
  if (chainId === -2) return 'tron'
  if (chainId === -1) return 'bitcoin'
  return 'evm'
}

function addressFamily(value) {
  if (isEvmAddress(value)) return 'evm'
  if (isTronAddress(value)) return 'tron'
  if (isSolanaAddress(value)) return 'solana'
  if (isBitcoinAddress(value)) return 'bitcoin'
  return null
}

export class LabelCache {
  constructor(file, options = {}) {
    this.file = file
    this.now = options.now ?? Date.now
    this.ttlMs = options.ttlMs ?? LABEL_CACHE_TTL_MS
    this.queue = Promise.resolve()
    this.entries = {}
    if (existsSync(file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) {
          this.entries = raw.entries
        }
      } catch { this.entries = {} }
    }
  }

  size() {
    return Object.keys(this.entries).length
  }

  get(chainId, address) {
    const key = labelCacheKey(chainId, address)
    const entry = this.entries[key]
    if (!entry || typeof entry !== 'object') return null
    if (!Number.isFinite(entry.cachedAt) || this.now() - entry.cachedAt >= this.ttlMs) {
      delete this.entries[key]
      void this._persist()
      return null
    }
    return { label: structuredClone(entry.label), cachedAt: entry.cachedAt }
  }

  async set(chainId, address, label) {
    const key = labelCacheKey(chainId, address)
    this.entries[key] = { cachedAt: this.now(), label: structuredClone(label) }
    for (const [entryKey, entry] of Object.entries(this.entries)) {
      if (!entry || !Number.isFinite(entry.cachedAt) || this.now() - entry.cachedAt >= this.ttlMs) delete this.entries[entryKey]
    }
    await this._persist()
  }

  async _persist() {
    const snapshot = { version: 1, entries: structuredClone(this.entries) }
    const task = this.queue.then(() => writeJsonAtomic(this.file, snapshot))
    this.queue = task.catch(() => {})
    try { await task } catch { /* cache persistence is best effort */ }
  }

  async clear() {
    this.entries = {}
    await this._persist()
  }
}

function requireBoolean(value, name, defaultValue = false) {
  if (value === undefined || value === null) return defaultValue
  if (typeof value !== 'boolean') throw new CryptoTrackerError('INVALID_ARGUMENT', `${name} 必须是布尔值`)
  return value
}

function requireEnum(value, name, allowed, defaultValue) {
  if (value === undefined || value === null || value === '') return defaultValue
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new CryptoTrackerError('INVALID_ARGUMENT', `${name} 必须是 ${allowed.join(' / ')} 之一`)
  }
  return value
}

function requireString(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new CryptoTrackerError('INVALID_ARGUMENT', `${name} 必须是非空字符串`)
  return value
}

function optionalAssetFilter(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new CryptoTrackerError('INVALID_ARGUMENT', 'asset 必须是代币符号、合约地址、mint 或 native 字符串')
  const trimmed = value.trim()
  return trimmed || null
}

function priceSummary(price) {
  return {
    usd: price.price,
    source: 'defillama',
    ...(typeof price.symbol === 'string' ? { symbol: price.symbol } : {}),
    ...(Number.isFinite(price.timestamp) ? { timestamp: price.timestamp } : {}),
    ...(Number.isFinite(price.confidence) ? { confidence: price.confidence } : {}),
  }
}

const CAPABILITY_PROVIDER_LABELS = {
  etherscan: 'Etherscan', blockscout: 'Blockscout', metasleuth: 'MetaSleuth',
  helius: 'Helius（Solana）', trongrid: 'TronGrid（Tron）',
}

function providerRemedies(ids, providers) {
  const actions = ids.map(id => {
    const provider = providers[id]
    const label = id === 'helius' ? 'Helius' : id === 'trongrid' ? 'TronGrid' : CAPABILITY_PROVIDER_LABELS[id]
    return provider.configured
      ? { verb: '在设置中启用', label }
      : { verb: '配置', label }
  })
  const verbs = [...new Set(actions.map(action => action.verb))]
  if (verbs.length === 1) return `${actions[0].verb} ${actions.map(action => action.label).join(' 或 ')}`
  return actions.map(action => `${action.verb} ${action.label}`).join('，或 ')
}

/**
 * Explain which tools work with the current keys and platform switches.
 * Only booleans are read here; no secret value is ever returned.
 */
export function buildCapabilities(settings, configured) {
  const platforms = settings?.platforms ?? {}
  const keys = {
    etherscan: 'etherscanKey', blockscout: 'blockscoutKey', metasleuth: 'metasleuthKey',
    helius: 'heliusKey', trongrid: 'trongridKey',
  }
  const providers = {}
  for (const id of Object.keys(keys)) {
    const key = keys[id]
    const configuredFlag = Boolean(configured?.[key])
    const enabled = platforms[id] !== false
    providers[id] = { configured: configuredFlag, enabled, ready: configuredFlag && enabled }
  }
  const single = (id, note) => {
    const provider = providers[id]
    return {
      available: provider.ready,
      requires: [keys[id]],
      ...(provider.ready ? {} : {
        ...(provider.configured ? {} : { missingKeys: [keys[id]] }),
        ...(provider.enabled ? {} : { disabledPlatforms: [id] }),
      }),
      note,
    }
  }
  const evmSources = ['etherscan', 'blockscout']
  const flowSources = Object.fromEntries(evmSources.map(id => [id, providers[id]]))
  const flowAvailable = evmSources.some(id => providers[id].ready)
  const flowTools = {
    available: flowAvailable,
    sources: flowSources,
    preferredSource: providers.blockscout.ready ? 'blockscout' : providers.etherscan.ready ? 'etherscan' : null,
    keylessEnrichment: ['defillama', 'goplus'],
    ...(flowAvailable ? {} : {
      missingKeys: evmSources.filter(id => !providers[id].configured).map(id => keys[id]),
      disabledPlatforms: evmSources.filter(id => !providers[id].enabled),
    }),
    note: 'EVM 资金流可用 Etherscan 或 Blockscout；Blockscout 已就绪时优先用它分页，失败才回退 Etherscan。DefiLlama 与 GoPlus 不需要 Key，但只在存在 EVM 数据源时作为增强项使用。',
  }
  // Bitcoin via the keyless mempool.space API makes the router available even
  // when no keyed provider is configured.
  const addressAvailable = true
  const tools = {
    crypto_track_wallet: single('etherscan', 'EVM 余额与最近普通交易/ERC-20 转账；可选 MetaSleuth 标签。'),
    crypto_track_transactions: single('etherscan', 'EVM 普通交易分页。'),
    crypto_track_token_flows: flowTools,
    crypto_track_transaction: single('etherscan', 'EVM 单笔交易、回执与日志摘要；Blockscout 可用时默认附带 ABI/日志解码。'),
    crypto_track_labels: single('metasleuth', 'EVM/Solana/Tron/Bitcoin 地址标签；MetaSleuth Address Label API。'),
    crypto_track_solana: single('helius', 'Solana 余额与最近代币/SOL 转账；余额可用免费 DefiLlama 估值，并可附带 GoPlus Solana 安全信号。'),
    crypto_track_tron: single('trongrid', 'Tron TRX/TRC-20 余额、已确认 TRC-20 转账与原生 TRX 转账；余额可用免费 DefiLlama 估值，并可附带 GoPlus Tron 安全信号。'),
    crypto_track_address: {
      available: addressAvailable,
      families: {
        evm: providers.etherscan.ready, solana: providers.helius.ready,
        tron: providers.trongrid.ready, bitcoin: true,
      },
      note: '按地址格式自动选择 EVM（需要 Etherscan）、Solana（Helius）、Tron（TronGrid）或 Bitcoin（mempool.space，无需 Key）。',
    },
    crypto_track_bitcoin: {
      available: true,
      requires: [],
      note: 'Bitcoin 主网余额、最近交易与可选 UTXO（mempool.space 公共 API，无需 Key；公共实例有限流）。',
    },
    crypto_track_cross_chain: {
      available: true,
      requires: [],
      note: '按源交易哈希查询 LI.FI 与 LayerZero 的跨链状态（无需 Key；仅覆盖各自索引的桥/路由）。',
    },
    crypto_track_usage: { available: true, requires: [], note: '只读本地设置与用量，永远可用。' },
  }
  const availableTools = Object.keys(tools).filter(name => tools[name].available)
  const unavailableTools = Object.keys(tools).filter(name => !tools[name].available)
  const readyProviders = Object.keys(providers).filter(id => providers[id].ready)
  const configuredProviders = Object.keys(providers).filter(id => providers[id].configured)
  const nextSteps = []
  if (!providers.etherscan.ready && !providers.blockscout.ready) {
    nextSteps.push(`${providerRemedies(['etherscan', 'blockscout'], providers)}，解锁 EVM 钱包、交易与资金流查询。`)
  } else if (!providers.etherscan.ready) {
    nextSteps.push(`仅 Blockscout 就绪时 EVM 资金流可用；要使用钱包、普通交易和单笔交易，请再${providers.etherscan.configured ? '启用' : '配置'} Etherscan。`)
  }
  if (!providers.helius.ready) nextSteps.push(`可选：${providers.helius.configured ? '在设置中启用' : '配置'} Helius 以解锁 Solana 查询。`)
  if (!providers.trongrid.ready) nextSteps.push(`可选：${providers.trongrid.configured ? '在设置中启用' : '配置'} TronGrid 以解锁 Tron 查询。`)
  if (!providers.metasleuth.ready) nextSteps.push(`可选：${providers.metasleuth.configured ? '在设置中启用' : '配置'} MetaSleuth 以解锁多链地址标签。`)
  const keylessSummary = '当前可用 Bitcoin（mempool.space，无需 Key）、跨链状态（LI.FI/LayerZero，无需 Key）、地址自动路由（Bitcoin）以及设置、用量与 Skills。'
  const summary = readyProviders.length === 0
    ? configuredProviders.length > 0
      ? `已配置的数据平台当前均未启用；${keylessSummary}`
      : `尚未配置任何带 Key 的数据平台；${keylessSummary}`
    : `已就绪：${readyProviders.map(id => CAPABILITY_PROVIDER_LABELS[id]).join('、')}。可用工具：${availableTools.join('、')}。`
  return {
    providers,
    keyless: {
      defillama: { available: true, note: '无需 Key；EVM 资金流使用历史价格，Solana/Tron 余额使用当前价格（近似）。' },
      goplus: { available: true, note: '无需 Key；用于 EVM 资金流以及 Solana/Tron 返回代币余额的第三方安全信号；不同链字段不同，不代表风险评分。' },
      mempool: { available: true, note: '无需 Key；Bitcoin 余额、最近交易与 UTXO 数据来自 mempool.space 公共 API，可能被限流。' },
      crosschain: { available: true, note: '无需 Key；LI.FI 仅覆盖其索引的跨链/兑换，LayerZero Scan 仅覆盖 LayerZero 消息；未找到不代表交易失败。' },
    },
    tools,
    availableTools,
    unavailableTools,
    nextSteps,
    summary,
  }
}

function compactPlatformUsage(stats) {
  const value = stats && typeof stats === 'object' ? stats : {}
  const out = {
    calls: Number.isFinite(value.calls) ? value.calls : 0,
    ok: Number.isFinite(value.ok) ? value.ok : 0,
    error: Number.isFinite(value.error) ? value.error : 0,
  }
  if (Number.isFinite(value.cacheHits) && value.cacheHits > 0) out.cacheHits = value.cacheHits
  if (Number.isFinite(value.points) && value.points > 0) out.points = value.points
  return out
}

function compactUsagePeriod(period) {
  const source = period && typeof period === 'object' ? period : {}
  const byPlatform = {}
  for (const [id, stats] of Object.entries(source.byPlatform ?? {})) {
    if (!stats || ((stats.calls ?? 0) === 0 && (stats.cacheHits ?? 0) === 0 && (stats.points ?? 0) === 0)) continue
    byPlatform[id] = compactPlatformUsage(stats)
  }
  return {
    total: Number.isFinite(source.total) ? source.total : 0,
    ok: Number.isFinite(source.ok) ? source.ok : 0,
    error: Number.isFinite(source.error) ? source.error : 0,
    ...(Number.isFinite(source.cacheHits) && source.cacheHits > 0 ? { cacheHits: source.cacheHits } : {}),
    ...(Object.keys(byPlatform).length > 0 ? { byPlatform } : {}),
  }
}

/** Keep usage output small: no unused action names, empty platforms, trend or old task notes. */
export function compactUsageSnapshot(snapshot) {
  const source = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const today = source.today && typeof source.today === 'object' ? source.today : {}
  const month = source.month && typeof source.month === 'object' ? source.month : {}
  return {
    generatedAt: source.generatedAt ?? null,
    today: {
      date: today.date ?? null,
      ...compactUsagePeriod(today),
    },
    month: {
      month: month.month ?? null,
      ...compactUsagePeriod(month),
    },
    quota: source.quota && typeof source.quota === 'object' ? source.quota : {},
    recent: Array.isArray(source.recent) ? source.recent.slice(0, 5).map(item => ({ ...item })) : [],
  }
}

function compactCapabilities(capabilities) {
  const tools = {}
  for (const [name, tool] of Object.entries(capabilities.tools)) {
    const out = { available: Boolean(tool.available) }
    if (Array.isArray(tool.missingKeys) && tool.missingKeys.length > 0) out.missingKeys = tool.missingKeys
    if (Array.isArray(tool.disabledPlatforms) && tool.disabledPlatforms.length > 0) out.disabledPlatforms = tool.disabledPlatforms
    if (tool.families && typeof tool.families === 'object') out.families = tool.families
    if (tool.preferredSource !== undefined) out.preferredSource = tool.preferredSource
    tools[name] = out
  }
  return {
    providers: capabilities.providers,
    keyless: Object.fromEntries(Object.entries(capabilities.keyless).map(([id, value]) => [id, Boolean(value.available)])),
    tools,
    availableTools: capabilities.availableTools,
    unavailableTools: capabilities.unavailableTools,
    nextSteps: capabilities.nextSteps,
  }
}

function pushError(warnings, label, error) {
  warnings.push(`${label}：${errorInfo(error).message}`)
}

const FLOW_STREAM_FETCH_FIELDS = {
  transactions: 'txListFetched',
  internalTransactions: 'internalListFetched',
  tokenTransfers: 'tokenTransfersFetched',
}

/**
 * Keep failed flow streams visibly missing instead of reporting zero pages or
 * hasMore=false as if an empty successful response had been received.
 */
function applyFlowStreamStatus(flows, streamStatus) {
  const { coverage: baseCoverage, scanned: baseScanned, ...body } = flows
  const scanned = { ...baseScanned }
  const coverage = { ...baseCoverage, streamStatus: { ...streamStatus } }
  const failedStreams = []
  if (streamStatus.transactions === 'failed') {
    scanned.normalTransactions = null
    failedStreams.push('transactions')
  }
  if (streamStatus.internalTransactions === 'failed') {
    scanned.internalTransactions = null
    failedStreams.push('internalTransactions')
  }
  if (streamStatus.tokenTransfers === 'failed') {
    scanned.tokenTransfers = null
    failedStreams.push('tokenTransfers')
  }
  for (const name of failedStreams) coverage[FLOW_STREAM_FETCH_FIELDS[name]] = null
  if (failedStreams.length > 0) {
    coverage.partial = true
    coverage.failedStreams = failedStreams
  }
  return {
    body: { ...body, scanned, ...(failedStreams.length > 0 ? { partial: true } : {}) },
    coverage,
    partial: failedStreams.length > 0,
  }
}

function chainSummary(chain) {
  return {
    id: chain.id,
    name: chain.name,
    network: chain.network,
    tier: chain.tier,
    free: chain.free,
    paid: chain.paid,
    explorer: chain.explorer || 'https://etherscan.io',
    symbol: chain.symbol,
  }
}

function unknownChain(id) {
  return {
    id,
    name: `Chain ${id}`,
    network: 'unknown',
    tier: 'unknown',
    free: false,
    paid: false,
    explorer: 'https://etherscan.io',
    symbol: '原生代币',
    tierNote: 'not found in the current Etherscan chain list',
  }
}

export class TrackerApp {
  constructor(options) {
    this.settings = options.settings
    this.usage = options.usage
    this.chains = options.chains
    this.labels = options.labelCache
    this.now = options.now ?? Date.now
    this.getCredential = options.getCredential
    this.etherscan = options.etherscan ?? new EtherscanClient({
      getApiKey: () => this.getCredential(CREDENTIAL_REFS.etherscan),
      usage: this.usage,
      fetchImpl: options.fetchImpl,
      now: this.now,
      ratePerSecond: ETHERSCAN_RATE_PER_SECOND,
      timeoutMs: options.timeoutMs,
    })
    this.blockscout = options.blockscout ?? new BlockscoutClient({
      getApiKey: () => this.getCredential(CREDENTIAL_REFS.blockscout),
      usage: this.usage,
      fetchImpl: options.fetchImpl,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.metasleuth = options.metasleuth ?? new MetaSleuthClient({
      getApiKey: () => this.getCredential(CREDENTIAL_REFS.metasleuthKey),
      getApiSecret: () => this.getCredential(CREDENTIAL_REFS.metasleuthSecret),
      usage: this.usage,
      fetchImpl: options.fetchImpl,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.pricing = options.pricing ?? new PriceClient({
      fetchImpl: options.fetchImpl,
      usage: this.usage,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.goplus = options.goplus ?? new GoPlusClient({
      fetchImpl: options.fetchImpl,
      usage: this.usage,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.securityCache = options.securityCache ?? new TokenSecurityCache(null, { now: this.now })
    this.helius = options.helius ?? new HeliusClient({
      getApiKey: () => this.getCredential(CREDENTIAL_REFS.helius),
      usage: this.usage,
      fetchImpl: options.fetchImpl,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.trongrid = options.trongrid ?? new TronGridClient({
      getApiKey: () => this.getCredential(CREDENTIAL_REFS.trongrid),
      usage: this.usage,
      fetchImpl: options.fetchImpl,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.mempool = options.mempool ?? new MempoolClient({
      fetchImpl: options.fetchImpl,
      usage: this.usage,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
    this.crosschain = options.crosschain ?? new CrossChainClient({
      fetchImpl: options.fetchImpl,
      usage: this.usage,
      now: this.now,
      timeoutMs: options.timeoutMs,
    })
  }

  _requirePlatform(platform) {
    if (!this.settings.get().platforms[platform]) {
      const name = {
        etherscan: 'Etherscan', blockscout: 'Blockscout', metasleuth: 'MetaSleuth',
        helius: 'Helius（Solana）', trongrid: 'TronGrid（Tron）',
      }[platform] ?? platform
      throw new CryptoTrackerError('PLATFORM_DISABLED', `${name} 已在设置中关闭，请先到「设置 → 虚拟币追踪」启用`)
    }
  }

  async _blockscoutReady() {
    if (!this.settings.get().platforms.blockscout) return false
    try {
      const key = await this.getCredential(CREDENTIAL_REFS.blockscout)
      return typeof key === 'string' && key.trim().length > 0
    } catch {
      return false
    }
  }

  async _resolveChain(chainId, signal) {
    const id = optionalInteger(chainId, 'chainId', { min: 1, defaultValue: this.settings.get().defaultChainId })
    const catalog = await this.chains.get({ signal })
    let chain = findChain(catalog.chains, id)
    const warnings = []
    if (catalog.warning) warnings.push(catalog.warning)
    if (!chain) {
      chain = unknownChain(id)
      warnings.push(`chainId ${id} 不在当前 Etherscan 链列表中；将按该 chainId 直接请求，是否可用由平台决定`)
    } else if (chain.paid) {
      warnings.push(`${chain.name} 在 Etherscan 官方链列表中标记为付费计划；如果当前 Key 未升级，该链请求会被平台拒绝`)
    }
    return { chain, catalog, warnings }
  }

  _links(chain, addressOrHash, kind = 'address') {
    const explorer = (chain.explorer || 'https://etherscan.io').replace(/\/+$/, '')
    const slug = METASLEUTH_SLUGS[chain.id]
    return {
      etherscan: `${explorer}/${kind === 'tx' ? 'tx' : 'address'}/${addressOrHash}`,
      metasleuth: slug ? `https://metasleuth.io/result/${slug}/${addressOrHash}` : 'https://metasleuth.io/',
    }
  }

  async getState() {
    const settings = this.settings.get()
    const catalog = await this.chains.get()
    return {
      ok: true,
      settings,
      chains: catalog,
      usage: this.usage.snapshot(),
      info: {
        generatedAt: this.now(),
        limits: {
          etherscanDaily: ETHERSCAN_DAILY_LIMIT,
          etherscanRatePerSecond: ETHERSCAN_RATE_PER_SECOND,
          blockscoutDailyCredits: BLOCKSCOUT_DAILY_CREDITS,
          labelCacheTtlHours: 24,
          tokenSecurityCacheTtlHours: GOPLUS_TOKEN_SECURITY_TTL_MS / (60 * 60 * 1000),
        },
        labelCacheEntries: this.labels.size(),
        tokenSecurityCacheEntries: this.securityCache.size(),
      },
    }
  }

  async updateSettings(patch) {
    return this.settings.update(patch)
  }

  async _configuredCredentials() {
    let credentialError = null
    let etherscan = false
    let blockscout = false
    let helius = false
    let trongrid = false
    let metasleuthKey = false
    let metasleuthSecret = false
    try {
      etherscan = Boolean(await this.getCredential(CREDENTIAL_REFS.etherscan))
      blockscout = Boolean(await this.getCredential(CREDENTIAL_REFS.blockscout))
      helius = Boolean(await this.getCredential(CREDENTIAL_REFS.helius))
      trongrid = Boolean(await this.getCredential(CREDENTIAL_REFS.trongrid))
      metasleuthKey = Boolean(await this.getCredential(CREDENTIAL_REFS.metasleuthKey))
      metasleuthSecret = Boolean(await this.getCredential(CREDENTIAL_REFS.metasleuthSecret))
    } catch (error) {
      credentialError = errorInfo(error).message
    }
    return {
      etherscanKey: etherscan,
      blockscoutKey: blockscout,
      heliusKey: helius,
      trongridKey: trongrid,
      metasleuthKey,
      metasleuthSecret,
      ...(credentialError ? { credentialError } : {}),
    }
  }

  async usageReport() {
    const settings = this.settings.get()
    const configured = await this._configuredCredentials()
    const capabilities = buildCapabilities(settings, configured)
    return {
      ok: true,
      summary: capabilities.summary,
      defaultChainId: settings.defaultChainId,
      configured,
      capabilities: compactCapabilities(capabilities),
      usage: compactUsageSnapshot(this.usage.snapshot()),
      labelCache: { ttlHours: 24, entries: this.labels.size() },
    }
  }

  async testPlatform(platform, signal) {
    if (!['etherscan', 'metasleuth', 'blockscout', 'helius', 'trongrid'].includes(platform)) {
      return { ok: false, code: 'INVALID_PLATFORM', message: 'platform 必须是 etherscan、metasleuth、blockscout、helius 或 trongrid' }
    }
    if (platform === 'etherscan') {
      try {
        const wei = await this.etherscan.chainIdBalance(1, ETHERSCAN_TEST_ADDRESS, { signal, actionName: 'test.balance' })
        return {
          ok: true,
          message: `Etherscan 连接成功 · Ethereum 测试地址余额 ${formatUnits(wei, 18, 8)} ETH（本次消耗 1 次免费 API 调用）`,
          details: { platform, chainId: 1, balanceWei: wei },
        }
      } catch (error) {
        return { ok: false, code: errorInfo(error).code, message: errorInfo(error).message }
      }
    }
    if (platform === 'blockscout') {
      try {
        const info = await this.blockscout.address(1, BLOCKSCOUT_TEST_ADDRESS, { signal, action: 'test.address' })
        const wei = typeof info.coin_balance === 'string' ? info.coin_balance : '0'
        return {
          ok: true,
          message: `Blockscout 连接成功 · Ethereum 测试地址余额 ${formatUnits(wei, 18, 8)} ETH（本次约消耗 20 credits）`,
          details: { platform, chainId: 1, balanceWei: wei, quota: this.usage.snapshot().quota.blockscout ?? null },
        }
      } catch (error) {
        return { ok: false, code: errorInfo(error).code, message: errorInfo(error).message }
      }
    }
    if (platform === 'helius') {
      try {
        const slot = await this.helius.getSlot({ signal, action: 'test.getSlot' })
        return {
          ok: true,
          message: `Helius 连接成功 · Solana 主网当前 slot ${slot}（RPC 测试消耗少量 Helius credits，以控制台账单为准）`,
          details: { platform, network: 'solana', slot },
        }
      } catch (error) {
        return { ok: false, code: errorInfo(error).code, message: errorInfo(error).message }
      }
    }
    if (platform === 'trongrid') {
      try {
        const rows = await this.trongrid.trc20Info([TRONGRID_TEST_CONTRACT], { signal, action: 'test.trc20-info' })
        const usdt = rows.find(row => row?.contract_address === TRONGRID_TEST_CONTRACT)
        if (!usdt) return { ok: false, code: 'TRONGRID_API_ERROR', message: 'TronGrid 返回成功，但未找到 USDT 合约元数据' }
        return {
          ok: true,
          message: `TronGrid 连接成功 · USDT 合约信息读取正常（${usdt.symbol ?? 'USDT'}，${usdt.decimals ?? '?'} 位小数）`,
          details: { platform, network: 'tron', tokenSymbol: usdt.symbol ?? null, decimals: usdt.decimals ?? null },
        }
      } catch (error) {
        return { ok: false, code: errorInfo(error).code, message: errorInfo(error).message }
      }
    }
    try {
      const chains = await this.metasleuth.chainList({ signal, actionName: 'test.chain-list' })
      const secretConfigured = Boolean(await this.getCredential(CREDENTIAL_REFS.metasleuthSecret).catch(() => ''))
      const keyCheck = secretConfigured ? 'Key 与签名验证通过' : 'Key 验证通过'
      let warning
      let testLabel = null
      const cached = this.labels.get(1, METASLEUTH_TEST_ADDRESS)
      if (cached) {
        await this.usage.recordCacheHit('metasleuth', 'test.labels')
        testLabel = { ...cached.label, cached: true }
      } else {
        const quota = this.usage.snapshot().quota.metasleuth
        const exhausted = quota && quota.remaining === 0 && quota.resetAt && quota.resetAt * 1000 > this.now()
        if (exhausted) {
          warning = `${keyCheck}，但今日标签点数已用尽，本次未执行测试标签查询`
        } else {
          try {
            const raw = await this.metasleuth.labels(1, METASLEUTH_TEST_ADDRESS, { signal, actionName: 'test.labels' })
            const label = normalizeLabel(1, METASLEUTH_TEST_ADDRESS, raw)
            await this.labels.set(1, METASLEUTH_TEST_ADDRESS, label)
            testLabel = { ...label, cached: false }
          } catch (error) {
            if (signal?.aborted) throw error
            warning = `${keyCheck}，但测试标签查询失败：${errorInfo(error).message}`
          }
        }
      }
      return {
        ok: true,
        message: testLabel
          ? `MetaSleuth 连接成功（Address Label API 验证通过${secretConfigured ? '，请求签名头已发送' : ''}）${testLabel.cached ? '；测试地址标签来自本地缓存，未消耗点数' : '；测试标签查询消耗 1 点'}`
          : `MetaSleuth 连接成功（Address Label API 验证通过${secretConfigured ? '，请求签名头已发送' : ''}）`,
        ...(warning ? { warning } : {}),
        details: {
          platform,
          supportedChains: chains.length,
          testLabel,
          quota: this.usage.snapshot().quota.metasleuth,
        },
      }
    } catch (error) {
      return { ok: false, code: errorInfo(error).code, message: errorInfo(error).message }
    }
  }

  /**
   * Solana wallet overview via Helius Wallet API. Balances and transfers are
   * independent first-page queries; partial failure is reported, not hidden.
   */
  async solanaWalletOverview(args = {}, signal) {
    const address = requireSolanaAddress(args.address)
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 50, defaultValue: 10 })
    const direction = requireEnum(args.direction, 'direction', ['all', 'in', 'out'], 'all')
    const includeBalances = requireBoolean(args.includeBalances, 'includeBalances', true)
    const balancesLimit = optionalInteger(args.balancesLimit, 'balancesLimit', { min: 1, max: 50, defaultValue: 20 })
    const includeUsd = requireBoolean(args.includeUsd, 'includeUsd', true)
    const fresh = requireBoolean(args.fresh, 'fresh', false)
    const pages = optionalInteger(args.pages, 'pages', { min: 1, max: 5, defaultValue: 1 })
    const includeSecurity = requireBoolean(args.includeSecurity, 'includeSecurity', true)
    const securityLimit = optionalInteger(args.securityLimit, 'securityLimit', { min: 1, max: 10, defaultValue: 5 })
    const assetFilter = optionalAssetFilter(args.asset)
    this._requirePlatform('helius')
    const warnings = []
    let transferPage = null
    let transferError = null
    let balancePage = null
    let balanceError = null
    try {
      transferPage = await this.helius.walletTransfers(address, { signal, fresh, pages })
    } catch (error) { transferError = error }
    if (includeBalances) {
      try {
        balancePage = await this.helius.walletBalances(address, { signal, fresh })
      } catch (error) { balanceError = error }
    }
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    if (transferError && (!includeBalances || balanceError)) {
      const transferCode = errorInfo(transferError).code
      if (balanceError && transferCode === errorInfo(balanceError).code) throw transferError
      const balanceMessage = balanceError ? `；余额失败：${errorInfo(balanceError).message}` : ''
      throw new CryptoTrackerError('SOLANA_DATA_SOURCES_FAILED', `Helius 转账失败：${errorInfo(transferError).message}${balanceMessage}`)
    }
    if (transferError) pushError(warnings, 'Helius 转账查询失败', transferError)
    if (balanceError) pushError(warnings, 'Helius 余额查询失败', balanceError)

    const rawTransfers = Array.isArray(transferPage?.data) ? transferPage.data : []
    const transferRows = rawTransfers.map(normalizeSolanaTransfer).filter(Boolean)
    const filtered = filterSolanaTransfers(transferRows, { direction, asset: assetFilter, limit })

    let balances = null
    let balancesPage = null
    let valuation = null
    if (includeBalances) {
      if (balancePage) {
        const sourceBalances = Array.isArray(balancePage.balances) ? balancePage.balances : []
        const visible = sourceBalances.slice(0, balancesLimit)
        const balanceCoinId = raw => {
          const mint = typeof raw?.mint === 'string' && raw.mint ? raw.mint : null
          const isNative = mint === SOLANA_NATIVE_MINT || mint === SOLANA_WRAPPED_SOL_MINT
            || (raw?.symbol === 'SOL' && raw?.name === 'Solana')
          return { coinId: isNative ? solanaCoinId(SOLANA_WRAPPED_SOL_MINT) : solanaCoinId(mint), isNative, mint }
        }
        const priceMap = {}
        if (includeUsd) {
          const ids = [...new Set(visible.map(raw => balanceCoinId(raw).coinId).filter(Boolean))]
          if (ids.length > 0) {
            try {
              Object.assign(priceMap, await this.pricing.current(ids, { signal }))
            } catch (error) {
              if (signal?.aborted) throw error
              warnings.push(`DefiLlama 价格查询失败，Solana 余额 USD 估值未生成：${errorInfo(error).message}`)
            }
          }
        }
        balances = visible.map(raw => {
          const { coinId, isNative, mint } = balanceCoinId(raw)
          const decimals = Number.isInteger(Number(raw?.decimals)) ? Math.min(36, Math.max(0, Number(raw.decimals))) : 0
          const balanceNumber = Number(raw?.balance)
          const price = includeUsd ? priceMap[coinId] : null
          return {
            asset: {
              kind: isNative ? 'native' : 'spl',
              mint,
              symbol: typeof raw?.symbol === 'string' && raw.symbol ? raw.symbol : '未知代币',
              ...(typeof raw?.name === 'string' && raw.name ? { name: raw.name } : {}),
              decimals,
              ...(typeof raw?.tokenProgram === 'string' ? { tokenProgram: raw.tokenProgram } : {}),
            },
            balance: Number.isFinite(balanceNumber) ? balanceNumber : null,
            providerUsdValue: Number.isFinite(Number(raw?.usdValue)) ? Number(raw.usdValue) : null,
            ...(price ? {
              price: priceSummary(price),
              usdValue: Number.isFinite(balanceNumber) && Number.isFinite(price.price)
                ? Number((balanceNumber * price.price).toFixed(2))
                : null,
            } : {}),
          }
        })
        const pricedCount = balances.filter(item => item.price).length
        valuation = includeUsd
          ? {
            enabled: true,
            source: 'defillama',
            priceSearchWidth: '1h',
            assetsConsidered: balances.length,
            assetsPriced: pricedCount,
            assetsUnpriced: balances.length - pricedCount,
            note: 'balances.usdValue = Helius 返回的余额（已按 decimals 换算）× DefiLlama 当前价格（searchWidth=1h），是近似当前价值；providerUsdValue 是 Helius/DAS 自带的每小时估值，两者可能不同。不是成本基础或已实现盈亏。',
          }
          : { enabled: false }
        balancesPage = {
          page: Number.isFinite(Number(balancePage.pagination?.page)) ? Number(balancePage.pagination.page) : 1,
          limit: 100,
          fetched: sourceBalances.length,
          returned: visible.length,
          truncated: sourceBalances.length > visible.length,
          hasMore: Boolean(balancePage.pagination?.hasMore),
          note: '余额请求使用 limit=100 且 showNative=true；fetched 可能因此多于 100（含原生 SOL），limit 仅表示分页参数。',
        }
      } else {
        valuation = { enabled: false, source: 'defillama', note: 'Helius 余额查询失败或未返回数据，未生成余额估值。' }
      }
    }

    const securityCoverage = await this._screenFlowAssets(balances ?? [], {
      chainId: 'solana',
      includeSecurity: includeBalances && includeSecurity,
      securityLimit,
      warnings,
      signal,
      eligible: item => item.asset?.kind === 'spl' && typeof item.asset.mint === 'string',
      addressOf: item => item.asset.mint,
      normalize: normalizeSolanaTokenSecurity,
    })
    return {
      ok: true,
      platform: 'helius',
      network: 'solana',
      address,
      includeBalances,
      balances,
      balancesPage,
      valuation,
      securityCoverage,
      transfers: filtered.transfers,
      transfersFetched: rawTransfers.length,
      transfersParsed: transferRows.length,
      transfersMatched: filtered.matched,
      transfersReturned: filtered.returned,
      transfersTruncated: filtered.truncated,
      transfersAvailable: Boolean(transferPage),
      filters: { direction, ...(assetFilter ? { asset: assetFilter } : {}) },
      coverage: {
        source: 'Helius Wallet API (balances/transfers)',
        transfersFetched: rawTransfers.length,
        transfersParsed: transferRows.length,
        transfersPageLimit: 100,
        pagesRequested: pages,
        pagesFetched: Number.isInteger(transferPage?.pagesFetched) ? transferPage.pagesFetched : (transferPage ? 1 : 0),
        hasMore: transferPage ? Boolean(transferPage.pagination?.hasMore) : null,
        note: `Helius Wallet API 转账每页最多 100 条，本次最多请求 ${pages} 页，按方向/资产本地筛选后返回 limit 条；仅代币/SOL 转账，不是完整交易历史、程序调用或 NFT 完整清单。hasMore=true 表示还有更早记录未覆盖。余额只取 Wallet API 第一页（limit=100，并请求原生 SOL；实际条目可能多于 100）。`,
      },
      links: { solscan: `https://solscan.io/account/${address}` },
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  /**
   * Tron wallet overview via TronGrid: TRX balance, a bounded set of TRC-20
   * balances/metadata and confirmed TRC-20 transfer history.
   */
  async tronWalletOverview(args = {}, signal) {
    const address = requireTronAddress(args.address)
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 50, defaultValue: 10 })
    const direction = requireEnum(args.direction, 'direction', ['all', 'in', 'out'], 'all')
    const includeBalances = requireBoolean(args.includeBalances, 'includeBalances', true)
    const balancesLimit = optionalInteger(args.balancesLimit, 'balancesLimit', { min: 1, max: 50, defaultValue: 20 })
    const includeUsd = requireBoolean(args.includeUsd, 'includeUsd', true)
    const fresh = requireBoolean(args.fresh, 'fresh', false)
    const pages = optionalInteger(args.pages, 'pages', { min: 1, max: 5, defaultValue: 1 })
    const includeNativeTransfers = requireBoolean(args.includeNativeTransfers, 'includeNativeTransfers', true)
    const includeSecurity = requireBoolean(args.includeSecurity, 'includeSecurity', true)
    const securityLimit = optionalInteger(args.securityLimit, 'securityLimit', { min: 1, max: 10, defaultValue: 5 })
    const assetFilter = optionalAssetFilter(args.asset)
    this._requirePlatform('trongrid')
    const warnings = []
    let transferPage = null
    let transferError = null
    let nativePage = null
    let nativeError = null
    let accountResult = null
    let accountError = null
    let balancePage = null
    let balanceError = null
    const transferOutcomes = await Promise.allSettled([
      this.trongrid.trc20Transfers(address, { limit: 100, signal, fresh, pages }),
      ...(includeNativeTransfers ? [this.trongrid.nativeTransfers(address, { limit: 100, signal, fresh, pages })] : []),
    ])
    if (transferOutcomes[0].status === 'fulfilled') transferPage = transferOutcomes[0].value
    else transferError = transferOutcomes[0].reason
    if (includeNativeTransfers) {
      if (transferOutcomes[1]?.status === 'fulfilled') nativePage = transferOutcomes[1].value
      else nativeError = transferOutcomes[1]?.reason ?? null
    }
    if (includeBalances) {
      try {
        accountResult = await this.trongrid.account(address, { signal, fresh })
      } catch (error) { accountError = error }
      try {
        balancePage = await this.trongrid.trc20Balances(address, { limit: 200, signal, fresh })
      } catch (error) { balanceError = error }
    }
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    const hasBalanceData = Boolean(accountResult?.account || balancePage)
    if (!transferPage && !nativePage && (!includeBalances || !hasBalanceData)) {
      const failures = [
        transferError ? `TRC-20 转账：${errorInfo(transferError).message}` : null,
        nativeError ? `原生 TRX 转账：${errorInfo(nativeError).message}` : null,
        accountError ? `账户：${errorInfo(accountError).message}` : null,
        balanceError ? `TRC-20 余额：${errorInfo(balanceError).message}` : null,
      ].filter(Boolean)
      throw new CryptoTrackerError('TRON_DATA_SOURCES_FAILED', `TronGrid 数据查询失败：${failures.join('；')}`)
    }
    if (transferError) pushError(warnings, 'TronGrid TRC-20 转账查询失败', transferError)
    if (nativeError) pushError(warnings, 'TronGrid 原生 TRX 转账查询失败', nativeError)
    if (accountError) pushError(warnings, 'TronGrid 账户查询失败', accountError)
    if (balanceError) pushError(warnings, 'TronGrid TRC-20 余额查询失败', balanceError)

    const rawTransfers = Array.isArray(transferPage?.items) ? transferPage.items : []
    const approvalsSkipped = rawTransfers.filter(item => item && typeof item.type === 'string' && item.type !== 'Transfer').length
    const transferRows = rawTransfers.map(item => normalizeTronTransfer(item, address)).filter(Boolean)
    const filtered = filterTronTransfers(transferRows, { direction, asset: assetFilter, limit })
    const rawNative = Array.isArray(nativePage?.items) ? nativePage.items : []
    const nativeGroups = rawNative.map(item => normalizeTronNativeTransfers(item, address))
    const nativeRows = nativeGroups.flat()
    const nativeTransactionsSkipped = nativeGroups.filter(rows => rows.length === 0).length
    const filteredNative = filterTronTransfers(nativeRows, { direction, asset: assetFilter, limit })

    let trx = null
    let balances = null
    let balancesPage = null
    let valuation = null
    if (includeBalances) {
      const considered = balancePage ? balancePage.items.slice(0, TRON_BALANCE_META_LIMIT) : []
      let metadata = []
      if (considered.length > 0) {
        try {
          metadata = await this.trongrid.trc20Info(considered.map(item => item.contract), { signal, fresh })
        } catch (error) {
          if (signal?.aborted) throw error
          pushError(warnings, 'TronGrid TRC-20 元数据查询失败', error)
        }
      }
      const metaByContract = new Map()
      for (const entry of metadata) {
        if (entry && typeof entry.contract_address === 'string') metaByContract.set(entry.contract_address, entry)
      }
      const rawTrx = accountResult?.account ? String(accountResult.account.balance ?? '0') : null
      if (rawTrx !== null) {
        const trxRaw = /^\d+$/.test(rawTrx) ? rawTrx : '0'
        trx = {
          asset: { kind: 'native', symbol: 'TRX', name: 'TRON', decimals: 6 },
          balance: { raw: trxRaw, formatted: formatUnits(trxRaw, 6, 6) },
        }
      }
      const balanceRows = considered.map(item => {
        const meta = metaByContract.get(item.contract) ?? null
        const decimalsNumber = meta ? Number(meta.decimals) : NaN
        const decimals = Number.isInteger(decimalsNumber) && decimalsNumber >= 0 && decimalsNumber <= 36 ? decimalsNumber : null
        return {
          asset: {
            kind: 'trc20',
            contract: item.contract,
            symbol: typeof meta?.symbol === 'string' && meta.symbol ? meta.symbol : '未知代币',
            ...(typeof meta?.name === 'string' && meta.name ? { name: meta.name } : {}),
            decimals,
          },
          balance: {
            raw: item.raw,
            formatted: decimals === null ? item.raw : formatUnits(item.raw, decimals, 8),
          },
        }
      })
      const priceMap = {}
      if (includeUsd) {
        const ids = [...new Set([
          ...balanceRows.map(item => tronCoinId(item.asset.contract)),
          ...(trx ? [tronCoinId(null)] : []),
        ])]
        if (ids.length > 0) {
          try {
            Object.assign(priceMap, await this.pricing.current(ids, { signal }))
          } catch (error) {
            if (signal?.aborted) throw error
            warnings.push(`DefiLlama 价格查询失败，Tron 余额 USD 估值未生成：${errorInfo(error).message}`)
          }
        }
      }
      if (includeUsd && trx) {
        const price = priceMap[tronCoinId(null)]
        if (price) {
          trx.price = priceSummary(price)
          trx.usdValue = usdAmount(trx.balance.raw, 6, price.price)
        }
      }
      if (includeUsd) {
        for (const item of balanceRows) {
          const price = priceMap[tronCoinId(item.asset.contract)]
          if (!price) continue
          item.price = priceSummary(price)
          item.usdValue = item.asset.decimals === null ? null : usdAmount(item.balance.raw, item.asset.decimals, price.price)
        }
        balanceRows.sort((a, b) => (b.usdValue ?? -1) - (a.usdValue ?? -1))
      }
      balances = balancePage ? balanceRows.slice(0, balancesLimit) : null
      const pricedCount = balanceRows.filter(item => item.price).length
      const assetsConsidered = balanceRows.length + (trx ? 1 : 0)
      const assetsPriced = pricedCount + (trx?.price ? 1 : 0)
      valuation = includeUsd
        ? {
          enabled: true,
          source: 'defillama',
          priceSearchWidth: '1h',
          assetsConsidered,
          assetsPriced,
          assetsUnpriced: assetsConsidered - assetsPriced,
          note: 'TRX/TRC-20 余额的 usdValue 使用 DefiLlama 当前价格（searchWidth=1h）与接口返回的原始余额计算，是近似当前价值；不是成本基础或已实现盈亏。TRC-20 余额最多取 200 个，元数据和估值最多覆盖前 60 个合约。',
        }
        : { enabled: false }
      balancesPage = balancePage ? {
        fetched: balancePage.items.length,
        considered: considered.length,
        metaLimit: TRON_BALANCE_META_LIMIT,
        returned: balances.length,
        truncated: balancePage.items.length > balances.length,
        hasMore: Boolean(balancePage.meta?.fingerprint),
      } : null
    }

    const securityCoverage = await this._screenFlowAssets(balances ?? [], {
      chainId: 'tron',
      includeSecurity: includeBalances && includeSecurity,
      securityLimit,
      warnings,
      signal,
      eligible: item => item.asset?.kind === 'trc20' && typeof item.asset.contract === 'string',
      addressOf: item => item.asset.contract,
      normalize: normalizeTokenSecurity,
    })
    return {
      ok: true,
      platform: 'trongrid',
      network: 'tron',
      address,
      includeBalances,
      trx,
      balances,
      balancesPage,
      valuation,
      securityCoverage,
      transfers: filtered.transfers,
      transfersFetched: rawTransfers.length,
      transfersParsed: transferRows.length,
      transfersMatched: filtered.matched,
      transfersReturned: filtered.returned,
      transfersTruncated: filtered.truncated,
      transfersAvailable: Boolean(transferPage),
      ...(includeNativeTransfers ? {
        nativeTransfers: filteredNative.transfers,
        nativeTransfersFetched: rawNative.length,
        nativeTransfersParsed: nativeRows.length,
        nativeTransfersMatched: filteredNative.matched,
        nativeTransfersReturned: filteredNative.returned,
        nativeTransfersTruncated: filteredNative.truncated,
        nativeTransfersAvailable: Boolean(nativePage),
      } : {}),
      filters: { direction, ...(assetFilter ? { asset: assetFilter } : {}) },
      coverage: {
        source: 'TronGrid v1 (accounts, trc20/balance, trc20/info, transactions/trc20, transactions)',
        transfersFetched: rawTransfers.length,
        transfersParsed: transferRows.length,
        transfersPageLimit: 100,
        pagesRequested: pages,
        pagesFetched: Number.isInteger(transferPage?.pagesFetched) ? transferPage.pagesFetched : (transferPage ? 1 : 0),
        hasMore: transferPage ? Boolean(transferPage.meta?.fingerprint) : null,
        approvalsSkipped,
        ...(includeNativeTransfers ? {
          nativePagesRequested: pages,
          nativePagesFetched: Number.isInteger(nativePage?.pagesFetched) ? nativePage.pagesFetched : (nativePage ? 1 : 0),
          nativeHasMore: nativePage ? Boolean(nativePage.meta?.fingerprint) : null,
          nativeTransactionsSkipped,
        } : {}),
        note: `TronGrid 已确认（only_confirmed=true）转账：TRC-20 每页最多 100 条，本次最多请求 ${pages} 页，只解析 type=Transfer；${includeNativeTransfers ? '原生 TRX 查询只保留成功的 TransferContract，并省略自转/无关交易；' : '本次已跳过原生 TRX 转账；'}两者都不是完整历史，hasMore 为 true 表示还有更早记录未覆盖。余额接口最多取 200 个，元数据/估值最多覆盖前 60 个 TRC-20 合约。`,
      },
      links: { tronscan: `https://tronscan.org/#/address/${address}` },
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  /**
   * Bitcoin mainnet wallet overview via mempool.space. The address summary and
   * first-page transactions are independent; UTXO listing is optional.
   */
  async bitcoinWalletOverview(args = {}, signal) {
    const address = requireBitcoinAddress(args.address)
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 25, defaultValue: 10 })
    const direction = requireEnum(args.direction, 'direction', ['all', 'in', 'out'], 'all')
    const includeTransactions = requireBoolean(args.includeTransactions, 'includeTransactions', true)
    const includeUtxos = requireBoolean(args.includeUtxos, 'includeUtxos', false)
    const utxoLimit = optionalInteger(args.utxoLimit, 'utxoLimit', { min: 1, max: 50, defaultValue: 20 })
    const includeUsd = requireBoolean(args.includeUsd, 'includeUsd', true)
    const fresh = requireBoolean(args.fresh, 'fresh', false)
    const warnings = []
    let addressResult = null
    let addressError = null
    let rawTransactions = null
    let transactionError = null
    let rawUtxos = null
    let utxoError = null
    try {
      addressResult = await this.mempool.address(address, { signal, fresh })
    } catch (error) { addressError = error }
    if (includeTransactions) {
      try {
        rawTransactions = await this.mempool.transactions(address, { signal, fresh })
      } catch (error) { transactionError = error }
    }
    if (includeUtxos) {
      try {
        rawUtxos = await this.mempool.utxos(address, { signal, fresh })
      } catch (error) { utxoError = error }
    }
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    const errors = [addressError, includeTransactions ? transactionError : null, includeUtxos ? utxoError : null].filter(Boolean)
    const allRequestedFailed = addressError
      && (!includeTransactions || transactionError)
      && (!includeUtxos || utxoError)
    if (allRequestedFailed) {
      if (errors.length === 1 || errors.every(error => errorInfo(error).code === errorInfo(errors[0]).code)) throw errors[0]
      throw new CryptoTrackerError('BITCOIN_DATA_SOURCES_FAILED', `mempool.space 请求失败：${errors.map(error => errorInfo(error).message).join('；')}`)
    }
    if (addressError) pushError(warnings, 'Bitcoin 地址统计查询失败', addressError)
    if (transactionError) pushError(warnings, 'Bitcoin 交易列表查询失败', transactionError)
    if (utxoError) pushError(warnings, 'Bitcoin UTXO 查询失败', utxoError)

    let balance = null
    let valuation = null
    if (addressResult) {
      const chain = addressResult.chain_stats && typeof addressResult.chain_stats === 'object' ? addressResult.chain_stats : {}
      const mempool = addressResult.mempool_stats && typeof addressResult.mempool_stats === 'object' ? addressResult.mempool_stats : {}
      const confirmed = BigInt(chain.funded_txo_sum ?? 0) - BigInt(chain.spent_txo_sum ?? 0)
      const pending = BigInt(mempool.funded_txo_sum ?? 0) - BigInt(mempool.spent_txo_sum ?? 0)
      const total = confirmed + pending
      balance = {
        confirmedSats: confirmed.toString(),
        mempoolSats: pending.toString(),
        totalSats: total.toString(),
        confirmedBtc: formatUnits(confirmed.toString(), 8, 8),
        mempoolBtc: formatUnits(pending.toString(), 8, 8),
        totalBtc: formatUnits(total.toString(), 8, 8),
        txCount: Number.isFinite(Number(chain.tx_count)) ? Number(chain.tx_count) : null,
        fundedTxoCount: Number.isFinite(Number(chain.funded_txo_count)) ? Number(chain.funded_txo_count) : null,
        spentTxoCount: Number.isFinite(Number(chain.spent_txo_count)) ? Number(chain.spent_txo_count) : null,
      }
      valuation = includeUsd
        ? {
          enabled: true,
          source: 'defillama',
          priceSearchWidth: '1h',
          note: 'valuation.usdValue 使用 DefiLlama 当前 BTC 价格（searchWidth=1h）乘以余额总量，是近似当前价值，不是成本基础或已实现盈亏。',
        }
        : { enabled: false }
      if (includeUsd) {
        try {
          const prices = await this.pricing.current([BITCOIN_PRICE_ID], { signal })
          const price = prices[BITCOIN_PRICE_ID]
          if (price) {
            valuation.price = priceSummary(price)
            valuation.usdValue = usdAmount(total.toString(), 8, price.price)
          } else {
            valuation.note += ' DefiLlama 未返回 BTC 价格。'
          }
        } catch (error) {
          if (signal?.aborted) throw error
          warnings.push(`DefiLlama BTC 价格查询失败，余额 USD 估值未生成：${errorInfo(error).message}`)
        }
      }
    }

    let transactions = []
    let transactionStats = null
    if (includeTransactions && rawTransactions) {
      const normalized = rawTransactions.map(tx => normalizeBitcoinTransaction(tx, address)).filter(Boolean)
      const selected = filterBitcoinTransactions(normalized, { direction, limit })
      transactions = selected.transactions
      transactionStats = {
        fetched: rawTransactions.length,
        parsed: normalized.length,
        matched: selected.matched,
        returned: selected.returned,
        filteredOut: selected.filteredOut,
        truncated: selected.truncated,
      }
    }

    let utxos = null
    let utxoPage = null
    if (includeUtxos && rawUtxos) {
      const normalized = rawUtxos.map(normalizeBitcoinUtxo).filter(Boolean)
      normalized.sort((a, b) => {
        const aValue = BigInt(a.valueSats)
        const bValue = BigInt(b.valueSats)
        return bValue > aValue ? 1 : bValue < aValue ? -1 : 0
      })
      utxos = normalized.slice(0, utxoLimit)
      utxoPage = {
        total: normalized.length,
        returned: utxos.length,
        truncated: normalized.length > utxos.length,
        note: `按金额从大到小展示前 ${utxoLimit} 个 UTXO。`,
      }
    }

    return {
      ok: true,
      platform: 'mempool',
      network: 'bitcoin',
      address,
      includeTransactions,
      includeUtxos,
      balance,
      valuation,
      transactions,
      transactionsFetched: rawTransactions?.length ?? 0,
      transactionsParsed: transactionStats?.parsed ?? 0,
      transactionsMatched: transactionStats?.matched ?? 0,
      transactionsReturned: transactionStats?.returned ?? 0,
      transactionsTruncated: transactionStats?.truncated ?? false,
      transactionsAvailable: includeTransactions ? Boolean(rawTransactions) : false,
      filters: { direction },
      ...(utxoPage ? { utxos, utxosPage: utxoPage } : {}),
      coverage: {
        source: 'mempool.space Esplora REST',
        transactionsFetched: rawTransactions?.length ?? 0,
        pageMayBeTruncated: (rawTransactions?.length ?? 0) >= 50,
        hasMore: null,
        note: 'mempool.space 地址交易接口只返回第一页（通常最多 50 条），本工具未实现翻页；不能当作完整历史。余额包含已确认与 mempool 的差额，不等于已实现盈亏；feeSats 是整笔交易手续费，不是该地址单独承担的手续费。',
      },
      links: { mempool: `https://mempool.space/address/${address}` },
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  /** Query LI.FI and LayerZero status for the same source transaction. */
  async crossChainStatus(args = {}, signal) {
    const txHash = requireTxHash(args.txHash)
    if (/^0x0{64}$/i.test(txHash)) {
      // Some public indexers treat a placeholder hash as a wildcard and return unrelated records.
      throw new CryptoTrackerError('INVALID_TRANSACTION_HASH', 'txHash 不能是全零占位哈希，请提供真实交易哈希')
    }
    const fromChain = optionalInteger(args.fromChain, 'fromChain', { min: 1 })
    const toChain = optionalInteger(args.toChain, 'toChain', { min: 1 })
    let bridge
    if (args.bridge !== undefined && args.bridge !== null && args.bridge !== '') {
      if (typeof args.bridge !== 'string') throw new CryptoTrackerError('INVALID_ARGUMENT', 'bridge 必须是字符串')
      bridge = args.bridge.trim() || undefined
    }
    const warnings = []
    const settled = await Promise.allSettled([
      this.crosschain.lifiStatus(txHash, { fromChain, toChain, bridge, signal }),
      this.crosschain.layerZeroMessages(txHash, { signal }),
    ])
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    const [lifiSettled, layerZeroSettled] = settled
    let lifi = null
    let lifiError = null
    if (lifiSettled.status === 'fulfilled') {
      lifi = normalizeLiFiStatus(lifiSettled.value)
    } else {
      lifiError = lifiSettled.reason
    }
    let messages = []
    let layerZeroError = null
    if (layerZeroSettled.status === 'fulfilled') {
      messages = Array.isArray(layerZeroSettled.value) ? layerZeroSettled.value : []
    } else {
      layerZeroError = layerZeroSettled.reason
    }
    if (lifiError && layerZeroError) {
      throw new CryptoTrackerError('CROSSCHAIN_DATA_SOURCES_FAILED', `LI.FI 查询失败：${errorInfo(lifiError).message}；LayerZero Scan 查询失败：${errorInfo(layerZeroError).message}`)
    }
    if (lifiError) warnings.push(`LI.FI 查询失败：${errorInfo(lifiError).message}`)
    if (layerZeroError) warnings.push(`LayerZero Scan 查询失败：${errorInfo(layerZeroError).message}`)
    const found = Boolean(lifi?.found) || messages.length > 0
    const filters = {
      ...(fromChain === undefined ? {} : { fromChain }),
      ...(toChain === undefined ? {} : { toChain }),
      ...(bridge === undefined ? {} : { bridge }),
    }
    const layerzero = layerZeroError
      ? { available: false, error: errorInfo(layerZeroError).code }
      : {
        found: messages.length > 0,
        ...(messages.length > 0 ? {
          messagesTotal: messages.length,
          messagesTruncated: messages.length > 10,
          messages: messages.slice(0, 10),
        } : {}),
      }
    return {
      ok: true,
      platform: 'crosschain',
      txHash,
      found,
      ...(Object.keys(filters).length > 0 ? { filters } : {}),
      lifi: lifi ?? { available: false, error: errorInfo(lifiError).code },
      layerzero,
      links: {
        ...(lifi?.explorerLink ? { lifi: lifi.explorerLink } : {}),
        layerzero: `https://layerzeroscan.com/tx/${txHash}`,
      },
      coverage: {
        sources: ['lifi', 'layerzero'],
        note: '仅覆盖 LI.FI 索引路径与 LayerZero 消息；未找到只表示该平台未索引，不代表交易失败；其它桥可能不在覆盖内；不轮询。',
      },
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  /** Convenience router: choose EVM/Solana/Tron/Bitcoin from the address format. */
  async routeAddress(args = {}, signal) {
    const address = requireString(args.address, 'address').trim()
    const networkChoice = requireEnum(args.network, 'network', ['auto', 'evm', 'solana', 'tron', 'bitcoin'], 'auto')
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 25, defaultValue: 10 })
    const fresh = requireBoolean(args.fresh, 'fresh', false)
    const detected = isEvmAddress(address) ? 'evm'
      : isTronAddress(address) ? 'tron'
        : isSolanaAddress(address) ? 'solana'
          : isBitcoinAddress(address) ? 'bitcoin' : null
    if (networkChoice !== 'auto' && detected && detected !== networkChoice) {
      throw new CryptoTrackerError('INVALID_ADDRESS', `地址格式属于 ${detected}，与 network=${networkChoice} 不匹配`)
    }
    if (!detected && networkChoice === 'auto') {
      throw new CryptoTrackerError('INVALID_ADDRESS', '无法识别地址格式：EVM 需 0x 开头的 40 位十六进制地址，Solana 需 Base58 32 字节公钥，Tron 需 T 开头的 Base58Check 地址，Bitcoin 需 Base58Check 或 Bech32/Bech32m 主网地址')
    }
    const family = networkChoice === 'auto' ? detected : networkChoice
    if (family === 'evm') {
      const result = await this.walletOverview({
        address, chainId: args.chainId, limit, includeLabels: args.includeLabels,
      }, signal)
      return { ...result, routedBy: 'crypto_track_address', routedFamily: 'evm', network: 'evm' }
    }
    if (family === 'solana') {
      const result = await this.solanaWalletOverview({
        address, limit, includeBalances: args.includeBalances,
        balancesLimit: args.balancesLimit, includeUsd: args.includeUsd, fresh,
        includeSecurity: args.includeSecurity, securityLimit: args.securityLimit,
      }, signal)
      return { ...result, routedBy: 'crypto_track_address', routedFamily: 'solana' }
    }
    if (family === 'bitcoin') {
      const result = await this.bitcoinWalletOverview({
        address, limit, includeTransactions: args.includeTransactions,
        includeUtxos: args.includeUtxos, utxoLimit: args.utxoLimit,
        includeUsd: args.includeUsd, fresh,
      }, signal)
      return { ...result, routedBy: 'crypto_track_address', routedFamily: 'bitcoin' }
    }
    const result = await this.tronWalletOverview({
      address, limit, includeBalances: args.includeBalances,
      balancesLimit: args.balancesLimit, includeUsd: args.includeUsd, fresh,
      includeSecurity: args.includeSecurity, securityLimit: args.securityLimit,
    }, signal)
    return { ...result, routedBy: 'crypto_track_address', routedFamily: 'tron' }
  }

  async walletOverview(args = {}, signal) {
    const address = requireAddress(args.address)
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 25, defaultValue: 10 })
    const includeLabels = requireBoolean(args.includeLabels, 'includeLabels', false)
    this._requirePlatform('etherscan')
    const { chain, warnings } = await this._resolveChain(args.chainId, signal)
    const jobs = [
      this.etherscan.chainIdBalance(chain.id, address, { signal }),
      this.etherscan.txlist(chain.id, address, { page: 1, offset: Math.max(limit, 25), sort: 'desc' }, { signal }),
      this.etherscan.tokentx(chain.id, address, { page: 1, offset: Math.max(limit, 25), sort: 'desc' }, { signal }),
    ]
    if (includeLabels) {
      jobs.push(this._lookupLabels({ chainId: chain.id, addresses: [address] }, signal, { cacheHits: true }))
    }
    const settled = await Promise.allSettled(jobs)
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    const [balanceResult, txResult, tokenResult, labelResult] = settled
    if (balanceResult.status === 'rejected') throw balanceResult.reason
    const balanceWei = balanceResult.value
    let txRows = []
    let tokenRows = []
    if (txResult.status === 'fulfilled') txRows = txResult.value
    else pushError(warnings, '普通交易查询失败', txResult.reason)
    if (tokenResult.status === 'fulfilled') tokenRows = tokenResult.value
    else pushError(warnings, 'ERC-20 转账查询失败', tokenResult.reason)

    let label = null
    if (includeLabels) {
      if (labelResult?.status === 'fulfilled') {
        label = labelResult.value.labels[0] ?? null
      } else {
        const error = errorInfo(labelResult?.reason)
        label = { requested: true, error: error.message, code: error.code }
        warnings.push(`地址标签查询失败：${error.message}`)
      }
    }

    return {
      ok: true,
      platform: 'etherscan',
      chain: chainSummary(chain),
      address,
      nativeBalance: { raw: balanceWei, formatted: formatUnits(balanceWei, 18, 8), symbol: chain.symbol },
      latestTransactions: txRows.slice(0, limit).map(tx => normalizeNormalTx(tx, address, chain)),
      recentTokenTransfers: tokenRows.slice(0, limit).map(tx => normalizeTokenTransfer(tx, address, chain)),
      ...(label ? { label } : {}),
      links: this._links(chain, address, 'address'),
      coverage: {
        transactionsFetched: txRows.length,
        transactionsReturned: Math.min(txRows.length, limit),
        tokenTransfersFetched: tokenRows.length,
        tokenTransfersReturned: Math.min(tokenRows.length, limit),
        note: '只包含 Etherscan 返回的最近一页记录，不代表完整历史、完整持仓或实时价格；代币名称/符号由合约自报，存在冒充风险。',
      },
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  async listTransactions(args = {}, signal) {
    const address = requireAddress(args.address)
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 25, defaultValue: 10 })
    const page = optionalInteger(args.page, 'page', { min: 1, max: 10, defaultValue: 1 })
    const direction = requireEnum(args.direction, 'direction', ['all', 'in', 'out', 'self'], 'all')
    this._requirePlatform('etherscan')
    const { chain, warnings } = await this._resolveChain(args.chainId, signal)
    const rows = await this.etherscan.txlist(chain.id, address, { page, offset: limit, sort: 'desc' }, { signal })
    const normalized = rows.map(tx => normalizeNormalTx(tx, address, chain))
    const filtered = direction === 'all' ? normalized : normalized.filter(tx => tx.direction === direction)
    return {
      ok: true,
      platform: 'etherscan',
      chain: chainSummary(chain),
      address,
      pagination: { page, pageSize: limit, order: 'newest first' },
      filters: { direction },
      fetched: rows.length,
      returned: filtered.length,
      transactions: filtered,
      links: this._links(chain, address, 'address'),
      coverage: {
        note: `这是 Etherscan 的第 ${page} 页结果，每页最多 25 条；筛选只作用于本页，不是全量计数。`,
      },
      ...(filtered.length === 0 && rows.length > 0 ? { hint: '本页没有符合方向条件的交易；可增大 limit、调整 direction 或换 page。' } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  async analyzeTokenFlows(args = {}, signal) {
    const address = requireAddress(args.address)
    const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 25, defaultValue: 10 })
    const direction = requireEnum(args.direction, 'direction', ['all', 'in', 'out'], 'all')
    const sourceChoice = requireEnum(args.source, 'source', ['auto', 'etherscan', 'blockscout'], 'auto')
    const pages = optionalInteger(args.pages, 'pages', { min: 1, max: 20, defaultValue: 5 })
    const includeUsd = requireBoolean(args.includeUsd, 'includeUsd', true)
    const assetsLimit = optionalInteger(args.assetsLimit, 'assetsLimit', { min: 1, max: 50, defaultValue: 20 })
    const includeSecurity = requireBoolean(args.includeSecurity, 'includeSecurity', true)
    const securityLimit = optionalInteger(args.securityLimit, 'securityLimit', { min: 1, max: 10, defaultValue: 5 })
    let assetFilter
    if (args.asset !== undefined && args.asset !== null && args.asset !== '') {
      if (typeof args.asset !== 'string') throw new CryptoTrackerError('INVALID_ARGUMENT', 'asset 必须是代币合约地址或符号字符串')
      assetFilter = args.asset.trim()
    }
    const { chain, warnings } = await this._resolveChain(args.chainId, signal)
    const common = { address, chain, warnings: [...warnings], assetFilter, direction, limit, signal }
    let result
    if (sourceChoice === 'auto') {
      if (await this._blockscoutReady()) {
        try {
          result = await this._analyzeFlowsBlockscout({ ...common, pages })
        } catch (error) {
          if (signal?.aborted) throw error
          const fallbackWarnings = [...warnings, `Blockscout 自动数据源失败，已回退 Etherscan：${errorInfo(error).message}`]
          try {
            result = { ...(await this._analyzeFlowsEtherscan({ ...common, warnings: fallbackWarnings })), fallbackFrom: 'blockscout' }
          } catch (fallbackError) {
            if (signal?.aborted) throw fallbackError
            throw new CryptoTrackerError('FLOW_DATA_SOURCES_FAILED', `Blockscout 失败：${errorInfo(error).message}；Etherscan 也失败：${errorInfo(fallbackError).message}`)
          }
        }
      } else {
        result = await this._analyzeFlowsEtherscan(common)
      }
    } else if (sourceChoice === 'blockscout') {
      result = await this._analyzeFlowsBlockscout({ ...common, pages })
    } else {
      result = await this._analyzeFlowsEtherscan(common)
    }
    return this._enrichFlowResult(result, { includeUsd, assetsLimit, includeSecurity, securityLimit, signal })
  }

  /**
   * Attach approximate USD values at one common price timestamp, then rank assets by
   * USD turnover (priced first) or interaction count, and cap the output size.
   */
  async _enrichFlowResult(result, { includeUsd, assetsLimit, includeSecurity, securityLimit, signal }) {
    const sourceAssets = Array.isArray(result.assets) ? result.assets : []
    const assets = sourceAssets.map(item => ({
      ...item,
      inflow: { ...item.inflow },
      outflow: { ...item.outflow },
      net: { ...item.net },
    }))
    const assetsTotal = assets.length
    const warnings = Array.isArray(result.warnings) ? [...result.warnings] : []
    const chainId = result.chain?.id
    const flowTimestamps = (Array.isArray(result.recentFlows) ? result.recentFlows : [])
      .map(flow => flow.timestamp)
      .filter(value => Number.isFinite(value) && value > 0)
    const latestFlowTimestamp = flowTimestamps.length > 0 ? Math.max(...flowTimestamps) : null
    const valuation = includeUsd
      ? {
        enabled: true,
        source: 'defillama',
        priceTimestamp: null,
        priceSearchWidth: '1h',
        basis: 'window-latest-timestamp',
        assetsTotal,
        assetsPriced: 0,
        assetsUnpriced: 0,
        assetsPriceCandidates: 0,
        note: 'USD 金额 = 本窗口内该资产的流入/流出总量 × DefiLlama 在窗口内最新交易时间点（searchWidth=1h）返回的价格。每个 price.timestamp 是 DefiLlama 实际返回的价格时间，可能落在查询点附近而非完全相等；不是逐笔成交价、成本基础、已实现盈亏或税务结论。无可靠价格、链未覆盖或未进入价格候选的资产不估算，price.confidence 仅供参考。',
      }
      : { enabled: false }
    if (includeUsd && assets.length > 0) {
      const priceCandidates = [...assets]
        .sort((a, b) => (b.inflow.count + b.outflow.count) - (a.inflow.count + a.outflow.count))
        .slice(0, MAX_PRICED_ASSETS)
      valuation.assetsPriceCandidates = priceCandidates.length
      const pairs = priceCandidates
        .map(item => ({ item, coinId: coinIdForAsset(chainId, item.asset) }))
        .filter(pair => pair.coinId)
      if (pairs.length > 0) {
        const timestamp = latestFlowTimestamp ?? Math.floor(this.now() / 1000)
        valuation.priceTimestamp = timestamp
        let priceMap = {}
        try {
          priceMap = await this.pricing.historical(pairs.map(pair => pair.coinId), timestamp, { signal })
        } catch (error) {
          if (signal?.aborted) throw error
          warnings.push(`DefiLlama 价格查询失败，USD 估值未生成：${errorInfo(error).message}`)
        }
        for (const pair of pairs) {
          const price = priceMap?.[pair.coinId]
          if (!price || !Number.isFinite(price.price) || price.price <= 0) continue
          const item = pair.item
          item.price = {
            usd: price.price,
            source: 'defillama',
            ...(typeof price.symbol === 'string' ? { symbol: price.symbol } : {}),
            ...(Number.isFinite(price.timestamp) ? { timestamp: price.timestamp } : {}),
            ...(Number.isFinite(price.confidence) ? { confidence: price.confidence } : {}),
          }
          item.usd = {
            inflow: usdAmount(item.inflow.raw, item.asset.decimals, price.price),
            outflow: usdAmount(item.outflow.raw, item.asset.decimals, price.price),
            net: usdAmount(item.net.raw, item.asset.decimals, price.price),
          }
          valuation.assetsPriced += 1
        }
      }
      valuation.assetsUnpriced = assetsTotal - valuation.assetsPriced
    }
    const turnoverCount = item => item.inflow.count + item.outflow.count
    const usdTurnover = item => (item.usd
      ? Math.abs(item.usd.inflow ?? 0) + Math.abs(item.usd.outflow ?? 0)
      : null)
    assets.sort((a, b) => {
      const aTurnover = usdTurnover(a)
      const bTurnover = usdTurnover(b)
      const aPriced = aTurnover !== null
      const bPriced = bTurnover !== null
      if (aPriced !== bPriced) return aPriced ? -1 : 1
      if (aPriced && bTurnover !== null && aTurnover !== bTurnover) return bTurnover - aTurnover
      return turnoverCount(b) - turnoverCount(a)
    })
    const returned = Math.min(assets.length, assetsLimit)
    const visibleAssets = assets.slice(0, assetsLimit)
    const securityCoverage = await this._screenFlowAssets(visibleAssets, {
      chainId, includeSecurity, securityLimit, warnings, signal,
    })
    return {
      ...result,
      assets: visibleAssets,
      assetsTotal,
      assetsReturned: returned,
      assetsLimit,
      assetsOmitted: Math.max(0, assetsTotal - returned),
      assetsTruncated: assetsTotal > assetsLimit,
      assetsOrder: includeUsd ? 'usd-turnover-desc-then-unpriced-by-count' : 'interaction-count-desc',
      valuation,
      securityCoverage,
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  /**
   * Screen only the ERC-20 assets that will actually be returned. GoPlus has no
   * record for many spam tokens; absence is reported and never treated as safe.
   */
  async _screenFlowAssets(assets, {
    chainId, includeSecurity, securityLimit, warnings, signal,
    eligible: eligiblePredicate = item => item.asset?.kind === 'erc20' && typeof item.asset.contract === 'string',
    addressOf = item => item.asset?.contract,
    normalize = normalizeTokenSecurity,
  }) {
    const eligible = assets.filter(eligiblePredicate)
    if (!includeSecurity) return { enabled: false }
    const coverage = {
      enabled: true,
      source: 'goplus',
      chain: chainId,
      limit: securityLimit,
      eligible: eligible.length,
      requested: 0,
      available: 0,
      fromCache: 0,
      noData: 0,
      failed: 0,
      notChecked: 0,
      cacheTtlHours: GOPLUS_TOKEN_SECURITY_TTL_MS / (60 * 60 * 1000),
      taxSignalThresholdPercent: GOPLUS_TAX_SIGNAL_THRESHOLD_PERCENT,
      caveats: GOPLUS_CAVEATS,
    }
    const candidates = eligible.slice(0, securityLimit)
    coverage.requested = candidates.length
    coverage.notChecked = eligible.length - candidates.length
    let failures = 0
    for (const item of candidates) {
      if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
      const tokenAddress = addressOf(item)
      const cached = this.securityCache.get(chainId, tokenAddress)
      if (cached) {
        item.security = { ...structuredClone(cached.security), cached: true }
        coverage.fromCache += 1
        coverage.available += 1
        try { await this.usage.recordCacheHit('goplus', 'token_security') } catch { /* best effort */ }
        continue
      }
      try {
        const raw = await this.goplus.tokenSecurity(chainId, tokenAddress, { signal })
        const summary = raw ? normalize(raw, this.now()) : null
        if (!summary) {
          coverage.noData += 1
          item.security = { available: false, source: 'goplus', reason: 'GoPlus 未返回该代币数据（不代表安全）' }
          continue
        }
        await this.securityCache.set(chainId, tokenAddress, summary)
        item.security = { ...summary, cached: false }
        coverage.available += 1
      } catch (error) {
        if (signal?.aborted) throw error
        coverage.failed += 1
        failures += 1
        if (failures === 1) warnings.push(`GoPlus 代币安全查询失败，相关资产未获得安全数据：${errorInfo(error).message}`)
      }
    }
    if (failures > 1) warnings.push(`另有 ${failures - 1} 个代币的 GoPlus 安全查询失败`)
    return coverage
  }

  async _analyzeFlowsEtherscan({ address, chain, warnings, assetFilter, direction, limit, signal }) {
    this._requirePlatform('etherscan')
    const jobs = [
      this.etherscan.txlist(chain.id, address, { page: 1, offset: FLOW_SCAN_LIMIT, sort: 'desc' }, { signal }),
      this.etherscan.internalTxlist(chain.id, address, { page: 1, offset: FLOW_SCAN_LIMIT, sort: 'desc' }, { signal }),
      this.etherscan.tokentx(chain.id, address, { page: 1, offset: FLOW_SCAN_LIMIT, sort: 'desc' }, { signal }),
    ]
    const settled = await Promise.allSettled(jobs)
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    const names = ['普通交易', '内部交易', 'ERC-20 转账']
    const arrays = []
    let firstError
    settled.forEach((result, index) => {
      if (result.status === 'fulfilled') arrays.push(result.value)
      else {
        arrays.push([])
        firstError ??= result.reason
        pushError(warnings, `${names[index]}查询失败`, result.reason)
      }
    })
    if (settled.every(result => result.status === 'rejected')) throw firstError
    const flows = aggregateFlows({
      address,
      chain,
      txList: arrays[0],
      internalList: arrays[1],
      tokenTransfers: arrays[2],
      assetFilter,
      direction,
      limit,
    })
    const streamStatus = {
      transactions: settled[0].status === 'fulfilled' ? 'ok' : 'failed',
      internalTransactions: settled[1].status === 'fulfilled' ? 'ok' : 'failed',
      tokenTransfers: settled[2].status === 'fulfilled' ? 'ok' : 'failed',
    }
    const completeness = applyFlowStreamStatus(flows, streamStatus)
    return {
      ok: true,
      platform: 'etherscan',
      ...completeness.body,
      links: this._links(chain, address, 'address'),
      ...(warnings.length > 0 ? { warnings } : {}),
      coverage: {
        ...completeness.coverage,
        scannedLimitPerKind: FLOW_SCAN_LIMIT,
      },
    }
  }

  async _analyzeFlowsBlockscout({ address, chain, warnings, assetFilter, direction, limit, pages, signal }) {
    this._requirePlatform('blockscout')
    const settled = await Promise.allSettled([
      this.blockscout.transactions(chain.id, address, { pages, signal }),
      this.blockscout.tokenTransfers(chain.id, address, { pages, signal }),
      this.blockscout.internalTransactions(chain.id, address, { pages, signal }),
      this.blockscout.address(chain.id, address, { signal }),
      this.blockscout.counters(chain.id, address, { signal }),
    ])
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    const [txResult, tokenResult, internalResult, addressResult, countersResult] = settled
    const names = ['普通交易', 'ERC-20 转账', '内部交易']
    const streamResults = [txResult, tokenResult, internalResult]
    let firstError
    streamResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        firstError ??= result.reason
        pushError(warnings, `Blockscout ${names[index]}查询失败`, result.reason)
      }
    })
    if (streamResults.every(result => result.status === 'rejected')) throw firstError
    const txRows = txResult.status === 'fulfilled' ? txResult.value.items.map(blockscoutTxToFlowRow) : []
    const tokenItems = tokenResult.status === 'fulfilled' ? tokenResult.value.items : []
    const erc20Items = tokenItems.filter(item => typeof item?.token_type !== 'string' || item.token_type.toUpperCase() === 'ERC-20')
    const tokenRows = erc20Items.map(blockscoutTokenTransferToFlowRow)
    const internalRows = internalResult.status === 'fulfilled' ? internalResult.value.items.map(blockscoutInternalToFlowRow) : []
    const addressInfo = addressResult.status === 'fulfilled' ? normalizeBlockscoutAddress(addressResult.value) : null
    if (addressResult.status === 'rejected') pushError(warnings, 'Blockscout 地址信息查询失败', addressResult.reason)
    if (countersResult.status === 'rejected') pushError(warnings, 'Blockscout 计数查询失败', countersResult.reason)
    const counters = countersResult.status === 'fulfilled' ? countersResult.value : null
    const flows = aggregateFlows({
      address,
      chain,
      txList: txRows,
      internalList: internalRows,
      tokenTransfers: tokenRows,
      assetFilter,
      direction,
      limit,
    })
    const streamStatus = {
      transactions: txResult.status === 'fulfilled' ? 'ok' : 'failed',
      tokenTransfers: tokenResult.status === 'fulfilled' ? 'ok' : 'failed',
      internalTransactions: internalResult.status === 'fulfilled' ? 'ok' : 'failed',
    }
    const completeness = applyFlowStreamStatus(flows, streamStatus)
    const pagesFetched = {
      transactions: txResult.status === 'fulfilled' ? txResult.value.pagesFetched : null,
      tokenTransfers: tokenResult.status === 'fulfilled' ? tokenResult.value.pagesFetched : null,
      internalTransactions: internalResult.status === 'fulfilled' ? internalResult.value.pagesFetched : null,
    }
    const hasMore = {
      transactions: txResult.status === 'fulfilled' ? txResult.value.hasMore : null,
      tokenTransfers: tokenResult.status === 'fulfilled' ? tokenResult.value.hasMore : null,
      internalTransactions: internalResult.status === 'fulfilled' ? internalResult.value.hasMore : null,
    }
    const totals = counters
      ? { transactions: counters.transactionsCount, tokenTransfers: counters.tokenTransfersCount }
      : null
    return {
      ok: true,
      platform: 'blockscout',
      ...completeness.body,
      ...(addressInfo ? { addressInfo } : {}),
      links: this._links(chain, address, 'address'),
      ...(warnings.length > 0 ? { warnings } : {}),
      coverage: {
        ...completeness.coverage,
        window: `Blockscout 游标分页返回的最近记录（每类最多请求 ${pages} 页、每页 50 条），不是全量历史`,
        scannedLimitPerKind: pages * 50,
        pagesRequested: pages,
        pagesFetched,
        hasMore,
        ...(totals ? { totals } : {}),
        ...(tokenItems.length !== erc20Items.length ? { excludedNonErc20TokenTransfers: tokenItems.length - erc20Items.length } : {}),
        note: `${flows.coverage.note} Blockscout 每页最多 50 条，本次每类最多请求 ${pages} 页；totals 来自地址 counters，hasMore=true 表示仍有更早记录未覆盖；数据流失败时对应 pagesFetched/hasMore 为 null 且 partial=true。`,
      },
    }
  }

  async _decodeTransactionWithBlockscout(chainId, hash, logLimit, signal) {
    this._requirePlatform('blockscout')
    const [transaction, logs] = await Promise.all([
      this.blockscout.transaction(chainId, hash, { signal }),
      this.blockscout.transactionLogs(chainId, hash, { signal, pages: 5 }),
    ])
    return normalizeBlockscoutTransactionDecoding(transaction, logs, { logLimit })
  }

  async explainTransaction(args = {}, signal) {
    const hash = requireTxHash(args.txHash)
    const decodeArg = args.decode === undefined ? undefined : requireBoolean(args.decode, 'decode')
    const decodeLogLimit = optionalInteger(args.decodeLogLimit, 'decodeLogLimit', { min: 1, max: 50, defaultValue: 12 })
    this._requirePlatform('etherscan')
    const { chain, warnings } = await this._resolveChain(args.chainId, signal)
    const shouldDecode = decodeArg === true || (decodeArg === undefined && await this._blockscoutReady())
    const jobs = [
      this.etherscan.getTransactionByHash(chain.id, hash, { signal }),
      this.etherscan.getTransactionReceipt(chain.id, hash, { signal }),
    ]
    if (shouldDecode) jobs.push(this._decodeTransactionWithBlockscout(chain.id, hash, decodeLogLimit, signal))
    const [txResult, receiptResult, decodeResult] = await Promise.allSettled(jobs)
    if (txResult.status === 'rejected') throw txResult.reason
    if (txResult.value === null || typeof txResult.value !== 'object') {
      throw new CryptoTrackerError('TRANSACTION_NOT_FOUND', 'Etherscan 节点未找到这笔交易；请确认链和哈希，或交易可能仍在传播中')
    }
    if (signal?.aborted) throw signal.reason ?? new CryptoTrackerError('ABORTED', '请求已取消')
    let abiDecoding = null
    if (decodeResult) {
      if (decodeResult.status === 'fulfilled') abiDecoding = decodeResult.value
      else pushError(warnings, 'ABI/日志解码失败', decodeResult.reason)
    }
    let receipt = null
    let receiptFailed = false
    if (receiptResult.status === 'fulfilled') receipt = receiptResult.value && typeof receiptResult.value === 'object' ? receiptResult.value : null
    else {
      receiptFailed = true
      pushError(warnings, '交易回执查询失败', receiptResult.reason)
    }
    const blockHash = receipt?.blockNumber ?? txResult.value.blockNumber
    let block = null
    if (typeof blockHash === 'string' && blockHash.startsWith('0x')) {
      try {
        block = await this.etherscan.getBlockByNumber(chain.id, blockHash, { signal })
      } catch (error) {
        if (signal?.aborted) throw error
        pushError(warnings, '区块时间查询失败', error)
      }
    }
    const transaction = normalizeTransaction(txResult.value, receipt, block, chain)
    if (receipt === null && receiptFailed) transaction.status = 'unknown'
    return {
      ok: true,
      platform: 'etherscan',
      chain: chainSummary(chain),
      transaction,
      pending: receipt === null ? (receiptFailed ? null : true) : false,
      receiptState: receipt ? 'loaded' : receiptFailed ? 'failed' : 'pending',
      ...(abiDecoding ? { abiDecoding } : {}),
      links: this._links(chain, hash, 'tx'),
      notes: [
        '交易执行费 = gasUsed × effectiveGasPrice；不含 L2 的 L1 数据费、blob 费等，因此不应把它当作所有网络上的最终总手续费。',
        'transaction.logs.erc20Transfers 是按事件主题提取的原始摘要（最多 6 条，未补代币元数据）；启用 ABI/日志解码时，用 abiDecoding 看事件名与参数。',
        'abiDecoding 由 Blockscout 的已验证 ABI 解码结果整理；未验证合约、未解析的代理实现或非标准事件可能缺失，未解码日志保留 topics/data。abiDecoding.logs 默认最多展示 12 条，可用 decodeLogLimit 调整。',
        '代币符号和名称可能被合约伪造；状态、合约地址、交易哈希与日志数量是更直接的链上证据。',
      ],
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }

  async _lookupLabels({ chainId, addresses, family = labelFamilyForChainId(chainId) }, signal, options = {}) {
    this._requirePlatform('metasleuth')
    const normalizeAddress = family === 'evm'
      ? value => requireAddress(value, 'addresses[]')
      : family === 'solana'
        ? value => requireSolanaAddress(value, 'addresses[]')
        : family === 'tron'
          ? value => requireTronAddress(value, 'addresses[]')
          : value => requireBitcoinAddress(value, 'addresses[]')
    const addressKey = value => family === 'evm' ? value.toLowerCase() : value
    const unique = []
    for (const value of addresses) {
      const address = normalizeAddress(value)
      if (!unique.some(existing => addressKey(existing) === addressKey(address))) unique.push(address)
    }
    const results = new Map()
    const missing = []
    let cacheHits = 0
    for (const address of unique) {
      const hit = this.labels.get(chainId, address)
      if (hit) {
        results.set(addressKey(address), { ...hit.label, cached: true, cachedAt: hit.cachedAt })
        cacheHits += 1
      } else {
        missing.push(address)
      }
    }
    if (cacheHits > 0 && options.cacheHits !== false) {
      for (let index = 0; index < cacheHits; index += 1) await this.usage.recordCacheHit('metasleuth', 'labels')
    }
    if (missing.length > 0) {
      let rows
      if (missing.length === 1) {
        rows = [await this.metasleuth.labels(chainId, missing[0], { signal })]
      } else {
        rows = await this.metasleuth.batchLabels(chainId, missing, { signal })
      }
      const byAddress = new Map()
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row && typeof row.address === 'string') byAddress.set(addressKey(row.address), row)
      }
      for (const address of missing) {
        const raw = byAddress.get(addressKey(address)) ?? {}
        const label = normalizeLabel(chainId, address, raw)
        await this.labels.set(chainId, address, label)
        results.set(addressKey(address), { ...label, cached: false })
      }
    }
    const labels = unique.map(address => results.get(addressKey(address)))
    const quota = this.usage.snapshot().quota.metasleuth
    return { chainId, family, labels, quota }
  }

  async lookupLabels(args = {}, signal) {
    const networkChoice = requireEnum(args.network, 'network', ['auto', 'evm', 'solana', 'tron', 'bitcoin'], 'auto')
    let chainId
    let family = null
    if (args.chainId !== undefined && args.chainId !== null && args.chainId !== '') {
      if (!Number.isInteger(args.chainId)) throw new CryptoTrackerError('INVALID_ARGUMENT', 'chainId 必须是整数')
      if (args.chainId === 0 || (args.chainId < 0 && ![-3, -2, -1].includes(args.chainId))) {
        throw new CryptoTrackerError('INVALID_ARGUMENT', 'MetaSleuth chainId 必须是正数，或 -3（Solana）、-2（Tron）、-1（Bitcoin）')
      }
      chainId = args.chainId
      family = labelFamilyForChainId(chainId)
    }
    let addresses = args.addresses
    if (addresses === undefined && typeof args.address === 'string') addresses = [args.address]
    if (!Array.isArray(addresses) || addresses.length < 1) {
      throw new CryptoTrackerError('INVALID_ARGUMENT', 'addresses 必须是非空数组（1–5 个同链地址）')
    }
    if (addresses.length > 5) throw new CryptoTrackerError('INVALID_ARGUMENT', '一次最多查询 5 个地址，避免一次消耗过多点数')
    if (networkChoice !== 'auto') {
      if (family && family !== networkChoice) {
        throw new CryptoTrackerError('INVALID_ARGUMENT', `network=${networkChoice} 与 chainId=${chainId}（${family}）不匹配`)
      }
      family = networkChoice
    }
    if (!family) {
      const detected = addresses.map(addressFamily)
      if (detected.some(value => value === null)) {
        throw new CryptoTrackerError('INVALID_ADDRESS', '地址数组中有无法识别的地址；支持 EVM、Solana、Tron 与 Bitcoin 主网地址')
      }
      const families = [...new Set(detected)]
      if (families.length > 1) {
        throw new CryptoTrackerError('INVALID_ARGUMENT', '一次标签查询的地址必须属于同一条链；请按链分批查询')
      }
      family = families[0]
    }
    if (chainId === undefined) {
      chainId = family === 'evm'
        ? this.settings.get().defaultChainId
        : family === 'solana' ? -3 : family === 'tron' ? -2 : -1
    }
    const result = await this._lookupLabels({ chainId, addresses, family }, signal)
    return {
      ok: true,
      platform: 'metasleuth',
      chainId,
      family,
      labels: result.labels,
      quota: result.quota,
      cacheTtlHours: 24,
      note: '每个未缓存地址消耗 1 个 MetaSleuth Address Label 点数；成功结果（包括未命中）本地缓存 24 小时。EVM 使用正数 chainId（省略时为默认链），Solana/Tron/Bitcoin 分别使用 -3/-2/-1，也可由地址格式自动识别。标签是第三方情报，不等于法律或投资结论。MetaSleuth 风险评分是独立的付费 API，本插件未接入。',
    }
  }
}

export { isEvmAddress, isTxHash } from './util.js'
