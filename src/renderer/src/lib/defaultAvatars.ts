// Local static default service avatars for DeepSeek (Blue Whale) and Doubao (Doubao Mascot).
// 100% bundled offline as inline SVG Data URLs — zero external HTTP/HTTPS requests.
// Note: Built-in service icons use these static inline SVGs bound to immutable providerId/modelId/id,
// whereas user-uploaded custom avatars (`avatarDataUrl`) strictly go through `avatar.ts`
// (PNG/JPEG/WebP + Magic Bytes + 128x128 Canvas re-encoding; user SVG uploads remain forbidden).

import { isSafeAvatarDataUrl } from './avatar'

const DEEPSEEK_WHALE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="ds-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1d4ed8"/>
      <stop offset="55%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#0284c7"/>
    </linearGradient>
    <linearGradient id="ds-belly" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#e0f2fe"/>
      <stop offset="100%" stop-color="#bae6fd"/>
    </linearGradient>
  </defs>
  <circle cx="64" cy="64" r="64" fill="url(#ds-bg)"/>
  <circle cx="64" cy="64" r="59" fill="none" stroke="#93c5fd" stroke-opacity="0.25" stroke-width="2"/>
  <!-- Water spout droplets -->
  <path d="M52 28 C52 21, 45 18, 41 21 C46 23, 48 26, 49 30 Z" fill="#bae6fd" opacity="0.9"/>
  <path d="M56 26 C57 19, 64 16, 68 20 C63 22, 60 25, 59 30 Z" fill="#e0f2fe" opacity="0.95"/>
  <!-- Blue whale body silhouette -->
  <path d="M22 70 C22 47, 44 34, 68 37 C86 39, 96 51, 104 54 C108 46, 115 41, 120 42 C118 51, 113 57, 108 61 C113 65, 117 71, 118 78 C111 76, 105 71, 101 65 C93 78, 77 88, 56 88 C36 88, 22 81, 22 70 Z" fill="#ffffff"/>
  <!-- Whale belly grooves -->
  <path d="M26 72 C36 72, 48 74, 62 70 C70 67, 76 69, 80 75 C71 84, 57 88, 44 87 C32 86, 25 79, 26 72 Z" fill="url(#ds-belly)"/>
  <path d="M31 76 Q48 80 65 74" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" opacity="0.75"/>
  <path d="M36 82 Q51 85 68 79" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" opacity="0.65"/>
  <!-- Whale eye & pectoral fin -->
  <circle cx="43" cy="57" r="4.2" fill="#1e3a8a"/>
  <circle cx="41.8" cy="55.8" r="1.5" fill="#ffffff"/>
  <path d="M58 68 C54 78, 61 86, 70 84 C67 77, 65 71, 58 68 Z" fill="#dbeafe"/>
</svg>`

const DOUBAO_MASCOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="db-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#06b6d4"/>
      <stop offset="50%" stop-color="#3b82f6"/>
      <stop offset="100%" stop-color="#f97316"/>
    </linearGradient>
    <linearGradient id="db-face" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#fff7ed"/>
    </linearGradient>
  </defs>
  <circle cx="64" cy="64" r="64" fill="url(#db-bg)"/>
  <circle cx="64" cy="64" r="59" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>
  <!-- Cute headphone band & ear cups -->
  <path d="M27 64 A37 37 0 0 1 101 64" fill="none" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round"/>
  <rect x="18" y="53" width="12" height="24" rx="6" fill="#fb923c" stroke="#ffffff" stroke-width="2.5"/>
  <rect x="98" y="53" width="12" height="24" rx="6" fill="#fb923c" stroke="#ffffff" stroke-width="2.5"/>
  <!-- Sprout / antenna top -->
  <path d="M64 27 Q66 17 75 18 C74 24 69 27 64 27 Z" fill="#fde047"/>
  <!-- Doubao soft bun face -->
  <path d="M31 68 C31 46, 45 34, 64 34 C83 34, 97 46, 97 68 C97 86, 84 96, 64 96 C44 96, 31 86, 31 68 Z" fill="url(#db-face)"/>
  <!-- Cheerful curved eyes -->
  <path d="M45 62 Q51 55 57 62" fill="none" stroke="#0f172a" stroke-width="4.2" stroke-linecap="round"/>
  <path d="M71 62 Q77 55 83 62" fill="none" stroke="#0f172a" stroke-width="4.2" stroke-linecap="round"/>
  <!-- Rosy cheeks -->
  <ellipse cx="43" cy="70" rx="6" ry="3.6" fill="#fb7185" opacity="0.55"/>
  <ellipse cx="85" cy="70" rx="6" ry="3.6" fill="#fb7185" opacity="0.55"/>
  <!-- Warm smile -->
  <path d="M55 72 Q64 81 73 72" fill="none" stroke="#ea580c" stroke-width="4" stroke-linecap="round"/>
</svg>`

