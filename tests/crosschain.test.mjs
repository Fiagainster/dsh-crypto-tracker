import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CrossChainClient, normalizeLiFiStatus, normalizeLayerZeroMessage, normalizeLayerZeroMessages,
} from '../lib/crosschain.js'

const TX = `0x${'a'.repeat(64)}`
const TX2 = `0x${'b'.repeat(64)}`

function usageSpy() {
  return { records: [], async record(entry) { this.records.push(entry) } }
}

test('normalizeLiFiStatus keeps status, legs, quote and batch summaries without the full payload', () => {
  const status = normalizeLiFiStatus({
    transactionId: 'id-1', status: 'DONE', substatus: 'COMPLETED', tool: 'mayan',
    sending: { txHash: TX, chainId: 999, amount: '378108480', token: { symbol: 'USD₮0', decimals: 6, priceUSD: '1' }, amountUSD: '378.26' },
    receiving: { txHash: TX2, chainId: 8453, amount: '377639049', token: { symbol: 'USDC', decimals: 6 } },
    quote: { tool: 'mayan', estimate: { fromAmount: '378108480', toAmount: '377946589', toAmountMin: '376056856' }, createdAt: '2025-09-15T01:32:52.376Z' },
    lifiExplorerLink: 'https://scan.li.fi/tx/x',
    batchStatus: [{ index: 0, success: true, calls: [{ callIndex: 0, status: 'DONE', tool: 'mayan' }] }],
  })
  assert.equal(status.provider, 'lifi')
  assert.equal(status.found, true)
  assert.equal(status.status, 'DONE')
  assert.equal(status.sending.chainId, 999)
  assert.equal(status.sending.token.symbol, 'USD₮0')
  assert.equal(status.receiving.txHash, TX2)
  assert.equal(status.quote.toAmountMin, '376056856')
  assert.equal(status.batchStatusCount, 1)
  assert.equal(status.batchStatus[0].calls[0].status, 'DONE')
  assert.equal(Object.values(status).includes(null), false)
  const missing = normalizeLiFiStatus({ status: 'NOT_FOUND' })
  assert.equal(missing.found, false)
  assert.deepEqual(missing, { provider: 'lifi', found: false, status: 'NOT_FOUND' })
})

test('normalizeLayerZeroMessage exposes pathway, source/destination and verification status', () => {
  const message = normalizeLayerZeroMessage({
    guid: 'guid-1',
    status: { name: 'DELIVERED', message: 'Executor transaction confirmed' },
    pathway: { srcEid: 30112, dstEid: 30332, sender: { chain: 'fantom', name: 'PaintSwap' }, receiver: { chain: 'sonic', name: 'PaintSwap' }, nonce: 4608 },
    source: { status: 'SUCCEEDED', tx: { txHash: TX, blockNumber: '1', blockTimestamp: 1700000000, from: '0xabc' }, failedTx: [] },
    destination: { status: 'SUCCEEDED', tx: { txHash: TX2, blockNumber: 2, blockTimestamp: 1700000100 }, failedTx: [] },
    verification: { dvn: { status: 'SUCCEEDED' }, sealer: { status: 'SUCCEEDED' } },
    created: '2025-05-27T19:20:54.365Z',
  })
  assert.equal(message.provider, 'layerzero')
  assert.equal(message.status, 'DELIVERED')
  assert.equal(message.pathway.srcEid, 30112)
  assert.equal(message.pathway.receiver.chain, 'sonic')
  assert.equal(message.source.tx.txHash, TX)
  assert.equal(message.destination.tx.txHash, TX2)
  assert.equal(message.verification.dvnStatus, 'SUCCEEDED')
  const sparse = normalizeLayerZeroMessages({ data: [{ status: { name: 'INFLIGHT' } }] })
  assert.equal(sparse.length, 1)
  assert.deepEqual(sparse[0], { provider: 'layerzero', status: 'INFLIGHT' })
  assert.deepEqual(normalizeLayerZeroMessages(null), [])
})

test('CrossChainClient queries both providers, normalizes LayerZero messages and records usage', async () => {
  const usage = usageSpy()
  const urls = []
  const client = new CrossChainClient({
    usage,
    fetchImpl: async (url) => {
      urls.push(new URL(String(url)))
      if (String(url).includes('li.quest')) {
        return new Response(JSON.stringify({ status: 'DONE', substatus: 'COMPLETED', sending: { txHash: TX }, transactionId: 'id' }), { status: 200 })
      }
      return new Response(JSON.stringify({ data: [{ guid: 'g1', status: { name: 'DELIVERED' } }] }), { status: 200 })
    },
  })
  const lifi = await client.lifiStatus(TX, { fromChain: 999, toChain: 8453, bridge: 'mayan' })
  assert.equal(lifi.status, 'DONE')
  const messages = await client.layerZeroMessages(TX)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].status, 'DELIVERED')
  assert.equal(urls[0].origin, 'https://li.quest')
  assert.equal(urls[0].pathname, '/v1/status')
  assert.equal(urls[0].searchParams.get('txHash'), TX)
  assert.equal(urls[0].searchParams.get('fromChain'), '999')
  assert.equal(urls[0].searchParams.get('toChain'), '8453')
  assert.equal(urls[0].searchParams.get('bridge'), 'mayan')
  assert.equal(urls[1].origin, 'https://scan.layerzero-api.com')
  assert.equal(urls[1].pathname, `/v1/messages/tx/${TX}`)
  assert.deepEqual(usage.records.map(record => [record.platform, record.action, record.ok]), [
    ['crosschain', 'lifi.status', true],
    ['crosschain', 'layerzero.messages', true],
  ])
})

test('CrossChainClient treats 404 as not indexed and maps rate limiting', async () => {
  const usage = usageSpy()
  const client = new CrossChainClient({
    usage,
    fetchImpl: async (url) => new Response(String(url).includes('li.quest') ? 'not found' : '{"message":"not found"}', { status: 404 }),
  })
  assert.deepEqual(await client.lifiStatus(TX), { status: 'NOT_FOUND' })
  assert.deepEqual(await client.layerZeroMessages(TX), [])
  assert.equal(usage.records.length, 2)
  assert.equal(usage.records.every(record => record.ok === true), true)
  const limited = new CrossChainClient({ usage, fetchImpl: async () => new Response('slow', { status: 429 }) })
  await assert.rejects(() => limited.lifiStatus(TX), error => error.code === 'CROSSCHAIN_RATE_LIMIT')
})
