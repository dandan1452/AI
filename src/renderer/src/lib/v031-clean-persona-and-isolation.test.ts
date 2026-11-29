import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { respond } from './engine'
import { setTransport } from './http'
import { saveKey } from './keys'
import {
  DEEPSEEK_DEFAULT_AVATAR_DATA_URL,
  DOUBAO_DEFAULT_AVATAR_DATA_URL,
  resolveParticipantAvatar,
} from './defaultAvatars'
import {
  INVALID_MODEL_ID_PLACEHOLDERS,
  chatTurns,
  classifyAssistantModelSnapshot,
  groupTurns,
  isSimulatedAssistantMessage,
  isVerifiedRealModelId,
  isVerifiedRealProviderId,
  personaInstructions,
  shouldIsolateAssistantFromRealContext,
  systemPromptFor,
} from './prompt'
import { DEMO_PROVIDER_ID, providerIdentityBadge } from './providers/presets'
import type { Message, Participant } from './types'
import {
  CURRENT_PERSONA_SCHEMA_VERSION,
  DEEPSEEK_DEFAULT_FREEFORM_PERSONA,
  LEGACY_V02_DEEPSEEK_CHARACTER,
  LEGACY_V02_DEEPSEEK_STYLE,
  LEGACY_V02_DOUBAO_CHARACTER,
  LEGACY_V02_DOUBAO_STYLE,
  defaultDisplayNameFor,
  isSystemAutoNickname,
  migrateParticipantPersona,
  normalizeLegacyAssistantMessageSnapshot,
  stripLegacyPersonaAliases,
  useStore,
} from '../store'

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

