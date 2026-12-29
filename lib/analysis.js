/** Pure normalization and fund-flow aggregation for wallet learning reports. */
import { formatUnits, hexToBigInt, hexToNumber, toBigInt } from './util.js'

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export const KNOWN_SELECTORS = {
  '0xa9059cbb': 'transfer(address,uint256)',
  '0x095ea7b3': 'approve(address,uint256)',
  '0x23b872dd': 'transferFrom(address,address,uint256)',
  '0xd0e30db0': 'deposit()',
  '0x2e1a7d4d': 'withdraw(uint256)',
  '0x38ed1739': 'swapExactTokensForTokens(uint256,uint256,address[],address,uint256)',
  '0x7ff36ab5': 'swapExactETHForTokens(uint256,address[],address,uint256)',
  '0x18cbafe5': 'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
  '0x3593564c': 'execute(bytes,bytes[],uint256)',
}

export function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()
}

export function directionFor(address, from, to) {
  const fromMe = sameAddress(address, from)
  const toMe = sameAddress(address, to)
  if (fromMe && toMe) return 'self'
  if (fromMe) return 'out'
  if (toMe) return 'in'
  return 'other'
}

export function txSucceeded(tx) {
  return tx?.isError !== '1' && tx?.txreceipt_status !== '0'
}

export function normalizeNormalTx(tx, address, chain) {
  const timestamp = Number(tx.timeStamp)
  const blockNumber = Number(tx.blockNumber)
  const contractCreated = tx.to === '' && typeof tx.contractAddress === 'string' && tx.contractAddress ? tx.contractAddress : null
  return {
    hash: tx.hash,
    blockNumber: Number.isFinite(blockNumber) ? blockNumber : null,
    timestamp: Number.isFinite(timestamp) ? timestamp : null,
    from: tx.from ?? null,
    to: tx.to ? tx.to : null,
    direction: directionFor(address, tx.from, tx.to),
    value: { raw: String(tx.value ?? '0'), formatted: formatUnits(tx.value ?? '0', 18, 8), symbol: chain.symbol },
    success: txSucceeded(tx),
    method: tx.functionName || tx.methodId || null,
    nonce: tx.nonce !== undefined && tx.nonce !== '' ? Number(tx.nonce) : null,
    contractCreated,
    isContractCreation: tx.to === '',
  }
}

export function normalizeTokenTransfer(transfer, address, _chain) {
  const decimals = Number.isInteger(Number(transfer.tokenDecimal)) ? Math.min(36, Math.max(0, Number(transfer.tokenDecimal))) : 0
  return {
    hash: transfer.hash,
    blockNumber: Number.isFinite(Number(transfer.blockNumber)) ? Number(transfer.blockNumber) : null,
    timestamp: Number.isFinite(Number(transfer.timeStamp)) ? Number(transfer.timeStamp) : null,
    from: transfer.from ?? null,
    to: transfer.to ?? null,
    direction: directionFor(address, transfer.from, transfer.to),
    token: {
      contract: typeof transfer.contractAddress === 'string' ? transfer.contractAddress.toLowerCase() : null,
      symbol: typeof transfer.tokenSymbol === 'string' && transfer.tokenSymbol ? transfer.tokenSymbol : '未知代币',
      name: typeof transfer.tokenName === 'string' && transfer.tokenName ? transfer.tokenName : '未知代币',
      decimals,
    },
    amount: {
      raw: String(transfer.value ?? '0'),
      formatted: formatUnits(transfer.value ?? '0', decimals, 8),
    },
  }
}

function assetMatches(assetFilter, asset) {
  if (!assetFilter) return true
  const filter = String(assetFilter).trim().toLowerCase()
  if (!filter) return true
  if (asset.kind === 'native' && (filter === 'native' || filter === '原生代币' || filter === asset.symbol.toLowerCase())) return true
  if (asset.contract && filter === asset.contract.toLowerCase()) return true
  if (filter === asset.symbol.toLowerCase()) return true
  if (asset.name && filter === asset.name.toLowerCase()) return true
  return false
}

/**
 * Aggregate the most recent native, internal and ERC-20 transfers returned by Etherscan.
 * All amounts stay in integer base units until display formatting.
 */
