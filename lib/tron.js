/** TronGrid v1 client: TRX account state, TRC-20 balances/metadata and confirmed TRC-20 transfers. */
import { createHash } from 'node:crypto'
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, formatUnits } from './util.js'

export const TRONGRID_BASE_URL = 'https://api.trongrid.io'
export const TRONGRID_TEST_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
export const USDT_TRC20_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
export const TRON_BALANCE_META_LIMIT = 60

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

function encodeBase58(buffer) {
  let number = 0n
  for (const byte of buffer) number = (number << 8n) | BigInt(byte)
  let encoded = ''
  while (number > 0n) {
    encoded = BASE58_ALPHABET[Number(number % 58n)] + encoded
    number /= 58n
  }
  for (const byte of buffer) {
    if (byte !== 0) break
    encoded = `1${encoded}`
  }
  return encoded
}

/** Tron Base58Check address: version byte 0x41 + 20 bytes + 4-byte double-SHA256 checksum. */
export function isTronAddress(value) {
  if (typeof value !== 'string' || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return false
  const bytes = decodeBase58(value)
  if (!bytes || bytes.length !== 25 || bytes[0] !== 0x41) return false
  const first = createHash('sha256').update(bytes.subarray(0, 21)).digest()
  const checksum = createHash('sha256').update(first).digest().subarray(0, 4)
  return checksum.equals(bytes.subarray(21))
}

export function requireTronAddress(value, field = 'address') {
  if (!isTronAddress(value)) {
    throw new CryptoTrackerError('INVALID_ADDRESS', `${field} 必须是有效的 Tron Base58Check 地址（T 开头，34 位）`)
  }
  return value
}

export function tronBase58ToHex(value) {
  if (!isTronAddress(value)) return null
  const bytes = decodeBase58(value)
  return bytes ? bytes.subarray(0, 21).toString('hex') : null
}

/** TronGrid v1 transaction endpoints use 21-byte hex addresses (41 + 20 bytes). */
export function tronHexToBase58(value) {
  if (typeof value !== 'string') return null
  const hex = value.replace(/^0x/i, '')
  if (!/^41[0-9a-fA-F]{40}$/.test(hex)) return null
  const body = Buffer.from(hex, 'hex')
  const checksum = createHash('sha256')
    .update(createHash('sha256').update(body).digest())
    .digest()
    .subarray(0, 4)
  const address = encodeBase58(Buffer.concat([body, checksum]))
  return isTronAddress(address) ? address : null
}

function readDecimals(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? Math.min(36, parsed) : null
}

function sameTronAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a === b
}

export function normalizeTronTransfer(raw, address) {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.type === 'string' && raw.type !== 'Transfer') return null
  const from = typeof raw.from === 'string' ? raw.from : null
  const to = typeof raw.to === 'string' ? raw.to : null
  const fromMe = sameTronAddress(address, from)
  const toMe = sameTronAddress(address, to)
  if (fromMe && toMe) return null
  if (!fromMe && !toMe) return null
  const direction = fromMe ? 'out' : 'in'
  const token = raw.token_info && typeof raw.token_info === 'object' ? raw.token_info : {}
  const decimalsRaw = readDecimals(token.decimals)
  const decimals = decimalsRaw ?? 0
  const rawAmount = typeof raw.value === 'string' && /^\d+$/.test(raw.value) ? raw.value : null
  const timestampRaw = Number(raw.block_timestamp)
  const timestamp = Number.isFinite(timestampRaw)
    ? (timestampRaw > 1e12 ? Math.floor(timestampRaw / 1000) : timestampRaw)
    : null
  return {
    timestamp,
    hash: typeof raw.transaction_id === 'string' ? raw.transaction_id : null,
    direction,
    from,
    to,
    counterparty: direction === 'in' ? from : to,
    asset: {
      kind: 'trc20',
      contract: typeof token.address === 'string' ? token.address : null,
      symbol: typeof token.symbol === 'string' && token.symbol ? token.symbol : '未知代币',
      name: typeof token.name === 'string' && token.name ? token.name : '未知代币',
      decimals,
    },
    amount: {
      raw: rawAmount,
      formatted: rawAmount === null ? null : formatUnits(rawAmount, decimals, 8),
    },
    source: 'trc20-transfer',
  }
}

/**
 * Parse successful native TRX transfers from a TronGrid v1 account transaction.
 * One transaction can contain multiple contracts, so callers receive an array.
 */
