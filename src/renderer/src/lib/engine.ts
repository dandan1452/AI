// Runs conversations: sends prompts (to one session or broadcast to many),
// streams replies into the store, and drives group-chat rounds with timeout
// and session cost fuse protection.
import { findModel, flushPersist, providerProblem, useStore } from '../store'
import { isAbortError } from './http'
import { redactSecrets } from './keys'
import { newId } from './platform'
import { chatTurns, estimateTokens, groupTurns, parseMentions, stripSpeakerPrefix, systemPromptFor } from './prompt'
import { adapterFor } from './providers'
import { DEMO_COMPARE_PROMPT, DEMO_GROUP_PROMPT } from './providers/demo'
import { DEMO_MODELS, DEMO_PROVIDER_ID } from './providers/presets'
import { ProviderError, type ChatResult } from './providers/types'
import type { Participant } from './types'

export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
export const DEFAULT_MAX_SESSION_CALLS = 120
export const MAX_AUTO_REPLIES_PER_TRIGGER = 6
export const GROUP_DEFAULT_MAX_OUTPUT_TOKENS = 400

export const DAILY_ICEBREAKER_TOPICS: string[] = [
  '周末完全宅家躺平 vs 出门特种兵旅游，哪个才是真正的休息？',
  '如果流落荒岛只能带一样现代科技产品和一种食物，怎么选最划算？',
  '为什么深夜点的外卖总是比白天更好吃？从科学和心理角度吐槽一下。',
  '现在大家常说的“松弛感”，到底是真的心态好，还是一种新型内卷？',
  '如果猫和狗突然能开口说人话，它们第一句最可能吐槽主人什么？',
  '早起毁一天还是熬夜爽一时？人类到底适不适合朝九晚五？',
  '火锅界终极难题：毛肚和虾滑只能留一个，谁才是真正的火锅之魂？',
  '如果能拥有一个很鸡肋但好玩的超能力（比如100%猜中奶茶甜度），你最想要什么？',
  '朋友圈发照片前精修半小时 vs 随手抓拍原图直出，哪种更快乐？',
  '大人为什么那么怀念小时候的暑假？是因为没作业还是因为那时候西瓜更甜？',
  '买了很多书不看算不算一种精神按摩？“囤积癖”背后到底是什么心理？',
  '如果给现在的自己发一条十年前的置顶备忘录，只能写十个字以内，写啥最管用？',
]

let topicCursor = 0

function nextIcebreakerTopic(): string {
  const topic = DAILY_ICEBREAKER_TOPICS[topicCursor % DAILY_ICEBREAKER_TOPICS.length]
  topicCursor = (topicCursor + 1) % DAILY_ICEBREAKER_TOPICS.length
  return topic
}

const controllers = new Map<string, AbortController>()
const runEpochs = new Map<string, number>()
const activeBuffers = new Map<string, DeltaBuffer>()
const store = () => useStore.getState()

export function currentEpoch(sessionId: string): number {
  return runEpochs.get(sessionId) ?? 0
}

function nextEpoch(sessionId: string): number {
  const next = currentEpoch(sessionId) + 1
  runEpochs.set(sessionId, next)
  return next
}

export function isRunning(sessionId: string): boolean {
  return controllers.has(sessionId)
}

function begin(sessionId: string): { controller: AbortController; epoch: number } {
  const controller = new AbortController()
  const epoch = nextEpoch(sessionId)
  controllers.set(sessionId, controller)
  store().setRunning(sessionId, true)
  return { controller, epoch }
}

function end(sessionId: string, controller: AbortController, epoch: number) {
  if (controllers.get(sessionId) === controller && currentEpoch(sessionId) === epoch) {
    controllers.delete(sessionId)
    store().setRunning(sessionId, false)
  }
  flushPersist()
}

export function stop(sessionId: string) {
  // Flush any text that already arrived in the stream BEFORE stop/interjection was triggered
  const activeBuf = activeBuffers.get(sessionId)
  if (activeBuf) {
    activeBuf.flush()
    activeBuffers.delete(sessionId)
  }
  const controller = controllers.get(sessionId)
  nextEpoch(sessionId)
  if (controller) {
    controllers.delete(sessionId)
    controller.abort()
  }
  const s = store()
  s.setRunning(sessionId, false)
  const session = s.sessions[sessionId]
  if (session) {
    for (const msg of session.messages) {
      if (msg.status === 'streaming') {
        s.patchMessage(sessionId, msg.id, { status: 'stopped' })
      }
    }
  }
  flushPersist()
}

