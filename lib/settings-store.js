/** Durable, non-secret plugin settings. Secrets live in the DSH credential store. */
import fs from 'node:fs/promises'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { CryptoTrackerError } from './errors.js'

export const SETTINGS_VERSION = 1
export const PLATFORM_KEYS = ['etherscan', 'metasleuth', 'blockscout', 'helius', 'trongrid']

export function defaultSettings() {
  return {
    version: SETTINGS_VERSION,
    defaultChainId: 1,
    platforms: { etherscan: true, metasleuth: true, blockscout: true, helius: true, trongrid: true },
  }
}

export function normalizeSettings(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CryptoTrackerError('SETTINGS_INVALID', '插件设置文件格式无效')
  }
  const platforms = raw.platforms && typeof raw.platforms === 'object' && !Array.isArray(raw.platforms) ? raw.platforms : {}
  const chainId = raw.defaultChainId === undefined ? 1 : raw.defaultChainId
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new CryptoTrackerError('SETTINGS_INVALID', 'defaultChainId 必须是正整数')
  }
  for (const key of PLATFORM_KEYS) {
    if (platforms[key] !== undefined && typeof platforms[key] !== 'boolean') {
      throw new CryptoTrackerError('SETTINGS_INVALID', `platforms.${key} 必须是布尔值`)
    }
  }
  return {
    version: SETTINGS_VERSION,
    defaultChainId: chainId,
    platforms: {
      etherscan: platforms.etherscan !== false,
      metasleuth: platforms.metasleuth !== false,
      blockscout: platforms.blockscout !== false,
      helius: platforms.helius !== false,
      trongrid: platforms.trongrid !== false,
    },
  }
}

export async function writeJsonAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    await fs.rename(temp, file)
  } catch (error) {
    try { await fs.rm(temp, { force: true }) } catch { /* best-effort cleanup */ }
    throw error
  }
}

export class SettingsStore {
  constructor(file, data = defaultSettings()) {
    this.file = file
    this.queue = Promise.resolve()
    this.data = normalizeSettings(data)
  }

  static async open(file) {
    let data = defaultSettings()
    if (existsSync(file)) {
      try {
        const raw = await fs.readFile(file, 'utf8')
        data = normalizeSettings(JSON.parse(raw))
      } catch {
        try { await fs.rename(file, `${file}.corrupt-${Date.now()}`) } catch { /* keep defaults */ }
      }
    }
    return new SettingsStore(file, data)
  }

  /** Synchronous variant used by the Host apply step before tools register. */
  static loadSync(file) {
    let data = defaultSettings()
    if (existsSync(file)) {
      try {
        data = normalizeSettings(JSON.parse(readFileSync(file, 'utf8')))
      } catch {
        try { renameSync(file, `${file}.corrupt-${Date.now()}`) } catch { /* keep defaults */ }
      }
    }
    return new SettingsStore(file, data)
  }

  get() {
    return structuredClone(this.data)
  }

  async update(patch) {
    const current = this.get()
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new CryptoTrackerError('SETTINGS_INVALID', '设置更新必须是对象')
    }
    const next = { ...current, platforms: { ...current.platforms } }
    if (Object.hasOwn(patch, 'defaultChainId')) {
      if (!Number.isSafeInteger(patch.defaultChainId) || patch.defaultChainId <= 0) {
        throw new CryptoTrackerError('SETTINGS_INVALID', '默认链 ID 必须是正整数')
      }
      next.defaultChainId = patch.defaultChainId
    }
    if (Object.hasOwn(patch, 'platforms')) {
      if (patch.platforms === null || typeof patch.platforms !== 'object' || Array.isArray(patch.platforms)) {
        throw new CryptoTrackerError('SETTINGS_INVALID', 'platforms 必须是对象')
      }
      for (const key of PLATFORM_KEYS) {
        if (Object.hasOwn(patch.platforms, key)) {
          if (typeof patch.platforms[key] !== 'boolean') {
            throw new CryptoTrackerError('SETTINGS_INVALID', `平台 ${key} 的开关必须是布尔值`)
          }
          next.platforms[key] = patch.platforms[key]
        }
      }
    }
    const normalized = normalizeSettings(next)
    const write = this.queue.then(async () => {
      await writeJsonAtomic(this.file, normalized)
      this.data = normalized
    })
    this.queue = write.catch(() => {})
    await write
    return this.get()
  }
}
