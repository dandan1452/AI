import { useMemo } from 'react'
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'
import { create } from 'zustand'
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware'
import type { ChatGPTAccount } from '../../../shared/bridge'
import { isSafeAvatarDataUrl } from '../lib/avatar'
import { listSavedKeys, redactSecrets, removeKey } from '../lib/keys'
import { bridge, hasBackend, newId } from '../lib/platform'
import { autoTitle } from '../lib/prompt'
import {
  DEMO_PROVIDER_ID,
  PRESETS,
  colorFor,
  defaultProviders,
  demoProvider,
  providerFromPreset,
} from '../lib/providers/presets'
import type {
  FeatureFlags,
  GroupSettings,
  Message,
  ModelInfo,
  ModelRef,
  Participant,
  ProviderConfig,
  Session,
  SessionKind,
  Settings,
  SettingsTab,
} from '../lib/types'

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  sendOnEnter: true,
  showMetrics: false,
  defaultModel: undefined,
  defaultSystemPrompt: '',
  temperature: null,
  maxOutputTokens: 64000,
  features: { splitView: false, broadcast: false, compare: false, groupChat: true, demoProvider: true },
  group: { rounds: 3, order: 'sequential', announceRoster: true, requestTimeoutMs: 60000, maxSessionCalls: 120 },
  chatgptWelcomeSeen: true,
  chatgptOffered: true,
}

export const MAX_PANES = 6

export type Placement = 'replace' | 'split' | 'none'

interface PersistedState {
  sessions: Record<string, Session>
  providers: ProviderConfig[]
  settings: Settings
  panes: string[]
  focusedPane: string | null
  sidebarOpen: boolean
  defaultAvatars: Record<string, string>
}

export interface AppState extends PersistedState {
  hydrated: boolean
  /** Provider id -> origin its saved key is locked to. Not persisted. */
  savedKeys: Record<string, string>
  running: Record<string, boolean>
  /** Panes left out of the next broadcast. */
  excludedTargets: Record<string, boolean>
  settingsOpen: boolean
  settingsTab: SettingsTab
  /** Provider to select when Settings opens on the Providers tab. */
  settingsProviderId: string | null
  /** Participant ID currently open in the WeChat-style member profile / freeform persona card. */
  activePersonaParticipantId: string | null
  compareBroadcastId: string | null
  newCompareOpen: boolean
  /** Sign in with ChatGPT accounts by provider id (desktop only). Not persisted. */
  chatgptAccounts: Record<string, ChatGPTAccount>
  chatgptWelcomeOpen: boolean

  finishHydration(): Promise<void>
  refreshKeys(): Promise<void>
  refreshChatGPT(): Promise<void>
  setChatGPTWelcomeOpen(open: boolean): void

  createSession(options: { kind: SessionKind; models?: ModelRef[]; placement?: Placement }): string
  updateSession(id: string, patch: Partial<Session>): void
  deleteSession(id: string): void
  renameSession(id: string, title: string): void
  setChatModel(sessionId: string, ref: ModelRef): void
  addParticipant(sessionId: string, ref: ModelRef): void
  updateParticipant(sessionId: string, participantId: string, patch: Partial<Participant>): void
  setParticipantAvatar(sessionId: string, participantId: string, avatarDataUrl: string): void
  resetParticipantAvatar(sessionId: string, participantId: string): void
  removeParticipant(sessionId: string, participantId: string): void
  moveParticipant(sessionId: string, participantId: string, direction: 'left' | 'right'): void
  duplicateParticipant(sessionId: string, participantId: string): void
  switchSessionToRealModels(sessionId: string): void

  addMessage(sessionId: string, message: Message): void
  patchMessage(sessionId: string, messageId: string, patch: Partial<Message> | ((m: Message) => Partial<Message>)): void
  appendToMessage(sessionId: string, messageId: string, text: string, reasoning: string, transform?: (s: string) => string): void
  truncateFrom(sessionId: string, messageId: string): void
  autoTitle(sessionId: string, text: string, prefix?: string): void

  openSession(id: string, placement: Placement): void
  setPanes(ids: string[]): void
  closePane(id: string): void
  focusPane(id: string): void
  toggleTarget(id: string): void
  setRunning(id: string, running: boolean): void

  addProvider(presetId: string): string
  updateProvider(id: string, patch: Partial<ProviderConfig>): void
  removeProvider(id: string): void
  setProviderModels(id: string, models: ModelInfo[]): void

  updateSettings(patch: Partial<Settings>): void
  updateFeatures(patch: Partial<FeatureFlags>): void
  updateGroupSettings(patch: Partial<GroupSettings>): void
  resetSettings(): void

  openSettings(tab?: SettingsTab, providerId?: string): void
  closeSettings(): void
  openPersonaEditor(participantId: string | null): void
  openCompare(broadcastId: string): void
  closeCompare(): void
  setNewCompareOpen(open: boolean): void
  toggleSidebar(): void

  importSessions(sessions: Session[], providers?: ProviderConfig[]): number
  deleteAllSessions(): void
}

// ---------------------------------------------------------------------------
// Selectors and helpers (usable outside React)
// ---------------------------------------------------------------------------

export type ReadinessState = Pick<AppState, 'savedKeys' | 'settings' | 'chatgptAccounts'>

export function providerReady(state: ReadinessState, provider: ProviderConfig | undefined): boolean {
  return providerProblem(state, provider) === null
}

