/** Cross-chain status lookups: LI.FI (LI.FI-indexed routes) and LayerZero Scan. */
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout } from './util.js'

export const LIFI_BASE_URL = 'https://li.quest/v1'
export const LAYERZERO_BASE_URL = 'https://scan.layerzero-api.com/v1'

/** Drop null/empty provider fields so not-found and sparse records stay small. */
function compactValue(value) {
  if (value === null || value === undefined) return undefined
  if (Array.isArray(value)) {
    const items = value.map(compactValue).filter(item => item !== undefined)
    return items.length > 0 ? items : undefined
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, raw] of Object.entries(value)) {
      const cleaned = compactValue(raw)
      if (cleaned !== undefined) out[key] = cleaned
    }
    return Object.keys(out).length > 0 ? out : undefined
  }
  return value
}

function legSummary(leg) {
  if (!leg || typeof leg !== 'object') return null
  const token = leg.token && typeof leg.token === 'object' ? leg.token : null
  return {
    txHash: typeof leg.txHash === 'string' ? leg.txHash : null,
    chainId: Number.isFinite(Number(leg.chainId)) ? Number(leg.chainId) : null,
    amount: leg.amount === undefined || leg.amount === null ? null : String(leg.amount),
    token: token ? {
      symbol: typeof token.symbol === 'string' ? token.symbol : null,
      address: typeof token.address === 'string' ? token.address : null,
      decimals: Number.isFinite(Number(token.decimals)) ? Number(token.decimals) : null,
      priceUSD: token.priceUSD ?? null,
    } : null,
    amountUSD: leg.amountUSD ?? null,
    gasAmountUSD: leg.gasAmountUSD ?? null,
    gasUsed: leg.gasUsed ?? null,
    txLink: typeof leg.txLink === 'string' ? leg.txLink : null,
    timestamp: Number.isFinite(Number(leg.timestamp)) ? Number(leg.timestamp) : null,
  }
}

export function normalizeLiFiStatus(raw) {
  if (!raw || typeof raw !== 'object') return null
  const status = typeof raw.status === 'string' ? raw.status : 'UNKNOWN'
  const batch = Array.isArray(raw.batchStatus) ? raw.batchStatus : null
  const quote = raw.quote && typeof raw.quote === 'object' ? raw.quote : null
  return compactValue({
    provider: 'lifi',
    found: status !== 'NOT_FOUND',
    status,
    substatus: raw.substatus ?? null,
    substatusMessage: raw.substatusMessage ?? null,
    transactionId: raw.transactionId ?? null,
    tool: raw.tool ?? null,
    fromAddress: raw.fromAddress ?? null,
    toAddress: raw.toAddress ?? null,
    sending: legSummary(raw.sending),
    receiving: legSummary(raw.receiving),
    explorerLink: raw.lifiExplorerLink ?? null,
    quote: quote ? {
      tool: quote.tool ?? null,
      fromAmount: quote.estimate?.fromAmount ?? quote.action?.fromAmount ?? null,
      toAmount: quote.estimate?.toAmount ?? null,
      toAmountMin: quote.estimate?.toAmountMin ?? null,
      createdAt: quote.createdAt ?? null,
    } : null,
    fillUnknownReason: raw.fillUnknownReason ?? null,
    ...(batch ? {
      batchStatusCount: batch.length,
      batchStatus: batch.slice(0, 5).map(entry => ({
        index: entry?.index ?? null,
        success: entry?.success ?? null,
        calls: Array.isArray(entry?.calls) ? entry.calls.slice(0, 5).map(call => ({
          callIndex: call?.callIndex ?? null,
          status: call?.status ?? null,
          substatus: call?.substatus ?? null,
          tool: call?.tool ?? null,
          sending: legSummary(call?.sending),
          receiving: legSummary(call?.receiving),
        })) : [],
      })),
    } : {}),
  })
}

