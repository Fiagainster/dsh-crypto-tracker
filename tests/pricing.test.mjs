import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PriceClient, coinIdForAsset, usdAmount, NATIVE_ASSET_PLACEHOLDER,
  solanaCoinId, tronCoinId, SOLANA_PRICE_ID, TRON_PRICE_ID,
} from '../lib/pricing.js'

function usageSpy() {
  return { records: [], async record(entry) { this.records.push(entry) } }
}

test('coin identifiers map native and ERC-20 assets to chain slugs and lower-case addresses', () => {
  assert.equal(coinIdForAsset(1, { kind: 'native', contract: null }), `ethereum:${NATIVE_ASSET_PLACEHOLDER}`)
  assert.equal(coinIdForAsset(42161, { kind: 'erc20', contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' }), 'arbitrum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48')
  assert.equal(coinIdForAsset(999999999, { kind: 'native' }), null)
  assert.equal(coinIdForAsset(1, { kind: 'erc20', contract: null }), null)
  assert.equal(coinIdForAsset(1, null), null)
})

test('usdAmount converts base units at a price and refuses invalid prices', () => {
  assert.equal(usdAmount('1500000', 6, 1.5), 2.25)
  assert.equal(usdAmount('-2000000000000000000', 18, 2000), -4000)
  assert.equal(usdAmount('1', 0, 0), null)
  assert.equal(usdAmount('1', 0, Number.NaN), null)
  assert.equal(usdAmount('not-a-number', 18, 1), null)
})

test('PriceClient queries historical prices without an API key, batches 60 coin IDs and records usage', async () => {
  const usage = usageSpy()
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify({
      coins: {
        'ethereum:0x0000000000000000000000000000000000000000': { price: 1567.06, symbol: 'ETH', timestamp: 1700000000, confidence: 0.999, decimals: 18 },
        'bad:0x1': { price: 0 },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const client = new PriceClient({ fetchImpl, usage, now: () => 1_700_000_000_000, minIntervalMs: 0 })
  const ids = Array.from({ length: 61 }, (_, index) => `ethereum:0x${String(index).padStart(40, '0')}`)
  ids[0] = 'ethereum:0x0000000000000000000000000000000000000000'
  const prices = await client.historical(ids, 1700000000)
  assert.equal(calls.length, 2)
  assert.match(calls[0].url, /^https:\/\/coins\.llama\.fi\/prices\/historical\/1700000000\/ethereum:/)
  assert.equal(calls[0].url.includes('apikey'), false)
  assert.equal(calls[0].init.method, 'GET')
  const firstUrl = new URL(calls[0].url)
  const firstGroup = firstUrl.pathname.split('/').pop().split(',')
  assert.equal(firstGroup.length, 60)
  assert.equal(firstUrl.searchParams.get('searchWidth'), '1h')
  assert.equal(firstUrl.searchParams.has('apikey'), false)
  assert.equal(new URL(calls[1].url).pathname.split('/').pop().split(',').length, 1)
  assert.equal(prices['ethereum:0x0000000000000000000000000000000000000000'].price, 1567.06)
  assert.equal(prices['ethereum:0x0000000000000000000000000000000000000000'].confidence, 0.999)
  assert.equal(prices['bad:0x1'], undefined)
  assert.equal(usage.records.length, 2)
  assert.ok(usage.records.every(record => record.platform === 'defillama' && record.action === 'prices.historical' && record.ok === true))
})

test('PriceClient returns no prices for an empty list without a request and reports HTTP failures', async () => {
  const usage = usageSpy()
  let calls = 0
  const client = new PriceClient({
    usage,
    minIntervalMs: 0,
    fetchImpl: async () => {
      calls += 1
      return new Response('upstream down', { status: 502 })
    },
  })
  assert.deepEqual(await client.historical([], 1700000000), {})
  assert.equal(calls, 0)
  await assert.rejects(() => client.historical(['ethereum:0x0000000000000000000000000000000000000000'], 1700000000), /HTTP 502/)
  assert.equal(usage.records.at(-1).ok, false)
  assert.equal(usage.records.at(-1).platform, 'defillama')
})

test('Solana and Tron asset helpers map native assets and contract identifiers', () => {
  assert.equal(solanaCoinId(null), SOLANA_PRICE_ID)
  assert.equal(solanaCoinId('So11111111111111111111111111111111111111111'), SOLANA_PRICE_ID)
  assert.equal(solanaCoinId('So11111111111111111111111111111111111111112'), SOLANA_PRICE_ID)
  assert.equal(solanaCoinId('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), 'solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
  assert.equal(tronCoinId(null), TRON_PRICE_ID)
  assert.equal(tronCoinId('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'), 'tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')
})

test('PriceClient.current queries the current endpoint, batches and records prices.current usage', async () => {
  const usage = usageSpy()
  const urls = []
  const client = new PriceClient({
    usage, minIntervalMs: 0,
    fetchImpl: async (url) => {
      urls.push(url)
      return new Response(JSON.stringify({ coins: { 'coingecko:tron': { price: 0.28, symbol: 'TRX', timestamp: 1700000000, confidence: 0.99 } } }), { status: 200 })
    },
  })
  const prices = await client.current(['coingecko:tron', 'coingecko:tron'])
  assert.equal(urls.length, 1)
  const url = new URL(urls[0])
  assert.equal(url.pathname, '/prices/current/coingecko:tron')
  assert.equal(url.searchParams.get('searchWidth'), '1h')
  assert.equal(prices['coingecko:tron'].price, 0.28)
  assert.equal(usage.records[0].action, 'prices.current')
  assert.equal(usage.records[0].platform, 'defillama')
})
