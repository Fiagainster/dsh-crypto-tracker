/** Helius Solana data: Wallet API balances/transfers and a JSON-RPC connection check. */
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, formatUnits } from './util.js'

export const HELIUS_RPC_URL = 'https://mainnet.helius-rpc.com'
export const HELIUS_WALLET_BASE_URL = 'https://api.helius.xyz/v1/wallet'
/** Helius Wallet API uses the all-ones mint to represent native SOL transfers. */
export const SOLANA_NATIVE_MINT = 'So11111111111111111111111111111111111111111'
export const SOLANA_WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112'

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export function decodeBase58(value) {
  if (typeof value !== 'string' || value.length === 0) return null
  let number = 0n
  for (const character of value) {
    const index = BASE58_ALPHABET.indexOf(character)
    if (index < 0) return null
    number = number * 58n + BigInt(index)
  }
  let hex = number.toString(16)
  if (hex === '0') hex = ''
  if (hex.length % 2 === 1) hex = `0${hex}`
  const body = hex ? Buffer.from(hex, 'hex') : Buffer.alloc(0)
  let leadingZeros = 0
  while (leadingZeros < value.length && value[leadingZeros] === '1') leadingZeros += 1
  return Buffer.concat([Buffer.alloc(leadingZeros), body])
}

export function isSolanaAddress(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return false
  const bytes = decodeBase58(value)
  return Boolean(bytes && bytes.length === 32)
}

export function requireSolanaAddress(value, field = 'address') {
  if (!isSolanaAddress(value)) {
    throw new CryptoTrackerError('INVALID_ADDRESS', `${field} 必须是有效的 Solana Base58 公钥（解码后 32 字节）`)
  }
  return value
}

function readDecimals(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? Math.min(36, parsed) : 0
}

function formatDecimalNumber(value, maxFractionDigits = 8) {
  if (!Number.isFinite(value)) return null
  const fixed = value.toFixed(maxFractionDigits)
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed
}

/**
 * Normalize one Helius Wallet API transfer entry. Input amounts are already
 * human-readable; amountRaw + decimals are preferred for exact formatting.
 */
export function normalizeSolanaTransfer(raw) {
  if (!raw || typeof raw !== 'object') return null
  const direction = raw.direction === 'in' || raw.direction === 'out' ? raw.direction : null
  if (!direction) return null
  const timestampRaw = Number(raw.timestamp)
  const timestamp = Number.isFinite(timestampRaw)
    ? (timestampRaw > 1e12 ? Math.floor(timestampRaw / 1000) : timestampRaw)
    : null
  const decimals = readDecimals(raw.decimals)
  const rawAmount = typeof raw.amountRaw === 'string' && /^\d+$/.test(raw.amountRaw) ? raw.amountRaw : null
  const amountNumber = Number(raw.amount)
  const formatted = rawAmount !== null
    ? formatUnits(rawAmount, decimals, 8)
    : formatDecimalNumber(amountNumber)
  const mint = typeof raw.mint === 'string' && raw.mint ? raw.mint : null
  const symbol = typeof raw.symbol === 'string' && raw.symbol ? raw.symbol : '未知代币'
  const isNative = mint === SOLANA_NATIVE_MINT || mint === SOLANA_WRAPPED_SOL_MINT || (mint === null && symbol === 'SOL')
  return {
    timestamp,
    signature: typeof raw.signature === 'string' ? raw.signature : null,
    direction,
    counterparty: typeof raw.counterparty === 'string' ? raw.counterparty : null,
    asset: {
      kind: isNative ? 'native' : 'spl',
      mint,
      symbol,
      decimals,
      ...(typeof raw.name === 'string' && raw.name ? { name: raw.name } : {}),
    },
    amount: {
      raw: rawAmount,
      formatted,
      ...(Number.isFinite(amountNumber) ? { apiAmount: amountNumber } : {}),
    },
    source: 'solana-transfer',
  }
}