/** Why a provider cannot be used right now, or null when it can. */
export function providerProblem(state: ReadinessState, provider: ProviderConfig | undefined): string | null {
  if (!provider) return '该模型所属的服务商已被移除，请重新选择模型。'
  if (!provider.enabled) return `已在「设置 → 模型连接」中停用 ${provider.name}。`
  if (provider.kind === 'demo') return state.settings.features.demoProvider ? null : '已在「设置 → 功能开关」中关闭本地模拟角色。'
  if (provider.kind === 'chatgpt') {
    if (!hasBackend) return 'Sign in with ChatGPT 仅支持本地服务模式。'
    const account = state.chatgptAccounts[provider.id]
    if (!account?.signedIn) return '尚未登录 ChatGPT 账号。'
    if (!account.planEnabled) return '尚未启用 ChatGPT 计划额度。'
    return null
  }
  if (!provider.baseUrl) return `请在「设置 → 模型连接」中为 ${provider.name} 配置接口地址 (Base URL)。`
  if (provider.requiresKey && !(provider.id in state.savedKeys)) {
    return `请在「设置 → 模型连接」中为 ${provider.name} 填入 API Key。`
  }
  return null
}

export function findModel(provider: ProviderConfig | undefined, modelId: string): ModelInfo {
  return provider?.models.find((m) => m.id === modelId) ?? { id: modelId }
}

export function modelLabel(provider: ProviderConfig | undefined, modelId: string): string {
  return provider?.models.find((m) => m.id === modelId)?.label ?? modelId
}

export function effectiveFeatures(settings: Settings): FeatureFlags {
  const f = settings.features
  const broadcast = f.splitView && f.broadcast
  return { ...f, broadcast, compare: broadcast && f.compare }
}

/** Feature flags with their dependencies applied (broadcast needs split view, and so on). */
export function useFeatures(): FeatureFlags {
  const settings = useStore((s) => s.settings)
  return useMemo(() => effectiveFeatures(settings), [settings])
}

export function defaultModelRef(state: ReadinessState & Pick<AppState, 'providers'>): ModelRef | undefined {
  const wanted = state.settings.defaultModel
  if (wanted) {
    const provider = state.providers.find((p) => p.id === wanted.providerId)
    if (providerReady(state, provider)) return wanted
  }
  // Prefer a real provider over the demo one.
  const ready = state.providers.filter((p) => providerReady(state, p))
  const ordered = [...ready.filter((p) => p.kind !== 'demo'), ...ready.filter((p) => p.kind === 'demo')]
  for (const provider of ordered) {
    const model = provider.models.find((m) => !m.hidden)
    if (model) return { providerId: provider.id, modelId: model.id }
  }
  return undefined
}

/** Picks default participants for a new dual-AI group chat: real DeepSeek + Doubao if ready, otherwise the 2 Chinese demo personas. */
export function defaultGroupRefs(state: ReadinessState & Pick<AppState, 'providers'>): ModelRef[] {
  const readyReal = state.providers.filter((p) => p.kind !== 'demo' && providerReady(state, p))
  const withModels = readyReal
    .map((p) => ({ provider: p, models: p.models.filter((m) => !m.hidden) }))
    .filter((x) => x.models.length > 0)
  if (withModels.length >= 2) {
    return withModels.slice(0, 2).map(({ provider, models }) => ({ providerId: provider.id, modelId: models[0].id }))
  }
  if (withModels.length === 1) {
    const { provider, models } = withModels[0]
    if (models.length >= 2) {
      return models.slice(0, 2).map((m) => ({ providerId: provider.id, modelId: m.id }))
    }
    return [
      { providerId: provider.id, modelId: models[0].id },
      { providerId: provider.id, modelId: models[0].id },
    ]
  }
  const demo = state.providers.find((p) => p.id === DEMO_PROVIDER_ID)
  if (demo) {
    return demo.models
      .filter((m) => !m.hidden)
      .slice(0, 2)
      .map((m) => ({ providerId: demo.id, modelId: m.id }))
  }
  return []
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  for (let i = 2; ; i++) {
    const candidate = `${base} #${i}`
    if (!taken.includes(candidate)) return candidate
  }
}

/**
 * Maps a model reference to lookup keys in `defaultAvatars` (`modelId`, `providerId`, and `role:deepseek` / `role:doubao`)
 * so custom avatars set for a participant are automatically inherited when creating new group chats or switching from demo to real models.
 */
function avatarKeysFor(ref: ModelRef): string[] {
  const keys = [ref.modelId, ref.providerId]
  if (ref.providerId.startsWith('deepseek') || ref.modelId === 'demo-concise') {
    keys.push('role:deepseek', 'deepseek', 'demo-concise')
  }
  if (ref.providerId.startsWith('doubao') || ref.modelId === 'demo-thorough') {
    keys.push('role:doubao', 'doubao-seed', 'doubao-bot', 'demo-thorough')
  }
  return keys
}

export function lookupDefaultAvatar(defaultAvatars: Record<string, string> | undefined, ref: ModelRef): string | undefined {
  if (!defaultAvatars) return undefined
  for (const key of avatarKeysFor(ref)) {
    const candidate = defaultAvatars[key]
    if (candidate && isSafeAvatarDataUrl(candidate)) {
      return candidate
    }
  }
  return undefined
}

export const DEEPSEEK_DEFAULT_FREEFORM_PERSONA =
  '嘴硬心软、思维敏锐的理科老友。说话直来直去、带点冷幽默，最烦长篇大论的套话和端着架子。平时聊起天来喜欢一针见血指出好玩的规律，我吐槽的时候会先站在我这边帮腔，再冷不丁给个神转折建议。'

