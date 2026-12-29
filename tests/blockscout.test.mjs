import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BlockscoutClient, blockscoutTxToFlowRow, blockscoutTokenTransferToFlowRow,
  blockscoutInternalToFlowRow, normalizeBlockscoutAddress, normalizeBlockscoutTransactionDecoding,
} from '../lib/blockscout.js'

function usageSpy() {
  return { records: [], async record(entry) { this.records.push(entry) } }
}

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json', ...headers } })
}

test('Blockscout client uses Bearer auth, the chain-scoped v2 path, quota headers and usage accounting', async () => {
  const usage = usageSpy()
  let seen
  const fetchImpl = async (url, init) => {
    seen = { url, init }
    return jsonResponse({ items: [{ hash: '0x1' }], next_page_params: null }, 200, {
      'X-Credits-Remaining': '99980',
      'X-RateLimit-Limit': '5',
      'X-RateLimit-Remaining': '4',
    })
  }
  const client = new BlockscoutClient({ getApiKey: async () => 'bs-test-key', usage, fetchImpl, minIntervalMs: 0 })
  const page = await client.transactions(1, '0xabcdef', { pages: 1 })
  assert.deepEqual(page.items, [{ hash: '0x1' }])
  assert.equal(page.pagesFetched, 1)
  assert.equal(page.hasMore, false)
  assert.equal(seen.url.pathname, '/1/api/v2/addresses/0xabcdef/transactions')
  assert.equal(seen.url.searchParams.has('apikey'), false)
  assert.equal(seen.init.headers.authorization, 'Bearer bs-test-key')
  assert.equal(seen.init.redirect, 'error')
  assert.equal(usage.records.length, 1)
  assert.equal(usage.records[0].platform, 'blockscout')
  assert.equal(usage.records[0].action, 'txlist')
  assert.equal(usage.records[0].ok, true)
  assert.equal(usage.records[0].quota.remaining, 99980)
  assert.equal(usage.records[0].quota.limit, 100000)
  assert.equal(usage.records[0].quota.rpsLimit, 5)
})

test('Blockscout collect follows next_page_params and keeps base filters on later pages', async () => {
  const usage = usageSpy()
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    const second = url.searchParams.has('index')
    return jsonResponse({
      items: [{ n: second ? 2 : 1 }],
      next_page_params: second ? null : { index: 10, block_number: 5 },
    }, 200, { 'X-Credits-Remaining': '99960' })
  }
  const client = new BlockscoutClient({ getApiKey: async () => 'bs-key', usage, fetchImpl, minIntervalMs: 0 })
  const result = await client.tokens(1, '0xabcdef', { pages: 5, type: 'ERC-20' })
  assert.equal(result.pagesFetched, 2)
  assert.equal(result.hasMore, false)
  assert.deepEqual(result.items.map(item => item.n), [1, 2])
  assert.equal(calls[0].searchParams.get('type'), 'ERC-20')
  assert.equal(calls[1].searchParams.get('type'), 'ERC-20')
  assert.equal(calls[1].searchParams.get('index'), '10')
  assert.equal(calls[1].searchParams.get('block_number'), '5')
  assert.equal(usage.records.length, 2)
  assert.ok(usage.records.every(entry => entry.action === 'tokens'))
})

test('Blockscout collect stops after the page budget and reports hasMore', async () => {
  const usage = usageSpy()
  let count = 0
  const fetchImpl = async () => {
    count += 1
    return jsonResponse({
      items: [{ n: count }],
      next_page_params: { index: count, block_number: count },
    })
  }
  const client = new BlockscoutClient({ getApiKey: async () => 'bs-key', usage, fetchImpl, minIntervalMs: 0 })
  const result = await client.transactions(1, '0xabcdef', { pages: 2 })
  assert.equal(count, 2)
  assert.equal(result.pagesFetched, 2)
  assert.equal(result.hasMore, true)
  assert.ok(result.nextPageParams)
})

