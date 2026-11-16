import type { ModelInfo, ProviderConfig, ProviderKind } from '../types'

export interface ProviderPreset {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  requiresKey: boolean
  description: string
  keyUrl?: string
  /** Direct browser fetch (no local proxy): 'yes' sends CORS headers, 'no' cannot work, 'unknown' depends on the server. */
  browserSupport: 'yes' | 'no' | 'unknown'
  defaults?: Partial<ProviderConfig>
  models?: ModelInfo[]
  /** Added on first run in V0.1 UI. */
  builtIn?: boolean
  /** Focused V0.1 provider offered in the main UI. */
  v01Core?: boolean
  /** Authentic model identity label shown in UI and message headers. */
  identityBadge?: string
}

export const DEMO_PROVIDER_ID = 'demo'

const DEEPSEEK_2026_MODELS: ModelInfo[] = [
  { id: 'deepseek-flash', label: 'DeepSeek-V4.1-Flash (快速主力)' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek-V4-Pro-0813 (深度旗舰)' },
]

const DOUBAO_SEED_MODELS: ModelInfo[] = [
  { id: 'doubao-seed-2-1-lite-260915', label: '豆包 Seed 2.1 Lite (日常主力)' },
  { id: 'doubao-seed-2-1-pro-260915', label: '豆包 Seed 2.1 Pro (深度旗舰)' },
  { id: 'doubao-seed-1-6-250615', label: '豆包 Seed 1.6 (兼容模型)' },
]

const DOUBAO_BOT_MODELS: ModelInfo[] = [
  { id: 'bot-20260101000000-demo', label: '火山方舟智能体示例 (请替换为您的 bot-xxxx ID)', custom: true },
]

const CLAUDE_MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', maxOutput: 128000, adaptiveThinking: true, effort: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', maxOutput: 128000, adaptiveThinking: true, effort: true },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', maxOutput: 64000, adaptiveThinking: false, effort: false },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', maxOutput: 128000, adaptiveThinking: true, effort: true },
]

export const PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek (官方开放平台)',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresKey: true,
    description: 'DeepSeek 官方 API（直连 https://api.deepseek.com/v1/chat/completions，支持 2026 最新 V4.1-Flash 与 V4-Pro）',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    browserSupport: 'yes',
    defaults: { includeUsage: true, maxTokensParam: 'max_tokens' },
    models: DEEPSEEK_2026_MODELS,
    builtIn: true,
    v01Core: true,
    identityBadge: 'DeepSeek',
  },
  {
    id: 'doubao-seed',
    name: '豆包 (火山方舟·基础模型 API)',
    kind: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    requiresKey: true,
    description: '火山方舟·豆包基础模型 API（非豆包商业版 App，直连 /api/v3/chat/completions，支持 doubao-seed-2-1-* 及推理接入点 ep-*）',
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    browserSupport: 'no',
    defaults: { includeUsage: true, maxTokensParam: 'max_tokens' },
    models: DOUBAO_SEED_MODELS,
    builtIn: true,
    v01Core: true,
    identityBadge: '火山方舟·豆包',
  },
  {
    id: 'doubao-bot',
    name: '豆包助手 (火山方舟·Bots 应用 API)',
    kind: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/bots',
    requiresKey: true,
    description: '火山方舟·豆包助手应用 API（Bots 接口，直连 /api/v3/bots/chat/completions，支持火山方舟智能体应用 bot-*）',
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/assistant',
    browserSupport: 'no',
    defaults: { includeUsage: false, maxTokensParam: 'max_tokens' },
    models: DOUBAO_BOT_MODELS,
    builtIn: true,
    v01Core: true,
    identityBadge: '火山方舟·豆包',
  },
  // Legacy / MCP-compatible presets (not shown in V0.1 default UI):
  {
    id: 'anthropic',
    name: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    requiresKey: true,
    description: 'Claude models through the Anthropic API.',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    browserSupport: 'yes',
    defaults: { thinking: true, effort: '', refusalFallback: true },
    models: CLAUDE_MODELS,
    builtIn: false,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    description: 'GPT and o-series models through the OpenAI API.',
    keyUrl: 'https://platform.openai.com/api-keys',
    browserSupport: 'yes',
    defaults: {
      includeUsage: true,
      maxTokensParam: 'none',
      modelFilter: '^(?!.*(audio|realtime|transcribe|tts|image|embedding|moderation|search|instruct|codex))(gpt-|o\\d|chatgpt-)',
    },
    builtIn: false,
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT plan',
    kind: 'chatgpt',
    baseUrl: 'https://api.openai.com/v1',
    requiresKey: false,
    description: 'Use your ChatGPT Plus or Pro plan instead of an API key (desktop app or local web version).',
    browserSupport: 'no',
    defaults: { thinking: true },
    builtIn: false,
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    requiresKey: true,
    description: "Gemini models through Google's OpenAI-compatible endpoint.",
    keyUrl: 'https://aistudio.google.com/apikey',
    browserSupport: 'unknown',
    defaults: { includeUsage: true, maxTokensParam: 'none', modelFilter: '^(?!.*(embedding|tts|image|aqa|imagen|veo))gemini' },
    builtIn: false,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresKey: true,
    description: 'Hundreds of models from many labs with a single key.',
    keyUrl: 'https://openrouter.ai/keys',
    browserSupport: 'yes',
    defaults: { includeUsage: true, maxTokensParam: 'none' },
  },
  {
    id: 'groq',
    name: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresKey: true,
    description: 'Very fast inference for open-weight models.',
    keyUrl: 'https://console.groq.com/keys',
    browserSupport: 'unknown',
    defaults: { includeUsage: true, maxTokensParam: 'none' },
  },
  {
    id: 'mistral',
    name: 'Mistral',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresKey: true,
    description: 'Mistral and Codestral models.',
    keyUrl: 'https://console.mistral.ai/api-keys',
    browserSupport: 'unknown',
    defaults: { includeUsage: false, maxTokensParam: 'none' },
  },
  {
    id: 'xai',
    name: 'xAI',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    requiresKey: true,
    description: 'Grok models.',
    keyUrl: 'https://console.x.ai',
    browserSupport: 'unknown',
    defaults: { includeUsage: true, maxTokensParam: 'none' },
  },
  {
    id: 'together',
    name: 'Together AI',
    kind: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    requiresKey: true,
    description: 'Open-weight models hosted by Together.',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    browserSupport: 'unknown',
    defaults: { includeUsage: false, maxTokensParam: 'none' },
  },
  {
    id: 'ollama',
    name: 'Ollama (local)',
    kind: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    requiresKey: false,
    description: 'Models running on this computer with Ollama.',
    browserSupport: 'no',
    defaults: { includeUsage: false, maxTokensParam: 'none' },
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (local)',
    kind: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    requiresKey: false,
    description: "Models served by LM Studio's local server.",
    browserSupport: 'no',
    defaults: { includeUsage: false, maxTokensParam: 'none' },
  },
  {
    id: 'custom-openai',
    name: 'Custom (OpenAI-compatible)',
    kind: 'openai',
    baseUrl: '',
    requiresKey: true,
    description: 'Any server that speaks the OpenAI chat completions API.',
    browserSupport: 'unknown',
    defaults: { includeUsage: false, maxTokensParam: 'none' },
  },
  {
    id: 'custom-anthropic',
    name: 'Custom (Anthropic-compatible)',
    kind: 'anthropic',
    baseUrl: '',
    requiresKey: true,
    description: 'A proxy or gateway that speaks the Anthropic Messages API.',
    browserSupport: 'unknown',
    defaults: { thinking: true, effort: '', refusalFallback: false },
  },
]

