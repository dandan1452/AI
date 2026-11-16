import { useState } from 'react'
import { X } from 'lucide-react'
import type { ProviderConfig } from '../../lib/types'
import { useStore } from '../../store'
import { Button, cn, inputClass } from '../ui'

export type Status = { kind: 'ok' | 'error' | 'info'; text: string } | null

export function StatusLine({ status }: { status: Status }) {
  if (!status) return null
  return (
    <p
      className={cn(
        'rounded-lg px-3 py-2 text-[13px] [overflow-wrap:anywhere]',
        status.kind === 'ok' && 'bg-accent-soft text-fg',
        status.kind === 'error' && 'bg-danger-soft text-danger',
        status.kind === 'info' && 'bg-sidebar text-muted',
      )}
    >
      {status.text}
    </p>
  )
}

export function ModelList({ provider }: { provider: ProviderConfig }) {
  const updateProvider = useStore((s) => s.updateProvider)
  const [filter, setFilter] = useState('')
  const [custom, setCustom] = useState('')
  const visible = provider.models.filter((m) => !m.hidden).length
  const shown = provider.models.filter((m) => {
    const q = filter.trim().toLowerCase()
    return !q || m.id.toLowerCase().includes(q) || (m.label ?? '').toLowerCase().includes(q)
  })
  const setHidden = (ids: Set<string>, hidden: boolean) =>
    updateProvider(provider.id, { models: provider.models.map((m) => (ids.has(m.id) ? { ...m, hidden } : m)) })

  const addCustom = () => {
    const id = custom.trim()
    if (!id || provider.models.some((m) => m.id === id)) return
    updateProvider(provider.id, { models: [...provider.models, { id, label: `${id} (自定义)`, custom: true }] })
    setCustom('')
  }

  const placeholder = provider.id.startsWith('doubao-bot')
    ? '输入火山方舟智能体 ID，例如 bot-20260301xxxx'
    : provider.id.startsWith('doubao')
      ? '输入火山方舟推理接入点或模型 ID，例如 ep-20260301xxxx'
      : '手动添加新模型 ID，例如 deepseek-r2 或自定义模型名'

  return (
    <div className="space-y-2">
      {provider.models.length > 8 && (
        <div className="flex items-center gap-2">
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选模型…" className={cn(inputClass, 'h-8 py-1')} />
          <Button size="sm" onClick={() => setHidden(new Set(shown.map((m) => m.id)), false)}>
            全选显示
          </Button>
          <Button size="sm" onClick={() => setHidden(new Set(shown.map((m) => m.id)), true)}>
            全部隐藏
          </Button>
        </div>
      )}
      <div className="max-h-64 overflow-y-auto rounded-xl border border-line">
        {provider.models.length === 0 && (
          <p className="px-3 py-4 text-center text-[13px] text-muted">暂无模型，请在下方手动输入模型或推理接入点 ID。</p>
        )}
        {shown.map((model) => (
          <label key={model.id} className="flex items-center gap-3 border-b border-line px-3 py-1.5 last:border-b-0 hover:bg-hover">
            <input
              type="checkbox"
              checked={!model.hidden}
              onChange={(e) => setHidden(new Set([model.id]), !e.target.checked)}
              className="size-4 accent-[var(--accent)]"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{model.label ?? model.id}</span>
              {model.label && <span className="block truncate font-mono text-[11px] text-subtle">{model.id}</span>}
            </span>
            {model.custom && (
              <button
                type="button"
                aria-label={`移除 ${model.id}`}
                onClick={(e) => {
                  e.preventDefault()
                  updateProvider(provider.id, { models: provider.models.filter((m) => m.id !== model.id) })
                }}
                className="rounded p-1 text-subtle hover:bg-hover hover:text-fg"
              >
                <X className="size-3.5" />
              </button>
            )}
          </label>
        ))}
      </div>
      {provider.kind !== 'chatgpt' && (
        <div className="flex items-center gap-2">
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addCustom()}
            placeholder={placeholder}
            className={cn(inputClass, 'h-8 py-1 font-mono text-[13px]')}
          />
          <Button size="sm" onClick={addCustom} disabled={!custom.trim()}>
            添加模型/接入点
          </Button>
        </div>
      )}
      <p className="text-xs text-subtle">
        当前已勾选 {visible} / {provider.models.length} 个模型显示在群聊模型选择器中。
      </p>
    </div>
  )
}
