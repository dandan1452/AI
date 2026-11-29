import { memo, useState } from 'react'
import {
  Check,
  ChevronRight,
  Copy,
  GitCompareArrows,
  Info,
  Pencil,
  RotateCcw,
  Star,
  TriangleAlert,
} from 'lucide-react'
import { editAndResend, regenerate } from '../lib/engine'
import { formatCount, formatSeconds, tokensPerSecond } from '../lib/format'
import { openExternal } from '../lib/platform'
import { classifyAssistantModelSnapshot } from '../lib/prompt'
import { CHATGPT_SETTINGS_CODES, CHATGPT_USAGE_LIMIT, CHATGPT_USAGE_URL } from '../lib/providers/chatgpt'
import { DEMO_PROVIDER_ID, providerIdentityBadge } from '../lib/providers/presets'
import type { Message, MessageMetrics, Participant } from '../lib/types'
import { useFeatures, useStore } from '../store'
import { Markdown } from './Markdown'
import { Avatar, Button, IconButton, cn } from './ui'

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <IconButton
      label={copied ? '已复制' : '复制内容'}
      className="size-7"
      onClick={() => {
        void navigator.clipboard?.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      }}
    >
      {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
    </IconButton>
  )
}

function TypingDots() {
  return (
    <div className="inline-flex items-center gap-1.5 py-1.5" aria-label="正在思考回复">
      <span className="typing-dot size-1.5 rounded-full bg-muted" />
      <span className="typing-dot size-1.5 rounded-full bg-muted" />
      <span className="typing-dot size-1.5 rounded-full bg-muted" />
    </div>
  )
}

function metricParts(m: MessageMetrics | undefined): string[] {
  if (!m) return []
  const parts: string[] = []
  if (m.firstTokenMs !== undefined) parts.push(`首字 ${formatSeconds(m.firstTokenMs)}`)
  if (m.totalMs !== undefined) parts.push(`总耗时 ${formatSeconds(m.totalMs)}`)
  const tokens = m.outputTokens ?? 0
  if (tokens > 0) parts.push(`${formatCount(tokens)} tokens`)
  const tps = tokensPerSecond(m)
  if (tps) parts.push(`${Math.round(tps)} tok/s`)
  if (m.servedBy) parts.push(`实际服务模型 ${m.servedBy}`)
  return parts
}

function Reasoning({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 rounded-md py-0.5 text-xs text-muted hover:text-fg"
      >
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        <span className={cn(live && 'animate-pulse')}>{live ? '正在组织思路…' : '查看思考小记'}</span>
      </button>
      {open && (
        <div className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-3 text-[13px] leading-relaxed text-muted">
          {text}
        </div>
      )}
    </div>
  )
}

function useBroadcastSize(broadcastId: string | undefined): number {
  return useStore((s) => {
    if (!broadcastId) return 0
    let count = 0
    for (const session of Object.values(s.sessions)) {
      if (session.messages.some((m) => m.broadcastId === broadcastId && m.role === 'assistant')) count++
    }
    return count
  })
}