export function aggregateFlows({ address, chain, txList = [], internalList = [], tokenTransfers = [], assetFilter, direction: directionFilter = 'all', limit = 10 }) {
  const scanned = {
    normalTransactions: txList.length,
    internalTransactions: internalList.length,
    tokenTransfers: tokenTransfers.length,
  }
  const counters = { included: 0, failedSkipped: 0, selfSkipped: 0, otherSkipped: 0, zeroValueSkipped: 0, filteredOut: 0 }
  const assets = new Map()
  const counterparties = new Map()
  const flows = []

  const ensureAsset = (asset, key) => {
    let item = assets.get(key)
    if (!item) {
      item = {
        key,
        asset,
        inflow: { count: 0, raw: 0n },
        outflow: { count: 0, raw: 0n },
      }
      assets.set(key, item)
    }
    return item
  }

  const addFlow = ({ asset, txHash, timestamp, blockNumber, from, to, direction, raw, source }) => {
    if (directionFilter !== 'all' && direction !== directionFilter) {
      counters.filteredOut += 1
      return
    }
    if (!assetMatches(assetFilter, asset)) {
      counters.filteredOut += 1
      return
    }
    const key = asset.kind === 'native' ? 'native' : `erc20:${asset.contract ?? 'unknown'}`
    const item = ensureAsset(asset, key)
    const bucket = direction === 'in' ? item.inflow : item.outflow
    bucket.count += 1
    bucket.raw += raw
    counters.included += 1
    const counterparty = (direction === 'in' ? from : to)?.toLowerCase() ?? null
    if (counterparty) {
      let cp = counterparties.get(counterparty)
      if (!cp) {
        cp = { address: counterparty, interactions: 0, inflowCount: 0, outflowCount: 0, assets: new Map() }
        counterparties.set(counterparty, cp)
      }
      cp.interactions += 1
      if (direction === 'in') cp.inflowCount += 1
      else cp.outflowCount += 1
      let cpAsset = cp.assets.get(key)
      if (!cpAsset) {
        cpAsset = { key, asset, inflow: { count: 0, raw: 0n }, outflow: { count: 0, raw: 0n } }
        cp.assets.set(key, cpAsset)
      }
      const cpBucket = direction === 'in' ? cpAsset.inflow : cpAsset.outflow
      cpBucket.count += 1
      cpBucket.raw += raw
    }
    flows.push({
      timestamp: Number.isFinite(Number(timestamp)) ? Number(timestamp) : null,
      blockNumber: Number.isFinite(Number(blockNumber)) ? Number(blockNumber) : null,
      hash: txHash,
      source,
      asset,
      direction,
      from: from ?? null,
      to: to ?? null,
      counterparty,
      ...(counterparty === ZERO_ADDRESS ? { counterpartyRole: 'zero-address' } : {}),
      amount: { raw: raw.toString(), formatted: formatUnits(raw, asset.decimals, 8) },
    })
  }

  const nativeAsset = { kind: 'native', contract: null, symbol: chain.symbol, name: chain.symbol, decimals: 18 }

  for (const tx of txList) {
    if (!txSucceeded(tx)) { counters.failedSkipped += 1; continue }
    const direction = directionFor(address, tx.from, tx.to)
    if (direction !== 'in' && direction !== 'out') {
      if (direction === 'self') counters.selfSkipped += 1
      else counters.otherSkipped += 1
      continue
    }
    const raw = toBigInt(tx.value)
    if (raw <= 0n) { counters.zeroValueSkipped += 1; continue }
    addFlow({
      asset: nativeAsset, txHash: tx.hash, timestamp: tx.timeStamp, blockNumber: tx.blockNumber,
      from: tx.from, to: tx.to, direction, raw, source: 'native-transaction',
    })
  }

  for (const tx of internalList) {
    if (tx.isError === '1') { counters.failedSkipped += 1; continue }
    const direction = directionFor(address, tx.from, tx.to)
    if (direction !== 'in' && direction !== 'out') {
      if (direction === 'self') counters.selfSkipped += 1
      else counters.otherSkipped += 1
      continue
    }
    const raw = toBigInt(tx.value)
    if (raw <= 0n) { counters.zeroValueSkipped += 1; continue }
    addFlow({
      asset: nativeAsset, txHash: tx.hash, timestamp: tx.timeStamp, blockNumber: tx.blockNumber,
      from: tx.from, to: tx.to, direction, raw, source: 'internal-transaction',
    })
  }

  for (const transfer of tokenTransfers) {
    if (transfer.isError === '1' || transfer.txreceipt_status === '0') { counters.failedSkipped += 1; continue }
    const direction = directionFor(address, transfer.from, transfer.to)
    if (direction !== 'in' && direction !== 'out') {
      if (direction === 'self') counters.selfSkipped += 1
      else counters.otherSkipped += 1
      continue
    }
    const decimals = Number.isInteger(Number(transfer.tokenDecimal)) ? Math.min(36, Math.max(0, Number(transfer.tokenDecimal))) : 0
    const raw = toBigInt(transfer.value)
    if (raw <= 0n) { counters.zeroValueSkipped += 1; continue }
    const tokenAsset = {
      kind: 'erc20',
      contract: typeof transfer.contractAddress === 'string' ? transfer.contractAddress.toLowerCase() : null,
      symbol: typeof transfer.tokenSymbol === 'string' && transfer.tokenSymbol ? transfer.tokenSymbol : '未知代币',
      name: typeof transfer.tokenName === 'string' && transfer.tokenName ? transfer.tokenName : '未知代币',
      decimals,
    }
    addFlow({
      asset: tokenAsset, txHash: transfer.hash, timestamp: transfer.timeStamp, blockNumber: transfer.blockNumber,
      from: transfer.from, to: transfer.to, direction, raw, source: 'erc20-transfer',
    })
  }

  const formatAssetBucket = (bucket, asset) => ({
    count: bucket.count,
    raw: bucket.raw.toString(),
    formatted: formatUnits(bucket.raw, asset.decimals, 8),
  })

  const assetRows = [...assets.values()].map(item => {
    const netRaw = item.inflow.raw - item.outflow.raw
    return {
      key: item.key,
      asset: item.asset,
      inflow: { count: item.inflow.count, raw: item.inflow.raw.toString(), formatted: formatUnits(item.inflow.raw, item.asset.decimals, 8) },
      outflow: { count: item.outflow.count, raw: item.outflow.raw.toString(), formatted: formatUnits(item.outflow.raw, item.asset.decimals, 8) },
      net: { raw: netRaw.toString(), formatted: formatUnits(netRaw, item.asset.decimals, 8) },
    }
  }).sort((a, b) => (b.inflow.count + b.outflow.count) - (a.inflow.count + a.outflow.count))

  const counterpartyRows = [...counterparties.values()].map(cp => ({
    address: cp.address,
    ...(cp.address === ZERO_ADDRESS ? { role: 'zero-address' } : {}),
    interactions: cp.interactions,
    inflowCount: cp.inflowCount,
    outflowCount: cp.outflowCount,
    assets: [...cp.assets.values()]
      .sort((a, b) => (b.inflow.count + b.outflow.count) - (a.inflow.count + a.outflow.count))
      .slice(0, 4)
      .map(item => ({
        key: item.key,
        asset: item.asset,
        inflow: formatAssetBucket(item.inflow, item.asset),
        outflow: formatAssetBucket(item.outflow, item.asset),
      })),
  })).sort((a, b) => b.interactions - a.interactions || a.address.localeCompare(b.address)).slice(0, 6)

  const recentFlows = flows.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0) || (b.blockNumber ?? 0) - (a.blockNumber ?? 0)).slice(0, limit)

  return {
    address: address.toLowerCase(),
    chain: { id: chain.id, name: chain.name, nativeSymbol: chain.symbol },
    ...(assetFilter ? { assetFilter } : {}),
    direction: directionFilter,
    scanned,
    counters,
    assets: assetRows,
    topCounterparties: counterpartyRows,
    recentFlows,
    coverage: {
      txListFetched: scanned.normalTransactions,
      internalListFetched: scanned.internalTransactions,
      tokenTransfersFetched: scanned.tokenTransfers,
      window: 'Etherscan 返回的最近一页记录（最多每类 200 条），不是全量历史',
      note: '净流量 = 流入 − 流出，仅统计本窗口内成功记录；不代表当前持仓、已实现盈亏或完整资金路径。',
    },
  }
}

