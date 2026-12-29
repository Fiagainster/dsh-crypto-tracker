/** DefiLlama free coin-price enrichment (no API key; daily/epoch historical prices). */
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, sleep } from './util.js'

export const DEFILLAMA_BASE_URL = 'https://coins.llama.fi'
export const NATIVE_ASSET_PLACEHOLDER = '0x0000000000000000000000000000000000000000'
export const SOLANA_NATIVE_MINT = 'So11111111111111111111111111111111111111111'
export const SOLANA_WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112'
export const SOLANA_PRICE_ID = 'coingecko:solana'
export const TRON_PRICE_ID = 'coingecko:tron'

/** DefiLlama chain slugs used for coin identifiers. Unlisted chains simply stay unpriced. */
export const DEFILLAMA_CHAIN_SLUGS = {
  1: 'ethereum', 10: 'optimism', 56: 'bsc', 100: 'gnosis', 130: 'unichain', 137: 'polygon',
  146: 'sonic', 250: 'fantom', 252: 'fraxtal', 324: 'zksync', 480: 'worldchain',
  5000: 'mantle', 8453: 'base', 42161: 'arbitrum', 42220: 'celo', 43114: 'avalanche',
  59144: 'linea', 80094: 'berachain', 1329: 'sei',
}

export function coinIdForAsset(chainId, asset) {
  const slug = DEFILLAMA_CHAIN_SLUGS[chainId]
  if (!slug || !asset) return null
  if (asset.kind === 'native') return `${slug}:${NATIVE_ASSET_PLACEHOLDER}`
  if (asset.kind === 'erc20' && typeof asset.contract === 'string' && asset.contract) {
    return `${slug}:${asset.contract.toLowerCase()}`
  }
  return null
}

/** Approximate USD value of a raw integer base-unit amount at the supplied price. */
export function usdAmount(raw, decimals, price) {
  if (!Number.isFinite(price) || price <= 0) return null
  try {
    const value = Number(BigInt(raw)) / (10 ** Math.min(36, Math.max(0, Number(decimals) || 0)))
    if (!Number.isFinite(value)) return null
    const usd = value * price
    if (!Number.isFinite(usd)) return null
    return Number(usd.toFixed(2))
  } catch {
    return null
  }
}

/** DefiLlama IDs for Solana assets: native SOL uses its CoinGecko id, SPL tokens use their mint. */
export function solanaCoinId(mint) {
  if (typeof mint !== 'string' || mint.length === 0) return SOLANA_PRICE_ID
  if (mint === SOLANA_NATIVE_MINT || mint === SOLANA_WRAPPED_SOL_MINT) return SOLANA_PRICE_ID
  return `solana:${mint}`
}

/** DefiLlama IDs for Tron assets: native TRX uses its CoinGecko id, TRC-20 uses the contract. */
export function tronCoinId(contract) {
  if (typeof contract !== 'string' || contract.length === 0) return TRON_PRICE_ID
  return `tron:${contract}`
}

export class PriceClient {
  constructor(options) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.usage = options.usage
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 20000
    this.baseUrl = options.baseUrl ?? DEFILLAMA_BASE_URL
    this.minIntervalMs = options.minIntervalMs ?? 250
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

  async _record(ok, startedAt, errorCode, action = 'prices.historical') {
    try {
      await this.usage.record({
        platform: 'defillama',
        action,
        ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail the analysis */ }
  }

  async _request(url, signal, action) {
    const release = await this._acquire(signal)
    const startedAt = this.now()
    let recorded = false
    try {
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url, {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.2' },
        }, { timeoutMs: this.timeoutMs, signal })
      } catch (error) {
        await this._record(false, startedAt, signal?.aborted ? 'ABORTED' : 'PRICING_NETWORK', action)
        recorded = true
        if (signal?.aborted) throw error
        throw new CryptoTrackerError('PRICING_NETWORK', 'DefiLlama 价格请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = null }
      if (!response.ok || !payload || typeof payload !== 'object' || payload.coins === null || typeof payload.coins !== 'object') {
        await this._record(false, startedAt, 'PRICING_API_ERROR', action)
        recorded = true
        throw new CryptoTrackerError('PRICING_API_ERROR', `DefiLlama 价格接口返回错误（HTTP ${response.status}）`)
      }
      await this._record(true, startedAt, undefined, action)
      recorded = true
      return payload.coins
    } finally {
      if (!recorded) await this._record(false, startedAt, 'PRICING_ERROR', action)
      release()
    }
  }

  /**
   * Fetch token prices at the supplied Unix-second timestamp.
   * @param {string[]} coinIds DefiLlama coin identifiers such as `arbitrum:0x...`
   * @param {number} timestamp Unix seconds
   * @returns {Promise<Record<string, {price:number, symbol?:string, timestamp?:number, confidence?:number, decimals?:number}>>}
   */
  async historical(coinIds, timestamp, options = {}) {
    const unique = [...new Set(coinIds.filter(id => typeof id === 'string' && id.length > 0))]
    if (unique.length === 0) return {}
    const seconds = Number.isFinite(timestamp) && timestamp > 0 ? Math.floor(timestamp) : Math.floor(this.now() / 1000)
    const prices = {}
    for (let index = 0; index < unique.length; index += 60) {
      const chunk = unique.slice(index, index + 60)
      const url = `${this.baseUrl.replace(/\/+$/, '')}/prices/historical/${seconds}/${chunk.join(',')}?searchWidth=1h`
      const coins = await this._request(url, options.signal, 'prices.historical')
      Object.assign(prices, normalizePrices(coins))
    }
    return prices
  }

  /** Fetch current DefiLlama prices for balances/positions (same public free API). */
  async current(coinIds, options = {}) {
    const unique = [...new Set(coinIds.filter(id => typeof id === 'string' && id.length > 0))]
    if (unique.length === 0) return {}
    const prices = {}
    for (let index = 0; index < unique.length; index += 60) {
      const chunk = unique.slice(index, index + 60)
      const url = `${this.baseUrl.replace(/\/+$/, '')}/prices/current/${chunk.join(',')}?searchWidth=1h`
      const coins = await this._request(url, options.signal, 'prices.current')
      Object.assign(prices, normalizePrices(coins))
    }
    return prices
  }
}

function normalizePrices(coins) {
  const prices = {}
  for (const [id, value] of Object.entries(coins || {})) {
    if (!value || typeof value !== 'object') continue
    const price = Number(value.price)
    if (!Number.isFinite(price) || price <= 0) continue
    prices[id] = {
      price,
      ...(typeof value.symbol === 'string' ? { symbol: value.symbol } : {}),
      ...(Number.isFinite(Number(value.timestamp)) ? { timestamp: Number(value.timestamp) } : {}),
      ...(Number.isFinite(Number(value.confidence)) ? { confidence: Number(value.confidence) } : {}),
      ...(Number.isFinite(Number(value.decimals)) ? { decimals: Number(value.decimals) } : {}),
    }
  }
  return prices
}