test('Blockscout transaction and log methods use chain-scoped paths and paginate logs', async () => {
  const usage = usageSpy()
  const urls = []
  const hash = '0x' + 'a'.repeat(64)
  const fetchImpl = async url => {
    const target = new URL(String(url))
    urls.push(target)
    if (target.pathname.endsWith('/logs')) {
      const second = target.searchParams.has('index')
      return jsonResponse({
        items: [{ index: second ? 1 : 0 }],
        next_page_params: second ? null : { index: 1, block_number: 5 },
      })
    }
    return jsonResponse({ decoded_input: { method_call: 'transfer(address,uint256)', method_id: 'a9059cbb', parameters: [] } })
  }
  const client = new BlockscoutClient({ getApiKey: async () => 'bs-key', usage, fetchImpl, minIntervalMs: 0 })
  const transaction = await client.transaction(1, hash)
  assert.equal(transaction.decoded_input.method_call, 'transfer(address,uint256)')
  const logs = await client.transactionLogs(1, hash, { pages: 2 })
  assert.equal(logs.items.length, 2)
  assert.equal(logs.pagesFetched, 2)
  assert.equal(urls[0].pathname, `/1/api/v2/transactions/${hash}`)
  assert.equal(urls[1].pathname, `/1/api/v2/transactions/${hash}/logs`)
  assert.equal(urls[2].searchParams.get('index'), '1')
  assert.deepEqual(usage.records.map(record => record.action), ['transaction', 'transaction.logs', 'transaction.logs'])
})

test('Blockscout transaction decoding normalizer keeps input, decoded events and raw fallback logs', () => {
  const decoded = normalizeBlockscoutTransactionDecoding({
    decoded_input: {
      method_call: 'transfer(address,uint256)',
      method_id: 'a9059cbb',
      parameters: [
        { name: 'to', type: 'address', value: '0xabc' },
        { name: 'value', type: 'uint256', value: '1000000' },
      ],
    },
  }, {
    pagesFetched: 1,
    hasMore: true,
    items: [
      {
        index: 0,
        address: { hash: '0xtoken' },
        decoded: {
          method_call: 'Transfer(address,address,uint256)',
          method_id: 'ddf252ad',
          parameters: [
            { name: 'from', type: 'address', indexed: true, value: '0xfrom' },
            { name: 'to', type: 'address', indexed: true, value: '0xto' },
            { name: 'value', type: 'uint256', indexed: false, value: '1000000' },
          ],
        },
      },
      {
        index: 1,
        address: { hash: '0xother' },
        decoded: null,
        topics: ['0xdeadbeef'],
        data: '0x1234',
      },
    ],
  }, { logLimit: 1 })

  assert.equal(decoded.source, 'blockscout')
  assert.equal(decoded.input.methodCall, 'transfer(address,uint256)')
  assert.equal(decoded.input.methodId, '0xa9059cbb')
  assert.equal(decoded.logs.items[0].eventId, '0xddf252ad')
  assert.deepEqual(decoded.input.parameters[1], { name: 'value', type: 'uint256', value: '1000000' })
  assert.equal(decoded.logs.fetched, 2)
  assert.equal(decoded.logs.decoded, 1)
  assert.equal(decoded.logs.undecoded, 1)
  assert.equal(decoded.logs.returned, 1)
  assert.equal(decoded.logs.truncated, true)
  assert.equal(decoded.logs.hasMore, true)
  assert.equal(decoded.logs.pagesFetched, 1)
  assert.equal(decoded.logs.items.length, 1)
  assert.equal(decoded.logs.items[0].event, 'Transfer(address,address,uint256)')
  assert.equal(decoded.logs.items[0].parameters[2].value, '1000000')

  const all = normalizeBlockscoutTransactionDecoding({}, {
    pagesFetched: 1,
    hasMore: false,
    items: [{ index: 1, address: { hash: '0xother' }, decoded: null, topics: ['0xdeadbeef'], data: '0x1234' }],
  })
  assert.equal(all.input, null)
  assert.equal(all.logs.items[0].event, null)
  assert.deepEqual(all.logs.items[0].topics, ['0xdeadbeef'])
  assert.equal(all.logs.items[0].data, '0x1234')
})

