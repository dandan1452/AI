// Pieces shared by the local back ends: the Electron main process (desktop
// app), the local web server (`npm run serve`) and the plugin's MCP server.
// V0.1 Security Baseline:
// 1. Pure Memory-Only KeyStore (zero disk persistence; destroyed on process exit).
// 2. Strict Official Provider & Hostname Allowlist: V0.1 default mode permits ONLY
//    approved providers (`deepseek`, `doubao-seed`, `doubao-bot`, `doubao`) over HTTPS
//    to their official hostnames (`api.deepseek.com`, `ark.cn-beijing.volces.com`).
//    Unknown provider IDs and unauthenticated proxy requests are strictly rejected.
// 3. Automatic API key redaction guard across logs, errors, and exports.
import type { HttpRequest, SavedKeyInfo } from '../shared/bridge'
import type { ChatGPTAuth, Sealed } from './chatgpt'

interface StoredKey extends Sealed {
  origin: string
}

export const APPROVED_V01_PROVIDERS = new Set(['deepseek', 'doubao-seed', 'doubao-bot', 'doubao'])

/**
 * Official Hostname Allowlist:
 * Maps official V0.1 provider IDs to their strictly permitted HTTPS hostname.
 */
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

export interface AllowlistOptions {
  /**
   * Defaults to `false` in V0.1 production code.
   * Only legacy unit tests for upstream Parallax MCP/OpenAI mocks may pass `true`.
   */
  allowUnlistedProvider?: boolean
}

/**
 * Strictly validates that any request or key configuration uses an approved V0.1 provider,
 * HTTPS protocol, and targets only the official hostname for that provider.
 */
export function assertOfficialHostAllowlist(
  providerId: string,
  targetUrl: string | URL,
  options?: AllowlistOptions,
): URL {
  const cleanId = (providerId ?? '').trim()
  if (!cleanId) {
    throw new Error('安全策略拦截：缺少服务商标识 (providerId)')
  }
  let parsed: URL
  try {
    parsed = typeof targetUrl === 'string' ? new URL(targetUrl) : targetUrl
  } catch {
    throw new Error(`无效的目标 URL: ${String(targetUrl)}`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported URL scheme: ${parsed.protocol}`)
  }
  const requiredHost = expectedOfficialHost(cleanId)
  if (!requiredHost) {
    if (options?.allowUnlistedProvider !== true) {
      throw new Error(
        `安全策略拦截：V0.1 仅允许已批准的官方模型服务商（deepseek / doubao-seed / doubao-bot），已拒绝未知服务商标识 "${cleanId}"`,
      )
    }
    return parsed
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(
      `安全策略拦截：${cleanId} 的 API Key 仅允许通过 HTTPS 加密协议发送至 https://${requiredHost}（拒绝明文协议 ${parsed.protocol}）`,
    )
  }
  if (parsed.hostname.toLowerCase() !== requiredHost) {
    throw new Error(
      `安全策略拦截：${cleanId} 的 API Key 仅允许发送至官方白名单主机 https://${requiredHost}（已拒绝非官方主机 ${parsed.origin}）`,
    )
  }
  return parsed
}

// In-process memory registry so multiple KeyStore instances within the same Node process
// referencing the same logical namespace share memory without ever touching the disk.
const MEMORY_STORES = new Map<string, Record<string, StoredKey>>()
const ACTIVE_RAW_KEYS = new Set<string>()

function registerActiveKey(rawKey: string) {
  const clean = rawKey.trim()
  if (clean.length >= 6) ACTIVE_RAW_KEYS.add(clean)
}

function unregisterActiveKey(rawKey: string) {
  ACTIVE_RAW_KEYS.delete(rawKey.trim())
}

/** Scrubs any known configured API key (length >= 6) or sk-* pattern from text. */
export function redactSecretsFromText(input: string, extraKeys: Iterable<string> = []): string {
  if (!input || typeof input !== 'string') return input
  let out = input
  const candidates = new Set<string>([...ACTIVE_RAW_KEYS, ...extraKeys])
  for (const secret of candidates) {
    if (secret && secret.length >= 6 && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED_API_KEY]')
    }
  }
  // Also redact generic sk- API key patterns (minimum 16 chars after sk-)
  out = out.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]')
  return out
}

