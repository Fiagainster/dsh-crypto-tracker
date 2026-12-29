import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateFlows, decodeReceipt, directionFor, normalizeNormalTx, normalizeTransaction, normalizeTokenTransfer, txSucceeded } from '../lib/analysis.js'
import { formatUnits, hexToBigInt } from '../lib/util.js'

const A = `0x${'a'.repeat(40)}`
const B = `0x${'b'.repeat(40)}`
const C = `0x${'c'.repeat(40)}`
const TOKEN = `0x${'d'.repeat(40)}`
const chain = { id: 1, name: 'Ethereum Mainnet', symbol: 'ETH' }

test('formatUnits handles large integers, fractions, negative values and truncation', () => {
  assert.equal(formatUnits('0', 18), '0')
  assert.equal(formatUnits('1', 18), '0.000000000000000001')
  assert.equal(formatUnits('1000000000000000000', 18), '1')
  assert.equal(formatUnits('1234567890123456789', 18, 4), '1.2345')
  assert.equal(formatUnits('-1500000', 6), '-1.5')
  assert.equal(formatUnits('42', 0), '42')
})

test('direction and success helpers treat self transfers and failed receipts correctly', () => {
  assert.equal(directionFor(A, A, B), 'out')
  assert.equal(directionFor(A, B, A), 'in')
  assert.equal(directionFor(A, A, A), 'self')
  assert.equal(directionFor(A, B, C), 'other')
  assert.equal(txSucceeded({ isError: '0', txreceipt_status: '1' }), true)
  assert.equal(txSucceeded({ isError: '1', txreceipt_status: '0' }), false)
  assert.equal(txSucceeded({ txreceipt_status: '0' }), false)
})

test('wallet transfer normalization preserves raw amounts and identifies contract creation', () => {
  const normal = normalizeNormalTx({ hash: '0x1', blockNumber: '10', timeStamp: '100', from: A, to: '', value: '1000000000000000000', isError: '0', txreceipt_status: '1', contractAddress: C, nonce: '3' }, A, chain)
  assert.equal(normal.direction, 'out')
  assert.equal(normal.isContractCreation, true)
  assert.equal(normal.contractCreated, C)
  assert.equal(normal.value.formatted, '1')
  assert.equal(normal.success, true)
  const transfer = normalizeTokenTransfer({ hash: '0x2', blockNumber: '11', timeStamp: '101', from: C, to: A, value: '1500000', contractAddress: TOKEN.toUpperCase().replace('0X', '0x'), tokenSymbol: 'USDC', tokenName: 'USD Coin', tokenDecimal: '6' }, A, chain)
  assert.equal(transfer.direction, 'in')
  assert.equal(transfer.amount.formatted, '1.5')
  assert.equal(transfer.token.contract, TOKEN)
})

test('aggregateFlows keeps directions, skips failed/self/zero flows and formats net positions', () => {
  const txList = [
    { hash: '0x1', blockNumber: '100', timeStamp: '1000', from: A, to: B, value: '1000000000000000000', isError: '0', txreceipt_status: '1' },
    { hash: '0x2', blockNumber: '101', timeStamp: '1100', from: C, to: A, value: '500000000000000000', isError: '0', txreceipt_status: '1' },
    { hash: '0x3', blockNumber: '102', timeStamp: '1200', from: A, to: B, value: '2000000000000000000', isError: '1', txreceipt_status: '0' },
    { hash: '0x4', blockNumber: '103', timeStamp: '1300', from: A, to: A, value: '1000000000000000000', isError: '0', txreceipt_status: '1' },
  ]
  const internalList = [
    { hash: '0x5', blockNumber: '104', timeStamp: '1400', from: C, to: A, value: '250000000000000000', isError: '0' },
    { hash: '0x6', blockNumber: '105', timeStamp: '1500', from: A, to: B, value: '0', isError: '0' },
  ]
  const tokenTransfers = [
    { hash: '0x7', blockNumber: '106', timeStamp: '1600', from: A, to: C, value: '2000000', contractAddress: TOKEN, tokenSymbol: 'USDC', tokenName: 'USD Coin', tokenDecimal: '6' },
    { hash: '0x8', blockNumber: '107', timeStamp: '1700', from: B, to: A, value: '1500000', contractAddress: TOKEN, tokenSymbol: 'USDC', tokenName: 'USD Coin', tokenDecimal: '6' },
  ]
  const result = aggregateFlows({ address: A, chain, txList, internalList, tokenTransfers })
  assert.deepEqual(result.scanned, { normalTransactions: 4, internalTransactions: 2, tokenTransfers: 2 })
  assert.equal('assetFilter' in result, false)
  assert.equal(result.counters.included, 5)
  assert.equal(result.counters.failedSkipped, 1)
  assert.equal(result.counters.selfSkipped, 1)
  assert.equal(result.counters.zeroValueSkipped, 1)
  const native = result.assets.find(item => item.key === 'native')
  assert.equal(native.inflow.formatted, '0.75')
  assert.equal(native.outflow.formatted, '1')
  assert.equal(native.net.formatted, '-0.25')
  const usdc = result.assets.find(item => item.asset.symbol === 'USDC')
  assert.equal(usdc.inflow.formatted, '1.5')
  assert.equal(usdc.outflow.formatted, '2')
  assert.equal(usdc.net.formatted, '-0.5')
  assert.equal(result.topCounterparties[0].address, C)
  assert.equal(result.topCounterparties[0].interactions, 3)
  assert.equal('role' in result.topCounterparties[0], false)
  assert.equal(result.topCounterparties[1].address, B)
  assert.equal(result.recentFlows[0].hash, '0x8')

  const outgoing = aggregateFlows({ address: A, chain, txList, internalList, tokenTransfers, direction: 'out' })
  assert.deepEqual(outgoing.assets.map(item => item.key).sort(), ['erc20:' + TOKEN, 'native'])
  assert.equal(outgoing.assets.find(item => item.key === 'native').inflow.count, 0)
  assert.equal(outgoing.assets.find(item => item.key === 'erc20:' + TOKEN).inflow.count, 0)

  const filtered = aggregateFlows({ address: A, chain, txList, internalList, tokenTransfers, assetFilter: 'usdc' })
  assert.equal(filtered.assets.length, 1)
  assert.equal(filtered.assetFilter, 'usdc')
  assert.equal(filtered.assets[0].asset.symbol, 'USDC')
  assert.equal(filtered.topCounterparties.length, 2)
  assert.ok(filtered.counters.filteredOut > 0)
})