export const DEMO_MODELS: ModelInfo[] = [
  { id: 'demo-concise', label: 'DeepSeek · 模拟体验' },
  { id: 'demo-thorough', label: '豆包 · 模拟体验' },
  { id: 'demo-skeptic', label: '审视者 · 模拟体验', hidden: true },
]

export function demoProvider(): ProviderConfig {
  return {
    id: DEMO_PROVIDER_ID,
    name: '本地模拟体验 (无需 API Key)',
    kind: 'demo',
    baseUrl: '',
    enabled: true,
    requiresKey: false,
    models: DEMO_MODELS,
    presetId: 'demo',
  }
}

export function providerFromPreset(preset: ProviderPreset, id: string): ProviderConfig {
  return {
    id,
    name: preset.name,
    kind: preset.kind,
    baseUrl: preset.baseUrl,
    enabled: true,
    requiresKey: preset.requiresKey,
    models: preset.models ? preset.models.map((m) => ({ ...m })) : [],
    presetId: preset.id,
    ...preset.defaults,
  }
}

/** Presets offered in Settings for V0.1: DeepSeek and Volcengine Ark (Doubao) dual-mode. */
export function availablePresets(): ProviderPreset[] {
  return PRESETS.filter((p) => p.v01Core)
}

export function defaultProviders(): ProviderConfig[] {
  return availablePresets()
    .filter((p) => p.builtIn)
    .map((p) => providerFromPreset(p, p.id))
}

export function presetFor(provider: ProviderConfig): ProviderPreset | undefined {
  return PRESETS.find((p) => p.id === provider.presetId || p.id === provider.id)
}

export function providerIdentityBadge(provider: ProviderConfig | undefined): string {
  if (!provider) return '未知模型服务'
  if (provider.kind === 'demo' || provider.id === DEMO_PROVIDER_ID) return '模拟体验 · 非真实 API'
  const preset = presetFor(provider)
  if (preset?.identityBadge) return preset.identityBadge
  if (provider.id.startsWith('doubao') || provider.baseUrl.includes('ark.cn-beijing.volces.com')) {
    return '火山方舟·豆包'
  }
  if (provider.id.startsWith('deepseek') || provider.baseUrl.includes('api.deepseek.com')) {
    return 'DeepSeek'
  }
  return provider.name
}

/** Colors that make each provider recognizable in mixed views. */
const PROVIDER_COLORS: Record<string, string> = {
  deepseek: '#4d6bfe',
  'doubao-seed': '#0ea5e9',
  'doubao-bot': '#8b5cf6',
  anthropic: '#d97757',
  openai: '#10a37f',
  chatgpt: '#0d9488',
  gemini: '#4285f4',
  openrouter: '#7c5cff',
  groq: '#f55036',
  mistral: '#fa520f',
  xai: '#9ca3af',
  together: '#0f6fff',
  ollama: '#a3a3a3',
  lmstudio: '#6366f1',
}

const DEMO_COLORS: Record<string, string> = {
  'demo-concise': '#4d6bfe',
  'demo-thorough': '#0ea5e9',
  'demo-skeptic': '#f59e0b',
}

export const PALETTE = ['#4d6bfe', '#0ea5e9', '#8b5cf6', '#10a37f', '#f59e0b', '#ec4899', '#14b8a6', '#ef4444', '#6366f1']

export function colorFor(provider: ProviderConfig | undefined, modelId: string, taken: string[] = []): string {
  const preferred = DEMO_COLORS[modelId] ?? (provider?.presetId ? PROVIDER_COLORS[provider.presetId] : undefined)
  if (preferred && !taken.includes(preferred)) return preferred
  return PALETTE.find((c) => !taken.includes(c)) ?? preferred ?? PALETTE[taken.length % PALETTE.length]
}
