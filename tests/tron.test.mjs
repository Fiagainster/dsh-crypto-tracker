import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TronGridClient, isTronAddress, normalizeTronTransfer, normalizeTronNativeTransfers,
  tronBase58ToHex, tronHexToBase58, filterTronTransfers,
  TRONGRID_TEST_CONTRACT,
} from '../lib/tron.js'

const WALLET = 'TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPFh'
const OTHER = 'TQguVRm3tDmZG7AeZ47Mk6qi6GTF1ZDqkZ'
const USDC = 'TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8'

function usageSpy() {
  return {
    records: [], cacheHits: 0,
    async record(entry) { this.records.push(entry) },
    async recordCacheHit() { this.cacheHits += 1 },
  }
}

test('Tron Base58Check validation accepts real addresses and rejects malformed or checksum-broken ones', () => {
  assert.equal(isTronAddress(WALLET), true)
  assert.equal(isTronAddress(TRONGRID_TEST_CONTRACT), true)
  assert.equal(isTronAddress('T' + '1'.repeat(33)), false)
  assert.equal(isTronAddress(WALLET.slice(0, -1) + (WALLET.endsWith('h') ? 'j' : 'h')), false)
  assert.equal(isTronAddress('0x' + 'a'.repeat(40)), false)
  assert.equal(isTronAddress('TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPF'), false)
})

test('normalizeTronTransfer handles TRC-20 Transfer records, ms timestamps and raw values', () => {
  const transfer = normalizeTronTransfer({
    block_timestamp: 1785406890000, from: OTHER, to: WALLET, transaction_id: 'tx-1', type: 'Transfer',
    token_info: { address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6, name: 'Tether USD', symbol: 'USDT' },
    value: '1000000',
  }, WALLET)
  assert.equal(transfer.direction, 'in')
  assert.equal(transfer.timestamp, 1785406890)
  assert.equal(transfer.counterparty, OTHER)
  assert.equal(transfer.asset.kind, 'trc20')
  assert.equal(transfer.asset.symbol, 'USDT')
  assert.equal(transfer.amount.formatted, '1')
  assert.equal(transfer.hash, 'tx-1')
  assert.equal(normalizeTronTransfer({ block_timestamp: 1, from: WALLET, to: OTHER, type: 'Approval', value: '1', token_info: {} }, WALLET), null)
  assert.equal(normalizeTronTransfer({ block_timestamp: 1, from: WALLET, to: WALLET, type: 'Transfer', value: '1', token_info: {} }, WALLET), null)
})

test('Tron hex/Base58 conversion and native TransferContract normalization', () => {
  const walletHex = '41608f8da72479edc7dd921e4c30bb7e7cddbe722e'
  const otherHex = '41a1749d3046533425557e8e0a3b1bca43b94a299a'
  assert.equal(tronHexToBase58(walletHex), WALLET)
  assert.equal(tronHexToBase58(`0x${walletHex}`), WALLET)
  assert.equal(tronBase58ToHex(WALLET), walletHex)
  assert.equal(tronHexToBase58('42' + '0'.repeat(40)), null)

  const rows = normalizeTronNativeTransfers({
    txID: 'trx-tx-1',
    blockNumber: 100,
    block_timestamp: 1700000000000,
    ret: [{ contractRet: 'SUCCESS' }],
    raw_data: {
      contract: [{
        type: 'TransferContract',
        parameter: { value: { owner_address: otherHex, to_address: walletHex, amount: 2500000 } },
      }],
    },
  }, WALLET)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].direction, 'in')
  assert.equal(rows[0].from, OTHER)
  assert.equal(rows[0].to, WALLET)
  assert.equal(rows[0].counterparty, OTHER)
  assert.equal(rows[0].asset.kind, 'native')
  assert.equal(rows[0].asset.symbol, 'TRX')
  assert.equal(rows[0].amount.formatted, '2.5')
  assert.equal(rows[0].timestamp, 1700000000)
  assert.equal(rows[0].source, 'trx-transfer')

  assert.deepEqual(normalizeTronNativeTransfers({
    txID: 'trx-failed', block_timestamp: 1, ret: [{ contractRet: 'REVERT' }],
    raw_data: { contract: [{ type: 'TransferContract', parameter: { value: { owner_address: walletHex, to_address: otherHex, amount: 1 } } }] },
  }, WALLET), [])
  assert.deepEqual(normalizeTronNativeTransfers({
    txID: 'trx-contract', raw_data: { contract: [{ type: 'TriggerSmartContract', parameter: { value: {} } }] },
  }, WALLET), [])
})

