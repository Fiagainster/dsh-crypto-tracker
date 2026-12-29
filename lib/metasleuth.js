/** MetaSleuth Address Label API client (optional request signing, quota headers). */
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout } from './util.js'

export const METASLEUTH_BASE_URL = 'https://aml.blocksec.com/address-label/api/v3'
export const METASLEUTH_TEST_ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

/** RFC 3986 percent encoding: leave A-Z a-z 0-9 - _ . ~ unescaped. */
export function encodeRfc3986(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
}

/**
 * Normalize a raw query string per MetaSleuth Request Signing.
 * @param {string} rawQuery
 */
export function normalizeQuery(rawQuery) {
  if (!rawQuery) return ''
  const pairs = []
  for (const part of String(rawQuery).split('&')) {
    if (part === '') continue
    const index = part.indexOf('=')
    const rawKey = index >= 0 ? part.slice(0, index) : part
    const rawValue = index >= 0 ? part.slice(index + 1) : ''
    let key
    let value
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
      value = decodeURIComponent(rawValue.replace(/\+/g, ' '))
    } catch {
      throw new CryptoTrackerError('METASLEUTH_BAD_QUERY', '签名查询串无法解码')
    }
    pairs.push([key, value])
  }
  pairs.sort((a, b) => Buffer.compare(Buffer.from(a[0], 'utf8'), Buffer.from(b[0], 'utf8'))
    || Buffer.compare(Buffer.from(a[1], 'utf8'), Buffer.from(b[1], 'utf8')))
  return pairs.map(([key, value]) => `${encodeRfc3986(key)}=${encodeRfc3986(value)}`).join('&')
}

/**
 * Construct the six-line canonical string for a signed MetaSleuth request.
 * @param {{method: string, path: string, query?: string, body?: string | Buffer, timestamp: string, nonce: string}} input
 */
export function canonicalString(input) {
  const body = input.body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(input.body) ? input.body : Buffer.from(input.body, 'utf8')
  return [
    String(input.method).toUpperCase(),
    input.path,
    normalizeQuery(input.query ?? ''),
    createHash('sha256').update(body).digest('hex'),
    String(input.timestamp),
    String(input.nonce),
  ].join('\n')
}

/**
 * Return the signature header value `v1=<hmac-sha256 hex>`.
 * @param {{secret: string, method: string, path: string, query?: string, body?: string | Buffer, timestamp: string, nonce: string}} input
 */
export function signRequest(input) {
  const canonical = canonicalString(input)
  return `v1=${createHmac('sha256', Buffer.from(input.secret, 'utf8')).update(canonical, 'utf8').digest('hex')}`
}