export function stopAll() {
  for (const id of [...controllers.keys()]) {
    stop(id)
  }
}

/**
 * Sends one prompt to every target session. More than one target makes it a broadcast.
 * Supports mid-discussion interjection: if a target session is currently streaming/running,
 * it immediately aborts the active run, seals the in-flight reply as 'stopped', appends the
 * user's interjection message, and starts a fresh round reading the updated history.
 */
export function sendPrompt(text: string, sessionIds: string[]): void {
  const prompt = redactSecrets(text.trim())
  if (!prompt) return
  const state = store()
  const targets = sessionIds.filter((id) => Boolean(state.sessions[id]))
  if (targets.length === 0) return
  const broadcastId = targets.length > 1 ? newId() : undefined
  for (const id of targets) {
    if (controllers.has(id) || store().running[id]) {
      stop(id)
    }
    const latestState = store()
    latestState.addMessage(id, { id: newId(), role: 'user', content: prompt, createdAt: Date.now(), broadcastId })
    // Broadcast chats share a prompt, so lead their titles with the model to tell them apart.
    const session = store().sessions[id]
    const prefix = broadcastId ? (session?.kind === 'group' ? '群聊' : session?.participants[0]?.name) : undefined
    store().autoTitle(id, prompt, prefix)
    void respond(id, { prompt, broadcastId })
  }
}

/** Group chats: one more round without a new user message. */
export function continueGroup(sessionId: string) {
  if (controllers.has(sessionId)) return
  void respond(sessionId, { rounds: 1 })
}

/**
 * One-click "Let Them Chat" (「✨ 让他们聊起来」):
 * - If the target group session has no messages (or `customTopic` is passed), injects an everyday
 *   icebreaker topic and automatically runs up to `MAX_AUTO_REPLIES_PER_TRIGGER` (6) lively replies.
 * - If the group session already has messages and no `customTopic` is passed, continues the natural
 *   back-and-forth banter for up to `MAX_AUTO_REPLIES_PER_TRIGGER` (6) replies without requiring user input.
 */
export async function letThemChat(sessionId?: string, customTopic?: string): Promise<void> {
  const state = store()
  let targetId = sessionId ?? state.focusedPane ?? state.panes[0]
  if (!targetId || !state.sessions[targetId]) {
    targetId = state.createSession({ kind: 'group', placement: 'replace' })
  }
  const session = store().sessions[targetId]
  if (!session) return

  if (controllers.has(targetId) || store().running[targetId]) {
    if (customTopic?.trim()) {
      stop(targetId)
    } else {
      return
    }
  }

  const cleanCustom = customTopic ? redactSecrets(customTopic.trim()) : ''
  if (session.messages.length === 0 || cleanCustom) {
    const topic = cleanCustom || nextIcebreakerTopic()
    store().addMessage(targetId, { id: newId(), role: 'user', content: topic, createdAt: Date.now() })
    store().autoTitle(targetId, topic)
    await respond(targetId, { prompt: topic, rounds: 3 })
  } else {
    await respond(targetId, { rounds: 3 })
  }
}

/** Throws away a reply (and everything after it) and asks for it again. */
export function regenerate(sessionId: string, messageId: string) {
  if (controllers.has(sessionId)) stop(sessionId)
  const session = store().sessions[sessionId]
  const message = session?.messages.find((m) => m.id === messageId)
  if (!session || !message || message.role !== 'assistant') return
  store().truncateFrom(sessionId, messageId)
  if (session.kind === 'group' && message.participantId) {
    void respond(sessionId, { only: [message.participantId], rounds: 1, broadcastId: message.broadcastId })
  } else {
    void respond(sessionId, { broadcastId: message.broadcastId })
  }
}

/** Replaces a user message (dropping what came after it) and sends the new text. */
export function editAndResend(sessionId: string, messageId: string, text: string) {
  const prompt = redactSecrets(text.trim())
  if (!prompt) return
  if (controllers.has(sessionId)) stop(sessionId)
  const session = store().sessions[sessionId]
  const message = session?.messages.find((m) => m.id === messageId)
  if (!session || !message || message.role !== 'user') return
  store().truncateFrom(sessionId, messageId)
  store().addMessage(sessionId, { id: newId(), role: 'user', content: prompt, createdAt: Date.now() })
  void respond(sessionId, { prompt })
}

export interface RespondOptions {
  prompt?: string
  broadcastId?: string
  rounds?: number
  only?: string[]
}

