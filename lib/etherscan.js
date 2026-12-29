/** Etherscan API V2 client with conservative free-tier pacing and local usage accounting. */
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, sleep } from './util.js'

export const ETHERSCAN_BASE_URL = 'https://api.etherscan.io/v2/api'
export const ETHERSCAN_TEST_ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

function mapEtherscanError(payload) {
  const raw = [payload?.message, payload?.result, payload?.error?.message]
    .filter(value => typeof value === 'string' && value.length > 0)
    .join(' · ')
  const text = raw.toLowerCase()
  if (/invalid api[- ]?key|invalid key/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_INVALID_KEY', 'Etherscan API Key 无效，请到设置中检查后重试')
  }
  if (/free api access is not supported|upgrade your api plan|paid plan/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_PAID_CHAIN', '该链或接口在当前 Key 的免费计划中不可用；请换用免费链，或由你自行升级 Etherscan 计划后再试')
  }
  if (/daily.*(limit|count)|daily request count exceeded|max daily rate limit/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_DAILY_LIMIT', 'Etherscan 今日调用额度已用尽（限额按账号下所有 Key 合计），请明天再试')
  }
  if (/rate limit|too many requests|max calls per sec|per second/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_RATE_LIMIT', 'Etherscan 请求过快或触发限流，请稍后重试')
  }
  if (/timeout/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_TIMEOUT', 'Etherscan 上游查询超时，请稍后重试')
  }
  if (/chainid.*invalid|invalid chain/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_INVALID_CHAIN', 'Etherscan 不支持该 chainId')
  }
  if (/invalid address|address is invalid/.test(text)) {
    return new CryptoTrackerError('ETHERSCAN_INVALID_ADDRESS', 'Etherscan 认为该地址无效')
  }
  return new CryptoTrackerError('ETHERSCAN_API_ERROR', `Etherscan 返回错误：${raw || '未知错误'}`)
}

function noRecords(payload) {
  const raw = [payload?.message, payload?.result]
    .filter(value => typeof value === 'string')
    .join(' ')
  return /no (transactions|records|data) found|no records/i.test(raw)
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new CryptoTrackerError('ETHERSCAN_BAD_RESPONSE', 'Etherscan 返回了无法解析的响应')
  }
}

