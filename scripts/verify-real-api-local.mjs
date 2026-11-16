#!/usr/bin/env node
// Full-Stack Application-Level Proxy, Group Engine & Streaming Verification Suite
//
// Explicit Dual-Command Separation & Child-Process Environment Isolation (V0.3-RC6):
//   1. `npm run test:stack-harness` (`node scripts/verify-real-api-local.mjs --simulated`):
//      Runs all 6 full-stack scenarios through the real React UI + `local-server.ts` + `engine.ts` + `prompt.ts`
//      against a local simulated SSE upstream responder. Outputs `STATUS: PASS (SIMULATED_UPSTREAM_ONLY)` and exits 0.
//   2. `npm run test:real-api` (`node scripts/verify-real-api-local.mjs`):
//      Dedicated exclusively to live public cloud API verification (`https://api.deepseek.com` & `https://ark.cn-beijing.volces.com`).
//      - Consumes and immediately purges `DEEPSEEK_API_KEY` & `DOUBAO_ARK_API_KEY` from `process.env` via `consumeAndPurgeSecretEnv`.
//      - Spawns `playwright-cli` strictly with `env: buildSanitizedChildEnv(process.env)` (`SAFE_CHILD_ENV_ALLOWLIST`),
//        preventing any parent environment secrets from leaking into child process `env` or `argv`.
//      - When private keys are missing, prints machine-readable `SKIP_NOT_TESTED` JSON +
//        `REAL_CLOUD_API_STATUS=SKIP_NOT_TESTED` and exits with POSIX `EX_SKIP` code `77` (NEVER exits 0 without real keys).

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const execFileAsync = promisify(execFile)

/**
 * Strict allowlist of non-sensitive base OS environment variables permitted for child processes (`playwright-cli`).
 */
export const SAFE_CHILD_ENV_ALLOWLIST = Object.freeze([
  'PATH',
  'HOME',
  'USERPROFILE',
  'TMPDIR',
  'TMP',
  'TEMP',
  'SYSTEMROOT',
  'WINDIR',
  'LANG',
  'LC_ALL',
  'TERM',
  'DISPLAY',
  'XDG_RUNTIME_DIR',
  'NODE_ENV',
  'CI',
  'PLAYWRIGHT_BROWSERS_PATH',
])

const SENSITIVE_ENV_KEY_PATTERN = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|DEEPSEEK|DOUBAO|ARK)/i

/**
 * Constructs a sanitized environment object for child processes containing ONLY allowlisted non-sensitive variables
 * and explicitly rejecting any variable name matching `SENSITIVE_ENV_KEY_PATTERN`.
 */
export function buildSanitizedChildEnv(sourceEnv = process.env) {
  const cleanEnv = Object.create(null)
  if (!sourceEnv || typeof sourceEnv !== 'object') {
    return {}
  }
  for (const key of SAFE_CHILD_ENV_ALLOWLIST) {
    if (SENSITIVE_ENV_KEY_PATTERN.test(key)) continue
    const val = sourceEnv[key]
    if (typeof val === 'string' && val.length > 0) {
      cleanEnv[key] = val
    }
  }
  return { ...cleanEnv }
}

/**
 * Reads `DEEPSEEK_API_KEY` and `DOUBAO_ARK_API_KEY` into private in-memory return values
 * and immediately deletes them (plus any other DeepSeek/Doubao secret keys) from `targetEnv`.
 */
export function consumeAndPurgeSecretEnv(targetEnv = process.env) {
  if (!targetEnv || typeof targetEnv !== 'object') {
    return { deepseekKey: '', doubaoKey: '' }
  }
  const deepseekKey = typeof targetEnv.DEEPSEEK_API_KEY === 'string' ? targetEnv.DEEPSEEK_API_KEY.trim() : ''
  const doubaoKey = typeof targetEnv.DOUBAO_ARK_API_KEY === 'string' ? targetEnv.DOUBAO_ARK_API_KEY.trim() : ''
  delete targetEnv.DEEPSEEK_API_KEY
  delete targetEnv.DOUBAO_ARK_API_KEY
  return { deepseekKey, doubaoKey }
}

// Track all child process arguments, child process environments, and console logs for zero-leakage self-audit (RC5-1 & RC6-1)
const allSpawnedArgs = []
const allSpawnedEnvs = []
const allConsoleLogs = []

