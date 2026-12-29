/** Dependency-free network fallback: direct first, then a local HTTP proxy via CONNECT. */
import http from 'node:http'
import tls from 'node:tls'

export const DEFAULT_PROXY_URL = 'http://127.0.0.1:7890'
export const DEFAULT_DIRECT_TIMEOUT_MS = 15000

/** Resolve the optional proxy fallback. Set CRYPTO_TRACKER_PROXY=off to disable it. */
export function resolveProxyUrl(env = process.env) {
  const raw = typeof env?.CRYPTO_TRACKER_PROXY === 'string' ? env.CRYPTO_TRACKER_PROXY.trim() : ''
  if (/^(off|none|false|0)$/i.test(raw)) return ''
  return raw || DEFAULT_PROXY_URL
}

function headerEntries(input) {
  if (!input) return []
  if (typeof input.forEach === 'function' && typeof input.get === 'function') {
    const entries = []
    input.forEach((value, key) => { entries.push([key, value]) })
    return entries
  }
  if (Array.isArray(input)) return input
  if (typeof input === 'object') return Object.entries(input).filter(([, value]) => value !== undefined && value !== null)
  return []
}

function hasHeader(entries, name) {
  const lower = name.toLowerCase()
  return entries.some(([key]) => String(key).toLowerCase() === lower)
}

function abortError(signal) {
  const reason = signal?.reason
  return reason instanceof Error ? reason : new Error('请求已取消')
}

/**
 * Perform one HTTPS request through an HTTP proxy using CONNECT and a TLS tunnel.
 * Only http: proxies are supported; proxy credentials in the URL are sent as Basic auth.
 * @param {URL | string} input
 * @param {RequestInit} init
 * @param {string} proxyUrl
 * @returns {Promise<Response>}
 */
