import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HeliusClient, isSolanaAddress, normalizeSolanaTransfer, filterSolanaTransfers,
  SOLANA_NATIVE_MINT, SOLANA_WRAPPED_SOL_MINT,
} from '../lib/helius.js'

const WALLET = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

function usageSpy() {
  return {
    records: [], cacheHits: 0,
    async record(entry) { this.records.push(entry) },
    async recordCacheHit() { this.cacheHits += 1 },
  }
}

test('Solana address validation decodes Base58 to exactly 32 bytes', () => {
  assert.equal(isSolanaAddress(WALLET), true)
  assert.equal(isSolanaAddress(SOLANA_WRAPPED_SOL_MINT), true)
  assert.equal(isSolanaAddress('11111111111111111111111111111111'), true)
  assert.equal(isSolanaAddress('not-a-solana-address'), false)
  assert.equal(isSolanaAddress('0OIl' + '1'.repeat(40)), false)
  assert.equal(isSolanaAddress(WALLET + '1'), false)
  assert.equal(isSolanaAddress(null), false)
})

test('normalizeSolanaTransfer keeps direction, raw amount, decimals and native SOL markers', () => {
  const usdc = normalizeSolanaTransfer({
    signature: 'sig-1', timestamp: 1704067200, direction: 'in', counterparty: WALLET,
    mint: USDC_MINT, symbol: 'USDC', amount: 100.5, amountRaw: '100500000', decimals: 6,
  })
  assert.equal(usdc.direction, 'in')
  assert.equal(usdc.counterparty, WALLET)
  assert.equal(usdc.asset.kind, 'spl')
  assert.equal(usdc.asset.decimals, 6)
  assert.equal(usdc.amount.raw, '100500000')
  assert.equal(usdc.amount.formatted, '100.5')
  const native = normalizeSolanaTransfer({
    signature: 'sig-2', timestamp: 1704067300000, direction: 'out', counterparty: WALLET,
    mint: SOLANA_WRAPPED_SOL_MINT, symbol: 'SOL', amount: 1.5, amountRaw: '1500000000', decimals: 9,
  })
  assert.equal(native.asset.kind, 'native')
  assert.equal(native.asset.mint, SOLANA_WRAPPED_SOL_MINT)
  assert.equal(native.timestamp, 1704067300)
  assert.equal(native.amount.formatted, '1.5')
  const heliusNative = normalizeSolanaTransfer({
    signature: 'sig-3', timestamp: 1704067400, direction: 'in', counterparty: WALLET,
    mint: SOLANA_NATIVE_MINT, symbol: 'SOL', amount: 0.01, amountRaw: '10000000', decimals: 9,
  })
  assert.equal(heliusNative.asset.kind, 'native')
  assert.equal(heliusNative.asset.mint, SOLANA_NATIVE_MINT)
  assert.equal(normalizeSolanaTransfer({ direction: 'other', timestamp: 1 }), null)
  assert.equal(normalizeSolanaTransfer(null), null)
})

test('filterSolanaTransfers applies direction and asset filters locally and sorts newest first', () => {
  const rows = [
    { timestamp: 100, direction: 'in', asset: { kind: 'native', symbol: 'SOL', mint: SOLANA_WRAPPED_SOL_MINT }, counterparty: 'a' },
    { timestamp: 300, direction: 'out', asset: { kind: 'spl', symbol: 'USDC', mint: USDC_MINT, name: 'USD Coin' }, counterparty: 'b' },
    { timestamp: 200, direction: 'in', asset: { kind: 'spl', symbol: 'USDC', mint: USDC_MINT, name: 'USD Coin' }, counterparty: 'c' },
  ]
  const incomingUsdc = filterSolanaTransfers(rows, { direction: 'in', asset: USDC_MINT, limit: 5 })
  assert.equal(incomingUsdc.scanned, 3)
  assert.equal(incomingUsdc.matched, 1)
  assert.equal(incomingUsdc.transfers[0].counterparty, 'c')
  assert.equal(incomingUsdc.filteredOut, 2)
  const native = filterSolanaTransfers(rows, { asset: 'SOL', limit: 5 })
  assert.equal(native.matched, 1)
  const limited = filterSolanaTransfers(rows, { limit: 1 })
  assert.equal(limited.returned, 1)
  assert.equal(limited.truncated, true)
  assert.equal(limited.transfers[0].timestamp, 300)
})

