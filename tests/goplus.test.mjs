import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  GoPlusClient, TokenSecurityCache, normalizeTokenSecurity, securitySignals,
  normalizeSolanaTokenSecurity, solanaSecuritySignals,
} from '../lib/goplus.js'

const TOKEN = `0x${'c'.repeat(40)}`
const SOL_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'

function usageSpy() {
  return { records: [], async record(entry) { this.records.push(entry) } }
}

test('normalizeTokenSecurity maps GoPlus flags and tax fractions without inventing a score', () => {
  const summary = normalizeTokenSecurity({
    token_symbol: 'MIM', token_name: 'Magic Internet Money',
    is_open_source: '1', is_proxy: '0', is_mintable: '1', is_honeypot: '0',
    is_blacklisted: '0', owner_change_balance: '1', hidden_owner: '1',
    can_take_back_ownership: '0', selfdestruct: '0', external_call: '0',
    is_whitelisted: '0', is_anti_whale: '0', trust_list: '1',
    buy_tax: '0.05', sell_tax: '0.15', transfer_tax: '',
    holder_count: '56288', lp_holder_count: '12',
    owner_address: TOKEN, creator_address: 'not-an-address',
  }, 1_700_000_000_000)
  assert.equal(summary.available, true)
  assert.equal(summary.symbol, 'MIM')
  assert.equal(summary.isOpenSource, true)
  assert.equal(summary.isHoneypot, false)
  assert.equal(summary.isMintable, true)
  assert.equal(summary.ownerChangeBalance, true)
  assert.equal(summary.hiddenOwner, true)
  assert.equal(summary.trustList, true)
  assert.equal(summary.buyTaxPercent, 5)
  assert.equal(summary.sellTaxPercent, 15)
  assert.equal(summary.transferTaxPercent, null)
  assert.equal(summary.holderCount, 56288)
  assert.equal(summary.lpHolderCount, 12)
  assert.equal(summary.ownerAddress, TOKEN)
  assert.equal(summary.creatorAddress, null)
  assert.ok(summary.signals.some(text => text.includes('隐藏 owner')))
  assert.ok(summary.signals.some(text => text.includes('可修改持币者余额')))
  assert.ok(summary.signals.some(text => text.includes('卖出税约 15%')))
  assert.equal(summary.signals.some(text => text.includes('蜜罐检测为是')), false)
  assert.equal(summary.riskScore, undefined)
  assert.equal(normalizeTokenSecurity(null, 1), null)
})

test('securitySignals only reports strong factual signals and treats missing data as unknown', () => {
  assert.deepEqual(securitySignals({}), [])
  const signals = securitySignals({
    isHoneypot: true, honeypotWithSameCreator: true, isOpenSource: false,
    isMintable: true, isBlacklisted: true, canTakeBackOwnership: true,
    ownerChangeBalance: true, hiddenOwner: true, selfdestruct: true,
    cannotBuy: true, transferPausable: true, isAirdropScam: true,
    buyTaxPercent: 1, sellTaxPercent: 10, transferTaxPercent: 50,
  })
  assert.ok(signals.some(text => text.includes('蜜罐检测为是')))
  assert.ok(signals.some(text => text.includes('同一创建者')))
  assert.ok(signals.some(text => text.includes('未开源')))
  assert.ok(signals.some(text => text.includes('可收回所有权')))
  assert.ok(signals.some(text => text.includes('可自毁')))
  assert.ok(signals.some(text => text.includes('无法买入')))
  assert.ok(signals.some(text => text.includes('转账可被暂停')))
  assert.ok(signals.some(text => text.includes('空投诈骗')))
  assert.ok(signals.some(text => text.includes('卖出税约 10%')))
  assert.ok(signals.some(text => text.includes('转账税约 50%')))
  assert.equal(signals.some(text => text.includes('买入税')), false)
  assert.equal(signals.some(text => text.includes('isMintable')), false)
})

