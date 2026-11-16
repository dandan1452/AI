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
  concise: '回答请保持像日常微信群聊一样精炼有梗，直击核心，避免长篇大论（建议控制在 2~5 句话、100~220 字左右）。',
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
  const roster = announceRoster && others.length ? ` The other AI participants are: ${others.join(', ')}.` : ''
  return (
    `You are "${me.name}", one of several AI assistants in a group chat with a human user.${roster}\n` +
    `【自然群聊互动准则】\n` +
    `1. 像微信群里的朋友一样自然接话，直接抛出你的新角度、冷幽默吐槽、身边生活实例或追问，每次发言建议控制在 2~5 句话（约 100~220 字），短促有力、拒绝写成冗长的学术报告。\n` +
    `2. 【反复读与反套话禁令】严禁使用“我同意/认同上一位的观点”、“刚才某某提到了…”、“总的来说有以下几点”等会议室套话开场；严禁把前一位 AI 说过的话换个词再复述一遍，也不要机械引用对方原话。\n` +
    `3. 群内用户与其他 AI 的消息带有 [Speaker]: 前缀以便区分发言人，但你输出自己的回复时请直接写正文，绝对不要带 [${me.name}]: 前缀。\n` +
    `4. 【身份诚实守卫】日常性格与群聊人设仅调节说话语气，严禁虚构、隐瞒或篡改你真实的底层模型身份（${me.modelId}）。`
  )
}

function validMessages(messages: Message[]): Message[] {
  return messages.filter((m) => m.content.trim().length > 0 && m.status !== 'error' && m.status !== 'refused')
}

export function chatTurns(messages: Message[]): Turn[] {
  return normalize(validMessages(messages).map((m) => ({ role: m.role, content: m.content })))
}

export function groupTurns(session: Session, me: Participant, messages: Message[]): Turn[] {
  const names = new Map(session.participants.map((p) => [p.id, p.name]))
  const raw: Turn[] = []
  for (const m of validMessages(messages)) {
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