function logLine(text) {
  const str = String(text)
  allConsoleLogs.push(str)
  process.stdout.write(str + '\n')
}

async function runCli(args) {
  const childEnv = buildSanitizedChildEnv(process.env)
  allSpawnedArgs.push([...args])
  allSpawnedEnvs.push({ ...childEnv })
  const { stdout, stderr } = await execFileAsync('playwright-cli', args, {
    env: childEnv,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  })
  return (stdout || '') + (stderr || '')
}

async function runCode(fnBody) {
  const out = await runCli(['run-code', fnBody])
  if (out.includes('### Error')) {
    throw new Error(`Playwright full-stack step failed:\n${out}`)
  }
  const match = out.match(/### Result\s*\n([^\n]+)/)
  return match ? match[1].trim() : out.trim()
}

/**
 * Reads a secret from an interactive TTY with hidden echo (never printed to stdout or saved to history/files).
 */
function promptSecretHidden(promptText) {
  return new Promise((resolvePrompt) => {
    if (!process.stdin.isTTY || process.env.CI || process.env.PROMPT_KEYS !== '1') {
      resolvePrompt('')
      return
    }
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    })
    process.stdout.write(promptText)
    const origWrite = rl._writeToOutput
    rl._writeToOutput = function () {
      // Mask all echoed characters so API keys never appear on screen
    }
    rl.question('', (answer) => {
      rl._writeToOutput = origWrite
      process.stdout.write('\n')
      rl.close()
      resolvePrompt((answer || '').trim())
    })
  })
}

async function loadServerBundle() {
  const tmpDir = '/tmp/parallax-verify-bundle'
  mkdirSync(tmpDir, { recursive: true })
  const outfile = join(tmpDir, 'server-bundle.cjs')
  await build({
    stdin: {
      contents: `
        export { startLocalServer } from './src/server/local-server.ts'
        export { KeyStore } from './src/main/backend.ts'
        export { plainSeal } from './src/server/system.ts'
      `,
      resolveDir: process.cwd(),
      sourcefile: 'verify-entry.ts',
      loader: 'ts',
    },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
  })
  const mod = require(outfile)
  rmSync(tmpDir, { recursive: true, force: true })
  return mod
}

function makeSseResponse(chunks, delayMs = 20, signal) {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        if (signal?.aborted) {
          try {
            controller.close()
          } catch {
            // ignore
          }
          return
        }
        controller.enqueue(encoder.encode(chunk))
        if (delayMs > 0) {
          await new Promise((r) => {
            const t = setTimeout(r, delayMs)
            signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(t)
                r()
              },
              { once: true },
            )
          })
        }
      }
      if (!signal?.aborted) {
        try {
          controller.close()
        } catch {
          // ignore
        }
      }
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  })
}

function scanDirectoryForSecret(dirPath, secrets) {
  if (!existsSync(dirPath)) return false
  const entries = readdirSync(dirPath)
  for (const entry of entries) {
    const full = join(dirPath, entry)
    try {
      const st = statSync(full)
      if (st.isDirectory()) {
        if (scanDirectoryForSecret(full, secrets)) return true
      } else if (st.isFile() && st.size < 2 * 1024 * 1024) {
        const content = readFileSync(full, 'utf8')
        if (secrets.some((sec) => sec && content.includes(sec))) {
          return true
        }
      }
    } catch {
      // ignore transient files
    }
  }
  return false
}

/**
 * Runs all 6 verification scenarios through the real application stack:
 * In-Process `KeyStore.set(...)` -> `local-server.ts` -> Playwright Chromium -> React UI (`refreshKeys` + `switchSessionToRealModels`)
 * -> `engine.ts` -> `prompt.ts` -> `localBridge.ts` -> `/api/proxy`.
 */
