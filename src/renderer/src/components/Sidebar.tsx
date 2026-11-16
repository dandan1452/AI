import { useMemo, useState, type ReactNode } from 'react'
import {
  Columns2,
  Columns3,
  Ellipsis,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Search,
  Settings,
  SquarePen,
  Trash2,
  Users,
} from 'lucide-react'
import { sessionGroups } from '../lib/format'
import type { ModelRef, Session } from '../lib/types'
import { defaultGroupRefs, providerReady, useFeatures, useStore, type AppState } from '../store'
import { Avatar, IconButton, Logo, MenuItem, Popover, cn, inputClass } from './ui'

/** Models for a new group chat: defaults to real DeepSeek + Doubao if ready, or the 2 Chinese demo personas. */
export function suggestGroupModels(state: AppState): ModelRef[] {
  return defaultGroupRefs(state)
}

function closeSidebarOnMobile() {
  if (typeof window !== 'undefined' && window.innerWidth < 768 && useStore.getState().sidebarOpen) {
    useStore.getState().toggleSidebar()
  }
}

function NavButton({ icon, label, hint, onClick }: { icon: ReactNode; label: string; hint?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-fg hover:bg-hover"
    >
      <span className="flex size-4 items-center justify-center text-muted">{icon}</span>
      <span className="flex-1">{label}</span>
      {hint && <span className="text-[11px] text-subtle">{hint}</span>}
    </button>
  )
}

function formatSessionTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (isToday) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function SessionItem({ session, active, visible }: { session: Session; active: boolean; visible: boolean }) {
  const openSession = useStore((s) => s.openSession)
  const updateSession = useStore((s) => s.updateSession)
  const renameSession = useStore((s) => s.renameSession)
  const deleteSession = useStore((s) => s.deleteSession)
  const running = useStore((s) => !!s.running[session.id])
  const features = useFeatures()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [renaming, setRenaming] = useState(false)
  const close = () => setMenu(null)

  if (renaming) {
    return (
      <input
        autoFocus
        defaultValue={session.title}
        className={cn(inputClass, 'h-8 py-1')}
        onBlur={(e) => {
          renameSession(session.id, e.target.value)
          setRenaming(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setRenaming(false)
        }}
      />
    )
  }

  const lastMsg = session.messages[session.messages.length - 1]
  const lastPreview = lastMsg
    ? `${lastMsg.role === 'user' ? '我: ' : ''}${lastMsg.content.replace(/\s+/g, ' ').trim() || '正在输入…'}`
    : '点击开始群聊'

  return (
    <div
      className={cn(
        'group relative flex items-center rounded-xl text-sm transition-colors',
        active ? 'bg-hover' : visible ? 'bg-hover/50' : 'hover:bg-hover',
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          openSession(session.id, e.ctrlKey || e.metaKey ? 'split' : 'replace')
          closeSidebarOnMobile()
        }}
        title={features.splitView ? '按住 Ctrl 点击可在右侧分屏打开' : undefined}
        className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
      >
        {session.kind === 'group' && session.participants.length > 0 ? (
          <span className="flex shrink-0 items-center -space-x-2">
            {session.participants.slice(0, 2).map((p) => (
              <Avatar
                key={p.id}
                id={p.id}
                color={p.color}
                name={p.name}
                avatarDataUrl={p.avatarDataUrl}
                providerId={p.providerId}
                modelId={p.modelId}
                size="sm"
                className="ring-2 ring-sidebar"
              />
            ))}
          </span>
        ) : session.participants[0] ? (
          <Avatar
            id={session.participants[0].id}
            color={session.participants[0].color}
            name={session.participants[0].name}
            avatarDataUrl={session.participants[0].avatarDataUrl}
            providerId={session.participants[0].providerId}
            modelId={session.participants[0].modelId}
            size="sm"
          />
        ) : (
          <MessageSquare className="size-4 shrink-0 text-muted" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="truncate text-[13px] font-medium text-fg">{session.title}</span>
            <span className="shrink-0 text-[10px] text-subtle">{formatSessionTime(session.updatedAt)}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted">
            {running && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent" />}
            <span className="truncate">{lastPreview}</span>
          </div>
        </div>
      </button>
      <div className={cn('hidden shrink-0 items-center pr-1 group-hover:flex', menu && 'flex')}>
        {features.splitView && !visible && (
          <IconButton label="在右侧分屏打开" className="size-7" onClick={() => openSession(session.id, 'split')}>
            <Columns2 className="size-3.5" />
          </IconButton>
        )}
        <IconButton label="会话操作" className="size-7" onClick={(e) => setMenu(e.currentTarget)}>
          <Ellipsis className="size-3.5" />
        </IconButton>
      </div>
      <Popover anchor={menu} open={!!menu} onClose={close} align="end" className="w-44">
        <MenuItem icon={<Pencil className="size-3.5" />} onClick={() => (close(), setRenaming(true))}>
          重命名
        </MenuItem>
        <MenuItem
          icon={session.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          onClick={() => (close(), updateSession(session.id, { pinned: !session.pinned }))}
        >
          {session.pinned ? '取消置顶' : '置顶会话'}
        </MenuItem>
        <MenuItem
          danger
          icon={<Trash2 className="size-3.5" />}
          onClick={() => {
            close()
            deleteSession(session.id)
          }}
        >
          删除会话
        </MenuItem>
      </Popover>
    </div>
  )
}

export function Sidebar() {
  const open = useStore((s) => s.sidebarOpen)
  const sessions = useStore((s) => s.sessions)
  const panes = useStore((s) => s.panes)
  const focusedPane = useStore((s) => s.focusedPane)
  const createSession = useStore((s) => s.createSession)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  const openSettings = useStore((s) => s.openSettings)
  const setNewCompareOpen = useStore((s) => s.setNewCompareOpen)
  const readyCount = useStore((s) => s.providers.filter((p) => p.kind !== 'demo' && providerReady(s, p)).length)
  const features = useFeatures()
  const [query, setQuery] = useState('')

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = Object.values(sessions).filter(
      (s) =>
        s.messages.length > 0 &&
        (!q || s.title.toLowerCase().includes(q) || s.messages.some((m) => m.content.toLowerCase().includes(q))),
    )
    return sessionGroups(list)
  }, [sessions, query])

  if (!open) return null

  return (
    <>
      <div
        className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[1px] md:hidden"
        onClick={toggleSidebar}
        aria-hidden="true"
      />
      <aside className="fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-line bg-sidebar shadow-2xl md:static md:w-64 md:shadow-none">
        <div className="flex h-13 items-center justify-between pl-3.5 pr-2">
          <div className="flex items-center gap-2">
            <Logo className="size-6" />
            <span className="text-[15px] font-semibold tracking-tight">双 AI 群聊</span>
          </div>
          <IconButton label="收起侧边栏 (Ctrl+B)" onClick={toggleSidebar}>
            <PanelLeftClose className="size-4" />
          </IconButton>
        </div>

        <nav className="space-y-0.5 px-2">
          {features.groupChat && (
            <NavButton
              icon={<Users className="size-4" />}
              label="新建双 AI 群聊"
              hint="Ctrl+Shift+N"
              onClick={() => {
                createSession({ kind: 'group', models: suggestGroupModels(useStore.getState()), placement: 'replace' })
                closeSidebarOnMobile()
              }}
            />
          )}
          <NavButton
            icon={<SquarePen className="size-4" />}
            label="新建单模型对话"
            hint="Ctrl+N"
            onClick={() => {
              createSession({ kind: 'chat', placement: 'replace' })
              closeSidebarOnMobile()
            }}
          />
          {features.broadcast && (
            <NavButton icon={<Columns3 className="size-4" />} label="多模型同屏对比" onClick={() => setNewCompareOpen(true)} />
          )}
        </nav>

        <div className="px-2 pt-3">
          <label className="flex items-center gap-2 rounded-lg border border-line bg-app px-2.5">
            <Search className="size-3.5 text-subtle" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索历史群聊记录"
              className="h-8 w-full bg-transparent text-sm outline-none placeholder:text-subtle"
            />
          </label>
        </div>

        <div className="mt-2 flex-1 overflow-y-auto px-2 pb-2">
          {groups.length === 0 && (
            <p className="px-2.5 py-6 text-center text-xs text-subtle">
              {query ? '未找到匹配的聊天记录。' : '发送第一条消息后，群聊记录会自动保存在此。'}
            </p>
          )}
          {groups.map((group) => (
            <div key={group.label} className="mb-3">
              <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold text-subtle">{group.label}</div>
              <div className="space-y-0.5">
                {group.sessions.map((session) => (
                  <SessionItem
                    key={session.id}
                    session={session}
                    active={session.id === focusedPane}
                    visible={panes.includes(session.id)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-line p-2">
          <NavButton icon={<Settings className="size-4" />} label="设置与模型连接" hint="Ctrl+," onClick={() => openSettings('providers')} />
          <button
            type="button"
            onClick={() => openSettings('providers')}
            className="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-muted hover:bg-hover"
          >
            <span className={cn('size-1.5 rounded-full', readyCount ? 'bg-ok' : 'bg-warn')} />
            {readyCount ? `已就绪 ${readyCount} 个真实模型服务` : '未配置真实 API Key · 点击填入'}
          </button>
        </div>
      </aside>
    </>
  )
}