function readNumberHeader(headers, name) {
  let raw
  if (headers && typeof headers.get === 'function') raw = headers.get(name)
  else if (headers && typeof headers === 'object') raw = headers[name] ?? headers[name.toLowerCase()]
  if (raw === null || raw === undefined || raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/** Extract MetaSleuth's daily quota headers; absent headers stay undefined. */
export function readQuotaHeaders(headers) {
  const limit = readNumberHeader(headers, 'x-ratelimit-limit')
  const used = readNumberHeader(headers, 'x-ratelimit-used')
  const remaining = readNumberHeader(headers, 'x-ratelimit-remaining')
  const resetAt = readNumberHeader(headers, 'x-ratelimit-reset')
  const cost = readNumberHeader(headers, 'x-ratelimit-cost')
  if ([limit, used, remaining, resetAt, cost].every(value => value === undefined)) return null
  return { limit, used, remaining, resetAt, cost }
}

function mapMetaError(code, message, httpStatus, requestId) {
  const id = requestId ? `（request_id: ${requestId}）` : ''
  switch (code) {
    case 400007:
      return new CryptoTrackerError('METASLEUTH_INVALID_KEY', 'MetaSleuth Address Label API Key 无效，请到设置中检查（注意：Risk Score Key 不能用于 Address Label API）')
    case 400009:
      return new CryptoTrackerError('METASLEUTH_KEY_EXPIRED', 'MetaSleuth API Key 已过期或订阅已失效，请到 MetaSleuth 控制台检查')
    case 400012:
      return new CryptoTrackerError('METASLEUTH_DAILY_LIMIT', 'MetaSleuth 今日标签点数已用尽，请明天再试（重置时间为 UTC 00:00）')
    case 400002:
      return new CryptoTrackerError('METASLEUTH_RATE_LIMIT', 'MetaSleuth 请求过于频繁，请稍后重试')
    case 400013:
      return new CryptoTrackerError('METASLEUTH_UNSUPPORTED_CHAIN', 'MetaSleuth Address Label API 不支持该链，请换一条链')
    case 400011:
      return new CryptoTrackerError('METASLEUTH_INVALID_ADDRESS', 'MetaSleuth 无法识别该地址或链组合')
    case 403001:
      return new CryptoTrackerError('METASLEUTH_SECURITY_REQUIRED', 'MetaSleuth 要求先启用 IP 白名单或请求签名；如已启用请求签名，请在设置中填写 API Secret')
    case 403002:
      return new CryptoTrackerError('METASLEUTH_IP_DENIED', '当前出口 IP 不在你配置的 MetaSleuth IP 白名单内')
    case 401001:
      return new CryptoTrackerError('METASLEUTH_SIGNING_NOT_CONFIGURED', 'MetaSleuth 要求请求签名，但账号尚未生成或保存 API Secret')
    case 401002:
      return new CryptoTrackerError('METASLEUTH_BAD_SIGNATURE', 'MetaSleuth 请求签名校验失败，请检查 API Key 与 API Secret 是否属于同一个 Address Label API 服务')
    case 401003:
      return new CryptoTrackerError('METASLEUTH_BAD_TIMESTAMP', '本机时间与 MetaSleuth 服务器时间相差超过 5 分钟，请同步系统时钟')
    case 401004:
      return new CryptoTrackerError('METASLEUTH_NONCE_REUSED', 'MetaSleuth 拒绝了重复的请求随机数，请重试')
    case 400015:
      return new CryptoTrackerError('METASLEUTH_BATCH_TOO_LARGE', '一次提交的标签地址过多，请减少地址数量')
    case 400001:
      return new CryptoTrackerError('METASLEUTH_UNAUTHORIZED', 'MetaSleuth API Key 没有执行该操作的权限')
    case 500000:
    case 500001:
    case 500002:
    case 500003:
    case 502001:
    case 502002:
    case 500006:
      return new CryptoTrackerError('METASLEUTH_UPSTREAM', `MetaSleuth 服务暂时不可用，请稍后重试${id}`)
    default:
      return new CryptoTrackerError('METASLEUTH_API_ERROR', `MetaSleuth 返回错误（${code ?? httpStatus ?? '未知'}）：${message || '未知错误'}${id}`)
  }
}

export function normalizeLabel(chainId, address, raw) {
  const data = raw && typeof raw === 'object' ? raw : {}
  const info = data.main_entity_info && typeof data.main_entity_info === 'object' ? data.main_entity_info : null
  const mainEntity = typeof data.main_entity === 'string' && data.main_entity
    ? data.main_entity
    : typeof info?.entity === 'string' && info.entity ? info.entity : null
  const nameTag = typeof data.name_tag === 'string' && data.name_tag ? data.name_tag : null
  const categories = []
  const addCategories = list => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      const name = typeof item === 'string' ? item : item?.name
      if (typeof name === 'string' && name.length > 0 && !categories.includes(name)) categories.push(name)
    }
  }
  addCategories(info?.categories)
  addCategories(data.categories)
  const attributes = []
  const addAttributes = list => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const name = typeof item.name === 'string' ? item.name : ''
      const detail = Array.isArray(item.comp_info) ? item.comp_info.filter(v => typeof v === 'string') : []
      const key = `${name}|${detail.join('|')}`
      if (!name || attributes.some(attr => `${attr.name}|${attr.details.join('|')}` === key)) continue
      attributes.push({ name, ...(typeof item.code === 'number' ? { code: item.code } : {}), details: detail })
    }
  }
  addAttributes(info?.attributes)
  addAttributes(data.attributes)
  const descriptionRaw = info?.description && typeof info.description === 'object' ? info.description : {}
  const descriptions = {}
  for (const key of ['website', 'twitter', 'telegram', 'discord']) {
    if (typeof descriptionRaw[key] === 'string' && descriptionRaw[key].length > 0) descriptions[key] = descriptionRaw[key]
  }
  const complementaryRaw = Array.isArray(data.comp_entities)
    ? data.comp_entities
    : data.comp_entity ? [data.comp_entity] : []
  const complementaryEntities = []
  for (const item of complementaryRaw) {
    if (typeof item === 'string' && item) {
      complementaryEntities.push({ entity: item, categories: [], attributes: [] })
      continue
    }
    if (!item || typeof item !== 'object') continue
    if (typeof item.entity === 'string' && item.entity) {
      const cats = []
      for (const cat of Array.isArray(item.categories) ? item.categories : []) {
        const name = typeof cat === 'string' ? cat : cat?.name
        if (typeof name === 'string' && name && !cats.includes(name)) cats.push(name)
      }
      complementaryEntities.push({ entity: item.entity, categories: cats, attributes: Array.isArray(item.attributes) ? item.attributes.map(attr => attr?.name).filter(Boolean) : [] })
    }
  }
  const label = nameTag || mainEntity || complementaryEntities[0]?.entity || null
  const found = Boolean(label || categories.length > 0 || attributes.length > 0 || complementaryEntities.length > 0)
  return {
    chainId,
    address: typeof data.address === 'string' && data.address ? data.address : address,
    found,
    label,
    nameTag,
    primaryEntity: mainEntity,
    categories,
    attributes,
    descriptions,
    complementaryEntities,
  }
}

