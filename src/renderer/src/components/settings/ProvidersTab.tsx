import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { expectedOfficialHost, removeKey, saveKey } from '../../lib/keys'
import { hasBackend, openExternal } from '../../lib/platform'
import { adapterFor } from '../../lib/providers'
import { isVolcengineArkProvider, testProviderConnection } from '../../lib/providers/openai'
import { DEMO_PROVIDER_ID, availablePresets, presetFor, providerIdentityBadge } from '../../lib/providers/presets'
import type { MaxTokensParam, ProviderConfig } from '../../lib/types'
import { providerReady, useStore } from '../../store'
import { Button, MenuItem, Popover, SettingRow, Switch, cn, inputClass } from '../ui'
import { ModelList, StatusLine, type Status } from './ProviderParts'

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function ProviderEditor({ provider }: { provider: ProviderConfig }) {
  const savedKeys = useStore((s) => s.savedKeys)
  const settings = useStore((s) => s.settings)
  const chatgptAccounts = useStore((s) => s.chatgptAccounts)
  const updateProvider = useStore((s) => s.updateProvider)
  const removeProvider = useStore((s) => s.removeProvider)
  const refreshKeys = useStore((s) => s.refreshKeys)
  const setProviderModels = useStore((s) => s.setProviderModels)
  const updateFeatures = useStore((s) => s.updateFeatures)
  const preset = presetFor(provider)
  const hasKey = provider.id in savedKeys
  const lockedOrigin = savedKeys[provider.id]
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl)
  const [keyDraft, setKeyDraft] = useState('')
  const [busy, setBusy] = useState<'key' | 'models' | 'probe' | null>(null)
  const [status, setStatus] = useState<Status>(null)

  useEffect(() => {
    setBaseUrl(provider.baseUrl)
    setKeyDraft('')
    setStatus(null)
  }, [provider.id, provider.baseUrl])

  if (provider.kind === 'demo') {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="text-lg font-semibold">{provider.name}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            内置「DeepSeek · 模拟体验」与「豆包 · 模拟体验」两个中文日常群友角色，无需配置任何 API Key 即可体验「✨ 让他们聊起来」6 条自动互聊、中途插话打断与自定义头像。
          </p>
        </div>
        <SettingRow title="启用本地模拟角色" description="配置好真实 DeepSeek 与火山方舟 API Key 后，可随时在此关闭模拟角色。">
          <Switch label="启用本地模拟角色" checked={settings.features.demoProvider} onChange={(v) => updateFeatures({ demoProvider: v })} />
        </SettingRow>
      </div>
    )
  }

  const isArk = isVolcengineArkProvider(provider)
  const isArkBot = provider.id.startsWith('doubao-bot') || provider.baseUrl.includes('/api/v3/bots')
  const allowlistHost = expectedOfficialHost(provider.id)

  const fetchModels = async (target: ProviderConfig = provider) => {
    setBusy('models')
    setStatus({ kind: 'info', text: '正在向官方接口拉取模型列表…' })
    try {
      const models = await adapterFor(target.kind).listModels(target)
      setProviderModels(target.id, models)
      setStatus({ kind: 'ok', text: `获取成功：共发现 ${models.length} 个可用模型。` })
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }

  const probeConnection = async (target: ProviderConfig = provider) => {
    setBusy('probe')
    setStatus({ kind: 'info', text: '正在发送低额度极简探针验证 API Key 与模型接入点…' })
    try {
      const res = await testProviderConnection(target)
      setStatus({ kind: 'ok', text: res.statusText })
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }

  const commitBaseUrl = () => {
    const clean = baseUrl.trim().replace(/\/+$/, '')
    if (clean === provider.baseUrl) return
    if (clean && !originOf(clean)) {
      setStatus({ kind: 'error', text: '输入的接口地址 (Base URL) 格式无效。' })
      return
    }
    updateProvider(provider.id, { baseUrl: clean })
  }

  const storeKey = async () => {
    const key = keyDraft.trim()
    if (!key) return
    const url = baseUrl.trim().replace(/\/+$/, '')
    if (!originOf(url)) {
      setStatus({ kind: 'error', text: '保存 API Key 前请先设置合法的接口地址 (Base URL)。' })
      return
    }
    setBusy('key')
    try {
      if (url !== provider.baseUrl) updateProvider(provider.id, { baseUrl: url })
      await saveKey(provider.id, key, url)
      await refreshKeys()
      setKeyDraft('')
      setBusy(null)
      if (isArk) {
        setStatus({
          kind: 'ok',
          text: 'API Key 已保存在进程安全内存中（零落盘）。请确认下方模型或推理接入点 ID（如 doubao-seed-* / ep-* / bot-*），然后点击「测试连接」验证。',
        })
      } else {
        await fetchModels({ ...provider, baseUrl: url })
      }
    } catch (err) {
      setBusy(null)
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const forgetKey = async () => {
    await removeKey(provider.id)
    await refreshKeys()
    setStatus({ kind: 'info', text: '已从运行内存中销毁该 API Key。' })
  }

  const currentOrigin = originOf(provider.baseUrl)
  const keyLockedElsewhere = hasBackend && hasKey && lockedOrigin && currentOrigin && lockedOrigin !== currentOrigin
  const identityBadge = providerIdentityBadge(provider)

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold">{provider.name}</h3>
            <span className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">{identityBadge}</span>
          </div>
          <p className="mt-1 text-sm text-muted">{preset?.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap pt-1">
          <span className="text-sm text-muted">启用</span>
          <Switch label="启用该服务商" checked={provider.enabled} onChange={(v) => updateProvider(provider.id, { enabled: v })} />
        </div>
      </div>

      {isArk && (
        <div className="rounded-xl border border-line bg-sidebar px-3.5 py-2.5 text-xs leading-relaxed text-muted">
          <div className="font-semibold text-fg">
            {isArkBot
              ? '当前接入模式：火山方舟·豆包助手应用 API（Bots 接口 /api/v3/bots/chat/completions）'
              : '当前接入模式：火山方舟·豆包基础模型 API（非豆包商业版 App，直连 /api/v3/chat/completions）'}
          </div>
          <div className="mt-1">
            {isArkBot
              ? '说明：请在下方模型列表中添加您在火山方舟控制台创建的智能体 ID（格式为 bot-xxxxxxxx）。'
              : '说明：可直接选用预置的 doubao-seed-2-1-lite-260915 / doubao-seed-2-1-pro-260915，或在下方手动添加您的推理接入点 ID（格式为 ep-xxxxxxxx）。'}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium">官方接口地址 (Base URL)</div>
          {allowlistHost && (
            <span className="inline-flex items-center gap-1 text-xs text-ok">
              <ShieldCheck className="size-3.5" /> 已锁定官方主机白名单: https://{allowlistHost}
            </span>
          )}
        </div>
        <input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          onBlur={commitBaseUrl}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="https://api.deepseek.com/v1"
          className={cn(inputClass, 'font-mono text-[13px]')}
        />
        {keyLockedElsewhere && (
          <p className="text-xs text-warn">
            当前内存中的密钥已绑定至 {lockedOrigin}。修改地址后请重新保存密钥。
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-medium">
            API Key 密钥{' '}
            <span className="font-normal text-subtle">
              （安全内存模式：仅驻留当前运行内存，关闭服务即销毁）
            </span>
          </div>
          {preset?.keyUrl && (
            <button
              type="button"
              onClick={() => openExternal(preset.keyUrl!)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-accent hover:underline"
            >
              前往官方控制台获取 Key <ExternalLink className="size-3" />
            </button>
          )}
        </div>
        {provider.requiresKey &&
          (hasKey ? (
            <div className="flex items-center gap-2 rounded-lg border border-line bg-sidebar px-3 py-2 text-sm">
              <KeyRound className="size-4 text-ok" />
              <span className="flex-1 text-muted">
                已配置（保存在安全内存中，已锁定至 {lockedOrigin || provider.baseUrl}，磁盘零残留）
              </span>
              <Button size="sm" variant="ghost" onClick={() => void forgetKey()}>
                清除密钥
              </Button>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-subtle">
              当前状态：未配置 API Key
            </div>
          ))}
        {provider.requiresKey && (
          <div className="flex gap-2">
            <input
              type="password"
              data-testid="provider-api-key-input"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void storeKey()}
              placeholder={hasKey ? '输入新 API Key 以替换当前内存中的密钥' : '粘贴您的官方 API Key（仅保存在内存中）'}
              autoComplete="off"
              spellCheck={false}
              className={cn(inputClass, 'font-mono text-[13px]')}
            />
            <Button
              variant="primary"
              data-testid="provider-save-key-btn"
              onClick={() => void storeKey()}
              disabled={!keyDraft.trim() || busy !== null}
            >
              {busy === 'key' && <LoaderCircle className="size-4 animate-spin" />}
              保存至内存
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">可用模型与接入点列表</div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => void probeConnection()}
              disabled={busy !== null || !providerReady({ savedKeys, settings, chatgptAccounts }, provider)}
              title="发送极简请求验证 API Key 鉴权状态、余额与模型接入点连通性"
            >
              {busy === 'probe' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />}
              测试连接
            </Button>
            {!isArkBot && (
              <Button
                size="sm"
                onClick={() => void fetchModels()}
                disabled={busy !== null || !providerReady({ savedKeys, settings, chatgptAccounts }, provider)}
                title="从官方 /models 接口同步模型列表"
              >
                {busy === 'models' ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                同步模型列表
              </Button>
            )}
          </div>
        </div>
        <StatusLine status={status} />
        <ModelList provider={provider} />
      </div>

      {provider.kind === 'openai' && (
        <div>
          <div className="text-sm font-medium">高级兼容性参数</div>
          <SettingRow
            title="输出 Token 上限字段"
            description="控制在请求体中发送哪个输出长度限制字段，默认不强制附带以兼容各代推理模型。"
          >
            <select
              value={provider.maxTokensParam ?? 'none'}
              onChange={(e) => updateProvider(provider.id, { maxTokensParam: e.target.value as MaxTokensParam })}
              className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
            >
              <option value="none">不附带 (默认)</option>
              <option value="max_tokens">max_tokens</option>
              <option value="max_completion_tokens">max_completion_tokens</option>
            </select>
          </SettingRow>
          <SettingRow
            title="请求流式 Token 用量统计"
            description="在流式响应末尾请求返回精确的输入/输出 Token 统计 (stream_options)。"
          >
            <Switch label="请求 Token 用量" checked={!!provider.includeUsage} onChange={(v) => updateProvider(provider.id, { includeUsage: v })} />
          </SettingRow>
        </div>
      )}

      {!['deepseek', 'doubao-seed', 'doubao-bot'].includes(provider.id) && (
        <div className="flex justify-end border-t border-line pt-4">
          <Button variant="danger" onClick={() => removeProvider(provider.id)}>
            <Trash2 className="size-4" /> 移除该服务商
          </Button>
        </div>
      )}
    </div>
  )
}

export function ProvidersTab() {
  const providers = useStore((s) => s.providers)
  const savedKeys = useStore((s) => s.savedKeys)
  const settings = useStore((s) => s.settings)
  const chatgptAccounts = useStore((s) => s.chatgptAccounts)
  const addProvider = useStore((s) => s.addProvider)
  const focusedPane = useStore((s) => s.focusedPane)
  const panes = useStore((s) => s.panes)
  const switchSessionToRealModels = useStore((s) => s.switchSessionToRealModels)
  const closeSettings = useStore((s) => s.closeSettings)
  const requested = useStore((s) => s.settingsProviderId)
  const [selectedId, setSelectedId] = useState<string | null>(requested)
  const [switchBanner, setSwitchBanner] = useState<string | null>(null)
  useEffect(() => {
    if (requested) setSelectedId(requested)
  }, [requested])
  const [adding, setAdding] = useState<HTMLElement | null>(null)

  const selected = useMemo(
    () => providers.find((p) => p.id === selectedId) ?? providers.find((p) => p.kind !== 'demo') ?? providers[0],
    [providers, selectedId],
  )

  const activeSessionId = focusedPane ?? panes[0]
  const deepseekReady = 'deepseek' in savedKeys
  const doubaoReady = 'doubao-seed' in savedKeys || 'doubao-bot' in savedKeys

  return (
    <div className="flex h-full min-h-0 flex-col sm:flex-row">
      <div className="flex w-full shrink-0 flex-col border-b border-line sm:w-64 sm:border-b-0 sm:border-r">
        <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {providers.map((provider) => {
            const ready = providerReady({ savedKeys, settings, chatgptAccounts }, provider)
            return (
              <button
                key={provider.id}
                type="button"
                data-testid={`provider-item-${provider.id}`}
                onClick={() => setSelectedId(provider.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm',
                  selected?.id === provider.id ? 'bg-hover font-medium' : 'hover:bg-hover',
                )}
              >
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    !provider.enabled || (provider.id === DEMO_PROVIDER_ID && !settings.features.demoProvider)
                      ? 'bg-line'
                      : ready
                        ? 'bg-ok'
                        : 'bg-warn',
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{provider.name}</span>
              </button>
            )
          })}
        </div>
        <div className="border-t border-line p-2">
          <Button className="w-full" onClick={(e) => setAdding(e.currentTarget)}>
            <Plus className="size-4" /> 添加官方服务商席位
          </Button>
          <Popover anchor={adding} open={!!adding} onClose={() => setAdding(null)} className="max-h-96 w-80 overflow-y-auto">
            {availablePresets().map((preset) => (
              <MenuItem
                key={preset.id}
                onClick={() => {
                  setSelectedId(addProvider(preset.id))
                  setAdding(null)
                }}
              >
                <span className="block">
                  <span className="block font-medium">{preset.name}</span>
                  <span className="block text-xs text-subtle">{preset.description}</span>
                </span>
              </MenuItem>
            ))}
          </Popover>
        </div>
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
        {/* 3-Step Real API Low-Quota Joint Debugging Guide & One-Click Switch */}
        <div className="mb-4 rounded-2xl border border-accent/30 bg-accent-soft/40 p-4 text-xs leading-relaxed">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-fg">
              ⚡ 真实模型低额度联调三步曲（群聊单次触发上限 6 条 · 单条限 400 tokens 极省额度）
            </div>
            {activeSessionId && (
              <Button
                size="sm"
                variant="primary"
                data-testid="switch-to-real-models-btn"
                onClick={() => {
                  switchSessionToRealModels(activeSessionId)
                  setSwitchBanner('已将当前群聊席位切换为真实 DeepSeek-V4.1-Flash + 豆包 Seed 2.1 Lite（并保留您的自定义头像与昵称）！')
                  setTimeout(() => {
                    closeSettings()
                  }, 900)
                }}
              >
                <Sparkles className="size-3.5" /> 一键切换当前群聊为真实 DeepSeek + 豆包
              </Button>
            )}
          </div>
          <ol className="mt-2 grid grid-cols-1 gap-2 text-muted sm:grid-cols-3">
            <li className="rounded-xl border border-line bg-surface/80 px-3 py-2">
              <strong className="text-fg">1. 配 DeepSeek：</strong>填官方 Key 并点「测试连接」{' '}
              <span className={cn('font-semibold', deepseekReady ? 'text-ok' : 'text-warn')}>
                {deepseekReady ? '（已就绪）' : '（待填入）'}
              </span>
            </li>
            <li className="rounded-xl border border-line bg-surface/80 px-3 py-2">
              <strong className="text-fg">2. 配火山方舟豆包：</strong>填 Key + 确认模型或 <span className="font-mono">ep-xxxx</span>{' '}
              <span className={cn('font-semibold', doubaoReady ? 'text-ok' : 'text-warn')}>
                {doubaoReady ? '（已就绪）' : '（待填入）'}
              </span>
            </li>
            <li className="rounded-xl border border-line bg-surface/80 px-3 py-2">
              <strong className="text-fg">3. 一键切换开聊：</strong>点击右上角按钮即可切到真实双 AI 群聊并保留头像！
            </li>
          </ol>
          {switchBanner && <div className="mt-2 rounded-lg bg-ok/15 px-3 py-1.5 font-medium text-ok">{switchBanner}</div>}
        </div>

        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-line bg-sidebar px-4 py-3 text-[13px] leading-relaxed text-muted">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
          <div>
            <span className="font-semibold text-fg">安全内存模式已开启：</span>
            API Key 仅保存在本机运行内存中，关闭服务后自动销毁，绝不写入磁盘文件（不生成 api-keys.json）或聊天记录；且所有出站请求均受官方主机白名单（
            <span className="font-mono">api.deepseek.com</span> / <span className="font-mono">ark.cn-beijing.volces.com</span>
            ）强制保护。
          </div>
        </div>
        {selected ? <ProviderEditor key={selected.id} provider={selected} /> : <p className="text-sm text-muted">暂无服务商。</p>}
      </div>
    </div>
  )
}
