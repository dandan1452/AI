import { useRef, useState } from 'react'
import { ChevronDown, Download, ExternalLink, Upload } from 'lucide-react'
import { downloadJson } from '../../lib/format'
import { REPO_URL, bridge, openExternal, runtime } from '../../lib/platform'
import type { Session, SpeakingOrder, Theme, ProviderConfig } from '../../lib/types'
import { exportSnapshot, modelLabel, useStore } from '../../store'
import { ModelPicker } from '../ModelPicker'
import { Button, Logo, Segmented, SettingRow, Switch, cn, inputClass } from '../ui'

export function FeaturesTab() {
  const features = useStore((s) => s.settings.features)
  const updateFeatures = useStore((s) => s.updateFeatures)
  return (
    <div className="p-6">
      <p className="mb-2 text-sm text-muted">管理群聊、模拟角色与多窗格高级功能开关，修改后立即生效。</p>
      <SettingRow
        title="多 AI 群聊模式 (核心功能)"
        description="将多个 AI 模型放入同一个群聊室，它们将按序发言、互读对方刚输出的观点并展开多轮讨论。"
      >
        <Switch label="多 AI 群聊模式" checked={features.groupChat} onChange={(v) => updateFeatures({ groupChat: v })} />
      </SettingRow>
      <SettingRow title="本地模拟体验角色" description="无需配置 API Key 即可免费体验多轮互读流式群聊的内置中文模拟角色。">
        <Switch label="本地模拟体验角色" checked={features.demoProvider} onChange={(v) => updateFeatures({ demoProvider: v })} />
      </SettingRow>
      <SettingRow
        title="分屏并排视图 (可选高级功能)"
        description="支持并排打开多个会话窗口（默认关闭以保持主界面清爽聚焦）。"
      >
        <Switch label="分屏并排视图" checked={features.splitView} onChange={(v) => updateFeatures({ splitView: v })} />
      </SettingRow>
      <SettingRow
        title="多窗格广播提问"
        description={
          <>
            打开多个分屏时，将同一条消息同时广播给所有窗格。{' '}
            {!features.splitView && <span className="text-warn">需先开启分屏并排视图。</span>}
          </>
        }
      >
        <Switch
          label="多窗格广播提问"
          checked={features.broadcast}
          disabled={!features.splitView}
          onChange={(v) => updateFeatures({ broadcast: v })}
        />
      </SettingRow>
      <SettingRow
        title="广播回复差异对比"
        description={
          <>
            为广播消息提供并排对比与词级差异高亮。{' '}
            {!(features.splitView && features.broadcast) && <span className="text-warn">需先开启广播提问。</span>}
          </>
        }
      >
        <Switch
          label="广播回复差异对比"
          checked={features.compare}
          disabled={!(features.splitView && features.broadcast)}
          onChange={(v) => updateFeatures({ compare: v })}
        />
      </SettingRow>
    </div>
  )
}