/** Decode the few hex fields needed by the transaction report. */
export function decodeReceipt(receipt) {
  const status = receipt?.status === '0x1' || receipt?.status === 1
  const gasUsed = hexToBigInt(receipt?.gasUsed)
  const effectiveGasPrice = hexToBigInt(receipt?.effectiveGasPrice ?? receipt?.gasPrice)
  const fee = gasUsed * effectiveGasPrice
  const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
  const logs = Array.isArray(receipt?.logs) ? receipt.logs : []
  const erc20Transfers = []
  for (const log of logs) {
    if (!log || !Array.isArray(log.topics) || log.topics.length !== 3 || log.topics[0]?.toLowerCase() !== transferTopic) continue
    if (typeof log.data !== 'string' || !/^0x[0-9a-fA-F]+$/.test(log.data)) continue
    const fromTopic = typeof log.topics[1] === 'string' && log.topics[1].length >= 42 ? `0x${log.topics[1].slice(-40)}` : null
    const toTopic = typeof log.topics[2] === 'string' && log.topics[2].length >= 42 ? `0x${log.topics[2].slice(-40)}` : null
    const raw = hexToBigInt(log.data)
    erc20Transfers.push({
      tokenContract: typeof log.address === 'string' ? log.address.toLowerCase() : null,
      from: fromTopic,
      to: toTopic,
      rawAmount: raw.toString(),
      note: 'ERC-20 Transfer 事件；仅由合约地址与事件结构识别，未获取代币名称与精度',
    })
  }
  return {
    status: status ? 'success' : 'failed',
    gasUsedWei: gasUsed.toString(),
    effectiveGasPriceWei: effectiveGasPrice.toString(),
    feeWei: fee.toString(),
    logsCount: logs.length,
    erc20Transfers,
  }
}

