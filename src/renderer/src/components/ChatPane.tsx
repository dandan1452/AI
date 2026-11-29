import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  KeyRound,
  MessageCircle,
  Radio,
  Settings,
  X,
} from 'lucide-react'
import { DAILY_ICEBREAKER_TOPICS, sendPrompt } from '../lib/engine'
import { DEMO_PROVIDER_ID, providerIdentityBadge } from '../lib/providers/presets'
import type { Session } from '../lib/types'
import { modelLabel, providerReady, useFeatures, useStore } from '../store'
import { MessageView } from './MessageView'
import { ModelPicker } from './ModelPicker'
import { ParticipantsBar } from './ParticipantsBar'
import { Avatar, Button, Dot, IconButton, Logo, cn, inputClass } from './ui'

const FEATURED_DAILY_TOPICS = DAILY_ICEBREAKER_TOPICS.slice(0, 4)

function ModelButton({ session }: { session: Session }) {
  const setChatModel = useStore((s) => s.setChatModel)
  const participant = session.participants[0]
  const provider = useStore((s) => s.providers.find((p) => p.id === participant?.providerId))
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <button
        type="button"
        title="切换对话模型"
        onClick={(e) => setAnchor(e.currentTarget)}
        className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-[15px] font-semibold hover:bg-hover"
      >
        {participant ? (
          <>
            <Dot color={participant.color} />
            <span className="truncate">{modelLabel(provider, participant.modelId)}</span>
          </>
        ) : (
          <span className="text-muted">选择模型</span>
        )}
        <ChevronDown className="size-4 shrink-0 text-subtle" />
      </button>
      <ModelPicker
        anchor={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        selected={participant ? { providerId: participant.providerId, modelId: participant.modelId } : undefined}
        onSelect={(ref) => setChatModel(session.id, ref)}
      />
    </>
  )
}

function paneTitle(session: Session): string {
  const prefix = session.kind === 'group' ? '群聊: ' : session.participants[0] ? `${session.participants[0].name}: ` : ''
  const clean = prefix && session.title.startsWith(prefix) ? session.title.slice(prefix.length) : session.title
  return clean || (session.kind === 'group' ? '周末闲聊群' : '新对话')
}