export const DOUBAO_DEFAULT_FREEFORM_PERSONA =
  '热情有梗、生活感拉满的贴心聊天搭子。性格开朗温暖、情商高、脑洞大，说话像微信群里的熟人一样自然亲切。喜欢从日常生活细节切入接梗、举身边的例子或好奇反问，总能把场子聊热乎。'

export function defaultFreeformPersonaFor(ref: { providerId?: string; modelId?: string; id?: string }): string | undefined {
  const providerId = (ref.providerId ?? '').toLowerCase()
  const modelId = (ref.modelId ?? '').toLowerCase()
  const id = (ref.id ?? '').toLowerCase()
  if (providerId.startsWith('deepseek') || modelId === 'demo-concise' || id.includes('deepseek')) {
    return DEEPSEEK_DEFAULT_FREEFORM_PERSONA
  }
  if (providerId.startsWith('doubao') || modelId === 'demo-thorough' || id.includes('doubao')) {
    return DOUBAO_DEFAULT_FREEFORM_PERSONA
  }
  return undefined
}

/**
 * Seamlessly upgrades legacy V0.1/V0.2 participants that only had `character`/`style`/`systemPrompt`
 * (or `personality`/`speakingStyle`/`customPrompt`) by synthesizing `freeformPersona`.
 */
export function migrateParticipantPersona(
  p: Participant & { personality?: string; speakingStyle?: string; customPrompt?: string },
): Participant {
  if (p.freeformPersona?.trim()) {
    return p
  }
  const legacyCharacter = (p.character ?? p.personality ?? '').trim()
  const legacyStyle = (p.style ?? p.speakingStyle ?? '').trim()
  const legacyCustom = (p.systemPrompt ?? p.customPrompt ?? '').trim()

  const isDefaultV02DeepSeek =
    legacyStyle === '敏锐幽默、直击本质' &&
    legacyCharacter.startsWith('思维快、带点冷幽默的理科损友') &&
    !legacyCustom
  const isDefaultV02Doubao =
    legacyStyle === '温暖风趣、生活感强' &&
    legacyCharacter.startsWith('脑洞大、接地气的聊天搭子') &&
    !legacyCustom

  let synthesized: string | undefined
  if (isDefaultV02DeepSeek) {
    synthesized = DEEPSEEK_DEFAULT_FREEFORM_PERSONA
  } else if (isDefaultV02Doubao) {
    synthesized = DOUBAO_DEFAULT_FREEFORM_PERSONA
  } else {
    const segments = [legacyCharacter, legacyStyle, legacyCustom].filter(Boolean)
    synthesized = segments.length > 0 ? segments.join('；') : defaultFreeformPersonaFor(p)
  }

  return {
    ...p,
    ...(synthesized ? { freeformPersona: synthesized } : {}),
  }
}

export function makeParticipant(
  providers: ProviderConfig[],
  ref: ModelRef,
  existing: Participant[],
  defaultAvatars?: Record<string, string>,
): Participant {
  const provider = providers.find((p) => p.id === ref.providerId)
  const isDeepSeek = ref.providerId.startsWith('deepseek') || ref.modelId === 'demo-concise'
  const isDoubao = ref.providerId.startsWith('doubao') || ref.modelId === 'demo-thorough'
  const avatarDataUrl = lookupDefaultAvatar(defaultAvatars, ref)
  return {
    id: newId(),
    providerId: ref.providerId,
    modelId: ref.modelId,
    name: uniqueName(modelLabel(provider, ref.modelId), existing.map((p) => p.name)),
    color: colorFor(provider, ref.modelId, existing.map((p) => p.color)),
    freeformPersona: isDeepSeek
      ? DEEPSEEK_DEFAULT_FREEFORM_PERSONA
      : isDoubao
        ? DOUBAO_DEFAULT_FREEFORM_PERSONA
        : undefined,
    style: isDeepSeek ? '敏锐幽默、直击本质' : isDoubao ? '温暖风趣、生活感强' : undefined,
    character: isDeepSeek
      ? '思维快、带点冷幽默的理科损友，喜欢冷不丁抛出一个反直觉的规律或真相，说话精炼不端着'
      : isDoubao
        ? '脑洞大、接地气的聊天搭子，擅长从日常生活细节切入，喜欢接梗、举身边的例子或好奇追问'
        : undefined,
    verbosity: 'concise',
    ...(avatarDataUrl ? { avatarDataUrl } : {}),
  }
}

const DATED_SNAPSHOT = /-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/

function mergeModels(current: ModelInfo[], fetched: ModelInfo[], hideSnapshots: boolean): ModelInfo[] {
  const previous = new Map(current.map((m) => [m.id, m]))
  const merged = fetched.map((m) => {
    const old = previous.get(m.id)
    const hidden = old ? old.hidden : hideSnapshots && DATED_SNAPSHOT.test(m.id) && fetched.length > 8
    return { ...m, hidden }
  })
  const custom = current.filter((m) => m.custom && !fetched.some((f) => f.id === m.id))
  return [...merged, ...custom]
}

function isEmpty(session: Session | undefined): boolean {
  return !!session && session.messages.length === 0
}

function touch(session: Session, patch: Partial<Session>): Session {
  return { ...session, ...patch, updatedAt: Date.now() }
}

