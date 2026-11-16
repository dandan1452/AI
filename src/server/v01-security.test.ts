import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { KeyStore, assertOfficialHostAllowlist, prepareUpstream, redactSecretsFromText } from '../main/backend'
import type { Sealed } from '../main/chatgpt'
import { startLocalServer, type LocalServer } from './local-server'


const plain = {
  seal: (text: string): Sealed => ({ data: Buffer.from(text).toString('base64'), encrypted: false }),
  unseal: (sealed: Sealed) => Buffer.from(sealed.data, 'base64').toString(),
}

function rawHttpRequest(port: number, path: string, headers: Record<string, string>, method = 'GET', body?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

describe('V0.1 Backend Security Regression Suite (Tests A, B, C & Blockers B-01, B-02)', () => {
  let dir: string
  let server: LocalServer
  let keys: KeyStore
  let token = ''
  const upstreamCalls: Array<{ url: string; headers: Record<string, string>; body?: string }> = []

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'parallax-v01-audit-'))
    const web = join(dir, 'web')
    await mkdir(join(web, 'assets'), { recursive: true })
    await writeFile(join(web, 'index.html'), '<!doctype html><html lang="zh-CN"><head><title>Parallax</title></head><body></body></html>')

    // Production default strict mode: allowUnlistedProvider is false, no ChatGPTAuth instance, and no maxBodyBytes override (uses DEFAULT_MAX_BODY_BYTES = 64KB)
    keys = new KeyStore(':memory:', plain.seal, plain.unseal)

    server = await startLocalServer({
      staticDir: web,
      port: 0,
      keys,
      openUrl: async () => undefined,
      fetch: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const headers: Record<string, string> = {}
        if (init?.headers) {
          for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
            headers[k.toLowerCase()] = v
          }
        }
        upstreamCalls.push({ url, headers, body: typeof init?.body === 'string' ? init.body : undefined })
        return new Response('ok', { status: 200 })
      },
    })

    const html = await (await fetch(server.url)).text()
    token = /<meta name="parallax-local-token" content="([^"]+)"/.exec(html)![1]
  })

  beforeEach(() => {
    upstreamCalls.length = 0
  })

  afterAll(async () => {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  })

  // =========================================================================
  // 测试 A & B-02：127.0.0.1 绑定与 Host / Origin / Token 防护及默认 64KB 413 拦截
  // =========================================================================
  describe('测试 A & B-02：127.0.0.1 严格绑定与 Host / Origin / Token / 默认 64KB 413 防护', () => {
    it('strictly binds to 127.0.0.1 and rejects forged Host, cross-origin Origin, and missing/wrong token with 403', async () => {
      const parsed = new URL(server.url)
      expect(parsed.hostname).toBe('127.0.0.1')

      // Missing token -> 403
      expect((await fetch(`${server.url}api/keys`)).status).toBe(403)

      // Wrong token -> 403
      expect(
        (
          await fetch(`${server.url}api/keys`, {
            headers: { 'x-parallax-token': 'forged-token-value' },
          })
        ).status,
      ).toBe(403)

      // Cross-origin Origin header -> 403
      expect(
        (
          await fetch(`${server.url}api/keys`, {
            headers: {
              'x-parallax-token': token,
              origin: 'http://192.168.1.100:4747',
            },
          })
        ).status,
      ).toBe(403)

      // Forged non-local Host headers (simulating LAN / DNS rebinding) -> 403
      expect(await rawHttpRequest(server.port, '/', { host: '0.0.0.0:4747' })).toBe(403)
      expect(await rawHttpRequest(server.port, '/api/keys', { host: '192.168.1.50:4747', 'x-parallax-token': token })).toBe(403)
      expect(await rawHttpRequest(server.port, '/api/keys', { host: 'evil.example.com', 'x-parallax-token': token })).toBe(403)
    })

    it('[B-02] enforces default 64KB request body limit without custom maxBodyBytes option and returns HTTP 413', async () => {
      const payload70KB = JSON.stringify({
        providerId: 'deepseek',
        key: 'sk-test',
        padding: 'X'.repeat(70 * 1024),
      })
      const res = await fetch(`${server.url}api/keys`, {
        method: 'POST',
        headers: {
          'x-parallax-token': token,
          'content-type': 'application/json',
        },
        body: payload70KB,
      })
      expect(res.status).toBe(413)
      const json = (await res.json()) as { code?: string; message?: string }
      expect(json.code).toBe('payload_too_large')
      expect(json.message).toContain('64KB')
    })

    it('[P0-2] allows 256KB multi-round group chat history on POST /api/proxy (HTTP 200) and rejects >1MB payloads with HTTP 413', async () => {
      await keys.set('deepseek', 'sk-deepseek-proxy-size-test', 'https://api.deepseek.com/v1')

      // 1. 70KB POST /api/keys is still rejected with 413 (64KB cap)
      const keys70KB = await fetch(`${server.url}api/keys`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({ providerId: 'deepseek', key: 'sk-123', extra: 'A'.repeat(70 * 1024) }),
      })
      expect(keys70KB.status).toBe(413)

      // 2. 256KB POST /api/proxy (simulating multi-round group chat history) succeeds with HTTP 200
      const chatHistory256KB = JSON.stringify({
        id: 'proxy-256kb',
        url: 'https://api.deepseek.com/v1/chat/completions',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek-flash',
          messages: [{ role: 'user', content: '群聊长历史记录'.repeat(22_000) }],
          max_tokens: 400,
          stream: true,
        }),
        auth: { providerId: 'deepseek', header: 'authorization', prefix: 'Bearer ' },
      })
      expect(Buffer.byteLength(chatHistory256KB, 'utf8')).toBeGreaterThan(256 * 1024)
      expect(Buffer.byteLength(chatHistory256KB, 'utf8')).toBeLessThan(1024 * 1024)

      const proxy256Res = await fetch(`${server.url}api/proxy`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: chatHistory256KB,
      })
      expect(proxy256Res.status).toBe(200)
      expect(upstreamCalls).toHaveLength(1)

      // 3. 1.1MB (> 1,048,576 bytes) POST /api/proxy is rejected with HTTP 413
      const proxy1100KB = JSON.stringify({
        id: 'proxy-1100kb',
        url: 'https://api.deepseek.com/v1/chat/completions',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'Y'.repeat(1150 * 1024),
        auth: { providerId: 'deepseek', header: 'authorization', prefix: 'Bearer ' },
      })
      expect(Buffer.byteLength(proxy1100KB, 'utf8')).toBeGreaterThan(1024 * 1024)

      const proxyOversizeRes = await fetch(`${server.url}api/proxy`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: proxy1100KB,
      })
      expect(proxyOversizeRes.status).toBe(413)
      const errJson = (await proxyOversizeRes.json()) as { code?: string; message?: string }
      expect(errJson.code).toBe('payload_too_large')
      expect(errJson.message).toContain('1024KB')
    })
  })

  // =========================================================================
  // 测试 B & B-01：API Key 目的主机严格白名单拦截与未知 Provider / 裸代理封堵
  // =========================================================================
  describe('测试 B & B-01：API Key 目的主机严格白名单与未知 Provider ID / 裸代理拦截', () => {
    it('[B-01] rejects unknown providerId ("other", "openai", "deepseek-spoof"), plain HTTP, non-official hosts, and bare proxy calls', async () => {
      // 1. Direct unit checks on backend allowlist guard (strict default mode)
      expect(() => assertOfficialHostAllowlist('other', 'https://evil.com/v1/chat/completions')).toThrow(
        /仅允许已批准的官方模型服务商.*other/,
      )
      expect(() => assertOfficialHostAllowlist('openai', 'https://api.openai.com/v1/chat/completions')).toThrow(
        /仅允许已批准的官方模型服务商.*openai/,
      )
      expect(() => assertOfficialHostAllowlist('deepseek-spoof', 'https://evil.com/v1/chat/completions')).toThrow(
        /仅允许已批准的官方模型服务商.*deepseek-spoof/,
      )
      expect(() => assertOfficialHostAllowlist('deepseek', 'https://evil.com/v1/chat/completions')).toThrow(/api\.deepseek\.com/)
      expect(() => assertOfficialHostAllowlist('deepseek', 'http://api.deepseek.com/v1/chat/completions')).toThrow(/HTTPS/)
      expect(() => assertOfficialHostAllowlist('doubao-seed', 'https://evil.com/api/v3/chat/completions')).toThrow(
        /ark\.cn-beijing\.volces\.com/,
      )
      expect(() => assertOfficialHostAllowlist('doubao-bot', 'https://api.deepseek.com/v1/chat/completions')).toThrow(
        /ark\.cn-beijing\.volces\.com/,
      )
      expect(() => assertOfficialHostAllowlist('doubao-seed', 'http://ark.cn-beijing.volces.com/api/v3')).toThrow(/HTTPS/)

      // 2. Server API `/api/keys` rejects unknown providerId ("other") or spoofed baseUrl with HTTP 400
      const unknownProviderSave = await fetch(`${server.url}api/keys`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: 'other',
          key: 'sk-fake-other-key-123456',
          baseUrl: 'https://evil.com/v1',
        }),
      })
      expect(unknownProviderSave.status).toBe(400)

      const badSave = await fetch(`${server.url}api/keys`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: 'deepseek',
          key: 'sk-deepseek-secret-key-999999',
          baseUrl: 'https://evil.com/v1',
        }),
      })
      expect(badSave.status).toBe(400)

      // 3. `/api/proxy` rejects unknown providerId ("other") and bare proxy requests without `auth`
      const unknownProviderProxy = await fetch(`${server.url}api/proxy`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'b01-unknown',
          url: 'https://evil.com/v1/chat/completions',
          method: 'POST',
          headers: {},
          auth: { providerId: 'other', header: 'authorization', prefix: 'Bearer ' },
        }),
      })
      expect(unknownProviderProxy.status).toBe(502)
      expect(upstreamCalls).toHaveLength(0)

      const bareProxy = await fetch(`${server.url}api/proxy`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'b01-bare',
          url: 'https://api.deepseek.com/v1/chat/completions',
          method: 'POST',
          headers: {},
        }),
      })
      expect(bareProxy.status).toBe(502)
      expect(upstreamCalls).toHaveLength(0)

      // 4. Save valid keys for official hosts, verify `/api/proxy` allows official hosts and blocks non-official hosts
      await keys.set('deepseek', 'sk-deepseek-secret-key-999999', 'https://api.deepseek.com/v1')
      await keys.set('doubao-seed', 'ark-doubao-secret-key-888888', 'https://ark.cn-beijing.volces.com/api/v3')

      await expect(
        prepareUpstream(
          {
            id: 'hijack-1',
            url: 'https://evil.com/v1/chat/completions',
            method: 'POST',
            headers: {},
            auth: { providerId: 'deepseek', header: 'authorization', prefix: 'Bearer ' },
          },
          keys,
          undefined,
        ),
      ).rejects.toThrow(/api\.deepseek\.com/)

      const hijackProxy = await fetch(`${server.url}api/proxy`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'hijack-2',
          url: 'https://evil.com/api/v3/chat/completions',
          method: 'POST',
          headers: {},
          auth: { providerId: 'doubao-seed', header: 'authorization', prefix: 'Bearer ' },
        }),
      })
      expect(hijackProxy.status).toBe(502)
      expect(upstreamCalls).toHaveLength(0) // Zero outbound requests made to evil.com!

      // Positive check: official DeepSeek & Volcengine Ark HTTPS endpoints succeed
      const okDeepSeek = await fetch(`${server.url}api/proxy`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'ok-ds',
          url: 'https://api.deepseek.com/v1/chat/completions',
          method: 'POST',
          headers: {},
          auth: { providerId: 'deepseek', header: 'authorization', prefix: 'Bearer ' },
        }),
      })
      expect(okDeepSeek.status).toBe(200)
      expect(upstreamCalls).toHaveLength(1)
      expect(upstreamCalls[0].url).toBe('https://api.deepseek.com/v1/chat/completions')

      // ChatGPT OAuth endpoints are disabled in V0.1 strict mode
      const chatgptStart = await fetch(`${server.url}api/chatgpt/sign-in/start`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({ providerId: 'chatgpt' }),
      })
      expect(chatgptStart.status).toBe(403)
    })
  })

  // =========================================================================
  // 测试 C：纯内存密钥模式零落盘与密钥脱敏守卫
  // =========================================================================
  describe('测试 C：纯内存密钥模式零落盘 (Memory-Only KeyStore)', () => {
    it('never writes api-keys.json or any secret key to disk and scrubs leaked keys from text', async () => {
      const secretDeepSeek = 'sk-deepseek-live-secret-2026abcdef'
      const secretDoubao = 'ark-volcengine-secret-2026xyz987'

      const saveRes = await fetch(`${server.url}api/keys`, {
        method: 'POST',
        headers: { 'x-parallax-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: 'deepseek',
          key: secretDeepSeek,
          baseUrl: 'https://api.deepseek.com/v1',
        }),
      })
      expect(saveRes.status).toBe(200)
      expect(await saveRes.json()).toEqual({ mode: 'memory' })

      await keys.set('doubao-bot', secretDoubao, 'https://ark.cn-beijing.volces.com/api/v3/bots')

      // Verify data directory does not exist or has no api-keys.json
      const dataPath = join(dir, 'data')
      expect(existsSync(join(dataPath, 'api-keys.json'))).toBe(false)
      if (existsSync(dataPath)) {
        const files = await readdir(dataPath)
        expect(files).not.toContain('api-keys.json')
      }

      // Verify redaction guard scrubs both keys
      const dirtyLog = `Error calling upstream with key ${secretDeepSeek} and ${secretDoubao}`
      const scrubbed = keys.redactText(dirtyLog)
      expect(scrubbed).not.toContain(secretDeepSeek)
      expect(scrubbed).not.toContain(secretDoubao)
      expect(scrubbed).toContain('[REDACTED_API_KEY]')
      expect(redactSecretsFromText(dirtyLog)).not.toContain(secretDeepSeek)
    })

    it('[RC5-1] verify-real-api-local never passes API keys in child process arguments, logs, or browser artifacts', async () => {
      const { readFile } = await import('node:fs/promises')
      const { spawnSync } = await import('node:child_process')
      const scriptPath = join(process.cwd(), 'scripts/verify-real-api-local.mjs')
      const scriptSource = await readFile(scriptPath, 'utf8')

      // 1. Static guard: script must inject keys in-process via `keys.set(` and NEVER interpolate key variables into `runCode` or `runCli`
      expect(scriptSource).toContain("await keys.set('deepseek', activeDeepseekKey")
      expect(scriptSource).toContain("await keys.set('doubao-seed', activeDoubaoKey")
      expect(scriptSource).not.toMatch(/\.fill\(\s*\$\{JSON\.stringify\((deepseekKey|doubaoKey|activeDeepseekKey|activeDoubaoKey)\)\}/)
      expect(scriptSource).not.toContain('provider-api-key-input')

      // 2. Dynamic execution guard: running without private keys exits with POSIX EX_SKIP = 77 (never 0) and prints SKIP_NOT_TESTED
      const res = spawnSync(process.execPath, [scriptPath], {
        env: { ...process.env, DEEPSEEK_API_KEY: '', DOUBAO_ARK_API_KEY: '', PROMPT_KEYS: '0' },
        encoding: 'utf8',
      })
      expect(res.status).toBe(77)
      expect(res.stdout).toContain('"status":"SKIP_NOT_TESTED"')
      expect(res.stdout).toContain('REAL_CLOUD_API_STATUS=SKIP_NOT_TESTED')
    })

    it('[RC6-1] isolates child process env via SAFE_CHILD_ENV_ALLOWLIST and immediately purges secret env vars from process.env', async () => {
      const { readFile } = await import('node:fs/promises')
      const {
        SAFE_CHILD_ENV_ALLOWLIST,
        buildSanitizedChildEnv,
        consumeAndPurgeSecretEnv,
      } = await import('../../scripts/verify-real-api-local.mjs')

      const fakeDeepSeekKey = 'sk-fake-unit-test-deepseek-env-999999'
      const fakeDoubaoKey = 'ark-fake-unit-test-doubao-env-888888'

      // 1. Verify buildSanitizedChildEnv strips DEEPSEEK_API_KEY, DOUBAO_ARK_API_KEY, and any secret-like env keys even before purge
      const unpurgedEnv: Record<string, string | undefined> = {
        PATH: '/usr/local/bin:/usr/bin',
        HOME: '/home/tester',
        NODE_ENV: 'test',
        DEEPSEEK_API_KEY: fakeDeepSeekKey,
        DOUBAO_ARK_API_KEY: fakeDoubaoKey,
        OTHER_SECRET_TOKEN: 'secret-token-value',
        ARK_CUSTOM_CREDENTIAL: 'custom-ark-cred',
      }
      const childEnvBeforePurge = buildSanitizedChildEnv(unpurgedEnv)
      expect(childEnvBeforePurge.PATH).toBe('/usr/local/bin:/usr/bin')
      expect(childEnvBeforePurge.HOME).toBe('/home/tester')
      expect(childEnvBeforePurge.DEEPSEEK_API_KEY).toBeUndefined()
      expect(childEnvBeforePurge.DOUBAO_ARK_API_KEY).toBeUndefined()
      expect(childEnvBeforePurge.OTHER_SECRET_TOKEN).toBeUndefined()
      expect(childEnvBeforePurge.ARK_CUSTOM_CREDENTIAL).toBeUndefined()
      expect(JSON.stringify(childEnvBeforePurge)).not.toContain(fakeDeepSeekKey)
      expect(JSON.stringify(childEnvBeforePurge)).not.toContain(fakeDoubaoKey)
      for (const key of Object.keys(childEnvBeforePurge)) {
        expect(SAFE_CHILD_ENV_ALLOWLIST).toContain(key)
      }

      // 2. Verify consumeAndPurgeSecretEnv extracts keys and immediately deletes DEEPSEEK_API_KEY & DOUBAO_ARK_API_KEY from mockEnv
      const mockEnv: Record<string, string | undefined> = {
        PATH: '/usr/bin',
        DEEPSEEK_API_KEY: `  ${fakeDeepSeekKey}  `,
        DOUBAO_ARK_API_KEY: `  ${fakeDoubaoKey}  `,
      }
      const consumed = consumeAndPurgeSecretEnv(mockEnv)
      expect(consumed).toEqual({
        deepseekKey: fakeDeepSeekKey,
        doubaoKey: fakeDoubaoKey,
      })
      expect(mockEnv.DEEPSEEK_API_KEY).toBeUndefined()
      expect(mockEnv.DOUBAO_ARK_API_KEY).toBeUndefined()
      expect('DEEPSEEK_API_KEY' in mockEnv).toBe(false)
      expect('DOUBAO_ARK_API_KEY' in mockEnv).toBe(false)

      // 3. Static source guard: verify-real-api-local.mjs passes `env: childEnv` to execFileAsync('playwright-cli', ...) and audits `leakedInProcessEnv`
      const scriptPath = join(process.cwd(), 'scripts/verify-real-api-local.mjs')
      const scriptSource = await readFile(scriptPath, 'utf8')
      expect(scriptSource).toContain("const childEnv = buildSanitizedChildEnv(process.env)")
      expect(scriptSource).toMatch(/execFileAsync\('playwright-cli',\s*args,\s*\{\s*env:\s*childEnv/)
      expect(scriptSource).toContain('leakedInProcessEnv')
    })
  })
})

