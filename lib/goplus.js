/** GoPlus free Token Security client, normalized summaries and a short-lived local cache. */
import fs from 'node:fs'
import { existsSync } from 'node:fs'
import { CryptoTrackerError } from './errors.js'
import { fetchWithTimeout, isEvmAddress, sleep } from './util.js'
import { writeJsonAtomic } from './settings-store.js'
import { isSolanaAddress } from './helius.js'
import { isTronAddress } from './tron.js'

export const GOPLUS_BASE_URL = 'https://api.gopluslabs.io'
export const GOPLUS_TOKEN_SECURITY_TTL_MS = 6 * 60 * 60 * 1000
export const GOPLUS_TAX_SIGNAL_THRESHOLD_PERCENT = 10

function readBool(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  if (text === '1' || text === 'true') return true
  if (text === '0' || text === 'false') return false
  return null
}

function readNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function readTaxPercent(value) {
  const fraction = readNumber(value)
  if (fraction === null || fraction < 0) return null
  return Number((fraction * 100).toFixed(2))
}

function readAddress(value) {
  return typeof value === 'string' && isEvmAddress(value) ? value : null
}

function readAuthorityStatus(value) {
  return value && typeof value === 'object' && Object.hasOwn(value, 'status')
    ? readBool(value.status)
    : readBool(value)
}

function readAuthorityList(value, field = 'authority') {
  if (!value || typeof value !== 'object' || !Array.isArray(value[field])) return []
  return value[field].slice(0, 3).map(entry => ({
    address: typeof entry?.address === 'string' ? entry.address : null,
    malicious: Boolean(entry?.malicious_address && String(entry.malicious_address) !== '0'),
  }))
}

function hasValue(value) {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'string') return value.trim().length > 0
  return Boolean(value)
}

/**
 * Convert GoPlus's fractional tax strings into percent numbers and expose only
 * the fields needed for an evidence-oriented summary. Never assign a risk score.
 */
export function normalizeTokenSecurity(raw, checkedAt) {
  if (!raw || typeof raw !== 'object') return null
  const summary = {
    available: true,
    source: 'goplus',
    checkedAt: checkedAt ?? null,
    symbol: typeof raw.token_symbol === 'string' ? raw.token_symbol.slice(0, 80) : null,
    name: typeof raw.token_name === 'string' ? raw.token_name.slice(0, 160) : null,
    isOpenSource: readBool(raw.is_open_source),
    isProxy: readBool(raw.is_proxy),
    isMintable: readBool(raw.is_mintable),
    isHoneypot: readBool(raw.is_honeypot),
    isBlacklisted: readBool(raw.is_blacklisted),
    canTakeBackOwnership: readBool(raw.can_take_back_ownership),
    ownerChangeBalance: readBool(raw.owner_change_balance),
    hiddenOwner: readBool(raw.hidden_owner),
    selfdestruct: readBool(raw.selfdestruct),
    externalCall: readBool(raw.external_call),
    isWhitelisted: readBool(raw.is_whitelisted),
    isAntiWhale: readBool(raw.is_anti_whale),
    antiWhaleModifiable: readBool(raw.anti_whale_modifiable),
    slippageModifiable: readBool(raw.slippage_modifiable),
    personalSlippageModifiable: readBool(raw.personal_slippage_modifiable),
    tradingCooldown: readBool(raw.trading_cooldown),
    transferPausable: readBool(raw.transfer_pausable),
    isAirdropScam: readBool(raw.is_airdrop_scam),
    honeypotWithSameCreator: readBool(raw.honeypot_with_same_creator),
    trustList: readBool(raw.trust_list),
    isVerified: readBool(raw.is_verified),
    isInDex: readBool(raw.is_in_dex),
    isInCex: readBool(raw.is_in_cex),
    cannotBuy: readBool(raw.cannot_buy),
    buyTaxPercent: readTaxPercent(raw.buy_tax),
    sellTaxPercent: readTaxPercent(raw.sell_tax),
    transferTaxPercent: readTaxPercent(raw.transfer_tax),
    holderCount: readNumber(raw.holder_count),
    lpHolderCount: readNumber(raw.lp_holder_count),
    creatorAddress: readAddress(raw.creator_address),
    ownerAddress: readAddress(raw.owner_address),
  }
  summary.signals = securitySignals(summary)
  return summary
}