test('filterTronTransfers filters by direction and asset and reports truncation', () => {
  const rows = [
    { timestamp: 100, direction: 'in', asset: { symbol: 'USDT', contract: 'c1', name: 'Tether USD' } },
    { timestamp: 300, direction: 'out', asset: { symbol: 'USDC', contract: 'c2', name: 'USD Coin' } },
    { timestamp: 200, direction: 'in', asset: { symbol: 'USDT', contract: 'c1', name: 'Tether USD' } },
  ]
  const usdt = filterTronTransfers(rows, { direction: 'in', asset: 'usdt', limit: 5 })
  assert.equal(usdt.matched, 2)
  assert.equal(usdt.transfers[0].timestamp, 200)
  assert.equal(usdt.filteredOut, 1)
  const limited = filterTronTransfers(rows, { limit: 1 })
  assert.equal(limited.returned, 1)
  assert.equal(limited.truncated, true)
  assert.equal(limited.transfers[0].timestamp, 300)
})

function tronFetch() {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    const parsed = new URL(String(url))
    if (parsed.pathname === `/v1/accounts/${WALLET}`) {
      return new Response(JSON.stringify({ data: [{ balance: 3577033, address: '41abc' }], success: true, meta: { page_size: 1 } }), { status: 200 })
    }
    if (parsed.pathname === `/v1/accounts/${WALLET}/trc20/balance`) {
      return new Response(JSON.stringify({
        data: [{ TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: '5000000' }, { [USDC]: '2500000' }],
        success: true, meta: { fingerprint: 'next-page' },
      }), { status: 200 })
    }
    if (parsed.pathname === '/v1/trc20/info') {
      return new Response(JSON.stringify({
        data: [
          { contract_address: TRONGRID_TEST_CONTRACT, decimals: '6', name: 'Tether USD', symbol: 'USDT' },
          { contract_address: USDC, decimals: '6', name: 'USD Coin Old', symbol: 'USDCOLD' },
        ], success: true, meta: { page_size: 2 },
      }), { status: 200 })
    }
    if (parsed.pathname === `/v1/accounts/${WALLET}/transactions/trc20`) {
      return new Response(JSON.stringify({
        data: [{ block_timestamp: 1785406890000, from: OTHER, to: WALLET, type: 'Transfer', value: '1000000', transaction_id: 'tx-1', token_info: { address: TRONGRID_TEST_CONTRACT, decimals: 6, name: 'Tether USD', symbol: 'USDT' } }],
        success: true, meta: { fingerprint: 'older' },
      }), { status: 200 })
    }
    throw new Error(`unexpected URL ${url}`)
  }
  return { calls, fetchImpl }
}

test('TronGridClient sends the API key header and uses v1 account, TRC-20 balance/info/transfer paths', async () => {
  const usage = usageSpy()
  const { calls, fetchImpl } = tronFetch()
  const client = new TronGridClient({ getApiKey: async () => 'tron-test-key', usage, fetchImpl })
  const account = await client.account(WALLET)
  assert.equal(account.account.balance, 3577033)
  const balances = await client.trc20Balances(WALLET, { limit: 200 })
  assert.equal(balances.items.length, 2)
  assert.equal(balances.items[0].raw, '5000000')
  assert.equal(balances.meta.fingerprint, 'next-page')
  const info = await client.trc20Info([TRONGRID_TEST_CONTRACT, USDC])
  assert.equal(info.length, 2)
  assert.equal(info[0].symbol, 'USDT')
  const transfers = await client.trc20Transfers(WALLET, { limit: 100 })
  assert.equal(transfers.items.length, 1)
  assert.equal(transfers.meta.fingerprint, 'older')
  for (const call of calls) {
    assert.equal(call.init.headers['TRON-PRO-API-KEY'], 'tron-test-key')
    assert.equal(new URL(call.url).searchParams.has('apikey'), false)
    assert.equal(new URL(call.url).searchParams.has('api_key'), false)
  }
  assert.equal(calls[0].url.endsWith(`/v1/accounts/${WALLET}`), true)
  assert.equal(new URL(calls[1].url).searchParams.get('limit'), '200')
  assert.equal(new URL(calls[3].url).searchParams.get('only_confirmed'), 'true')
  assert.equal(new URL(calls[3].url).searchParams.get('order_by'), 'block_timestamp,desc')
  assert.deepEqual(usage.records.map(record => [record.platform, record.action, record.ok]), [
    ['trongrid', 'account', true],
    ['trongrid', 'trc20.balances', true],
    ['trongrid', 'trc20.info', true],
    ['trongrid', 'trc20.transfers', true],
  ])
})