export async function respond(sessionId: string, options: RespondOptions = {}): Promise<void> {
  const { controller, epoch: myEpoch } = begin(sessionId)
  try {
    const session = store().sessions[sessionId]
    if (!session) return
    if (session.kind === 'chat') {
      const participant = session.participants[0]
      if (participant) await generate(sessionId, participant, controller.signal, myEpoch, options.broadcastId)
      return
    }

    const settings = store().settings.group
    const maxCalls = settings.maxSessionCalls ?? DEFAULT_MAX_SESSION_CALLS
    const mentioned = options.only ?? (options.prompt ? parseMentions(options.prompt, session.participants) : [])
    const rawRounds = mentioned.length && !options.only ? 1 : (options.rounds ?? session.rounds ?? settings.rounds)
    const rounds = Math.max(1, Math.min(5, rawRounds))
    let repliesGeneratedThisTrigger = 0

    for (let round = 0; round < rounds; round++) {
      if (controller.signal.aborted || currentEpoch(sessionId) !== myEpoch) return
      if (repliesGeneratedThisTrigger >= MAX_AUTO_REPLIES_PER_TRIGGER) return
      const current = store().sessions[sessionId]
      if (!current) return
      let speakers = current.participants.filter((p) => !p.muted && (!mentioned.length || mentioned.includes(p.id)))
      if ((current.order ?? settings.order) === 'random') speakers = shuffle(speakers)
      for (const speaker of speakers) {
        if (controller.signal.aborted || currentEpoch(sessionId) !== myEpoch) return
        if (repliesGeneratedThisTrigger >= MAX_AUTO_REPLIES_PER_TRIGGER) return
        const latestSession = store().sessions[sessionId]
        if (!latestSession) return
        const assistantCallCount = latestSession.messages.filter((m) => m.role === 'assistant').length
        if (assistantCallCount >= maxCalls) {
          store().addMessage(sessionId, {
            id: newId(),
            role: 'assistant',
            content: '',
            createdAt: Date.now(),
            participantId: speaker.id,
            model: { providerId: speaker.providerId, modelId: speaker.modelId, label: speaker.name },
            status: 'error',
            error: `已触发会话费用安全熔断：当前群聊累计自动调用已达安全上限（${maxCalls} 次）。如需继续讨论，请新建群聊或清理旧消息。`,
            errorCode: 'session_call_limit_exceeded',
          })
          return
        }
        const ok = await generate(sessionId, speaker, controller.signal, myEpoch, options.broadcastId)
        if (!ok || controller.signal.aborted || currentEpoch(sessionId) !== myEpoch) return
        repliesGeneratedThisTrigger++
      }
    }
  } finally {
    end(sessionId, controller, myEpoch)
  }
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Batches streamed text so the UI re-renders at most every 40 ms, guarded by session epoch. */
class DeltaBuffer {
  private text = ''
  private reasoning = ''
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly sessionId: string,
    private readonly messageId: string,
    private readonly epoch: number,
    private readonly transform?: (content: string) => string,
  ) {}

  push(text: string, reasoning: string) {
    if (currentEpoch(this.sessionId) !== this.epoch) return
    this.text += text
    this.reasoning += reasoning
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 40)
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (currentEpoch(this.sessionId) !== this.epoch) {
      this.text = ''
      this.reasoning = ''
      return
    }
    if (!this.text && !this.reasoning) return
    store().appendToMessage(this.sessionId, this.messageId, redactSecrets(this.text), redactSecrets(this.reasoning), this.transform)
    this.text = ''
    this.reasoning = ''
  }
}

function refusalNotice(refusal: NonNullable<ChatResult['refusal']>): string {
  const category = refusal.category ? ` (${refusal.category.replace(/_/g, ' ')})` : ''
  return `模型拒绝回答该请求${category}.${refusal.explanation ? ` ${refusal.explanation}` : ''}`
}

function describeError(err: unknown): string {
  const raw = err instanceof Error ? err.message || err.name : String(err)
  return redactSecrets(raw)
}

