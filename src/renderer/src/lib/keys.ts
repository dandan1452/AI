// API key storage (V0.1 Pure Memory-Only Security Mode).
// Keys are NEVER persisted to disk or browser localStorage.
// When connected to the local Parallax server or desktop main process, keys live
// in the backend's in-memory KeyStore; otherwise they live in a private in-memory Map
// for the current page session only and are destroyed when the tab closes.
import { bridge } from './platform'

const LEGACY_WEB_KEYS = 'parallax:keys'

export const APPROVED_V01_PROVIDERS = new Set(['deepseek', 'doubao-seed', 'doubao-bot', 'doubao'])

export const OFFICIAL_HOST_ALLOWLIST: Record<string, string> = {
  deepseek: 'api.deepseek.com',
  'doubao-seed': 'ark.cn-beijing.volces.com',
  'doubao-bot': 'ark.cn-beijing.volces.com',
  doubao: 'ark.cn-beijing.volces.com',
}

export function expectedOfficialHost(providerId: string): string | undefined {
  const clean = providerId.trim().toLowerCase()
  if (APPROVED_V01_PROVIDERS.has(clean)) return OFFICIAL_HOST_ALLOWLIST[clean]
  return undefined
}

export function assertOfficialHost(
  providerId: string,
  rawUrl: string,
  options?: { allowUnlistedProvider?: boolean },
): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`无效的接口地址: ${rawUrl}`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`不支持的协议: ${parsed.protocol}`)
  }
  const requiredHost = expectedOfficialHost(providerId)
  const allowUnlisted = options?.allowUnlistedProvider === true

  if (!requiredHost) {
    if (!allowUnlisted) {
      throw new Error(
        `安全策略拦截：V0.1 仅允许已批准的官方模型服务商（deepseek / doubao-seed / doubao-bot），已拒绝未知服务商标识 "${providerId}"`,
      )
    }
    return parsed
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(
      `安全策略拦截：${providerId} 的 API Key 仅允许通过 HTTPS 加密协议发送至 https://${requiredHost}（已拒绝 ${parsed.protocol}）`,
    )
  }
  if (parsed.hostname.toLowerCase() !== requiredHost) {
    throw new Error(
      `安全策略拦截：${providerId} 的 API Key 仅允许发送至官方白名单主机 https://${requiredHost}（已拒绝非官方主机 ${parsed.origin}）`,
    )
  }
  return parsed
}

// Private in-memory store for browser-only fallback (never touches localStorage)
const memoryKeys = new Map<string, { key: string; origin: string }>()
const knownSecrets = new Set<string>()

function purgeLegacyLocalStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEGACY_WEB_KEYS)
    }
  } catch {
    // ignore
  }
}

purgeLegacyLocalStorage()

/** Provider id -> origin the key is locked to. */
export async function listSavedKeys(): Promise<Record<string, string>> {
  purgeLegacyLocalStorage()
  if (bridge) {
    const saved = await bridge.keys.list()
    return Object.fromEntries(saved.map((k) => [k.providerId, k.origin]))
  }
  return Object.fromEntries([...memoryKeys.entries()].map(([id, entry]) => [id, entry.origin]))
}

export async function saveKey(providerId: string, key: string, baseUrl: string): Promise<void> {
  purgeLegacyLocalStorage()
  const cleanKey = key.trim()
  if (!cleanKey) throw new Error('API Key 不能为空')
  const parsed = assertOfficialHost(providerId, baseUrl)
  if (cleanKey.length >= 6) knownSecrets.add(cleanKey)
  if (bridge) {
    await bridge.keys.set(providerId, cleanKey, baseUrl)
    return
  }
  memoryKeys.set(providerId, { key: cleanKey, origin: parsed.origin })
}

export async function removeKey(providerId: string): Promise<void> {
  purgeLegacyLocalStorage()
  const existing = memoryKeys.get(providerId)
  if (existing) knownSecrets.delete(existing.key)
  memoryKeys.delete(providerId)
  if (bridge) {
    await bridge.keys.remove(providerId)
  }
}

/** Browser-only fallback: retrieves key locked to the target URL's origin and allowlist. */
export function webKey(providerId: string, targetUrl?: string): string | undefined {
  if (targetUrl) assertOfficialHost(providerId, targetUrl)
  const entry = memoryKeys.get(providerId)
  if (!entry) return undefined
  if (targetUrl) {
    const parsed = new URL(targetUrl)
    if (entry.origin && entry.origin !== parsed.origin) {
      throw new Error(`该 API Key 已绑定至 ${entry.origin}，拒绝发送至 ${parsed.origin}`)
    }
  }
  return entry.key
}

/** Scrubs any configured API key (length >= 6) or sk-* token from chat history / export strings. */
export function redactSecrets(text: string): string {
  if (!text || typeof text !== 'string') return text
  let out = text
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6 && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED_API_KEY]')
    }
  }
  for (const { key } of memoryKeys.values()) {
    if (key && key.length >= 6 && out.includes(key)) {
      out = out.split(key).join('[REDACTED_API_KEY]')
    }
  }
  out = out.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]')
  return out
}

export function containsLeakedKey(text: string): boolean {
  if (!text || typeof text !== 'string') return false
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6 && text.includes(secret)) return true
  }
  for (const { key } of memoryKeys.values()) {
    if (key && key.length >= 6 && text.includes(key)) return true
  }
  return /\bsk-[A-Za-z0-9_-]{16,}\b/.test(text)
}