export function normalizeTronNativeTransfers(raw, address) {
  if (!raw || typeof raw !== 'object') return []
  const ret = Array.isArray(raw.ret) ? raw.ret[0] : null
  if (ret && typeof ret.contractRet === 'string' && ret.contractRet !== 'SUCCESS') return []
  const contracts = Array.isArray(raw.raw_data?.contract) ? raw.raw_data.contract : []
  const timestampRaw = Number(raw.block_timestamp)
  const timestamp = Number.isFinite(timestampRaw)
    ? (timestampRaw > 1e12 ? Math.floor(timestampRaw / 1000) : timestampRaw)
    : null
  const hash = typeof raw.txID === 'string' ? raw.txID : null
  const rows = []
  for (const contract of contracts) {
    if (contract?.type !== 'TransferContract') continue
    const value = contract.parameter?.value
    const from = rawTronAddress(value?.owner_address)
    const to = rawTronAddress(value?.to_address)
    if (!from || !to) continue
    const fromMe = from === address
    const toMe = to === address
    if (fromMe === toMe) continue
    const amount = value?.amount
    const rawAmount = typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0
      ? String(amount)
      : typeof amount === 'string' && /^\d+$/.test(amount) ? amount : null
    if (rawAmount === null || rawAmount === '0') continue
    rows.push({
      timestamp,
      hash,
      direction: fromMe ? 'out' : 'in',
      from,
      to,
      counterparty: fromMe ? to : from,
      asset: { kind: 'native', symbol: 'TRX', name: 'TRON', decimals: 6 },
      amount: {
        raw: rawAmount,
        formatted: formatUnits(rawAmount, 6, 6),
      },
      source: 'trx-transfer',
    })
  }
  return rows
}

function rawTronAddress(value) {
  if (typeof value !== 'string') return null
  if (value.startsWith('T')) return isTronAddress(value) ? value : null
  return tronHexToBase58(value)
}

function matchesTronAsset(asset, filter) {
  if (!filter) return true
  const wanted = filter.trim().toLowerCase()
  if (!wanted) return true
  return [asset.symbol, asset.contract, asset.name].some(value => typeof value === 'string' && value.toLowerCase() === wanted)
}

