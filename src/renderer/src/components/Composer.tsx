import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { sendPrompt, stop } from '../lib/engine'
import { openExternal } from '../lib/platform'
import { CHATGPT_USAGE_URL } from '../lib/providers/chatgpt'
import type { Session } from '../lib/types'
import { modelLabel, useFeatures, useStore, type AppState } from '../store'
import { Dot, cn } from './ui'

function paneLabel(session: Session, providers: AppState['providers']): string {
  if (session.kind === 'group') return `群聊 (${session.participants.length})`
  const p = session.participants[0]
  if (!p) return '未选择模型'
  return modelLabel(providers.find((x) => x.id === p.providerId), p.modelId)
}

function whyBlocked(session: Session | undefined): string | null {
  if (!session) return '请先打开或新建一个会话。'
  if (session.kind === 'chat' && session.participants.length === 0) return '请先为当前对话选择一个模型。'
  if (session.kind === 'group' && session.participants.filter((p) => !p.muted).length === 0) {
    return '请先在顶部群聊成员栏添加或开启至少一位发言 AI。'
  }
  return null
}

export function Composer() {
  const panes = useStore((s) => s.panes)
  const focusedPane = useStore((s) => s.focusedPane)
  const sessions = useStore((s) => s.sessions)
  const providers = useStore((s) => s.providers)
  const excluded = useStore((s) => s.excludedTargets)
  const running = useStore((s) => s.running)
  const sendOnEnter = useStore((s) => s.settings.sendOnEnter)
  const toggleTarget = useStore((s) => s.toggleTarget)
  const features = useFeatures()
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)

  const multi = panes.length > 1
  const broadcasting = multi && features.broadcast
  const focused = focusedPane && panes.includes(focusedPane) ? focusedPane : panes[0]
  const targets = broadcasting ? panes.filter((id) => !excluded[id]) : focused ? [focused] : []
  const busy = targets.filter((id) => running[id])
  const blocked = targets.map((id) => whyBlocked(sessions[id])).find(Boolean) ?? null
  const canSend = text.trim().length > 0 && targets.length > 0 && !blocked
  const chatgptProviders = new Set(providers.filter((p) => p.kind === 'chatgpt').map((p) => p.id))
  const usesPlan = targets.some((id) => sessions[id]?.participants.some((p) => !p.muted && chatgptProviders.has(p.providerId)))

  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`
    el.style.overflowY = el.scrollHeight > 260 ? 'auto' : 'hidden'
  }, [text])

  useLayoutEffect(() => {
    input.current?.focus()
  }, [focused])

  const send = () => {
    if (!canSend) return
    sendPrompt(text, targets)
    setText('')
  }

  const focusedSession = focused ? sessions[focused] : undefined
  const placeholder =
    busy.length > 0
      ? '群聊进行中，输入内容按 Enter 可直接插话打断当前轮次（按 Esc 仅停止生成）…'
      : targets.length > 1
        ? `同时向 ${targets.length} 个会话发送消息`
        : focusedSession?.kind === 'group'
          ? '在群里发句话，DeepSeek 和豆包会自动接话畅聊（支持 @昵称 单独点名）…'
          : focusedSession?.participants[0]
            ? `向 ${paneLabel(focusedSession, providers)} 发送消息`
            : '输入消息…'

  return (
    <div className={cn('shrink-0 px-3 pb-3 pt-1.5 sm:px-4 sm:pb-4', multi ? 'w-full' : 'mx-auto w-full max-w-3xl')}>
      {broadcasting && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">发送至</span>
          {panes.map((id) => {
            const session = sessions[id]
            if (!session) return null
            const on = !excluded[id]
            return (
              <button
                key={id}
                type="button"
                onClick={() => toggleTarget(id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-colors',
                  on ? 'border-accent/50 bg-accent-soft text-fg' : 'border-line text-subtle line-through',
                )}
              >
                <Dot color={session.participants[0]?.color ?? '#8f8f8f'} />
                {paneLabel(session, providers)}
              </button>
            )
          })}
        </div>
      )}
      <div className="rounded-3xl border border-line bg-surface p-2 shadow-sm focus-within:border-subtle">
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && busy.length) {
              busy.forEach(stop)
              return
            }
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            if (e.ctrlKey || e.metaKey || (sendOnEnter && !e.shiftKey)) {
              e.preventDefault()
              send()
            }
          }}
          className="block max-h-[260px] w-full resize-none bg-transparent px-3 py-1.5 text-[15px] leading-relaxed outline-none placeholder:text-subtle"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pl-2">
          <div className="min-w-0 flex-1 truncate text-xs text-subtle">
            {blocked ??
              (busy.length
                ? '正在流式生成回复… 可直接输入按 Enter「插话发送」引导新方向，或点击「停止生成 (Esc)」'
                : sendOnEnter
                  ? '按 Enter 发送，Shift+Enter 换行'
                  : '按 Ctrl+Enter 发送')}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {usesPlan && (
              <span className="mr-1 hidden items-center gap-1 whitespace-nowrap text-xs text-muted sm:inline-flex">
                使用 ChatGPT 计划 ·
                <button type="button" onClick={() => openExternal(CHATGPT_USAGE_URL)} className="text-accent hover:underline">
                  管理用量
                </button>
              </span>
            )}
            {busy.length > 0 ? (
              <>
                <button
                  type="button"
                  aria-label="停止生成"
                  title="立即停止当前轮次及后续轮次生成 (Esc)"
                  onClick={() => busy.forEach(stop)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-danger/40 bg-danger-soft px-3 text-xs font-medium text-danger hover:bg-danger hover:text-white"
                >
                  <Square className="size-3 fill-current" /> 停止生成 (Esc)
                </button>
                <button
                  type="button"
                  aria-label="插话发送"
                  title="打断当前生成并立即插话开启新一轮讨论 (Enter)"
                  disabled={!canSend}
                  onClick={send}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-fg px-3 text-xs font-medium text-app transition-opacity hover:opacity-85 disabled:opacity-25"
                >
                  <ArrowUp className="size-3.5" /> 插话发送
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-label="发送"
                disabled={!canSend}
                onClick={send}
                className="inline-flex size-8 items-center justify-center rounded-full bg-fg text-app transition-opacity hover:opacity-80 disabled:opacity-25"
              >
                <ArrowUp className="size-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