export function containsLeakedSecret(input: string, extraKeys: Iterable<string> = []): boolean {
  if (!input || typeof input !== 'string') return false
  const candidates = new Set<string>([...ACTIVE_RAW_KEYS, ...extraKeys])
  for (const secret of candidates) {
    if (secret && secret.length >= 6 && input.includes(secret)) return true
  }
  return /\bsk-[A-Za-z0-9_-]{16,}\b/.test(input)
}

/**
 * Pure Memory-Only KeyStore (V0.1 Security Fix #1, #3, #4 & B-01):
 * API keys are held exclusively in Node process memory and locked to approved V0.1 providers
 * and their official HTTPS hostnames. No `api-keys.json` file is ever read from or written to disk.
 */
export class KeyStore {
  private keys: Record<string, StoredKey>
  private writes: Promise<void> = Promise.resolve()
  private readonly namespace: string
  private readonly seal: (plain: string) => Sealed
  private readonly unseal: (sealed: Sealed) => string
  readonly allowUnlistedProvider: boolean

  constructor(
    file: string,
    seal: (plain: string) => Sealed,
    unseal: (sealed: Sealed) => string,
    options?: AllowlistOptions,
  ) {
    this.namespace = file || ':memory:'
    this.seal = seal
    this.unseal = unseal
    this.allowUnlistedProvider = options?.allowUnlistedProvider === true
    let shared = MEMORY_STORES.get(this.namespace)
    if (!shared) {
      shared = {}
      MEMORY_STORES.set(this.namespace, shared)
    }
    this.keys = shared
  }

  /** Storage mode is strictly memory-only in V0.1. */
  get mode(): 'memory' {
    return 'memory'
  }

  async load(): Promise<void> {
    this.keys = MEMORY_STORES.get(this.namespace) ?? this.keys
  }

  /** Preloads initial API keys from process environment variables into memory only. */
  async loadFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<void> {
    const deepseekKey = env.DEEPSEEK_API_KEY?.trim()
    if (deepseekKey && !/^\$\{[^}]*\}$/.test(deepseekKey)) {
      await this.set('deepseek', deepseekKey, 'https://api.deepseek.com/v1')
    }
    const doubaoKey = env.DOUBAO_ARK_API_KEY?.trim()
    if (doubaoKey && !/^\$\{[^}]*\}$/.test(doubaoKey)) {
      await this.set('doubao-seed', doubaoKey, 'https://ark.cn-beijing.volces.com/api/v3')
      await this.set('doubao-bot', doubaoKey, 'https://ark.cn-beijing.volces.com/api/v3/bots')
    }
  }

  private queue(task: () => Promise<void>): Promise<void> {
    this.writes = this.writes.catch(() => undefined).then(task)
    return this.writes
  }

  /** Synchronizes with the in-process shared memory store (zero disk I/O). */
  refresh(): Promise<void> {
    return this.queue(() => this.load())
  }

  private update(change: (keys: Record<string, StoredKey>) => void): Promise<void> {
    return this.queue(async () => {
      await this.load()
      change(this.keys)
      MEMORY_STORES.set(this.namespace, this.keys)
    })
  }

  list(): SavedKeyInfo[] {
    return Object.entries(this.keys).map(([providerId, k]) => ({
      providerId,
      origin: k.origin,
      encrypted: k.encrypted,
    }))
  }

  async set(providerId: string, key: string, baseUrl: string): Promise<void> {
    if (typeof providerId !== 'string' || !providerId.trim()) throw new Error('Missing provider id')
    if (typeof key !== 'string' || !key.trim()) throw new Error('The API key is empty')
    const parsed = assertOfficialHostAllowlist(providerId, baseUrl, {
      allowUnlistedProvider: this.allowUnlistedProvider,
    })
    const cleanKey = key.trim()
    registerActiveKey(cleanKey)
    const sealed = { ...this.seal(cleanKey), origin: parsed.origin }
    await this.update((keys) => {
      keys[providerId] = sealed
    })
  }

  async remove(providerId: string): Promise<void> {
    await this.update((keys) => {
      const existing = keys[providerId]
      if (existing) {
        try {
          unregisterActiveKey(this.unseal(existing))
        } catch {
          // ignore
        }
      }
      delete keys[providerId]
    })
  }

  /** The key saved for a provider and the origin it is locked to, if any. */
  saved(providerId: string): { key: string; origin: string } | undefined {
    const stored = this.keys[providerId]
    return stored ? { key: this.unseal(stored), origin: stored.origin } : undefined
  }

  /** The key for a request to `url`; refuses any origin other than the one it was saved for and enforces the official host allowlist. */
  keyFor(providerId: string, url: URL): string {
    assertOfficialHostAllowlist(providerId, url, {
      allowUnlistedProvider: this.allowUnlistedProvider,
    })
    const stored = this.keys[providerId]
    if (!stored) throw new Error('No API key is saved for this provider. Add one in Settings → Providers.')
    if (stored.origin !== url.origin) {
      throw new Error(`The saved API key is locked to ${stored.origin}. Save the key again after changing the base URL.`)
    }
    return this.unseal(stored)
  }

  /** Redacts any key stored in this KeyStore from arbitrary text. */
  redactText(text: string): string {
    const ownKeys = Object.values(this.keys).map((k) => {
      try {
        return this.unseal(k)
      } catch {
        return ''
      }
    })
    return redactSecretsFromText(text, ownKeys)
  }

  containsLeakedKey(text: string): boolean {
    const ownKeys = Object.values(this.keys).map((k) => {
      try {
        return this.unseal(k)
      } catch {
        return ''
      }
    })
    return containsLeakedSecret(text, ownKeys)
  }
}

