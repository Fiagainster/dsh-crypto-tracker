/** Same-origin, authenticated Browser routes for plugin settings and the usage ledger. */
import { errorInfo } from './errors.js'

const MAX_BODY_BYTES = 64 * 1024
const ROUTE_PREFIX = '/api/crypto-tracker'

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readJson(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > MAX_BODY_BYTES) throw Object.assign(new Error('请求体过大'), { statusCode: 413, code: 'BODY_TOO_LARGE' })
    chunks.push(buffer)
  }
  if (total === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('请求体不是有效 JSON'), { statusCode: 400, code: 'BAD_JSON' })
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function failureStatus(code) {
  if (code === 'INVALID_ARGUMENT' || code === 'SETTINGS_INVALID' || code === 'PLATFORM_DISABLED' || code === 'INVALID_PLATFORM') return 400
  return 500
}

async function respond(res, work) {
  try {
    await work()
  } catch (error) {
    const info = errorInfo(error)
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : failureStatus(info.code)
    if (!res.headersSent) sendJson(res, status, { ok: false, error: info })
    else res.end()
  }
}

export function createCryptoTrackerRoutes(app) {
  const state = {
    kind: 'exact',
    path: `${ROUTE_PREFIX}/state`,
    async handler(req, res) {
      await respond(res, async () => {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '只支持 GET' } })
          return
        }
        const value = await app.getState()
        sendJson(res, 200, value)
      })
    },
  }

  const settings = {
    kind: 'exact',
    path: `${ROUTE_PREFIX}/settings`,
    async handler(req, res) {
      await respond(res, async () => {
        if (req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '只支持 POST' } })
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: { code: 'ORIGIN_DENIED', message: '不接受跨站写入设置' } })
          return
        }
        const contentType = req.headers['content-type']
        if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/json')) {
          sendJson(res, 415, { ok: false, error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请使用 application/json 请求体' } })
          return
        }
        const body = await readJson(req)
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(res, 400, { ok: false, error: { code: 'SETTINGS_INVALID', message: '设置更新必须是对象' } })
          return
        }
        const patch = {}
        for (const key of ['defaultChainId', 'platforms']) {
          if (Object.hasOwn(body, key)) patch[key] = body[key]
        }
        await app.updateSettings(patch)
        sendJson(res, 200, await app.getState())
      })
    },
  }

  const test = {
    kind: 'exact',
    path: `${ROUTE_PREFIX}/test`,
    async handler(req, res) {
      await respond(res, async () => {
        if (req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '只支持 POST' } })
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: { code: 'ORIGIN_DENIED', message: '不接受跨站测试请求' } })
          return
        }
        const contentType = req.headers['content-type']
        if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/json')) {
          sendJson(res, 415, { ok: false, error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请使用 application/json 请求体' } })
          return
        }
        const body = await readJson(req)
        const platform = body?.platform
        if (!['etherscan', 'metasleuth', 'blockscout', 'helius', 'trongrid'].includes(platform)) {
          sendJson(res, 400, { ok: false, code: 'INVALID_PLATFORM', message: 'platform 必须是 etherscan、metasleuth、blockscout、helius 或 trongrid' })
          return
        }
        const value = await app.testPlatform(platform, req.signal)
        sendJson(res, 200, value)
      })
    },
  }

  const reset = {
    kind: 'exact',
    path: `${ROUTE_PREFIX}/usage/reset`,
    async handler(req, res) {
      await respond(res, async () => {
        if (req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '只支持 POST' } })
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: { code: 'ORIGIN_DENIED', message: '不接受跨站清空请求' } })
          return
        }
        const usage = await app.usage.reset()
        sendJson(res, 200, { ok: true, usage })
      })
    },
  }

  return [state, settings, test, reset]
}
