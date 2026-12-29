import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SettingsStore, defaultSettings } from '../lib/settings-store.js'
import { UsageStore, ETHERSCAN_DAILY_LIMIT } from '../lib/usage-store.js'
import { LabelCache } from '../lib/service.js'
import { ChainCatalog, normalizeChain, normalizeChainList } from '../lib/chain-catalog.js'

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-tracker-test-'))
}

test('settings store validates, persists and reloads non-secret settings', async () => {
  const dir = tempDir()
  try {
    const file = path.join(dir, 'settings.json')
    const store = SettingsStore.loadSync(file)
    assert.deepEqual(store.get(), defaultSettings())
    const next = await store.update({ defaultChainId: 42161, platforms: { metasleuth: false } })
    assert.equal(next.defaultChainId, 42161)
    assert.deepEqual(next.platforms, { etherscan: true, metasleuth: false, blockscout: true, helius: true, trongrid: true })
    await assert.rejects(() => store.update({ defaultChainId: 0 }), /正整数/)
    await assert.rejects(() => store.update({ platforms: { etherscan: 'yes' } }), /布尔值/)
    const reloaded = SettingsStore.loadSync(file)
    assert.deepEqual(reloaded.get(), next)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('usage store aggregates today/month, MetaSleuth points, cache hits and quota, then reloads', async () => {
  const dir = tempDir()
  try {
    const file = path.join(dir, 'usage.json')
    const now = new Date(2026, 11, 29, 12, 0, 0).getTime()
    const store = new UsageStore(file, { now: () => now })
    await store.record({ platform: 'etherscan', action: 'balance', chainId: 1, ok: true, durationMs: 30 })
    await store.record({ platform: 'etherscan', action: 'txlist', chainId: 1, ok: false, durationMs: 100, errorCode: 'ETHERSCAN_RATE_LIMIT' })
    await store.record({
      platform: 'metasleuth', action: 'labels', chainId: 1, ok: true, durationMs: 200, points: 1,
      quota: { limit: 10, used: 1, remaining: 9, resetAt: 1798588800, cost: 1 },
    })
    await store.recordCacheHit('metasleuth', 'labels')
    const snap = store.snapshot()
    assert.equal(snap.today.total, 3)
    assert.equal(snap.today.ok, 2)
    assert.equal(snap.today.error, 1)
    assert.equal(snap.today.cacheHits, 1)
    assert.equal(snap.today.byPlatform.etherscan.calls, 2)
    assert.equal(snap.today.byPlatform.etherscan.actions.balance, 1)
    assert.equal(snap.today.byPlatform.metasleuth.points, 1)
    assert.equal(snap.month.total, 3)
    assert.equal(snap.quota.etherscan.limit, ETHERSCAN_DAILY_LIMIT)
    assert.equal(snap.quota.etherscan.calls, 2)
    assert.equal(snap.quota.etherscan.estimatedRemaining, ETHERSCAN_DAILY_LIMIT - 2)
    assert.equal(snap.quota.metasleuth.limit, 10)
    assert.equal(snap.quota.metasleuth.remaining, 9)
    assert.equal(snap.recent.length, 3)
    assert.equal(snap.recent[0].platform, 'metasleuth')
    assert.equal(snap.trend.length, 7)

    const reloaded = new UsageStore(file, { now: () => now })
    assert.equal(reloaded.snapshot().today.total, 3)
    await reloaded.reset()
    assert.equal(reloaded.snapshot().today.total, 0)
    assert.equal(reloaded.snapshot().quota.metasleuth, null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('label cache returns cached labels for 24 hours and expires afterwards', async () => {
  const dir = tempDir()
  const file = path.join(dir, 'labels-cache.json')
  let now = 1_000_000
  const cache = new LabelCache(file, { now: () => now })
  await cache.set(1, '0xABCDEF', { found: true, label: 'Example' })
  assert.equal(cache.get(1, '0xabcdef').label.label, 'Example')
  now += 24 * 60 * 60 * 1000 - 1
  assert.equal(cache.get(1, '0xabcdef').label.label, 'Example')
  now += 1
  assert.equal(cache.get(1, '0xabcdef'), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('Etherscan chain list normalization marks Base paid, separates testnets and symbols', () => {
  const eth = normalizeChain({ chainid: '1', chainname: 'Ethereum Mainnet', blockexplorer: 'https://etherscan.io/', comment: 'Free-tier available' })
  assert.equal(eth.free, true)
  assert.equal(eth.paid, false)
  assert.equal(eth.network, 'mainnet')
  assert.equal(eth.symbol, 'ETH')
  const base = normalizeChain({ chainid: '8453', chainname: 'Base Mainnet', blockexplorer: 'https://basescan.org/', comment: 'Paid Plan required' })
  assert.equal(base.paid, true)
  assert.equal(base.free, false)
  const sepolia = normalizeChain({ chainid: '11155111', chainname: 'Sepolia Testnet', blockexplorer: 'https://sepolia.etherscan.io/', comment: 'Free-tier available' })
  assert.equal(sepolia.network, 'testnet')
  const all = normalizeChainList([
    { chainid: '8453', chainname: 'Base Mainnet', blockexplorer: 'https://basescan.org/', comment: 'Paid Plan required' },
    { chainid: '1', chainname: 'Ethereum Mainnet', blockexplorer: 'https://etherscan.io/', comment: 'Free-tier available' },
  ])
  assert.deepEqual(all.map(chain => chain.id), [1, 8453])
})

test('chain catalog prefers live data and falls back to cache or bundled free chains', async () => {
  const dir = tempDir()
  const file = path.join(dir, 'chains.json')
  try {
    let now = 1_000_000
    let fail = false
    const fetchImpl = async () => {
      if (fail) throw new Error('offline')
      return new Response(JSON.stringify({
        comments: 'List of API endpoints maintained by Etherscan EAAS.',
        totalcount: 1,
        result: [{ chainid: '1', chainname: 'Ethereum Mainnet', blockexplorer: 'https://etherscan.io/', comment: 'Free-tier available' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const catalog = new ChainCatalog(file, { fetchImpl, now: () => now })
    const live = await catalog.get()
    assert.equal(live.source, 'live')
    assert.equal(live.chains[0].id, 1)
    now += 25 * 60 * 60 * 1000
    fail = true
    const stale = await catalog.get()
    assert.equal(stale.source, 'stale')
    assert.equal(stale.chains[0].id, 1)
    assert.match(stale.warning, /本地缓存/)
    fs.rmSync(file, { force: true })
    const fresh = new ChainCatalog(file, { fetchImpl, now: () => now })
    const offline = await fresh.get({ force: true })
    assert.equal(offline.source, 'fallback')
    assert.ok(offline.chains.some(chain => chain.id === 1))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('usage store keeps Blockscout request counts and its last credits snapshot', async () => {
  const dir = tempDir()
  try {
    const store = new UsageStore(path.join(dir, 'usage.json'), { now: () => new Date(2026, 11, 29, 12, 0, 0).getTime() })
    await store.record({
      platform: 'blockscout', action: 'txlist', chainId: 1, ok: true, durationMs: 50,
      quota: { remaining: 99980, limit: 100000, rpsLimit: 5 },
    })
    const snap = store.snapshot()
    assert.equal(snap.today.byPlatform.blockscout.calls, 1)
    assert.equal(snap.quota.blockscout.remaining, 99980)
    assert.equal(snap.quota.blockscout.limit, 100000)
    assert.equal(snap.quota.blockscout.rpsLimit, 5)
    assert.equal(snap.recent[0].platform, 'blockscout')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