/** Factual GoPlus red flags; these are neither a score nor a complete audit. */
export function securitySignals(summary) {
  if (!summary) return []
  const signals = []
  if (summary.isHoneypot === true) signals.push('GoPlus 蜜罐检测为是（买入后可能无法卖出）')
  if (summary.honeypotWithSameCreator === true) signals.push('GoPlus 发现同一创建者部署过蜜罐')
  if (summary.isOpenSource === false) signals.push('GoPlus 标记合约未开源')
  if (summary.hiddenOwner === true) signals.push('GoPlus 检测到隐藏 owner')
  if (summary.canTakeBackOwnership === true) signals.push('GoPlus 标记 owner 可收回所有权')
  if (summary.ownerChangeBalance === true) signals.push('GoPlus 标记 owner 可修改持币者余额')
  if (summary.selfdestruct === true) signals.push('GoPlus 标记合约可自毁')
  if (summary.cannotBuy === true) signals.push('GoPlus 模拟显示当前无法买入')
  if (summary.transferPausable === true) signals.push('GoPlus 标记转账可被暂停')
  if (summary.isAirdropScam === true) signals.push('GoPlus 标记与空投诈骗相关')
  for (const [label, field] of [['买入税', 'buyTaxPercent'], ['卖出税', 'sellTaxPercent'], ['转账税', 'transferTaxPercent']]) {
    const value = summary[field]
    if (Number.isFinite(value) && value >= GOPLUS_TAX_SIGNAL_THRESHOLD_PERCENT) {
      signals.push(`GoPlus 检查时点${label}约 ${value}%`)
    }
  }
  return signals
}

/** Normalize the separate GoPlus Solana Token Security response shape. */
export function normalizeSolanaTokenSecurity(raw, checkedAt) {
  if (!raw || typeof raw !== 'object') return null
  const metadata = raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {}
  const summary = {
    available: true,
    source: 'goplus',
    chain: 'solana',
    checkedAt: checkedAt ?? null,
    symbol: typeof metadata.symbol === 'string' ? metadata.symbol.slice(0, 80) : null,
    name: typeof metadata.name === 'string' ? metadata.name.slice(0, 160) : null,
    trustedToken: readBool(raw.trusted_token),
    isMintable: readAuthorityStatus(raw.mintable),
    isFreezable: readAuthorityStatus(raw.freezable),
    isClosable: readAuthorityStatus(raw.closable),
    metadataMutable: readAuthorityStatus(raw.metadata_mutable),
    defaultAccountState: typeof raw.default_account_state === 'string' ? raw.default_account_state : null,
    defaultAccountStateUpgradable: readAuthorityStatus(raw.default_account_state_upgradable),
    nonTransferable: readBool(raw.non_transferable),
    transferFeeUpgradable: readAuthorityStatus(raw.transfer_fee_upgradable),
    transferHookPresent: hasValue(raw.transfer_hook),
    transferHookUpgradable: readAuthorityStatus(raw.transfer_hook_upgradable),
    balanceMutableAuthority: readAuthorityStatus(raw.balance_mutable_authority),
    mintAuthority: readAuthorityList(raw.mintable),
    freezeAuthority: readAuthorityList(raw.freezable),
    metadataUpgradeAuthority: readAuthorityList(raw.metadata_mutable, 'metadata_upgrade_authority'),
    holderCount: readNumber(raw.holder_count),
    totalSupply: typeof raw.total_supply === 'string' && raw.total_supply ? raw.total_supply : null,
  }
  summary.signals = solanaSecuritySignals(summary)
  return summary
}

