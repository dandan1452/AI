// One fetch-shaped function for both builds. On the desktop / local server the request is
// proxied through the backend, which attaches the API key; in the browser fallback
// it is a plain fetch with the key read from in-memory session storage.
// Both paths strictly enforce the official hostname allowlist before attaching credentials.
import type { AuthSpec, HttpEvent } from '../../../shared/bridge'
import { assertOfficialHost, redactSecrets, webKey } from './keys'
import { bridge, newId } from './platform'

export interface HttpOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  auth?: AuthSpec
  signal?: AbortSignal
}

export function abortError(): DOMException {
  return new DOMException('The request was stopped.', 'AbortError')
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && (err.name === 'AbortError' || err.name === 'APIUserAbortError'))
  )
}

export type Transport = (url: string, options: HttpOptions) => Promise<Response>

let transport: Transport | null = null
let transportAllowUnlisted = false

/**
 * Replaces the network layer. The Parallax plugin (an MCP server running in
 * Node) reuses the provider adapters and attaches API keys itself.
 */
export function setTransport(next: Transport | null, options?: { allowUnlistedProvider?: boolean }) {
  transport = next
  transportAllowUnlisted = options?.allowUnlistedProvider === true
}

export async function httpFetch(url: string, options: HttpOptions = {}): Promise<Response> {
  if (options.auth && options.auth.source !== 'chatgpt') {
    assertOfficialHost(options.auth.providerId, url, {
      allowUnlistedProvider: transport !== null && transportAllowUnlisted,
    })
  }
  if (transport) return transport(url, options)
  return bridge ? desktopFetch(url, options) : webFetch(url, options)
}

async function webFetch(url: string, options: HttpOptions): Promise<Response> {
  const headers = { ...options.headers }
  if (options.auth) {
    assertOfficialHost(options.auth.providerId, url)
    const key = webKey(options.auth.providerId, url)
    if (!key) throw new Error('尚未配置该服务商的 API Key，请前往「设置 → 模型连接」填入密钥。')
    headers[options.auth.header] = (options.auth.prefix ?? '') + key
  }
  return fetch(url, { method: options.method ?? 'GET', headers, body: options.body, signal: options.signal })
}

type Listener = (event: HttpEvent) => void
const listeners = new Map<string, Listener>()
let unsubscribe: (() => void) | null = null

function ensureSubscribed() {
  if (!unsubscribe && bridge) {
    unsubscribe = bridge.http.onEvent((event) => listeners.get(event.id)?.(event))
  }
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304])

function desktopFetch(url: string, options: HttpOptions): Promise<Response> {
  const api = bridge!
  ensureSubscribed()
  const id = newId()
  const encoder = new TextEncoder()

  return new Promise<Response>((resolve, reject) => {
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    let settled = false

    const onAbort = () => void api.http.abort(id)
    const cleanup = () => {
      listeners.delete(id)
      options.signal?.removeEventListener('abort', onAbort)
    }

    listeners.set(id, (event) => {
      switch (event.type) {
        case 'head': {
          const body = NULL_BODY_STATUS.has(event.status)
            ? null
            : new ReadableStream<Uint8Array>({
                start(c) {
                  controller = c
                },
                cancel() {
                  void api.http.abort(id)
                },
              })
          settled = true
          resolve(new Response(body, { status: event.status, statusText: event.statusText, headers: event.headers }))
          break
        }
        case 'data':
          controller?.enqueue(encoder.encode(event.chunk))
          break
        case 'end':
          controller?.close()
          cleanup()
          break
        case 'error': {
          const err = event.aborted ? abortError() : Object.assign(new TypeError(redactSecrets(event.message)), { code: event.code })
          if (!settled) {
            settled = true
            reject(err)
          } else {
            controller?.error(err)
          }
          cleanup()
          break
        }
      }
    })

    if (options.signal?.aborted) {
      cleanup()
      reject(abortError())
      return
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    api.http
      .start({
        id,
        url,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        body: options.body,
        auth: options.auth,
      })
      .catch((err: unknown) => {
        if (!settled) {
          settled = true
          reject(err instanceof Error ? err : new Error(String(err)))
        }
        cleanup()
      })
  })
}

/** Adapts httpFetch to the `fetch` signature that SDK clients accept. */
export function fetchWithAuth(auth: AuthSpec | undefined): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value
    })
    const raw = init?.body
    const body = raw == null ? undefined : typeof raw === 'string' ? raw : await new Response(raw).text()
    return httpFetch(url, { method: init?.method ?? 'GET', headers, body, auth, signal: init?.signal ?? undefined })
  }
}

/** Reads an error response into a clear diagnostic message with accurate error classification (401/402/404/429/AccountOverdueError). */
export async function describeHttpError(response: Response): Promise<string> {
  let detail = ''
  let errorCode = ''
  try {
    const text = await response.text()
    try {
      const json = JSON.parse(text) as Record<string, unknown>
      const error = json.error as Record<string, unknown> | string | undefined
      if (typeof error === 'object' && error !== null) {
        errorCode = String(error.code ?? error.type ?? '')
      }
      detail =
        (typeof error === 'string' ? error : (error?.message as string | undefined)) ??
        (json.message as string | undefined) ??
        (typeof json.detail === 'string' ? json.detail : '') ??
        ''
    } catch {
      detail = text.slice(0, 300)
    }
  } catch {
    // Body unreadable; fall back to the status line.
  }

  detail = redactSecrets(detail)
  const combined = `${errorCode} ${detail}`.toLowerCase()

  if (
    response.status === 402 ||
    combined.includes('accountoverdueerror') ||
    combined.includes('overdue') ||
    combined.includes('insufficient_quota') ||
    combined.includes('insufficient_balance') ||
    combined.includes('balance')
  ) {
    return `额度不足或账户欠费 (${response.status}${errorCode ? ` ${errorCode}` : ''})：请检查服务商账户余额或免费额度${detail ? ` — ${detail}` : ''}`
  }

  if (response.status === 401 || response.status === 403 || combined.includes('authentication') || combined.includes('invalid_api_key')) {
    return `The provider rejected the API key / 鉴权失败 (${response.status}${errorCode ? ` ${errorCode}` : ''})：API Key 无效、已过期或无权访问该接入点${detail ? `: ${detail}` : ''}`
  }

  if (response.status === 429 || combined.includes('ratelimit') || combined.includes('setlimitexceeded')) {
    return `请求频率或配额超限 (429${errorCode ? ` ${errorCode}` : ''})：已触发限流或安全体验配额上限${detail ? ` — ${detail}` : ''}`
  }

  if (response.status === 404 || combined.includes('notfound') || combined.includes('does not exist')) {
    return `模型或推理接入点不存在 (404${errorCode ? ` ${errorCode}` : ''})：请确认模型 ID（如 ep-xxxx 或 bot-xxxx）与接入模式匹配${detail ? ` — ${detail}` : ''}`
  }

  const prefix = 'Request failed'
  return `${prefix} (${response.status}${response.statusText ? ` ${response.statusText}` : ''})${detail ? `: ${detail}` : ''}`
}