function matchesAsset(asset, filter) {
  if (!filter) return true
  const wanted = filter.trim().toLowerCase()
  if (!wanted) return true
  if (asset.kind === 'native' && ['native', '原生代币', 'sol'].includes(wanted)) return true
  return [asset.symbol, asset.mint, asset.name].some(value => typeof value === 'string' && value.toLowerCase() === wanted)
}

export function filterSolanaTransfers(rows, { direction = 'all', asset, limit = 10 } = {}) {
  const matched = []
  let filteredOut = 0
  for (const row of rows) {
    if (!row) continue
    if (direction !== 'all' && row.direction !== direction) { filteredOut += 1; continue }
    if (asset && !matchesAsset(row.asset, asset)) { filteredOut += 1; continue }
    matched.push(row)
  }
  matched.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
  return {
    transfers: matched.slice(0, limit),
    scanned: rows.length,
    matched: matched.length,
    returned: Math.min(matched.length, limit),
    filteredOut,
    truncated: matched.length > limit,
  }
}

export class HeliusClient {
  constructor(options = {}) {
    this.getApiKey = options.getApiKey
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.usage = options.usage
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 20000
    this.rpcBaseUrl = options.rpcBaseUrl ?? HELIUS_RPC_URL
    this.walletBaseUrl = options.walletBaseUrl ?? HELIUS_WALLET_BASE_URL
    this.cacheTtlMs = options.cacheTtlMs ?? 30000
    this._cache = new Map()
  }

  _cacheEntry(key) {
    if (this.cacheTtlMs <= 0) return null
    const entry = this._cache.get(key)
    if (!entry) return null
    if (this.now() - entry.at >= this.cacheTtlMs) {
      this._cache.delete(key)
      return null
    }
    return entry
  }

  clearCache() {
    this._cache.clear()
  }

  async _key() {
    const raw = typeof this.getApiKey === 'function' ? await this.getApiKey() : ''
    const key = typeof raw === 'string' ? raw.trim() : ''
    if (!key) throw new CryptoTrackerError('HELIUS_KEY_MISSING', '未配置 Helius API Key，请到「设置 → 虚拟币追踪」的 Helius（Solana）平台填入')
    return key
  }

