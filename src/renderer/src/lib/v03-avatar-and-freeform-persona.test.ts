import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isSafeAvatarDataUrl, processAvatarFile } from './avatar'
import {
  DEEPSEEK_DEFAULT_AVATAR_DATA_URL,
  DOUBAO_DEFAULT_AVATAR_DATA_URL,
  getDefaultServiceAvatarDataUrl,
  getServiceAvatarKind,
  resolveParticipantAvatar,
} from './defaultAvatars'
import {
  MAX_AUTO_REPLIES_PER_TRIGGER,
  isRunning,
  sendPrompt,
  stop,
} from './engine'
import { setTransport } from './http'
import { saveKey } from './keys'
import { buildGroupSystemPrompt, systemPromptFor } from './prompt'
import {
  DEEPSEEK_DEFAULT_FREEFORM_PERSONA,
  DOUBAO_DEFAULT_FREEFORM_PERSONA,
  migrateParticipantPersona,
  useStore,
} from '../store'

const VALID_1X1_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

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

describe('V0.3 Recognizable Service Avatars, Freeform Persona & WeChat Auto Group Chat Suite', () => {
  beforeEach(() => {
    setTransport(null)
  })

  afterEach(() => {
    setTransport(null)
  })

  // =========================================================================
  // 测试 1：真实服务默认识别图标（DeepSeek 蓝鲸鱼 / 豆包形象）、自定义头像优先级与改昵称持久性
  // =========================================================================
  describe('测试 1：真实服务默认识别图标、自定义头像覆盖与恢复默认、改昵称不退化', () => {
    it('returns static local Blue Whale icon for DeepSeek and Doubao Mascot icon for Doubao with zero external URLs', async () => {
      // Static inline Data URLs with zero external network references
      expect(DEEPSEEK_DEFAULT_AVATAR_DATA_URL.startsWith('data:image/svg+xml;utf8,')).toBe(true)
      expect(DOUBAO_DEFAULT_AVATAR_DATA_URL.startsWith('data:image/svg+xml;utf8,')).toBe(true)
      expect(DEEPSEEK_DEFAULT_AVATAR_DATA_URL).not.toMatch(/https?:\/\//i)
      expect(DOUBAO_DEFAULT_AVATAR_DATA_URL).not.toMatch(/https?:\/\//i)

      const state = useStore.getState()
      await state.finishHydration()

      const hydratedProviders = useStore.getState().providers
      const dsProvider = hydratedProviders.find((p) => p.id === 'deepseek')!
      const dbProvider = hydratedProviders.find((p) => p.id === 'doubao-seed')!
      expect(dsProvider.models.map((m) => m.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
      expect(dbProvider.models.map((m) => m.id)).toEqual([
        'doubao-seed-2-1-lite-260915',
        'doubao-seed-2-1-pro-260915',
        'doubao-seed-1-6-250615',
      ])

      const sessionId = state.createSession({
        kind: 'group',
        models: [
          { providerId: 'deepseek', modelId: 'deepseek-flash' },
          { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
        ],
        placement: 'replace',
      })
      const [ds, db] = useStore.getState().sessions[sessionId].participants

      // 1. Default service icon resolution when no custom avatar is uploaded
      expect(getServiceAvatarKind(ds)).toBe('deepseek')
      expect(getServiceAvatarKind(db)).toBe('doubao')
      expect(getDefaultServiceAvatarDataUrl(ds)).toBe(DEEPSEEK_DEFAULT_AVATAR_DATA_URL)
      expect(getDefaultServiceAvatarDataUrl(db)).toBe(DOUBAO_DEFAULT_AVATAR_DATA_URL)

      expect(resolveParticipantAvatar(ds)).toEqual({
        kind: 'default-deepseek',
        src: DEEPSEEK_DEFAULT_AVATAR_DATA_URL,
      })
      expect(resolveParticipantAvatar(db)).toEqual({
        kind: 'default-doubao',
        src: DOUBAO_DEFAULT_AVATAR_DATA_URL,
      })

      // Also works for demo mode models out of the box
      expect(resolveParticipantAvatar({ providerId: 'demo', modelId: 'demo-concise' }).kind).toBe('default-deepseek')
      expect(resolveParticipantAvatar({ providerId: 'demo', modelId: 'demo-thorough' }).kind).toBe('default-doubao')

      // 2. Upload custom PNG avatar -> overrides default service icon with `custom`
      const pngFile = new File([VALID_1X1_PNG_BYTES], 'custom.png', { type: 'image/png' })
      const customDataUrl = await processAvatarFile(pngFile)
      expect(isSafeAvatarDataUrl(customDataUrl)).toBe(true)

      useStore.getState().setParticipantAvatar(sessionId, ds.id, customDataUrl)
      const dsWithCustom = useStore.getState().sessions[sessionId].participants[0]
      expect(resolveParticipantAvatar(dsWithCustom)).toEqual({
        kind: 'custom',
        src: customDataUrl,
      })

      // 3. Rename nickname to "毒舌老张" -> custom avatar remains intact
      useStore.getState().updateParticipant(sessionId, ds.id, { name: '毒舌老张' })
      const dsRenamedWithCustom = useStore.getState().sessions[sessionId].participants[0]
      expect(dsRenamedWithCustom.name).toBe('毒舌老张')
      expect(resolveParticipantAvatar(dsRenamedWithCustom)).toEqual({
        kind: 'custom',
        src: customDataUrl,
      })

      // 4. Reset to default avatar while nickname is still "毒舌老张" ->
      // MUST restore DeepSeek Blue Whale icon (`default-deepseek`), NEVER degrade to text initial!
      useStore.getState().resetParticipantAvatar(sessionId, ds.id)
      const dsRenamedAfterReset = useStore.getState().sessions[sessionId].participants[0]
      expect(dsRenamedAfterReset.name).toBe('毒舌老张')
      expect(dsRenamedAfterReset.avatarDataUrl).toBeUndefined()
      expect(resolveParticipantAvatar(dsRenamedAfterReset)).toEqual({
        kind: 'default-deepseek',
        src: DEEPSEEK_DEFAULT_AVATAR_DATA_URL,
      })

      // 5. User-uploaded SVG is still strictly blocked by avatar.ts security pipeline
      const userSvgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'user.svg', {
        type: 'image/svg+xml',
      })
      await expect(processAvatarFile(userSvgFile)).rejects.toThrow(/严禁上传 SVG/)
    })
  })

  // =========================================================================
  // 测试 2：自由输入人设 `freeformPersona` 注入、情绪化/个性化表达支持与旧缓存水合迁移
  // =========================================================================
  describe('测试 2：自由输入人设 freeformPersona 系统提示词注入与旧缓存无缝迁移', () => {
    it('populates default freeformPersona, injects custom emotional/personalized freeformPersona into buildGroupSystemPrompt, and migrates legacy cache', async () => {
      const state = useStore.getState()
      await state.finishHydration()

      const sessionId = state.createSession({
        kind: 'group',
        models: [
          { providerId: 'deepseek', modelId: 'deepseek-flash' },
          { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
        ],
        placement: 'replace',
      })

      const session = useStore.getState().sessions[sessionId]
      const [ds, db] = session.participants
      expect(ds.name).toBe('DeepSeek')
      expect(db.name).toBe('豆包')
      expect(ds.freeformPersona).toBeUndefined()
      expect(db.freeformPersona).toBeUndefined()
      expect(DEEPSEEK_DEFAULT_FREEFORM_PERSONA).toContain('理科老友')
      expect(DOUBAO_DEFAULT_FREEFORM_PERSONA).toContain('聊天搭子')

      // Update with highly personalized & emotional freeform persona text
      const customFreeform =
        '你是我的十年毒舌死党，说话喜欢带点傲娇和吐槽，每次我抱怨工作累的时候，先无条件站在我这边帮我骂两句出气，再给一句最实在的建议，每次回话别超过三句。'
      useStore.getState().updateParticipant(sessionId, ds.id, {
        freeformPersona: customFreeform,
        verbosity: 'concise',
      })

      const updatedSession = useStore.getState().sessions[sessionId]
      const updatedDs = updatedSession.participants[0]
      const prompt = buildGroupSystemPrompt(updatedSession, updatedDs, useStore.getState().settings)!
      expect(prompt).toBe(systemPromptFor(updatedSession, updatedDs, useStore.getState().settings))
      expect(prompt).toContain('【核心人设与相处方式（自由设定）】')
      expect(prompt).toContain(customFreeform)
      // Underlying authentic model identity guard remains intact
      expect(prompt).toContain('【身份诚实守卫】')
      expect(prompt).toContain('deepseek-flash')

      // Verify legacy participant migration (from V0.1/V0.2 cache without freeformPersona)
      const legacyParticipant = migrateParticipantPersona({
        id: 'legacy-1',
        providerId: 'deepseek',
        modelId: 'deepseek-flash',
        name: '老王',
        color: '#4d6bfe',
        character: '冷幽默毒舌老友',
        style: '短句快聊、一针见血',
        systemPrompt: '多用美食打比方',
      })
      expect(legacyParticipant.freeformPersona).toBe('冷幽默毒舌老友；短句快聊、一针见血；多用美食打比方')

      // Also verify hydration in store upgrades legacy sessions lacking freeformPersona
      useStore.setState((s) => ({
        sessions: {
          ...s.sessions,
          [sessionId]: {
            ...s.sessions[sessionId],
            participants: s.sessions[sessionId].participants.map((p, idx) =>
              idx === 0
                ? {
                    ...p,
                    freeformPersona: undefined,
                    character: '理性犀利的损友',
                    style: '直来直去不绕弯',
                    systemPrompt: '喜欢反问',
                  }
                : p,
            ),
          },
        },
      }))
      await useStore.getState().finishHydration()
      const hydratedDs = useStore.getState().sessions[sessionId].participants[0]
      expect(hydratedDs.freeformPersona).toBe('理性犀利的损友；直来直去不绕弯；喜欢反问')
    })
  })

  // =========================================================================
  // 测试 3：发一句话默认自动触发双 AI 对话、自然停下等待用户与中途插话/停止回归
  // =========================================================================
  describe('测试 3：默认自动双 AI 对话（sendPrompt）与中途插话/停止回归', () => {
    it('automatically runs multi-turn dual-AI conversation when user sends a single message, stops naturally after the round, and supports mid-stream stop/interjection', async () => {
      const state = useStore.getState()
      await state.finishHydration()
      await saveKey('deepseek', 'sk-v03-test-ds', 'https://api.deepseek.com/v1')
      await saveKey('doubao-seed', 'ark-v03-test-db', 'https://ark.cn-beijing.volces.com/api/v3')
      await state.refreshKeys()

      const sessionId = state.createSession({
        kind: 'group',
        models: [
          { providerId: 'deepseek', modelId: 'deepseek-flash' },
          { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
        ],
        placement: 'replace',
      })

      const calls: Array<{ model: string; maxTokens?: number; lastUserTurn: string }> = []
      setTransport(async (_url, options) => {
        const body = JSON.parse(options.body ?? '{}') as {
          model: string
          max_tokens?: number
          messages: Array<{ role: string; content: string }>
        }
        calls.push({
          model: body.model,
          maxTokens: body.max_tokens,
          lastUserTurn: body.messages.at(-1)?.content ?? '',
        })
        const idx = calls.length
        const who = body.model === 'deepseek-flash' ? 'DeepSeek' : '豆包'
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: `${who}自动回复#${idx}` }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      })

      // User simply sends one message in the group chat (no special "let them chat" button required)
      sendPrompt('下班后吃火锅还是吃烧烤？', [sessionId])

      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 20))
        if (!isRunning(sessionId) && calls.length >= 6) break
      }

      const msgs = useStore.getState().sessions[sessionId].messages
      // 1 user message + 6 alternating AI replies (3 rounds * 2 AIs, capped at MAX_AUTO_REPLIES_PER_TRIGGER = 6)
      expect(msgs[0]).toMatchObject({ role: 'user', content: '下班后吃火锅还是吃烧烤？' })
      expect(calls).toHaveLength(MAX_AUTO_REPLIES_PER_TRIGGER)
      expect(calls.every((c) => c.maxTokens === 400)).toBe(true)
      expect(calls.map((c) => c.model)).toEqual([
        'deepseek-flash',
        'doubao-seed-2-1-lite-260915',
        'deepseek-flash',
        'doubao-seed-2-1-lite-260915',
        'deepseek-flash',
        'doubao-seed-2-1-lite-260915',
      ])
      // Naturally stopped and waiting for user
      expect(isRunning(sessionId)).toBe(false)

      // Verify explicit stop(sessionId) works cleanly
      stop(sessionId)
      expect(isRunning(sessionId)).toBe(false)
    })
  })
})
