import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isRunning, respond, sendPrompt, stop } from './engine'
import { setTransport } from './http'
import { assertOfficialHost, redactSecrets, saveKey } from './keys'
import { systemPromptFor } from './prompt'
import { openaiAdapter, testProviderConnection } from './providers/openai'
import { defaultProviders } from './providers/presets'
import { exportSnapshot, scrubSessionSecrets, useStore } from '../store'

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  })
}

describe('V0.1 Models, Group Chat, Interjection & History Scrubbing Suite (Tests D, E, F & B-03)', () => {
  const upstreamCalls: Array<{ url: string; body?: string }> = []
  let customUpstreamHandler: ((url: string, body?: string) => Promise<Response>) | null = null

  beforeEach(() => {
    upstreamCalls.length = 0
    customUpstreamHandler = null
    setTransport(null)
  })

  afterEach(() => {
    setTransport(null)
  })

  // =========================================================================
  // 测试 D：DeepSeek 2026 模型与火山方舟双模式适配、服务端真实模型标识解析及 401/402/429 错误分类
  // =========================================================================
  describe('测试 D：DeepSeek 2026 模型与火山方舟双模式适配及错误分类', () => {
    it('configures strictly 2026 DeepSeek models (no legacy deepseek-chat), parses actual server model ID, and classifies 401/402/429', async () => {
      expect(() => assertOfficialHost('other', 'https://attacker.example/v1')).toThrow(/仅允许已批准的官方模型服务商.*other/)
      expect(() => assertOfficialHost('deepseek', 'https://attacker.example/v1')).toThrow(/api\.deepseek\.com/)
      expect(() => assertOfficialHost('doubao-bot', 'https://attacker.example/api/v3/bots')).toThrow(/ark\.cn-beijing\.volces\.com/)

      const builtIns = defaultProviders()
      const deepseek = builtIns.find((p) => p.id === 'deepseek')!
      const doubaoSeed = builtIns.find((p) => p.id === 'doubao-seed')!
      const doubaoBot = builtIns.find((p) => p.id === 'doubao-bot')!

      expect(deepseek).toBeDefined()
      expect(deepseek.baseUrl).toBe('https://api.deepseek.com/v1')
      expect(deepseek.maxTokensParam).toBe('max_tokens')
      expect(deepseek.models.map((m) => m.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
      expect(deepseek.models.map((m) => m.id)).not.toContain('deepseek-chat')

      expect(doubaoSeed).toBeDefined()
      expect(doubaoSeed.baseUrl).toBe('https://ark.cn-beijing.volces.com/api/v3')
      expect(doubaoSeed.maxTokensParam).toBe('max_tokens')
      expect(doubaoSeed.models.map((m) => m.id)).toEqual([
        'doubao-seed-2-1-lite-260915',
        'doubao-seed-2-1-pro-260915',
        'doubao-seed-1-6-250615',
      ])

      expect(doubaoBot).toBeDefined()
      expect(doubaoBot.baseUrl).toBe('https://ark.cn-beijing.volces.com/api/v3/bots')
      expect(doubaoBot.maxTokensParam).toBe('max_tokens')

      setTransport(async (url, options) => {
        upstreamCalls.push({ url, body: options.body })
        if (customUpstreamHandler) return customUpstreamHandler(url, options.body)
        return sseResponse([
          `data: ${JSON.stringify({ model: 'deepseek-v4.1-flash-202602', choices: [{ delta: { reasoning_content: '思考中' } }] })}\n\n`,
          `data: ${JSON.stringify({ model: 'deepseek-v4.1-flash-202602', choices: [{ delta: { content: '官方接口流式回复' }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      })

      // 1. DeepSeek 2026 deepseek-flash streaming call + servedBy actual model extraction
      let streamedText = ''
      let streamedReasoning = ''
      const streamRes = await openaiAdapter.stream(
        {
          provider: deepseek,
          model: { id: 'deepseek-flash' },
          messages: [{ role: 'user', content: '你好' }],
          temperature: null,
          maxOutputTokens: 1024,
          signal: new AbortController().signal,
        },
        {
          onText: (t) => (streamedText += t),
          onReasoning: (r) => (streamedReasoning += r),
        },
      )
      expect(upstreamCalls.at(-1)?.url).toBe('https://api.deepseek.com/v1/chat/completions')
      expect(JSON.parse(upstreamCalls.at(-1)!.body!).model).toBe('deepseek-flash')
      expect(JSON.parse(upstreamCalls.at(-1)!.body!).max_tokens).toBe(1024)
      expect(streamedReasoning).toBe('思考中')
      expect(streamedText).toBe('官方接口流式回复')
      expect(streamRes.servedBy).toBe('deepseek-v4.1-flash-202602')

      // Verify testProviderConnection parses actual `data.model` from upstream JSON response
      customUpstreamHandler = async () =>
        new Response(JSON.stringify({ id: 'chatcmpl-1', model: 'doubao-seed-2-1-pro-260915-actual' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      const probeResult = await testProviderConnection(doubaoSeed, 'ep-20260309-custom')
      expect(probeResult.ok).toBe(true)
      expect(probeResult.requestedModelId).toBe('ep-20260309-custom')
      expect(probeResult.actualModelId).toBe('doubao-seed-2-1-pro-260915-actual')
      expect(probeResult.statusText).toContain('请求模型/接入点 ep-20260309-custom')
      expect(probeResult.statusText).toContain('服务端实际响应模型标识: doubao-seed-2-1-pro-260915-actual')
      customUpstreamHandler = null

      // 2. Volcengine Ark seed_model (/api/v3/chat/completions)
      await openaiAdapter.stream(
        {
          provider: doubaoSeed,
          model: { id: 'doubao-seed-2-1-lite-260915' },
          messages: [{ role: 'user', content: '你好豆包基础模型' }],
          temperature: null,
          maxOutputTokens: 1024,
          signal: new AbortController().signal,
        },
        { onText: () => undefined, onReasoning: () => undefined },
      )
      expect(upstreamCalls.at(-1)?.url).toBe('https://ark.cn-beijing.volces.com/api/v3/chat/completions')
      expect(JSON.parse(upstreamCalls.at(-1)!.body!).model).toBe('doubao-seed-2-1-lite-260915')
      expect(JSON.parse(upstreamCalls.at(-1)!.body!).max_tokens).toBe(1024)

      // 3. Volcengine Ark bot_assistant (/api/v3/bots/chat/completions)
      await openaiAdapter.stream(
        {
          provider: doubaoBot,
          model: { id: 'bot-20260309-arkbot' },
          messages: [{ role: 'user', content: '你好豆包智能体' }],
          temperature: null,
          maxOutputTokens: 1024,
          signal: new AbortController().signal,
        },
        { onText: () => undefined, onReasoning: () => undefined },
      )
      expect(upstreamCalls.at(-1)?.url).toBe('https://ark.cn-beijing.volces.com/api/v3/bots/chat/completions')
      expect(JSON.parse(upstreamCalls.at(-1)!.body!).model).toBe('bot-20260309-arkbot')
      expect(JSON.parse(upstreamCalls.at(-1)!.body!).max_tokens).toBe(1024)

      // 4. Error classification: 401, 402 AccountOverdueError, 429 RateLimit
      customUpstreamHandler = async () =>
        new Response(JSON.stringify({ error: { code: 'AuthenticationError', message: 'Invalid API key' } }), { status: 401 })
      await expect(testProviderConnection(deepseek, 'deepseek-flash')).rejects.toThrow(/鉴权失败.*401/)

      customUpstreamHandler = async () =>
        new Response(
          JSON.stringify({ error: { code: 'AccountOverdueError', message: 'The account has an overdue balance' } }),
          { status: 402 },
        )
      await expect(testProviderConnection(doubaoSeed, 'doubao-seed-2-1-lite-260915')).rejects.toThrow(/额度不足或账户欠费.*AccountOverdueError/)

      customUpstreamHandler = async () =>
        new Response(JSON.stringify({ error: { code: 'RateLimitReached', message: 'Too many requests' } }), { status: 429 })
      await expect(testProviderConnection(doubaoBot, 'bot-20260309-arkbot')).rejects.toThrow(/请求频率或配额超限.*429/)
    })
  })

  // =========================================================================
  // 测试 E & B-03：群聊上下文互读、顺序调整、中途插话打断与迟到流隔离、超时与轮数熔断
  // =========================================================================
  describe('测试 E & B-03：群聊上下文互读、中途插话打断 (Mid-Stream Interjection)、超时与轮数熔断', () => {
    it('supports cross-reading, reordering, duplicate speaker slots, mid-round Abort stop, timeout, and session call fuse', async () => {
      const state = useStore.getState()
      await state.finishHydration()
      // Default showMetrics is false and default maxSessionCalls is 120 (P0-4)
      expect(useStore.getState().settings.showMetrics).toBe(false)
      expect(useStore.getState().settings.group.maxSessionCalls).toBe(120)

      await saveKey('deepseek', 'sk-deepseek-group-test-key', 'https://api.deepseek.com/v1')
      await saveKey('doubao-seed', 'ark-doubao-group-test-key', 'https://ark.cn-beijing.volces.com/api/v3')
      await state.refreshKeys()

      const sessionId = state.createSession({
        kind: 'group',
        models: [
          { providerId: 'deepseek', modelId: 'deepseek-flash' },
          { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
        ],
        placement: 'replace',
      })

      // Configure personas and verify identity honesty guard in systemPromptFor
      const initialParticipants = useStore.getState().sessions[sessionId].participants
      useStore.getState().updateParticipant(sessionId, initialParticipants[0].id, {
        name: 'DeepSeek架构师',
        style: '严谨犀利',
        character: '关注系统边界',
        verbosity: 'concise',
      })
      useStore.getState().updateParticipant(sessionId, initialParticipants[1].id, {
        name: '豆包产品官',
        style: '温和务实',
        character: '关注用户体验',
        verbosity: 'detailed',
      })

      const updatedSession = useStore.getState().sessions[sessionId]
      const sysPrompt = systemPromptFor(updatedSession, updatedSession.participants[0], useStore.getState().settings)!
      expect(sysPrompt).toContain('严谨犀利')
      expect(sysPrompt).toContain('【身份诚实守卫】')
      expect(sysPrompt).toContain('deepseek-flash')

      // Test reordering and duplicate speaker slot (so a model speaks twice in a single round)
      useStore.getState().moveParticipant(sessionId, initialParticipants[1].id, 'left')
      expect(useStore.getState().sessions[sessionId].participants.map((p) => p.name)).toEqual(['豆包产品官', 'DeepSeek架构师'])

      useStore.getState().duplicateParticipant(sessionId, initialParticipants[0].id)
      const threeSlots = useStore.getState().sessions[sessionId].participants
      expect(threeSlots).toHaveLength(3)
      expect(threeSlots[1].modelId).toBe('deepseek-flash')
      expect(threeSlots[2].modelId).toBe('deepseek-flash')

      // Remove the 3rd duplicate slot to test 2-round cross-reading between 豆包产品官 and DeepSeek架构师
      useStore.getState().removeParticipant(sessionId, threeSlots[2].id)

      const seenPrompts: Array<{ model: string; maxTokens?: number; messages: Array<{ role: string; content: string }> }> = []
      setTransport(async (_url, options) => {
        const body = JSON.parse(options.body ?? '{}') as {
          model: string
          max_tokens?: number
          messages: Array<{ role: string; content: string }>
        }
        seenPrompts.push({ model: body.model, maxTokens: body.max_tokens, messages: body.messages })
        const replyText =
          body.model === 'doubao-seed-2-1-lite-260915'
            ? `豆包观点(第${seenPrompts.length}次发言)`
            : `DeepSeek回应(第${seenPrompts.length}次发言)`
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: replyText }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      })

      useStore.getState().addMessage(sessionId, {
        id: 'u1',
        role: 'user',
        content: '请讨论微前端架构的利弊',
        createdAt: Date.now(),
      })
      await respond(sessionId, { rounds: 2 })

      // 2 participants * 2 rounds = 4 turns
      expect(seenPrompts).toHaveLength(4)
      expect(seenPrompts[0].model).toBe('doubao-seed-2-1-lite-260915')
      expect(seenPrompts[0].maxTokens).toBe(400)
      expect(seenPrompts[1].model).toBe('deepseek-flash')
      expect(seenPrompts[1].maxTokens).toBe(400)
      // Turn 2 (DeepSeek) MUST see Turn 1 (豆包产品官)'s message in its user transcript!
      expect(seenPrompts[1].messages.at(-1)?.content).toContain('[豆包产品官]: 豆包观点(第1次发言)')
      // Turn 3 (豆包产品官 round 2) MUST see Turn 2 (DeepSeek架构师)'s reply!
      expect(seenPrompts[2].messages.at(-1)?.content).toContain('[DeepSeek架构师]: DeepSeek回应(第2次发言)')

      // Verify mid-stream Abort (`stop(sessionId)`) stops current and remaining rounds
      let callCountOnAbort = 0
      setTransport(async (_url, options) => {
        callCountOnAbort++
        setTimeout(() => stop(sessionId), 20)
        return new Promise<Response>((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(new DOMException('The request was stopped.', 'AbortError'))
          })
        })
      })
      await respond(sessionId, { rounds: 3 })
      expect(callCountOnAbort).toBe(1)
      expect(useStore.getState().sessions[sessionId].messages.at(-1)?.status).toBe('stopped')

      // Verify per-request timeout stops stalled upstream call
      useStore.getState().updateGroupSettings({ requestTimeoutMs: 50 })
      let callCountOnTimeout = 0
      setTransport(async (_url, options) => {
        callCountOnTimeout++
        return new Promise<Response>((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(new DOMException('The request was stopped.', 'AbortError'))
          })
        })
      })
      await respond(sessionId, { rounds: 2 })
      expect(callCountOnTimeout).toBe(1)
      expect(useStore.getState().sessions[sessionId].messages.at(-1)?.errorCode).toBe('request_timeout')
      useStore.getState().updateGroupSettings({ requestTimeoutMs: 60000 })

      // Verify session call limit circuit breaker (fuse)
      useStore.getState().updateGroupSettings({ maxSessionCalls: 6 })
      await respond(sessionId, { rounds: 3 })
      const lastMsg = useStore.getState().sessions[sessionId].messages.at(-1)!
      expect(lastMsg.errorCode).toBe('session_call_limit_exceeded')
      expect(lastMsg.error).toContain('安全熔断')
      useStore.getState().updateGroupSettings({ maxSessionCalls: 120 })
    })

    it('[B-03] supports mid-discussion user interjection while streaming and isolates late chunks via epoch guard', async () => {
      const state = useStore.getState()
      await state.finishHydration()
      await saveKey('deepseek', 'sk-deepseek-interject-key', 'https://api.deepseek.com/v1')
      await saveKey('doubao-seed', 'ark-doubao-interject-key', 'https://ark.cn-beijing.volces.com/api/v3')
      await state.refreshKeys()

      const sessionId = state.createSession({
        kind: 'group',
        models: [
          { providerId: 'deepseek', modelId: 'deepseek-flash' },
          { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
        ],
        placement: 'replace',
      })
      state.updateSession(sessionId, { rounds: 1 })

      const interjectPrompts: Array<{ model: string; lastTranscript: string }> = []
      let callIndex = 0

      setTransport(async (_url, options) => {
        callIndex++
        const currentCall = callIndex
        const body = JSON.parse(options.body ?? '{}') as { model: string; messages: Array<{ role: string; content: string }> }
        interjectPrompts.push({
          model: body.model,
          lastTranscript: body.messages.at(-1)?.content ?? '',
        })

        // Call #1: stubborn slow stream that gets interrupted by user interjection mid-flight
        // and tries to emit a late polluted chunk 30ms AFTER abort!
        if (currentCall === 1) {
          const encoder = new TextEncoder()
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ choices: [{ delta: { content: '第一轮被打断前的半截话' } }] })}\n\n`,
                ),
              )
              // Trigger user interjection 25ms into streaming
              setTimeout(() => {
                sendPrompt('插话：请直接聚焦成本对比！', [sessionId])
              }, 25)
              // Stubborn late chunk 55ms later (30ms after interjection abort)
              setTimeout(() => {
                try {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ choices: [{ delta: { content: '【已被废弃的迟到残余Chunk】' }, finish_reason: 'stop' }] })}\n\n`,
                    ),
                  )
                  controller.enqueue(encoder.encode('data: [DONE]\n\n'))
                  controller.close()
                } catch {
                  // stream already closed
                }
              }, 55)
            },
          })
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
        }

        // Subsequent calls (after user interjection): respond to the new interjection topic
        const reply =
          body.model === 'deepseek-flash'
            ? '收到插话！DeepSeek直接对比成本。'
            : '收到插话！豆包补充成本测算。'
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      })

      // Start initial topic
      sendPrompt('初始话题：泛泛谈谈云原生', [sessionId])

      // Wait for initial stream + interjection + new round to complete
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 25))
        const msgs = useStore.getState().sessions[sessionId].messages
        if (!isRunning(sessionId) && msgs.length >= 5) break
      }
      // Wait an extra 50ms to ensure the stubborn 55ms late chunk from Call #1 fired and was dropped
      await new Promise((r) => setTimeout(r, 50))

      const finalMessages = useStore.getState().sessions[sessionId].messages
      // Expected sequence:
      // [0] user: '初始话题：泛泛谈谈云原生'
      // [1] assistant (deepseek): '第一轮被打断前的半截话', status === 'stopped' (and NEVER contains '【已被废弃的迟到残余Chunk】')
      // [2] user: '插话：请直接聚焦成本对比！'
      // [3] assistant (deepseek): '收到插话！DeepSeek直接对比成本。', status === 'done'
      // [4] assistant (doubao): '收到插话！豆包补充成本测算。', status === 'done'
      expect(finalMessages).toHaveLength(5)
      expect(finalMessages[0]).toMatchObject({ role: 'user', content: '初始话题：泛泛谈谈云原生' })
      expect(finalMessages[1].role).toBe('assistant')
      expect(finalMessages[1].status).toBe('stopped')
      expect(finalMessages[1].content).toContain('第一轮被打断前的半截话')
      expect(finalMessages[1].content).not.toContain('已被废弃的迟到残余Chunk')

      expect(finalMessages[2]).toMatchObject({ role: 'user', content: '插话：请直接聚焦成本对比！' })
      expect(finalMessages[3]).toMatchObject({
        role: 'assistant',
        content: '收到插话！DeepSeek直接对比成本。',
        status: 'done',
      })
      expect(finalMessages[4]).toMatchObject({
        role: 'assistant',
        content: '收到插话！豆包补充成本测算。',
        status: 'done',
      })

      // Both speakers in the new round read the user's interjection in their transcript
      expect(interjectPrompts[1].lastTranscript).toContain('插话：请直接聚焦成本对比！')
      expect(interjectPrompts[2].lastTranscript).toContain('插话：请直接聚焦成本对比！')
      expect(interjectPrompts[2].lastTranscript).toContain('收到插话！DeepSeek直接对比成本。')
    })
  })

  // =========================================================================
  // 测试 F：历史记录持久化保存/恢复、异常容错与 API Key 零泄漏
  // =========================================================================
  describe('测试 F：历史记录保存/恢复及 API Key 零泄漏守卫', () => {
    it('scrubs any accidental API key from chat messages, personas, and exported JSON snapshots', async () => {
      const leakedKey = 'sk-proj-supersecretkey1234567890abcdef'
      await saveKey('deepseek', leakedKey, 'https://api.deepseek.com/v1')

      const state = useStore.getState()
      const sid = state.createSession({ kind: 'group', placement: 'replace' })
      state.addMessage(sid, {
        id: 'm-leak',
        role: 'user',
        content: `我不小心把密钥 ${leakedKey} 粘贴到了聊天框里`,
        createdAt: Date.now(),
      })

      const storedMsg = useStore.getState().sessions[sid].messages.find((m) => m.id === 'm-leak')!
      expect(storedMsg.content).not.toContain(leakedKey)
      expect(storedMsg.content).toContain('[REDACTED_API_KEY]')

      const snapshot = exportSnapshot()
      const serialized = JSON.stringify(snapshot)
      expect(serialized).not.toContain(leakedKey)
      expect(redactSecrets(leakedKey)).toBe('[REDACTED_API_KEY]')

      const dirtySession = scrubSessionSecrets({
        id: 'imported-1',
        title: `含密钥标题 ${leakedKey}`,
        kind: 'group',
        participants: [],
        messages: [{ id: 'im-1', role: 'assistant', content: `回复中包含 ${leakedKey}`, createdAt: 1 }],
        createdAt: 1,
        updatedAt: 1,
      })
      expect(JSON.stringify(dirtySession)).not.toContain(leakedKey)
      expect(dirtySession.title).toContain('[REDACTED_API_KEY]')
    })
  })
})