export function GroupTab() {
  const group = useStore((s) => s.settings.group)
  const update = useStore((s) => s.updateGroupSettings)
  return (
    <div className="p-6">
      <p className="mb-2 text-sm text-muted">配置双 AI 群聊的默认自动讨论轮数、发言顺序及费用超时熔断保护。</p>
      <SettingRow
        title="每条消息后的默认讨论轮数"
        description="您每发送一条消息后，群内各位 AI 依次发言的轮数（默认 3 轮，设为 2 轮及以上即可观察到 AI 互相回应与辩论）。"
      >
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => update({ rounds: n })}
              className={cn(
                'size-8 rounded-lg border text-sm font-medium',
                group.rounds === n ? 'border-accent bg-accent-soft text-accent' : 'border-line hover:bg-hover',
              )}
            >
              {n}
            </button>
          ))}
        </div>
      </SettingRow>
      <SettingRow title="默认发言顺序" description="按成员栏顺序依次发言，或每轮随机打乱发言顺序。">
        <Segmented<SpeakingOrder>
          value={group.order}
          onChange={(order) => update({ order })}
          options={[
            { value: 'sequential', label: '按成员栏顺序' },
            { value: 'random', label: '每轮随机' },
          ]}
        />
      </SettingRow>
      <SettingRow title="向模型通告群聊成员名单" description="在每个 AI 的系统指令中自动告知群内其他 AI 成员的名称。">
        <Switch label="通告群成员名单" checked={group.announceRoster} onChange={(v) => update({ announceRoster: v })} />
      </SettingRow>
      <SettingRow
        title="单会话自动调用次数熔断上限"
        description="当单个群聊会话累计 AI 回复达到该上限时自动暂停，防止异常循环耗尽 Token 额度（默认 120 次，可在 12 ~ 300 之间调节）。"
      >
        <input
          type="number"
          min={12}
          max={300}
          step={6}
          value={group.maxSessionCalls ?? 120}
          onChange={(e) => update({ maxSessionCalls: Math.min(300, Math.max(12, Number(e.target.value) || 120)) })}
          className={cn(inputClass, 'h-8 w-24 py-1 text-right font-mono')}
        />
      </SettingRow>
      <SettingRow
        title="单次请求超时保护 (毫秒)"
        description="若上游模型超过该时限仍未完成响应，将自动中断请求并停止本轮后续调用（默认 60000 ms）。"
      >
        <input
          type="number"
          min={2000}
          step={5000}
          value={group.requestTimeoutMs ?? 60000}
          onChange={(e) => update({ requestTimeoutMs: Math.max(2000, Number(e.target.value) || 60000) })}
          className={cn(inputClass, 'h-8 w-28 py-1 text-right font-mono')}
        />
      </SettingRow>
      <div className="mt-4 rounded-xl border border-line bg-sidebar px-4 py-3 text-[13px] leading-relaxed text-muted">
        <strong>群聊互读机制说明：</strong>群内每位 AI 都能看到完整对话历史。它自己之前的发言会作为{' '}
        <span className="font-mono">assistant</span> 历史，而您和另一位 AI 的发言会自动带有发言者前缀（如{' '}
        <span className="font-mono">[User]: …</span> 或 <span className="font-mono">[豆包]: …</span>
        ），从而实现真正的跨模型上下文互读。
      </div>
    </div>
  )
}