/** Factual Solana token-control signals; not a risk score. */
export function solanaSecuritySignals(summary) {
  if (!summary) return []
  const signals = []
  if (summary.isMintable === true) signals.push('GoPlus 标记该 Solana 代币仍可增发（mintable）')
  if (summary.isFreezable === true) signals.push('GoPlus 标记该代币账户可被冻结（freezable）')
  if (summary.isClosable === true) signals.push('GoPlus 标记代币账户可被关闭（closable）')
  if (summary.metadataMutable === true) signals.push('GoPlus 标记元数据可修改（metadataMutable）')
  if (summary.nonTransferable === true) signals.push('GoPlus 标记代币不可转让（nonTransferable）')
  if (summary.balanceMutableAuthority === true) signals.push('GoPlus 标记余额可变（balanceMutableAuthority）')
  if (summary.transferFeeUpgradable === true) signals.push('GoPlus 标记转账费可调整（transferFeeUpgradable）')
  if (summary.transferHookPresent === true) signals.push('GoPlus 标记存在 transfer hook')
  if (summary.transferHookUpgradable === true) signals.push('GoPlus 标记 transfer hook 可升级')
  return signals
}

export const GOPLUS_CAVEATS = [
  'GoPlus 是第三方启发式安全检测；signals 只摘录其返回的显著负面信号，不是完整审计、链上事实或风险评分。',
  '未返回数据（available=false）或未进入筛查数量上限的资产不等于安全。',
  'USDT、USDC 等主流资产也可能具有 isMintable、isBlacklisted 或 ownerChangeBalance 等中心化控制特征；这类字段不能单独作为诈骗结论。',
  '税率、蜜罐与所有权行为可能动态变化；结果只代表检查时点，缓存默认 6 小时。',
  '代币符号和名称可能被伪造；应结合合约地址、独立交易证据与来源核验。',
  'Solana 的 mintable/freezable/closable/metadataMutable 等字段结构与 EVM 不同；这些是代币控制能力的第三方事实标记，不等于诈骗结论。',
]

function securityCacheKey(chainId, address) {
  // EVM addresses are case-insensitive; Solana/Tron Base58 strings are not.
  const value = typeof chainId === 'number' ? String(address).toLowerCase() : String(address)
  return `${chainId}:${value}`
}

/** Small persistent cache keyed by chainId + token contract. */
export class TokenSecurityCache {
  constructor(file, options = {}) {
    this.file = file || null
    this.now = options.now ?? Date.now
    this.ttlMs = options.ttlMs ?? GOPLUS_TOKEN_SECURITY_TTL_MS
    this.queue = Promise.resolve()
    this.entries = {}
    if (this.file && existsSync(this.file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
        if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) {
          this.entries = raw.entries
        }
      } catch { this.entries = {} }
    }
  }

  size() {
    return Object.keys(this.entries).length
  }

  get(chainId, address) {
    const key = securityCacheKey(chainId, address)
    const entry = this.entries[key]
    if (!entry || typeof entry !== 'object' || !entry.security) return null
    if (!Number.isFinite(entry.cachedAt) || this.now() - entry.cachedAt >= this.ttlMs) {
      delete this.entries[key]
      void this._persist()
      return null
    }
    return { security: structuredClone(entry.security), cachedAt: entry.cachedAt }
  }

  async set(chainId, address, security) {
    const key = securityCacheKey(chainId, address)
    this.entries[key] = { cachedAt: this.now(), security: structuredClone(security) }
    for (const [entryKey, entry] of Object.entries(this.entries)) {
      if (!entry || !Number.isFinite(entry.cachedAt) || this.now() - entry.cachedAt >= this.ttlMs) delete this.entries[entryKey]
    }
    await this._persist()
  }

  async _persist() {
    if (!this.file) return
    const snapshot = { version: 1, entries: structuredClone(this.entries) }
    const task = this.queue.then(() => writeJsonAtomic(this.file, snapshot))
    this.queue = task.catch(() => {})
    try { await task } catch { /* cache persistence is best effort */ }
  }

  async clear() {
    this.entries = {}
    await this._persist()
  }
}

