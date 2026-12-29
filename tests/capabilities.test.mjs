import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCapabilities } from '../lib/service.js'

const ALL_ENABLED = {
  platforms: { etherscan: true, blockscout: true, metasleuth: true, helius: true, trongrid: true },
}

function configured(...keys) {
  const out = {}
  for (const key of keys) out[key] = true
  return out
}

test('capabilities with no keys expose only local usage and give setup next steps', () => {
  const cap = buildCapabilities(ALL_ENABLED, configured())
  assert.deepEqual(cap.availableTools, ['crypto_track_address', 'crypto_track_bitcoin', 'crypto_track_cross_chain', 'crypto_track_usage'])
  assert.equal(cap.tools.crypto_track_wallet.available, false)
  assert.deepEqual(cap.tools.crypto_track_wallet.missingKeys, ['etherscanKey'])
  assert.equal(cap.tools.crypto_track_token_flows.available, false)
  assert.equal(cap.tools.crypto_track_address.available, true)
  assert.deepEqual(cap.tools.crypto_track_address.families, { evm: false, solana: false, tron: false, bitcoin: true })
  assert.equal(cap.tools.crypto_track_bitcoin.available, true)
  assert.equal(cap.tools.crypto_track_cross_chain.available, true)
  assert.equal(cap.providers.etherscan.ready, false)
  assert.equal(cap.keyless.defillama.available, true)
  assert.equal(cap.keyless.goplus.available, true)
  assert.ok(cap.nextSteps.some(text => text.includes('Etherscan 或 Blockscout')))
  assert.match(cap.summary, /尚未配置任何带 Key 的数据平台/)
})

test('only Blockscout unlocks EVM flows but not wallet, transactions or address routing', () => {
  const cap = buildCapabilities(ALL_ENABLED, configured('blockscoutKey'))
  assert.equal(cap.tools.crypto_track_token_flows.available, true)
  assert.equal(cap.tools.crypto_track_token_flows.preferredSource, 'blockscout')
  assert.equal(cap.tools.crypto_track_wallet.available, false)
  assert.equal(cap.tools.crypto_track_address.available, true)
  assert.deepEqual(cap.tools.crypto_track_address.families, { evm: false, solana: false, tron: false, bitcoin: true })
  assert.ok(cap.tools.crypto_track_token_flows.keylessEnrichment.includes('defillama'))
  assert.ok(cap.tools.crypto_track_token_flows.keylessEnrichment.includes('goplus'))
  assert.ok(cap.nextSteps.some(text => text.includes('仅 Blockscout 就绪')))
})

test('only Etherscan unlocks EVM tools and address routing for EVM', () => {
  const cap = buildCapabilities(ALL_ENABLED, configured('etherscanKey'))
  assert.equal(cap.tools.crypto_track_wallet.available, true)
  assert.equal(cap.tools.crypto_track_transactions.available, true)
  assert.equal(cap.tools.crypto_track_transaction.available, true)
  assert.equal(cap.tools.crypto_track_token_flows.available, true)
  assert.equal(cap.tools.crypto_track_token_flows.preferredSource, 'etherscan')
  assert.equal(cap.tools.crypto_track_address.available, true)
  assert.deepEqual(cap.tools.crypto_track_address.families, { evm: true, solana: false, tron: false, bitcoin: true })
  assert.equal(cap.tools.crypto_track_labels.available, false)
  assert.equal(cap.tools.crypto_track_solana.available, false)
  assert.equal(cap.tools.crypto_track_tron.available, false)
  assert.equal(cap.tools.crypto_track_usage.available, true)
})