function UserMessage({
  message,
  sessionId,
  canEdit,
}: {
  message: Message
  sessionId: string
  canEdit: boolean
}) {
  const openCompare = useStore((s) => s.openCompare)
  const sendOnEnter = useStore((s) => s.settings.sendOnEnter)
  const features = useFeatures()
  const broadcastSize = useBroadcastSize(message.broadcastId)
  const [draft, setDraft] = useState<string | null>(null)

  if (draft !== null) {
    const submit = () => {
      editAndResend(sessionId, message.id, draft)
      setDraft(null)
    }
    return (
      <div className="flex justify-end">
        <div className="w-full max-w-[85%] rounded-2xl border border-line bg-surface p-2">
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDraft(null)
              if (e.key === 'Enter' && (e.ctrlKey || (sendOnEnter && !e.shiftKey))) {
                e.preventDefault()
                submit()
              }
            }}
            rows={Math.min(10, draft.split('\n').length + 1)}
            className="w-full resize-none bg-transparent px-2 py-1 text-[15px] outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              取消
            </Button>
            <Button size="sm" variant="primary" onClick={submit} disabled={!draft.trim()}>
              重新发送
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="group flex flex-col items-end" data-testid="user-message-item">
      <div
        data-testid="user-message-content"
        className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-md bg-accent px-4 py-2.5 text-[15px] leading-[1.65] text-accent-fg shadow-2xs [overflow-wrap:anywhere]"
      >
        {message.content}
      </div>
      <div className="mt-1 flex items-center gap-0.5">
        {features.compare && broadcastSize > 1 && message.broadcastId && (
          <button
            type="button"
            onClick={() => openCompare(message.broadcastId!)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-accent hover:bg-accent-soft"
          >
            <GitCompareArrows className="size-3.5" />
            对比 {broadcastSize} 份回答
          </button>
        )}
        <span className="flex items-center opacity-0 transition-opacity group-hover:opacity-100">
          <CopyButton text={message.content} />
          {canEdit && (
            <IconButton label="编辑并重发" className="size-7" onClick={() => setDraft(message.content)}>
              <Pencil className="size-3.5" />
            </IconButton>
          )}
        </span>
      </div>
    </div>
  )
}