const DROPPED_HEADERS = new Set(['host', 'content-length', 'connection', 'origin', 'referer', 'cookie'])

/**
 * Validates a request from the UI and attaches the right credential after verifying
 * the official provider & hostname allowlist. In default V0.1 strict mode, unauthenticated
 * proxy requests, ChatGPT OAuth requests, and unknown provider IDs are strictly rejected.
 */
export async function prepareUpstream(
  request: HttpRequest,
  keys: KeyStore,
  chatgpt?: ChatGPTAuth,
  options?: AllowlistOptions,
): Promise<{ url: string; init: { method: string; headers: Record<string, string>; body?: string } }> {
  if (!request || typeof request.url !== 'string' || !request.url.trim()) {
    throw new Error('安全策略拦截：缺少上游请求 URL')
  }
  const url = new URL(request.url)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`Unsupported URL scheme: ${url.protocol}`)

  const allowUnlisted = options?.allowUnlistedProvider === true || keys.allowUnlistedProvider === true

  if (!allowUnlisted) {
    if (!request.auth || !request.auth.providerId) {
      throw new Error('安全策略拦截：拒绝未携带官方模型鉴权信息 (auth) 的裸代理请求')
    }
    if (request.auth.source === 'chatgpt') {
      throw new Error('安全策略拦截：V0.1 仅支持 DeepSeek 与火山方舟豆包官方 API（纯内存密钥模式），已禁用 ChatGPT OAuth 代理')
    }
    assertOfficialHostAllowlist(request.auth.providerId, url, { allowUnlistedProvider: false })
  }

  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const lower = name.toLowerCase()
    if (!DROPPED_HEADERS.has(lower)) headers[lower] = value
  }
  if (request.auth?.source === 'chatgpt') {
    if (!chatgpt) throw new Error('ChatGPT sign-in is disabled in V0.1.')
    // OAuth tokens from Sign in with ChatGPT only ever go to the OpenAI API.
    if (url.origin !== chatgpt.apiOrigin) throw new Error(`ChatGPT sign-in only works with ${chatgpt.apiOrigin}.`)
    headers.authorization = `Bearer ${await chatgpt.accessToken(request.auth.providerId)}`
  } else if (request.auth) {
    assertOfficialHostAllowlist(request.auth.providerId, url, { allowUnlistedProvider: allowUnlisted })
    headers[request.auth.header.toLowerCase()] = (request.auth.prefix ?? '') + keys.keyFor(request.auth.providerId, url)
  }
  return { url: url.href, init: { method: request.method || 'GET', headers, body: request.body } }
}
