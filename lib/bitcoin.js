/** Bitcoin mainnet data via mempool.space Esplora REST (no API key). */
import { createHash } from 'node:crypto'
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, formatUnits } from './util.js'

export const MEMPOOL_BASE_URL = 'https://mempool.space/api'
export const BITCOIN_PRICE_ID = 'coingecko:bitcoin'
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const BECH32M_CONST = 0x2bc830a3

function decodeBase58(value) {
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
  let zeros = 0
  while (zeros < value.length && value[zeros] === '1') zeros += 1
  return Buffer.concat([Buffer.alloc(zeros), body])
}

function doubleSha256(buffer) {
  return createHash('sha256').update(createHash('sha256').update(buffer).digest()).digest()
}

function isLegacyBitcoinAddress(value) {
  if (!/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(value)) return false
  const bytes = decodeBase58(value)
  if (!bytes || bytes.length !== 25 || (bytes[0] !== 0x00 && bytes[0] !== 0x05)) return false
  return doubleSha256(bytes.subarray(0, 21)).subarray(0, 4).equals(bytes.subarray(21))
}

function polymod(values) {
  let checksum = 1
  for (const value of values) {
    const top = checksum >>> 25
    checksum = (((checksum & 0x1ffffff) << 5) ^ value) >>> 0
    for (let index = 0; index < 5; index += 1) {
      if ((top >>> index) & 1) checksum ^= BECH32_GENERATORS[index]
    }
  }
  return checksum >>> 0
}

function hrpExpand(hrp) {
  const values = []
  for (const character of hrp) values.push(character.charCodeAt(0) >> 5)
  values.push(0)
  for (const character of hrp) values.push(character.charCodeAt(0) & 31)
  return values
}

function convertBits(data, from, to, pad) {
  let accumulator = 0
  let bits = 0
  const result = []
  const maxValue = (1 << to) - 1
  for (const value of data) {
    if (value < 0 || value >= (1 << from)) return null
    accumulator = (accumulator << from) | value
    bits += from
    while (bits >= to) {
      bits -= to
      result.push((accumulator >>> bits) & maxValue)
    }
  }
  if (pad) {
    if (bits > 0) result.push((accumulator << (to - bits)) & maxValue)
  } else if (bits >= from || ((accumulator << (to - bits)) & maxValue) !== 0) {
    return null
  }
  return result
}

function isBech32BitcoinAddress(value) {
  if (typeof value !== 'string' || value.length < 14 || value.length > 90) return false
  if (value !== value.toLowerCase() && value !== value.toUpperCase()) return false
  const lower = value.toLowerCase()
  const separator = lower.lastIndexOf('1')
  if (separator < 1 || separator + 7 > lower.length) return false
  const hrp = lower.slice(0, separator)
  if (hrp !== 'bc') return false
  const data = []
  for (const character of lower.slice(separator + 1)) {
    const index = BECH32_CHARSET.indexOf(character)
    if (index < 0) return false
    data.push(index)
  }
  if (data.length < 7) return false
  const version = data[0]
  if (version > 16) return false
  const checksum = polymod([...hrpExpand(hrp), ...data])
  if (checksum !== (version === 0 ? 1 : BECH32M_CONST)) return false
  const program = convertBits(data.slice(1, -6), 5, 8, false)
  if (!program) return false
  if (version === 0) return program.length === 20 || program.length === 32
  return program.length >= 2 && program.length <= 40
}

export function isBitcoinAddress(value) {
  return typeof value === 'string' && (isLegacyBitcoinAddress(value) || isBech32BitcoinAddress(value))
}

export function normalizeBitcoinAddress(value) {
  if (!isBitcoinAddress(value)) return null
  return value.toLowerCase().startsWith('bc1') ? value.toLowerCase() : value
}