export function normalizeLayerZeroMessage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const pathway = raw.pathway && typeof raw.pathway === 'object' ? raw.pathway : {}
  const source = raw.source && typeof raw.source === 'object' ? raw.source : {}
  const destination = raw.destination && typeof raw.destination === 'object' ? raw.destination : null
  const withoutValue = value => typeof value === 'string' ? value : null
  const party = value => {
    if (!value || typeof value !== 'object') return null
    return {
      chain: withoutValue(value.chain),
      name: withoutValue(value.name),
      id: withoutValue(value.id),
      address: withoutValue(value.address),
    }
  }
  const tx = value => {
    if (!value || typeof value !== 'object') return null
    return {
      txHash: withoutValue(value.txHash),
      blockNumber: value.blockNumber === undefined || value.blockNumber === null ? null : String(value.blockNumber),
      blockTimestamp: Number.isFinite(Number(value.blockTimestamp)) ? Number(value.blockTimestamp) : null,
      from: withoutValue(value.from),
    }
  }
  return compactValue({
    provider: 'layerzero',
    guid: withoutValue(raw.guid),
    status: typeof raw.status?.name === 'string' ? raw.status.name : null,
    statusMessage: typeof raw.status?.message === 'string' ? raw.status.message : null,
    pathway: {
      srcEid: Number.isFinite(Number(pathway.srcEid)) ? Number(pathway.srcEid) : null,
      dstEid: Number.isFinite(Number(pathway.dstEid)) ? Number(pathway.dstEid) : null,
      sender: party(pathway.sender),
      receiver: party(pathway.receiver),
      nonce: Number.isFinite(Number(pathway.nonce)) ? Number(pathway.nonce) : null,
    },
    source: {
      status: withoutValue(source.status),
      tx: tx(source.tx),
      failedTxCount: Array.isArray(source.failedTx) && source.failedTx.length > 0 ? source.failedTx.length : null,
    },
    destination: destination ? {
      status: withoutValue(destination.status),
      tx: tx(destination.tx),
      payloadStoredTx: withoutValue(destination.payloadStoredTx),
      failedTxCount: Array.isArray(destination.failedTx) && destination.failedTx.length > 0 ? destination.failedTx.length : null,
    } : null,
    verification: {
      dvnStatus: raw.verification?.dvn?.status ?? null,
      sealerStatus: raw.verification?.sealer?.status ?? null,
    },
    created: raw.created ?? null,
    updated: raw.updated ?? null,
  })
}

export function normalizeLayerZeroMessages(raw) {
  const list = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw) ? raw : []
  return list.map(normalizeLayerZeroMessage).filter(Boolean)
}

export class CrossChainClient {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.usage = options.usage
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 20000
    this.lifiBaseUrl = options.lifiBaseUrl ?? LIFI_BASE_URL
    this.layerZeroBaseUrl = options.layerZeroBaseUrl ?? LAYERZERO_BASE_URL
  }

  async _record(action, startedAt, ok, errorCode) {
    try {
      await this.usage.record({
        platform: 'crosschain', action, ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail a query */ }
  }

  async _getJson(url, action, signal) {
    const startedAt = this.now()
    let recorded = false
    try {
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url, {
          method: 'GET', redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.2' },
        }, { timeoutMs: this.timeoutMs, signal })
      } catch (error) {
        if (signal?.aborted) throw error
        throw new CryptoTrackerError('CROSSCHAIN_NETWORK', '跨链状态查询请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = null }
      if (response.status === 404) {
        // A 404 is a normal "not indexed" scope result, not a provider failure.
        await this._record(action, startedAt, true)
        recorded = true
        throw new CryptoTrackerError('CROSSCHAIN_NOT_FOUND', '未找到该交易对应的跨链记录')
      }
      if (response.status === 429) throw new CryptoTrackerError('CROSSCHAIN_RATE_LIMIT', '跨链状态服务触发限流，请稍后重试')
      if (response.status === 400) throw new CryptoTrackerError('CROSSCHAIN_BAD_REQUEST', '跨链状态服务拒绝了请求，请检查交易哈希和链参数')
      if (!response.ok) throw new CryptoTrackerError('CROSSCHAIN_UNAVAILABLE', `跨链状态服务暂不可用（HTTP ${response.status}）`)
      if (payload === null || typeof payload !== 'object') throw new CryptoTrackerError('CROSSCHAIN_API_ERROR', '跨链状态服务返回了无法解析的响应')
      await this._record(action, startedAt, true)
      recorded = true
      return payload
    } catch (error) {
      if (signal?.aborted) throw error
      if (!recorded) {
        await this._record(action, startedAt, false, typeof error?.code === 'string' ? error.code : 'CROSSCHAIN_ERROR')
      }
      throw error
    }
  }

  /** LI.FI only indexes transactions it routed. A 404/NOT_FOUND is a scope limit, not proof of failure. */
  async lifiStatus(txHash, options = {}) {
    const url = new URL(`${this.lifiBaseUrl.replace(/\/+$/, '')}/status`)
    url.searchParams.set('txHash', txHash)
    if (Number.isInteger(options.fromChain)) url.searchParams.set('fromChain', String(options.fromChain))
    if (Number.isInteger(options.toChain)) url.searchParams.set('toChain', String(options.toChain))
    if (typeof options.bridge === 'string' && options.bridge) url.searchParams.set('bridge', options.bridge)
    try {
      return await this._getJson(url.toString(), 'lifi.status', options.signal)
    } catch (error) {
      if (error?.code === 'CROSSCHAIN_NOT_FOUND') return { status: 'NOT_FOUND' }
      throw error
    }
  }

  /** LayerZero Scan returns only LayerZero messages for a source transaction hash. */
  async layerZeroMessages(txHash, options = {}) {
    const url = `${this.layerZeroBaseUrl.replace(/\/+$/, '')}/messages/tx/${encodeURIComponent(txHash)}`
    try {
      const payload = await this._getJson(url, 'layerzero.messages', options.signal)
      return normalizeLayerZeroMessages(payload)
    } catch (error) {
      if (error?.code === 'CROSSCHAIN_NOT_FOUND') return []
      throw error
    }
  }
}