test('Blockscout client classifies auth, rate-limit, missing-resource and missing-key failures without leaking the key', async () => {
  const usage = usageSpy()
  for (const [status, code] of [[402, 'BLOCKSCOUT_AUTH'], [401, 'BLOCKSCOUT_AUTH'], [429, 'BLOCKSCOUT_RATE_LIMIT'], [404, 'BLOCKSCOUT_NOT_FOUND']]) {
    const client = new BlockscoutClient({
      getApiKey: async () => 'bs-secret-key', usage, fetchImpl: async () => jsonResponse({ error: 'failure' }, status), minIntervalMs: 0,
    })
    await assert.rejects(() => client.address(1, '0xabc'), error => {
      assert.equal(error.code, code)
      assert.equal(error.message.includes('bs-secret-key'), false)
      return true
    })
  }
  assert.equal(usage.records.filter(entry => entry.action === 'address').every(entry => entry.ok === false), true)

  let fetched = false
  const missing = new BlockscoutClient({ getApiKey: async () => '', usage, fetchImpl: async () => { fetched = true } })
  await assert.rejects(() => missing.address(1, '0xabc'), error => error.code === 'BLOCKSCOUT_KEY_MISSING')
  assert.equal(fetched, false)
})

test('Blockscout normalizers map transactions, token transfers, internals and address context', () => {
  const tx = blockscoutTxToFlowRow({
    hash: '0x1', block_number: 10, timestamp: '2026-12-26T19:14:23.000000Z', status: 'ok', result: 'success',
    value: '1000000000000000', from: { hash: '0xaaa' }, to: { hash: '0xbbb' }, fee: { value: '123' }, method: 'transfer',
  })
  assert.equal(tx.timeStamp, Date.parse('2026-12-26T19:14:23.000000Z') / 1000)
  assert.equal(tx.from, '0xaaa')
  assert.equal(tx.to, '0xbbb')
  assert.equal(tx.isError, '0')
  assert.equal(tx.fee, '123')
  const failed = blockscoutTxToFlowRow({ hash: '0x2', status: 'error', timestamp: '2026-01-01T00:00:00Z', from: { hash: '0xa' }, to: null, value: '0' })
  assert.equal(failed.isError, '1')
  assert.equal(failed.to, '')

  const token = blockscoutTokenTransferToFlowRow({
    transaction_hash: '0x3', block_number: 11, timestamp: '2026-12-26T19:14:23Z', token_type: 'ERC-20',
    from: { hash: '0xbbb' }, to: { hash: '0xaaa' },
    token: { address_hash: '0xccc', symbol: 'USDC', name: 'USD Coin', decimals: '6' }, total: { value: '1500000', decimals: '6' },
  })
  assert.equal(token.hash, '0x3')
  assert.equal(token.value, '1500000')
  assert.equal(token.tokenDecimal, '6')
  assert.equal(token.tokenSymbol, 'USDC')
  const internal = blockscoutInternalToFlowRow({ transaction_hash: '0x4', block_number: 12, timestamp: '2026-12-26T19:14:23Z', success: false, from: { hash: '0xaaa' }, to: { hash: '0xbbb' }, value: '5' })
  assert.equal(internal.isError, '1')

  const info = normalizeBlockscoutAddress({
    hash: '0xaaa', name: 'Example', ens_domain_name: 'example.eth', is_contract: false, is_verified: true, is_scam: false,
    reputation: 'ok', metadata: { tags: [{ name: 'Label A' }] }, public_tags: [{ name: 'Label B' }],
  })
  assert.equal(info.ens, 'example.eth')
  assert.equal(info.isScam, false)
  assert.deepEqual(info.tags, ['Label B', 'Label A'])
  assert.equal('publicTags' in info, false)
  assert.deepEqual(
    normalizeBlockscoutAddress({ hash: '0xbbb', is_contract: false }),
    { hash: '0xbbb', isContract: false, isVerified: false, isScam: false },
  )
})