test('MetaSleuth, Helius and TronGrid unlock independently', () => {
  const labels = buildCapabilities(ALL_ENABLED, configured('metasleuthKey'))
  assert.equal(labels.tools.crypto_track_labels.available, true)
  assert.equal(labels.tools.crypto_track_token_flows.available, false)
  assert.equal(labels.tools.crypto_track_address.available, true)

  const solana = buildCapabilities(ALL_ENABLED, configured('heliusKey'))
  assert.equal(solana.tools.crypto_track_solana.available, true)
  assert.equal(solana.tools.crypto_track_address.available, true)
  assert.deepEqual(solana.tools.crypto_track_address.families, { evm: false, solana: true, tron: false, bitcoin: true })

  const tron = buildCapabilities(ALL_ENABLED, configured('trongridKey'))
  assert.equal(tron.tools.crypto_track_tron.available, true)
  assert.equal(tron.tools.crypto_track_address.available, true)
  assert.deepEqual(tron.tools.crypto_track_address.families, { evm: false, solana: false, tron: true, bitcoin: true })
})

test('capabilities report platform switches and all-ready configuration', () => {
  const disabled = buildCapabilities({
    platforms: { etherscan: false, blockscout: false, metasleuth: true, helius: true, trongrid: false },
  }, configured('etherscanKey', 'blockscoutKey', 'heliusKey', 'trongridKey'))
  assert.equal(disabled.tools.crypto_track_wallet.available, false)
  assert.deepEqual(disabled.tools.crypto_track_wallet.disabledPlatforms, ['etherscan'])
  assert.equal(disabled.tools.crypto_track_token_flows.available, false)
  assert.equal(disabled.tools.crypto_track_solana.available, true)
  assert.equal(disabled.tools.crypto_track_address.available, true)
  assert.deepEqual(disabled.tools.crypto_track_address.families, { evm: false, solana: true, tron: false, bitcoin: true })

  const all = buildCapabilities(ALL_ENABLED, configured(
    'etherscanKey', 'blockscoutKey', 'metasleuthKey', 'heliusKey', 'trongridKey',
  ))
  assert.equal(all.tools.crypto_track_wallet.available, true)
  assert.equal(all.tools.crypto_track_token_flows.preferredSource, 'blockscout')
  assert.deepEqual(all.tools.crypto_track_address.families, { evm: true, solana: true, tron: true, bitcoin: true })
  assert.deepEqual(all.nextSteps, [])
  assert.deepEqual(all.unavailableTools, [])
})

test('configured but disabled platforms get enable guidance, not missing-key guidance', () => {
  const cap = buildCapabilities({
    platforms: { etherscan: false, blockscout: false, metasleuth: false, helius: false, trongrid: false },
  }, configured('etherscanKey', 'blockscoutKey', 'metasleuthKey', 'heliusKey', 'trongridKey'))

  assert.match(cap.summary, /已配置的数据平台当前均未启用/)
  assert.doesNotMatch(cap.summary, /尚未配置/)
  assert.ok(cap.nextSteps.some(text => text.includes('在设置中启用 Etherscan 或 Blockscout')))
  assert.ok(cap.nextSteps.some(text => text.includes('在设置中启用 Helius')))
  assert.ok(cap.nextSteps.some(text => text.includes('在设置中启用 TronGrid')))
  assert.ok(cap.nextSteps.some(text => text.includes('在设置中启用 MetaSleuth')))
  assert.equal(cap.tools.crypto_track_wallet.missingKeys, undefined)
  assert.deepEqual(cap.tools.crypto_track_wallet.disabledPlatforms, ['etherscan'])
  assert.deepEqual(cap.availableTools, ['crypto_track_address', 'crypto_track_bitcoin', 'crypto_track_cross_chain', 'crypto_track_usage'])
})

test('Blockscout-only guidance says to enable Etherscan when its key exists but the platform is off', () => {
  const notConfigured = buildCapabilities({ platforms: ALL_ENABLED.platforms }, configured('blockscoutKey'))
  assert.ok(notConfigured.nextSteps.some(text => text.includes('请再配置 Etherscan')))

  const configuredButDisabled = buildCapabilities({
    platforms: { ...ALL_ENABLED.platforms, etherscan: false },
  }, configured('blockscoutKey', 'etherscanKey'))
  assert.ok(configuredButDisabled.nextSteps.some(text => text.includes('请再启用 Etherscan')))
  assert.equal(configuredButDisabled.tools.crypto_track_wallet.missingKeys, undefined)
  assert.deepEqual(configuredButDisabled.tools.crypto_track_wallet.disabledPlatforms, ['etherscan'])
})