test('TronGridClient batches metadata requests at 20 contracts and maps auth/rate errors', async () => {
  const usage = usageSpy()
  let seen = []
  const okClient = new TronGridClient({
    getApiKey: async () => 'key', usage,
    fetchImpl: async (url) => {
      seen.push(new URL(url).searchParams.get('contract_list'))
      return new Response(JSON.stringify({ data: [], success: true }), { status: 200 })
    },
  })
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  await okClient.trc20Info(Array.from({ length: 21 }, (_, index) => `T${'A'.repeat(32)}${alphabet[index]}`))
  assert.equal(seen.length, 2)
  assert.equal(seen[0].split(',').length, 20)
  assert.equal(seen[1].split(',').length, 1)

  const auth = new TronGridClient({ getApiKey: async () => 'bad', usage, fetchImpl: async () => new Response('forbidden', { status: 403 }) })
  await assert.rejects(() => auth.account(WALLET), error => error.code === 'TRONGRID_AUTH')
  const limited = new TronGridClient({
    getApiKey: async () => 'key', usage,
    fetchImpl: async () => new Response(JSON.stringify({ Error: 'request credit rate exceeded' }), { status: 200 }),
  })
  await assert.rejects(() => limited.trc20Transfers(WALLET), error => error.code === 'TRONGRID_RATE_LIMIT')
  assert.equal(usage.records.at(-1).ok, false)
  assert.equal(usage.records.at(-1).platform, 'trongrid')
})

test('TronGridClient caches identical GET responses briefly and fresh=true bypasses the cache', async () => {
  const usage = usageSpy()
  let calls = 0
  const client = new TronGridClient({
    getApiKey: async () => 'key', usage, now: () => 1_700_000_000_000,
    fetchImpl: async () => {
      calls += 1
      return new Response(JSON.stringify({ data: [{ balance: 1000000 }], success: true, meta: {} }), { status: 200 })
    },
  })
  const first = await client.account(WALLET)
  const second = await client.account(WALLET)
  assert.equal(first.account.balance, 1000000)
  assert.equal(second.account.balance, 1000000)
  assert.equal(calls, 1)
  assert.equal(usage.records.length, 1)
  assert.equal(usage.cacheHits, 1)
  await client.account(WALLET, { fresh: true })
  assert.equal(calls, 2)
  assert.equal(usage.records.length, 2)
})

test('TronGridClient follows pagination fingerprints up to the requested page count', async () => {
  const usage = usageSpy()
  const urls = []
  const client = new TronGridClient({
    getApiKey: async () => 'key', usage, now: () => 1_700_000_000_000,
    fetchImpl: async (url) => {
      urls.push(new URL(String(url)))
      const fingerprint = new URL(String(url)).searchParams.get('fingerprint')
      if (fingerprint === 'page-2') {
        return new Response(JSON.stringify({ data: [{ transaction_id: 'tx-2' }], success: true, meta: {} }), { status: 200 })
      }
      return new Response(JSON.stringify({
        data: [{ transaction_id: 'tx-1' }], success: true, meta: { fingerprint: 'page-2' },
      }), { status: 200 })
    },
  })
  const page = await client.trc20Transfers(WALLET, { pages: 2 })
  assert.equal(page.items.length, 2)
  assert.equal(page.pagesFetched, 2)
  assert.equal(urls.length, 2)
  assert.equal(urls[0].searchParams.has('fingerprint'), false)
  assert.equal(urls[1].searchParams.get('fingerprint'), 'page-2')
  assert.equal(usage.records.length, 2)
  await client.trc20Transfers(WALLET, { pages: 3, fresh: true })
  assert.equal(urls.length, 4)
})

test('TronGridClient queries confirmed native transactions with fingerprint pagination', async () => {
  const usage = usageSpy()
  const urls = []
  const client = new TronGridClient({
    getApiKey: async () => 'key', usage, now: () => 1_700_000_000_000,
    fetchImpl: async (url) => {
      const target = new URL(String(url))
      urls.push(target)
      const fingerprint = target.searchParams.get('fingerprint')
      return new Response(JSON.stringify({
        data: [{ txID: fingerprint ? 'tx-native-2' : 'tx-native-1' }],
        success: true,
        meta: fingerprint ? {} : { fingerprint: 'native-page-2' },
      }), { status: 200 })
    },
  })
  const page = await client.nativeTransfers(WALLET, { pages: 2, limit: 100 })
  assert.equal(page.items.length, 2)
  assert.equal(page.pagesFetched, 2)
  assert.deepEqual(page.items.map(item => item.txID), ['tx-native-1', 'tx-native-2'])
  assert.equal(urls[0].pathname, `/v1/accounts/${WALLET}/transactions`)
  assert.equal(urls[0].searchParams.get('only_confirmed'), 'true')
  assert.equal(urls[0].searchParams.get('order_by'), 'block_timestamp,desc')
  assert.equal(urls[0].searchParams.get('limit'), '100')
  assert.equal(urls[0].searchParams.has('fingerprint'), false)
  assert.equal(urls[1].searchParams.get('fingerprint'), 'native-page-2')
  assert.ok(usage.records.every(record => record.platform === 'trongrid' && record.action === 'native.transfers'))
})
