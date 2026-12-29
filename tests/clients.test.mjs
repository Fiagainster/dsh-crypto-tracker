import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { EtherscanClient } from '../lib/etherscan.js'
import { MetaSleuthClient, canonicalString, normalizeLabel, normalizeQuery, readQuotaHeaders, signRequest } from '../lib/metasleuth.js'

function usageSpy() {
  return {
    records: [],
    async record(entry) { this.records.push(entry) },
  }
}

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json', ...headers } })
}

test('MetaSleuth query normalization and signing follow the documented canonical form', () => {
  assert.equal(normalizeQuery('b=2&a=1&a=%20&c=x%3Dy'), 'a=%20&a=1&b=2&c=x%3Dy')
  assert.equal(normalizeQuery('flag'), 'flag=')
  const input = {
    method: 'POST', path: '/address-label/api/v3/labels', query: '', body: '{"chain_id":1,"address":"0xabc"}',
    timestamp: '1760000000', nonce: 'nonce-123',
  }
  const expectedCanonical = [
    'POST', '/address-label/api/v3/labels', '',
    createHash('sha256').update(input.body).digest('hex'),
    '1760000000', 'nonce-123',
  ].join('\n')
  assert.equal(canonicalString(input), expectedCanonical)
  const expectedSignature = 'v1=' + createHmac('sha256', Buffer.from('test-secret')).update(expectedCanonical).digest('hex')
  assert.equal(signRequest({ ...input, secret: 'test-secret' }), expectedSignature)
  assert.equal(expectedSignature, 'v1=da9edd5b88fce9174f8772839ef10a44bd6016943cfaab618fbfb82b2c1109db')
})

