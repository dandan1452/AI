// Chat Completions over raw HTTP. Covers DeepSeek official API, Volcengine Ark
// (Doubao seed_model /api/v3/chat/completions and bot_assistant /api/v3/bots/chat/completions),
// and OpenAI-compatible endpoints.
import type { AuthSpec } from '../../../../shared/bridge'
import { abortError, describeHttpError, httpFetch, isAbortError } from '../http'
import { redactSecrets } from '../keys'
import { runtime } from '../platform'
import { parseSSE, textChunks } from '../sse'
import type { ModelInfo, ProviderConfig } from '../types'
import { ProviderError, type ChatRequest, type ChatResult, type ProviderAdapter, type StreamHandlers } from './types'

function endpoint(provider: ProviderConfig, path: string): string {
  if (!provider.baseUrl) throw new ProviderError(`请先在「设置 → 模型连接」中为 ${provider.name} 配置接口地址 (Base URL)。`)
  return provider.baseUrl.replace(/\/+$/, '') + path
}

function auth(provider: ProviderConfig): AuthSpec | undefined {
  return provider.requiresKey ? { providerId: provider.id, header: 'authorization', prefix: 'Bearer ' } : undefined
}

interface StreamChunk {
  model?: string
  choices?: Array<{
    delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }
    finish_reason?: string | null
  }>
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
  error?: { message?: string; code?: string; type?: string } | string
}

function connectionError(provider: ProviderConfig, err: unknown): ProviderError {
  const reason = redactSecrets(err instanceof Error ? err.message : String(err))
  const hint =
    runtime === 'web' && typeof window !== 'undefined'
      ? '（提示：浏览器直接请求可能受跨域 CORS 限制，建议通过本地服务模式运行）'
      : ''
  return new ProviderError(`无法连接到 ${provider.baseUrl}: ${reason}${hint}`)
}

export function isVolcengineArkProvider(provider: ProviderConfig): boolean {
  return (
    provider.id.startsWith('doubao') ||
    provider.presetId?.startsWith('doubao') === true ||
    provider.baseUrl.includes('ark.cn-beijing.volces.com')
  )
}

/**
 * Active connection probe for DeepSeek and Volcengine Ark (seed_model & bot_assistant).
 * Sends a minimal chat completion request so providers that do not expose `GET /models`
 * (such as `/api/v3/bots/chat/completions`) can still verify key validity, model/endpoint ID,
 * and quota/billing status (401/402/404/429/AccountOverdueError).
 */
export async function testProviderConnection(
  provider: ProviderConfig,
  modelId?: string,
  signal?: AbortSignal,
): Promise<{
  ok: boolean
  statusText: string
  modelId: string
  requestedModelId: string
  actualModelId: string
}> {
  const targetModel =
    modelId?.trim() ||
    provider.models.find((m) => !m.hidden)?.id ||
    provider.models[0]?.id ||
    (provider.id.startsWith('doubao-bot') ? 'bot-20260101000000-demo' : 'deepseek-flash')

  let response: Response
  try {
    response = await httpFetch(endpoint(provider, '/chat/completions'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
      }),
      auth: auth(provider),
      signal,
    })
  } catch (err) {
    if (isAbortError(err)) throw abortError()
    if (err instanceof ProviderError) throw err
    throw connectionError(provider, err)
  }

  if (!response.ok) {
    throw new ProviderError(await describeHttpError(response), response.status)
  }

  const data = (await response.json().catch(() => ({}))) as { model?: string }
  const actualModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : targetModel

  return {
    ok: true,
    requestedModelId: targetModel,
    actualModelId: actualModel,
    modelId: actualModel,
    statusText: `连接成功：请求模型/接入点 ${targetModel}，服务端实际响应模型标识: ${actualModel}`,
  }
}