export const DEEPSEEK_DEFAULT_AVATAR_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(DEEPSEEK_WHALE_SVG)}`
export const DOUBAO_DEFAULT_AVATAR_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(DOUBAO_MASCOT_SVG)}`

export type ServiceAvatarKind = 'deepseek' | 'doubao' | 'other'
export type ResolvedAvatarKind = 'custom' | 'default-deepseek' | 'default-doubao' | 'fallback'

export interface AvatarIdentityInput {
  id?: string
  providerId?: string
  modelId?: string
  avatarDataUrl?: string
  customAvatarDataUrl?: string
}

/**
 * Resolves which recognizable service a participant belongs to using immutable IDs
 * (`providerId`, `modelId`, `id`), NEVER relying on mutable display nickname (`name`).
 */
export function getServiceAvatarKind(input: AvatarIdentityInput): ServiceAvatarKind {
  const providerId = (input.providerId ?? '').toLowerCase()
  const modelId = (input.modelId ?? '').toLowerCase()
  const id = (input.id ?? '').toLowerCase()

  if (
    providerId.startsWith('deepseek') ||
    modelId.startsWith('deepseek') ||
    modelId === 'demo-concise' ||
    id.includes('deepseek')
  ) {
    return 'deepseek'
  }

  if (
    providerId.startsWith('doubao') ||
    modelId.startsWith('doubao') ||
    modelId.startsWith('bot-') ||
    modelId.startsWith('ep-') ||
    modelId === 'demo-thorough' ||
    id.includes('doubao')
  ) {
    return 'doubao'
  }

  return 'other'
}

export function getDefaultServiceAvatarDataUrl(input: AvatarIdentityInput): string | undefined {
  const kind = getServiceAvatarKind(input)
  if (kind === 'deepseek') return DEEPSEEK_DEFAULT_AVATAR_DATA_URL
  if (kind === 'doubao') return DOUBAO_DEFAULT_AVATAR_DATA_URL
  return undefined
}

/**
 * Resolves the effective avatar to render:
 * 1. User-uploaded custom avatar (`avatarDataUrl` / `customAvatarDataUrl`) if valid & safe PNG/JPEG/WebP <= 64KB
 * 2. Local static DeepSeek Blue Whale icon (`default-deepseek`)
 * 3. Local static Doubao Mascot icon (`default-doubao`)
 * 4. Fallback badge if custom provider is neither DeepSeek nor Doubao
 */
export function resolveParticipantAvatar(input: AvatarIdentityInput): {
  kind: ResolvedAvatarKind
  src?: string
} {
  const customCandidate = input.avatarDataUrl ?? input.customAvatarDataUrl
  if (customCandidate && isSafeAvatarDataUrl(customCandidate)) {
    return { kind: 'custom', src: customCandidate }
  }
  const serviceKind = getServiceAvatarKind(input)
  if (serviceKind === 'deepseek') {
    return { kind: 'default-deepseek', src: DEEPSEEK_DEFAULT_AVATAR_DATA_URL }
  }
  if (serviceKind === 'doubao') {
    return { kind: 'default-doubao', src: DOUBAO_DEFAULT_AVATAR_DATA_URL }
  }
  return { kind: 'fallback' }
}