async function runFullStackVerification({
  mode,
  activeDeepseekKey,
  activeDoubaoKey,
  extraCandidateSecrets = [],
  deepseekModel,
  doubaoModel,
  startLocalServer,
  KeyStore,
  plainSeal,
}) {
  const staticDir = resolve('dist/web')
  if (!existsSync(join(staticDir, 'index.html'))) {
    throw new Error('Missing dist/web/index.html. Run `npm run build` before running verification.')
  }

  // RC5-1 & RC6-1: Pure in-process memory KeyStore injection!
  // Secrets NEVER leave this Node.js process via child_process argv, child_process env, .playwright-cli files, or browser DOM.
  const keys = new KeyStore(`:memory:${mode}:${Date.now()}`, plainSeal.seal, plainSeal.unseal)
  await keys.load()
  await keys.set('deepseek', activeDeepseekKey, 'https://api.deepseek.com/v1')
  await keys.set('doubao-seed', activeDoubaoKey, 'https://ark.cn-beijing.volces.com/api/v3')

  const recordedProxyRequests = []
  let upstreamBehavior = 'normal' // 'normal' | 'slow_stream_once' | 'stall_timeout' | 'error_401' | 'error_402' | 'error_429'
  let turnCounter = 0

  const customFetch = async (url, init) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/models')) {
      if (mode === 'real_cloud_api') {
        return globalThis.fetch(url, init)
      }
      return new Response(
        JSON.stringify({
          data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }

    const parsedBody = init?.body ? JSON.parse(String(init.body)) : {}
    const authHeader = String(init?.headers?.authorization ?? init?.headers?.Authorization ?? '')
    const currentBehavior = upstreamBehavior
    if (upstreamBehavior === 'slow_stream_once') {
      upstreamBehavior = 'normal'
    }

    const record = {
      index: recordedProxyRequests.length + 1,
      url: urlStr,
      model: parsedBody.model,
      maxTokens: parsedBody.max_tokens,
      messages: parsedBody.messages ?? [],
      hasBearerAuth: authHeader.startsWith('Bearer ') && authHeader.length > 10,
      behavior: currentBehavior,
      abortedByClient: false,
    }
    recordedProxyRequests.push(record)

    if (init?.signal) {
      init.signal.addEventListener('abort', () => {
        record.abortedByClient = true
      })
    }

    if (currentBehavior === 'error_401') {
      return new Response(
        JSON.stringify({
          error: {
            code: 'AuthenticationError',
            message: `Invalid API key provided: ${activeDeepseekKey}`,
          },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      )
    }
    if (currentBehavior === 'error_402') {
      return new Response(
        JSON.stringify({
          error: {
            code: 'AccountOverdueError',
            message: 'The account has an overdue balance or insufficient quota.',
          },
        }),
        { status: 402, headers: { 'content-type': 'application/json' } },
      )
    }
    if (currentBehavior === 'error_429') {
      return new Response(
        JSON.stringify({
          error: {
            code: 'RateLimitReached',
            message: 'Too many requests, rate limit reached.',
          },
        }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      )
    }
    if (currentBehavior === 'stall_timeout') {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    }
    if (currentBehavior === 'slow_stream_once') {
      const slowChunks = [
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: '正在流式输出第一段内容，等待中途插话或停止指令……' } }] })}\n\n`,
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: '第二段流式内容继续生成中……' } }] })}\n\n`,
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: '第三段流式内容继续生成中……' } }] })}\n\n`,
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: '第四段流式内容继续生成中……' } }] })}\n\n`,
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: '第五段流式内容……' }, finish_reason: 'stop' }] })}\n\n`,
        'data: [DONE]\n\n',
      ]
      return makeSseResponse(slowChunks, 450, init?.signal)
    }

    if (mode === 'real_cloud_api') {
      return globalThis.fetch(url, init)
    }

    turnCounter++
    const isDeepSeek = urlStr.includes('api.deepseek.com')
    const replyText = isDeepSeek
      ? `DeepSeek实测观点#${turnCounter}：露营最实用的是防潮垫和头灯，保暖照明一步到位。`
      : `豆包实测回应#${turnCounter}：赞同前面提到的防潮垫和头灯，再加个卡式炉煮热汤就更舒服啦！`
    return makeSseResponse(
      [
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: replyText.slice(0, 14) } }] })}\n\n`,
        `data: ${JSON.stringify({ model: parsedBody.model, choices: [{ delta: { content: replyText.slice(14) }, finish_reason: 'stop' }] })}\n\n`,
        'data: [DONE]\n\n',
      ],
      25,
      init?.signal,
    )
  }

  const server = await startLocalServer({
    staticDir,
    port: 0,
    keys,
    openUrl: async () => undefined,
    fetch: customFetch,
  })

  try {
    try {
      await runCli(['close'])
    } catch {
      // ignore
    }
    await runCli(['open', server.url])

    // -----------------------------------------------------------------------
    // Step 0: Sync in-process memory KeyStore status (`GET /api/keys` returns only `{ providerId, origin, encrypted }`,
    // zero secret material!) and click the UI button to switch the session to real models.
    // -----------------------------------------------------------------------
    const setupOut = await runCode(`async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForSelector('header');
      await page.evaluate(async () => {
        const dbs = await window.indexedDB.databases();
        for (const db of dbs) {
          if (db.name) window.indexedDB.deleteDatabase(db.name);
        }
        window.localStorage.clear();
      });
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('button[aria-label="打开设置与模型连接"]');

      // Configure custom model IDs if specified, sync savedKeys metadata from GET /api/keys, and set group rounds = 2
      await page.evaluate(async ({ dsModel, dbModel }) => {
        const store = window.__PARALLAX_STORE__.getState();
        if (dsModel && dsModel !== 'deepseek-flash') {
          const ds = store.providers.find((p) => p.id === 'deepseek');
          if (ds) store.updateProvider('deepseek', { models: [{ id: dsModel, label: dsModel }, ...ds.models] });
        }
        if (dbModel && dbModel !== 'doubao-seed-2-1-lite-260915') {
          const db = store.providers.find((p) => p.id === 'doubao-seed');
          if (db) store.updateProvider('doubao-seed', { models: [{ id: dbModel, label: dbModel }, ...db.models] });
        }
        await store.refreshKeys();
        store.updateGroupSettings({ rounds: 2 });
        const sid = store.focusedPane || store.panes[0];
        store.switchSessionToRealModels(sid);
        store.updateSession(sid, { rounds: 2 });
      }, { dsModel: ${JSON.stringify(deepseekModel)}, dbModel: ${JSON.stringify(doubaoModel)} });

      const state = await page.evaluate(() => {
        const s = window.__PARALLAX_STORE__.getState();
        const sid = s.focusedPane || s.panes[0];
        const session = s.sessions[sid];
        return {
          savedKeysOrigins: s.savedKeys,
          participants: session.participants.map((p) => ({ providerId: p.providerId, modelId: p.modelId, name: p.name })),
        };
      });
      return state;
    }`)

    const savedInServerMemory = keys.list()
    if (savedInServerMemory.length < 2) {
      throw new Error('Keys were not stored in local-server.ts memory KeyStore: ' + JSON.stringify(savedInServerMemory))
    }

    // -----------------------------------------------------------------------
    // Scenario 1: Real dual-model alternating replies & cross-model context reading (`groupTurns` + `max_tokens: 400`)
    // -----------------------------------------------------------------------
    recordedProxyRequests.length = 0
    upstreamBehavior = 'normal'

    const scenario1Ui = JSON.parse(
      await runCode(`async (page) => {
        const textarea = page.locator('textarea');
        await textarea.fill('请用两句话聊聊周末露营带什么最实用？');
        await textarea.press('Enter');

        await page.waitForFunction(
          () => {
            const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
            return items.length === 4 && items.every((el) => el.getAttribute('data-message-status') === 'done');
          },
          null,
          { timeout: 60000 },
        );

        return await page.evaluate(() => {
          const s = window.__PARALLAX_STORE__.getState();
          const sid = s.focusedPane || s.panes[0];
          const msgs = s.sessions[sid].messages.filter((m) => m.role === 'assistant');
          return msgs.map((m) => ({
            modelId: m.modelId,
            status: m.status,
            contentSnippet: m.content.replace(/\\s+/g, ' ').slice(0, 50),
            fullContent: m.content,
          }));
        });
      }`),
    )

    if (recordedProxyRequests.length !== 4) {
      throw new Error(`Scenario 1 expected 4 proxied requests (2 rounds * 2 models), got ${recordedProxyRequests.length}`)
    }
    const [req1, req2, req3, req4] = recordedProxyRequests
    const turn1Snippet = scenario1Ui[0].fullContent.trim().slice(0, 12)
    const turn2Snippet = scenario1Ui[1].fullContent.trim().slice(0, 12)
    const req2UserTranscript = req2.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
    const req3UserTranscript = req3.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n')

    if (
      req1.maxTokens !== 400 ||
      req2.maxTokens !== 400 ||
      req3.maxTokens !== 400 ||
      req4.maxTokens !== 400 ||
      !req1.hasBearerAuth ||
      !req2.hasBearerAuth ||
      !req2UserTranscript.includes(turn1Snippet) ||
      !req3UserTranscript.includes(turn2Snippet)
    ) {
      throw new Error(
        'Scenario 1 cross-reading or max_tokens:400 assertion failed: ' +
          JSON.stringify({ req1, req2UserTranscript, req3UserTranscript }),
      )
    }

    // -----------------------------------------------------------------------
    // Scenario 2: Mid-stream user interjection (`B-03`)
    // -----------------------------------------------------------------------
    const beforeScenario2Count = recordedProxyRequests.length
    upstreamBehavior = 'slow_stream_once'

    const scenario2Result = JSON.parse(
      await runCode(`async (page) => {
        const textarea = page.locator('textarea');
        await textarea.fill('先聊聊为什么咖啡越喝越困？');
        await textarea.press('Enter');

        await page.waitForFunction(
          () => {
            const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
            return items.length === 5 && items[4].getAttribute('data-message-status') === 'streaming';
          },
          null,
          { timeout: 10000 },
        );
        await page.waitForTimeout(150);

        await textarea.fill('我插一句：如果改成喝浓茶呢？');
        await textarea.press('Enter');

        await page.waitForFunction(
          () => {
            const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
            if (items.length < 7) return false;
            return (
              items[4].getAttribute('data-message-status') === 'stopped' &&
              items[5].getAttribute('data-message-status') === 'done' &&
              items[6].getAttribute('data-message-status') === 'done'
            );
          },
          null,
          { timeout: 60000 },
        );

        await page.waitForFunction(
          () => {
            const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
            return items.every((el) => el.getAttribute('data-message-status') !== 'streaming');
          },
          null,
          { timeout: 60000 },
        );

        return await page.evaluate(() => {
          const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
          return {
            interruptedStatus: items[4].getAttribute('data-message-status'),
            interruptedHasStopBadge: items[4].innerText.includes('已打断或停止本条回复'),
            postInterjectStatus: items[5].getAttribute('data-message-status'),
          };
        });
      }`),
    )

    const interruptedReq = recordedProxyRequests[beforeScenario2Count]
    const postInterjectReq = recordedProxyRequests[beforeScenario2Count + 1]
    const postInterjectTranscript = postInterjectReq.messages.map((m) => m.content).join('\n')
    if (
      !interruptedReq.abortedByClient ||
      scenario2Result.interruptedStatus !== 'stopped' ||
      !scenario2Result.interruptedHasStopBadge ||
      !postInterjectTranscript.includes('我插一句：如果改成喝浓茶呢？')
    ) {
      throw new Error('Scenario 2 mid-stream interjection (B-03) assertion failed: ' + JSON.stringify({ interruptedReq, scenario2Result }))
    }

    // -----------------------------------------------------------------------
    // Scenario 3: Mid-stream click Stop Generation button (`stop`)
    // -----------------------------------------------------------------------
    const beforeScenario3Count = recordedProxyRequests.length
    upstreamBehavior = 'slow_stream_once'

    const scenario3Result = JSON.parse(
      await runCode(`async (page) => {
        const beforeItems = await page.locator('[data-testid="assistant-message-item"]').count();
        const textarea = page.locator('textarea');
        await textarea.fill('聊聊今年最值得看的科幻电影');
        await textarea.press('Enter');

        await page.waitForFunction(
          (prevCount) => {
            const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
            return items.length === prevCount + 1 && items[prevCount].getAttribute('data-message-status') === 'streaming';
          },
          beforeItems,
          { timeout: 10000 },
        );
        await page.waitForTimeout(150);

        await page.locator('button[aria-label="停止生成"]').click();
        await page.waitForTimeout(300);

        return await page.evaluate((prevCount) => {
          const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
          return {
            totalAfterStop: items.length,
            expectedTotal: prevCount + 1,
            stoppedStatus: items[prevCount].getAttribute('data-message-status'),
            hasStopNote: items[prevCount].innerText.includes('已打断或停止本条回复'),
          };
        }, beforeItems);
      }`),
    )

    const stoppedReq = recordedProxyRequests[beforeScenario3Count]
    if (
      !stoppedReq.abortedByClient ||
      scenario3Result.stoppedStatus !== 'stopped' ||
      scenario3Result.totalAfterStop !== scenario3Result.expectedTotal
    ) {
      throw new Error('Scenario 3 Stop button assertion failed: ' + JSON.stringify({ stoppedReq, scenario3Result }))
    }

    // -----------------------------------------------------------------------
    // Scenario 4: Single-request timeout protection (`request_timeout`)
    // -----------------------------------------------------------------------
    upstreamBehavior = 'stall_timeout'
    const scenario4Result = JSON.parse(
      await runCode(`async (page) => {
        await page.evaluate(() => {
          window.__PARALLAX_STORE__.getState().updateGroupSettings({ requestTimeoutMs: 400 });
        });
        const textarea = page.locator('textarea');
        await textarea.fill('测试单次请求超时自动中断');
        await textarea.press('Enter');

        await page.waitForFunction(
          () => {
            const s = window.__PARALLAX_STORE__.getState();
            const sid = s.focusedPane || s.panes[0];
            const last = s.sessions[sid].messages.at(-1);
            return last && last.role === 'assistant' && last.status === 'error';
          },
          null,
          { timeout: 10000 },
        );

        return await page.evaluate(() => {
          const s = window.__PARALLAX_STORE__.getState();
          s.updateGroupSettings({ requestTimeoutMs: 60000 });
          const sid = s.focusedPane || s.panes[0];
          const last = s.sessions[sid].messages.at(-1);
          return {
            status: last.status,
            errorCode: last.errorCode,
            errorText: last.error,
          };
        });
      }`),
    )

    if (scenario4Result.errorCode !== 'request_timeout' || !scenario4Result.errorText.includes('请求超时')) {
      throw new Error('Scenario 4 request_timeout assertion failed: ' + JSON.stringify(scenario4Result))
    }

    // -----------------------------------------------------------------------
    // Scenario 5: Error classification (`401` / `402 AccountOverdueError` / `429`) & secret redaction
    // -----------------------------------------------------------------------
    const errorResults = {}
    for (const [codeKey, expectedRegex] of [
      ['error_401', /鉴权失败.*401/],
      ['error_402', /额度不足或账户欠费.*AccountOverdueError/],
      ['error_429', /请求频率或配额超限.*429/],
    ]) {
      upstreamBehavior = codeKey
      const errOut = JSON.parse(
        await runCode(`async (page) => {
          const textarea = page.locator('textarea');
          await textarea.fill('测试错误分类_' + ${JSON.stringify(codeKey)});
          await textarea.press('Enter');

          await page.waitForFunction(
            () => {
              const s = window.__PARALLAX_STORE__.getState();
              const sid = s.focusedPane || s.panes[0];
              const last = s.sessions[sid].messages.at(-1);
              return last && last.role === 'assistant' && last.status === 'error';
            },
            null,
            { timeout: 10000 },
          );

          return await page.evaluate(() => {
            const s = window.__PARALLAX_STORE__.getState();
            const sid = s.focusedPane || s.panes[0];
            const last = s.sessions[sid].messages.at(-1);
            return {
              errorText: last.error,
              bodyText: document.body.innerText,
              localStorageDump: JSON.stringify(window.localStorage),
            };
          });
        }`),
      )
      if (
        !expectedRegex.test(errOut.errorText) ||
        keys.containsLeakedKey(errOut.errorText) ||
        keys.containsLeakedKey(errOut.bodyText) ||
        keys.containsLeakedKey(errOut.localStorageDump)
      ) {
        throw new Error(`Scenario 5 (${codeKey}) failed or leaked secret: ` + JSON.stringify(errOut))
      }
      errorResults[codeKey] = errOut.errorText
    }

    // -----------------------------------------------------------------------
    // Scenario 6: Cost & session call limit circuit breaker (`max_tokens: 400` + `maxSessionCalls` fuse)
    // -----------------------------------------------------------------------
    upstreamBehavior = 'normal'
    const beforeScenario6Count = recordedProxyRequests.length
    const scenario6Result = JSON.parse(
      await runCode(`async (page) => {
        await page.evaluate(() => {
          window.__PARALLAX_STORE__.getState().updateGroupSettings({ maxSessionCalls: 4 });
        });
        const textarea = page.locator('textarea');
        await textarea.fill('测试单会话调用次数上限熔断');
        await textarea.press('Enter');

        await page.waitForFunction(
          () => {
            const s = window.__PARALLAX_STORE__.getState();
            const sid = s.focusedPane || s.panes[0];
            const last = s.sessions[sid].messages.at(-1);
            return last && last.errorCode === 'session_call_limit_exceeded';
          },
          null,
          { timeout: 10000 },
        );

        return await page.evaluate(() => {
          const s = window.__PARALLAX_STORE__.getState();
          s.updateGroupSettings({ maxSessionCalls: 120 });
          const sid = s.focusedPane || s.panes[0];
          const last = s.sessions[sid].messages.at(-1);
          return {
            status: last.status,
            errorCode: last.errorCode,
            errorText: last.error,
            domText: document.body.innerText,
            localStorageDump: JSON.stringify(window.localStorage),
          };
        });
      }`),
    )

    if (
      scenario6Result.errorCode !== 'session_call_limit_exceeded' ||
      !scenario6Result.errorText.includes('安全熔断') ||
      recordedProxyRequests.length !== beforeScenario6Count
    ) {
      throw new Error('Scenario 6 session_call_limit_exceeded assertion failed: ' + JSON.stringify(scenario6Result))
    }

    // -----------------------------------------------------------------------
    // RC5-1 & RC6-1 Hard Security Self-Audit: Verify zero secret leakage across argv, child env, logs, DOM, localStorage & .playwright-cli
    // -----------------------------------------------------------------------
    const secrets = [activeDeepseekKey, activeDoubaoKey, ...extraCandidateSecrets].filter(Boolean)
    const leakedInProcessArgs = allSpawnedArgs.some((argList) =>
      argList.some((arg) => secrets.some((sec) => sec && String(arg).includes(sec))),
    )
    const leakedInProcessEnv =
      Boolean(process.env.DEEPSEEK_API_KEY) ||
      Boolean(process.env.DOUBAO_ARK_API_KEY) ||
      allSpawnedEnvs.some((envObj) =>
        Object.entries(envObj).some(
          ([k, v]) =>
            SENSITIVE_ENV_KEY_PATTERN.test(k) ||
            secrets.some((sec) => sec && String(v).includes(sec)),
        ),
      )
    const leakedInLogs = allConsoleLogs.some((line) => secrets.some((sec) => sec && String(line).includes(sec)))
    const leakedInBrowserDom =
      secrets.some((sec) => sec && scenario6Result.domText.includes(sec)) ||
      secrets.some((sec) => sec && scenario6Result.localStorageDump.includes(sec))
    const leakedInArtifacts = scanDirectoryForSecret(resolve('.playwright-cli'), secrets)

    if (leakedInProcessArgs || leakedInProcessEnv || leakedInLogs || leakedInBrowserDom || leakedInArtifacts) {
      throw new Error(
        `RC6-1 Security Violation: API key leaked! ` +
          JSON.stringify({ leakedInProcessArgs, leakedInProcessEnv, leakedInLogs, leakedInBrowserDom, leakedInArtifacts }),
      )
    }

    await runCli(['close'])
    return {
      mode,
      setup: JSON.parse(setupOut),
      securityAudit: {
        inProcessKeyInjectionOnly: true,
        spawnedProcessCallsChecked: allSpawnedArgs.length,
        leakedInProcessArgs,
        leakedInProcessEnv,
        leakedInLogs,
        leakedInBrowserDom,
        leakedInArtifacts,
      },
      scenario1_alternating_and_cross_reading: {
        proxiedRequestsCount: 4,
        allCarryMaxTokens400: true,
        doubaoRequestIncludedDeepSeekTurn1: true,
        deepSeekRound2IncludedDoubaoTurn2: true,
        replies: scenario1Ui.map((r) => ({ modelId: r.modelId, snippet: r.contentSnippet })),
      },
      scenario2_mid_stream_interjection_b03: {
        inFlightRequestAborted: interruptedReq.abortedByClient,
        interruptedMessageStatus: scenario2Result.interruptedStatus,
        newRoundIncludedInterjection: true,
      },
      scenario3_mid_stream_stop_button: {
        inFlightRequestAborted: stoppedReq.abortedByClient,
        stoppedMessageStatus: scenario3Result.stoppedStatus,
        haltedRemainingTurns: true,
      },
      scenario4_request_timeout: scenario4Result,
      scenario5_error_classification_and_redaction: {
        http401: errorResults.error_401,
        http402: errorResults.error_402,
        http429: errorResults.error_429,
        secretLeaked: false,
      },
      scenario6_cost_and_call_limit_fuse: {
        maxTokensPerCall: 400,
        fuseErrorCode: scenario6Result.errorCode,
        fuseErrorText: scenario6Result.errorText,
        extraUpstreamCallsFired: recordedProxyRequests.length - beforeScenario6Count,
      },
    }
  } finally {
    try {
      await runCli(['close'])
    } catch {
      // ignore
    }
    await server.close()
  }
}

async function main() {
  // Immediately consume and purge any secret environment variables from `process.env` before spawning esbuild or playwright-cli
  const consumed = consumeAndPurgeSecretEnv(process.env)
  const isSimulatedMode = process.argv.includes('--simulated')
  const deepseekModel = (process.env.DEEPSEEK_MODEL_ID || 'deepseek-flash').trim()
  const doubaoModel = (process.env.DOUBAO_MODEL_ID || 'doubao-seed-2-1-lite-260915').trim()

  if (isSimulatedMode) {
    logLine('================================================================================')
    logLine('Parallax V0.3 Full-Stack Application Harness (Simulated SSE Upstream Mode)')
    logLine('================================================================================')
    const { startLocalServer, KeyStore, plainSeal } = await loadServerBundle()
    const harnessReport = await runFullStackVerification({
      mode: 'simulated_harness',
      activeDeepseekKey: 'sk-simulated-harness-deepseek-secret-key-123456',
      activeDoubaoKey: 'ark-simulated-harness-doubao-secret-key-654321',
      extraCandidateSecrets: [consumed.deepseekKey, consumed.doubaoKey],
      deepseekModel,
      doubaoModel,
      startLocalServer,
      KeyStore,
      plainSeal,
    })
    logLine(JSON.stringify(harnessReport, null, 2))
    logLine('STATUS: PASS (SIMULATED_UPSTREAM_ONLY)')
    process.exit(0)
  }

  // Live Public Cloud API E2E Mode (`npm run test:real-api` without `--simulated`)
  let realDeepSeekKey = consumed.deepseekKey
  let realDoubaoKey = consumed.doubaoKey

  if (!realDeepSeekKey && process.stdin.isTTY && process.env.PROMPT_KEYS === '1') {
    realDeepSeekKey = await promptSecretHidden('请输入 DeepSeek 官方 API Key (隐藏回显，仅驻留内存，直接回车跳过): ')
  }
  if (!realDoubaoKey && process.stdin.isTTY && process.env.PROMPT_KEYS === '1') {
    realDoubaoKey = await promptSecretHidden('请输入 火山方舟豆包 API Key (隐藏回显，仅驻留内存，直接回车跳过): ')
  }

  if (!realDeepSeekKey || !realDoubaoKey) {
    logLine(
      JSON.stringify({
        suite: 'real_cloud_api_e2e',
        status: 'SKIP_NOT_TESTED',
        exitCode: 77,
        reason: 'Missing private DEEPSEEK_API_KEY or DOUBAO_ARK_API_KEY',
      }),
    )
    logLine('REAL_CLOUD_API_STATUS=SKIP_NOT_TESTED')
    // Exit with POSIX EX_SKIP (77) so CI / automated auditors NEVER mistake skipped cloud tests for PASS (0)
    process.exit(77)
  }

  logLine('================================================================================')
  logLine('Parallax V0.3 Live Cloud API Full-Stack Verification (DeepSeek & Volcengine Ark)')
  logLine('================================================================================')
  const { startLocalServer, KeyStore, plainSeal } = await loadServerBundle()
  const liveReport = await runFullStackVerification({
    mode: 'real_cloud_api',
    activeDeepseekKey: realDeepSeekKey,
    activeDoubaoKey: realDoubaoKey,
    deepseekModel,
    doubaoModel,
    startLocalServer,
    KeyStore,
    plainSeal,
  })
  logLine(JSON.stringify(liveReport, null, 2))
  logLine('REAL_CLOUD_API_STATUS=PASS')
  process.exit(0)
}

const isDirectEntry = Boolean(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
if (isDirectEntry) {
  main().catch((err) => {
    console.error('REAL_API_FULL_STACK_ERROR:', err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