test('MetaSleuth client sends Api-Key without signature headers unless a secret is configured', async () => {
  const usage = usageSpy()
  let seen
  const fetchImpl = async (url, init) => {
    seen = { url: String(url), init }
    return jsonResponse({
      request_id: 'req-1', code: 200000, message: 'Success',
      data: { chain_id: 1, address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', name_tag: 'Vitalik Buterin', main_entity: 'Vitalik Buterin', main_entity_info: { entity: 'Vitalik Buterin', categories: [{ code: 3048, name: 'CELEBRITY' }], description: { twitter: 'https://x.com/vitalikbuterin' } }, comp_entities: null },
    }, 200, { 'X-RateLimit-Cost': '1', 'X-RateLimit-Limit': '10', 'X-RateLimit-Remaining': '9', 'X-RateLimit-Used': '1', 'X-RateLimit-Reset': '1798588800' })
  }
  const client = new MetaSleuthClient({ getApiKey: async () => 'ms-key', getApiSecret: async () => '', usage, fetchImpl, now: () => 1_700_000_000_000, randomUUID: () => 'nonce-1' })
  const data = await client.labels(1, '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')
  assert.equal(seen.init.headers['Api-Key'], 'ms-key')
  assert.equal(seen.init.headers['X-Signature'], undefined)
  assert.equal(seen.init.headers['X-Timestamp'], undefined)
  assert.equal(seen.init.redirect, 'error')
  assert.equal(JSON.parse(seen.init.body).chain_id, 1)
  const label = normalizeLabel(1, '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', data)
  assert.equal(label.found, true)
  assert.equal(label.label, 'Vitalik Buterin')
  assert.deepEqual(label.categories, ['CELEBRITY'])
  assert.equal(label.descriptions.twitter, 'https://x.com/vitalikbuterin')
  assert.equal(usage.records.length, 1)
  assert.equal(usage.records[0].points, 1)
  assert.equal(usage.records[0].quota.remaining, 9)
  assert.equal(usage.records[0].ok, true)
})

test('MetaSleuth signing headers are sent when a secret exists and cover the exact body bytes', async () => {
  const usage = usageSpy()
  let seen
  const fetchImpl = async (url, init) => {
    seen = { url: new URL(url), init }
    return jsonResponse({ request_id: 'req', code: 200000, message: 'Success', data: { chain_id: 1, address: '0xabc' } })
  }
  const client = new MetaSleuthClient({ getApiKey: async () => 'ms-key', getApiSecret: async () => 'test-secret', usage, fetchImpl, now: () => 1_760_000_000_000, randomUUID: () => 'nonce-123' })
  await client.labels(1, '0xabc')
  const headers = seen.init.headers
  assert.equal(headers['Api-Key'], 'ms-key')
  assert.equal(headers['X-Timestamp'], '1760000000')
  assert.equal(headers['X-Nonce'], 'nonce-123')
  const canonical = canonicalString({
    method: 'POST', path: seen.url.pathname, query: seen.url.search.slice(1),
    body: seen.init.body, timestamp: headers['X-Timestamp'], nonce: headers['X-Nonce'],
  })
  const expected = 'v1=' + createHmac('sha256', Buffer.from('test-secret')).update(canonical).digest('hex')
  assert.equal(headers['X-Signature'], expected)
})

test('MetaSleuth business errors are classified and never include the API key', async () => {
  const usage = usageSpy()
  const fetchImpl = async () => jsonResponse({ request_id: 'req-bad', code: 400007, message: 'Invalid api-key' }, 200)
  const client = new MetaSleuthClient({ getApiKey: async () => 'super-secret-key', getApiSecret: async () => '', usage, fetchImpl })
  await assert.rejects(() => client.labels(1, '0xabc'), error => {
    assert.equal(error.code, 'METASLEUTH_INVALID_KEY')
    assert.equal(error.message.includes('super-secret-key'), false)
    return true
  })
  assert.equal(usage.records[0].ok, false)
  assert.equal(usage.records[0].platform, 'metasleuth')

  const limited = new MetaSleuthClient({ getApiKey: async () => 'k', getApiSecret: async () => '', usage, fetchImpl: async () => jsonResponse({ request_id: 'req-limit', code: 400012, message: 'Daily request limit exceeded' }, 429) })
  await assert.rejects(() => limited.labels(1, '0xabc'), error => error.code === 'METASLEUTH_DAILY_LIMIT')
})

test('MetaSleuth quota header reader tolerates missing headers and composes entity categories', () => {
  assert.equal(readQuotaHeaders(new Headers()), null)
  const quota = readQuotaHeaders(new Headers({ 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '8', 'x-ratelimit-cost': '1' }))
  assert.deepEqual(quota, { limit: 10, used: undefined, remaining: 8, resetAt: undefined, cost: 1 })
  const label = normalizeLabel(1, '0xabc', {
    address: '0xabc', name_tag: 'Name', main_entity: 'Main', main_entity_info: { categories: [{ name: 'CEX' }], attributes: [{ name: 'Tag', comp_info: ['one'] }] },
    comp_entities: [{ entity: 'Complement', categories: [{ name: 'Exchange' }] }], attributes: [{ name: 'Other' }],
  })
  assert.equal(label.label, 'Name')
  assert.deepEqual(label.categories, ['CEX'])
  assert.deepEqual(label.complementaryEntities[0].categories, ['Exchange'])
  assert.equal(label.found, true)
})

test('Etherscan client builds V2 requests, records usage and parses results', async () => {
  const usage = usageSpy()
  let seen
  const fetchImpl = async (url, init) => {
    seen = { url, init }
    return jsonResponse({ status: '1', message: 'OK', result: '1000000000000000000' })
  }
  const client = new EtherscanClient({ getApiKey: async () => 'es-key', usage, fetchImpl, minIntervalMs: 0 })
  const wei = await client.chainIdBalance(1, '0xabc')
  assert.equal(wei, '1000000000000000000')
  assert.equal(seen.url.searchParams.get('chainid'), '1')
  assert.equal(seen.url.searchParams.get('module'), 'account')
  assert.equal(seen.url.searchParams.get('action'), 'balance')
  assert.equal(seen.url.searchParams.get('apikey'), 'es-key')
  assert.equal(seen.url.searchParams.get('address'), '0xabc')
  assert.equal(seen.init.redirect, 'error')
  assert.equal(usage.records.length, 1)
  assert.equal(usage.records[0].action, 'balance')
  assert.equal(usage.records[0].ok, true)
  assert.equal(usage.records[0].chainId, 1)
})

test('Etherscan client treats empty lists as success and classifies key, paid-chain and rate errors', async () => {
  const usage = usageSpy()
  const empty = new EtherscanClient({ getApiKey: async () => 'es-key', usage, fetchImpl: async () => jsonResponse({ status: '0', message: 'No transactions found', result: [] }), minIntervalMs: 0 })
  assert.deepEqual(await empty.txlist(1, '0xabc'), [])
  assert.equal(usage.records[0].ok, true)

  const invalid = new EtherscanClient({ getApiKey: async () => 'es-key-secret', usage, fetchImpl: async () => jsonResponse({ status: '0', message: 'NOTOK', result: 'Invalid API Key' }), minIntervalMs: 0 })
  await assert.rejects(() => invalid.chainIdBalance(1, '0xabc'), error => {
    assert.equal(error.code, 'ETHERSCAN_INVALID_KEY')
    assert.equal(error.message.includes('es-key-secret'), false)
    return true
  })

  const paid = new EtherscanClient({ getApiKey: async () => 'k', usage, fetchImpl: async () => jsonResponse({ status: '0', message: 'NOTOK', result: 'Free API access is not supported for this chain.' }), minIntervalMs: 0 })
  await assert.rejects(() => paid.chainIdBalance(8453, '0xabc'), error => error.code === 'ETHERSCAN_PAID_CHAIN')

  const rate = new EtherscanClient({ getApiKey: async () => 'k', usage, fetchImpl: async () => jsonResponse({ status: '0', message: 'NOTOK', result: 'Max rate limit reached' }), minIntervalMs: 0 })
  await assert.rejects(() => rate.chainIdBalance(1, '0xabc'), error => error.code === 'ETHERSCAN_RATE_LIMIT')
})

test('Etherscan proxy results may be null and still count as an authenticated call', async () => {
  const usage = usageSpy()
  const client = new EtherscanClient({ getApiKey: async () => 'k', usage, fetchImpl: async () => jsonResponse({ jsonrpc: '2.0', id: 1, result: null }), minIntervalMs: 0 })
  assert.equal(await client.getTransactionByHash(1, '0x' + '1'.repeat(64)), null)
  assert.equal(usage.records.length, 1)
  assert.equal(usage.records[0].ok, true)
})

test('Etherscan missing key fails before making a network call', async () => {
  const usage = usageSpy()
  let called = false
  const client = new EtherscanClient({ getApiKey: async () => '', usage, fetchImpl: async () => { called = true }, minIntervalMs: 0 })
  await assert.rejects(() => client.chainIdBalance(1, '0xabc'), error => error.code === 'ETHERSCAN_KEY_MISSING')
  assert.equal(called, false)
  assert.equal(usage.records.length, 0)
})

test('Etherscan proxy errors returned as classic status envelopes are not mistaken for results', async () => {
  const usage = usageSpy()
  const invalid = new EtherscanClient({
    getApiKey: async () => 'es-key',
    usage,
    fetchImpl: async () => jsonResponse({ status: '0', message: 'NOTOK', result: 'Invalid API Key (#err2)' }),
    minIntervalMs: 0,
  })
  await assert.rejects(() => invalid.getTransactionByHash(1, '0x' + '1'.repeat(64)), error => error.code === 'ETHERSCAN_INVALID_KEY')
  assert.equal(usage.records[0].ok, false)
  assert.equal(usage.records[0].action, 'eth_getTransactionByHash')

  const daily = new EtherscanClient({
    getApiKey: async () => 'es-key',
    usage,
    fetchImpl: async () => jsonResponse({ status: '0', message: 'NOTOK', result: 'Max daily rate limit reached' }),
    minIntervalMs: 0,
  })
  await assert.rejects(() => daily.getTransactionReceipt(1, '0x' + '1'.repeat(64)), error => error.code === 'ETHERSCAN_DAILY_LIMIT')

  const sec = new EtherscanClient({
    getApiKey: async () => 'es-key',
    usage,
    fetchImpl: async () => jsonResponse({ status: '0', message: 'NOTOK', result: 'Max calls per sec rate limit reached' }),
    minIntervalMs: 0,
  })
  await assert.rejects(() => sec.getTransactionReceipt(1, '0x' + '1'.repeat(64)), error => error.code === 'ETHERSCAN_RATE_LIMIT')

  const server = new EtherscanClient({
    getApiKey: async () => 'es-key',
    usage,
    fetchImpl: async () => jsonResponse({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } }),
    minIntervalMs: 0,
  })
  await assert.rejects(() => server.getTransactionByHash(1, '0x' + '1'.repeat(64)), error => error.code === 'ETHERSCAN_API_ERROR')
})
