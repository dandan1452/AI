// Turns a session's message history into the message list a provider expects.
//
// In a regular chat this is a 1-to-1 mapping. In a group chat, every model must
// see the whole conversation from its own point of view: its own earlier replies
// are `assistant` turns, and everything else (the user and the other models) is
// labelled with `[Speaker]: ...` inside `user` turns. Consecutive `user` turns
// are merged so providers that forbid two `user` messages in a row accept them.
import type { Message, Participant, ParticipantVerbosity, Session } from './types'
import type { ChatTurn } from './providers/types'

export type Turn = ChatTurn

export interface PromptSettings {
  defaultSystemPrompt: string
  group: { announceRoster: boolean }
}

const VERBOSITY_HINTS: Record<ParticipantVerbosity, string> = {
  concise: '回答请保持简明扼要，直击核心，避免冗长铺垫。',
  balanced: '回答请保持篇幅适中、自然流畅，兼顾生动例子与核心观点。',
  detailed: '回答请详尽深入，提供完整的推理脉络、多维对比与可执行细节。',
}

export function personaInstructions(participant: Participant): string {
  const parts: string[] = []
  const freeform = participant.freeformPersona?.trim() ?? ''
  if (freeform) {
    parts.push(`【核心人设与相处方式（自由设定）】\n${freeform}`)
  }
  if (participant.style?.trim() && !freeform.includes(participant.style.trim())) {
    parts.push(`交流风格要求：${participant.style.trim()}`)
  }
  if (participant.character?.trim() && !freeform.includes(participant.character.trim())) {
    parts.push(`性格与视角设定：${participant.character.trim()}`)
  }
  if (participant.verbosity && VERBOSITY_HINTS[participant.verbosity]) {
    parts.push(`篇幅与详略度要求：${VERBOSITY_HINTS[participant.verbosity]}`)
  }
  if (participant.systemPrompt?.trim() && !freeform.includes(participant.systemPrompt.trim())) {
    parts.push(participant.systemPrompt.trim())
  }
  if (parts.length > 0) {
    parts.push(
      `【身份诚实守卫】以上角色、性格与交流风格设定仅用于调整你的表达方式与讨论视角，严禁虚构、隐瞒或篡改你真实的底层模型身份（${participant.modelId}）。`,
    )
  }
  return parts.join('\n')
}

export function systemPromptFor(session: Session, participant: Participant, settings: PromptSettings): string | undefined {
  const base = (session.systemPrompt ?? '').trim() || settings.defaultSystemPrompt.trim()
  const persona = personaInstructions(participant)
  const group = session.kind === 'group' ? groupInstructions(session, participant, settings.group.announceRoster) : ''
  const parts = [base, persona, group].filter(Boolean)
  return parts.length ? parts.join('\n\n') : undefined
}

export const buildGroupSystemPrompt = systemPromptFor

function groupInstructions(session: Session, me: Participant, announceRoster: boolean): string {
  const others = session.participants.filter((p) => p.id !== me.id).map((p) => p.name)
  const roster = announceRoster && others.length ? ` 当前群聊中的其他 AI 成员为：${others.join('、')}。` : ''
  return (
    `You are "${me.name}", one of several AI assistants in a group chat with a human user.${roster}\n` +
    `【群聊上下文与真实身份规则】\n` +
    `1. 上下文中来自用户与其他 AI 成员的消息带有 [Speaker]: 前缀以便区分发言者；你输出自己的回复时请直接写正文，不要在开头添加 [${me.name}]: 前缀。\n` +
    `2. 请结合群聊上下文自然交流，可直接回应、补充或讨论其他成员与用户的观点，避免机械复述他人已经说过的话，也不要使用套话开场。\n` +
    `3. 【身份诚实守卫】请保持你真实的底层模型身份（${me.modelId}），严禁虚构、隐瞒或冒充其他模型身份。`
  )
}

function validMessages(messages: Message[]): Message[] {
  return messages.filter((m) => m.content.trim().length > 0 && m.status !== 'error' && m.status !== 'refused')
}

const KNOWN_DEMO_PROVIDER_IDS = new Set(['demo', 'parallax-demo'])

export const INVALID_MODEL_ID_PLACEHOLDERS = new Set([
  '',
  'unknown',
  'null',
  'undefined',
  'none',
  'n/a',
  'na',
  'pending',
  'default',
  'unverified',
])

export function isVerifiedRealProviderId(providerId: unknown): boolean {
  if (typeof providerId !== 'string') return false
  const clean = providerId.trim()
  const lower = clean.toLowerCase()
  if (!clean || KNOWN_DEMO_PROVIDER_IDS.has(lower) || INVALID_MODEL_ID_PLACEHOLDERS.has(lower)) {
    return false
  }
  return true
}

export function isVerifiedRealModelId(modelId: unknown): boolean {
  if (typeof modelId !== 'string') return false
  const clean = modelId.trim()
  const lower = clean.toLowerCase()
  if (!clean || INVALID_MODEL_ID_PLACEHOLDERS.has(lower)) return false
  if (lower === 'demo' || lower.startsWith('demo-')) return false
  return true
}

export type AssistantSnapshotTrust = 'verified-real' | 'demo' | 'unverified-or-partial'

/**
 * Unified trust classifier for assistant message model snapshots across migration,
 * context filtering (`chatTurns` / `groupTurns`), and UI rendering (`MessageView`).
 * Never infers missing fields from the current participant configuration.
 */