export function requireBitcoinAddress(value, field = 'address') {
  const normalized = normalizeBitcoinAddress(value)
  if (!normalized) {
    throw new CryptoTrackerError('INVALID_ADDRESS', `${field} 必须是有效的 Bitcoin 主网地址（Base58Check 或 Bech32/Bech32m）`)
  }
  return normalized
}

export function normalizeBitcoinTransaction(raw, address) {
  if (!raw || typeof raw !== 'object' || typeof raw.txid !== 'string') return null
  let received = 0n
  let spent = 0n
  let inputs = 0
  let outputs = 0
  let coinbase = false
  const counterparties = new Set()
  for (const input of Array.isArray(raw.vin) ? raw.vin : []) {
    if (input?.is_coinbase) coinbase = true
    const previous = input?.prevout
    const owner = typeof previous?.scriptpubkey_address === 'string' ? previous.scriptpubkey_address : null
    if (owner === address) {
      spent += BigInt(previous.value ?? 0)
      inputs += 1
    } else if (owner) {
      counterparties.add(owner)
    }
  }
  for (const output of Array.isArray(raw.vout) ? raw.vout : []) {
    const owner = typeof output?.scriptpubkey_address === 'string' ? output.scriptpubkey_address : null
    if (owner === address) {
      received += BigInt(output.value ?? 0)
      outputs += 1
    } else if (owner) {
      counterparties.add(owner)
    }
  }
  const net = received - spent
  const status = raw.status && typeof raw.status === 'object' ? raw.status : {}
  const timestamp = Number.isFinite(Number(status.block_time)) ? Number(status.block_time) : null
  const blockHeight = Number.isFinite(Number(status.block_height)) ? Number(status.block_height) : null
  const allCounterparties = [...counterparties]
  const visibleCounterparties = allCounterparties.slice(0, 8)
  return {
    txid: raw.txid,
    timestamp,
    confirmed: Boolean(status.confirmed),
    blockHeight,
    direction: net > 0n ? 'in' : net < 0n ? 'out' : 'neutral',
    netSats: net.toString(),
    netBtc: formatUnits(net.toString(), 8, 8),
    receivedSats: received.toString(),
    spentSats: spent.toString(),
    inputsFromAddress: inputs,
    outputsToAddress: outputs,
    feeSats: Number.isFinite(Number(raw.fee)) ? Number(raw.fee) : null,
    isCoinbase: coinbase,
    counterparties: visibleCounterparties,
    counterpartyCount: allCounterparties.length,
    ...(allCounterparties.length > visibleCounterparties.length ? {
      counterpartiesTruncated: true,
      counterpartiesOmitted: allCounterparties.length - visibleCounterparties.length,
    } : {}),
  }
}

export function filterBitcoinTransactions(rows, { direction = 'all', limit = 10 } = {}) {
  const matched = rows.filter(row => {
    if (!row) return false
    if (direction === 'all') return true
    return row.direction === direction
  })
  // API order is newest first; unconfirmed transactions without block_time are kept first.
  matched.sort((a, b) => (b.timestamp ?? Number.POSITIVE_INFINITY) - (a.timestamp ?? Number.POSITIVE_INFINITY))
  return {
    transactions: matched.slice(0, limit),
    scanned: rows.length,
    matched: matched.length,
    returned: Math.min(matched.length, limit),
    filteredOut: rows.length - matched.length,
    truncated: matched.length > limit,
  }
}

export function normalizeBitcoinUtxo(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.txid !== 'string') return null
  const value = Number(raw.value)
  const status = raw.status && typeof raw.status === 'object' ? raw.status : {}
  return {
    txid: raw.txid,
    vout: Number.isInteger(Number(raw.vout)) ? Number(raw.vout) : null,
    valueSats: Number.isFinite(value) ? String(Math.trunc(value)) : '0',
    valueBtc: Number.isFinite(value) ? formatUnits(Math.trunc(value), 8, 8) : '0',
    confirmed: Boolean(status.confirmed),
    blockHeight: Number.isFinite(Number(status.block_height)) ? Number(status.block_height) : null,
    blockTime: Number.isFinite(Number(status.block_time)) ? Number(status.block_time) : null,
  }
}