export async function proxyFetch(input, init = {}, proxyUrl = DEFAULT_PROXY_URL) {
  const target = input instanceof URL ? input : new URL(String(input))
  if (target.protocol !== 'https:') throw new Error('PROXY_UNSUPPORTED_TARGET')
  if (!proxyUrl) throw new Error('PROXY_NOT_CONFIGURED')
  let proxy
  try { proxy = new URL(proxyUrl) } catch { throw new Error('PROXY_INVALID_URL') }
  if (proxy.protocol !== 'http:') throw new Error('PROXY_UNSUPPORTED_PROTOCOL')
  const signal = init.signal
  if (signal?.aborted) throw abortError(signal)

  const method = String(init.method ?? 'GET').toUpperCase()
  const targetPort = Number(target.port || 443)
  const proxyPort = Number(proxy.port || 80)
  const authority = `${target.hostname}:${targetPort}`
  const entries = headerEntries(init.headers)
  if (!hasHeader(entries, 'host')) entries.push(['Host', target.host])
  if (!hasHeader(entries, 'connection')) entries.push(['Connection', 'close'])
  const proxyHeaders = { Host: authority }
  if (proxy.username || proxy.password) {
    const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
    proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(credentials).toString('base64')}`
  }

  let connectRequest
  let socket
  let tlsSocket
  let request
  let agent
  try {
    socket = await new Promise((resolve, reject) => {
      connectRequest = http.request({
        host: proxy.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: authority,
        headers: proxyHeaders,
        agent: false,
        signal,
      })
      connectRequest.once('connect', (response, connectedSocket, head) => {
        if (response.statusCode !== 200) {
          connectedSocket.destroy()
          reject(new Error(`PROXY_CONNECT_${response.statusCode}`))
          return
        }
        if (head && head.length > 0) connectedSocket.unshift(head)
        resolve(connectedSocket)
      })
      connectRequest.once('error', reject)
      connectRequest.end()
    })
    tlsSocket = tls.connect({ socket, servername: target.hostname, ALPNProtocols: ['http/1.1'] })
    await new Promise((resolve, reject) => {
      tlsSocket.once('secureConnect', resolve)
      tlsSocket.once('error', reject)
      if (signal) {
        if (signal.aborted) reject(abortError(signal))
        else signal.addEventListener('abort', () => reject(abortError(signal)), { once: true })
      }
    })

    const body = init.body === undefined || init.body === null
      ? null
      : Buffer.isBuffer(init.body) ? init.body
        : init.body instanceof Uint8Array ? Buffer.from(init.body.buffer, init.body.byteOffset, init.body.byteLength)
          : Buffer.from(String(init.body), 'utf8')
    if (body !== null && !hasHeader(entries, 'content-length')) entries.push(['Content-Length', String(body.length)])
    const headers = {}
    for (const [key, value] of entries) headers[key] = value

    return await new Promise((resolve, reject) => {
      // The socket is already TLS-wrapped. Use an HTTP/1.1 request over that
      // socket through a one-shot agent; https.request would open a second,
      // direct TLS connection instead of using our CONNECT tunnel.
      agent = new http.Agent({ keepAlive: false })
      agent.createConnection = () => tlsSocket
      request = http.request({
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
        agent,
        signal,
      }, response => {
        const chunks = []
        response.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
        response.once('error', reject)
        response.once('end', () => {
          const status = response.statusCode ?? 502
          const responseHeaders = new Headers()
          for (const [key, value] of Object.entries(response.headers)) {
            if (value === undefined) continue
            if (Array.isArray(value)) for (const item of value) responseHeaders.append(key, item)
            else responseHeaders.append(key, String(value))
          }
          const buffer = Buffer.concat(chunks)
          try {
            resolve(new Response(status === 204 || status === 304 ? null : buffer, { status, headers: responseHeaders }))
          } catch (error) {
            reject(error)
          }
        })
      })
      request.once('error', reject)
      if (body !== null) request.write(body)
      request.end()
    })
  } catch (error) {
    if (signal?.aborted) throw abortError(signal)
    throw error
  } finally {
    // Every request owns a single-use tunnel. Tear it down after the response buffers or on failure.
    try { request?.destroy() } catch { /* already closed */ }
    try { agent?.destroy() } catch { /* already closed */ }
    try { tlsSocket?.destroy() } catch { /* already closed */ }
    try { socket?.destroy() } catch { /* already closed */ }
  }
}

/**
 * Build a fetch-compatible function that prefers direct connections and falls back to a local proxy.
 * A host that succeeded through the proxy stays on the proxy for a short while.
 */
export function createSmartFetch(options = {}) {
  const directFetch = options.directFetch ?? globalThis.fetch
  const proxyFetchImpl = options.proxyFetchImpl ?? proxyFetch
  const proxyUrl = options.proxyUrl === undefined ? resolveProxyUrl() : options.proxyUrl
  const directTimeoutMs = options.directTimeoutMs ?? DEFAULT_DIRECT_TIMEOUT_MS
  const proxyRememberMs = options.proxyRememberMs ?? 10 * 60 * 1000
  const retryPostHosts = new Set(options.retryPostHosts ?? [])
  const now = options.now ?? Date.now
  const proxyUntil = new Map()
  if (proxyUrl) {
    for (const host of options.preferProxyHosts ?? []) proxyUntil.set(host, now() + proxyRememberMs)
  }

  return async function smartFetch(input, init = {}) {
    const target = input instanceof URL ? input : input instanceof Request ? new URL(input.url) : new URL(String(input))
    const key = target.host
    const method = String(init.method ?? 'GET').toUpperCase()
    const canProxy = Boolean(proxyUrl) && target.protocol === 'https:' && (method === 'GET' || method === 'POST' || method === 'HEAD')
    // Retrying a POST after an ambiguous transport failure could click a label lookup twice.
    // Only idempotent methods may automatically fall back to a different route.
    // A few read-only JSON-RPC endpoints use POST. Opt them in explicitly so a
    // transport failure can still fall back to the proxy; billing-sensitive
    // POSTs such as MetaSleuth label lookups must stay single-attempt.
    const canFallbackToProxy = canProxy && (method === 'GET' || method === 'HEAD' || (method === 'POST' && retryPostHosts.has(key)))
    const outerSignal = init.signal
    if (outerSignal?.aborted) throw abortError(outerSignal)

    if (canProxy && (proxyUntil.get(key) ?? 0) > now()) {
      try {
        return await proxyFetchImpl(target, init, proxyUrl)
      } catch (error) {
        if (outerSignal?.aborted) throw error
        proxyUntil.delete(key)
        if (!canFallbackToProxy) throw error
      }
    }

    const directController = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; directController.abort(new Error('DIRECT_TIMEOUT')) }, directTimeoutMs)
    const onOuterAbort = () => directController.abort(abortError(outerSignal))
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true })
    let directError
    try {
      return await directFetch(target, { ...init, signal: directController.signal })
    } catch (error) {
      directError = error
    } finally {
      clearTimeout(timer)
      outerSignal?.removeEventListener('abort', onOuterAbort)
    }
    if (outerSignal?.aborted) throw abortError(outerSignal)
    if (!canFallbackToProxy) throw directError
    try {
      const response = await proxyFetchImpl(target, init, proxyUrl)
      proxyUntil.set(key, now() + proxyRememberMs)
      return response
    } catch (proxyError) {
      if (outerSignal?.aborted) throw abortError(outerSignal)
      const error = new Error(timedOut ? 'DIRECT_TIMEOUT_AND_PROXY_FAILED' : 'DIRECT_AND_PROXY_FAILED')
      error.code = 'DIRECT_AND_PROXY_FAILED'
      error.cause = proxyError
      error.directError = directError
      throw error
    }
  }
}

export { hasHeader }
