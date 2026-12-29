/** Blockscout API v2 client: paginated EVM history, decoded explorer data and credit accounting. */
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, sleep } from './util.js'
import { BLOCKSCOUT_DAILY_CREDITS } from './usage-store.js'

export const BLOCKSCOUT_BASE_URL = 'https://api.blockscout.com'
export const BLOCKSCOUT_TEST_ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

function readNumberHeader(headers, name) {
  const raw = headers?.get?.(name)
  if (raw === null || raw === undefined || raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

function quotaFromHeaders(headers) {
  const remaining = readNumberHeader(headers, 'x-credits-remaining')
  const rpsLimit = readNumberHeader(headers, 'x-ratelimit-limit')
  if (remaining === undefined && rpsLimit === undefined) return null
  return {
    ...(remaining === undefined ? {} : { remaining, limit: BLOCKSCOUT_DAILY_CREDITS }),
    ...(rpsLimit === undefined ? {} : { rpsLimit }),
  }
}

function safeMessage(text, payload) {
  const message = typeof payload?.error === 'string' ? payload.error
    : typeof payload?.message === 'string' ? payload.message : ''
  if (message) return message.slice(0, 300)
  if (typeof text === 'string' && text.trim().length > 0) return text.trim().slice(0, 300)
  return ''
}

function mapHttpError(status, message) {
  if (status === 401 || status === 402 || status === 403) {
    return new CryptoTrackerError('BLOCKSCOUT_AUTH', 'Blockscout 未通过鉴权或当前额度不可用（HTTP ' + status + '）。请确认 Blockscout API Key 已正确保存，且当前套餐/免费 credits 仍可用')
  }
  if (status === 429) return new CryptoTrackerError('BLOCKSCOUT_RATE_LIMIT', 'Blockscout 请求触发限流，请稍后重试')
  if (status === 404) return new CryptoTrackerError('BLOCKSCOUT_NOT_FOUND', 'Blockscout 未找到该资源：该链可能不在当前 API 套餐中，或地址/交易不存在')
  if (status >= 500) return new CryptoTrackerError('BLOCKSCOUT_UNAVAILABLE', 'Blockscout 服务暂时不可用，请稍后重试')
  return new CryptoTrackerError('BLOCKSCOUT_API_ERROR', `Blockscout 返回错误（HTTP ${status}）${message ? `：${message}` : ''}`)
}

function isoToSeconds(value) {
  if (typeof value !== 'string') return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0
}

function hashOf(value) {
  if (typeof value === 'string') return value
  return typeof value?.hash === 'string' ? value.hash : ''
}

/** Convert one Blockscout transaction into the neutral shape consumed by aggregateFlows(). */
export function blockscoutTxToFlowRow(tx) {
  const item = tx && typeof tx === 'object' ? tx : {}
  return {
    hash: item.hash,
    blockNumber: item.block_number,
    timeStamp: isoToSeconds(item.timestamp),
    from: hashOf(item.from),
    to: hashOf(item.to),
    value: item.value ?? '0',
    isError: item.status === 'error' || item.result === 'error' ? '1' : '0',
    txreceipt_status: '1',
    method: typeof item.method === 'string' ? item.method : null,
    transaction_types: Array.isArray(item.transaction_types) ? item.transaction_types : [],
    fee: typeof item.fee?.value === 'string' ? item.fee.value : null,
  }
}

/** Convert one Blockscout ERC-20 transfer into the neutral shape consumed by aggregateFlows(). */
export function blockscoutTokenTransferToFlowRow(transfer) {
  const item = transfer && typeof transfer === 'object' ? transfer : {}
  const decimals = item.token?.decimals ?? item.total?.decimals
  return {
    hash: item.transaction_hash,
    blockNumber: item.block_number,
    timeStamp: isoToSeconds(item.timestamp),
    from: hashOf(item.from),
    to: hashOf(item.to),
    value: item.total?.value ?? '0',
    contractAddress: typeof item.token?.address_hash === 'string' ? item.token.address_hash : null,
    tokenSymbol: typeof item.token?.symbol === 'string' ? item.token.symbol : null,
    tokenName: typeof item.token?.name === 'string' ? item.token.name : null,
    tokenDecimal: decimals ?? '0',
    tokenType: typeof item.token_type === 'string' ? item.token_type : 'ERC-20',
    logIndex: item.log_index,
  }
}

/** Convert one Blockscout internal transaction into the neutral shape consumed by aggregateFlows(). */
export function blockscoutInternalToFlowRow(tx) {
  const item = tx && typeof tx === 'object' ? tx : {}
  return {
    hash: item.transaction_hash,
    blockNumber: item.block_number,
    timeStamp: isoToSeconds(item.timestamp),
    from: hashOf(item.from),
    to: hashOf(item.to),
    value: item.value ?? '0',
    isError: item.success === false || Boolean(item.error) ? '1' : '0',
    type: typeof item.type === 'string' ? item.type : null,
  }
}

/** Keep only the address facts useful to the Agent; never echo arbitrary metadata. */
export function normalizeBlockscoutAddress(info) {
  if (!info || typeof info !== 'object') return null
  const tags = []
  for (const source of [info.public_tags, info.private_tags, info.metadata?.tags]) {
    if (!Array.isArray(source)) continue
    for (const tag of source) {
      const tagName = typeof tag === 'string' ? tag : typeof tag?.name === 'string' ? tag.name : ''
      if (tagName && !tags.includes(tagName)) tags.push(tagName)
    }
  }
  const name = typeof info.name === 'string' && info.name ? info.name : null
  const ens = typeof info.ens_domain_name === 'string' && info.ens_domain_name ? info.ens_domain_name : null
  const reputation = typeof info.reputation === 'string' ? info.reputation : null
  return {
    hash: info.hash,
    ...(name ? { name } : {}),
    ...(ens ? { ens } : {}),
    isContract: info.is_contract === true,
    isVerified: info.is_verified === true,
    isScam: info.is_scam === true,
    ...(reputation ? { reputation } : {}),
    ...(tags.length > 0 ? { tags: tags.slice(0, 12) } : {}),
  }
}

function normalizedAddress(value) {
  if (typeof value === 'string') return value
  return value && typeof value === 'object' && typeof value.hash === 'string' ? value.hash : null
}

function normalizedMethodId(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^(0x)?[0-9a-fA-F]{8}$/.test(trimmed)) return null
  return `0x${trimmed.replace(/^0x/i, '').toLowerCase()}`
}

function normalizeDecodedCall(decoded) {
  if (!decoded || typeof decoded !== 'object') return null
  const parameters = Array.isArray(decoded.parameters)
    ? decoded.parameters.filter(parameter => parameter && typeof parameter === 'object').map(parameter => ({
      name: typeof parameter.name === 'string' ? parameter.name : null,
      type: typeof parameter.type === 'string' ? parameter.type : null,
      ...(typeof parameter.indexed === 'boolean' ? { indexed: parameter.indexed } : {}),
      value: parameter.value ?? null,
    }))
    : []
  return {
    methodCall: typeof decoded.method_call === 'string' ? decoded.method_call : null,
    methodId: normalizedMethodId(decoded.method_id),
    parameters,
  }
}

/** Turn Blockscout's decoded_input and decoded logs into a compact, stable shape. */
export function normalizeBlockscoutTransactionDecoding(transaction, logPage, { logLimit = 12 } = {}) {
  const logs = Array.isArray(logPage?.items) ? logPage.items : []
  const rows = logs.map((log, position) => {
    const decoded = normalizeDecodedCall(log?.decoded)
    const base = {
      index: Number.isFinite(Number(log?.index)) ? Number(log.index) : position,
      address: normalizedAddress(log?.address),
    }
    if (decoded) return { ...base, event: decoded.methodCall, eventId: decoded.methodId, parameters: decoded.parameters }
    return {
      ...base,
      event: null,
      eventId: null,
      parameters: [],
      topics: Array.isArray(log?.topics) ? log.topics : [],
      ...(typeof log?.data === 'string' ? { data: log.data } : {}),
    }
  })
  const limit = Number.isInteger(logLimit) ? Math.max(1, Math.min(50, logLimit)) : 12
  const decodedCount = rows.filter(row => row.event !== null).length
  return {
    source: 'blockscout',
    input: normalizeDecodedCall(transaction?.decoded_input),
    logs: {
      fetched: rows.length,
      decoded: decodedCount,
      undecoded: rows.length - decodedCount,
      returned: Math.min(rows.length, limit),
      truncated: rows.length > limit,
      hasMore: Boolean(logPage?.hasMore),
      pagesFetched: Number.isInteger(logPage?.pagesFetched) ? logPage.pagesFetched : 0,
      items: rows.slice(0, limit),
    },
  }
}

export class BlockscoutClient {
  constructor(options) {
    this.getApiKey = options.getApiKey
    this.usage = options.usage
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 25000
    this.baseUrl = options.baseUrl ?? BLOCKSCOUT_BASE_URL
    this.minIntervalMs = options.minIntervalMs ?? Math.ceil(1000 / (options.ratePerSecond ?? 5))
    this._tail = Promise.resolve()
    this._lastStart = 0
  }

  async _acquire(signal) {
    const previous = this._tail
    let release
    this._tail = new Promise(resolve => { release = resolve })
    await previous
    try {
      const wait = this.minIntervalMs - (this.now() - this._lastStart)
      if (wait > 0) await sleep(wait, signal)
      this._lastStart = this.now()
      return () => release()
    } catch (error) {
      release()
      throw error
    }
  }

  async _record(action, chainId, ok, startedAt, quota, errorCode) {
    try {
      await this.usage.record({
        platform: 'blockscout',
        action,
        chainId,
        ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(quota ? { quota } : {}),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail the query */ }
  }

  async call(chainId, path, options = {}) {
    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new CryptoTrackerError('BLOCKSCOUT_INVALID_CHAIN', 'chainId 必须是正整数')
    }
    const key = await this.getApiKey()
    if (typeof key !== 'string' || key.trim().length === 0) {
      throw new CryptoTrackerError('BLOCKSCOUT_KEY_MISSING', '尚未配置 Blockscout API Key。请打开「设置 → 虚拟币追踪」，选择 Blockscout 并保存 Key')
    }
    const action = options.action ?? 'request'
    const signal = options.signal
    const release = await this._acquire(signal)
    const startedAt = this.now()
    let recorded = false
    let quota = null
    try {
      const url = new URL(`${this.baseUrl.replace(/\/+$/, '')}/${chainId}/api/v2${path}`)
      for (const [name, value] of Object.entries(options.params ?? {})) {
        if (value !== undefined && value !== null) url.searchParams.set(name, String(value))
      }
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url, {
          method: 'GET',
          redirect: 'error',
          headers: {
            accept: 'application/json',
            authorization: `Bearer ${key.trim()}`,
            'user-agent': 'dsh-crypto-tracker/0.2',
          },
        }, { timeoutMs: this.timeoutMs, signal })
      } catch (error) {
        if (signal?.aborted) {
          await this._record(action, chainId, false, startedAt, null, 'ABORTED')
          recorded = true
          throw error
        }
        await this._record(action, chainId, false, startedAt, null, 'BLOCKSCOUT_NETWORK')
        recorded = true
        throw new CryptoTrackerError('BLOCKSCOUT_NETWORK', error?.code === 'DIRECT_AND_PROXY_FAILED'
          ? 'Blockscout 网络不可达：直连与本机代理均失败，请检查网络或代理设置'
          : 'Blockscout 请求失败，请检查网络或稍后重试')
      }
      quota = quotaFromHeaders(response.headers)
      const text = await response.text()
      let payload
      try { payload = JSON.parse(text) } catch { payload = null }
      if (!response.ok) {
        const error = mapHttpError(response.status, safeMessage(text, payload))
        await this._record(action, chainId, false, startedAt, quota, error.code)
        recorded = true
        throw error
      }
      if (payload === null || typeof payload !== 'object') {
        const error = new CryptoTrackerError('BLOCKSCOUT_BAD_RESPONSE', 'Blockscout 返回了无法解析的响应')
        await this._record(action, chainId, false, startedAt, quota, error.code)
        recorded = true
        throw error
      }
      await this._record(action, chainId, true, startedAt, quota)
      recorded = true
      return payload
    } finally {
      if (!recorded) await this._record(action, chainId, false, startedAt, quota, 'BLOCKSCOUT_ERROR')
      release()
    }
  }

  async page(chainId, path, options = {}) {
    const action = options.action ?? 'page'
    const payload = await this.call(chainId, path, { ...options, action })
    if (!payload || !Array.isArray(payload.items)) {
      throw new CryptoTrackerError('BLOCKSCOUT_BAD_RESPONSE', 'Blockscout 返回的列表格式异常')
    }
    return {
      items: payload.items,
      nextPageParams: payload.next_page_params && typeof payload.next_page_params === 'object' ? payload.next_page_params : null,
    }
  }

  async collect(chainId, path, options = {}) {
    const maxPages = Math.min(20, Math.max(1, options.pages ?? 5))
    const action = options.action ?? 'pages'
    const items = []
    const baseParams = { ...(options.params ?? {}) }
    let params = {}
    let pagesFetched = 0
    let nextPageParams = null
    while (pagesFetched < maxPages) {
      const page = await this.page(chainId, path, { params: { ...baseParams, ...params }, action, signal: options.signal })
      pagesFetched += 1
      items.push(...page.items)
      nextPageParams = page.nextPageParams
      if (!nextPageParams) break
      params = nextPageParams
    }
    return { items, pagesFetched, hasMore: Boolean(nextPageParams), nextPageParams }
  }

  async address(chainId, address, options = {}) {
    return this.call(chainId, `/addresses/${address}`, { ...options, action: options.action ?? 'address' })
  }

  async transaction(chainId, hash, options = {}) {
    return this.call(chainId, `/transactions/${encodeURIComponent(hash)}`, { ...options, action: options.action ?? 'transaction' })
  }

  async transactionLogs(chainId, hash, options = {}) {
    return this.collect(chainId, `/transactions/${encodeURIComponent(hash)}/logs`, {
      ...options,
      pages: options.pages ?? 5,
      action: options.action ?? 'transaction.logs',
    })
  }

  async counters(chainId, address, options = {}) {
    const data = await this.call(chainId, `/addresses/${address}/counters`, { ...options, action: options.action ?? 'counters' })
    return {
      transactionsCount: Number.isFinite(Number(data.transactions_count)) ? Number(data.transactions_count) : null,
      tokenTransfersCount: Number.isFinite(Number(data.token_transfers_count)) ? Number(data.token_transfers_count) : null,
      gasUsageCount: Number.isFinite(Number(data.gas_usage_count)) ? Number(data.gas_usage_count) : null,
    }
  }

  async transactions(chainId, address, options = {}) {
    return this.collect(chainId, `/addresses/${address}/transactions`, { ...options, action: options.action ?? 'txlist' })
  }

  async tokenTransfers(chainId, address, options = {}) {
    return this.collect(chainId, `/addresses/${address}/token-transfers`, { ...options, action: options.action ?? 'tokentx' })
  }

  async internalTransactions(chainId, address, options = {}) {
    return this.collect(chainId, `/addresses/${address}/internal-transactions`, { ...options, action: options.action ?? 'txlistinternal' })
  }

  async tokens(chainId, address, options = {}) {
    return this.collect(chainId, `/addresses/${address}/tokens`, {
      ...options,
      action: options.action ?? 'tokens',
      params: { type: options.type ?? 'ERC-20', ...(options.params ?? {}) },
    })
  }
}
