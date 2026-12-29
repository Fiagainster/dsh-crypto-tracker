import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MempoolClient, isBitcoinAddress, normalizeBitcoinAddress, requireBitcoinAddress,
  normalizeBitcoinTransaction, filterBitcoinTransactions, normalizeBitcoinUtxo,
} from '../lib/bitcoin.js'

const LEGACY = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'
const BECH32 = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
const OTHER = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'

function usageSpy() {
  return {
    records: [], cacheHits: 0,
    async record(entry) { this.records.push(entry) },
    async recordCacheHit() { this.cacheHits += 1 },
  }
}

test('Bitcoin address validation accepts Base58Check and Bech32 and rejects malformed values', () => {
  assert.equal(isBitcoinAddress(LEGACY), true)
  assert.equal(isBitcoinAddress(P2SH), true)
  assert.equal(isBitcoinAddress(BECH32), true)
  assert.equal(isBitcoinAddress(BECH32.toUpperCase()), true)
  assert.equal(normalizeBitcoinAddress(BECH32.toUpperCase()), BECH32)
  assert.equal(isBitcoinAddress(BECH32.slice(0, -1) + 'q'), false)
  assert.equal(isBitcoinAddress('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb'), false)
  assert.equal(isBitcoinAddress('bc1Qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'), false)
  assert.equal(isBitcoinAddress('tb1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'), false)
  assert.equal(isBitcoinAddress('not-a-bitcoin-address'), false)
  assert.throws(() => requireBitcoinAddress('not-an-address'), error => error.code === 'INVALID_ADDRESS')
  assert.equal(requireBitcoinAddress(BECH32.toUpperCase()), BECH32)
})

test('normalizeBitcoinTransaction computes net UTXO change and preserves raw sats', () => {
  const tx = normalizeBitcoinTransaction({
    txid: 'tx-1', fee: 10000, status: { confirmed: true, block_time: 1700000000, block_height: 800000 },
    vin: [{ prevout: { scriptpubkey_address: LEGACY, value: 100000 } }],
    vout: [
      { scriptpubkey_address: OTHER, value: 60000 },
      { scriptpubkey_address: LEGACY, value: 30000 },
    ],
  }, LEGACY)
  assert.equal(tx.direction, 'out')
  assert.equal(tx.netSats, '-70000')
  assert.equal(tx.netBtc, '-0.0007')
  assert.equal(tx.receivedSats, '30000')
  assert.equal(tx.spentSats, '100000')
  assert.equal(tx.inputsFromAddress, 1)
  assert.equal(tx.outputsToAddress, 1)
  assert.equal(tx.counterparties.includes(OTHER), true)
  assert.equal(tx.feeSats, 10000)
  assert.equal(tx.blockHeight, 800000)
  assert.equal(tx.counterpartiesTruncated, undefined)
  const many = normalizeBitcoinTransaction({
    txid: 'tx-many', status: { confirmed: true, block_time: 1700000000, block_height: 800001 },
    vin: [{ prevout: { scriptpubkey_address: LEGACY, value: 1000000 } }],
    vout: Array.from({ length: 10 }, (_, index) => ({ scriptpubkey_address: `other-${index}`, value: 1000 })),
  }, LEGACY)
  assert.equal(many.counterpartyCount, 10)
  assert.equal(many.counterparties.length, 8)
  assert.equal(many.counterpartiesTruncated, true)
  assert.equal(many.counterpartiesOmitted, 2)
  const coinbase = normalizeBitcoinTransaction({
    txid: 'tx-2', fee: 0, status: { confirmed: true, block_time: 1 },
    vin: [{ is_coinbase: true }], vout: [{ scriptpubkey_address: LEGACY, value: 5000000000 }],
  }, LEGACY)
  assert.equal(coinbase.direction, 'in')
  assert.equal(coinbase.isCoinbase, true)
  assert.equal(coinbase.netSats, '5000000000')
})

