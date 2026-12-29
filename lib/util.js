/** Small dependency-free helpers used across Host modules. */
import { CryptoTrackerError } from './errors.js'

export const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
export const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/

export function isEvmAddress(value) {
  return typeof value === 'string' && EVM_ADDRESS_RE.test(value)
}

export function isTxHash(value) {
  return typeof value === 'string' && TX_HASH_RE.test(value)
}

export function requireAddress(value, field = 'address') {
  if (!isEvmAddress(value)) {
    throw new CryptoTrackerError('INVALID_ADDRESS', `${field} 必须是 0x 开头的 40 位十六进制 EVM 地址`)
  }
  return value
}

export function requireTxHash(value) {
  if (!isTxHash(value)) {
    throw new CryptoTrackerError('INVALID_TRANSACTION_HASH', 'txHash 必须是 0x 开头的 64 位十六进制交易哈希')
  }
  return value
}

/**
 * Read an optional integer argument or tool parameter.
 * @param {unknown} value
 * @param {string} name
 * @param {{min?: number, max?: number, defaultValue?: number}} [options]
 */
export function optionalInteger(value, name, options = {}) {
  if (value === undefined || value === null || value === '') {
    if (options.defaultValue !== undefined) return options.defaultValue
    return undefined
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new CryptoTrackerError('INVALID_ARGUMENT', `${name} 必须是整数`)
  }
  if (options.min !== undefined && value < options.min) {
    throw new CryptoTrackerError('INVALID_ARGUMENT', `${name} 不能小于 ${options.min}`)
  }
  if (options.max !== undefined && value > options.max) {
    throw new CryptoTrackerError('INVALID_ARGUMENT', `${name} 不能大于 ${options.max}`)
  }
  return value
}

/**
 * Convert an integer amount in base units into a decimal string without floating-point math.
 * Extra fractional digits are truncated, never rounded. Negative values are supported.
 * @param {string | number | bigint} raw
 * @param {number} decimals
 * @param {number} [maxFractionDigits]
 */
export function formatUnits(raw, decimals = 0, maxFractionDigits = 8) {
  let text = typeof raw === 'number' ? Math.trunc(raw).toString() : String(raw).trim()
  if (!/^-?\d+$/.test(text)) return '0'
  const negative = text.startsWith('-')
  if (negative) text = text.slice(1)
  text = text.replace(/^0+(?=\d)/, '')
  const digits = Number.isInteger(decimals) && decimals >= 0 ? Math.min(decimals, 36) : 0
  text = text.padStart(digits + 1, '0')
  const whole = text.slice(0, text.length - digits) || '0'
  let fraction = digits > 0 ? text.slice(text.length - digits) : ''
  fraction = fraction.replace(/0+$/, '')
  if (Number.isInteger(maxFractionDigits) && maxFractionDigits >= 0 && fraction.length > maxFractionDigits) {
    if (whole === '0') {
      // Keep tiny values meaningful: preserve leading zeros plus up to the requested
      // number of significant fractional digits instead of truncating them all to zero.
      const firstSignificant = fraction.search(/[1-9]/)
      if (firstSignificant >= 0) {
        fraction = fraction.slice(0, Math.min(fraction.length, firstSignificant + maxFractionDigits)).replace(/0+$/, '')
      } else {
        fraction = ''
      }
    } else {
      fraction = fraction.slice(0, maxFractionDigits).replace(/0+$/, '')
    }
  }
  let out = fraction.length > 0 ? `${whole}.${fraction}` : whole
  if (negative && out !== '0') out = `-${out}`
  return out
}

/** Convert an unsigned integer quantity to bigint, returning the fallback for malformed data. */
export function toBigInt(value, fallback = 0n) {
  try {
    if (typeof value === 'bigint') return value
    if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value)
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim())
  } catch {
    // fall through
  }
  return fallback
}

/** Convert a 0x-prefixed JSON-RPC quantity to bigint. */
export function hexToBigInt(value, fallback = 0n) {
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value)
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) return fallback
  try {
    return BigInt(value)
  } catch {
    return fallback
  }
}

export function hexToNumber(value) {
  const result = hexToBigInt(value, -1n)
  return result > BigInt(Number.MAX_SAFE_INTEGER) ? undefined : Number(result)
}

export function shortAddress(value, head = 6, tail = 4) {
  if (typeof value !== 'string') return ''
  if (value.length <= head + tail + 2) return value
  return `${value.slice(0, head)}…${value.slice(-tail)}`
}

export function localDateKey(ms) {
  const d = new Date(ms)
  const y = String(d.getFullYear()).padStart(4, '0')
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function localMonthKey(ms) {
  return localDateKey(ms).slice(0, 7)
}

export function dateKeyOffset(ms, offsetDays) {
  const d = new Date(ms)
  d.setDate(d.getDate() + offsetDays)
  return localDateKey(d.getTime())
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function uniqueStrings(values) {
  return [...new Set(values.filter(value => typeof value === 'string' && value.length > 0))]
}

/** Sleep with cooperative cancellation. */
export function sleep(ms, signal) {
  if (!(ms > 0)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new Error('Aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Run fetch with a deadline and an optional caller signal. */
export async function fetchWithTimeout(fetchImpl, url, options, { timeoutMs = 25000, signal } = {}) {
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal?.reason ?? new Error('Aborted'))
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('请求超时')), timeoutMs)
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export function nowIso(ms = Date.now()) {
  return new Date(ms).toISOString()
}
