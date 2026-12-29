import test from 'node:test'
import assert from 'node:assert/strict'
import { TrackerApp, LabelCache, compactUsageSnapshot } from '../lib/service.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const A = `0x${'a'.repeat(40)}`
const B = `0x${'b'.repeat(40)}`
const TOKEN = `0x${'c'.repeat(40)}`
const DAY = 24 * 60 * 60 * 1000

function memoryCache(now = 1_700_000_000_000) {
  const values = new Map()
  return {
    values,
    size: () => values.size,
    get(chainId, address) {
      const value = values.get(`${chainId}:${address.toLowerCase()}`)
      if (!value || now - value.cachedAt >= DAY) return null
      return value
    },
    async set(chainId, address, label) {
      values.set(`${chainId}:${address.toLowerCase()}`, { cachedAt: now, label: structuredClone(label) })
    },
  }
}

function harness(overrides = {}) {
  const settings = {
    defaultChainId: 1,
    platforms: { etherscan: true, metasleuth: true, helius: true, trongrid: true },
    updates: [],
    get() { return { defaultChainId: this.defaultChainId, platforms: { ...this.platforms } } },
    async update(patch) {
      this.updates.push(patch)
      if (patch.defaultChainId !== undefined) this.defaultChainId = patch.defaultChainId
      if (patch.platforms) this.platforms = { ...this.platforms, ...patch.platforms }
      return this.get()
    },
  }
  let metaQuota = null
  const usage = {
    records: [],
    cacheHits: 0,
    async record(entry) {
      this.records.push(entry)
      if (entry.platform === 'metasleuth' && entry.quota) metaQuota = { ...entry.quota, resetAt: entry.quota.resetAt ?? 1798588800, used: entry.quota.used ?? 1, remaining: entry.quota.remaining ?? 9, limit: entry.quota.limit ?? 10 }
    },
    async recordCacheHit() { this.cacheHits += 1 },
    async reset() { this.records = []; this.cacheHits = 0; metaQuota = null },
    snapshot() {
      return {
        quota: {
          metasleuth: metaQuota,
          etherscan: { limit: 100000, calls: this.records.filter(entry => entry.platform === 'etherscan').length, estimatedRemaining: 100000 },
        },
      }
    },
  }
  const chain = { id: 1, name: 'Ethereum Mainnet', network: 'mainnet', tier: 'free', free: true, paid: false, explorer: 'https://etherscan.io', symbol: 'ETH' }
  const chains = {
    async get() {
      return { chains: [chain, { ...chain, id: 8453, name: 'Base Mainnet', paid: true, free: false, tier: 'paid', symbol: 'ETH', explorer: 'https://basescan.org' }], source: 'live', fetchedAt: 1 }
    },
  }
  const labelCache = memoryCache()
  let labelCalls = 0
  let batchCalls = 0
  const etherscan = {
    async chainIdBalance() { return '1000000000000000000' },
    async txlist() {
      return [
        { hash: '0xaa', blockNumber: '10', timeStamp: '1000', from: A, to: B, value: '100000000000000000', isError: '0', txreceipt_status: '1', functionName: '', nonce: '1' },
        { hash: '0xbb', blockNumber: '9', timeStamp: '900', from: B, to: A, value: '50000000000000000', isError: '0', txreceipt_status: '1', functionName: '', nonce: '2' },
      ]
    },
    async tokentx() {
      return [{ hash: '0xcc', blockNumber: '11', timeStamp: '1100', from: A, to: B, value: '2000000', contractAddress: TOKEN, tokenSymbol: 'USDC', tokenName: 'USD Coin', tokenDecimal: '6' }]
    },
    async internalTxlist() {
      return [{ hash: '0xdd', blockNumber: '12', timeStamp: '1200', from: B, to: A, value: '250000000000000000', isError: '0' }]
    },
    async getTransactionByHash() {
      return { hash: '0x' + '1'.repeat(64), blockNumber: '0x10', from: A, to: B, value: '0xde0b6b3a7640000', nonce: '0x1', type: '0x2', input: '0xa9059cbb' + '00'.repeat(32) }
    },
    async getTransactionReceipt() {
      return { status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', blockNumber: '0x10', logs: [], contractAddress: null }
    },
    async getBlockByNumber() { return { timestamp: '0x65f00000' } },
  }
  const metasleuth = {
    async labels(chainId, address) {
      labelCalls += 1
      return { address, chain_id: chainId, name_tag: 'Vitalik Buterin', main_entity: 'Vitalik Buterin' }
    },
    async batchLabels(chainId, addresses) {
      batchCalls += 1
      return addresses.map(address => ({ address, chain_id: chainId, name_tag: 'Batch Label' }))
    },
    async chainList() { return [{ chain_id: 1, chain_name: 'ETHEREUM' }] },
  }
  const helius = {
    async walletBalances() { return { balances: [], pagination: { page: 1, hasMore: false } } },
    async walletTransfers() { return { data: [], pagination: { hasMore: false } } },
    async getSlot() { return 1 },
  }
  const trongrid = {
    async account() { return { account: null, meta: null } },
    async trc20Balances() { return { items: [], meta: null } },
    async trc20Info() { return [] },
    async trc20Transfers() { return { items: [], meta: null } },
    async nativeTransfers() { return { items: [], meta: null } },
  }
  const mempool = {
    async address() { return { address: A, chain_stats: {}, mempool_stats: {} } },
    async transactions() { return [] },
    async utxos() { return [] },
  }
  const crosschain = {
    async lifiStatus() { return { status: 'NOT_FOUND' } },
    async layerZeroMessages() { return [] },
  }
  const callbackState = { get labelCalls() { return labelCalls }, get batchCalls() { return batchCalls } }
  const app = new TrackerApp({
    settings,
    usage,
    chains,
    labelCache,
    getCredential: async () => 'credential',
    etherscan,
    metasleuth,
    pricing: overrides.pricing ?? { historical: async () => ({}), current: async () => ({}) },
    goplus: overrides.goplus ?? { tokenSecurity: async () => null },
    helius: overrides.helius ?? helius,
    trongrid: overrides.trongrid ?? trongrid,
    mempool: overrides.mempool ?? mempool,
    crosschain: overrides.crosschain ?? crosschain,
    now: () => 1_700_000_000_000,
    ...overrides,
  })
  return { app, settings, usage, labelCache, etherscan, metasleuth, callbackState }
}

test('wallet overview returns facts, optional label, links and cached label on repeat without another MetaSleuth call', async () => {
  const { app, usage, callbackState } = harness()
  const first = await app.walletOverview({ address: A, limit: 1, includeLabels: true })
  assert.equal(first.ok, true)
  assert.equal(first.platform, 'etherscan')
  assert.equal(first.nativeBalance.formatted, '1')
  assert.equal(first.latestTransactions.length, 1)
  assert.equal(first.latestTransactions[0].direction, 'out')
  assert.equal(first.recentTokenTransfers.length, 1)
  assert.equal(first.recentTokenTransfers[0].token.symbol, 'USDC')
  assert.equal(first.label.label, 'Vitalik Buterin')
  assert.equal(first.label.cached, false)
  assert.match(first.links.etherscan, /etherscan\.io\/address\//)
  assert.equal(first.links.metasleuth, `https://metasleuth.io/result/ethereum/${A}`)
  assert.equal(callbackState.labelCalls, 1)

  const second = await app.walletOverview({ address: A, limit: 1, includeLabels: true })
  assert.equal(second.label.cached, true)
  assert.equal(callbackState.labelCalls, 1)
  assert.equal(usage.cacheHits, 1)
})

test('wallet overview keeps balance and available history when one Etherscan list fails, and adds a paid-chain warning', async () => {
  const { app, etherscan } = harness()
  etherscan.txlist = async () => { throw new Error('rate limited') }
  const result = await app.walletOverview({ address: A, chainId: 8453 })
  assert.equal(result.ok, true)
  assert.equal(result.nativeBalance.formatted, '1')
  assert.equal(result.latestTransactions.length, 0)
  assert.equal(result.recentTokenTransfers.length, 1)
  assert.ok(result.warnings.some(text => text.includes('普通交易查询失败')))
  assert.ok(result.warnings.some(text => text.includes('付费计划')))
})

test('lookupLabels batches only uncached addresses and marks cache status', async () => {
  const { app, usage, callbackState, labelCache } = harness()
  await labelCache.set(1, A, { chainId: 1, address: A, found: true, label: 'Cached Label' })
  const C = `0x${'d'.repeat(40)}`
  const result = await app.lookupLabels({ chainId: 1, addresses: [A, B, C] })
  assert.equal(result.ok, true)
  assert.equal(result.labels.length, 3)
  assert.equal(result.labels[0].cached, true)
  assert.equal(result.labels[0].label, 'Cached Label')
  assert.equal(result.labels[1].cached, false)
  assert.equal(result.labels[1].label, 'Batch Label')
  assert.equal(result.labels[2].label, 'Batch Label')
  assert.equal(callbackState.batchCalls, 1)
  assert.equal(callbackState.labelCalls, 0)
  assert.equal(usage.cacheHits, 1)
  await assert.rejects(() => app.lookupLabels({ addresses: [] }), /addresses/)
  await assert.rejects(() => app.lookupLabels({ addresses: [A, B, A, B, A, B] }), /最多查询 5 个/)
})

test('explainTransaction combines the transaction, receipt and block timestamp', async () => {
  const { app, usage } = harness()
  const hash = '0x' + '1'.repeat(64)
  const result = await app.explainTransaction({ txHash: hash })
  assert.equal(result.ok, true)
  assert.equal(result.transaction.status, 'success')
  assert.equal(result.transaction.value.formatted, '1')
  assert.equal(result.transaction.fee.formatted, '0.000021')
  assert.equal(result.transaction.fee.scope, 'execution-only')
  assert.equal(result.transaction.input.knownSelectorLabel, 'transfer(address,uint256)')
  assert.equal(result.transaction.timestamp, 0x65f00000)
  assert.equal(result.pending, false)
  assert.equal(result.abiDecoding, undefined)
  assert.match(result.links.etherscan, /\/tx\//)
  assert.equal(usage.records.length, 0)
})

test('a failed receipt lookup is reported as unknown rather than as a pending transaction', async () => {
  const { app, etherscan } = harness()
  etherscan.getTransactionReceipt = async () => {
    const error = new Error('rate limited')
    error.code = 'ETHERSCAN_RATE_LIMIT'
    throw error
  }
  const result = await app.explainTransaction({ txHash: '0x' + '1'.repeat(64) })
  assert.equal(result.pending, null)
  assert.equal(result.receiptState, 'failed')
  assert.equal(result.transaction.status, 'unknown')
  assert.equal(result.transaction.fee, null)
  assert.ok(result.warnings.some(text => text.includes('交易回执查询失败')))
})

test('explainTransaction attaches Blockscout ABI decoding when available and honors decode flags', async () => {
  const { app, settings } = harness()
  settings.platforms.blockscout = true
  let transactionCalls = 0
  let logCalls = 0
  app.blockscout = {
    async transaction() {
      transactionCalls += 1
      return {
        decoded_input: {
          method_call: 'transfer(address,uint256)',
          method_id: '0xa9059cbb',
          parameters: [
            { name: 'to', type: 'address', value: '0xabc' },
            { name: 'value', type: 'uint256', value: '1000000' },
          ],
        },
      }
    },
    async transactionLogs() {
      logCalls += 1
      return {
        pagesFetched: 1,
        hasMore: true,
        items: [{
          index: 0,
          address: { hash: '0xtoken' },
          decoded: {
            method_call: 'Transfer(address,address,uint256)',
            method_id: '0xddf252ad',
            parameters: [
              { name: 'from', type: 'address', indexed: true, value: '0xfrom' },
              { name: 'to', type: 'address', indexed: true, value: '0xto' },
              { name: 'value', type: 'uint256', indexed: false, value: '1000000' },
            ],
          },
        }],
      }
    },
  }
  const hash = '0x' + '1'.repeat(64)
  const result = await app.explainTransaction({ txHash: hash, decodeLogLimit: 1 })
  assert.equal(result.abiDecoding.source, 'blockscout')
  assert.equal(result.abiDecoding.input.methodCall, 'transfer(address,uint256)')
  assert.equal(result.abiDecoding.logs.fetched, 1)
  assert.equal(result.abiDecoding.logs.hasMore, true)
  assert.equal(result.abiDecoding.logs.items[0].event, 'Transfer(address,address,uint256)')
  assert.equal(result.transaction.status, 'success')

  const skipped = await app.explainTransaction({ txHash: hash, decode: false })
  assert.equal(skipped.abiDecoding, undefined)
  assert.equal(transactionCalls, 1)
  assert.equal(logCalls, 1)

  settings.platforms.blockscout = false
  const forced = await app.explainTransaction({ txHash: hash, decode: true })
  assert.equal(forced.ok, true)
  assert.equal(forced.abiDecoding, undefined)
  assert.ok(forced.warnings.some(text => text.includes('ABI/日志解码失败')))
})

test('platform switches gate tool operations', async () => {
  const { app, settings } = harness()
  settings.platforms.etherscan = false
  await assert.rejects(() => app.walletOverview({ address: A }), error => error.code === 'PLATFORM_DISABLED')
  await assert.rejects(() => app.explainTransaction({ txHash: '0x' + '1'.repeat(64) }), error => error.code === 'PLATFORM_DISABLED')
  settings.platforms.etherscan = true
  settings.platforms.metasleuth = false
  await assert.rejects(() => app.lookupLabels({ addresses: [A] }), error => error.code === 'PLATFORM_DISABLED')
})

test('MetaSleuth connection test verifies key/signing, caches its test label and avoids repeat point usage', async () => {
  const { app, callbackState } = harness()
  const first = await app.testPlatform('metasleuth')
  assert.equal(first.ok, true)
  assert.equal(first.details.testLabel.cached, false)
  assert.match(first.message, /消耗 1 点/)
  assert.equal(callbackState.labelCalls, 1)
  const second = await app.testPlatform('metasleuth')
  assert.equal(second.ok, true)
  assert.equal(callbackState.labelCalls, 1)
  assert.match(second.message, /本地缓存/)
})

test('Etherscan connection test reports success or a classified failure without throwing', async () => {
  const { app, etherscan } = harness()
  const ok = await app.testPlatform('etherscan')
  assert.equal(ok.ok, true)
  assert.match(ok.message, /连接成功/)
  etherscan.chainIdBalance = async () => { const error = new Error('bad key'); error.code = 'ETHERSCAN_INVALID_KEY'; throw error }
  const failed = await app.testPlatform('etherscan')
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'ETHERSCAN_INVALID_KEY')
})

test('LabelCache persists labels and expires them after the TTL', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-label-cache-'))
  try {
    const file = path.join(dir, 'labels.json')
    const now = 1_000_000
    const cache = new LabelCache(file, { now: () => now, ttlMs: 1000 })
    await cache.set(1, A, { label: 'Example' })
    const loaded = new LabelCache(file, { now: () => now + 999, ttlMs: 1000 })
    assert.equal(loaded.get(1, A).label.label, 'Example')
    const expired = new LabelCache(file, { now: () => now + 1000, ttlMs: 1000 })
    assert.equal(expired.get(1, A), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('token flows auto-select Blockscout pagination and expose coverage, address context and counters', async () => {
  const { app, settings } = harness()
  settings.platforms.blockscout = true
  app.blockscout = {
    async transactions() {
      return {
        items: [{ hash: '0xaa', block_number: '10', timestamp: '2024-10-16T17:09:18Z', status: 'ok', from: { hash: A }, to: { hash: B }, value: '100000000000000000', fee: { value: '1' } }],
        pagesFetched: 1, hasMore: true,
      }
    },
    async tokenTransfers() {
      return {
        items: [
          { transaction_hash: '0xcc', block_number: '11', timestamp: '2024-10-16T18:00:00Z', token_type: 'ERC-20', from: { hash: B }, to: { hash: A }, token: { address_hash: TOKEN, symbol: 'USDC', name: 'USD Coin', decimals: '6' }, total: { value: '2000000', decimals: '6' } },
          { transaction_hash: '0xdd', block_number: '12', timestamp: '2024-10-16T18:01:00Z', token_type: 'ERC-721', from: { hash: B }, to: { hash: A }, token: { address_hash: TOKEN, symbol: 'NFT', name: 'Some NFT', decimals: '0' }, total: { value: '1', decimals: '0' } },
        ],
        pagesFetched: 1, hasMore: false,
      }
    },
    async internalTransactions() { return { items: [], pagesFetched: 1, hasMore: false } },
    async address() {
      return { hash: A, name: 'Example', ens_domain_name: 'example.eth', is_contract: false, is_verified: false, is_scam: false, reputation: 'ok', metadata: { tags: [{ name: 'Tag A' }] } }
    },
    async counters() { return { transactionsCount: 100, tokenTransfersCount: 200, gasUsageCount: 0 } },
  }
  const result = await app.analyzeTokenFlows({ address: A, limit: 5, pages: 2, source: 'auto' })
  assert.equal(result.platform, 'blockscout')
  assert.equal(result.addressInfo.name, 'Example')
  assert.equal(result.addressInfo.tags[0], 'Tag A')
  assert.equal('publicTags' in result.addressInfo, false)
  assert.equal(result.coverage.pagesFetched.transactions, 1)
  assert.equal(result.coverage.pagesFetched.tokenTransfers, 1)
  assert.equal(result.partial, undefined)
  assert.equal(result.coverage.partial, undefined)
  assert.deepEqual(result.coverage.streamStatus, { transactions: 'ok', tokenTransfers: 'ok', internalTransactions: 'ok' })
  assert.equal(result.coverage.hasMore.transactions, true)
  assert.equal(result.coverage.totals.transactions, 100)
  assert.equal(result.coverage.totals.tokenTransfers, 200)
  assert.match(result.coverage.window, /Blockscout 游标分页/)
  assert.equal(result.coverage.excludedNonErc20TokenTransfers, 1)
  assert.equal(result.scanned.tokenTransfers, 1)
  const native = result.assets.find(item => item.key === 'native')
  assert.equal(native.outflow.formatted, '0.1')
  const usdc = result.assets.find(item => item.asset.symbol === 'USDC')
  assert.equal(usdc.inflow.formatted, '2')

  const explicit = await app.analyzeTokenFlows({ address: A, limit: 5, source: 'etherscan' })
  assert.equal(explicit.platform, 'etherscan')
  assert.equal(explicit.fallbackFrom, undefined)
})

test('Blockscout partial flow failures mark the failed stream instead of reporting no more data', async () => {
  const { app, settings } = harness()
  settings.platforms.blockscout = true
  app.blockscout = {
    async transactions() { return { items: [], pagesFetched: 2, hasMore: true } },
    async tokenTransfers() { return { items: [], pagesFetched: 2, hasMore: false } },
    async internalTransactions() { throw new Error('internal unavailable') },
    async address() { return { hash: A, is_contract: false } },
    async counters() { return { transactionsCount: 10, tokenTransfersCount: 20, gasUsageCount: 0 } },
  }
  const result = await app.analyzeTokenFlows({
    address: A, limit: 5, source: 'blockscout', pages: 2, includeUsd: false, includeSecurity: false,
  })
  assert.equal(result.ok, true)
  assert.equal(result.partial, true)
  assert.equal(result.scanned.internalTransactions, null)
  assert.equal(result.scanned.normalTransactions, 0)
  assert.equal(result.scanned.tokenTransfers, 0)
  assert.equal(result.coverage.partial, true)
  assert.deepEqual(result.coverage.failedStreams, ['internalTransactions'])
  assert.deepEqual(result.coverage.streamStatus, { transactions: 'ok', tokenTransfers: 'ok', internalTransactions: 'failed' })
  assert.equal(result.coverage.internalListFetched, null)
  assert.equal(result.coverage.pagesFetched.internalTransactions, null)
  assert.equal(result.coverage.hasMore.internalTransactions, null)
  assert.equal(result.coverage.pagesFetched.transactions, 2)
  assert.equal(result.coverage.hasMore.transactions, true)
  assert.ok(result.warnings.some(text => text.includes('Blockscout 内部交易查询失败')))
})

test('Etherscan partial flow failures mark the failed stream and fetched count as unknown', async () => {
  const { app } = harness()
  app.etherscan.internalTxlist = async () => { throw new Error('internal unavailable') }
  const result = await app.analyzeTokenFlows({
    address: A, limit: 5, source: 'etherscan', includeUsd: false, includeSecurity: false,
  })
  assert.equal(result.ok, true)
  assert.equal(result.partial, true)
  assert.equal(result.scanned.internalTransactions, null)
  assert.equal(result.coverage.partial, true)
  assert.deepEqual(result.coverage.failedStreams, ['internalTransactions'])
  assert.equal(result.coverage.streamStatus.internalTransactions, 'failed')
  assert.equal(result.coverage.internalListFetched, null)
  assert.ok(result.warnings.some(text => text.includes('内部交易查询失败')))
})

test('auto flow analysis falls back to Etherscan with a warning when Blockscout fails', async () => {
  const { app, settings } = harness()
  settings.platforms.blockscout = true
  const fail = async () => { throw new Error('blockscout unavailable') }
  app.blockscout = { transactions: fail, tokenTransfers: fail, internalTransactions: fail, address: fail, counters: fail }
  const result = await app.analyzeTokenFlows({ address: A, limit: 5, source: 'auto' })
  assert.equal(result.platform, 'etherscan')
  assert.equal(result.fallbackFrom, 'blockscout')
  assert.ok(result.warnings.some(text => text.includes('已回退 Etherscan')))
})

test('token flows enrich assets with DefiLlama USD values, rank by USD turnover and cap with assetsLimit', async () => {
  const calls = []
  const pricing = {
    async historical(ids, timestamp) {
      calls.push({ ids, timestamp })
      return {
        'ethereum:0x0000000000000000000000000000000000000000': { price: 2000, symbol: 'ETH', timestamp, confidence: 0.99 },
        [`ethereum:${TOKEN}`]: { price: 1, symbol: 'USDC', timestamp, confidence: 0.99 },
      }
    },
  }
  const { app } = harness({ pricing })
  const result = await app.analyzeTokenFlows({ address: A, limit: 5, assetsLimit: 1 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].timestamp, 1200)
  assert.deepEqual(calls[0].ids.sort(), [
    'ethereum:0x0000000000000000000000000000000000000000',
    `ethereum:${TOKEN}`,
  ].sort())
  assert.equal(result.assetsTotal, 2)
  assert.equal(result.assetsReturned, 1)
  assert.equal(result.assetsTruncated, true)
  assert.equal(result.assetsLimit, 1)
  assert.equal(result.valuation.enabled, true)
  assert.equal(result.valuation.source, 'defillama')
  assert.equal(result.valuation.priceTimestamp, 1200)
  assert.equal(result.valuation.assetsPriced, 2)
  assert.equal(result.valuation.assetsUnpriced, 0)
  const native = result.assets[0]
  assert.equal(native.key, 'native')
  assert.equal(native.price.usd, 2000)
  assert.equal(native.price.source, 'defillama')
  assert.equal(native.usd.inflow, 600)
  assert.equal(native.usd.outflow, 200)
  assert.equal(native.usd.net, 400)
})

test('token flows can skip USD pricing and keep all assets up to the default limit', async () => {
  let called = 0
  const { app } = harness({ pricing: { historical: async () => { called += 1; return {} } } })
  const result = await app.analyzeTokenFlows({ address: A, limit: 5, includeUsd: false })
  assert.equal(called, 0)
  assert.deepEqual(result.valuation, { enabled: false })
  assert.equal(result.assetsTotal, 2)
  assert.equal(result.assetsReturned, 2)
  assert.equal(result.assetsTruncated, false)
  assert.equal(result.assets[0].key, 'native')
  assert.equal(result.assets[0].price, undefined)
})

test('a DefiLlama failure adds a warning without blocking flow analysis', async () => {
  const { app } = harness({ pricing: { historical: async () => { throw new Error('pricing offline') } } })
  const result = await app.analyzeTokenFlows({ address: A, limit: 5 })
  assert.equal(result.ok, true)
  assert.equal(result.platform, 'etherscan')
  assert.ok(result.warnings.some(text => text.includes('DefiLlama 价格查询失败')))
  assert.equal(result.valuation.assetsPriced, 0)
  assert.equal(result.assetsTotal, 2)
  assert.equal(result.assets.length, 2)
  assert.equal(result.assets[0].price, undefined)
})

test('token flows screen returned ERC-20 assets with GoPlus, cache results and skip native', async () => {
  let goplusCalls = 0
  const goplus = {
    async tokenSecurity(chainId, address) {
      goplusCalls += 1
      assert.equal(chainId, 1)
      assert.equal(address.toLowerCase(), TOKEN)
      return {
        token_symbol: 'USDC', token_name: 'USD Coin', is_open_source: '1',
        is_honeypot: '0', hidden_owner: '1', owner_change_balance: '0',
        sell_tax: '0.5', buy_tax: '0', holder_count: '100',
      }
    },
  }
  const { app, usage } = harness({ goplus })
  const first = await app.analyzeTokenFlows({ address: A, limit: 5 })
  const usdc = first.assets.find(item => item.key === `erc20:${TOKEN}`)
  assert.equal(usdc.security.available, true)
  assert.equal(usdc.security.source, 'goplus')
  assert.equal(usdc.security.cached, false)
  assert.equal(usdc.security.isOpenSource, true)
  assert.equal(usdc.security.sellTaxPercent, 50)
  assert.ok(usdc.security.signals.some(text => text.includes('隐藏 owner')))
  assert.ok(usdc.security.signals.some(text => text.includes('卖出税约 50%')))
  assert.equal(first.securityCoverage.enabled, true)
  assert.equal(first.securityCoverage.eligible, 1)
  assert.equal(first.securityCoverage.requested, 1)
  assert.equal(first.securityCoverage.available, 1)
  assert.equal(first.securityCoverage.fromCache, 0)
  const native = first.assets.find(item => item.key === 'native')
  assert.equal(native.security, undefined)
  assert.equal(goplusCalls, 1)

  const second = await app.analyzeTokenFlows({ address: A, limit: 5 })
  assert.equal(goplusCalls, 1)
  const cachedUsdc = second.assets.find(item => item.key === `erc20:${TOKEN}`)
  assert.equal(cachedUsdc.security.cached, true)
  assert.equal(second.securityCoverage.fromCache, 1)
  assert.equal(usage.cacheHits, 1)
})

test('includeSecurity=false skips GoPlus and a GoPlus failure does not block flow analysis', async () => {
  let calls = 0
  const { app } = harness()
  const skipped = await app.analyzeTokenFlows({ address: A, limit: 5, includeSecurity: false })
  assert.deepEqual(skipped.securityCoverage, { enabled: false })
  assert.equal(skipped.assets.find(item => item.key === `erc20:${TOKEN}`).security, undefined)

  app.goplus = { async tokenSecurity() { calls += 1; throw new Error('goplus offline') } }
  const failed = await app.analyzeTokenFlows({ address: A, limit: 5 })
  assert.equal(calls, 1)
  assert.equal(failed.ok, true)
  assert.equal(failed.securityCoverage.failed, 1)
  assert.equal(failed.securityCoverage.available, 0)
  assert.ok(failed.warnings.some(text => text.includes('GoPlus 代币安全查询失败')))
})

test('Solana wallet overview values balances with DefiLlama and filters Helius transfers', async () => {
  const SOL_WALLET = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY'
  const SOL_MINT = 'So11111111111111111111111111111111111111112'
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const helius = {
    async walletTransfers() {
      return {
        data: [
          { signature: 'sig-in', timestamp: 1700000100, direction: 'in', counterparty: 'cp-in', mint: USDC_MINT, symbol: 'USDC', amount: 100, amountRaw: '100000000', decimals: 6 },
          { signature: 'sig-out', timestamp: 1700000200, direction: 'out', counterparty: 'cp-out', mint: SOL_MINT, symbol: 'SOL', amount: 1, amountRaw: '1000000000', decimals: 9 },
        ],
        pagination: { hasMore: true, nextCursor: 'cursor-1' },
      }
    },
    async walletBalances() {
      return {
        balances: [
          { mint: SOL_MINT, symbol: 'SOL', name: 'Solana', balance: 2, decimals: 9, usdValue: 300, tokenProgram: 'spl-token' },
          { mint: USDC_MINT, symbol: 'USDC', name: 'USD Coin', balance: 100, decimals: 6, usdValue: 99.9, tokenProgram: 'spl-token' },
        ],
        pagination: { page: 1, hasMore: true },
      }
    },
  }
  let pricingIds = null
  const pricing = {
    historical: async () => ({}),
    async current(ids) {
      pricingIds = ids
      return {
        'coingecko:solana': { price: 150, symbol: 'SOL', timestamp: 1700000000, confidence: 0.99 },
        [`solana:${USDC_MINT}`]: { price: 1, symbol: 'USDC', timestamp: 1700000000, confidence: 0.99 },
      }
    },
  }
  const { app, usage } = harness({ helius, pricing })
  const result = await app.solanaWalletOverview({ address: SOL_WALLET, limit: 1, direction: 'out', balancesLimit: 1 })
  assert.equal(result.platform, 'helius')
  assert.equal(result.network, 'solana')
  assert.equal(result.transfers.length, 1)
  assert.equal(result.transfers[0].signature, 'sig-out')
  assert.equal(result.transfersFetched, 2)
  assert.equal(result.transfersMatched, 1)
  assert.equal(result.transfersReturned, 1)
  assert.equal(result.transfersTruncated, false)
  assert.equal(result.transfersAvailable, true)
  assert.equal(result.filters.asset, undefined)
  assert.equal(result.coverage.hasMore, true)
  assert.equal(result.coverage.pagesRequested, 1)
  assert.equal(result.coverage.pagesFetched, 1)
  assert.equal(result.balances.length, 1)
  assert.equal(result.balances[0].asset.kind, 'native')
  assert.equal(result.balances[0].usdValue, 300)
  assert.equal(result.balances[0].providerUsdValue, 300)
  assert.equal(result.balancesPage.fetched, 2)
  assert.equal(result.balancesPage.returned, 1)
  assert.equal(result.balancesPage.truncated, true)
  assert.equal(result.balancesPage.hasMore, true)
  assert.match(result.balancesPage.note, /showNative=true/)
  assert.equal(result.valuation.assetsPriced, 1)
  assert.deepEqual(pricingIds, ['coingecko:solana'])
  assert.equal(usage.records.length, 0)

  let balanceCalls = 0
  app.helius = {
    walletTransfers: helius.walletTransfers,
    async walletBalances() { balanceCalls += 1; return helius.walletBalances() },
  }
  app.pricing = { historical: async () => ({}), current: async () => { throw new Error('pricing should be skipped') } }
  const noBalances = await app.solanaWalletOverview({ address: SOL_WALLET, includeBalances: false })
  assert.equal(balanceCalls, 0)
  assert.equal(noBalances.balances, null)
  assert.equal(noBalances.valuation, null)
  assert.equal(noBalances.includeBalances, false)
})

test('Tron wallet overview prices TRX/TRC-20 balances and only returns confirmed Transfer history', async () => {
  const TRON_WALLET = 'TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPFh'
  const TRON_OTHER = 'TQguVRm3tDmZG7AeZ47Mk6qi6GTF1ZDqkZ'
  const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
  const USDC = 'TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8'
  let transferCalls = 0
  const trongrid = {
    async account() { return { account: { balance: 3500000 }, meta: {} } },
    async trc20Balances() {
      return {
        items: [{ contract: USDT, raw: '5000000' }, { contract: USDC, raw: '2500000' }],
        meta: { fingerprint: 'balances-next' },
      }
    },
    async trc20Info() {
      return [
        { contract_address: USDT, decimals: '6', symbol: 'USDT', name: 'Tether USD' },
        { contract_address: USDC, decimals: '6', symbol: 'USDC', name: 'USD Coin' },
      ]
    },
    async trc20Transfers() {
      transferCalls += 1
      return {
        items: [
          { block_timestamp: 1700000000000, from: TRON_OTHER, to: TRON_WALLET, type: 'Transfer', value: '1000000', transaction_id: 'tx-in', token_info: { address: USDT, decimals: 6, name: 'Tether USD', symbol: 'USDT' } },
          { block_timestamp: 1700000001000, from: TRON_OTHER, to: TRON_WALLET, type: 'Approval', value: '1', transaction_id: 'tx-approval', token_info: { address: USDT, decimals: 6, name: 'Tether USD', symbol: 'USDT' } },
        ],
        meta: { fingerprint: 'transfers-next' },
      }
    },
    async nativeTransfers() { return { items: [], meta: null, pagesFetched: 0 } },
  }
  const pricing = {
    historical: async () => ({}),
    async current() {
      return {
        [`tron:${USDT}`]: { price: 1, symbol: 'USDT', timestamp: 1700000000, confidence: 0.999 },
        [`tron:${USDC}`]: { price: 1, symbol: 'USDC', timestamp: 1700000000, confidence: 0.99 },
        'coingecko:tron': { price: 0.28, symbol: 'TRX', timestamp: 1700000000, confidence: 0.99 },
      }
    },
  }
  const { app } = harness({ trongrid, pricing })
  const result = await app.tronWalletOverview({ address: TRON_WALLET, limit: 5, direction: 'in' })
  assert.equal(result.platform, 'trongrid')
  assert.equal(result.network, 'tron')
  assert.equal(result.transfers.length, 1)
  assert.equal(result.filters.asset, undefined)
  assert.equal(result.transfers[0].hash, 'tx-in')
  assert.equal(result.transfers[0].asset.symbol, 'USDT')
  assert.equal(result.transfers[0].amount.formatted, '1')
  assert.equal(result.transfersFetched, 2)
  assert.equal(result.transfersAvailable, true)
  assert.equal(result.coverage.approvalsSkipped, 1)
  assert.equal(result.coverage.hasMore, true)
  assert.equal(result.coverage.pagesRequested, 1)
  assert.equal(result.coverage.pagesFetched, 1)
  assert.equal(result.trx.balance.formatted, '3.5')
  assert.equal(result.trx.usdValue, 0.98)
  assert.equal(result.trx.price.usd, 0.28)
  assert.equal(result.balances.length, 2)
  assert.equal(result.balances[0].asset.symbol, 'USDT')
  assert.equal(result.balances[0].balance.formatted, '5')
  assert.equal(result.balances[0].usdValue, 5)
  assert.equal(result.balances[1].asset.symbol, 'USDC')
  assert.equal(result.balances[1].usdValue, 2.5)
  assert.equal(result.valuation.assetsPriced, 3)
  assert.equal(result.valuation.assetsUnpriced, 0)
  const withoutUsd = await app.tronWalletOverview({ address: TRON_WALLET, includeUsd: false })
  assert.deepEqual(withoutUsd.valuation, { enabled: false })
  assert.equal(withoutUsd.trx.usdValue, undefined)
  assert.equal(result.balancesPage.fetched, 2)
  assert.equal(result.balancesPage.hasMore, true)
  assert.equal(result.securityCoverage.enabled, true)
  assert.equal(result.securityCoverage.chain, 'tron')
  assert.equal(result.securityCoverage.requested, 2)
  assert.equal(result.securityCoverage.noData, 2)

  app.trongrid = {
    trc20Transfers: trongrid.trc20Transfers,
    nativeTransfers: trongrid.nativeTransfers,
    async account() { throw new Error('account should be skipped') },
    async trc20Balances() { throw new Error('balances should be skipped') },
    async trc20Info() { throw new Error('metadata should be skipped') },
  }
  app.pricing = { historical: async () => ({}), current: async () => { throw new Error('pricing should be skipped') } }
  const noBalances = await app.tronWalletOverview({ address: TRON_WALLET, includeBalances: false, asset: 'USDT' })
  assert.equal(noBalances.trx, null)
  assert.equal(noBalances.balances, null)
  assert.equal(noBalances.valuation, null)
  assert.equal(noBalances.includeBalances, false)
  assert.equal(transferCalls, 3)
  assert.equal(noBalances.transfers.length, 1)
})

test('Tron wallet overview returns native TRX transfers separately and can skip them', async () => {
  const TRON_WALLET = 'TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPFh'
  const TRON_OTHER = 'TQguVRm3tDmZG7AeZ47Mk6qi6GTF1ZDqkZ'
  const WALLET_HEX = '41608f8da72479edc7dd921e4c30bb7e7cddbe722e'
  const OTHER_HEX = '41a1749d3046533425557e8e0a3b1bca43b94a299a'
  const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
  let nativeCalls = 0
  const { app } = harness()
  app.trongrid = {
    async trc20Transfers() {
      return {
        pagesFetched: 1,
        meta: { fingerprint: 'trc20-next' },
        items: [{
          block_timestamp: 1700000002000, from: TRON_OTHER, to: TRON_WALLET, type: 'Transfer', value: '1000000',
          transaction_id: 'trc20-in', token_info: { address: USDT, decimals: 6, name: 'Tether USD', symbol: 'USDT' },
        }],
      }
    },
    async nativeTransfers() {
      nativeCalls += 1
      return {
        pagesFetched: 1,
        meta: { fingerprint: 'native-next' },
        items: [
          {
            txID: 'trx-in', block_timestamp: 1700000000000, ret: [{ contractRet: 'SUCCESS' }],
            raw_data: { contract: [{ type: 'TransferContract', parameter: { value: { owner_address: OTHER_HEX, to_address: WALLET_HEX, amount: 2500000 } } }] },
          },
          {
            txID: 'trx-contract', block_timestamp: 1700000001000, ret: [{ contractRet: 'SUCCESS' }],
            raw_data: { contract: [{ type: 'TriggerSmartContract', parameter: { value: {} } }] },
          },
        ],
      }
    },
    async account() { throw new Error('account should be skipped') },
    async trc20Balances() { throw new Error('balances should be skipped') },
    async trc20Info() { throw new Error('metadata should be skipped') },
  }
  const result = await app.tronWalletOverview({
    address: TRON_WALLET, limit: 5, includeBalances: false, includeUsd: false, includeSecurity: false,
  })
  assert.equal(result.transfers.length, 1)
  assert.equal(result.transfers[0].asset.symbol, 'USDT')
  assert.equal(result.nativeTransfers.length, 1)
  assert.equal(result.nativeTransfers[0].asset.symbol, 'TRX')
  assert.equal(result.nativeTransfers[0].direction, 'in')
  assert.equal(result.nativeTransfers[0].amount.formatted, '2.5')
  assert.equal(result.nativeTransfersFetched, 2)
  assert.equal(result.nativeTransfersParsed, 1)
  assert.equal(result.nativeTransfersMatched, 1)
  assert.equal(result.nativeTransfersReturned, 1)
  assert.equal(result.nativeTransfersAvailable, true)
  assert.equal(result.coverage.nativePagesRequested, 1)
  assert.equal(result.coverage.nativePagesFetched, 1)
  assert.equal(result.coverage.nativeHasMore, true)
  assert.equal(result.coverage.nativeTransactionsSkipped, 1)

  const nativeOnly = await app.tronWalletOverview({
    address: TRON_WALLET, limit: 5, includeBalances: false, includeUsd: false, includeSecurity: false, asset: 'TRX',
  })
  assert.equal(nativeOnly.transfers.length, 0)
  assert.equal(nativeOnly.nativeTransfers.length, 1)

  const withoutNative = await app.tronWalletOverview({
    address: TRON_WALLET, limit: 5, includeBalances: false, includeUsd: false, includeSecurity: false, includeNativeTransfers: false,
  })
  assert.equal(nativeCalls, 2)
  assert.equal(withoutNative.nativeTransfers, undefined)
  assert.equal(withoutNative.coverage.nativePagesFetched, undefined)
  assert.equal(withoutNative.transfers.length, 1)
})

test('address router detects EVM, Solana and Tron formats and delegates to the matching tool', async () => {
  const SOL_WALLET = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY'
  const TRON_WALLET = 'TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPFh'
  const { app } = harness()

  const evm = await app.routeAddress({ address: A, limit: 3 })
  assert.equal(evm.routedBy, 'crypto_track_address')
  assert.equal(evm.routedFamily, 'evm')
  assert.equal(evm.network, 'evm')
  assert.equal(evm.platform, 'etherscan')

  const solana = await app.routeAddress({ address: SOL_WALLET, limit: 1, includeBalances: false })
  assert.equal(solana.routedFamily, 'solana')
  assert.equal(solana.platform, 'helius')
  assert.equal(solana.balances, null)

  const tron = await app.routeAddress({ address: TRON_WALLET, limit: 1, includeBalances: false })
  assert.equal(tron.routedFamily, 'tron')
  assert.equal(tron.platform, 'trongrid')
  assert.equal(tron.balances, null)

  await assert.rejects(() => app.routeAddress({ address: 'not-an-address' }), error => error.code === 'INVALID_ADDRESS')
  await assert.rejects(
    () => app.routeAddress({ address: A, network: 'solana' }),
    error => error.code === 'INVALID_ADDRESS' && error.message.includes('不匹配'),
  )
  const forced = await app.routeAddress({ address: SOL_WALLET, network: 'solana', includeBalances: false })
  assert.equal(forced.routedFamily, 'solana')

  const bitcoin = await app.routeAddress({ address: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', limit: 1 })
  assert.equal(bitcoin.routedFamily, 'bitcoin')
  assert.equal(bitcoin.platform, 'mempool')
})

test('Solana balance screening uses the GoPlus solana endpoint shape and reuses the shared security cache', async () => {
  const SOL_WALLET = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY'
  const SOL_MINT = 'So11111111111111111111111111111111111111111'
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  let securityCalls = 0
  const goplus = {
    async tokenSecurity(chainId, address) {
      securityCalls += 1
      assert.equal(chainId, 'solana')
      assert.equal(address, USDC_MINT)
      return {
        trusted_token: 0,
        metadata: { symbol: 'USDC', name: 'USD Coin' },
        mintable: { status: '1', authority: [{ address: 'MintAuth111', malicious_address: 0 }] },
        freezable: { status: '0', authority: [] },
        closable: { status: '0', authority: [] },
        metadata_mutable: { status: '1', metadata_upgrade_authority: [] },
        non_transferable: '0',
        transfer_fee_upgradable: { status: '0' },
        transfer_hook: [],
        balance_mutable_authority: { status: '0' },
        holder_count: '100',
        total_supply: '1000',
      }
    },
  }
  const helius = {
    async walletTransfers() { return { data: [], pagination: { hasMore: false } } },
    async walletBalances() {
      return {
        balances: [
          { mint: SOL_MINT, symbol: 'SOL', name: 'Solana', balance: 2, decimals: 9 },
          { mint: USDC_MINT, symbol: 'USDC', name: 'USD Coin', balance: 100, decimals: 6 },
        ],
        pagination: { page: 1, hasMore: false },
      }
    },
  }
  const { app, usage } = harness({ helius, goplus })
  const first = await app.solanaWalletOverview({
    address: SOL_WALLET, includeBalances: true, includeUsd: false, balancesLimit: 10, securityLimit: 5,
  })
  const usdc = first.balances.find(item => item.asset.symbol === 'USDC')
  assert.deepEqual(first.valuation, { enabled: false })
  assert.equal(usdc.security.available, true)
  assert.equal(usdc.security.chain, 'solana')
  assert.equal(usdc.security.isMintable, true)
  assert.equal(usdc.security.metadataMutable, true)
  assert.ok(usdc.security.signals.some(text => text.includes('mintable')))
  assert.equal(first.securityCoverage.enabled, true)
  assert.equal(first.securityCoverage.chain, 'solana')
  assert.equal(first.securityCoverage.eligible, 1)
  assert.equal(first.securityCoverage.requested, 1)
  assert.equal(first.securityCoverage.available, 1)
  assert.equal(first.securityCoverage.fromCache, 0)
  assert.equal(first.balances.find(item => item.asset.kind === 'native').security, undefined)
  assert.equal(securityCalls, 1)

  const second = await app.solanaWalletOverview({
    address: SOL_WALLET, includeBalances: true, includeUsd: false, balancesLimit: 10, securityLimit: 5,
  })
  assert.equal(securityCalls, 1)
  assert.equal(second.balances.find(item => item.asset.symbol === 'USDC').security.cached, true)
  assert.equal(second.securityCoverage.fromCache, 1)
  assert.equal(usage.cacheHits, 1)
})

test('Bitcoin overview computes UTXO net balances, optional UTXOs and current DefiLlama USD', async () => {
  const LEGACY = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
  const OTHER = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
  const mempool = {
    async address() {
      return {
        address: LEGACY,
        chain_stats: { funded_txo_sum: 200000, spent_txo_sum: 50000, tx_count: 2, funded_txo_count: 1, spent_txo_count: 1 },
        mempool_stats: { funded_txo_sum: 10000, spent_txo_sum: 0, tx_count: 1 },
      }
    },
    async transactions() {
      return [{
        txid: 'tx-1', fee: 1000, status: { confirmed: true, block_time: 1700000000, block_height: 800000 },
        vin: [{ prevout: { scriptpubkey_address: LEGACY, value: 150000 } }],
        vout: [
          { scriptpubkey_address: OTHER, value: 100000 },
          { scriptpubkey_address: LEGACY, value: 49000 },
        ],
      }]
    },
    async utxos() {
      return [
        { txid: 'tx-1', vout: 1, value: 49000, status: { confirmed: true, block_height: 800000, block_time: 1700000000 } },
        { txid: 'tx-2', vout: 0, value: 20000, status: { confirmed: false } },
      ]
    },
  }
  const pricing = {
    historical: async () => ({}),
    async current(ids) {
      assert.deepEqual(ids, ['coingecko:bitcoin'])
      return { 'coingecko:bitcoin': { price: 50000, symbol: 'BTC', timestamp: 1700000000, confidence: 0.99 } }
    },
  }
  const { app } = harness({ mempool, pricing })
  const result = await app.bitcoinWalletOverview({
    address: LEGACY, limit: 5, includeUtxos: true, utxoLimit: 1,
  })
  assert.equal(result.platform, 'mempool')
  assert.equal(result.network, 'bitcoin')
  assert.equal(result.balance.confirmedSats, '150000')
  assert.equal(result.balance.mempoolSats, '10000')
  assert.equal(result.balance.totalSats, '160000')
  assert.equal(result.balance.totalBtc, '0.0016')
  assert.equal(result.valuation.enabled, true)
  assert.equal(result.valuation.price.usd, 50000)
  assert.equal(result.valuation.usdValue, 80)
  assert.equal(result.transactions.length, 1)
  assert.equal(result.transactions[0].txid, 'tx-1')
  assert.equal(result.transactions[0].netSats, '-101000')
  assert.equal(result.transactions[0].direction, 'out')
  assert.equal(result.transactionsFetched, 1)
  assert.equal(result.transactionsParsed, 1)
  assert.equal(result.transactionsReturned, 1)
  assert.equal(result.utxos.length, 1)
  assert.equal(result.utxos[0].valueSats, '49000')
  assert.equal(result.utxosPage.total, 2)
  assert.equal(result.utxosPage.truncated, true)
  assert.equal(result.coverage.pageMayBeTruncated, false)
  assert.match(result.links.mempool, /mempool\.space\/address\//)
  assert.equal('feeNote' in result.transactions[0], false)

  const compact = await app.bitcoinWalletOverview({ address: LEGACY, limit: 5, includeUsd: false })
  assert.deepEqual(compact.valuation, { enabled: false })
  assert.equal(compact.utxos, undefined)
  assert.equal(compact.utxosPage, undefined)
  assert.equal('feeNote' in compact.transactions[0], false)
})

test('address labels route Solana/Tron/Bitcoin with negative MetaSleuth chain IDs and reject mixed chains', async () => {
  const SOL_WALLET = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY'
  const TRON_WALLET = 'TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPFh'
  const BITCOIN = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
  const { app, callbackState } = harness()

  const solana = await app.lookupLabels({ addresses: [SOL_WALLET] })
  assert.equal(solana.chainId, -3)
  assert.equal(solana.family, 'solana')
  assert.equal(solana.labels[0].chainId, -3)
  assert.equal(callbackState.labelCalls, 1)

  const tron = await app.lookupLabels({ addresses: [TRON_WALLET], network: 'tron' })
  assert.equal(tron.chainId, -2)
  assert.equal(tron.family, 'tron')

  const bitcoin = await app.lookupLabels({ addresses: [BITCOIN.toUpperCase()] })
  assert.equal(bitcoin.chainId, -1)
  assert.equal(bitcoin.family, 'bitcoin')
  assert.equal(bitcoin.labels[0].address, BITCOIN)

  await assert.rejects(
    () => app.lookupLabels({ addresses: [A, SOL_WALLET] }),
    error => error.code === 'INVALID_ARGUMENT' && error.message.includes('同一条链'),
  )
  await assert.rejects(
    () => app.lookupLabels({ addresses: [SOL_WALLET], chainId: -2 }),
    error => error.code === 'INVALID_ADDRESS',
  )
  await assert.rejects(
    () => app.lookupLabels({ addresses: [SOL_WALLET], network: 'evm' }),
    error => error.code === 'INVALID_ADDRESS',
  )
  await assert.rejects(
    () => app.lookupLabels({ addresses: [SOL_WALLET], chainId: -2, network: 'solana' }),
    /不匹配/,
  )
})

test('LabelCache preserves Base58 case for negative-chain labels', async () => {
  const cache = new LabelCache(null, { now: () => 1_700_000_000_000 })
  await cache.set(-3, 'AbCd', { chainId: -3, address: 'AbCd', label: 'Solana label' })
  assert.equal(cache.get(-3, 'AbCd').label.label, 'Solana label')
  assert.equal(cache.get(-3, 'abcd'), null)
  await cache.set(1, '0xABCD', { chainId: 1, label: 'EVM label' })
  assert.equal(cache.get(1, '0xabcd').label.label, 'EVM label')
})

test('cross-chain status combines LI.FI and LayerZero results and reports not-found without treating it as failure', async () => {
  const TX = `0x${'a'.repeat(64)}`
  const TX2 = `0x${'b'.repeat(64)}`
  const crosschain = {
    async lifiStatus() {
      return {
        status: 'DONE', substatus: 'COMPLETED', tool: 'mayan', transactionId: 'id-1',
        sending: { txHash: TX, chainId: 999, amount: '1000000', token: { symbol: 'USDT', decimals: 6 } },
        receiving: { txHash: TX2, chainId: 8453, amount: '999000', token: { symbol: 'USDC', decimals: 6 } },
        lifiExplorerLink: 'https://scan.li.fi/tx/x',
      }
    },
    async layerZeroMessages() {
      return [{
        provider: 'layerzero', guid: 'g1', status: 'DELIVERED',
        pathway: { srcEid: 30112, dstEid: 30332 },
        source: { status: 'SUCCEEDED', tx: { txHash: TX } },
        destination: { status: 'SUCCEEDED', tx: { txHash: TX2 } },
      }]
    },
  }
  const { app } = harness({ crosschain })
  const result = await app.crossChainStatus({ txHash: TX, fromChain: 999 })
  assert.equal(result.platform, 'crosschain')
  assert.equal(result.found, true)
  assert.equal(result.lifi.status, 'DONE')
  assert.equal(result.lifi.substatus, 'COMPLETED')
  assert.equal(result.lifi.tool, 'mayan')
  assert.equal(result.lifi.receiving.chainId, 8453)
  assert.equal(result.layerzero.found, true)
  assert.equal(result.layerzero.messagesTotal, 1)
  assert.equal(result.layerzero.messages[0].status, 'DELIVERED')
  assert.equal(result.links.layerzero, `https://layerzeroscan.com/tx/${TX}`)
  assert.deepEqual(result.coverage.sources, ['lifi', 'layerzero'])

  app.crosschain = {
    async lifiStatus() { return { status: 'NOT_FOUND' } },
    async layerZeroMessages() { return [] },
  }
  const notFound = await app.crossChainStatus({ txHash: TX })
  assert.equal(notFound.ok, true)
  assert.equal(notFound.found, false)
  assert.equal(notFound.lifi.found, false)
  assert.equal(notFound.layerzero.found, false)
  assert.deepEqual(notFound.lifi, { provider: 'lifi', found: false, status: 'NOT_FOUND' })
  assert.deepEqual(notFound.layerzero, { found: false })
  assert.equal(notFound.filters, undefined)
  assert.ok(notFound.coverage.note.length < 70)

  app.crosschain = {
    async lifiStatus() { throw new Error('lifi down') },
    async layerZeroMessages() { return [{ provider: 'layerzero', status: 'DELIVERED' }] },
  }
  const partial = await app.crossChainStatus({ txHash: TX })
  assert.equal(partial.found, true)
  assert.equal(partial.lifi.available, false)
  assert.equal(partial.layerzero.found, true)
  assert.ok(partial.warnings.some(text => text.includes('LI.FI 查询失败')))
  await assert.rejects(() => app.crossChainStatus({ txHash: 'not-a-hash' }), error => error.code === 'INVALID_TRANSACTION_HASH')
  await assert.rejects(
    () => app.crossChainStatus({ txHash: `0x${'0'.repeat(64)}` }),
    error => error.code === 'INVALID_TRANSACTION_HASH' && error.message.includes('全零'),
  )
})

test('compactUsageSnapshot removes empty platforms, action names and trend while keeping quota and recent calls', () => {
  const empty = { calls: 0, ok: 0, error: 0, points: 0, cacheHits: 0, durationMs: 0, actions: {} }
  const full = compactUsageSnapshot({
    version: 1,
    generatedAt: 123,
    today: {
      date: '2026-01-01', total: 2, ok: 1, error: 1, cacheHits: 1,
      byPlatform: {
        etherscan: { calls: 2, ok: 1, error: 1, points: 0, cacheHits: 1, durationMs: 20, actions: { 'wallet.txlist': 2 } },
        defillama: empty,
      },
    },
    month: {
      month: '2026-01', total: 3, ok: 2, error: 1, cacheHits: 0,
      byPlatform: {
        defillama: empty,
        metasleuth: { calls: 1, ok: 1, error: 0, points: 3, cacheHits: 0, durationMs: 9, actions: { labels: 1 } },
      },
    },
    trend: [{ date: '2026-01-01', total: 2 }],
    quota: { etherscan: { limit: 100000, calls: 2 } },
    recent: Array.from({ length: 8 }, (_, index) => ({ id: String(index) })),
    retentionDays: 90,
  })

  assert.equal(full.version, undefined)
  assert.equal(full.trend, undefined)
  assert.equal(full.retentionDays, undefined)
  assert.deepEqual(full.today.byPlatform, { etherscan: { calls: 2, ok: 1, error: 1, cacheHits: 1 } })
  assert.equal(full.today.byPlatform.etherscan.actions, undefined)
  assert.equal(full.today.byPlatform.etherscan.durationMs, undefined)
  assert.deepEqual(full.month.byPlatform, { metasleuth: { calls: 1, ok: 1, error: 0, points: 3 } })
  assert.equal(full.recent.length, 5)
  assert.deepEqual(full.quota, { etherscan: { limit: 100000, calls: 2 } })
})

test('usageReport returns compact capabilities without duplicated settings or static limits', async () => {
  const { app } = harness()
  app.usage.snapshot = () => ({
    generatedAt: 123,
    today: { date: '2026-01-01', total: 1, ok: 1, error: 0, cacheHits: 0, byPlatform: {} },
    month: { month: '2026-01', total: 1, ok: 1, error: 0, cacheHits: 0, byPlatform: {} },
    quota: { etherscan: { limit: 100000, calls: 1 } },
    recent: [],
  })
  const report = await app.usageReport()

  assert.equal(report.ok, true)
  assert.match(report.summary, /可用工具/)
  assert.equal(report.defaultChainId, 1)
  assert.equal(report.settings, undefined)
  assert.equal(report.limits, undefined)
  assert.equal(report.capabilities.providers.etherscan.ready, true)
  assert.equal(report.capabilities.keyless.defillama, true)
  assert.equal(report.capabilities.keyless.crosschain, true)
  assert.equal(report.capabilities.tools.crypto_track_wallet.note, undefined)
  assert.deepEqual(report.capabilities.tools.crypto_track_address.families, { evm: true, solana: true, tron: true, bitcoin: true })
  assert.equal(report.capabilities.tools.crypto_track_token_flows.preferredSource, 'blockscout')
  assert.equal(report.capabilities.tools.crypto_track_usage.note, undefined)
  assert.equal(report.usage.trend, undefined)
  assert.equal(report.usage.month.byPlatform, undefined)
  assert.equal(report.labelCache.ttlHours, 24)
  assert.equal(typeof report.labelCache.entries, 'number')
})

test('Etherscan page result interpolates the actual page number', async () => {
  const { app } = harness()
  const result = await app.listTransactions({ address: A, limit: 2, page: 2, direction: 'out' })
  assert.equal(result.pagination.page, 2)
  assert.match(result.coverage.note, /第 2 页结果/)
  assert.doesNotMatch(result.coverage.note, /第 page 页/)
})