export const openaiAdapter: ProviderAdapter = {
  async stream(request: ChatRequest, handlers: StreamHandlers): Promise<ChatResult> {
    const { provider, model } = request
    const messages = [
      ...(request.system ? [{ role: 'system', content: request.system }] : []),
      ...request.messages.map((m) => ({ role: m.role, content: m.content })),
    ]
    const body: Record<string, unknown> = { model: model.id, messages, stream: true }
    if (request.temperature != null) body.temperature = request.temperature
    const tokensParam =
      provider.maxTokensParam && provider.maxTokensParam !== 'none'
        ? provider.maxTokensParam
        : provider.id === 'deepseek' || provider.id.startsWith('doubao')
          ? 'max_tokens'
          : 'none'
    if (tokensParam !== 'none' && request.maxOutputTokens > 0) {
      body[tokensParam] = request.maxOutputTokens
    }
    if (provider.includeUsage && !provider.baseUrl.includes('/api/v3/bots')) {
      body.stream_options = { include_usage: true }
    }

    let response: Response
    try {
      response = await httpFetch(endpoint(provider, '/chat/completions'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        auth: auth(provider),
        signal: request.signal,
      })
    } catch (err) {
      if (isAbortError(err)) throw abortError()
      if (err instanceof ProviderError) throw err
      throw connectionError(provider, err)
    }
    if (!response.ok) throw new ProviderError(await describeHttpError(response), response.status)
    if (!response.body) throw new ProviderError(`${provider.name} 返回了空响应体。`)

    const result: ChatResult = {}
    try {
      for await (const event of parseSSE(textChunks(response.body))) {
        if (event.data === '[DONE]') break
        let chunk: StreamChunk
        try {
          chunk = JSON.parse(event.data) as StreamChunk
        } catch {
          continue
        }
        if (chunk.error) {
          const message = typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? 'Unknown error')
          const code = typeof chunk.error === 'object' && chunk.error ? chunk.error.code : undefined
          throw new ProviderError(`${provider.name}: ${redactSecrets(message)}`, undefined, code)
        }
        if (typeof chunk.model === 'string' && chunk.model.trim()) {
          result.servedBy = chunk.model.trim()
        }
        const choice = chunk.choices?.[0]
        const delta = choice?.delta
        if (delta) {
          if (delta.content) handlers.onText(delta.content)
          const reasoning = delta.reasoning_content ?? delta.reasoning
          if (reasoning) handlers.onReasoning(reasoning)
        }
        if (choice?.finish_reason) result.stopReason = choice.finish_reason
        if (chunk.usage) {
          result.inputTokens = chunk.usage.prompt_tokens
          result.outputTokens = chunk.usage.completion_tokens
        }
      }
    } catch (err) {
      if (isAbortError(err) || request.signal.aborted) throw abortError()
      throw err
    }
    if (result.stopReason === 'length') result.notice = '回复已达到最大输出 Token 限制。'
    if (result.stopReason === 'content_filter') result.notice = '服务商安全策略过滤了部分回复内容。'
    return result
  },

  async listModels(provider: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]> {
    // Volcengine Ark /api/v3/bots does not implement GET /models; return configured models instead of throwing 404.
    if (provider.baseUrl.includes('/api/v3/bots')) {
      return provider.models.map((m) => ({ ...m }))
    }
    let response: Response
    try {
      response = await httpFetch(endpoint(provider, '/models'), {
        headers: { accept: 'application/json' },
        auth: auth(provider),
        signal,
      })
    } catch (err) {
      if (isAbortError(err)) throw abortError()
      if (err instanceof ProviderError) throw err
      throw connectionError(provider, err)
    }
    if (!response.ok) throw new ProviderError(await describeHttpError(response), response.status)
    const json = (await response.json()) as unknown
    const record = json as { data?: unknown; models?: unknown }
    const items = (Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : Array.isArray(json) ? json : []) as Array<Record<string, unknown>>
    const filter = provider.modelFilter ? new RegExp(provider.modelFilter, 'i') : null
    const seen = new Set<string>()
    const models: ModelInfo[] = []
    for (const item of items) {
      const rawId = String(item.id ?? item.name ?? '')
      const id = rawId.replace(/^models\//, '')
      if (!id || seen.has(id) || (filter && !filter.test(id))) continue
      seen.add(id)
      const name = typeof item.name === 'string' && item.name !== rawId ? item.name : undefined
      const display = typeof item.display_name === 'string' ? item.display_name : name
      models.push({ id, label: display })
    }
    return models.sort((a, b) => a.id.localeCompare(b.id))
  },
}
