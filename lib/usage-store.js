/** Local usage ledger: network calls, MetaSleuth points and provider quota snapshots. */
import fs from 'node:fs'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { dateKeyOffset, localDateKey, localMonthKey } from './util.js'
import { writeJsonAtomic } from './settings-store.js'

export const USAGE_VERSION = 1
export const ETHERSCAN_DAILY_LIMIT = 100000
export const ETHERSCAN_RATE_PER_SECOND = 3
export const BLOCKSCOUT_DAILY_CREDITS = 100000
export const PLATFORM_IDS = ['etherscan', 'metasleuth', 'blockscout', 'defillama', 'goplus', 'helius', 'trongrid', 'mempool', 'crosschain']

export function emptyPlatformStats() {
  return { calls: 0, ok: 0, error: 0, points: 0, cacheHits: 0, durationMs: 0, actions: {} }
}

export function emptyDayStats() {
  return { total: 0, ok: 0, error: 0, cacheHits: 0, byPlatform: {} }
}

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function sanitizePlatform(raw) {
  const out = emptyPlatformStats()
  if (raw === null || typeof raw !== 'object') return out
  out.calls = finiteNonNegative(raw.calls)
  out.ok = finiteNonNegative(raw.ok)
  out.error = finiteNonNegative(raw.error)
  out.points = finiteNonNegative(raw.points)
  out.cacheHits = finiteNonNegative(raw.cacheHits)
  out.durationMs = finiteNonNegative(raw.durationMs)
  if (raw.actions && typeof raw.actions === 'object' && !Array.isArray(raw.actions)) {
    for (const [key, value] of Object.entries(raw.actions)) {
      if (Number.isFinite(value) && value > 0) out.actions[key] = value
    }
  }
  return out
}

function sanitizeDay(raw) {
  const out = emptyDayStats()
  if (raw === null || typeof raw !== 'object') return out
  out.total = finiteNonNegative(raw.total)
  out.ok = finiteNonNegative(raw.ok)
  out.error = finiteNonNegative(raw.error)
  out.cacheHits = finiteNonNegative(raw.cacheHits)
  if (raw.byPlatform && typeof raw.byPlatform === 'object' && !Array.isArray(raw.byPlatform)) {
    for (const platform of PLATFORM_IDS) {
      if (raw.byPlatform[platform] !== undefined) out.byPlatform[platform] = sanitizePlatform(raw.byPlatform[platform])
    }
  }
  return out
}

function emptyData() {
  return { version: USAGE_VERSION, days: {}, quota: { metasleuth: null, blockscout: null }, recent: [] }
}

function sanitizeQuota(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const out = {}
  for (const key of ['limit', 'used', 'remaining', 'resetAt', 'lastCost', 'observedAt', 'rpsLimit']) {
    if (Number.isFinite(raw[key])) out[key] = raw[key]
  }
  return Object.keys(out).length > 0 ? out : null
}

function normalizeData(raw, recentLimit) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== USAGE_VERSION) return emptyData()
  const data = emptyData()
  if (raw.days && typeof raw.days === 'object' && !Array.isArray(raw.days)) {
    for (const [key, value] of Object.entries(raw.days)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) data.days[key] = sanitizeDay(value)
    }
  }
  if (raw.quota && typeof raw.quota === 'object') {
    data.quota.metasleuth = sanitizeQuota(raw.quota.metasleuth)
    data.quota.blockscout = sanitizeQuota(raw.quota.blockscout)
  }
  if (Array.isArray(raw.recent)) {
    data.recent = raw.recent.filter(item => item && typeof item === 'object').slice(0, recentLimit)
  }
  return data
}

export class UsageStore {
  constructor(file, options = {}) {
    this.file = file
    this.now = options.now ?? Date.now
    this.retentionDays = options.retentionDays ?? 90
    this.recentLimit = options.recentLimit ?? 50
    this.queue = Promise.resolve()
    this.sequence = 0
    let loaded = emptyData()
    if (existsSync(file)) {
      try {
        loaded = normalizeData(JSON.parse(fs.readFileSync(file, 'utf8')), this.recentLimit)
      } catch {
        loaded = emptyData()
      }
    }
    this.data = loaded
  }

  async _persist() {
    const snapshot = JSON.parse(JSON.stringify(this.data))
    const task = this.queue.then(() => writeJsonAtomic(this.file, snapshot))
    this.queue = task.catch(() => {})
    return task
  }