function EmptyState({ session, compact }: { session: Session; compact: boolean }) {
  const openSettings = useStore((s) => s.openSettings)
  const openPersonaEditor = useStore((s) => s.openPersonaEditor)
  const providers = useStore((s) => s.providers)
  const switchToReal = useStore((s) => s.switchSessionToRealModels)
  const hasRealProvider = useStore((s) => s.providers.some((p) => p.kind !== 'demo' && providerReady(s, p)))
  const isUsingDemo = session.participants.some((p) => p.providerId === DEMO_PROVIDER_ID)

  if (session.kind === 'group') {
    const count = session.participants.length
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 overflow-y-auto px-4 py-6 text-center sm:px-6">
        <div className="space-y-1.5">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
            在群里发句话，DeepSeek 和豆包自动接梗开聊
          </h2>
          <p className="mx-auto max-w-lg text-sm leading-relaxed text-muted">
            {count < 2
              ? '请点击右上角「群友设定」添加至少两位 AI 群友，然后在下方发送任意话题。'
              : '就像微信群日常闲聊一样：你在下方发一句话（或点选一个话题），DeepSeek 和豆包就会自动围绕你的话一唱一和聊起来，你随时可以插话或喊停。'}
          </p>
        </div>

        {/* Recognizable Service Avatar & Freeform Persona Cards (click to open freeform persona modal) */}
        {count > 0 && (
          <div className="grid w-full max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2">
            {session.participants.map((p) => {
              const prov = providers.find((x) => x.id === p.providerId)
              const demo = p.providerId === DEMO_PROVIDER_ID
              const personaPreview =
                p.freeformPersona?.trim() ||
                ([p.character, p.style].filter(Boolean).join(' · ') || '默认无预设人设（点击可自由输入）')
              return (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`empty-member-card-${p.id}`}
                  onClick={() => openPersonaEditor(p.id)}
                  title="点击定制头像、群昵称与自由人设"
                  className="flex items-start gap-3 rounded-2xl border border-line bg-sidebar/90 p-3.5 text-left text-xs shadow-2xs transition-colors hover:border-accent/50 hover:bg-hover"
                >
                  <Avatar
                    id={p.id}
                    color={p.color}
                    name={p.name}
                    avatarDataUrl={p.avatarDataUrl}
                    providerId={p.providerId}
                    modelId={p.modelId}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-fg">
                      <span className="truncate">{p.name}</span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-medium',
                          demo ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent',
                        )}
                      >
                        {providerIdentityBadge(prov)}
                      </span>
                      {!demo && (
                        <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] font-normal text-subtle">
                          {p.modelId}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted">
                      {personaPreview}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        )}

        {/* Everyday Icebreaker Topic Bubbles — clicking sends directly as a user message bubble */}
        <div className="w-full max-w-xl space-y-2 text-left">
          <div className="flex items-center justify-between px-1 text-xs font-medium text-subtle">
            <span>点个话题直接发进群里（或在下方输入框随手聊）：</span>
            <span className="text-[11px]">点击头像卡片可自由写人设</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {FEATURED_DAILY_TOPICS.map((topic, idx) => (
              <button
                key={topic}
                type="button"
                data-testid={`quick-topic-${idx}`}
                onClick={() => sendPrompt(topic, [session.id])}
                className="flex items-start gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-left text-xs leading-relaxed text-fg transition-colors hover:border-accent/50 hover:bg-hover"
              >
                <MessageCircle className="mt-0.5 size-3.5 shrink-0 text-accent" />
                <span className="line-clamp-2">{topic}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Button size="sm" variant="secondary" onClick={() => openSettings('providers')}>
            <KeyRound className="size-3.5" /> 配置真实 DeepSeek / 豆包 API Key
          </Button>
          {isUsingDemo && hasRealProvider && (
            <Button size="sm" variant="ghost" onClick={() => switchToReal(session.id)}>
              一键切换为真实 DeepSeek + 豆包
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <Logo className={compact ? 'size-10' : 'size-14'} />
      <h2 className={cn('font-semibold', compact ? 'text-lg' : 'text-2xl')}>今天想聊点什么？</h2>
      {!hasRealProvider && (
        <div className="max-w-md rounded-2xl border border-line bg-sidebar p-4 text-left">
          <div className="text-sm font-medium">连接真实大模型服务</div>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            在「设置 → 模型连接」中填入 DeepSeek 官方开放平台或火山方舟（豆包）API Key 即可开启真实模型对话；未配置前可直接使用本地模拟角色体验。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => openSettings('providers')}>
              配置 API Key
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function MessageList({ session, compact }: { session: Session; compact: boolean }) {
  const running = useStore((s) => !!s.running[session.id])
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const lastCount = useRef(session.messages.length)

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const grew = session.messages.length > lastCount.current
    lastCount.current = session.messages.length
    if (grew && session.messages[session.messages.length - 1]?.role === 'user') stickToBottom.current = true
    if (stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [session.messages])

  if (session.messages.length === 0) return <EmptyState session={session} compact={compact} />

  const lastAssistant = [...session.messages].reverse().find((m) => m.role === 'assistant')
  const lastMessage = session.messages[session.messages.length - 1]
  const participants = new Map(session.participants.map((p) => [p.id, p]))

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
      className="@container h-full overflow-y-auto"
    >
      <div className={cn('mx-auto flex flex-col gap-5 py-5', compact ? 'px-3' : 'max-w-3xl px-4 sm:px-6')}>
        {session.messages.map((message) => (
          <MessageView
            key={message.id}
            message={message}
            sessionId={session.id}
            participant={message.participantId ? participants.get(message.participantId) : undefined}
            canRegenerate={!running && message.id === lastAssistant?.id && message.id === lastMessage.id}
            canEdit={!running && message.role === 'user'}
          />
        ))}
      </div>
    </div>
  )
}

export function ChatPane({ sessionId, multi, leading }: { sessionId: string; multi: boolean; leading?: ReactNode }) {
  const session = useStore((s) => s.sessions[sessionId])
  const focused = useStore((s) => s.focusedPane === sessionId)
  const excluded = useStore((s) => !!s.excludedTargets[sessionId])
  const focusPane = useStore((s) => s.focusPane)
  const toggleTarget = useStore((s) => s.toggleTarget)
  const closePane = useStore((s) => s.closePane)
  const renameSession = useStore((s) => s.renameSession)
  const openSettings = useStore((s) => s.openSettings)
  const features = useFeatures()
  const [renaming, setRenaming] = useState(false)

  if (!session) return null
  const broadcasting = multi && features.broadcast
  const isUsingDemo = session.participants.some((p) => p.providerId === DEMO_PROVIDER_ID)
  const displayGroupTitle = `${paneTitle(session)} (${session.participants.length})`

  return (
    <section
      onMouseDown={() => focusPane(sessionId)}
      className={cn(
        'relative flex min-w-0 flex-1 flex-col border-line',
        multi && 'min-w-[300px] border-r last:border-r-0',
      )}
    >
      {multi && (
        <div
          className={cn(
            'absolute inset-x-0 top-0 h-0.5 transition-colors',
            broadcasting ? (excluded ? 'bg-transparent' : 'bg-accent/70') : focused ? 'bg-accent' : 'bg-transparent',
          )}
        />
      )}
      {/* WeChat-style clean group chat header: Left = Title (Count) + Connection Status; Right = 群友设定 + 设置 */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-app/95 px-3 backdrop-blur-md sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {leading}
          {session.kind === 'chat' ? (
            <ModelButton session={session} />
          ) : renaming ? (
            <input
              autoFocus
              defaultValue={session.title}
              aria-label="群聊名称"
              className={cn(inputClass, 'h-8 max-w-60 py-1')}
              onBlur={(e) => {
                renameSession(session.id, e.target.value)
                setRenaming(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') setRenaming(false)
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setRenaming(true)}
              title="点击修改群聊名称"
              className="truncate rounded-lg px-1.5 py-1 text-left text-[15px] font-semibold text-fg hover:bg-hover"
            >
              {displayGroupTitle}
            </button>
          )}

          {session.kind === 'group' && (
            <button
              type="button"
              onClick={() => openSettings('providers')}
              title={isUsingDemo ? '当前使用本地模拟角色，点击配置真实 API Key' : '已连接真实大模型 API'}
              className={cn(
                'hidden shrink-0 items-center rounded-md px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 sm:inline-flex',
                isUsingDemo ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent',
              )}
            >
              {isUsingDemo ? '模拟体验 · 非真实 API' : '真实模型在线'}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {session.kind === 'group' && <ParticipantsBar session={session} />}
          {broadcasting && (
            <IconButton
              label={excluded ? '未参与广播（点击加入）' : '已参与广播（点击排除）'}
              active={!excluded}
              onClick={() => toggleTarget(sessionId)}
            >
              <Radio className={cn('size-4', !excluded && 'text-accent')} />
            </IconButton>
          )}
          <IconButton label="打开设置与模型连接" onClick={() => openSettings('providers')}>
            <Settings className="size-4" />
          </IconButton>
          {multi && (
            <IconButton label="关闭分屏" onClick={() => closePane(sessionId)}>
              <X className="size-4" />
            </IconButton>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1">
        <MessageList session={session} compact={multi} />
      </div>
    </section>
  )
}