  async _record(action, startedAt, ok, errorCode) {
    try {
      await this.usage.record({
        platform: 'helius', action, ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail a query */ }
  }

  async _recorded(action, signal, work) {
    const startedAt = this.now()
    try {
      const result = await work()
      await this._record(action, startedAt, true)
      return result
    } catch (error) {
      if (signal?.aborted) throw error
      await this._record(action, startedAt, false, errorInfoCode(error))
      throw error
    }
  }

  async _requestJson(url, init, signal) {
    let response
    try {
      response = await fetchWithTimeout(this.fetchImpl, url, {
        method: init.method ?? 'GET',
        redirect: 'error',
        headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.2', ...(init.headers ?? {}) },
        ...(init.body === undefined ? {} : { body: init.body }),
      }, { timeoutMs: this.timeoutMs, signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new CryptoTrackerError('HELIUS_NETWORK', 'Helius 请求失败，请检查网络或稍后重试')
    }
    const text = await response.text()
    let payload = null
    try { payload = JSON.parse(text) } catch { payload = null }
    if (response.status === 401 || response.status === 403) {
      throw new CryptoTrackerError('HELIUS_AUTH', 'Helius API Key 无效或无权限，请到设置中检查 Helius Key')
    }
    if (response.status === 429) {
      throw new CryptoTrackerError('HELIUS_RATE_LIMIT', 'Helius 触发限流或免费额度不足，请稍后重试或检查项目用量')
    }
    if (!response.ok) {
      throw new CryptoTrackerError('HELIUS_UNAVAILABLE', `Helius 服务暂不可用（HTTP ${response.status}）`)
    }
    if (!payload || typeof payload !== 'object') {
      throw new CryptoTrackerError('HELIUS_API_ERROR', 'Helius 返回了无法解析的响应')
    }
    return payload
  }

  async _rpc(method, params, { signal, action } = {}) {
    return this._recorded(action ?? method, signal, async () => {
      const key = await this._key()
      const payload = await this._requestJson(
        `${this.rpcBaseUrl.replace(/\/+$/, '')}/?api-key=${encodeURIComponent(key)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) },
        signal,
      )
      if (payload.error && typeof payload.error === 'object') {
        throw new CryptoTrackerError('HELIUS_RPC_ERROR', `Helius RPC 返回错误：${String(payload.error.message ?? '未知错误').slice(0, 200)}`)
      }
      return payload.result
    })
  }

  async getSlot(options = {}) {
    const slot = await this._rpc('getSlot', [], { signal: options.signal, action: options.action ?? 'getSlot' })
    if (!Number.isFinite(Number(slot))) throw new CryptoTrackerError('HELIUS_RPC_ERROR', 'Helius RPC 未返回有效的 slot')
    return Number(slot)
  }

  async walletBalances(address, options = {}) {
    requireSolanaAddress(address)
    const key = await this._key()
    const action = options.action ?? 'wallet.balances'
    const cacheKey = `balances:${address}`
    if (!options.fresh) {
      const cached = this._cacheEntry(cacheKey)
      if (cached) {
        try { await this.usage.recordCacheHit('helius', action) } catch { /* best effort */ }
        return structuredClone(cached.value)
      }
    }
    const url = `${this.walletBaseUrl.replace(/\/+$/, '')}/${address}/balances?limit=100&showZeroBalance=false&showNative=true`
    const payload = await this._recorded(action, options.signal, async () => {
      const payload = await this._requestJson(url, {
        method: 'GET', headers: { 'x-api-key': key },
      }, options.signal)
      if (payload.error) throw new CryptoTrackerError('HELIUS_API_ERROR', 'Helius 余额接口返回错误')
      if (!Array.isArray(payload.balances)) throw new CryptoTrackerError('HELIUS_API_ERROR', 'Helius 余额响应缺少 balances 数组')
      return payload
    })
    if (this.cacheTtlMs > 0) this._cache.set(cacheKey, { at: this.now(), value: structuredClone(payload) })
    return payload
  }

  async walletTransfers(address, options = {}) {
    requireSolanaAddress(address)
    const key = await this._key()
    const action = options.action ?? 'wallet.transfers'
    const pages = Number.isInteger(options.pages) ? Math.max(1, Math.min(5, options.pages)) : 1
    const cacheKey = `transfers:${address}:${pages}`
    if (!options.fresh) {
      const cached = this._cacheEntry(cacheKey)
      if (cached) {
        try { await this.usage.recordCacheHit('helius', action) } catch { /* best effort */ }
        return structuredClone(cached.value)
      }
    }
    const baseUrl = `${this.walletBaseUrl.replace(/\/+$/, '')}/${address}/transfers`
    const items = []
    let cursor = null
    let pagination = null
    let pagesFetched = 0
    for (let index = 0; index < pages; index += 1) {
      const url = new URL(baseUrl)
      url.searchParams.set('limit', '100')
      if (cursor) url.searchParams.set('cursor', cursor)
      const page = await this._recorded(action, options.signal, async () => {
        const payload = await this._requestJson(url.toString(), {
          method: 'GET', headers: { 'x-api-key': key },
        }, options.signal)
        if (payload.error) throw new CryptoTrackerError('HELIUS_API_ERROR', 'Helius 转账接口返回错误')
        if (!Array.isArray(payload.data)) throw new CryptoTrackerError('HELIUS_API_ERROR', 'Helius 转账响应缺少 data 数组')
        return payload
      })
      pagesFetched += 1
      items.push(...page.data)
      pagination = page.pagination && typeof page.pagination === 'object' ? page.pagination : null
      cursor = pagination?.hasMore && typeof pagination.nextCursor === 'string' && pagination.nextCursor
        ? pagination.nextCursor
        : null
      if (!cursor) break
    }
    const payload = { data: items, pagination, pagesFetched }
    if (this.cacheTtlMs > 0) this._cache.set(cacheKey, { at: this.now(), value: structuredClone(payload) })
    return payload
  }
}

function errorInfoCode(error) {
  return typeof error?.code === 'string' && error.code ? error.code : 'HELIUS_ERROR'
}