  async record(entry) {
    const now = this.now()
    const dayKey = localDateKey(now)
    const platform = PLATFORM_IDS.includes(entry.platform) ? entry.platform : 'etherscan'
    const action = typeof entry.action === 'string' && entry.action.length > 0 ? entry.action : 'unknown'
    let day = this.data.days[dayKey]
    if (!day) day = this.data.days[dayKey] = emptyDayStats()
    let stats = day.byPlatform[platform]
    if (!stats) stats = day.byPlatform[platform] = emptyPlatformStats()
    const ok = entry.ok !== false
    const points = finiteNonNegative(entry.points)
    const durationMs = finiteNonNegative(entry.durationMs)
    day.total += 1
    stats.calls += 1
    if (ok) { day.ok += 1; stats.ok += 1 } else { day.error += 1; stats.error += 1 }
    stats.points += points
    stats.durationMs += durationMs
    stats.actions[action] = (stats.actions[action] ?? 0) + 1

    if (entry.quota && typeof entry.quota === 'object') {
      const q = entry.quota
      const snapshot = { observedAt: now }
      for (const key of ['limit', 'used', 'remaining', 'resetAt', 'rpsLimit']) {
        if (Number.isFinite(q[key])) snapshot[key] = q[key]
      }
      if (Number.isFinite(q.cost)) snapshot.lastCost = q.cost
      this.data.quota[platform] = snapshot
    }

    this.data.recent.unshift({
      id: `${now}-${++this.sequence}`,
      at: now,
      platform,
      action,
      chainId: Number.isFinite(entry.chainId) ? entry.chainId : null,
      ok,
      durationMs,
      points,
      ...(entry.errorCode === undefined ? {} : { errorCode: String(entry.errorCode) }),
    })
    if (this.data.recent.length > this.recentLimit) this.data.recent.length = this.recentLimit
    this._prune(now)
    try { await this._persist() } catch { /* usage persistence must not break a query */ }
  }

  async recordCacheHit(platform, _action) {
    const now = this.now()
    const dayKey = localDateKey(now)
    const key = PLATFORM_IDS.includes(platform) ? platform : 'etherscan'
    let day = this.data.days[dayKey]
    if (!day) day = this.data.days[dayKey] = emptyDayStats()
    let stats = day.byPlatform[key]
    if (!stats) stats = day.byPlatform[key] = emptyPlatformStats()
    day.cacheHits += 1
    stats.cacheHits += 1
    this._prune(now)
    try { await this._persist() } catch { /* best effort */ }
  }

  _prune(now) {
    const cutoff = dateKeyOffset(now, -this.retentionDays)
    for (const key of Object.keys(this.data.days)) {
      if (key < cutoff) delete this.data.days[key]
    }
  }

  _aggregate(prefix) {
    const out = emptyDayStats()
    for (const [key, day] of Object.entries(this.data.days)) {
      if (!key.startsWith(prefix)) continue
      out.total += day.total
      out.ok += day.ok
      out.error += day.error
      out.cacheHits += day.cacheHits
      for (const platform of PLATFORM_IDS) {
        const source = day.byPlatform[platform]
        if (!source) continue
        const target = out.byPlatform[platform] ?? (out.byPlatform[platform] = emptyPlatformStats())
        target.calls += source.calls
        target.ok += source.ok
        target.error += source.error
        target.points += source.points
        target.cacheHits += source.cacheHits
        target.durationMs += source.durationMs
        for (const [action, count] of Object.entries(source.actions)) {
          target.actions[action] = (target.actions[action] ?? 0) + count
        }
      }
    }
    return out
  }

  async reset() {
    this.data = emptyData()
    await this._persist()
    return this.snapshot()
  }

  snapshot() {
    const now = this.now()
    const todayKey = localDateKey(now)
    const today = this.data.days[todayKey] ? sanitizeDay(this.data.days[todayKey]) : emptyDayStats()
    for (const platform of PLATFORM_IDS) {
      if (!today.byPlatform[platform]) today.byPlatform[platform] = emptyPlatformStats()
    }
    const month = this._aggregate(localMonthKey(now))
    const trend = []
    for (let offset = -6; offset <= 0; offset += 1) {
      const key = dateKeyOffset(now, offset)
      const day = this.data.days[key]
      trend.push({
        date: key,
        total: day?.total ?? 0,
        ok: day?.ok ?? 0,
        error: day?.error ?? 0,
        cacheHits: day?.cacheHits ?? 0,
        points: day ? (day.byPlatform.metasleuth?.points ?? 0) : 0,
      })
    }
    const etherscanCalls = today.byPlatform.etherscan.calls
    const meta = this.data.quota.metasleuth
    const blockscout = this.data.quota.blockscout
    return {
      version: USAGE_VERSION,
      generatedAt: now,
      today: { date: todayKey, ...today },
      month: { month: localMonthKey(now), ...month },
      trend,
      quota: {
        etherscan: {
          day: todayKey,
          calls: etherscanCalls,
          limit: ETHERSCAN_DAILY_LIMIT,
          estimatedRemaining: Math.max(0, ETHERSCAN_DAILY_LIMIT - etherscanCalls),
          ratePerSecond: ETHERSCAN_RATE_PER_SECOND,
          estimated: true,
        },
        metasleuth: meta ? { ...meta } : null,
        blockscout: blockscout ? { ...blockscout } : null,
      },
      recent: this.data.recent.slice(0, 12).map(item => ({ ...item })),
      retentionDays: this.retentionDays,
      recentLimit: this.recentLimit,
    }
  }
}