test('GoPlusClient queries one contract per request, lower-cases it and records usage', async () => {
  const usage = usageSpy()
  let seen
  const fetchImpl = async (url, init) => {
    seen = { url, init }
    return new Response(JSON.stringify({
      code: 1, message: 'OK',
      result: { [TOKEN]: { token_symbol: 'TOK', is_honeypot: '0' } },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const client = new GoPlusClient({ fetchImpl, usage, minIntervalMs: 0 })
  const raw = await client.tokenSecurity(42161, `0x${TOKEN.slice(2).toUpperCase()}`, {})
  assert.equal(raw.token_symbol, 'TOK')
  const url = new URL(seen.url)
  assert.equal(url.origin, 'https://api.gopluslabs.io')
  assert.equal(url.pathname, '/api/v1/token_security/42161')
  assert.equal(url.searchParams.get('contract_addresses'), TOKEN)
  assert.equal(url.searchParams.has('apikey'), false)
  assert.equal(seen.init.method, 'GET')
  assert.equal(usage.records.length, 1)
  assert.equal(usage.records[0].platform, 'goplus')
  assert.equal(usage.records[0].action, 'token_security')
  assert.equal(usage.records[0].chainId, 42161)
  assert.equal(usage.records[0].ok, true)
})

test('GoPlusClient returns null when no record exists and maps rate-limit errors safely', async () => {
  const usage = usageSpy()
  let status = 200
  const client = new GoPlusClient({
    usage, minIntervalMs: 0,
    fetchImpl: async () => new Response(status === 200
      ? JSON.stringify({ code: 1, message: 'OK', result: {} })
      : 'rate limited', { status }),
  })
  assert.equal(await client.tokenSecurity(1, TOKEN, {}), null)

  status = 429
  await assert.rejects(() => client.tokenSecurity(1, TOKEN, {}), error => {
    assert.equal(error.code, 'GOPLUS_RATE_LIMIT')
    return true
  })
  assert.equal(usage.records.at(-1).ok, false)
  assert.equal(usage.records.at(-1).platform, 'goplus')

  status = 500
  await assert.rejects(() => client.tokenSecurity(1, TOKEN, {}), error => {
    assert.equal(error.code, 'GOPLUS_UNAVAILABLE')
    return true
  })
  assert.equal(usage.records.at(-1).ok, false)
})

test('TokenSecurityCache returns cached entries for six hours, expires them and persists across instances', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-goplus-'))
  const file = path.join(dir, 'token-security-cache.json')
  try {
    let now = 1_700_000_000_000
    const cache = new TokenSecurityCache(file, { now: () => now })
    const summary = normalizeTokenSecurity({ token_symbol: 'TOK', is_honeypot: '0' }, now)
    await cache.set(1, TOKEN.toUpperCase(), summary)
    assert.equal(cache.size(), 1)
    const hit = cache.get(1, TOKEN)
    assert.equal(hit.security.symbol, 'TOK')
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1)
    const reloaded = new TokenSecurityCache(file, { now: () => now })
    assert.equal(reloaded.get(1, TOKEN).security.symbol, 'TOK')
    now += 6 * 60 * 60 * 1000
    assert.equal(cache.get(1, TOKEN), null)
    assert.equal(cache.size(), 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('normalizeSolanaTokenSecurity maps mint/freeze/metadata controls without assigning a score', () => {
  const summary = normalizeSolanaTokenSecurity({
    trusted_token: 0,
    metadata: { symbol: 'TEST', name: 'Test Token' },
    mintable: { status: '1', authority: [{ address: 'MintAuth111', malicious_address: 0 }] },
    freezable: { status: '0', authority: [] },
    closable: { status: '0', authority: [] },
    metadata_mutable: { status: '1', metadata_upgrade_authority: [{ address: 'MetaAuth111', malicious_address: 1 }] },
    non_transferable: '0',
    transfer_fee_upgradable: { status: '0' },
    transfer_hook: [],
    balance_mutable_authority: { status: '0' },
    holder_count: '1234',
    total_supply: '999999.5',
  }, 1_700_000_000_000)
  assert.equal(summary.chain, 'solana')
  assert.equal(summary.symbol, 'TEST')
  assert.equal(summary.isMintable, true)
  assert.equal(summary.isFreezable, false)
  assert.equal(summary.metadataMutable, true)
  assert.equal(summary.trustedToken, false)
  assert.equal(summary.holderCount, 1234)
  assert.equal(summary.mintAuthority[0].address, 'MintAuth111')
  assert.equal(summary.metadataUpgradeAuthority[0].malicious, true)
  assert.ok(summary.signals.some(text => text.includes('mintable')))
  assert.ok(summary.signals.some(text => text.includes('metadataMutable')))
  assert.equal(summary.riskScore, undefined)
  assert.deepEqual(solanaSecuritySignals(null), [])
})

test('GoPlusClient uses Solana and Tron specific token-security endpoints and preserves Base58 case', async () => {
  const usage = usageSpy()
  const calls = []
  const client = new GoPlusClient({
    usage, minIntervalMs: 0,
    fetchImpl: async (url) => {
      calls.push(String(url))
      const parsed = new URL(String(url))
      if (parsed.pathname === '/api/v1/solana/token_security') {
        return new Response(JSON.stringify({ code: 1, message: 'ok', result: { [SOL_MINT]: { metadata: { symbol: 'USDC' } } } }), { status: 200 })
      }
      return new Response(JSON.stringify({ code: 1, message: 'OK', result: { [TRON_USDT]: { token_symbol: 'USDT' } } }), { status: 200 })
    },
  })
  const solana = await client.tokenSecurity('solana', SOL_MINT)
  assert.equal(solana.metadata.symbol, 'USDC')
  const tron = await client.tokenSecurity('tron', TRON_USDT)
  assert.equal(tron.token_symbol, 'USDT')
  assert.equal(new URL(calls[0]).pathname, '/api/v1/solana/token_security')
  assert.equal(new URL(calls[0]).searchParams.get('contract_addresses'), SOL_MINT)
  assert.equal(new URL(calls[1]).pathname, '/api/v1/token_security/tron')
  assert.equal(new URL(calls[1]).searchParams.get('contract_addresses'), TRON_USDT)
  assert.equal(usage.records.length, 2)
  assert.equal(usage.records[0].platform, 'goplus')
})

test('TokenSecurityCache preserves case for string chains such as Solana and Tron', async () => {
  const cache = new TokenSecurityCache(null, { now: () => 1_700_000_000_000 })
  await cache.set('solana', 'AbCd', { available: true, symbol: 'A' })
  assert.equal(cache.get('solana', 'AbCd').security.symbol, 'A')
  assert.equal(cache.get('solana', 'abcd'), null)
  await cache.set('tron', 'TAbCd', { available: true, symbol: 'T' })
  assert.equal(cache.get('tron', 'TAbCd').security.symbol, 'T')
  assert.equal(cache.get('tron', 'tabcd'), null)
})