test('aggregateFlows marks zero-address counterparties without dropping their flows', () => {
  const ZERO = `0x${'0'.repeat(40)}`
  const result = aggregateFlows({
    address: A,
    chain,
    tokenTransfers: [{
      hash: '0x9', blockNumber: '108', timeStamp: '1800', from: ZERO, to: A,
      value: '1000000', contractAddress: TOKEN, tokenSymbol: 'USDC', tokenName: 'USD Coin', tokenDecimal: '6',
    }],
  })
  assert.equal(result.recentFlows[0].counterparty, ZERO)
  assert.equal(result.recentFlows[0].counterpartyRole, 'zero-address')
  assert.equal(result.topCounterparties[0].address, ZERO)
  assert.equal(result.topCounterparties[0].role, 'zero-address')
  assert.equal(result.topCounterparties[0].interactions, 1)
  assert.equal(result.assets[0].inflow.formatted, '1')
})

test('receipt decoding and transaction normalization expose fees and ERC-20 Transfer events', () => {
  const receipt = {
    status: '0x1',
    gasUsed: '0x5208',
    effectiveGasPrice: '0x3b9aca00',
    blockNumber: '0x10',
    contractAddress: null,
    logs: [{
      address: TOKEN,
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        `0x${'0'.repeat(24)}${A.slice(2)}`,
        `0x${'0'.repeat(24)}${B.slice(2)}`,
      ],
      data: `0x${(2000000).toString(16).padStart(64, '0')}`,
    }],
  }
  const decoded = decodeReceipt(receipt)
  assert.equal(decoded.status, 'success')
  assert.equal(decoded.feeWei, '21000000000000')
  assert.equal(decoded.erc20Transfers.length, 1)
  assert.equal(decoded.erc20Transfers[0].tokenContract, TOKEN)
  assert.equal(decoded.erc20Transfers[0].from, A)
  assert.equal(decoded.erc20Transfers[0].rawAmount, '2000000')

  const tx = {
    hash: '0xabc', from: A, to: B, value: '0xde0b6b3a7640000', nonce: '0x1', type: '0x2',
    input: '0xa9059cbb' + '00'.repeat(32), blockNumber: '0x10',
  }
  const report = normalizeTransaction(tx, receipt, { timestamp: '0x65f00000' }, chain)
  assert.equal(report.status, 'success')
  assert.equal(report.value.formatted, '1')
  assert.equal(report.fee.formatted, '0.000021')
  assert.equal(report.input.knownSelectorLabel, 'transfer(address,uint256)')
  assert.equal(report.logs.erc20TransferEvents, 1)
  assert.equal(report.logs.erc20TransfersTruncated, 0)
  assert.equal(report.timestamp, Number(0x65f00000))
  assert.equal(hexToBigInt('0x10'), 16n)
})