async function generate(
  sessionId: string,
  participant: Participant,
  sessionSignal: AbortSignal,
  myEpoch: number,
  broadcastId?: string,
): Promise<boolean> {
  if (sessionSignal.aborted || currentEpoch(sessionId) !== myEpoch) return false
  const state = store()
  const session = state.sessions[sessionId]
  if (!session) return false
  const provider = state.providers.find((p) => p.id === participant.providerId)
  const history = session.messages
  const messageId = newId()
  state.addMessage(sessionId, {
    id: messageId,
    role: 'assistant',
    content: '',
    createdAt: Date.now(),
    participantId: participant.id,
    model: { providerId: participant.providerId, modelId: participant.modelId, label: participant.name },
    status: 'streaming',
    broadcastId,
  })

  const problem = providerProblem(state, provider)
  if (problem || !provider) {
    store().patchMessage(sessionId, messageId, { status: 'error', error: problem ?? '未知模型服务商。' })
    return false
  }

  const group = session.kind === 'group'
  const buffer = new DeltaBuffer(
    sessionId,
    messageId,
    myEpoch,
    group ? (s) => stripSpeakerPrefix(s, participant.name) : undefined,
  )
  activeBuffers.set(sessionId, buffer)
  const started = performance.now()
  let firstTokenMs: number | undefined
  const markFirst = () => {
    if (firstTokenMs === undefined) firstTokenMs = performance.now() - started
  }

  const timeoutMs = state.settings.group.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const timeoutController = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    timeoutController.abort()
  }, timeoutMs)

  const onSessionAbort = () => timeoutController.abort()
  sessionSignal.addEventListener('abort', onSessionAbort, { once: true })

  try {
    const result = await adapterFor(provider.kind).stream(
      {
        provider,
        model: findModel(provider, participant.modelId),
        system: systemPromptFor(session, participant, state.settings),
        messages: group ? groupTurns(session, participant, history) : chatTurns(history, participant),
        temperature: state.settings.temperature,
        maxOutputTokens: group ? Math.min(state.settings.maxOutputTokens, GROUP_DEFAULT_MAX_OUTPUT_TOKENS) : state.settings.maxOutputTokens,
        signal: timeoutController.signal,
      },
      {
        onText: (delta) => {
          if (sessionSignal.aborted || currentEpoch(sessionId) !== myEpoch) return
          markFirst()
          buffer.push(delta, '')
        },
        onReasoning: (delta) => {
          if (sessionSignal.aborted || currentEpoch(sessionId) !== myEpoch) return
          markFirst()
          buffer.push('', delta)
        },
      },
    )
    if (sessionSignal.aborted || currentEpoch(sessionId) !== myEpoch) {
      buffer.flush()
      return false
    }
    buffer.flush()
    const totalMs = performance.now() - started
    store().patchMessage(sessionId, messageId, (m) => ({
      status: result.refusal ? 'refused' : 'done',
      notice: result.refusal ? refusalNotice(result.refusal) : result.notice,
      metrics: {
        firstTokenMs,
        totalMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens ?? estimateTokens(m.content),
        servedBy: result.servedBy,
      },
    }))
    return true
  } catch (err) {
    buffer.flush()
    const totalMs = performance.now() - started
    if (currentEpoch(sessionId) !== myEpoch) {
      return false
    }
    if (timedOut && !sessionSignal.aborted) {
      store().patchMessage(sessionId, messageId, {
        status: 'error',
        error: `请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未完成响应），已自动终止本轮请求。`,
        errorCode: 'request_timeout',
        metrics: { firstTokenMs, totalMs },
      })
      return false
    }
    if (sessionSignal.aborted || isAbortError(err)) {
      store().patchMessage(sessionId, messageId, { status: 'stopped', metrics: { firstTokenMs, totalMs } })
      return false
    }
    console.error(err)
    store().patchMessage(sessionId, messageId, {
      status: 'error',
      error: describeError(err),
      errorCode: err instanceof ProviderError ? err.code : undefined,
      metrics: { firstTokenMs, totalMs },
    })
    return true
  } finally {
    if (activeBuffers.get(sessionId) === buffer) {
      activeBuffers.delete(sessionId)
    }
    clearTimeout(timer)
    sessionSignal.removeEventListener('abort', onSessionAbort)
  }
}

/** Opens a ready-made Chinese demo that needs no API key. */
export function startDemo(kind: 'compare' | 'group') {
  const state = store()
  state.updateFeatures({ demoProvider: true, groupChat: true })
  const visibleDemoModels = DEMO_MODELS.filter((m) => !m.hidden)
  const refs = visibleDemoModels.map((m) => ({ providerId: DEMO_PROVIDER_ID, modelId: m.id }))
  if (kind === 'compare') {
    state.updateFeatures({ splitView: true, broadcast: true, compare: true })
    const ids = refs.map((ref) => store().createSession({ kind: 'chat', models: [ref], placement: 'none' }))
    store().setPanes(ids)
    sendPrompt(DEMO_COMPARE_PROMPT, ids)
  } else {
    const id = store().createSession({ kind: 'group', models: refs, placement: 'none' })
    store().updateSession(id, { rounds: 3 })
    store().setPanes([id])
    sendPrompt(DEMO_GROUP_PROMPT, [id])
  }
}