function DefaultModelButton() {
  const defaultModel = useStore((s) => s.settings.defaultModel)
  const providers = useStore((s) => s.providers)
  const updateSettings = useStore((s) => s.updateSettings)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const provider = providers.find((p) => p.id === defaultModel?.providerId)
  return (
    <>
      <Button onClick={(e) => setAnchor(e.currentTarget)}>
        <span className="max-w-48 truncate">{defaultModel ? modelLabel(provider, defaultModel.modelId) : '自动选择'}</span>
        <ChevronDown className="size-3.5" />
      </Button>
      <ModelPicker
        anchor={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        selected={defaultModel}
        align="end"
        onSelect={(ref) => updateSettings({ defaultModel: ref })}
      />
    </>
  )
}

export function GeneralTab() {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  return (
    <div className="p-6">
      <SettingRow title="外观主题">
        <Segmented<Theme>
          value={settings.theme}
          onChange={(theme) => update({ theme })}
          options={[
            { value: 'system', label: '跟随系统' },
            { value: 'light', label: '浅色' },
            { value: 'dark', label: '深色' },
          ]}
        />
      </SettingRow>
      <SettingRow title="按 Enter 键直接发送" description="关闭后，按 Enter 换行，按 Ctrl+Enter 发送。">
        <Switch label="按 Enter 发送" checked={settings.sendOnEnter} onChange={(v) => update({ sendOnEnter: v })} />
      </SettingRow>
      <SettingRow title="显示回复性能指标" description="在每条 AI 回复下方显示首字延迟、总耗时、Token 数与生成速度。">
        <Switch label="显示回复性能指标" checked={settings.showMetrics} onChange={(v) => update({ showMetrics: v })} />
      </SettingRow>
      <SettingRow title="默认单聊模型" description="新建单模型对话时默认使用的模型。">
        <DefaultModelButton />
      </SettingRow>
      <SettingRow title="采样温度 (Temperature)" description="保持「服务商默认」可兼容所有推理模型与普通对话模型。">
        <div className="flex items-center gap-3">
          {settings.temperature != null && (
            <>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={settings.temperature}
                onChange={(e) => update({ temperature: Number(e.target.value) })}
                className="w-28 accent-[var(--accent)]"
              />
              <span className="w-8 text-right font-mono text-sm">{settings.temperature.toFixed(1)}</span>
            </>
          )}
          <Button size="sm" onClick={() => update({ temperature: settings.temperature == null ? 0.7 : null })}>
            {settings.temperature == null ? '服务商默认' : '重置为默认'}
          </Button>
        </div>
      </SettingRow>
      <SettingRow title="最大输出 Token 数" description="单次回复的最大 Token 上限。">
        <input
          type="number"
          min={256}
          step={1024}
          value={settings.maxOutputTokens}
          onChange={(e) => update({ maxOutputTokens: Math.max(256, Number(e.target.value) || 256) })}
          className={cn(inputClass, 'h-8 w-28 py-1 text-right font-mono')}
        />
      </SettingRow>
      <div className="pt-4">
        <div className="text-sm font-medium">全局默认系统指令</div>
        <p className="mb-2 mt-0.5 text-[13px] text-muted">为所有未单独设置指令的会话提供默认系统提示词。</p>
        <textarea
          value={settings.defaultSystemPrompt}
          onChange={(e) => update({ defaultSystemPrompt: e.target.value })}
          placeholder="例如：请用清晰简明、富有建设性的中文回答。"
          className={cn(inputClass, 'min-h-24 resize-y')}
        />
      </div>
    </div>
  )
}

interface ImportFile {
  app?: string
  sessions?: Session[]
  providers?: ProviderConfig[]
}

export function DataTab() {
  const importSessions = useStore((s) => s.importSessions)
  const deleteAllSessions = useStore((s) => s.deleteAllSessions)
  const resetSettings = useStore((s) => s.resetSettings)
  const count = useStore((s) => Object.values(s.sessions).filter((x) => x.messages.length > 0).length)
  const fileInput = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)

  return (
    <div className="p-6">
      <p className="mb-2 text-sm text-muted">
        安全声明：聊天记录保存在本地浏览器 IndexedDB 中，且经过自动密钥脱敏守卫过滤；API Key 仅保存在本机运行内存中，导出 JSON 时绝不包含任何 API Key。
      </p>
      <SettingRow title="导出聊天记录与配置" description={`将当前 ${count} 个非空会话及模型设置导出为脱敏 JSON 备份文件。`}>
        <Button onClick={() => downloadJson(`parallax-chats-${new Date().toISOString().slice(0, 10)}.json`, exportSnapshot())}>
          <Download className="size-4" /> 导出 JSON
        </Button>
      </SettingRow>
      <SettingRow title="导入恢复聊天记录" description="从导出的 JSON 备份文件中恢复会话记录（保留现有会话）。">
        <>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try {
                const data = JSON.parse(await file.text()) as ImportFile
                if (data.app !== 'parallax' || !Array.isArray(data.sessions)) throw new Error('文件格式无效，不是合法的 Parallax 备份文件。')
                const added = importSessions(data.sessions, data.providers)
                setMessage(`已成功导入并恢复 ${added} 个会话。`)
              } catch (err) {
                setMessage(`导入失败：${err instanceof Error ? err.message : String(err)}`)
              }
            }}
          />
          <Button onClick={() => fileInput.current?.click()}>
            <Upload className="size-4" /> 导入 JSON
          </Button>
        </>
      </SettingRow>
      {message && <p className="py-2 text-sm text-accent">{message}</p>}
      <SettingRow title="清空全部聊天记录" description="删除所有历史对话，保留已配置的服务商与内存密钥。">
        <Button
          variant="danger"
          onClick={() => {
            deleteAllSessions()
            setMessage('已清空全部聊天记录。')
          }}
        >
          清空所有会话
        </Button>
      </SettingRow>
      <SettingRow title="恢复默认设置" description="将群聊轮数、功能开关与通用设置恢复为初始默认值。">
        <Button
          variant="danger"
          onClick={() => {
            resetSettings()
            setMessage('已恢复默认设置。')
          }}
        >
          重置设置
        </Button>
      </SettingRow>
    </div>
  )
}