export class MetaSleuthClient {
  constructor(options) {
    this.getApiKey = options.getApiKey
    this.getApiSecret = options.getApiSecret
    this.usage = options.usage
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.now = options.now ?? Date.now
    this.randomUUID = options.randomUUID ?? randomUUID
    this.timeoutMs = options.timeoutMs ?? 25000
    this.baseUrl = options.baseUrl ?? METASLEUTH_BASE_URL
  }

  async _record(action, chainId, ok, startedAt, points, quota, errorCode) {
    try {
      await this.usage.record({
        platform: 'metasleuth',
        action,
        chainId,
        ok,
        durationMs: Math.max(0, this.now() - startedAt),
        points: points ?? 0,
        ...(quota === null || quota === undefined ? {} : { quota }),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail the query */ }
  }

  async request(method, path, bodyObject, options = {}) {
    const key = await this.getApiKey()
    if (typeof key !== 'string' || key.trim().length === 0) {
      throw new CryptoTrackerError('METASLEUTH_KEY_MISSING', '尚未配置 MetaSleuth Address Label API Key。请打开「设置 → 虚拟币追踪」填写')
    }
    const secret = typeof this.getApiSecret === 'function' ? await this.getApiSecret() : ''
    const actionName = options.actionName ?? (path.endsWith('batch-labels') ? 'batch-labels' : path.split('/').filter(Boolean).pop() ?? 'request')
    const chainId = options.chainId
    const startedAt = this.now()
    let recorded = false
    try {
      const url = new URL(`${this.baseUrl.replace(/\/+$/, '')}${path}`)
      const body = bodyObject === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObject), 'utf8')
      const headers = { accept: 'application/json', 'Api-Key': key.trim() }
      if (secret && secret.trim().length > 0) {
        const timestamp = String(Math.floor(this.now() / 1000))
        const nonce = this.randomUUID()
        headers['X-Timestamp'] = timestamp
        headers['X-Nonce'] = nonce
        headers['X-Signature'] = signRequest({
          secret: secret.trim(),
          method,
          path: url.pathname,
          query: url.search.slice(1),
          body,
          timestamp,
          nonce,
        })
      }
      if (bodyObject !== undefined) headers['Content-Type'] = 'application/json'
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, url, {
          method,
          redirect: 'error',
          headers,
          ...(bodyObject === undefined ? {} : { body }),
        }, { timeoutMs: this.timeoutMs, signal: options.signal })
      } catch (error) {
        if (options.signal?.aborted) {
          await this._record(actionName, chainId, false, startedAt, 0, null, 'ABORTED')
          recorded = true
          throw error
        }
        await this._record(actionName, chainId, false, startedAt, 0, null, 'METASLEUTH_NETWORK')
        recorded = true
        throw new CryptoTrackerError('METASLEUTH_NETWORK', error?.code === 'DIRECT_AND_PROXY_FAILED'
          ? 'MetaSleuth 网络不可达：直连与本机代理均失败，请检查网络或代理设置（见 README 的 CRYPTO_TRACKER_PROXY）'
          : 'MetaSleuth 请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      const quota = readQuotaHeaders(response.headers)
      let payload
      try {
        payload = JSON.parse(text)
      } catch {
        const error = new CryptoTrackerError('METASLEUTH_BAD_RESPONSE', response.ok ? 'MetaSleuth 返回了无法解析的响应' : `MetaSleuth 请求失败（HTTP ${response.status}）`)
        await this._record(actionName, chainId, false, startedAt, quota?.cost, quota, error.code)
        recorded = true
        throw error
      }
      const ok = response.ok && payload && payload.code === 200000
      const points = quota?.cost ?? 0
      if (!ok) {
        const code = Number.isFinite(payload?.code) ? payload.code : undefined
        const error = mapMetaError(code, payload?.message, response.status, payload?.request_id)
        await this._record(actionName, chainId, false, startedAt, points, quota, error.code)
        recorded = true
        throw error
      }
      await this._record(actionName, chainId, true, startedAt, points, quota)
      recorded = true
      return payload.data
    } finally {
      if (!recorded) {
        await this._record(actionName, chainId, false, startedAt, 0, null, 'METASLEUTH_ERROR')
      }
    }
  }

  async chainList(options = {}) {
    const data = await this.request('GET', '/chain-list', undefined, { ...options, actionName: options.actionName ?? 'chain-list' })
    return Array.isArray(data) ? data : []
  }

  async labels(chainId, address, options = {}) {
    const data = await this.request('POST', '/labels', { chain_id: chainId, address }, { ...options, actionName: options.actionName ?? 'labels', chainId })
    return data && typeof data === 'object' ? data : {}
  }

  async batchLabels(chainId, addresses, options = {}) {
    const data = await this.request('POST', '/batch-labels', { chain_id: chainId, addresses }, { ...options, actionName: options.actionName ?? 'batch-labels', chainId })
    return Array.isArray(data) ? data : []
  }
}
