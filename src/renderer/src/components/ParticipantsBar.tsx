import { useRef, useState } from 'react'
import {
  Camera,
  Plus,
  Replace,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { processAvatarFile } from '../lib/avatar'
import { handleFor } from '../lib/prompt'
import { providerIdentityBadge } from '../lib/providers/presets'
import type { ParticipantVerbosity, Session } from '../lib/types'
import { defaultDisplayNameFor, useStore } from '../store'
import { ModelPicker } from './ModelPicker'
import { Button, Dialog, IconButton, ParticipantAvatar, Segmented, cn, inputClass } from './ui'

export const PERSONA_INSPIRATION_PRESETS: Array<{ label: string; tag: string; draft: string }> = [
  {
    label: '「嘴硬心软损友」',
    tag: '嘴硬心软损友',
    draft:
      '嘴硬心软、思维敏锐的十年老友。说话直来直去、带点冷幽默和善意互怼，最烦客套话和说教。我吐槽的时候会先帮我骂两句出气，然后再一针见血给出最靠谱的破局建议。',
  },
  {
    label: '「夸夸群群主」',
    tag: '夸夸群群主',
    draft:
      '热情洋溢、情绪价值拉满的头号捧场王！性格温暖治愈，总能敏锐捕捉到我话里的闪光点和小委屈。不管我说什么都会真诚站在我这边无条件肯定我，语气活泼亲切，让人瞬间心情变好。',
  },
  {
    label: '「人间清醒搭子」',
    tag: '人间清醒搭子',
    draft:
      '洞察力极强、通透不内耗的人间清醒搭子。说话干净利落、逻辑清晰，擅长帮我剥离情绪迷雾看到事情本质。聊天时像深夜小酒馆里的知己，温柔坚定但绝不灌廉价鸡汤。',
  },
  {
    label: '「脑洞段子手」',
    tag: '脑洞段子手',
    draft:
      '网感极佳、生活气息浓厚的脑洞段子手。说话全是神比喻和接地气的生活梗，最擅长把枯燥的话题聊出脱口秀的效果，喜欢冷不丁抛个神转折反问，让群里永远不冷场。',
  },
]

const FREEFORM_PLACEHOLDER = `自由写下你想要的感觉，无需按固定格式：
• TA 的人格设定（是谁、什么脾气）
• TA 的说话方式（口癖、语气、长短句偏好）
• 你希望 TA 如何与你相处（无条件捧场 / 理性互怼 / 温柔倾听）
• 其他补充要求（可选）`

export function ParticipantPersonaModal({
  session,
  activeParticipantId,
  onSelectParticipant,
  onClose,
}: {
  session: Session
  activeParticipantId: string
  onSelectParticipant: (id: string) => void
  onClose: () => void
}) {
  const update = useStore((s) => s.updateParticipant)
  const setAvatar = useStore((s) => s.setParticipantAvatar)
  const resetAvatar = useStore((s) => s.resetParticipantAvatar)
  const remove = useStore((s) => s.removeParticipant)
  const addParticipant = useStore((s) => s.addParticipant)
  const providers = useStore((s) => s.providers)

  const participant =
    session.participants.find((p) => p.id === activeParticipantId) ?? session.participants[0]

  const [picker, setPicker] = useState<HTMLElement | null>(null)
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [avatarStatus, setAvatarStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  if (!participant) return null
  const provider = providers.find((p) => p.id === participant.providerId)

  const currentPersona =
    participant.freeformPersona ??
    [participant.character, participant.style, participant.systemPrompt].filter(Boolean).join('；')

  const onAvatarFileSelected = async (file: File | undefined) => {
    if (!file) return
    try {
      const safeDataUrl = await processAvatarFile(file)
      setAvatar(session.id, participant.id, safeDataUrl)
      setAvatarStatus({ kind: 'ok', text: '已更新自定义头像（改昵称或刷新页面均不会丢失）' })
    } catch (err) {
      setAvatarStatus({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <Dialog open onClose={onClose} title="群友资料与自由人设" className="max-w-lg">
      <div className="space-y-4 overflow-y-auto p-5" data-testid="participant-persona-modal">
        {/* Member Switcher Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {session.participants.map((p) => {
            const active = p.id === participant.id
            return (
              <button
                key={p.id}
                type="button"
                data-testid={`persona-tab-${p.id}`}
                onClick={() => {
                  onSelectParticipant(p.id)
                  setAvatarStatus(null)
                }}
                className={cn(
                  'flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'border-accent bg-accent-soft text-fg shadow-2xs'
                    : 'border-line bg-sidebar text-muted hover:bg-hover hover:text-fg',
                )}
              >
                <ParticipantAvatar
                  id={p.id}
                  color={p.color}
                  name={p.name}
                  avatarDataUrl={p.avatarDataUrl}
                  providerId={p.providerId}
                  modelId={p.modelId}
                  size="sm"
                />
                <span className="max-w-28 truncate">{p.name}</span>
              </button>
            )
          })}
          <button
            type="button"
            onClick={(e) => setAdding(e.currentTarget)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-line px-2.5 py-1.5 text-xs text-muted hover:border-accent/50 hover:text-fg"
            title="添加新 AI 群友"
          >
            <Plus className="size-3.5" /> 添加
          </button>
        </div>

        {/* 1. Avatar & Nickname Card */}
        <div className="flex flex-col gap-3 rounded-2xl border border-line bg-sidebar/90 p-3.5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <ParticipantAvatar
              id={participant.id}
              color={participant.color}
              name={participant.name}
              avatarDataUrl={participant.avatarDataUrl}
              providerId={participant.providerId}
              modelId={participant.modelId}
              size="xl"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-fg">{participant.name}</span>
                <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted">
                  {providerIdentityBadge(provider)}
                </span>
                <span
                  data-testid="participant-current-model-id"
                  className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 font-mono text-[11px] text-subtle"
                >
                  当前调用模型: {participant.modelId}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="上传自定义头像文件"
                  data-testid="participant-avatar-file-input"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    void onAvatarFileSelected(f)
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="participant-avatar-upload-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Camera className="size-3.5" /> 更换头像
                </Button>
                {participant.avatarDataUrl && (
                  <Button
                    size="sm"
                    variant="ghost"
                    data-testid="participant-avatar-reset-btn"
                    onClick={() => {
                      resetAvatar(session.id, participant.id)
                      setAvatarStatus({ kind: 'ok', text: '已恢复默认识别头像' })
                    }}
                  >
                    <RotateCcw className="size-3.5" /> 恢复默认头像
                  </Button>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 self-end sm:self-center">
            <IconButton label="切换底层模型" onClick={(e) => setPicker(e.currentTarget)}>
              <Replace className="size-4" />
            </IconButton>
            {session.participants.length > 1 && (
              <IconButton
                label="移出群聊"
                className="hover:text-danger"
                onClick={() => {
                  remove(session.id, participant.id)
                  onClose()
                }}
              >
                <Trash2 className="size-4" />
              </IconButton>
            )}
          </div>
        </div>

        {avatarStatus && (
          <div
            data-testid="participant-avatar-status"
            className={cn(
              'rounded-xl px-3 py-2 text-xs font-medium',
              avatarStatus.kind === 'ok' ? 'bg-accent-soft text-accent' : 'bg-danger-soft text-danger',
            )}
          >
            {avatarStatus.text}
          </div>
        )}

        {/* 2. Group Nickname */}
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-muted">
            群昵称 <span className="font-normal text-subtle">（在群里可用 @{handleFor(participant.name) || '昵称'} 单独点名）</span>
          </span>
          <input
            aria-label="群昵称"
            data-testid="participant-nickname-input"
            className={inputClass}
            value={participant.name}
            onChange={(e) => update(session.id, participant.id, { name: e.target.value })}
            onBlur={(e) => {
              if (!e.target.value.trim()) {
                update(session.id, participant.id, {
                  name: defaultDisplayNameFor(provider, participant.modelId),
                  nameSource: 'system',
                })
              }
            }}
          />
        </label>

        {/* 3. Primary Freeform Persona Textarea */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <label htmlFor="freeform-persona-textarea" className="text-xs font-semibold text-fg">
              TA 的人设与相处方式（自由输入）
            </label>
            <button
              type="button"
              onClick={() => {
                update(session.id, participant.id, {
                  freeformPersona: undefined,
                  style: undefined,
                  character: undefined,
                  systemPrompt: undefined,
                  verbosity: undefined,
                })
              }}
              className="text-[11px] text-accent hover:underline"
            >
              清空人设（恢复默认无预设）
            </button>
          </div>

          <div className="rounded-xl border border-line/70 bg-sidebar/60 px-3 py-2 text-[11px] leading-relaxed text-muted">
            <div className="font-medium text-fg/90">自由写下你想要的感觉，无需按固定格式：</div>
            <div className="mt-0.5 grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-2">
              <span>• TA 的人格设定（是谁、什么脾气）</span>
              <span>• TA 的说话方式（口癖、语气、长短句偏好）</span>
              <span>• 你希望 TA 如何与你相处（捧场/互怼/倾听）</span>
              <span>• 其他补充要求（可选）</span>
            </div>
          </div>

          {/* Quick Inspiration Draft Tags */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-subtle">
              <Sparkles className="size-3 text-accent" /> 灵感快填：
            </span>
            {PERSONA_INSPIRATION_PRESETS.map((preset) => (
              <button
                key={preset.tag}
                type="button"
                data-testid={`persona-preset-${preset.tag}`}
                onClick={() => update(session.id, participant.id, { freeformPersona: preset.draft })}
                className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-accent/50 hover:bg-hover hover:text-fg"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <textarea
            id="freeform-persona-textarea"
            aria-label="TA 的人设与相处方式（自由输入）"
            data-testid="participant-freeform-persona-input"
            rows={4}
            placeholder={FREEFORM_PLACEHOLDER}
            value={currentPersona}
            onChange={(e) => update(session.id, participant.id, { freeformPersona: e.target.value })}
            className={cn(inputClass, 'min-h-28 resize-y leading-relaxed')}
          />
        </div>

        {/* 4. Minimal Auxiliary Reply Length Option */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xs font-medium text-muted">每次回话长度</span>
          <Segmented<ParticipantVerbosity | ''>
            value={participant.verbosity ?? ''}
            onChange={(verbosity) => update(session.id, participant.id, { verbosity: verbosity || undefined })}
            options={[
              { value: '', label: '默认（不限）' },
              { value: 'concise', label: '短句快聊' },
              { value: 'balanced', label: '自然适中' },
              { value: 'detailed', label: '展开细聊' },
            ]}
          />
        </div>

        <div className="flex justify-end border-t border-line pt-3">
          <Button variant="primary" onClick={onClose}>
            完成设定
          </Button>
        </div>
      </div>

      <ModelPicker
        anchor={picker}
        open={!!picker}
        onClose={() => setPicker(null)}
        selected={{ providerId: participant.providerId, modelId: participant.modelId }}
        onSelect={(ref) => {
          update(session.id, participant.id, { ...ref })
          setPicker(null)
        }}
      />
      <ModelPicker
        anchor={adding}
        open={!!adding}
        onClose={() => setAdding(null)}
        onSelect={(ref) => {
          addParticipant(session.id, ref)
          setAdding(null)
        }}
      />
    </Dialog>
  )
}

/**
 * Compact WeChat-style header trigger button showing stacked recognizable avatars
 * (DeepSeek Blue Whale + Doubao Mascot or custom avatars) + "群友设定".
 */
export function ParticipantsBar({ session }: { session: Session }) {
  const activePersonaParticipantId = useStore((s) => s.activePersonaParticipantId)
  const openPersonaEditor = useStore((s) => s.openPersonaEditor)

  const openFirst = () => {
    const firstId = session.participants[0]?.id ?? null
    openPersonaEditor(firstId)
  }

  return (
    <>
      <button
        type="button"
        data-testid="open-group-persona-btn"
        aria-label="群友设定"
        title="查看或修改群友头像、群昵称与自由人设"
        onClick={openFirst}
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3 text-xs font-medium text-fg transition-colors hover:border-accent/50 hover:bg-hover"
      >
        <span className="flex items-center -space-x-1.5">
          {session.participants.slice(0, 3).map((p) => (
            <ParticipantAvatar
              key={p.id}
              id={p.id}
              color={p.color}
              name={p.name}
              avatarDataUrl={p.avatarDataUrl}
              providerId={p.providerId}
              modelId={p.modelId}
              size="sm"
              className="ring-2 ring-app"
            />
          ))}
        </span>
        <span>群友设定</span>
      </button>

      {activePersonaParticipantId && session.participants.some((p) => p.id === activePersonaParticipantId) && (
        <ParticipantPersonaModal
          session={session}
          activeParticipantId={activePersonaParticipantId}
          onSelectParticipant={(id) => openPersonaEditor(id)}
          onClose={() => openPersonaEditor(null)}
        />
      )}
    </>
  )
}