/** Sanitizes sessions before saving or exporting so no API key or unsafe avatar URL can ever persist. */
export function scrubSessionSecrets(session: Session): Session {
  return {
    ...session,
    title: redactSecrets(session.title),
    systemPrompt: session.systemPrompt ? redactSecrets(session.systemPrompt) : undefined,
    participants: session.participants.map((p) => ({
      ...p,
      name: redactSecrets(p.name),
      freeformPersona: p.freeformPersona ? redactSecrets(p.freeformPersona) : undefined,
      systemPrompt: p.systemPrompt ? redactSecrets(p.systemPrompt) : undefined,
      style: p.style ? redactSecrets(p.style) : undefined,
      character: p.character ? redactSecrets(p.character) : undefined,
      avatarDataUrl: p.avatarDataUrl && isSafeAvatarDataUrl(p.avatarDataUrl) ? p.avatarDataUrl : undefined,
    })),
    messages: session.messages.map((m) => ({
      ...m,
      content: redactSecrets(m.content),
      reasoning: m.reasoning ? redactSecrets(m.reasoning) : undefined,
      error: m.error ? redactSecrets(m.error) : undefined,
      notice: m.notice ? redactSecrets(m.notice) : undefined,
    })),
  }
}

// ---------------------------------------------------------------------------
// Persistence: IndexedDB, written at most twice a second while streaming,
// with automatic secret redaction and non-crashing fallback on storage error.
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'parallax-state'
let pendingWrite: { name: string; value: StorageValue<PersistedState> } | null = null
let writeTimer: ReturnType<typeof setTimeout> | null = null

export function flushPersist() {
  if (writeTimer) {
    clearTimeout(writeTimer)
    writeTimer = null
  }
  if (pendingWrite) {
    const { name, value } = pendingWrite
    pendingWrite = null
    const scrubbedSessions: Record<string, Session> = {}
    for (const [id, s] of Object.entries(value.state.sessions ?? {})) {
      scrubbedSessions[id] = scrubSessionSecrets(s)
    }
    const safeAvatars: Record<string, string> = {}
    for (const [k, url] of Object.entries(value.state.defaultAvatars ?? {})) {
      if (isSafeAvatarDataUrl(url)) safeAvatars[k] = url
    }
    const safeValue: StorageValue<PersistedState> = {
      ...value,
      state: {
        ...value.state,
        sessions: scrubbedSessions,
        defaultAvatars: safeAvatars,
      },
    }
    if (typeof indexedDB !== 'undefined') {
      try {
        void idbSet(name, safeValue).catch((err) => console.warn('Local history storage write skipped:', err))
      } catch (err) {
        console.warn('Local history storage write skipped:', err)
      }
    }
  }
}

const storage: PersistStorage<PersistedState> = {
  async getItem(name) {
    try {
      if (typeof indexedDB !== 'undefined') {
        const value = await idbGet<StorageValue<PersistedState>>(name)
        if (value) return value
      }
      const legacy = typeof localStorage !== 'undefined' ? localStorage.getItem(name) : null
      return legacy ? (JSON.parse(legacy) as StorageValue<PersistedState>) : null
    } catch (err) {
      console.warn('Local history storage read fallback (non-fatal):', err)
      return null
    }
  },
  setItem(name, value) {
    pendingWrite = { name, value }
    if (!writeTimer) writeTimer = setTimeout(flushPersist, 500)
  },
  async removeItem(name) {
    try {
      if (typeof indexedDB !== 'undefined') {
        await idbDel(name)
      }
    } catch (err) {
      console.warn('Local history storage remove skipped:', err)
    }
  },
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPersist)
}