test('filterBitcoinTransactions filters net direction and respects limit', () => {
  const rows = [
    { timestamp: 100, direction: 'in' },
    { timestamp: 300, direction: 'out' },
    { timestamp: 200, direction: 'in' },
    { timestamp: null, direction: 'neutral' },
  ]
  const incoming = filterBitcoinTransactions(rows, { direction: 'in', limit: 5 })
  assert.equal(incoming.matched, 2)
  assert.equal(incoming.filteredOut, 2)
  assert.equal(incoming.transactions[0].timestamp, 200)
  const limited = filterBitcoinTransactions(rows, { limit: 1 })
  assert.equal(limited.returned, 1)
  assert.equal(limited.truncated, true)
})

test('normalizeBitcoinUtxo formats sats and status', () => {
  const utxo = normalizeBitcoinUtxo({ txid: 'tx', vout: 1, value: 123456789, status: { confirmed: true, block_height: 10, block_time: 100 } })
  assert.equal(utxo.valueSats, '123456789')
  assert.equal(utxo.valueBtc, '1.23456789')
  assert.equal(utxo.confirmed, true)
  assert.equal(utxo.blockHeight, 10)
})

test('MempoolClient reads address, transactions and UTXOs, caches briefly and maps rate limits', async () => {
  const usage = usageSpy()
  let calls = 0
  const urls = []
  const client = new MempoolClient({
    usage, now: () => 1_700_000_000_000,
    fetchImpl: async (url) => {
      calls += 1
      urls.push(String(url))
      if (String(url).endsWith('/txs')) return new Response(JSON.stringify([{ txid: 'tx-1' }]), { status: 200 })
      if (String(url).endsWith('/utxo')) return new Response(JSON.stringify([{ txid: 'tx-1', vout: 0, value: 1000, status: { confirmed: true } }]), { status: 200 })
      return new Response(JSON.stringify({ address: LEGACY, chain_stats: {}, mempool_stats: {} }), { status: 200 })
    },
  })
  assert.equal(client.timeoutMs, 30000)
  const address = await client.address(LEGACY)
  assert.equal(address.address, LEGACY)
  const txs = await client.transactions(LEGACY)
  assert.equal(txs.length, 1)
  const utxos = await client.utxos(LEGACY)
  assert.equal(utxos.length, 1)
  assert.equal(calls, 3)
  assert.equal(urls[0], `https://mempool.space/api/address/${LEGACY}`)
  assert.equal(urls[1], `https://mempool.space/api/address/${LEGACY}/txs`)
  assert.equal(urls[2], `https://mempool.space/api/address/${LEGACY}/utxo`)
  await client.address(LEGACY)
  assert.equal(calls, 3)
  assert.equal(usage.cacheHits, 1)
  assert.equal(usage.records.length, 3)
  assert.ok(usage.records.every(record => record.platform === 'mempool' && record.ok === true))
  await client.address(LEGACY, { fresh: true })
  assert.equal(calls, 4)

  const limited = new MempoolClient({ usage, fetchImpl: async () => new Response('slow down', { status: 429 }) })
  await assert.rejects(() => limited.address(LEGACY), error => error.code === 'MEMPOOL_RATE_LIMIT')
})

test('MempoolClient reports timeouts separately from network failures', async () => {
  const usage = usageSpy()
  const client = new MempoolClient({
    usage,
    timeoutMs: 10,
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
    }),
  })
  await assert.rejects(
    () => client.address(LEGACY),
    error => error.code === 'MEMPOOL_TIMEOUT' && error.message.includes('超时'),
  )
  assert.equal(usage.records.at(-1).errorCode, 'MEMPOOL_TIMEOUT')

  const offline = new MempoolClient({ usage, fetchImpl: async () => { throw new Error('offline') } })
  await assert.rejects(
    () => offline.address(LEGACY),
    error => error.code === 'MEMPOOL_NETWORK' && error.message.includes('请求失败'),
  )
})