export function normalizeTransaction(tx, receipt, block, chain) {
  const decoded = receipt ? decodeReceipt(receipt) : null
  const rawInput = typeof tx?.input === 'string' ? tx.input : '0x'
  const selector = rawInput.length >= 10 ? rawInput.slice(0, 10).toLowerCase() : null
  const timestamp = block && block.timestamp !== undefined ? hexToNumber(block.timestamp) : null
  return {
    hash: tx.hash,
    chain: { id: chain.id, name: chain.name, nativeSymbol: chain.symbol },
    status: decoded?.status ?? 'pending_or_unknown',
    blockNumber: hexToNumber(receipt?.blockNumber ?? tx.blockNumber),
    blockHash: receipt?.blockHash ?? tx.blockHash ?? null,
    timestamp,
    from: tx.from ?? null,
    to: tx.to ?? null,
    contractCreated: receipt?.contractAddress ?? null,
    value: { raw: hexToBigInt(tx.value).toString(), formatted: formatUnits(hexToBigInt(tx.value), 18, 8), symbol: chain.symbol },
    fee: decoded ? {
      scope: 'execution-only',
      raw: decoded.feeWei,
      formatted: formatUnits(decoded.feeWei, 18, 8),
      symbol: chain.symbol,
      gasUsed: decoded.gasUsedWei,
      effectiveGasPriceWei: decoded.effectiveGasPriceWei,
      effectiveGasPriceGwei: formatUnits(decoded.effectiveGasPriceWei, 9, 3),
    } : null,
    nonce: tx.nonce !== undefined ? hexToNumber(tx.nonce) : null,
    type: tx.type !== undefined ? hexToNumber(tx.type) : null,
    input: {
      bytes: rawInput === '0x' ? 0 : Math.max(0, (rawInput.length - 2) / 2),
      selector,
      knownSelectorLabel: selector ? KNOWN_SELECTORS[selector] ?? null : null,
      looksLikeContractInteraction: rawInput !== '0x',
    },
    logs: decoded ? {
      total: decoded.logsCount,
      erc20TransferEvents: decoded.erc20Transfers.length,
      erc20TransfersTruncated: Math.max(0, decoded.erc20Transfers.length - 6),
      erc20Transfers: decoded.erc20Transfers.slice(0, 6),
    } : null,
  }
}