export class EtherscanClient {
  constructor(options) {
    this.getApiKey = options.getApiKey
    this.usage = options.usage
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 25000
    this.baseUrl = options.baseUrl ?? ETHERSCAN_BASE_URL
    this.minIntervalMs = options.minIntervalMs ?? Math.ceil(1000 / (options.ratePerSecond ?? 3))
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

  async _record(action, chainId, ok, startedAt, errorCode) {
    try {
      await this.usage.record({
        platform: 'etherscan',
        action,
        chainId,
        ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail the query */ }
  }

  /**
   * One authenticated Etherscan V2 call.
   * @param {'account'|'proxy'|'contract'} module
   * @param {string} action
   * @param {Record<string, string | number | undefined>} params
   * @param {{chainId: number, actionName?: string, signal?: AbortSignal}} options
   */
  async call(module, action, params, options) {
    const { chainId, signal } = options
    const actionName = options.actionName ?? action
    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new CryptoTrackerError('ETHERSCAN_INVALID_CHAIN', 'chainId 必须是正整数')
    }
    const key = await this.getApiKey()
    if (typeof key !== 'string' || key.trim().length === 0) {
      throw new CryptoTrackerError('ETHERSCAN_KEY_MISSING', '尚未配置 Etherscan API Key。请打开「设置 → 虚拟币追踪」填写免费 Key')
    }
    const release = await this._acquire(signal)
    const startedAt = this.now()
    let recorded = false
    try {
      const url = new URL(this.baseUrl)
      url.searchParams.set('chainid', String(chainId))
      url.searchParams.set('module', module)
      url.searchParams.set('action', action)
      for (const [name, value] of Object.entries(params ?? {})) {
        if (value !== undefined && value !== null) url.searchParams.set(name, String(value))
      }
      url.searchParams.set('apikey', key.trim())
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url, {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.1' },
        }, { timeoutMs: this.timeoutMs, signal })
      } catch (error) {
        if (signal?.aborted) {
          await this._record(actionName, chainId, false, startedAt, 'ABORTED')
          recorded = true
          throw error
        }
        await this._record(actionName, chainId, false, startedAt, 'ETHERSCAN_NETWORK')
        recorded = true
        throw new CryptoTrackerError('ETHERSCAN_NETWORK', error?.code === 'DIRECT_AND_PROXY_FAILED'
          ? 'Etherscan 网络不可达：直连与本机代理均失败，请检查网络或代理设置（见 README 的 CRYPTO_TRACKER_PROXY）'
          : 'Etherscan 请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      let payload
      try {
        payload = parseJson(text)
      } catch (error) {
        if (response.status === 429) {
          await this._record(actionName, chainId, false, startedAt, 'ETHERSCAN_RATE_LIMIT')
          recorded = true
          throw new CryptoTrackerError('ETHERSCAN_RATE_LIMIT', 'Etherscan 请求过快，请稍后重试')
        }
        if (!response.ok) {
          await this._record(actionName, chainId, false, startedAt, `HTTP_${response.status}`)
          recorded = true
          throw new CryptoTrackerError('ETHERSCAN_HTTP_ERROR', `Etherscan 请求失败（HTTP ${response.status}）`)
        }
        throw error
      }
      if (!response.ok) {
        const error = response.status === 429
          ? new CryptoTrackerError('ETHERSCAN_RATE_LIMIT', 'Etherscan 请求过快，请稍后重试')
          : mapEtherscanError(payload)
        await this._record(actionName, chainId, false, startedAt, error.code)
        recorded = true
        throw error
      }
      if (payload && typeof payload === 'object' && payload.error && typeof payload.error === 'object') {
        const error = mapEtherscanError(payload)
        await this._record(actionName, chainId, false, startedAt, error.code)
        recorded = true
        throw error
      }
      if (payload?.status === '1') {
        await this._record(actionName, chainId, true, startedAt)
        recorded = true
        return payload.result
      }
      if (payload?.status === '0' && noRecords(payload)) {
        await this._record(actionName, chainId, true, startedAt)
        recorded = true
        return []
      }
      // Proxy actions can answer with the classic {status:"0", message:"NOTOK", result:"..."}
      // error envelope instead of a JSON-RPC error object (for example Invalid API Key).
      // It must be classified before the proxy branch accepts any present `result`.
      if (payload?.status === '0') {
        const error = mapEtherscanError(payload)
        await this._record(actionName, chainId, false, startedAt, error.code)
        recorded = true
        throw error
      }
      if (module === 'proxy') {
        if (!payload || typeof payload !== 'object' || !Object.hasOwn(payload, 'result')) {
          await this._record(actionName, chainId, false, startedAt, 'ETHERSCAN_BAD_RESPONSE')
          recorded = true
          throw new CryptoTrackerError('ETHERSCAN_BAD_RESPONSE', 'Etherscan 节点代理返回了意外响应')
        }
        await this._record(actionName, chainId, true, startedAt)
        recorded = true
        return payload.result
      }
      const error = mapEtherscanError(payload)
      await this._record(actionName, chainId, false, startedAt, error.code)
      recorded = true
      throw error
    } finally {
      if (!recorded) {
        // A thrown error before a normal record (for example invalid arguments or a bad JSON body).
        // Credentials and rate limits are never included in the recorded fields.
        await this._record(actionName, chainId, false, startedAt, 'ETHERSCAN_ERROR')
      }
      release()
    }
  }

  async chainIdBalance(chainId, address, options = {}) {
    const result = await this.call('account', 'balance', { address, tag: 'latest' }, { chainId, signal: options.signal, actionName: options.actionName })
    if (typeof result !== 'string' || !/^\d+$/.test(result)) {
      throw new CryptoTrackerError('ETHERSCAN_BAD_RESPONSE', 'Etherscan 余额响应格式异常')
    }
    return result
  }

  async txlist(chainId, address, { page = 1, offset = 25, sort = 'desc' } = {}, options = {}) {
    const result = await this.call('account', 'txlist', {
      address, startblock: 0, endblock: 99999999, page, offset, sort,
    }, { chainId, signal: options.signal })
    return this._array(result)
  }

  async internalTxlist(chainId, address, { page = 1, offset = 100, sort = 'desc' } = {}, options = {}) {
    const result = await this.call('account', 'txlistinternal', {
      address, startblock: 0, endblock: 99999999, page, offset, sort,
    }, { chainId, signal: options.signal })
    return this._array(result)
  }

  async tokentx(chainId, address, { page = 1, offset = 50, sort = 'desc' } = {}, options = {}) {
    const result = await this.call('account', 'tokentx', {
      address, page, offset, sort, standard: 'erc20',
    }, { chainId, signal: options.signal })
    return this._array(result)
  }

  async getTransactionByHash(chainId, hash, options = {}) {
    return this.call('proxy', 'eth_getTransactionByHash', { txhash: hash }, { chainId, signal: options.signal })
  }

  async getTransactionReceipt(chainId, hash, options = {}) {
    return this.call('proxy', 'eth_getTransactionReceipt', { txhash: hash }, { chainId, signal: options.signal })
  }

  async getBlockByNumber(chainId, blockNumber, options = {}) {
    return this.call('proxy', 'eth_getBlockByNumber', { tag: blockNumber, boolean: 'false' }, { chainId, signal: options.signal })
  }

  _array(result) {
    if (Array.isArray(result)) return result
    if (result === '' || result === null || result === undefined) return []
    throw new CryptoTrackerError('ETHERSCAN_BAD_RESPONSE', 'Etherscan 返回的列表格式异常')
  }
}
