// Local custom avatar security guard and 128x128 Canvas sanitizer.
// Enforces strict MIME allowlist (PNG, JPEG, WebP only — never SVG or HTML),
// 2MB file size cap, 64KB base64 Data URL cap, and rejects any remote or executable URI.
// Cleaned Data URLs are persisted both on `participant.avatarDataUrl` (bound to `participant.id`,
// so renaming a participant's nickname never loses their avatar) and in `defaultAvatars`
// (mapped by `providerId` / `modelId` / `role:*` so new group sessions and real-model switches inherit it).

export const ALLOWED_AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])
export const MAX_AVATAR_FILE_BYTES = 2 * 1024 * 1024 // 2 MB
export const MAX_AVATAR_DATA_URL_LENGTH = 65_536 // 64 KB
export const AVATAR_CANVAS_SIZE = 128

const SAFE_AVATAR_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/

/**
 * Render-time and persistence-time guard for custom avatar Data URLs.
 * Strictly allows only base64-encoded PNG, JPEG, or WebP Data URLs <= 64KB.
 * Rejects http://, https://, javascript:, data:image/svg+xml, data:text/html, or malformed payloads.
 */
export function isSafeAvatarDataUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  if (url.length === 0 || url.length > MAX_AVATAR_DATA_URL_LENGTH) return false
  if (!SAFE_AVATAR_DATA_URL_RE.test(url)) return false
  return true
}

/**
 * Checks raw file header bytes to reject SVG/HTML/script payloads masquerading as PNG/JPEG/WebP.
 */
function hasValidImageMagicBytes(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 12) return false
  // Check for text-based XSS vectors like "<svg", "<?xml", "<!DOCTYPE", "<html", "<script"
  const headAscii = String.fromCharCode(...bytes.slice(0, 16)).toLowerCase()
  if (
    headAscii.includes('<svg') ||
    headAscii.includes('<?xml') ||
    headAscii.includes('<html') ||
    headAscii.includes('<!doc') ||
    headAscii.includes('<script')
  ) {
    return false
  }

  if (mime === 'image/png') {
    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (mime === 'image/jpeg') {
    // JPEG magic bytes: FF D8 FF
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (mime === 'image/webp') {
    // WebP magic bytes: "RIFF" .... "WEBP"
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    )
  }
  return false
}

export function validateAvatarFileMeta(file: { size: number; type: string; name?: string }): void {
  if (!file || typeof file.size !== 'number') {
    throw new Error('未选择有效的头像文件。')
  }
  if (file.size <= 0) {
    throw new Error('头像文件为空，请选择有效的图片文件。')
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    throw new Error('头像文件大小不能超过 2MB，请选择更小的图片。')
  }
  const mime = (file.type || '').toLowerCase().trim()
  const ext = (file.name || '').toLowerCase()
  if (mime.includes('svg') || ext.endsWith('.svg') || ext.endsWith('.svgz') || mime.includes('html') || mime.includes('xml')) {
    throw new Error('安全拦截：严禁上传 SVG 或 HTML 格式文件，仅支持 PNG、JPEG、WebP 位图。')
  }
  if (!ALLOWED_AVATAR_MIMES.has(mime)) {
    throw new Error(`不支持的头像格式（${mime || '未知格式'}），仅允许 PNG、JPEG 或 WebP 图片。`)
  }
}

/**
 * Validates, center-crops to 128x128 via an isolated offscreen Canvas (stripping EXIF and metadata),
 * re-encodes as WebP (or PNG fallback), and verifies the output with `isSafeAvatarDataUrl`.
 */
export async function processAvatarFile(file: File): Promise<string> {
  validateAvatarFileMeta(file)

  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const mime = file.type.toLowerCase().trim()
  if (!hasValidImageMagicBytes(bytes, mime)) {
    throw new Error('安全拦截：图片文件头校验失败，文件内容与所选位图格式不匹配或包含非法脚本载荷。')
  }

  // Browser environment with HTMLCanvasElement support: center-crop to 128x128 and re-encode
  if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
    const dataUrl = await cropAndReencodeInCanvas(bytes, mime)
    if (!isSafeAvatarDataUrl(dataUrl)) {
      throw new Error('头像编码后超出 64KB 安全上限或格式校验未通过，请更换更简洁的图片。')
    }
    return dataUrl
  }

  // Fallback for headless unit test environments without DOM Canvas
  const base64 = uint8ToBase64(bytes)
  const fallbackUrl = `data:${mime};base64,${base64}`
  if (!isSafeAvatarDataUrl(fallbackUrl)) {
    throw new Error('头像编码后超出 64KB 安全上限或格式校验未通过。')
  }
  return fallbackUrl
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function cropAndReencodeInCanvas(bytes: Uint8Array, mime: string): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy.buffer], { type: mime })
  const objectUrl = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('无法解码该图片文件，请确认图片未损坏。'))
      el.src = objectUrl
    })

    const width = img.naturalWidth || img.width || AVATAR_CANVAS_SIZE
    const height = img.naturalHeight || img.height || AVATAR_CANVAS_SIZE
    const side = Math.min(width, height)
    const sx = Math.max(0, Math.floor((width - side) / 2))
    const sy = Math.max(0, Math.floor((height - side) / 2))

    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_CANVAS_SIZE
    canvas.height = AVATAR_CANVAS_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('当前环境不支持 Canvas 2D 头像清洗。')
    }
    ctx.clearRect(0, 0, AVATAR_CANVAS_SIZE, AVATAR_CANVAS_SIZE)
    ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_CANVAS_SIZE, AVATAR_CANVAS_SIZE)

    // Try WebP first at quality 0.86; if unsupported or still > 64KB, try lower quality WebP or PNG
    let out = canvas.toDataURL('image/webp', 0.86)
    if (!out.startsWith('data:image/webp;base64,')) {
      out = canvas.toDataURL('image/png')
    }
    if (out.length > MAX_AVATAR_DATA_URL_LENGTH) {
      out = canvas.toDataURL('image/webp', 0.65)
    }
    if (out.length > MAX_AVATAR_DATA_URL_LENGTH) {
      out = canvas.toDataURL('image/jpeg', 0.72)
    }
    return out
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