export function classifyAssistantModelSnapshot(m: Message): AssistantSnapshotTrust {
  const rawTop = m as Message & { providerId?: unknown; modelId?: unknown }
  const pid =
    typeof m.model?.providerId === 'string' && m.model.providerId.trim()
      ? m.model.providerId.trim()
      : typeof rawTop.providerId === 'string'
        ? rawTop.providerId.trim()
        : ''
  const mid =
    typeof m.model?.modelId === 'string' && m.model.modelId.trim()
      ? m.model.modelId.trim()
      : typeof rawTop.modelId === 'string'
        ? rawTop.modelId.trim()
        : ''

  const lowerPid = pid.toLowerCase()
  const lowerMid = mid.toLowerCase()
  if (KNOWN_DEMO_PROVIDER_IDS.has(lowerPid) || lowerMid === 'demo' || lowerMid.startsWith('demo-')) {
    return 'demo'
  }
  if (isVerifiedRealProviderId(pid) && isVerifiedRealModelId(mid)) {
    return 'verified-real'
  }
  return 'unverified-or-partial'
}

/**
 * Determines whether an assistant message must be isolated from real API request contexts:
 * - Never filters `user` messages (`m.role !== 'assistant'` always returns `false`).
 * - Never inspects message text content (`m.content`).
 * - Allows an `assistant` message into real API contexts IF AND ONLY IF
 *   `classifyAssistantModelSnapshot(m) === 'verified-real'`.
 * - Any `'demo'` or `'unverified-or-partial'` assistant message (including missing `providerId`,
 *   missing `modelId`, or placeholder `modelId` such as `'unknown'`) returns `true` (conservatively isolated).
 */
export function shouldIsolateAssistantFromRealContext(m: Message, _session?: Session): boolean {
  if (m.role !== 'assistant') return false
  return classifyAssistantModelSnapshot(m) !== 'verified-real'
}

/** Alias kept for compatibility with existing callers and tests. */
export const isSimulatedAssistantMessage = shouldIsolateAssistantFromRealContext

export function chatTurns(messages: Message[], me?: Participant): Turn[] {
  const isRealSpeaker = me ? !KNOWN_DEMO_PROVIDER_IDS.has(me.providerId.toLowerCase()) : true
  const filtered = validMessages(messages).filter((m) => !(isRealSpeaker && shouldIsolateAssistantFromRealContext(m)))
  return normalize(filtered.map((m) => ({ role: m.role, content: m.content })))
}

export function groupTurns(session: Session, me: Participant, messages: Message[]): Turn[] {
  const isRealSpeaker = !KNOWN_DEMO_PROVIDER_IDS.has(me.providerId.toLowerCase())
  const names = new Map(session.participants.map((p) => [p.id, p.name]))
  const raw: Turn[] = []
  for (const m of validMessages(messages)) {
    if (isRealSpeaker && shouldIsolateAssistantFromRealContext(m, session)) {
      continue
    }
    if (m.role === 'user') {
      raw.push({ role: 'user', content: `[User]: ${m.content}` })
    } else if (m.participantId === me.id) {
      raw.push({ role: 'assistant', content: m.content })
    } else {
      const speaker = (m.participantId && names.get(m.participantId)) || m.model?.label || 'Another assistant'
      raw.push({ role: 'user', content: `[${speaker}]: ${m.content}` })
    }
  }
  return normalize(raw)
}

/** Merges adjacent same-role turns and makes sure the list starts and ends with `user`. */
function normalize(turns: Turn[]): Turn[] {
  const merged: Turn[] = []
  for (const t of turns) {
    const prev = merged[merged.length - 1]
    if (prev && prev.role === t.role) prev.content = `${prev.content}\n\n${t.content}`
    else merged.push({ ...t })
  }
  if (merged[0]?.role === 'assistant') merged.unshift({ role: 'user', content: '[Conversation so far]' })
  if (merged.length === 0 || merged[merged.length - 1].role === 'assistant') {
    merged.push({ role: 'user', content: '[System]: It is your turn again.' })
  }
  return merged
}

/** Strips a leading `[Name]: `, `**Name:** `, or `**Name**: ` if the model imitated the transcript format. */
export function stripSpeakerPrefix(text: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(new RegExp(`^\\s*(?:\\[${escaped}\\]\\s*:|\\*{0,2}${escaped}\\*{0,2}\\s*:\\*{0,2})\\s*`, 'i'), '')
}

export function handleFor(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '')
}

/**
 * If a message mentions participants with `@name`, returns their ids so only
 * they reply for that turn. Empty array means everyone speaks as usual.
 */
export function parseMentions(text: string, participants: Participant[]): string[] {
  const tokens = [...text.matchAll(/@([a-z0-9\u4e00-\u9fa5][a-z0-9\u4e00-\u9fa5_-]*)/gi)].map((m) => m[1].toLowerCase())
  if (tokens.length === 0) return []
  const matched: string[] = []
  for (const p of participants) {
    const handle = handleFor(p.name)
    if (!handle) continue
    if (
      tokens.some(
        (t) => handle === t || ((t.length >= 3 || /[\u4e00-\u9fa5]/.test(t)) && handle.startsWith(t)),
      )
    ) {
      matched.push(p.id)
    }
  }
  return matched
}

export function autoTitle(firstUserMessage: string): string {
  const line = firstUserMessage.trim().split(/\r?\n/)[0] ?? ''
  const clean = line.replace(/^[@#>*\-\s]+/, '').trim()
  if (!clean) return '新群聊对话'
  return clean.length <= 48 ? clean : `${clean.slice(0, 45).trimEnd()}…`
}

/** Rough token estimate (~4 chars/token) used when a provider does not report usage. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.round(text.length / 4))
}