export class MempoolClient {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.usage = options.usage
    this.now = options.now ?? Date.now
    // Public Esplora can be slow for very active addresses; keep this below the tool's total timeout.
    this.timeoutMs = options.timeoutMs ?? 30000
    this.baseUrl = options.baseUrl ?? MEMPOOL_BASE_URL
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

  async _record(action, startedAt, ok, errorCode) {
    try {
      await this.usage.record({
        platform: 'mempool', action, ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail a query */ }
  }

  async _get(path, action, options = {}) {
    const url = `${this.baseUrl.replace(/\/+$/, '')}${path}`
    if (!options.fresh) {
      const cached = this._cacheEntry(url)
      if (cached) {
        try { await this.usage.recordCacheHit('mempool', action) } catch { /* best effort */ }
        return structuredClone(cached.value)
      }
    }
    const startedAt = this.now()
    try {
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url, {
          method: 'GET', redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.2' },
        }, { timeoutMs: this.timeoutMs, signal: options.signal })
      } catch (error) {
        if (options.signal?.aborted) throw error
        if (error?.message === '请求超时') {
          throw new CryptoTrackerError('MEMPOOL_TIMEOUT', `mempool.space 请求超时（${Math.round(this.timeoutMs / 1000)} 秒），公共实例可能繁忙，请稍后重试`)
        }
        throw new CryptoTrackerError('MEMPOOL_NETWORK', 'mempool.space API 请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = null }
      if (response.status === 429) {
        throw new CryptoTrackerError('MEMPOOL_RATE_LIMIT', 'mempool.space 公共实例触发限流，请稍后重试')
      }
      if (response.status === 404) {
        throw new CryptoTrackerError('MEMPOOL_NOT_FOUND', 'mempool.space 未找到该 Bitcoin 地址或交易')
      }
      if (response.status === 400) {
        throw new CryptoTrackerError('MEMPOOL_BAD_REQUEST', 'mempool.space 拒绝了请求（HTTP 400）；可能是地址 UTXO 过多或参数无效')
      }
      if (!response.ok) {
        throw new CryptoTrackerError('MEMPOOL_UNAVAILABLE', `mempool.space API 暂不可用（HTTP ${response.status}）`)
      }
      if (payload === null || typeof payload !== 'object') {
        throw new CryptoTrackerError('MEMPOOL_API_ERROR', 'mempool.space 返回了无法解析的响应')
      }
      await this._record(action, startedAt, true)
      if (this.cacheTtlMs > 0) this._cache.set(url, { at: this.now(), value: structuredClone(payload) })
      return payload
    } catch (error) {
      if (options.signal?.aborted) throw error
      await this._record(action, startedAt, false, typeof error?.code === 'string' ? error.code : 'MEMPOOL_ERROR')
      throw error
    }
  }

  async address(address, options = {}) {
    requireBitcoinAddress(address)
    return this._get(`/address/${encodeURIComponent(address)}`, options.action ?? 'bitcoin.address', options)
  }

  async transactions(address, options = {}) {
    requireBitcoinAddress(address)
    const payload = await this._get(`/address/${encodeURIComponent(address)}/txs`, options.action ?? 'bitcoin.transactions', options)
    if (!Array.isArray(payload)) throw new CryptoTrackerError('MEMPOOL_API_ERROR', 'mempool.space 交易响应不是数组')
    return payload
  }

  async utxos(address, options = {}) {
    requireBitcoinAddress(address)
    const payload = await this._get(`/address/${encodeURIComponent(address)}/utxo`, options.action ?? 'bitcoin.utxos', options)
    if (!Array.isArray(payload)) throw new CryptoTrackerError('MEMPOOL_API_ERROR', 'mempool.space UTXO 响应不是数组')
    return payload
  }
}