function AssistantMessage({
  message,
  sessionId,
  participant,
  canRegenerate,
}: {
  message: Message
  sessionId: string
  participant?: Participant
  canRegenerate: boolean
}) {
  const showMetrics = useStore((s) => s.settings.showMetrics)
  const patchMessage = useStore((s) => s.patchMessage)
  const openSettings = useStore((s) => s.openSettings)
  const openPersonaEditor = useStore((s) => s.openPersonaEditor)
  const providers = useStore((s) => s.providers)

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
  const name = sameServiceAsCurrentParticipant
    ? (participant?.name || message.model?.label || 'AI 群友')
    : (message.model?.label || participant?.name || 'AI 群友')
  const avatarDataUrl = sameServiceAsCurrentParticipant ? participant?.avatarDataUrl : undefined
  const avatarId = sameServiceAsCurrentParticipant ? participant?.id : undefined
  const color = participant?.color ?? '#4d6bfe'
  const streaming = message.status === 'streaming'
  const metrics = showMetrics && !streaming ? metricParts(message.metrics) : []
  const usageLimit = message.errorCode === CHATGPT_USAGE_LIMIT
  const needsSettings =
    !usageLimit &&
    (CHATGPT_SETTINGS_CODES.has(message.errorCode ?? '') ||
      message.error?.includes('设置 →') ||
      message.error?.includes('Settings →') ||
      message.error?.includes('API Key') ||
      message.error?.includes('鉴权失败'))

  return (
    <div
      className="group flex items-start gap-3"
      data-testid="assistant-message-item"
      data-message-status={message.status ?? 'done'}
      data-speaker-name={name}
      data-snapshot-trust={snapshotTrust}
      data-snapshot-provider-id={snapshotProviderId || 'unverified'}
      data-snapshot-model-id={snapshotModelId || 'unverified'}
    >
      <button
        type="button"
        onClick={() => participant && openPersonaEditor(participant.id)}
        title={`点击查看或修改「${name}」的头像与自由人设`}
        className="pt-0.5 transition-transform hover:scale-105 focus:outline-none"
      >
        <Avatar
          id={avatarId}
          color={color}
          name={name}
          avatarDataUrl={avatarDataUrl}
          providerId={snapshotProviderId}
          modelId={snapshotModelId}
          size="lg"
        />
      </button>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-semibold text-fg" data-testid="assistant-speaker-name">
            {name}
          </span>
          {streaming && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent animate-pulse">
              正在输入…
            </span>
          )}
          <span
            data-testid="assistant-identity-badge"
            className={cn(
              'inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium',
              isDemo || isUnverifiedLegacy ? 'bg-warn-soft text-warn' : 'bg-sidebar text-muted',
            )}
          >
            {identityBadge}
          </span>
          {isVerifiedReal && (
            <span
              data-testid="assistant-model-identity"
              className="truncate rounded bg-sidebar/80 px-1.5 py-0.5 font-mono text-[11px] text-subtle"
            >
              {message.metrics?.servedBy && message.metrics.servedBy !== snapshotModelId
                ? `请求: ${snapshotModelId} · 实际响应: ${message.metrics.servedBy}`
                : message.metrics?.servedBy ?? snapshotModelId}
            </span>
          )}
          {message.starred && <Star className="size-3.5 fill-current text-warn" />}
        </div>

        <div
          data-testid="assistant-message-bubble"
          className="max-w-[92%] rounded-2xl rounded-tl-md border border-line/80 bg-surface px-4 py-3 text-[15px] leading-[1.65] shadow-2xs sm:max-w-[88%]"
        >
          {message.reasoning && <Reasoning text={message.reasoning} live={streaming && !message.content} />}

          {message.content ? (
            <Markdown text={message.content} />
          ) : streaming ? (
            !message.reasoning && <TypingDots />
          ) : null}

          {message.status === 'error' && (
            <div className="mt-2 flex flex-col gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger">
              <div className="flex gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{message.error}</span>
              </div>
              <div className="flex gap-2">
                {usageLimit && (
                  <Button size="sm" variant="primary" onClick={() => openExternal(CHATGPT_USAGE_URL)}>
                    管理用量
                  </Button>
                )}
                {needsSettings && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openSettings('providers', snapshotProviderId || participant?.providerId || undefined)}
                  >
                    打开模型连接设置
                  </Button>
                )}
                {canRegenerate && (
                  <Button size="sm" variant="secondary" onClick={() => regenerate(sessionId, message.id)}>
                    <RotateCcw className="size-3.5" /> 重试
                  </Button>
                )}
              </div>
            </div>
          )}

          {message.notice && (
            <div
              className={cn(
                'mt-2 flex gap-2 rounded-xl px-3 py-2 text-[13px]',
                message.status === 'refused' ? 'bg-warn-soft text-warn' : 'bg-sidebar text-muted',
              )}
            >
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>{message.notice}</span>
            </div>
          )}

          {message.status === 'stopped' && <div className="mt-1.5 text-xs text-subtle">已打断或停止本条回复</div>}
        </div>

        {!streaming && (
          <div className="mt-1 flex min-h-7 flex-wrap items-center gap-x-1 gap-y-0.5">
            <span className="flex items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              {message.content && <CopyButton text={message.content} />}
              {canRegenerate && message.status !== 'error' && (
                <IconButton label="重新生成本条回复" className="size-7" onClick={() => regenerate(sessionId, message.id)}>
                  <RotateCcw className="size-3.5" />
                </IconButton>
              )}
              <IconButton
                label={message.starred ? '取消收藏' : '收藏此条回复'}
                className="size-7"
                onClick={() => patchMessage(sessionId, message.id, { starred: !message.starred })}
              >
                <Star className={cn('size-3.5', message.starred && 'fill-current text-warn')} />
              </IconButton>
            </span>
            {metrics.length > 0 && <span className="ml-auto text-right text-[11px] text-subtle">{metrics.join(' · ')}</span>}
          </div>
        )}
      </div>
    </div>
  )
}

export const MessageView = memo(function MessageView({
  message,
  sessionId,
  participant,
  canRegenerate,
  canEdit,
}: {
  message: Message
  sessionId: string
  participant?: Participant
  canRegenerate: boolean
  canEdit: boolean
}) {
  if (message.role === 'user') return <UserMessage message={message} sessionId={sessionId} canEdit={canEdit} />
  return <AssistantMessage message={message} sessionId={sessionId} participant={participant} canRegenerate={canRegenerate} />
})
