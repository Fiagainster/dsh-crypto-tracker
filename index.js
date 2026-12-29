/** dsh-crypto-tracker: Host half (tools, skills, and settings/usage routes). */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SettingsStore } from './lib/settings-store.js'
import { UsageStore } from './lib/usage-store.js'
import { ChainCatalog } from './lib/chain-catalog.js'
import { LabelCache, TrackerApp } from './lib/service.js'
import { TokenSecurityCache } from './lib/goplus.js'
import { registerCryptoTools } from './lib/tools.js'
import { createCryptoTrackerRoutes } from './lib/routes.js'
import { createSmartFetch, resolveProxyUrl } from './lib/network.js'

export const name = 'dsh-crypto-tracker'
export const inject = ['tools', 'credentials']

const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url))

export const SKILLS = [
  {
    name: 'crypto-tracker',
    file: 'crypto-tracker.md',
    source: 'runtime',
    description: '虚拟币追踪插件的操作入口：按链选择 Ethereum/Blockscout、Helius(Solana)、TronGrid(Tron)、mempool.space(Bitcoin)、LI.FI/LayerZero 与 MetaSleuth 工具，使用 Tron 原生 TRX 转账和 EVM ABI/日志解码，遵守额度、覆盖范围与证据边界。',
  },
  {
    name: 'crypto-onchain-tracing',
    file: 'crypto-onchain-tracing.md',
    source: 'runtime',
    description: '用链上证据分析 EVM、Solana、Tron 与 Bitcoin 地址、交易、跨链状态和资金流向：结合有限分页/首屏数据、ABI 与日志解码、UTXO 净变化、近似 USD 估值与第三方安全信号，核对对手方标签、逐步跟进，并区分事实、推断与未知。',
  },
]

function resolveDataDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profile = String(process.env.DSH_PROFILE || 'default').replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
  return path.join(home, 'storages', 'crypto-tracker', profile)
}

/** Attach tools, skills and optional browser routes to the requesting profile. */
export function apply(ctx) {
  const dataDir = resolveDataDir()
  fs.mkdirSync(dataDir, { recursive: true })
  const settings = SettingsStore.loadSync(path.join(dataDir, 'settings.json'))
  const usage = new UsageStore(path.join(dataDir, 'usage.json'))
  // In environments where Etherscan needs the local proxy, try it first for the
  // Etherscan API host; a failed proxy still falls back to a direct connection.
  const fetchImpl = createSmartFetch({
    proxyUrl: resolveProxyUrl(),
    preferProxyHosts: ['api.etherscan.io'],
    // Helius JSON-RPC uses POST for read-only calls; allow proxy fallback for it only.
    retryPostHosts: ['mainnet.helius-rpc.com'],
  })
  const chains = new ChainCatalog(path.join(dataDir, 'chains.json'), { fetchImpl })
  const labelCache = new LabelCache(path.join(dataDir, 'labels-cache.json'))
  const securityCache = new TokenSecurityCache(path.join(dataDir, 'token-security-cache.json'))
  const getCredential = async ref => {
    const hit = await ctx.credentials.resolve(ref)
    return typeof hit?.value === 'string' ? hit.value.trim() : ''
  }
  const app = new TrackerApp({ settings, usage, chains, labelCache, securityCache, getCredential, fetchImpl })

  const disposeTools = registerCryptoTools(ctx, app)
  ctx.effect(() => disposeTools, 'crypto-tracker: tools')

  ctx.inject(['skills'], (child) => {
    child.effect(() => {
      const disposers = []
      for (const definition of SKILLS) {
        const content = fs.readFileSync(path.join(PACKAGE_DIR, 'skills', definition.file), 'utf8')
        disposers.push(child.skills.register({
          name: definition.name,
          description: definition.description,
          source: definition.source,
          content,
          resourceBase: { kind: 'directory', path: path.join(PACKAGE_DIR, 'skills') },
        }))
      }
      return () => { for (const dispose of disposers) dispose() }
    }, 'crypto-tracker: runtime skills')
  })

  ctx.inject(['webServer'], (child) => {
    child.effect(() => {
      const disposers = createCryptoTrackerRoutes(app).map(route => child.webServer.register(route))
      return () => { for (const dispose of disposers) dispose() }
    }, 'crypto-tracker: browser routes')
  })
}