export function filterTronTransfers(rows, { direction = 'all', asset, limit = 10 } = {}) {
  const matched = []
  let filteredOut = 0
  for (const row of rows) {
    if (!row) continue
    if (direction !== 'all' && row.direction !== direction) { filteredOut += 1; continue }
    if (asset && !matchesTronAsset(row.asset, asset)) { filteredOut += 1; continue }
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

export class TronGridClient {
  constructor(options = {}) {
    this.getApiKey = options.getApiKey
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.usage = options.usage
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 20000
    this.baseUrl = options.baseUrl ?? TRONGRID_BASE_URL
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
    if (!key) throw new CryptoTrackerError('TRONGRID_KEY_MISSING', '未配置 TronGrid API Key，请到「设置 → 虚拟币追踪」的 TronGrid（Tron）平台填入')
    return key
  }

  async _record(action, startedAt, ok, errorCode) {
    try {
      await this.usage.record({
        platform: 'trongrid', action, ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail a query */ }
  }

  async _get(path, params = {}, options = {}) {
    const action = options.action ?? 'request'
    const key = await this._key()
    const url = new URL(`${this.baseUrl.replace(/\/+$/, '')}${path}`)
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value))
    }
    const cacheKey = url.toString()
    if (!options.fresh) {
      const cached = this._cacheEntry(cacheKey)
      if (cached) {
        try { await this.usage.recordCacheHit('trongrid', action) } catch { /* best effort */ }
        return structuredClone(cached.value)
      }
    }
    const startedAt = this.now()
    try {
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url.toString(), {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.2', 'TRON-PRO-API-KEY': key },
        }, { timeoutMs: this.timeoutMs, signal: options.signal })
      } catch (error) {
        if (options.signal?.aborted) throw error
        throw new CryptoTrackerError('TRONGRID_NETWORK', 'TronGrid 请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = null }
      if (response.status === 401 || response.status === 403) {
        throw new CryptoTrackerError('TRONGRID_AUTH', 'TronGrid API Key 无效或无权限，请到设置中检查 TronGrid Key')
      }
      if (response.status === 429) {
        throw new CryptoTrackerError('TRONGRID_RATE_LIMIT', 'TronGrid 触发限流或额度不足，请稍后重试或检查控制台配额')
      }
      if (!response.ok) {
        throw new CryptoTrackerError('TRONGRID_UNAVAILABLE', `TronGrid 服务暂不可用（HTTP ${response.status}）`)
      }
      if (!payload || typeof payload !== 'object') {
        throw new CryptoTrackerError('TRONGRID_API_ERROR', 'TronGrid 返回了无法解析的响应')
      }
      if (typeof payload.Error === 'string') {
        const rateLimited = /rate|credit|limit/i.test(payload.Error)
        throw new CryptoTrackerError(rateLimited ? 'TRONGRID_RATE_LIMIT' : 'TRONGRID_API_ERROR', rateLimited
          ? 'TronGrid 触发限流或额度不足，请稍后重试或检查控制台配额'
          : `TronGrid 返回错误：${payload.Error.slice(0, 200)}`)
      }
      if (payload.success === false) {
        throw new CryptoTrackerError('TRONGRID_API_ERROR', 'TronGrid 拒绝了请求，请检查地址、参数或 API Key 权限')
      }
      await this._record(action, startedAt, true)
      if (this.cacheTtlMs > 0) this._cache.set(cacheKey, { at: this.now(), value: structuredClone(payload) })
      return payload
    } catch (error) {
      if (options.signal?.aborted) throw error
      await this._record(action, startedAt, false, typeof error?.code === 'string' ? error.code : 'TRONGRID_ERROR')
      throw error
    }
  }

  async account(address, options = {}) {
    requireTronAddress(address)
    const payload = await this._get(`/v1/accounts/${address}`, {}, { ...options, action: options.action ?? 'account' })
    const account = Array.isArray(payload.data) ? payload.data[0] ?? null : null
    return { account, meta: payload.meta ?? null }
  }

  async trc20Balances(address, options = {}) {
    requireTronAddress(address)
    const payload = await this._get(`/v1/accounts/${address}/trc20/balance`, {
      limit: options.limit ?? 200,
    }, { ...options, action: options.action ?? 'trc20.balances' })
    const items = []
    for (const entry of Array.isArray(payload.data) ? payload.data : []) {
      if (!entry || typeof entry !== 'object') continue
      for (const [contract, value] of Object.entries(entry)) {
        if (typeof contract === 'string' && value !== undefined && value !== null) {
          items.push({ contract, raw: String(value) })
        }
      }
    }
    return { items, meta: payload.meta ?? null }
  }

  /** Fetch metadata for up to 200 contracts, 20 per upstream request. */
  async trc20Info(contracts, options = {}) {
    const unique = [...new Set((contracts ?? []).filter(value => typeof value === 'string' && value.length > 0))].slice(0, 200)
    const items = []
    for (let index = 0; index < unique.length; index += 20) {
      const chunk = unique.slice(index, index + 20)
      const payload = await this._get('/v1/trc20/info', { contract_list: chunk.join(',') }, {
        ...options, action: options.action ?? 'trc20.info',
      })
      if (Array.isArray(payload.data)) items.push(...payload.data)
    }
    return items
  }

  async trc20Transfers(address, options = {}) {
    requireTronAddress(address)
    const pages = Number.isInteger(options.pages) ? Math.max(1, Math.min(5, options.pages)) : 1
    const items = []
    let meta = null
    let fingerprint = null
    let pagesFetched = 0
    for (let index = 0; index < pages; index += 1) {
      const payload = await this._get(`/v1/accounts/${address}/transactions/trc20`, {
        limit: options.limit ?? 100,
        order_by: 'block_timestamp,desc',
        only_confirmed: 'true',
        ...(fingerprint ? { fingerprint } : {}),
      }, { ...options, action: options.action ?? 'trc20.transfers' })
      pagesFetched += 1
      if (Array.isArray(payload.data)) items.push(...payload.data)
      meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : null
      fingerprint = typeof meta?.fingerprint === 'string' && meta.fingerprint ? meta.fingerprint : null
      if (!fingerprint) break
    }
    return { items, meta, pagesFetched }
  }

  async nativeTransfers(address, options = {}) {
    requireTronAddress(address)
    const pages = Number.isInteger(options.pages) ? Math.max(1, Math.min(5, options.pages)) : 1
    const items = []
    let meta = null
    let fingerprint = null
    let pagesFetched = 0
    for (let index = 0; index < pages; index += 1) {
      const payload = await this._get(`/v1/accounts/${address}/transactions`, {
        limit: options.limit ?? 100,
        order_by: 'block_timestamp,desc',
        only_confirmed: 'true',
        ...(fingerprint ? { fingerprint } : {}),
      }, { ...options, action: options.action ?? 'native.transfers' })
      pagesFetched += 1
      if (Array.isArray(payload.data)) items.push(...payload.data)
      meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : null
      fingerprint = typeof meta?.fingerprint === 'string' && meta.fingerprint ? meta.fingerprint : null
      if (!fingerprint) break
    }
    return { items, meta, pagesFetched }
  }
}
