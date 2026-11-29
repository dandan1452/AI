import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ALLOWED_AVATAR_MIMES,
  MAX_AVATAR_DATA_URL_LENGTH,
  MAX_AVATAR_FILE_BYTES,
  isSafeAvatarDataUrl,
  processAvatarFile,
} from './avatar'
import {
  DAILY_ICEBREAKER_TOPICS,
  MAX_AUTO_REPLIES_PER_TRIGGER,
  isRunning,
  letThemChat,
  respond,
  sendPrompt,
} from './engine'
import { setTransport } from './http'
import { saveKey } from './keys'
import { systemPromptFor } from './prompt'
import { scrubSessionSecrets, useStore } from '../store'

// Valid 1x1 transparent PNG in base64
const VALID_1X1_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgAAIAAAUAAQ0KLbQAAAAASUVORK5CYII='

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

describe('V0.2 Natural Auto Group Chat, Mid-Chat Interjection & Safe Custom Avatar Suite', () => {
  beforeEach(() => {
    setTransport(null)
  })

  afterEach(() => {
    setTransport(null)
  })

  // =========================================================================
  // 测试 1：自然自动群聊、6 条自动回复硬上限与 P0-1/P0-3/P0-4 (max_tokens: 400 + 豆包 2.1 + 120 次熔断)
  // =========================================================================
  describe('测试 1：自然自动群聊（letThemChat / sendPrompt）、max_tokens: 400 真实写入与 6 条自动回复硬上限', () => {
    it('injects an everyday icebreaker topic, serializes max_tokens: 400 in HTTP request body for both DeepSeek and Doubao 2.1, enforces MAX_AUTO_REPLIES_PER_TRIGGER = 6, and migrates legacy state', async () => {
      expect(MAX_AUTO_REPLIES_PER_TRIGGER).toBe(6)
      expect(DAILY_ICEBREAKER_TOPICS.length).toBeGreaterThanOrEqual(12)

      const state = useStore.getState()
      await state.finishHydration()
      expect(useStore.getState().settings.group.maxSessionCalls).toBe(120)

      await saveKey('deepseek', 'sk-v02-test-deepseek-key', 'https://api.deepseek.com/v1')
      await saveKey('doubao-seed', 'ark-v02-test-doubao-key', 'https://ark.cn-beijing.volces.com/api/v3')
      await state.refreshKeys()

      const sessionId = state.createSession({
        kind: 'group',
        models: [
          { providerId: 'deepseek', modelId: 'deepseek-flash' },
          { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
        ],
        placement: 'replace',
      })

      const session = useStore.getState().sessions[sessionId]
      expect(session.participants).toHaveLength(2)
      const [deepseekP, doubaoP] = session.participants

      // Verify V0.3.1 clean default participants (no forced hidden persona, clean display names)
      expect(deepseekP.name).toBe('DeepSeek')
      expect(deepseekP.freeformPersona).toBeUndefined()
      expect(deepseekP.style).toBeUndefined()
      expect(deepseekP.character).toBeUndefined()
      expect(deepseekP.verbosity).toBeUndefined()

      expect(doubaoP.name).toBe('豆包')
      expect(doubaoP.freeformPersona).toBeUndefined()
      expect(doubaoP.style).toBeUndefined()
      expect(doubaoP.character).toBeUndefined()
      expect(doubaoP.verbosity).toBeUndefined()

      // Verify systemPromptFor includes clean group context rules AND identity honesty guard
      const dsPrompt = systemPromptFor(session, deepseekP, useStore.getState().settings)!
      expect(dsPrompt).toContain('【群聊上下文与真实身份规则】')
      expect(dsPrompt).toContain('避免机械复述他人已经说过的话，也不要使用套话开场')
      expect(dsPrompt).toContain('【身份诚实守卫】')
      expect(dsPrompt).toContain('deepseek-flash')

      // Track every upstream call during letThemChat and assert P0-1: body.max_tokens === 400
      const recordedCalls: Array<{ model: string; maxTokens?: number; lastMessage: string }> = []
      setTransport(async (_url, options) => {
        const body = JSON.parse(options.body ?? '{}') as {
          model: string
          max_tokens?: number
          messages: Array<{ role: string; content: string }>
        }
        expect(body.max_tokens).toBe(400)
        const turnNo = recordedCalls.length + 1
        recordedCalls.push({
          model: body.model,
          maxTokens: body.max_tokens,
          lastMessage: body.messages.at(-1)?.content ?? '',
        })
        const speakerTag = body.model === 'deepseek-flash' ? 'DeepSeek' : '豆包'
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: `${speakerTag}第${turnNo}条自然接梗` }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      })

      // Trigger one-click `letThemChat` on empty group session
      await letThemChat(sessionId)

      const afterFirstTrigger = useStore.getState().sessions[sessionId].messages
      // 1 injected icebreaker user message + 6 AI replies (2 AIs * 3 rounds)
      expect(afterFirstTrigger[0].role).toBe('user')
      expect(DAILY_ICEBREAKER_TOPICS).toContain(afterFirstTrigger[0].content)
      expect(recordedCalls).toHaveLength(6)
      expect(recordedCalls.every((c) => c.maxTokens === 400)).toBe(true)
      expect(recordedCalls.map((c) => c.model)).toEqual([
        'deepseek-flash',
        'doubao-seed-2-1-lite-260915',
        'deepseek-flash',
        'doubao-seed-2-1-lite-260915',
        'deepseek-flash',
        'doubao-seed-2-1-lite-260915',
      ])
      expect(afterFirstTrigger.filter((m) => m.role === 'assistant')).toHaveLength(6)

      // Verify cross-reading:
      // Call #2 (Doubao round 1) sees Call #1 (DeepSeek round 1)
      expect(recordedCalls[1].lastMessage).toContain('DeepSeek第1条自然接梗')
      // Call #3 (DeepSeek round 2) sees Call #2 (Doubao round 1)
      expect(recordedCalls[2].lastMessage).toContain('豆包第2条自然接梗')

      // Now add a 3rd AI participant and set rounds = 5 (which would be 3 * 5 = 15 calls without the hard cap)
      // Verify a single trigger STILL stops strictly at MAX_AUTO_REPLIES_PER_TRIGGER (6)!
      useStore.getState().duplicateParticipant(sessionId, deepseekP.id)
      useStore.getState().updateSession(sessionId, { rounds: 5 })
      expect(useStore.getState().sessions[sessionId].participants).toHaveLength(3)

      recordedCalls.length = 0
      await respond(sessionId, { rounds: 5 })
      expect(recordedCalls).toHaveLength(MAX_AUTO_REPLIES_PER_TRIGGER)
      expect(recordedCalls.every((c) => c.maxTokens === 400)).toBe(true)
    })

    it('[P0-1 / P0-3 / P0-4] migrates legacy persisted providers (maxTokensParam: none, doubao-seed-2-0-*) and maxSessionCalls: 30 on hydration', async () => {
      // Simulate legacy V0.1/V0.2 state prior to V0.2.1 hydration
      useStore.setState((s) => ({
        providers: s.providers.map((p) =>
          p.id === 'doubao-seed'
            ? {
                ...p,
                maxTokensParam: 'none',
                models: [{ id: 'doubao-seed-2-0-lite-260215', label: 'Legacy 2.0 Lite' }],
              }
            : p.id === 'deepseek'
              ? { ...p, maxTokensParam: 'none' }
              : p,
        ),
        settings: {
          ...s.settings,
          group: { ...s.settings.group, maxSessionCalls: 30 },
        },
      }))

      await useStore.getState().finishHydration()
      const after = useStore.getState()
      const ds = after.providers.find((p) => p.id === 'deepseek')!
      const db = after.providers.find((p) => p.id === 'doubao-seed')!
      expect(ds.maxTokensParam).toBe('max_tokens')
      expect(db.maxTokensParam).toBe('max_tokens')
      expect(db.models.map((m) => m.id)).toContain('doubao-seed-2-1-lite-260915')
      expect(db.models.map((m) => m.id)).not.toContain('doubao-seed-2-0-lite-260215')
      expect(after.settings.group.maxSessionCalls).toBe(120)
    })
  })

  // =========================================================================
  // 测试 2：自动群聊进行中用户中途插话打断与恢复（B-03 回归 + V0.2 破冰场景）
  // =========================================================================
  describe('测试 2：自动群聊进行中用户中途插话打断与恢复（B-03 回归 + V0.2 破冰场景）', () => {
    it('aborts letThemChat mid-flight on user interjection, seals partial reply as stopped, drops late chunks, and starts a new round on the interjected topic', async () => {
      const state = useStore.getState()
      await state.finishHydration()
      await saveKey('deepseek', 'sk-v02-interject-ds', 'https://api.deepseek.com/v1')
      await saveKey('doubao-seed', 'ark-v02-interject-db', 'https://ark.cn-beijing.volces.com/api/v3')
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

      let callNo = 0
      const postInterjectTranscripts: string[] = []

      setTransport(async (_url, options) => {
        callNo++
        const current = callNo
        const body = JSON.parse(options.body ?? '{}') as {
          model: string
          messages: Array<{ role: string; content: string }>
        }

        if (current === 1) {
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { content: '第一条：晴天适合出门逛公园' }, finish_reason: 'stop' }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }

        if (current === 2) {
          // 2nd reply in letThemChat: interrupted mid-stream by user interjection!
          const encoder = new TextEncoder()
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ choices: [{ delta: { content: '第二条半截：我也觉得出门好，不过' } }] })}\n\n`,
                ),
              )
              setTimeout(() => {
                sendPrompt('我插一句：那如果是倾盆大雨天呢？', [sessionId])
              }, 20)
              setTimeout(() => {
                try {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ choices: [{ delta: { content: '【绝不该出现的旧流残余】' }, finish_reason: 'stop' }] })}\n\n`,
                    ),
                  )
                  controller.close()
                } catch {
                  // ignored
                }
              }, 50)
            },
          })
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
        }

        // Calls #3 and #4 (new round after user interjection)
        postInterjectTranscripts.push(body.messages.at(-1)?.content ?? '')
        const text =
          body.model === 'deepseek-flash'
            ? '下雨天当然是在家听雨煮火锅！'
            : '赞同！下雨天窝在沙发看老电影最治愈。'
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      })

      // Fire letThemChat with custom topic (does not await immediately so interjection happens mid-flight)
      void letThemChat(sessionId, '周末晴天去哪玩？')

      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 25))
        const msgs = useStore.getState().sessions[sessionId].messages
        if (!isRunning(sessionId) && msgs.length >= 6) break
      }
      await new Promise((r) => setTimeout(r, 50))

      const finalMsgs = useStore.getState().sessions[sessionId].messages
      expect(finalMsgs[0]).toMatchObject({ role: 'user', content: '周末晴天去哪玩？' })
      expect(finalMsgs[1]).toMatchObject({ role: 'assistant', content: '第一条：晴天适合出门逛公园', status: 'done' })
      expect(finalMsgs[2].role).toBe('assistant')
      expect(finalMsgs[2].status).toBe('stopped')
      expect(finalMsgs[2].content).toContain('第二条半截：我也觉得出门好，不过')
      expect(finalMsgs[2].content).not.toContain('绝不该出现的旧流残余')

      expect(finalMsgs[3]).toMatchObject({ role: 'user', content: '我插一句：那如果是倾盆大雨天呢？' })
      expect(finalMsgs[4]).toMatchObject({ role: 'assistant', content: '下雨天当然是在家听雨煮火锅！', status: 'done' })
      expect(finalMsgs[5]).toMatchObject({ role: 'assistant', content: '赞同！下雨天窝在沙发看老电影最治愈。', status: 'done' })
      expect(postInterjectTranscripts[0]).toContain('我插一句：那如果是倾盆大雨天呢？')
      expect(postInterjectTranscripts[1]).toContain('下雨天当然是在家听雨煮火锅！')
    })
  })

  // =========================================================================
  // 测试 3：自定义头像本地持久化、修改昵称不丢失与安全反向拦截测试
  // =========================================================================
  describe('测试 3：自定义头像本地持久化、修改昵称不丢失与安全反向拦截测试', () => {
    it('persists custom avatar across nickname edits, new sessions, and real-model switches', async () => {
      const state = useStore.getState()
      await state.finishHydration()

      const sessionId = state.createSession({ kind: 'group', placement: 'replace' })
      const p0 = useStore.getState().sessions[sessionId].participants[0]

      const file = new File([VALID_1X1_PNG_BYTES], 'avatar.png', { type: 'image/png' })
      const processedDataUrl = await processAvatarFile(file)
      expect(isSafeAvatarDataUrl(processedDataUrl)).toBe(true)

      useStore.getState().setParticipantAvatar(sessionId, p0.id, processedDataUrl)
      expect(useStore.getState().sessions[sessionId].participants[0].avatarDataUrl).toBe(processedDataUrl)

      // Rename participant nickname -> avatarDataUrl MUST remain intact!
      useStore.getState().updateParticipant(sessionId, p0.id, { name: '毒舌老张' })
      const afterRename = useStore.getState().sessions[sessionId].participants[0]
      expect(afterRename.name).toBe('毒舌老张')
      expect(afterRename.avatarDataUrl).toBe(processedDataUrl)

      // Switching session from Demo to Real models preserves custom avatar and custom nickname!
      useStore.getState().switchSessionToRealModels(sessionId)
      const afterSwitch = useStore.getState().sessions[sessionId].participants[0]
      expect(afterSwitch.providerId).toBe('deepseek')
      expect(afterSwitch.name).toBe('毒舌老张')
      expect(afterSwitch.avatarDataUrl).toBe(processedDataUrl)

      // Creating a brand-new group session automatically inherits the saved defaultAvatar!
      const newSessionId = useStore.getState().createSession({ kind: 'group', placement: 'replace' })
      expect(useStore.getState().sessions[newSessionId].participants[0].avatarDataUrl).toBe(processedDataUrl)

      // Resetting avatar clears both participant avatarDataUrl and defaultAvatars
      useStore.getState().resetParticipantAvatar(newSessionId, useStore.getState().sessions[newSessionId].participants[0].id)
      expect(useStore.getState().sessions[newSessionId].participants[0].avatarDataUrl).toBeUndefined()
    })

    it('strictly blocks SVG XSS payloads, remote URLs, javascript: URIs, disguised files, and oversized files', async () => {
      expect([...ALLOWED_AVATAR_MIMES]).toEqual(['image/png', 'image/jpeg', 'image/webp'])
      expect(MAX_AVATAR_FILE_BYTES).toBe(2 * 1024 * 1024)
      expect(MAX_AVATAR_DATA_URL_LENGTH).toBe(65_536)

      // 1. Reject SVG data URL containing <script>alert(1)</script>
      const svgXss = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`
      expect(isSafeAvatarDataUrl(svgXss)).toBe(false)

      // 2. Reject remote tracking pixel HTTP/HTTPS URLs and javascript: URIs
      expect(isSafeAvatarDataUrl('https://evil.example/tracker.png')).toBe(false)
      expect(isSafeAvatarDataUrl('http://127.0.0.1:8080/leak.webp')).toBe(false)
      expect(isSafeAvatarDataUrl('javascript:alert(1)')).toBe(false)
      expect(isSafeAvatarDataUrl('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==')).toBe(false)

      // 3. Reject oversized (> 64KB) base64 Data URL
      const hugeDataUrl = `data:image/png;base64,${'A'.repeat(65_536)}`
      expect(isSafeAvatarDataUrl(hugeDataUrl)).toBe(false)
      expect(isSafeAvatarDataUrl(VALID_PNG_DATA_URL)).toBe(true)

      // 4. setParticipantAvatar and scrubSessionSecrets reject unsafe URLs
      const sid = useStore.getState().createSession({ kind: 'group', placement: 'replace' })
      const pid = useStore.getState().sessions[sid].participants[0].id
      expect(() => useStore.getState().setParticipantAvatar(sid, pid, svgXss)).toThrow(/安全拦截/)

      const scrubbed = scrubSessionSecrets({
        ...useStore.getState().sessions[sid],
        participants: [
          {
            ...useStore.getState().sessions[sid].participants[0],
            avatarDataUrl: 'https://evil.example/spy.png',
          },
        ],
      })
      expect(scrubbed.participants[0].avatarDataUrl).toBeUndefined()

      // 5. processAvatarFile rejects image/svg+xml
      const svgFile = new File(['<svg><script>alert(1)</script></svg>'], 'evil.svg', { type: 'image/svg+xml' })
      await expect(processAvatarFile(svgFile)).rejects.toThrow(/严禁上传 SVG/)

      // 6. processAvatarFile rejects SVG disguised with image/png MIME type (magic byte check)
      const disguisedSvg = new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], 'fake.png', {
        type: 'image/png',
      })
      await expect(processAvatarFile(disguisedSvg)).rejects.toThrow(/文件头校验失败/)

      // 7. processAvatarFile rejects files > 2MB
      const oversizedBytes = new Uint8Array(MAX_AVATAR_FILE_BYTES + 1024)
      const oversizedFile = new File([oversizedBytes], 'huge.png', { type: 'image/png' })
      await expect(processAvatarFile(oversizedFile)).rejects.toThrow(/不能超过 2MB/)
    })
  })
})