function newSession(kind: SessionKind, participants: Participant[]): Session {
  const now = Date.now()
  return {
    id: newId(),
    title: kind === 'group' ? '双 AI 群聊讨论' : '新对话',
    kind,
    participants,
    messages: [],
    createdAt: now,
    updatedAt: now,
    rounds: kind === 'group' ? 3 : undefined,
  }
}

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      sessions: {},
      providers: [],
      settings: DEFAULT_SETTINGS,
      panes: [],
      focusedPane: null,
      sidebarOpen: true,
      defaultAvatars: {},

      hydrated: false,
      savedKeys: {},
      running: {},
      excludedTargets: {},
      settingsOpen: false,
      settingsTab: 'providers',
      settingsProviderId: null,
      activePersonaParticipantId: null,
      compareBroadcastId: null,
      newCompareOpen: false,
      chatgptAccounts: {},
      chatgptWelcomeOpen: false,

      async finishHydration() {
        const state = get()
        // Always ensure V0.1/V0.2.1 built-in providers (deepseek, doubao-seed, doubao-bot) exist with up-to-date models and max_tokens
        const defaults = defaultProviders()
        const existingMap = new Map(state.providers.map((p) => [p.id, p]))
        const mergedProviders: ProviderConfig[] = []
        const legacyDoubaoIds = new Set(['doubao-seed-2-0-lite-260215', 'doubao-seed-2-0-pro-260215'])
        for (const def of defaults) {
          const prev = existingMap.get(def.id)
          if (prev) {
            const filteredPrevModels = prev.models.filter((m) => !legacyDoubaoIds.has(m.id))
            const forceMaxTokens =
              ['deepseek', 'doubao-seed', 'doubao-bot'].includes(def.id) &&
              (!prev.maxTokensParam || prev.maxTokensParam === 'none')
            mergedProviders.push({
              ...def,
              ...prev,
              name: def.name,
              baseUrl: prev.baseUrl || def.baseUrl,
              maxTokensParam: forceMaxTokens ? 'max_tokens' : (prev.maxTokensParam ?? def.maxTokensParam),
              models: mergeModels(filteredPrevModels, def.models, false),
            })
            existingMap.delete(def.id)
          } else {
            mergedProviders.push(def)
          }
        }
        for (const leftover of existingMap.values()) {
          if (leftover.id !== DEMO_PROVIDER_ID && leftover.kind !== 'chatgpt') {
            mergedProviders.push(leftover)
          }
        }
        mergedProviders.push(demoProvider())

        const migrateModelId = (modelId: string) => {
          if (modelId === 'doubao-seed-2-0-lite-260215') return 'doubao-seed-2-1-lite-260915'
          if (modelId === 'doubao-seed-2-0-pro-260215') return 'doubao-seed-2-1-pro-260915'
          return modelId
        }

        const prevMaxCalls = state.settings.group?.maxSessionCalls
        const migratedMaxCalls = !prevMaxCalls || prevMaxCalls === 30 ? DEFAULT_SETTINGS.group.maxSessionCalls : prevMaxCalls
        const rawDefaultModel = state.settings.defaultModel
        const migratedDefaultModel = rawDefaultModel
          ? { ...rawDefaultModel, modelId: migrateModelId(rawDefaultModel.modelId) }
          : undefined

        const settings: Settings = {
          ...DEFAULT_SETTINGS,
          ...state.settings,
          defaultModel: migratedDefaultModel,
          features: { ...DEFAULT_SETTINGS.features, ...state.settings.features, groupChat: true },
          group: { ...DEFAULT_SETTINGS.group, ...state.settings.group, maxSessionCalls: migratedMaxCalls },
          chatgptWelcomeSeen: true,
          chatgptOffered: true,
        }

        const safeAvatars: Record<string, string> = {}
        for (const [k, url] of Object.entries(state.defaultAvatars ?? {})) {
          if (isSafeAvatarDataUrl(url)) safeAvatars[k] = url
        }

        const sessions: Record<string, Session> = {}
        for (const session of Object.values(state.sessions)) {
          const interrupted = session.messages.some((m) => m.status === 'streaming')
          const cleaned: Session = {
            ...session,
            participants: session.participants.map((p) =>
              migrateParticipantPersona({
                ...p,
                modelId: migrateModelId(p.modelId),
              }),
            ),
            messages: interrupted
              ? session.messages.map((m) => (m.status === 'streaming' ? { ...m, status: 'stopped' as const } : m))
              : session.messages,
          }
          sessions[session.id] = scrubSessionSecrets(cleaned)
        }
        let panes = state.panes.filter((id) => sessions[id])
        if (!settings.features.splitView) panes = panes.slice(0, 1)
        for (const session of Object.values(sessions)) {
          if (isEmpty(session) && !panes.includes(session.id)) delete sessions[session.id]
        }
        set({ providers: mergedProviders, settings, sessions, panes, defaultAvatars: safeAvatars })

        try {
          const [savedKeys, chatgptAccounts] = await Promise.all([listSavedKeys(), loadChatGPTAccounts()])
          set({ savedKeys, chatgptAccounts })
        } catch (err) {
          console.error('Could not read saved credentials', err)
        }

        // Default to opening a Group Chat room out of the box!
        if (panes.length === 0) {
          const current = get()
          current.createSession({ kind: 'group', models: defaultGroupRefs(current), placement: 'replace' })
        } else {
          set({ focusedPane: state.focusedPane && panes.includes(state.focusedPane) ? state.focusedPane : panes[0] })
        }
        set({ hydrated: true })
      },

      async refreshKeys() {
        try {
          set({ savedKeys: await listSavedKeys() })
        } catch (err) {
          console.error('Could not read saved API keys', err)
          return
        }
        adoptRealModel()
      },

      async refreshChatGPT() {
        try {
          set({ chatgptAccounts: await loadChatGPTAccounts() })
        } catch (err) {
          console.error('Could not read ChatGPT accounts', err)
          return
        }
        adoptRealModel()
      },

      setChatGPTWelcomeOpen(open) {
        set({ chatgptWelcomeOpen: open })
      },

      createSession({ kind, models, placement = 'replace' }) {
        const state = get()
        const refs =
          models ??
          (kind === 'group'
            ? defaultGroupRefs(state)
            : [defaultModelRef(state)].filter((r): r is ModelRef => !!r))
        const participants: Participant[] = []
        for (const ref of kind === 'chat' ? refs.slice(0, 1) : refs) {
          participants.push(makeParticipant(state.providers, ref, participants, state.defaultAvatars))
        }
        const session = newSession(kind, participants)
        set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }))
        if (placement !== 'none') get().openSession(session.id, placement)
        return session.id
      },

      updateSession(id, patch) {
        set((s) => (s.sessions[id] ? { sessions: { ...s.sessions, [id]: touch(s.sessions[id], patch) } } : {}))
      },

      deleteSession(id) {
        set((s) => {
          const sessions = { ...s.sessions }
          delete sessions[id]
          const panes = s.panes.filter((p) => p !== id)
          return { sessions, panes, focusedPane: s.focusedPane === id ? (panes[0] ?? null) : s.focusedPane }
        })
        if (get().panes.length === 0) {
          const current = get()
          current.createSession({ kind: 'group', models: defaultGroupRefs(current), placement: 'replace' })
        }
      },

      renameSession(id, title) {
        const clean = redactSecrets(title.trim())
        if (clean) get().updateSession(id, { title: clean, titleEdited: true })
      },

      setChatModel(sessionId, ref) {
        const state = get()
        const session = state.sessions[sessionId]
        if (!session) return
        const participant = makeParticipant(state.providers, ref, [], state.defaultAvatars)
        get().updateSession(sessionId, { participants: [participant] })
        if (ref.providerId !== DEMO_PROVIDER_ID) set((s) => ({ settings: { ...s.settings, defaultModel: ref } }))
      },

      addParticipant(sessionId, ref) {
        const state = get()
        const session = state.sessions[sessionId]
        if (!session) return
        const participant = makeParticipant(state.providers, ref, session.participants, state.defaultAvatars)
        get().updateSession(sessionId, { participants: [...session.participants, participant] })
      },

      updateParticipant(sessionId, participantId, patch) {
        const session = get().sessions[sessionId]
        if (!session) return
        const safePatch = { ...patch }
        if ('avatarDataUrl' in safePatch && safePatch.avatarDataUrl !== undefined && !isSafeAvatarDataUrl(safePatch.avatarDataUrl)) {
          delete safePatch.avatarDataUrl
        }
        get().updateSession(sessionId, {
          participants: session.participants.map((p) => (p.id === participantId ? { ...p, ...safePatch } : p)),
        })
      },

      // Saves custom avatar both on `participant.avatarDataUrl` (bound to `participant.id`, so nickname renames never lose it)
      // and in `defaultAvatars` (mapped by `providerId` / `modelId` / `role:*`, so new group chats and real-model switches inherit it).
      setParticipantAvatar(sessionId, participantId, avatarDataUrl) {
        if (!isSafeAvatarDataUrl(avatarDataUrl)) {
          throw new Error('安全拦截：非法的头像 Data URL，仅允许不超过 64KB 的 PNG/JPEG/WebP Base64 位图。')
        }
        const state = get()
        const session = state.sessions[sessionId]
        if (!session) return
        const target = session.participants.find((p) => p.id === participantId)
        if (!target) return
        const nextAvatars = { ...state.defaultAvatars }
        for (const k of avatarKeysFor({ providerId: target.providerId, modelId: target.modelId })) {
          nextAvatars[k] = avatarDataUrl
        }
        set({ defaultAvatars: nextAvatars })
        get().updateSession(sessionId, {
          participants: session.participants.map((p) => (p.id === participantId ? { ...p, avatarDataUrl } : p)),
        })
      },

      // Clears custom avatar from both `participant.avatarDataUrl` and `defaultAvatars`, restoring the default gradient badge.
      resetParticipantAvatar(sessionId, participantId) {
        const state = get()
        const session = state.sessions[sessionId]
        if (!session) return
        const target = session.participants.find((p) => p.id === participantId)
        if (!target) return
        const nextAvatars = { ...state.defaultAvatars }
        for (const k of avatarKeysFor({ providerId: target.providerId, modelId: target.modelId })) {
          delete nextAvatars[k]
        }
        set({ defaultAvatars: nextAvatars })
        get().updateSession(sessionId, {
          participants: session.participants.map((p) => (p.id === participantId ? { ...p, avatarDataUrl: undefined } : p)),
        })
      },

      removeParticipant(sessionId, participantId) {
        const session = get().sessions[sessionId]
        if (!session) return
        get().updateSession(sessionId, { participants: session.participants.filter((p) => p.id !== participantId) })
      },

      moveParticipant(sessionId, participantId, direction) {
        const session = get().sessions[sessionId]
        if (!session) return
        const index = session.participants.findIndex((p) => p.id === participantId)
        if (index < 0) return
        const target = direction === 'left' ? index - 1 : index + 1
        if (target < 0 || target >= session.participants.length) return
        const next = [...session.participants]
        ;[next[index], next[target]] = [next[target], next[index]]
        get().updateSession(sessionId, { participants: next })
      },

      duplicateParticipant(sessionId, participantId) {
        const state = get()
        const session = state.sessions[sessionId]
        if (!session) return
        const source = session.participants.find((p) => p.id === participantId)
        if (!source) return
        const copy = makeParticipant(
          state.providers,
          { providerId: source.providerId, modelId: source.modelId },
          session.participants,
          state.defaultAvatars,
        )
        copy.freeformPersona = source.freeformPersona
        copy.style = source.style
        copy.character = source.character
        copy.verbosity = source.verbosity
        copy.systemPrompt = source.systemPrompt
        copy.avatarDataUrl = source.avatarDataUrl
        const index = session.participants.findIndex((p) => p.id === participantId)
        const next = [...session.participants]
        next.splice(index + 1, 0, copy)
        get().updateSession(sessionId, { participants: next })
      },

      switchSessionToRealModels(sessionId) {
        const state = get()
        const session = state.sessions[sessionId]
        if (!session) return
        const deepseek = state.providers.find((p) => p.id === 'deepseek')
        const doubao =
          state.providers.find((p) => p.id === 'doubao-seed' && providerReady(state, p)) ??
          state.providers.find((p) => p.id === 'doubao-bot' && providerReady(state, p)) ??
          state.providers.find((p) => p.id === 'doubao-seed')
        const refs: ModelRef[] = []
        if (deepseek) {
          const m = deepseek.models.find((x) => !x.hidden) ?? deepseek.models[0]
          if (m) refs.push({ providerId: deepseek.id, modelId: m.id })
        }
        if (doubao) {
          const m = doubao.models.find((x) => !x.hidden) ?? doubao.models[0]
          if (m) refs.push({ providerId: doubao.id, modelId: m.id })
        }
        if (refs.length === 0) return
        const participants: Participant[] = []
        for (let i = 0; i < refs.length; i++) {
          const ref = refs[i]
          const prev = session.participants[i]
          const fresh = makeParticipant(state.providers, ref, participants, state.defaultAvatars)
          if (prev) {
            const prevProvider = state.providers.find((p) => p.id === prev.providerId)
            const wasDefaultAutoName =
              prev.name.includes('模拟体验') ||
              (prev.providerId !== ref.providerId && prev.name === modelLabel(prevProvider, prev.modelId))
            participants.push({
              ...fresh,
              id: prev.id,
              name: wasDefaultAutoName ? fresh.name : prev.name,
              freeformPersona: prev.freeformPersona ?? fresh.freeformPersona,
              style: prev.style ?? fresh.style,
              character: prev.character ?? fresh.character,
              verbosity: prev.verbosity ?? fresh.verbosity,
              systemPrompt: prev.systemPrompt ?? fresh.systemPrompt,
              avatarDataUrl: prev.avatarDataUrl ?? fresh.avatarDataUrl,
            })
          } else {
            participants.push(fresh)
          }
        }
        get().updateSession(sessionId, { participants })
      },

      addMessage(sessionId, message) {
        const session = get().sessions[sessionId]
        if (!session) return
        const cleanMessage: Message = {
          ...message,
          content: redactSecrets(message.content),
          reasoning: message.reasoning ? redactSecrets(message.reasoning) : undefined,
        }
        get().updateSession(sessionId, { messages: [...session.messages, cleanMessage] })
      },

      patchMessage(sessionId, messageId, patch) {
        set((s) => {
          const session = s.sessions[sessionId]
          if (!session) return {}
          const messages = session.messages.map((m) =>
            m.id === messageId ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m,
          )
          return { sessions: { ...s.sessions, [sessionId]: { ...session, messages } } }
        })
      },

      appendToMessage(sessionId, messageId, text, reasoning, transform) {
        set((s) => {
          const session = s.sessions[sessionId]
          if (!session) return {}
          const messages = session.messages.map((m) => {
            if (m.id !== messageId) return m
            const content = m.content + text
            return {
              ...m,
              content: transform ? transform(content) : content,
              reasoning: reasoning ? (m.reasoning ?? '') + reasoning : m.reasoning,
            }
          })
          return { sessions: { ...s.sessions, [sessionId]: { ...session, messages } } }
        })
      },

      truncateFrom(sessionId, messageId) {
        const session = get().sessions[sessionId]
        if (!session) return
        const index = session.messages.findIndex((m) => m.id === messageId)
        if (index >= 0) get().updateSession(sessionId, { messages: session.messages.slice(0, index) })
      },

      autoTitle(sessionId, text, prefix) {
        const session = get().sessions[sessionId]
        if (!session || session.titleEdited || session.messages.filter((m) => m.role === 'user').length > 1) return
        get().updateSession(sessionId, { title: prefix ? `${prefix}: ${autoTitle(text)}` : autoTitle(text) })
      },

      openSession(id, placement) {
        const state = get()
        if (state.panes.includes(id)) {
          set({ focusedPane: id })
          return
        }
        const split = placement === 'split' && state.settings.features.splitView && state.panes.length < MAX_PANES
        if (split) {
          const at = state.focusedPane ? state.panes.indexOf(state.focusedPane) + 1 : state.panes.length
          const panes = [...state.panes]
          panes.splice(at, 0, id)
          set({ panes, focusedPane: id })
          return
        }
        const replaced = state.focusedPane ?? state.panes[0]
        const panes = replaced ? state.panes.map((p) => (p === replaced ? id : p)) : [id]
        set({ panes, focusedPane: id })
        if (replaced && replaced !== id && isEmpty(state.sessions[replaced]) && !panes.includes(replaced)) {
          set((s) => {
            const sessions = { ...s.sessions }
            delete sessions[replaced]
            return { sessions }
          })
        }
      },

      setPanes(ids) {
        const state = get()
        const panes = ids.filter((id) => state.sessions[id]).slice(0, MAX_PANES)
        const dropped = state.panes.filter((id) => !panes.includes(id) && isEmpty(state.sessions[id]))
        const sessions = { ...state.sessions }
        for (const id of dropped) delete sessions[id]
        set({ panes, sessions, focusedPane: panes[0] ?? null, excludedTargets: {} })
      },

      closePane(id) {
        const state = get()
        if (state.panes.length <= 1) return
        const panes = state.panes.filter((p) => p !== id)
        const sessions = { ...state.sessions }
        if (isEmpty(sessions[id])) delete sessions[id]
        set({ panes, sessions, focusedPane: state.focusedPane === id ? panes[0] : state.focusedPane })
      },

      focusPane(id) {
        if (get().focusedPane !== id) set({ focusedPane: id })
      },

      toggleTarget(id) {
        set((s) => {
          const excludedTargets = { ...s.excludedTargets }
          if (excludedTargets[id]) delete excludedTargets[id]
          else excludedTargets[id] = true
          return { excludedTargets }
        })
      },

      setRunning(id, running) {
        set((s) => {
          const next = { ...s.running }
          if (running) next[id] = true
          else delete next[id]
          return { running: next }
        })
      },

      addProvider(presetId) {
        const preset = PRESETS.find((p) => p.id === presetId)
        if (!preset) throw new Error(`Unknown provider preset: ${presetId}`)
        const taken = new Set(get().providers.map((p) => p.id))
        const id = taken.has(preset.id) ? `${preset.id}-${newId().slice(0, 8)}` : preset.id
        const provider = providerFromPreset(preset, id)
        set((s) => ({
          providers: [
            ...s.providers.filter((p) => p.id !== DEMO_PROVIDER_ID),
            provider,
            ...s.providers.filter((p) => p.id === DEMO_PROVIDER_ID),
          ],
        }))
        return id
      },

      updateProvider(id, patch) {
        set((s) => ({ providers: s.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
      },

      removeProvider(id) {
        if (id === DEMO_PROVIDER_ID) return
        const provider = get().providers.find((p) => p.id === id)
        set((s) => {
          const savedKeys = { ...s.savedKeys }
          delete savedKeys[id]
          return { providers: s.providers.filter((p) => p.id !== id), savedKeys }
        })
        if (provider?.kind === 'chatgpt') {
          void bridge?.chatgpt
            .forget(id)
            .then(() => get().refreshChatGPT())
            .catch((err: unknown) => console.error('Could not sign out of ChatGPT', err))
        } else {
          void removeKey(id).catch((err: unknown) => console.error('Could not remove API key', err))
        }
      },

      setProviderModels(id, models) {
        set((s) => ({
          providers: s.providers.map((p) =>
            p.id === id ? { ...p, models: mergeModels(p.models, models, p.kind !== 'chatgpt') } : p,
          ),
        }))
        adoptRealModel()
      },

      updateSettings(patch) {
        set((s) => ({ settings: { ...s.settings, ...patch } }))
      },

      updateFeatures(patch) {
        set((s) => {
          const features = { ...s.settings.features, ...patch }
          const panes = features.splitView ? s.panes : s.panes.filter((p) => p === (s.focusedPane ?? s.panes[0])).slice(0, 1)
          return { settings: { ...s.settings, features }, panes }
        })
      },

      updateGroupSettings(patch) {
        set((s) => ({ settings: { ...s.settings, group: { ...s.settings.group, ...patch } } }))
      },

      resetSettings() {
        set({ settings: DEFAULT_SETTINGS })
      },

      openSettings(tab, providerId) {
        set((s) => ({ settingsOpen: true, settingsTab: tab ?? s.settingsTab, settingsProviderId: providerId ?? null }))
      },
      closeSettings() {
        set({ settingsOpen: false })
      },
      openPersonaEditor(participantId) {
        set({ activePersonaParticipantId: participantId })
      },
      openCompare(broadcastId) {
        set({ compareBroadcastId: broadcastId })
      },
      closeCompare() {
        set({ compareBroadcastId: null })
      },
      setNewCompareOpen(open) {
        set({ newCompareOpen: open })
      },
      toggleSidebar() {
        set((s) => ({ sidebarOpen: !s.sidebarOpen }))
      },

      importSessions(sessions, providers) {
        let added = 0
        set((s) => {
          const next = { ...s.sessions }
          for (const session of sessions) {
            if (!session || typeof session.id !== 'string' || !Array.isArray(session.messages)) continue
            const id = next[session.id] ? newId() : session.id
            next[id] = scrubSessionSecrets({ ...session, id })
            added++
          }
          const known = new Set(s.providers.map((p) => p.id))
          const extra = (providers ?? []).filter((p) => p && typeof p.id === 'string' && !known.has(p.id))
          return { sessions: next, providers: [...s.providers, ...extra] }
        })
        return added
      },

      deleteAllSessions() {
        set({ sessions: {}, panes: [], focusedPane: null, excludedTargets: {} })
        const current = get()
        current.createSession({ kind: 'group', models: defaultGroupRefs(current), placement: 'replace' })
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage,
      partialize: (s): PersistedState => ({
        sessions: s.sessions,
        providers: s.providers,
        settings: s.settings,
        panes: s.panes,
        focusedPane: s.focusedPane,
        sidebarOpen: s.sidebarOpen,
        defaultAvatars: s.defaultAvatars,
      }),
      onRehydrateStorage: () => (state, error) => {
        if (error) console.error('Could not load saved data', error)
        void (state ?? useStore.getState()).finishHydration()
      },
    },
  ),
)

if (typeof window !== 'undefined') {
  ;(window as unknown as { __PARALLAX_STORE__?: typeof useStore }).__PARALLAX_STORE__ = useStore
}

async function loadChatGPTAccounts(): Promise<Record<string, ChatGPTAccount>> {
  if (!bridge || !useStore.getState().providers.some((p) => p.kind === 'chatgpt')) return {}
  try {
    const accounts = await bridge.chatgpt.accounts()
    return Object.fromEntries(accounts.map((a) => [a.providerId, a]))
  } catch {
    return {}
  }
}

/**
 * Unused chats that only had the demo models switch to real models as soon as
 * real providers are ready.
 */
function adoptRealModel() {
  const state = useStore.getState()
  const ref = defaultModelRef(state)
  if (!ref || ref.providerId === DEMO_PROVIDER_ID) return
  for (const id of state.panes) {
    const session = state.sessions[id]
    if (!session || session.messages.length > 0) continue
    if (session.kind === 'chat') {
      const placeholder = !session.participants[0] || session.participants[0].providerId === DEMO_PROVIDER_ID
      if (placeholder) state.setChatModel(id, ref)
    } else if (session.kind === 'group') {
      const allDemo = session.participants.every((p) => p.providerId === DEMO_PROVIDER_ID)
      const singleProviderFallback =
        session.participants.length >= 2 &&
        session.participants.every((p) => p.providerId === session.participants[0].providerId)
      const realRefs = defaultGroupRefs(state)
      if ((allDemo || singleProviderFallback) && realRefs.some((r) => r.providerId !== DEMO_PROVIDER_ID)) {
        state.switchSessionToRealModels(id)
      }
    }
  }
}

/** Sessions and the providers they need, shaped for export (API keys are never included and all messages are scrubbed). */
export function exportSnapshot() {
  const s = useStore.getState()
  return {
    app: 'parallax',
    version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.4.2',
    exportedAt: new Date().toISOString(),
    settings: s.settings,
    providers: s.providers,
    sessions: Object.values(s.sessions).map(scrubSessionSecrets),
  }
}
