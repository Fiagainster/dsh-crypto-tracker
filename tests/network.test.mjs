import test from 'node:test'
import assert from 'node:assert/strict'
import { createSmartFetch, DEFAULT_DIRECT_TIMEOUT_MS, DEFAULT_PROXY_URL, resolveProxyUrl } from '../lib/network.js'

test('proxy URL resolution falls back to 7890, accepts overrides and can be disabled', () => {
  assert.equal(resolveProxyUrl({}), DEFAULT_PROXY_URL)
  assert.equal(resolveProxyUrl({ CRYPTO_TRACKER_PROXY: 'http://127.0.0.1:8888' }), 'http://127.0.0.1:8888')
  assert.equal(resolveProxyUrl({ CRYPTO_TRACKER_PROXY: 'off' }), '')
  assert.equal(resolveProxyUrl({ CRYPTO_TRACKER_PROXY: 'none' }), '')
})

test('smart fetch uses a direct connection when available and does not touch the proxy', async () => {
  let proxyCalls = 0
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    directFetch: async () => new Response('direct', { status: 200 }),
    proxyFetchImpl: async () => { proxyCalls += 1; return new Response('proxy', { status: 200 }) },
    directTimeoutMs: 1000,
  })
  const response = await fetchImpl('https://example.test/a')
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'direct')
  assert.equal(proxyCalls, 0)
})

test('smart fetch keeps a slow direct response when it finishes before the timeout', async () => {
  let proxyCalls = 0
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    directFetch: async () => {
      await new Promise(resolve => setTimeout(resolve, 40))
      return new Response('slow direct', { status: 200 })
    },
    proxyFetchImpl: async () => { proxyCalls += 1; return new Response('proxy', { status: 200 }) },
    directTimeoutMs: 150,
  })
  const response = await fetchImpl('https://mempool.space/api/address/test/txs')
  assert.equal(await response.text(), 'slow direct')
  assert.equal(proxyCalls, 0)
  assert.equal(DEFAULT_DIRECT_TIMEOUT_MS, 15000)
})

test('smart fetch falls back to the proxy after a direct failure and remembers that host', async () => {
  let directCalls = 0
  let proxyCalls = 0
  let now = 1000
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    directFetch: async () => { directCalls += 1; throw new TypeError('fetch failed') },
    proxyFetchImpl: async () => { proxyCalls += 1; return new Response('proxied', { status: 200 }) },
    directTimeoutMs: 1000,
    proxyRememberMs: 5000,
    now: () => now,
  })
  const first = await fetchImpl('https://api.etherscan.io/v2/api')
  assert.equal(first.status, 200)
  assert.equal(await first.text(), 'proxied')
  assert.equal(directCalls, 1)
  assert.equal(proxyCalls, 1)

  now += 2000
  const second = await fetchImpl('https://api.etherscan.io/v2/api')
  assert.equal(second.status, 200)
  assert.equal(directCalls, 1)
  assert.equal(proxyCalls, 2)

  now += 4000
  await fetchImpl('https://api.etherscan.io/v2/api')
  assert.equal(directCalls, 2)
  assert.equal(proxyCalls, 3)
})

test('an outer cancellation does not fall back to the proxy', async () => {
  let proxyCalls = 0
  const controller = new AbortController()
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    directFetch: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true })
    }),
    proxyFetchImpl: async () => { proxyCalls += 1; return new Response('proxy') },
    directTimeoutMs: 50,
  })
  const pending = fetchImpl('https://example.test/slow', { signal: controller.signal })
  controller.abort(new Error('caller stopped'))
  await assert.rejects(() => pending, /caller stopped/)
  assert.equal(proxyCalls, 0)

  const preAborted = new AbortController()
  preAborted.abort(new Error('already stopped'))
  await assert.rejects(() => fetchImpl('https://example.test/x', { signal: preAborted.signal }), /already stopped/)
  assert.equal(proxyCalls, 0)
})

test('smart fetch reports a combined failure when both direct and proxy fail, or avoids proxy when disabled', async () => {
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    directFetch: async () => { throw new TypeError('fetch failed') },
    proxyFetchImpl: async () => { throw new Error('connect ECONNREFUSED') },
    directTimeoutMs: 100,
  })
  await assert.rejects(() => fetchImpl('https://example.test/a'), error => {
    assert.equal(error.code, 'DIRECT_AND_PROXY_FAILED')
    assert.equal(/7890/.test(error.message), false)
    return true
  })

  let proxyCalls = 0
  const directOnly = createSmartFetch({
    proxyUrl: '',
    directFetch: async () => { throw new TypeError('fetch failed') },
    proxyFetchImpl: async () => { proxyCalls += 1; return new Response('proxy') },
  })
  await assert.rejects(() => directOnly('https://example.test/a'), /fetch failed/)
  assert.equal(proxyCalls, 0)
})

test('smart fetch never replays a POST through the proxy after an ambiguous direct failure', async () => {
  let proxyCalls = 0
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    directFetch: async () => { throw new TypeError('fetch failed') },
    proxyFetchImpl: async (_url, init) => {
      proxyCalls += 1
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
    directTimeoutMs: 100,
  })
  await assert.rejects(() => fetchImpl('https://aml.blocksec.com/address-label/api/v3/labels', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Api-Key': 'test-key' },
    body: '{"chain_id":1,"address":"0xabc"}',
  }), /fetch failed/)
  assert.equal(proxyCalls, 0)
})

test('smart fetch can send a POST through a proxy that is already preferred for the host', async () => {
  let observed
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    preferProxyHosts: ['aml.blocksec.com'],
    directFetch: async () => { throw new Error('direct should not be called') },
    proxyFetchImpl: async (_url, init) => {
      observed = { method: init.method, body: init.body, headers: init.headers }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  const response = await fetchImpl('https://aml.blocksec.com/address-label/api/v3/labels', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Api-Key': 'test-key' },
    body: '{"chain_id":1,"address":"0xabc"}',
  })
  assert.equal(response.status, 200)
  assert.equal(observed.method, 'POST')
  assert.equal(observed.body, '{"chain_id":1,"address":"0xabc"}')
  assert.equal(observed.headers['Api-Key'], 'test-key')
})

test('a preferred proxy host starts on the proxy and still falls back to direct when the proxy fails', async () => {
  let directCalls = 0
  let proxyCalls = 0
  const fetchImpl = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    preferProxyHosts: ['api.etherscan.io'],
    directFetch: async () => { directCalls += 1; return new Response('direct') },
    proxyFetchImpl: async () => { proxyCalls += 1; return new Response('proxy') },
  })
  const first = await fetchImpl('https://api.etherscan.io/v2/chainlist')
  assert.equal(await first.text(), 'proxy')
  assert.equal(directCalls, 0)
  assert.equal(proxyCalls, 1)

  const failing = createSmartFetch({
    proxyUrl: 'http://127.0.0.1:7890',
    preferProxyHosts: ['api.etherscan.io'],
    directFetch: async () => { directCalls += 1; return new Response('direct') },
    proxyFetchImpl: async () => { proxyCalls += 1; throw new Error('proxy down') },
  })
  const second = await failing('https://api.etherscan.io/v2/chainlist')
  assert.equal(await second.text(), 'direct')
  assert.equal(directCalls, 1)
  assert.equal(proxyCalls, 2)
})