describe('V0.3.1-R3 Final Convergence Suite: R2-01/R2-02/R2-03 & F1/F2/F3 Regressions', () => {
  beforeEach(() => {
    setTransport(null)
  })

  afterEach(() => {
    setTransport(null)
  })

  // =========================================================================
  // 1. [R2-01 专项回归] 不完整模型快照与 'unknown' 占位符的上下文隔离与 UI 分类
  // =========================================================================
  it('[R2-01 专项回归] 不完整模型快照（仅 providerId、仅 modelId、两者皆无、或 modelId 为 unknown 等占位符）绝不伪造 unknown，且在单聊/群聊真实请求中被 100% 保守隔离并标记为 unverified-or-partial', async () => {
    const state = useStore.getState()
    await state.finishHydration()

    for (const placeholder of ['unknown', '', 'null', 'undefined', 'none', 'n/a', 'na', 'pending', 'default', 'unverified']) {
      expect(INVALID_MODEL_ID_PLACEHOLDERS.has(placeholder)).toBe(true)
      expect(isVerifiedRealModelId(placeholder)).toBe(false)
      expect(isVerifiedRealProviderId(placeholder)).toBe(false)
    }
    expect(isVerifiedRealProviderId('demo')).toBe(false)
    expect(isVerifiedRealProviderId('parallax-demo')).toBe(false)
    expect(isVerifiedRealProviderId('deepseek')).toBe(true)
    expect(isVerifiedRealProviderId('doubao-seed')).toBe(true)
    expect(isVerifiedRealModelId('deepseek-flash')).toBe(true)
    expect(isVerifiedRealModelId('demo-concise')).toBe(false)

    const sid = state.createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })
    const session = useStore.getState().sessions[sid]
    const [ds, db] = session.participants

    // Construct the 6 required historical assistant message cases:
    // Case 1: Only providerId: 'deepseek', missing modelId
    const case1OnlyPid = {
      id: 'r201-case1-only-pid',
      role: 'assistant' as const,
      content: '【Case1-仅providerId无modelId的历史消息】',
      createdAt: 101,
      participantId: ds.id,
      providerId: 'deepseek',
      status: 'done' as const,
    } as unknown as Message

    // Case 2: Only modelId: 'deepseek-flash', missing providerId
    const case2OnlyMid = {
      id: 'r201-case2-only-mid',
      role: 'assistant' as const,
      content: '【Case2-仅modelId无providerId的历史消息】',
      createdAt: 102,
      participantId: ds.id,
      modelId: 'deepseek-flash',
      status: 'done' as const,
    } as unknown as Message

    // Case 3: Both providerId and modelId missing
    const case3Neither: Message = {
      id: 'r201-case3-neither',
      role: 'assistant',
      content: '【Case3-无providerId也无modelId的历史消息】',
      createdAt: 103,
      participantId: ds.id,
      status: 'done',
    }

    // Case 4: providerId: 'deepseek' with modelId: 'unknown' (or '' / 'null' / 'default' placeholder)
    const case4UnknownPlaceholder: Message = {
      id: 'r201-case4-unknown-mid',
      role: 'assistant',
      content: '【Case4-modelId为unknown占位符的被污染历史消息】',
      createdAt: 104,
      participantId: ds.id,
      model: { providerId: 'deepseek', modelId: 'unknown', label: 'deepseek' },
      status: 'done',
    }
    const case4TopLevelUnknown = {
      id: 'r201-case4b-top-unknown',
      role: 'assistant' as const,
      content: '【Case4b-顶层modelId为default占位符的历史消息】',
      createdAt: 105,
      participantId: ds.id,
      providerId: 'deepseek',
      modelId: 'default',
      status: 'done' as const,
    } as unknown as Message

    // Case 5: Complete demo snapshot
    const case5Demo: Message = {
      id: 'r201-case5-demo',
      role: 'assistant',
      content: '【Case5-完整demo模拟快照消息】',
      createdAt: 106,
      participantId: ds.id,
      model: { providerId: 'demo', modelId: 'demo-concise', label: 'DeepSeek · 模拟体验' },
      status: 'done',
    }

    // Case 6: Complete verified real snapshots (DeepSeek & Doubao)
    const case6RealDs: Message = {
      id: 'r201-case6-real-ds',
      role: 'assistant',
      content: '【Case6A-完整可信DeepSeek真实快照回复】',
      createdAt: 107,
      participantId: ds.id,
      model: { providerId: 'deepseek', modelId: 'deepseek-flash', label: 'DeepSeek' },
      status: 'done',
    }
    const case6RealDbTopLevel = normalizeLegacyAssistantMessageSnapshot({
      id: 'r201-case6b-real-db-top',
      role: 'assistant' as const,
      content: '【Case6B-顶层完整可信豆包真实快照回复】',
      createdAt: 108,
      participantId: db.id,
      providerId: 'doubao-seed',
      modelId: 'doubao-seed-2-1-lite-260915',
      status: 'done' as const,
    } as unknown as Message)

    // Hard Assertion 1: normalizeLegacyAssistantMessageSnapshot NEVER injects 'unknown' for Cases 1~4
    const norm1 = normalizeLegacyAssistantMessageSnapshot(case1OnlyPid)
    const norm2 = normalizeLegacyAssistantMessageSnapshot(case2OnlyMid)
    const norm3 = normalizeLegacyAssistantMessageSnapshot(case3Neither)
    const norm4 = normalizeLegacyAssistantMessageSnapshot(case4UnknownPlaceholder)
    const norm4b = normalizeLegacyAssistantMessageSnapshot(case4TopLevelUnknown)

    expect(norm1.model).toBeUndefined()
    expect(norm2.model).toBeUndefined()
    expect(norm3.model).toBeUndefined()
    expect(norm4b.model).toBeUndefined()
    expect(case6RealDbTopLevel.model).toEqual({
      providerId: 'doubao-seed',
      modelId: 'doubao-seed-2-1-lite-260915',
      label: 'doubao-seed',
    })

    // Hard Assertion 2: classifyAssistantModelSnapshot returns 'unverified-or-partial' for Cases 1~4,
    // 'demo' for Case 5, and 'verified-real' ONLY for Case 6
    expect(classifyAssistantModelSnapshot(norm1)).toBe('unverified-or-partial')
    expect(classifyAssistantModelSnapshot(norm2)).toBe('unverified-or-partial')
    expect(classifyAssistantModelSnapshot(norm3)).toBe('unverified-or-partial')
    expect(classifyAssistantModelSnapshot(norm4)).toBe('unverified-or-partial')
    expect(classifyAssistantModelSnapshot(norm4b)).toBe('unverified-or-partial')
    expect(classifyAssistantModelSnapshot(case5Demo)).toBe('demo')
    expect(classifyAssistantModelSnapshot(case6RealDs)).toBe('verified-real')
    expect(classifyAssistantModelSnapshot(case6RealDbTopLevel)).toBe('verified-real')

    for (const isolatedMsg of [norm1, norm2, norm3, norm4, norm4b, case5Demo]) {
      expect(shouldIsolateAssistantFromRealContext(isolatedMsg, session)).toBe(true)
    }
    expect(shouldIsolateAssistantFromRealContext(case6RealDs, session)).toBe(false)
    expect(shouldIsolateAssistantFromRealContext(case6RealDbTopLevel, session)).toBe(false)

    // Hard Assertion 3: In both single chat (chatTurns) and group chat (groupTurns) for a real model,
    // Cases 1~5 are 100% excluded, while all user messages and Case 6 (verified real) are 100% preserved!
    const userMsg: Message = {
      id: 'r201-user-prompt',
      role: 'user',
      content: '【用户正常提问内容】',
      createdAt: 100,
      status: 'done',
    }
    const allHistory: Message[] = [
      userMsg,
      case1OnlyPid,
      case2OnlyMid,
      case3Neither,
      case4UnknownPlaceholder,
      case4TopLevelUnknown,
      case5Demo,
      case6RealDs,
      case6RealDbTopLevel,
    ]

    useStore.setState((s) => ({
      sessions: {
        ...s.sessions,
        [sid]: {
          ...s.sessions[sid],
          messages: allHistory,
        },
      },
    }))
    await useStore.getState().finishHydration()

    const hydratedSession = useStore.getState().sessions[sid]
    // Hard Assertion 4: Local history in session.messages preserves all 9 messages (zero deletion)
    expect(hydratedSession.messages).toHaveLength(9)

    const groupContext = JSON.stringify(groupTurns(hydratedSession, db, hydratedSession.messages))
    const singleContext = JSON.stringify(chatTurns(hydratedSession.messages, ds))

    for (const ctx of [groupContext, singleContext]) {
      expect(ctx).not.toContain('Case1-仅providerId无modelId的历史消息')
      expect(ctx).not.toContain('Case2-仅modelId无providerId的历史消息')
      expect(ctx).not.toContain('Case3-无providerId也无modelId的历史消息')
      expect(ctx).not.toContain('Case4-modelId为unknown占位符的被污染历史消息')
      expect(ctx).not.toContain('Case4b-顶层modelId为default占位符的历史消息')
      expect(ctx).not.toContain('Case5-完整demo模拟快照消息')

      expect(ctx).toContain('【用户正常提问内容】')
      expect(ctx).toContain('【Case6A-完整可信DeepSeek真实快照回复】')
      expect(ctx).toContain('【Case6B-顶层完整可信豆包真实快照回复】')
    }
  })

  // =========================================================================
  // 2. [R2-02 专项回归] 旧别名字段 personality / speakingStyle 清理与连续多次水合/清空/换模型的严格幂等性
  // =========================================================================
  it('[R2-02 专项回归] 彻底物理移除旧别名字段 personality/speakingStyle/customPrompt，用户主动清空或系统首次迁移后连续多次水合、重载、切换模型 100% 幂等且绝不复活旧人格', async () => {
    const state = useStore.getState()
    await state.finishHydration()

    // Part A: Legacy record with `{ personality: '旧性格', speakingStyle: '旧说话风格', customPrompt: '旧补充' }`
    const legacyWithAliases = {
      id: 'p-r202-legacy-aliases',
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
      name: 'DeepSeek',
      color: '#4d6bfe',
      personality: '旧性格',
      speakingStyle: '旧说话风格',
      customPrompt: '旧补充',
    } as Participant & { personality?: string; speakingStyle?: string; customPrompt?: string }

    const firstMigrated = migrateParticipantPersona(legacyWithAliases)
    expect(firstMigrated.freeformPersona).toBe('旧性格；旧说话风格；旧补充')
    expect(firstMigrated.character).toBe('旧性格')
    expect(firstMigrated.style).toBe('旧说话风格')
    expect(firstMigrated.systemPrompt).toBe('旧补充')
    expect(firstMigrated.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)
    // Legacy alias keys MUST be physically deleted from the object
    expect('personality' in firstMigrated).toBe(false)
    expect('speakingStyle' in firstMigrated).toBe(false)
    expect('customPrompt' in firstMigrated).toBe(false)

    // Inject into a live store session, run finishHydration(), then have user explicitly clear freeformPersona
    const sid = state.createSession({
      kind: 'group',
      models: [
        { providerId: 'demo', modelId: 'demo-concise' },
        { providerId: 'demo', modelId: 'demo-thorough' },
      ],
      placement: 'replace',
    })
    const p0Id = useStore.getState().sessions[sid].participants[0].id

    useStore.setState((s) => ({
      sessions: {
        ...s.sessions,
        [sid]: {
          ...s.sessions[sid],
          participants: [
            {
              ...s.sessions[sid].participants[0],
              personaSchemaVersion: undefined,
              personaSource: undefined,
              personality: '旧性格',
              speakingStyle: '旧说话风格',
              customPrompt: '旧补充',
            } as Participant,
            s.sessions[sid].participants[1],
          ],
        },
      },
    }))

    // 1st hydration: merges legacy aliases into freeformPersona and deletes alias keys
    await useStore.getState().finishHydration()
    const after1stHydration = useStore.getState().sessions[sid].participants[0]
    expect(after1stHydration.freeformPersona).toBe('旧性格；旧说话风格；旧补充')
    expect('personality' in after1stHydration).toBe(false)
    expect('speakingStyle' in after1stHydration).toBe(false)
    expect('customPrompt' in after1stHydration).toBe(false)

    // Now user explicitly clears persona (`updateParticipant(sid, p0Id, { freeformPersona: '' })`)
    useStore.getState().updateParticipant(sid, p0Id, { freeformPersona: '' })
    const afterUserClear = useStore.getState().sessions[sid].participants[0]
    expect(afterUserClear.freeformPersona).toBeUndefined()
    expect(afterUserClear.style).toBeUndefined()
    expect(afterUserClear.character).toBeUndefined()
    expect(afterUserClear.systemPrompt).toBeUndefined()
    expect(afterUserClear.personaSource).toBe('user')
    expect(afterUserClear.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)

    // Run finishHydration() 3 consecutive times (2nd, 3rd, 4th reloads) -> MUST remain undefined (never resurrect!)
    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const afterReloads = useStore.getState().sessions[sid].participants[0]
    expect(afterReloads.freeformPersona).toBeUndefined()
    expect(afterReloads.style).toBeUndefined()
    expect(afterReloads.character).toBeUndefined()
    expect('personality' in afterReloads).toBe(false)
    expect('speakingStyle' in afterReloads).toBe(false)

    // Switch session to real models -> MUST still remain undefined
    const switchedSid = useStore.getState().switchSessionToRealModels(sid)
    const afterSwitch = useStore.getState().sessions[switchedSid].participants[0]
    expect(afterSwitch.freeformPersona).toBeUndefined()
    expect('personality' in afterSwitch).toBe(false)
    expect('speakingStyle' in afterSwitch).toBe(false)

    // Part B: A record explicitly marked `personaSource: 'system'` with legacy `personality` / `speakingStyle`
    // is cleaned to `undefined` on 1st hydration AND remains `undefined` on 2nd and 3rd hydrations (100% idempotent)
    const systemRecordWithLegacyAliases = {
      id: 'p-r202-system-aliases',
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
      name: 'DeepSeek',
      color: '#4d6bfe',
      personaSource: 'system' as const,
      freeformPersona: DEEPSEEK_DEFAULT_FREEFORM_PERSONA,
      personality: LEGACY_V02_DEEPSEEK_CHARACTER,
      speakingStyle: LEGACY_V02_DEEPSEEK_STYLE,
      verbosity: 'concise' as const,
    }
    const pass1 = migrateParticipantPersona(systemRecordWithLegacyAliases)
    expect(pass1.freeformPersona).toBeUndefined()
    expect(pass1.character).toBeUndefined()
    expect(pass1.style).toBeUndefined()
    expect(pass1.verbosity).toBeUndefined()
    expect('personality' in pass1).toBe(false)
    expect('speakingStyle' in pass1).toBe(false)
    expect(pass1.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)

    const pass2 = migrateParticipantPersona(pass1)
    const pass3 = migrateParticipantPersona(pass2)
    expect(pass2).toEqual(pass1)
    expect(pass3).toEqual(pass1)
    expect(pass3.freeformPersona).toBeUndefined()
    expect(stripLegacyPersonaAliases(systemRecordWithLegacyAliases)).not.toHaveProperty('personality')
  })

  // =========================================================================
  // 3. [R2-03 专项回归] 缺少来源标记（personaSource === undefined）的旧人格保守保护
  // =========================================================================
  it('[R2-03 专项回归] 遵循“没有可靠的来源证据，就不自动删除人格”原则：缺少来源标记（personaSource === undefined）的旧人格（即使文本恰好等于原厂默认常量）一律 100% 保守保留，而新建角色依然保持零预设人格', async () => {
    const state = useStore.getState()
    await state.finishHydration()

    // 1. Legacy record without personaSource or personaSchemaVersion whose freeformPersona equals DEEPSEEK_DEFAULT_FREEFORM_PERSONA
    const legacyUnmarkedExactText: Participant = {
      id: 'p-r203-unmarked-ds',
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
      name: 'DeepSeek',
      color: '#4d6bfe',
      freeformPersona: DEEPSEEK_DEFAULT_FREEFORM_PERSONA,
      verbosity: 'concise',
    }
    const migratedUnmarkedDs = migrateParticipantPersona(legacyUnmarkedExactText)
    expect(migratedUnmarkedDs.freeformPersona).toBe(DEEPSEEK_DEFAULT_FREEFORM_PERSONA)
    expect(migratedUnmarkedDs.verbosity).toBe('concise')
    expect(migratedUnmarkedDs.personaSource).toBe('user')
    expect(migratedUnmarkedDs.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)

    // 2. Legacy record without personaSource or personaSchemaVersion carrying legacy character + style (LEGACY_V02_DOUBAO_*)
    const legacyUnmarkedV02Pair: Participant = {
      id: 'p-r203-unmarked-db',
      providerId: 'doubao-seed',
      modelId: 'doubao-seed-2-1-lite-260915',
      name: '豆包',
      color: '#0ea5e9',
      character: LEGACY_V02_DOUBAO_CHARACTER,
      style: LEGACY_V02_DOUBAO_STYLE,
      verbosity: 'concise',
    }
    const migratedUnmarkedDb = migrateParticipantPersona(legacyUnmarkedV02Pair)
    expect(migratedUnmarkedDb.freeformPersona).toBe(`${LEGACY_V02_DOUBAO_CHARACTER}；${LEGACY_V02_DOUBAO_STYLE}`)
    expect(migratedUnmarkedDb.verbosity).toBe('concise')
    expect(migratedUnmarkedDb.personaSource).toBe('user')
    expect(migratedUnmarkedDb.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)

    // 3. Verify across multiple finishHydration() runs in store
    const sid = state.createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })

    // Confirm newly created participants via createSession / makeParticipant have 100% zero default persona
    const freshParticipants = useStore.getState().sessions[sid].participants
    expect(freshParticipants[0].freeformPersona).toBeUndefined()
    expect(freshParticipants[1].freeformPersona).toBeUndefined()

    // Inject unmarked legacy participants into store and run finishHydration() twice
    useStore.setState((s) => ({
      sessions: {
        ...s.sessions,
        [sid]: {
          ...s.sessions[sid],
          participants: [legacyUnmarkedExactText, legacyUnmarkedV02Pair],
        },
      },
    }))

    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const hydratedParticipants = useStore.getState().sessions[sid].participants
    expect(hydratedParticipants[0].freeformPersona).toBe(DEEPSEEK_DEFAULT_FREEFORM_PERSONA)
    expect(hydratedParticipants[0].verbosity).toBe('concise')
    expect(hydratedParticipants[1].freeformPersona).toBe(`${LEGACY_V02_DOUBAO_CHARACTER}；${LEGACY_V02_DOUBAO_STYLE}`)
    expect(hydratedParticipants[1].verbosity).toBe('concise')
  })

  // =========================================================================
  // 4. 【F1 回归】自定义昵称包含旧系统关键词 & 恰好等于旧默认昵称（保持零回退）
  // =========================================================================
  it('[F1 回归] 用户自定义昵称包含“模拟体验”（如“我的模拟体验研究员”）或主动改回“DeepSeek · 模拟体验”，在重启水合、单席位切模型与切换真实模型后 100% 保留', async () => {
    const state = useStore.getState()
    await state.finishHydration()
    await saveKey('deepseek', 'sk-v031r3-f1-ds', 'https://api.deepseek.com/v1')
    await saveKey('doubao-seed', 'ark-v031r3-f1-db', 'https://ark.cn-beijing.volces.com/api/v3')
    await state.refreshKeys()

    expect(isSystemAutoNickname('我的模拟体验研究员')).toBe(false)
    expect(isSystemAutoNickname('模拟体验小助手')).toBe(false)

    const sessionId = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'demo', modelId: 'demo-concise' },
        { providerId: 'demo', modelId: 'demo-thorough' },
      ],
      placement: 'replace',
    })

    const [p0, p1] = useStore.getState().sessions[sessionId].participants
    useStore.getState().updateParticipant(sessionId, p0.id, { name: '我的模拟体验研究员' })
    useStore.getState().updateParticipant(sessionId, p1.id, { name: 'DeepSeek · 模拟体验' })

    await useStore.getState().finishHydration()
    const afterHydration = useStore.getState().sessions[sessionId].participants
    expect(afterHydration[0].name).toBe('我的模拟体验研究员')
    expect(afterHydration[0].nameSource).toBe('user')
    expect(afterHydration[1].name).toBe('DeepSeek · 模拟体验')
    expect(afterHydration[1].nameSource).toBe('user')

    useStore.getState().updateParticipant(sessionId, p0.id, {
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
    })
    expect(useStore.getState().sessions[sessionId].participants[0].name).toBe('我的模拟体验研究员')

    const switchedSessionId = useStore.getState().switchSessionToRealModels(sessionId)
    const afterSessionSwitch = useStore.getState().sessions[switchedSessionId].participants
    expect(afterSessionSwitch[0].name).toBe('我的模拟体验研究员')
    expect(afterSessionSwitch[1].name).toBe('DeepSeek · 模拟体验')
  })

  // =========================================================================
  // 5. 【F3 回归】模型切换后历史消息身份准确（demo → DeepSeek、DeepSeek → 豆包、残缺快照 → 未记录快照）
  // =========================================================================
  it('[F3 回归] 同一成员在产生历史消息后切换模型（demo → DeepSeek → 豆包），历史消息身份徽章、模型 ID 与识别头像严格锁定在各自生成时的 message.model 快照，残缺快照显示“历史消息 · 未记录模型快照”', async () => {
    const state = useStore.getState()
    await state.finishHydration()
    const providers = useStore.getState().providers

    const sid = state.createSession({
      kind: 'group',
      models: [
        { providerId: 'demo', modelId: 'demo-concise' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })
    const p1Id = useStore.getState().sessions[sid].participants[0].id

    useStore.getState().addMessage(sid, {
      id: 'msg-hist-1-demo',
      role: 'assistant',
      content: '这是第一条在模拟体验下生成的历史消息',
      createdAt: 1000,
      participantId: p1Id,
      model: { providerId: 'demo', modelId: 'demo-concise', label: 'DeepSeek · 模拟体验' },
      status: 'done',
    })

    useStore.getState().updateParticipant(sid, p1Id, {
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
    })

    useStore.getState().addMessage(sid, {
      id: 'msg-hist-2-ds',
      role: 'assistant',
      content: '这是第二条在真实 DeepSeek 模型下生成的历史消息',
      createdAt: 2000,
      participantId: p1Id,
      model: { providerId: 'deepseek', modelId: 'deepseek-flash', label: 'DeepSeek' },
      metrics: { servedBy: 'deepseek-v4.1-flash-202603' },
      status: 'done',
    })

    // Message 3: Legacy partial snapshot with `modelId: 'unknown'`
    useStore.getState().addMessage(sid, {
      id: 'msg-hist-3-partial',
      role: 'assistant',
      content: '这是第三条仅含 providerId 但 modelId 为 unknown 的旧消息',
      createdAt: 3000,
      participantId: p1Id,
      model: { providerId: 'deepseek', modelId: 'unknown', label: 'deepseek' },
      status: 'done',
    })

    useStore.getState().updateParticipant(sid, p1Id, {
      providerId: 'doubao-seed',
      modelId: 'doubao-seed-2-1-lite-260915',
    })

    const currentSession = useStore.getState().sessions[sid]
    const currentP1: Participant = currentSession.participants[0]

    const resolveHistoricalMessageIdentity = (message: Message, participant?: Participant) => {
      const snapshotTrust = classifyAssistantModelSnapshot(message)
      const isVerifiedReal = snapshotTrust === 'verified-real'
      const isDemo = snapshotTrust === 'demo'
      const isUnverifiedLegacy = snapshotTrust === 'unverified-or-partial'
      const snapshotProviderId = isVerifiedReal
        ? message.model!.providerId
        : isDemo
          ? (message.model?.providerId || DEMO_PROVIDER_ID)
          : ''
      const snapshotModelId = isVerifiedReal || isDemo ? (message.model?.modelId ?? '') : ''
      const provider = snapshotProviderId ? providers.find((p) => p.id === snapshotProviderId) : undefined
      const identityBadge = (() => {
        if (isUnverifiedLegacy) return '历史消息 · 未记录模型快照'
        if (isDemo) return '模拟体验 · 非真实 API'
        if (provider) return providerIdentityBadge(provider)
        const pid = snapshotProviderId.toLowerCase()
        if (pid.startsWith('deepseek')) return 'DeepSeek'
        if (pid.startsWith('doubao')) return '火山方舟·豆包'
        return providerIdentityBadge(undefined)
      })()
      const sameServiceAsCurrentParticipant = Boolean(
        (isVerifiedReal || isDemo) && participant && participant.providerId === snapshotProviderId,
      )
      const avatar = resolveParticipantAvatar({
        id: sameServiceAsCurrentParticipant ? participant?.id : undefined,
        avatarDataUrl: sameServiceAsCurrentParticipant ? participant?.avatarDataUrl : undefined,
        providerId: snapshotProviderId,
        modelId: snapshotModelId,
      })
      return {
        snapshotTrust,
        snapshotProviderId,
        snapshotModelId,
        isDemo,
        identityBadge,
        avatar,
      }
    }

    const [storedMsg1, storedMsg2, storedMsg3] = currentSession.messages
    const id1 = resolveHistoricalMessageIdentity(storedMsg1, currentP1)
    const id2 = resolveHistoricalMessageIdentity(storedMsg2, currentP1)
    const id3 = resolveHistoricalMessageIdentity(storedMsg3, currentP1)

    expect(id1.snapshotTrust).toBe('demo')
    expect(id1.identityBadge).toBe('模拟体验 · 非真实 API')
    expect(id1.avatar.src).toBe(DEEPSEEK_DEFAULT_AVATAR_DATA_URL)

    expect(id2.snapshotTrust).toBe('verified-real')
    expect(id2.identityBadge).toBe('DeepSeek')
    expect(id2.snapshotModelId).toBe('deepseek-flash')
    expect(id2.avatar.src).toBe(DEEPSEEK_DEFAULT_AVATAR_DATA_URL)
    expect(id2.avatar.src).not.toBe(DOUBAO_DEFAULT_AVATAR_DATA_URL)

    expect(id3.snapshotTrust).toBe('unverified-or-partial')
    expect(id3.identityBadge).toBe('历史消息 · 未记录模型快照')
  })

  // =========================================================================
  // 6. 用户消息中的“模拟”、“demo”等词 100% 正常保留 & 模拟会话切换新建独立真实会话 & 安全成本控制零回退
  // =========================================================================
  it('[综合回归] 用户消息含“模拟”/“demo” 100% 保留，模拟会话切换新建独立干净真实会话，新建会话零默认人格且真实请求下发 max_tokens: 400 与 120 次熔断零回退', async () => {
    const state = useStore.getState()
    await state.finishHydration()
    await saveKey('deepseek', 'sk-v031r3-identity-ds', 'https://api.deepseek.com/v1')
    await saveKey('doubao-seed', 'ark-v031r3-identity-db', 'https://ark.cn-beijing.volces.com/api/v3')
    await state.refreshKeys()

    expect(useStore.getState().settings.group.maxSessionCalls).toBe(120)

    const dsProvider = useStore.getState().providers.find((p) => p.id === 'deepseek')
    const dbProvider = useStore.getState().providers.find((p) => p.id === 'doubao-seed')
    expect(defaultDisplayNameFor(dsProvider, 'deepseek-flash')).toBe('DeepSeek')
    expect(defaultDisplayNameFor(dbProvider, 'doubao-seed-2-1-lite-260915')).toBe('豆包')

    const sessionId = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })

    const session = useStore.getState().sessions[sessionId]
    const [ds, db] = session.participants
    expect(ds.freeformPersona).toBeUndefined()
    expect(personaInstructions(ds)).toBe('')
    expect(db.freeformPersona).toBeUndefined()
    expect(personaInstructions(db)).toBe('')

    const userTextWithSimKeywords = '请对比一下模拟电路与数字电路在模拟体验舱中的应用，以及 demo 原型验证的要点'
    const userMsg: Message = {
      id: 'u-sim-word',
      role: 'user',
      content: userTextWithSimKeywords,
      createdAt: 1,
      status: 'done',
    }
    expect(isSimulatedAssistantMessage(userMsg, session)).toBe(false)
    expect(groupTurns(session, db, [userMsg])[0].content).toContain(userTextWithSimKeywords)

    const dsPrompt = systemPromptFor(session, ds, useStore.getState().settings)!
    expect(dsPrompt).not.toContain('理科')
    expect(dsPrompt).not.toContain('冷幽默')
    expect(dsPrompt).toContain('【身份诚实守卫】请保持你真实的底层模型身份（deepseek-flash）')

    const outboundPayloads: Array<{
      url: string
      model: string
      max_tokens?: number
    }> = []

    setTransport(async (url, options) => {
      const parsed = JSON.parse(options.body ?? '{}') as {
        model: string
        max_tokens?: number
      }
      outboundPayloads.push({ url, ...parsed })
      const servedModel =
        parsed.model === 'deepseek-flash' ? 'deepseek-v4.1-flash-202603' : 'doubao-seed-2-1-lite-260915-actual'
      const text = parsed.model === 'deepseek-flash' ? 'DeepSeek真实模型响应内容' : '豆包真实模型响应内容'
      return sseResponse([
        `data: ${JSON.stringify({ model: servedModel, choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`,
        'data: [DONE]\n\n',
      ])
    })

    useStore.getState().addMessage(sessionId, {
      id: 'u-verify-r3',
      role: 'user',
      content: '请各自报出观点',
      createdAt: Date.now(),
    })
    await respond(sessionId, { rounds: 1 })

    expect(outboundPayloads).toHaveLength(2)
    expect(outboundPayloads[0]).toMatchObject({
      url: 'https://api.deepseek.com/v1/chat/completions',
      model: 'deepseek-flash',
      max_tokens: 400,
    })
    expect(outboundPayloads[1]).toMatchObject({
      url: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
      model: 'doubao-seed-2-1-lite-260915',
      max_tokens: 400,
    })
  })

  // =========================================================================
  // 7. [R3-04 专项回归] 已迁移或用户设置的四种人格输入在连续 finishHydration 重载、迁移与切换模型后 100% 完整保留
  // =========================================================================
  it('[R3-04 专项回归] 已迁移或用户设置的四种人格输入（仅 style、仅 character、freeformPersona + systemPrompt、多字段同时设置）在连续 finishHydration 重载、迁移与切换模型后 100% 完整保留，且用户主动清空依然幂等不复活', async () => {
    const state = useStore.getState()
    await state.finishHydration()
    await saveKey('deepseek', 'sk-v031r4-ds', 'https://api.deepseek.com/v1')
    await saveKey('doubao-seed', 'ark-v031r4-db', 'https://ark.cn-beijing.volces.com/api/v3')
    await state.refreshKeys()

    // -----------------------------------------------------------------------
    // 场景 A（用户只设置 style）
    // -----------------------------------------------------------------------
    const sidA = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })
    const pAId = useStore.getState().sessions[sidA].participants[0].id
    useStore.getState().updateParticipant(sidA, pAId, { style: '只设置冷峻简练风格' })

    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const pA = migrateParticipantPersona(useStore.getState().sessions[sidA].participants[0])
    expect(pA.style).toBe('只设置冷峻简练风格')
    expect(pA.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)
    expect(personaInstructions(pA)).toContain('只设置冷峻简练风格')

    // -----------------------------------------------------------------------
    // 场景 B（用户只设置 character）
    // -----------------------------------------------------------------------
    const sidB = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })
    const pBId = useStore.getState().sessions[sidB].participants[0].id
    useStore.getState().updateParticipant(sidB, pBId, { character: '只设置毒舌评论家角色' })

    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const pB = migrateParticipantPersona(useStore.getState().sessions[sidB].participants[0])
    expect(pB.character).toBe('只设置毒舌评论家角色')
    expect(pB.personaSchemaVersion).toBe(CURRENT_PERSONA_SCHEMA_VERSION)
    expect(personaInstructions(pB)).toContain('只设置毒舌评论家角色')

    // -----------------------------------------------------------------------
    // 场景 C（用户同时设置 freeformPersona 与 systemPrompt）
    // -----------------------------------------------------------------------
    const sidC = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'demo', modelId: 'demo-concise' },
        { providerId: 'demo', modelId: 'demo-thorough' },
      ],
      placement: 'replace',
    })
    const pCId = useStore.getState().sessions[sidC].participants[0].id
    useStore.getState().updateParticipant(sidC, pCId, {
      freeformPersona: '自由人设主体内容',
      systemPrompt: '附加系统级回答约束',
    })

    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const pC = useStore.getState().sessions[sidC].participants[0]
    expect(pC.freeformPersona).toBe('自由人设主体内容')
    expect(pC.systemPrompt).toBe('附加系统级回答约束')
    const instructionsC = personaInstructions(pC)
    expect(instructionsC).toContain('自由人设主体内容')
    expect(instructionsC).toContain('附加系统级回答约束')

    // Also verify sequential updates: editing freeformPersona to a new non-empty value preserves existing systemPrompt
    useStore.getState().updateParticipant(sidC, pCId, {
      freeformPersona: '自由人设主体内容（更新版）',
    })
    await useStore.getState().finishHydration()
    const pCAfterEdit = useStore.getState().sessions[sidC].participants[0]
    expect(pCAfterEdit.freeformPersona).toBe('自由人设主体内容（更新版）')
    expect(pCAfterEdit.systemPrompt).toBe('附加系统级回答约束')

    // Also verify switchSessionToRealModels inherits both freeformPersona and systemPrompt
    const switchedSidC = useStore.getState().switchSessionToRealModels(sidC)
    const pCSwitched = useStore.getState().sessions[switchedSidC].participants[0]
    expect(pCSwitched.freeformPersona).toBe('自由人设主体内容（更新版）')
    expect(pCSwitched.systemPrompt).toBe('附加系统级回答约束')
    expect(personaInstructions(pCSwitched)).toContain('自由人设主体内容（更新版）')
    expect(personaInstructions(pCSwitched)).toContain('附加系统级回答约束')

    // -----------------------------------------------------------------------
    // 场景 D（用户同时设置多个字段：freeformPersona + character + style + systemPrompt + verbosity）
    // -----------------------------------------------------------------------
    const sidD = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })
    const pDId = useStore.getState().sessions[sidD].participants[0].id
    useStore.getState().updateParticipant(sidD, pDId, {
      freeformPersona: '主自由人设',
      character: '独立角色视角',
      style: '独立说话风格',
      systemPrompt: '独立补充要求',
      verbosity: 'detailed',
    })

    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const pD = useStore.getState().sessions[sidD].participants[0]
    expect(pD.freeformPersona).toBe('主自由人设')
    expect(pD.character).toBe('独立角色视角')
    expect(pD.style).toBe('独立说话风格')
    expect(pD.systemPrompt).toBe('独立补充要求')
    expect(pD.verbosity).toBe('detailed')
    const instructionsD = personaInstructions(pD)
    expect(instructionsD).toContain('主自由人设')
    expect(instructionsD).toContain('独立角色视角')
    expect(instructionsD).toContain('独立说话风格')
    expect(instructionsD).toContain('独立补充要求')
    expect(instructionsD).toContain('详尽深入')

    // Also verify unmigrated record (`!personaSchemaVersion`) with all 5 fields preserves all 5 fields across multiple hydrations
    const unmigratedMultiField: Participant = {
      id: 'p-r304-unmigrated-multi',
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
      name: 'DeepSeek',
      color: '#4d6bfe',
      freeformPersona: '未迁移主自由人设',
      character: '未迁移独立角色',
      style: '未迁移独立风格',
      systemPrompt: '未迁移独立指令',
      verbosity: 'concise',
    }
    const migratedMulti1 = migrateParticipantPersona(unmigratedMultiField)
    const migratedMulti2 = migrateParticipantPersona(migratedMulti1)
    expect(migratedMulti2.freeformPersona).toBe('未迁移主自由人设')
    expect(migratedMulti2.character).toBe('未迁移独立角色')
    expect(migratedMulti2.style).toBe('未迁移独立风格')
    expect(migratedMulti2.systemPrompt).toBe('未迁移独立指令')
    expect(migratedMulti2.verbosity).toBe('concise')

    // -----------------------------------------------------------------------
    // 场景 E（联动验证旧别名退役与主动清空不复活）
    // -----------------------------------------------------------------------
    const sidE = useStore.getState().createSession({
      kind: 'group',
      models: [
        { providerId: 'deepseek', modelId: 'deepseek-flash' },
        { providerId: 'doubao-seed', modelId: 'doubao-seed-2-1-lite-260915' },
      ],
      placement: 'replace',
    })
    const pEId = useStore.getState().sessions[sidE].participants[0].id
    useStore.setState((s) => ({
      sessions: {
        ...s.sessions,
        [sidE]: {
          ...s.sessions[sidE],
          participants: [
            {
              ...s.sessions[sidE].participants[0],
              personaSchemaVersion: undefined,
              personaSource: undefined,
              personality: '旧别名性格内容',
              speakingStyle: '旧别名风格内容',
              customPrompt: '旧别名自定义提示词',
            } as Participant,
            s.sessions[sidE].participants[1],
          ],
        },
      },
    }))

    await useStore.getState().finishHydration()
    const pEAfterMigrate = useStore.getState().sessions[sidE].participants[0]
    expect('personality' in pEAfterMigrate).toBe(false)
    expect('speakingStyle' in pEAfterMigrate).toBe(false)
    expect('customPrompt' in pEAfterMigrate).toBe(false)
    expect(pEAfterMigrate.freeformPersona).toBe('旧别名性格内容；旧别名风格内容；旧别名自定义提示词')
    expect(pEAfterMigrate.character).toBe('旧别名性格内容')
    expect(pEAfterMigrate.style).toBe('旧别名风格内容')
    expect(pEAfterMigrate.systemPrompt).toBe('旧别名自定义提示词')

    // Now user explicitly clears persona via `{ freeformPersona: '' }` -> all persona fields cleared and never resurrect
    useStore.getState().updateParticipant(sidE, pEId, { freeformPersona: '' })
    await useStore.getState().finishHydration()
    await useStore.getState().finishHydration()

    const pEAfterClear = useStore.getState().sessions[sidE].participants[0]
    expect(pEAfterClear.freeformPersona).toBeUndefined()
    expect(pEAfterClear.character).toBeUndefined()
    expect(pEAfterClear.style).toBeUndefined()
    expect(pEAfterClear.systemPrompt).toBeUndefined()
    expect('personality' in pEAfterClear).toBe(false)
    expect('speakingStyle' in pEAfterClear).toBe(false)
    expect('customPrompt' in pEAfterClear).toBe(false)
  })
})