function LinkButton({ href, children }: { href: string; children: string }) {
  return (
    <Button onClick={() => openExternal(href)}>
      {children} <ExternalLink className="size-3.5" />
    </Button>
  )
}

export function AboutTab() {
  return (
    <div className="space-y-5 p-6" data-testid="about-tab-content">
      <div className="flex items-center gap-4">
        <Logo className="size-14" />
        <div>
          <div className="text-xl font-semibold">双 AI 群聊 (V0.3)</div>
          <div className="text-sm text-muted">
            基于开源项目 Houchen181/parallax (MIT License, Commit eae0d3a) 深度定制 · 非 Parallax 官方发行版本 ·{' '}
            {runtime === 'desktop' ? `桌面端 (Electron ${bridge?.versions.electron})` : runtime === 'local' ? '本地安全回环服务模式 (127.0.0.1)' : 'Web 模式'}
          </div>
        </div>
      </div>
      <div className="max-w-2xl space-y-2.5 text-sm leading-relaxed text-muted">
        <p>
          <strong>核心定位：</strong>面向中国大陆普通用户的微信群式双 AI 聊天桌面/本地应用，支持 <strong>DeepSeek 2026 官方最新模型</strong>（
          <span className="font-mono">deepseek-flash</span> / <span className="font-mono">deepseek-v4-pro</span>）与{' '}
          <strong>火山方舟（豆包）官方双模式</strong>（基础模型 <span className="font-mono">doubao-seed-2-1-lite-260915</span> /{' '}
          <span className="font-mono">doubao-seed-2-1-pro-260915</span> 及助手应用 <span className="font-mono">/api/v3/bots/chat/completions</span>
          ）在同一个群聊室中默认自动一唱一和交流、自由定制人格与相处方式、并支持随时插话打断。
        </p>
        <div className="rounded-xl border border-line bg-sidebar p-3.5 text-xs leading-relaxed text-muted" data-testid="brand-attribution-notice">
          <strong className="text-fg">服务识别图标与品牌归属声明：</strong>
          <p className="mt-1">
            本应用内置的<strong>蓝色鲸鱼（DeepSeek 识别形象）</strong>与<strong>豆包形象（火山方舟·豆包识别形象）</strong>均为本地静态内联矢量图标（零外链请求），仅用于帮助用户在双 AI 群聊中直观区分不同大模型服务的发言身份。DeepSeek、豆包（Doubao）、火山方舟（Volcengine Ark）及相关名称、商标与品牌标识均归各自原权利人所有；本软件为基于 MIT 开源协议的独立社区工具，<strong>非上述品牌官方合作出品或官方客户端</strong>。界面显著标注「模拟体验 · 非真实 API」与真实 API 连接状态，绝不混淆。
          </p>
        </div>
        <p>
          <strong>安全与隐私架构声明：</strong>
        </p>
        <ul className="list-disc space-y-1 pl-5 text-xs">
          <li>本地服务严格绑定 <span className="font-mono">127.0.0.1</span> 回环地址，具备单次启动随机 Token、Origin 与 Host 头防重绑定校验；普通控制接口严格限制 64KB 请求体，长对话代理接口（<span className="font-mono">/api/proxy</span>）限制 1MB 请求体。</li>
          <li>API Key 严格采用<strong>进程安全内存模式（Memory-only）</strong>，绝不明文或 Base64 落盘。</li>
          <li>严格实施<strong>官方主机白名单（Hostname Allowlist）</strong>：DeepSeek 密钥仅可发往 <span className="font-mono">https://api.deepseek.com</span>，火山方舟密钥仅可发往 <span className="font-mono">https://ark.cn-beijing.volces.com</span>。</li>
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton href={REPO_URL}>致谢上游开源仓库 (Houchen181/parallax · MIT License)</LinkButton>
      </div>
    </div>
  )
}