export class GoPlusClient {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.usage = options.usage
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 20000
    this.baseUrl = options.baseUrl ?? GOPLUS_BASE_URL
    this.minIntervalMs = options.minIntervalMs ?? 350
    this._tail = Promise.resolve()
    this._lastStart = 0
  }

  async _acquire(signal) {
    const previous = this._tail
    let release
    this._tail = new Promise(resolve => { release = resolve })
    await previous
    try {
      const wait = this.minIntervalMs - (this.now() - this._lastStart)
      if (wait > 0) await sleep(wait, signal)
      this._lastStart = this.now()
      return () => release()
    } catch (error) {
      release()
      throw error
    }
  }

  async _record(ok, startedAt, errorCode, chainId) {
    try {
      await this.usage.record({
        platform: 'goplus',
        action: 'token_security',
        chainId,
        ok,
        durationMs: Math.max(0, this.now() - startedAt),
        ...(errorCode === undefined ? {} : { errorCode }),
      })
    } catch { /* usage persistence must not fail analysis */ }
  }

  /**
   * Query one token contract. GoPlus only processes one contract_addresses value
   * reliably, so callers must pass a single address per request.
   * @returns {Promise<object|null>} raw GoPlus token entry, or null when GoPlus has no record
   */
  async tokenSecurity(chainId, address, options = {}) {
    const isSolana = chainId === 'solana'
    const isTron = chainId === 'tron'
    if (!(Number.isInteger(chainId) && chainId >= 1) && !isSolana && !isTron) {
      throw new CryptoTrackerError('INVALID_ARGUMENT', 'chainId 必须是正整数、solana 或 tron')
    }
    if (isSolana) {
      if (!isSolanaAddress(address)) throw new CryptoTrackerError('INVALID_ARGUMENT', 'address 必须是有效的 Solana 代币 mint')
    } else if (isTron) {
      if (!isTronAddress(address)) throw new CryptoTrackerError('INVALID_ARGUMENT', 'address 必须是有效的 Tron 合约地址')
    } else if (!isEvmAddress(address)) {
      throw new CryptoTrackerError('INVALID_ARGUMENT', 'address 必须是 EVM 合约地址')
    }
    const normalized = isSolana || isTron ? address : address.toLowerCase()
    const endpoint = isSolana
      ? '/api/v1/solana/token_security'
      : isTron
        ? '/api/v1/token_security/tron'
        : `/api/v1/token_security/${chainId}`
    const release = await this._acquire(options.signal)
    const startedAt = this.now()
    let recorded = false
    try {
      let response
      try {
        response = await fetchWithTimeout(this.fetchImpl, `${this.baseUrl.replace(/\/+$/, '')}${endpoint}?contract_addresses=${encodeURIComponent(normalized)}`, {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json', 'user-agent': 'dsh-crypto-tracker/0.2' },
        }, { timeoutMs: this.timeoutMs, signal: options.signal })
      } catch (error) {
        await this._record(false, startedAt, options.signal?.aborted ? 'ABORTED' : 'GOPLUS_NETWORK', chainId)
        recorded = true
        if (options.signal?.aborted) throw error
        throw new CryptoTrackerError('GOPLUS_NETWORK', 'GoPlus 安全接口请求失败，请检查网络或稍后重试')
      }
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = null }
      if (response.status === 429) {
        await this._record(false, startedAt, 'GOPLUS_RATE_LIMIT', chainId)
        recorded = true
        throw new CryptoTrackerError('GOPLUS_RATE_LIMIT', 'GoPlus 免费接口触发限流，请稍后再试')
      }
      if (!response.ok) {
        await this._record(false, startedAt, 'GOPLUS_UNAVAILABLE', chainId)
        recorded = true
        throw new CryptoTrackerError('GOPLUS_UNAVAILABLE', `GoPlus 安全接口暂不可用（HTTP ${response.status}）`)
      }
      if (!payload || typeof payload !== 'object' || String(payload.code) !== '1') {
        await this._record(false, startedAt, 'GOPLUS_API_ERROR', chainId)
        recorded = true
        const message = typeof payload?.message === 'string' ? payload.message.slice(0, 200) : ''
        throw new CryptoTrackerError('GOPLUS_API_ERROR', `GoPlus 安全接口返回错误${message ? `：${message}` : ''}`)
      }
      await this._record(true, startedAt, undefined, chainId)
      recorded = true
      const result = payload.result && typeof payload.result === 'object' ? payload.result : null
      if (!result) return null
      const entry = result[normalized] ?? Object.values(result).find(value => value && typeof value === 'object') ?? null
      return entry && typeof entry === 'object' ? entry : null
    } finally {
      if (!recorded) await this._record(false, startedAt, 'GOPLUS_ERROR', chainId)
      release()
    }
  }
}