test('HeliusClient uses Wallet API header auth, wallet paths and usage accounting', async () => {
  const usage = usageSpy()
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (String(url).includes('/balances')) {
      return new Response(JSON.stringify({ balances: [{ mint: 'm', symbol: 'TOK', balance: 1 }], pagination: { page: 1, hasMore: false } }), { status: 200 })
    }
    return new Response(JSON.stringify({ data: [], pagination: { hasMore: false } }), { status: 200 })
  }
  const client = new HeliusClient({ getApiKey: async () => 'helius-test-key', usage, fetchImpl })
  const balances = await client.walletBalances(WALLET)
  assert.equal(balances.balances.length, 1)
  const transfers = await client.walletTransfers(WALLET)
  assert.equal(transfers.data.length, 0)
  const url = new URL(calls[0].url)
  assert.equal(url.origin, 'https://api.helius.xyz')
  assert.equal(url.pathname, `/v1/wallet/${WALLET}/balances`)
  assert.equal(url.searchParams.get('limit'), '100')
  assert.equal(url.searchParams.get('showZeroBalance'), 'false')
  assert.equal(url.searchParams.get('showNative'), 'true')
  assert.equal(url.searchParams.has('api-key'), false)
  assert.equal(calls[0].init.headers['x-api-key'], 'helius-test-key')
  assert.equal(new URL(calls[1].url).pathname, `/v1/wallet/${WALLET}/transfers`)
  assert.equal(calls[1].init.headers['x-api-key'], 'helius-test-key')
  assert.equal(usage.records.length, 2)
  assert.deepEqual(usage.records.map(record => [record.platform, record.action, record.ok]), [
    ['helius', 'wallet.balances', true],
    ['helius', 'wallet.transfers', true],
  ])
})

test('HeliusClient getSlot posts JSON-RPC with the API key in the query and records test usage', async () => {
  const usage = usageSpy()
  let seen
  const client = new HeliusClient({
    getApiKey: async () => 'helius-test-key', usage,
    fetchImpl: async (url, init) => {
      seen = { url, init }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 123456 }), { status: 200 })
    },
  })
  assert.equal(await client.getSlot({ action: 'test.getSlot' }), 123456)
  const url = new URL(seen.url)
  assert.equal(url.origin, 'https://mainnet.helius-rpc.com')
  assert.equal(url.searchParams.get('api-key'), 'helius-test-key')
  assert.equal(seen.init.method, 'POST')
  assert.equal(JSON.parse(seen.init.body).method, 'getSlot')
  assert.equal(usage.records[0].action, 'test.getSlot')
  assert.equal(usage.records[0].platform, 'helius')
})

test('HeliusClient maps auth and RPC errors and does not call the network without a key', async () => {
  const usage = usageSpy()
  const client = new HeliusClient({
    getApiKey: async () => 'bad-key', usage,
    fetchImpl: async () => new Response('invalid key', { status: 401 }),
  })
  await assert.rejects(() => client.walletBalances(WALLET), error => error.code === 'HELIUS_AUTH')
  assert.equal(usage.records.at(-1).ok, false)
  assert.equal(usage.records.at(-1).platform, 'helius')

  let calls = 0
  const missing = new HeliusClient({ getApiKey: async () => '', fetchImpl: async () => { calls += 1 } })
  await assert.rejects(() => missing.walletTransfers(WALLET), error => error.code === 'HELIUS_KEY_MISSING')
  assert.equal(calls, 0)

  const rpc = new HeliusClient({
    getApiKey: async () => 'key', usage,
    fetchImpl: async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'boom' } }), { status: 200 }),
  })
  await assert.rejects(() => rpc.getSlot(), error => error.code === 'HELIUS_RPC_ERROR')
})

test('HeliusClient reuses a short-lived Wallet API cache and fresh=true bypasses it', async () => {
  const usage = usageSpy()
  let calls = 0
  const client = new HeliusClient({
    getApiKey: async () => 'key', usage, now: () => 1_700_000_000_000, minIntervalMs: 0,
    fetchImpl: async () => {
      calls += 1
      return new Response(JSON.stringify({ balances: [{ mint: 'm', symbol: 'TOK', balance: 1 }], pagination: { page: 1, hasMore: false } }), { status: 200 })
    },
  })
  const first = await client.walletBalances(WALLET)
  const second = await client.walletBalances(WALLET)
  assert.equal(first.balances.length, 1)
  assert.equal(second.balances.length, 1)
  assert.equal(calls, 1)
  assert.equal(usage.records.length, 1)
  assert.equal(usage.cacheHits, 1)
  await client.walletBalances(WALLET, { fresh: true })
  assert.equal(calls, 2)
  assert.equal(usage.records.length, 2)
})

test('HeliusClient follows transfer cursors up to pages and records each page request', async () => {
  const usage = usageSpy()
  const seen = []
  const client = new HeliusClient({
    getApiKey: async () => 'key', usage, now: () => 1_700_000_000_000,
    fetchImpl: async (url) => {
      const parsed = new URL(String(url))
      seen.push(parsed)
      if (parsed.searchParams.get('cursor') === 'page-2') {
        return new Response(JSON.stringify({ data: [{ signature: 'sig-2' }], pagination: { hasMore: false, nextCursor: null } }), { status: 200 })
      }
      return new Response(JSON.stringify({ data: [{ signature: 'sig-1' }], pagination: { hasMore: true, nextCursor: 'page-2' } }), { status: 200 })
    },
  })
  const page = await client.walletTransfers(WALLET, { pages: 2 })
  assert.equal(page.data.length, 2)
  assert.equal(page.pagesFetched, 2)
  assert.equal(page.pagination.hasMore, false)
  assert.equal(seen.length, 2)
  assert.equal(seen[0].searchParams.has('cursor'), false)
  assert.equal(seen[1].searchParams.get('cursor'), 'page-2')
  assert.equal(usage.records.length, 2)
  await client.walletTransfers(WALLET, { pages: 3, fresh: true })
  assert.equal(seen.length, 4)
})
