#!/usr/bin/env node
// Reproducible Playwright E2E verification suite for Dual-AI Group Chat V0.3.
// Runs against the live local loopback server (http://127.0.0.1:3000) via playwright-cli
// and strictly verifies:
//   1. Default recognizable service icons (DeepSeek Blue Whale `default-deepseek` + Doubao Mascot `default-doubao`, zero external URLs)
//      + strict 6-turn alternating order `['default-deepseek', 'default-doubao', ...]`
//      + substantive cross-reading between DeepSeek and Doubao (all 6 replies distinct & non-empty)
//      + mid-stream user interjection (`我插一句：如果只有50块钱预算呢？`) sealing previous stream as stopped and generating new replies substantively addressing `50块钱预算` (`v03-1-default-icons-chat-desktop.png`)
//   2. Freeform persona modal (`participant-freeform-persona-input`), inspiration quick-fill tags, and minimal reply-length selector (`v03-2-freeform-persona-modal.png`)
//   3. Custom 300x200 PNG upload -> 128x128 Canvas re-encode (`data-avatar-kind="custom"`), nickname rename (`毒舌老张`) persistence across `page.reload()`, and reset to default restoring `default-deepseek` Blue Whale icon (`v03-3-custom-avatar-and-reset.png`)
//   4. Mobile Viewport (`390x844`, zero horizontal overflow, >= 36px touch targets) (`v03-4-mobile-wechat-ui.png`)
//   5. Settings & Brand Attribution Notice (`v03-5-settings-and-attribution.png`)

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const BASE_URL = process.env.PARALLAX_URL || 'http://127.0.0.1:3000'
const ARTIFACT_DIR = '/.aistudio/artifacts/brain/ea6fcdc6-bba2-4930-8872-58f4da427265'
const ROOT_ARTIFACT_DIR = '/.aistudio/artifacts'
const TEST_PNG_PATH = '/tmp/v03-avatar-300x200.png'

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function createNonSquarePng(width = 300, height = 200) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowBytes = width * 3 + 1
  const raw = Buffer.alloc(rowBytes * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes
    raw[rowStart] = 0
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 3
      raw[p] = (x + y) % 256
      raw[p + 1] = (x * 2) % 256
      raw[p + 2] = (y * 3) % 256
    }
  }
  const idat = deflateSync(raw)
  const iend = Buffer.alloc(0)
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', iend)])
}

function runCli(args) {
  return execFileSync('playwright-cli', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function runCode(fnBody) {
  const out = runCli(['run-code', fnBody])
  if (out.includes('### Error')) {
    throw new Error(`Playwright E2E step failed:\n${out}`)
  }
  const match = out.match(/### Result\s*\n([^\n]+)/)
  return match ? match[1].trim() : out.trim()
}

async function main() {
  mkdirSync(ARTIFACT_DIR, { recursive: true })
  mkdirSync(ROOT_ARTIFACT_DIR, { recursive: true })
  const pngBuffer = createNonSquarePng(300, 200)
  writeFileSync(TEST_PNG_PATH, pngBuffer)
  console.log(`[E2E V0.3] Generated 300x200 RGB PNG at ${TEST_PNG_PATH} (${pngBuffer.length} bytes)`)

  try {
    runCli(['close'])
  } catch {
    // ignore if not open
  }

  console.log(`[E2E V0.3] Opening ${BASE_URL} in real Chromium browser...`)
  runCli(['open', BASE_URL])

  // Step 1: Verify recognizable default service avatars, strict 6-reply alternating sequence, cross-reading content, and mid-stream interjection
  console.log('[E2E V0.3] Step 1: Verifying 6-turn alternating order, cross-reading content, and mid-stream interjection...')
  const step1Out = runCode(`async (page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('header');

    // Clear any prior IndexedDB state so we start fresh with default avatars
    await page.evaluate(async () => {
      const dbs = await window.indexedDB.databases();
      for (const db of dbs) {
        if (db.name) window.indexedDB.deleteDatabase(db.name);
      }
      window.localStorage.clear();
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="open-group-persona-btn"]');

    // Verify no mechanical buttons exist
    const bodyText = await page.locator('body').innerText();
    if (bodyText.includes('让他们聊起来') || bodyText.includes('再聊一轮')) {
      throw new Error('Deprecated mechanical buttons still present!');
    }

    // Verify default avatars in header and empty state are recognizable static SVG icons with zero external URLs
    const defaultAvatarCheck = await page.evaluate(() => {
      const dsImgs = Array.from(document.querySelectorAll('img[data-avatar-kind="default-deepseek"]'));
      const dbImgs = Array.from(document.querySelectorAll('img[data-avatar-kind="default-doubao"]'));
      const anyExternal = [...dsImgs, ...dbImgs].some((img) => /^https?:/i.test(img.getAttribute('src') || ''));
      return {
        deepseekDefaultCount: dsImgs.length,
        doubaoDefaultCount: dbImgs.length,
        anyExternal,
      };
    });
    if (defaultAvatarCheck.deepseekDefaultCount < 1 || defaultAvatarCheck.doubaoDefaultCount < 1 || defaultAvatarCheck.anyExternal) {
      throw new Error('Default service avatar check failed: ' + JSON.stringify(defaultAvatarCheck));
    }

    // 1. Click everyday topic bubble ("周末完全宅家躺平 vs 出门特种兵旅游，哪个才是真正的休息？")
    // and wait for the full 6-reply automatic dual-AI round to complete naturally
    await page.getByTestId('quick-topic-0').click();

    await page.waitForFunction(
      () => {
        const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
        return items.length === 6 && items.every((el) => el.getAttribute('data-message-status') === 'done');
      },
      null,
      { timeout: 25000 },
    );

    const round1Audit = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
      const replies = items.map((el, idx) => {
        const avatarImg = el.querySelector('img[data-avatar-kind]');
        const speakerName = el.querySelector('[data-testid="assistant-speaker-name"]')?.textContent?.trim() || '';
        const bubbleText = el.querySelector('[data-testid="assistant-message-bubble"]')?.innerText?.trim() || '';
        return {
          index: idx + 1,
          speakerName,
          avatarKind: avatarImg ? avatarImg.getAttribute('data-avatar-kind') : null,
          status: el.getAttribute('data-message-status'),
          contentLength: bubbleText.length,
          snippet: bubbleText.replace(/\\s+/g, ' ').slice(0, 68),
          fullText: bubbleText,
        };
      });
      return replies;
    });

    // Assertion 1: Strictly alternating avatar kinds across all 6 replies
    const expectedAvatarOrder = [
      'default-deepseek',
      'default-doubao',
      'default-deepseek',
      'default-doubao',
      'default-deepseek',
      'default-doubao',
    ];
    const actualAvatarOrder = round1Audit.map((r) => r.avatarKind);
    if (JSON.stringify(actualAvatarOrder) !== JSON.stringify(expectedAvatarOrder)) {
      throw new Error('Assertion 1 failed (Avatar alternating order mismatch): ' + JSON.stringify(actualAvatarOrder));
    }

    // Assertion 2: Substantive content & cross-reading verification
    const r1 = round1Audit[0].fullText;
    const r2 = round1Audit[1].fullText;
    if (!r1.includes('周末完全宅家躺平') || !r1.includes('模拟体验 · 填入 API Key 即可切换真实 DeepSeek 与豆包')) {
      throw new Error('Assertion 2a failed (Reply #1 missing topic keyword or simulation badge): ' + r1);
    }
    if (!r2.includes('DeepSeek') || !r2.includes('大脑后台功耗') || r1 === r2) {
      throw new Error('Assertion 2b failed (Reply #2 did not cross-read Reply #1): ' + r2);
    }
    const uniqueContents = new Set(round1Audit.map((r) => r.fullText));
    if (uniqueContents.size !== 6 || round1Audit.some((r) => r.contentLength < 40)) {
      throw new Error('Assertion 2c failed (Replies 1..6 are not all distinct and substantive): uniqueCount=' + uniqueContents.size);
    }

    // Assertion 3: Mid-stream interjection verification
    // Start a new user prompt and interject while the 7th assistant reply is mid-stream
    const textarea = page.locator('textarea');
    await textarea.fill('先聊聊深夜烧烤为什么那么香？');
    await textarea.press('Enter');

    // Wait until the 7th assistant message enters streaming state
    await page.waitForFunction(
      () => {
        const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
        return items.length === 7 && items[6].getAttribute('data-message-status') === 'streaming';
      },
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(220);

    // Send mid-stream user interjection!
    await textarea.fill('我插一句：如果只有50块钱预算呢？');
    await textarea.press('Enter');

    // Wait until the interrupted 7th reply is marked 'stopped' and at least 2 new replies after interjection finish ('done')
    await page.waitForFunction(
      () => {
        const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
        if (items.length < 9) return false;
        const msg7Stopped = items[6].getAttribute('data-message-status') === 'stopped';
        const msg8Done = items[7].getAttribute('data-message-status') === 'done';
        const msg9Done = items[8].getAttribute('data-message-status') === 'done';
        return msg7Stopped && msg8Done && msg9Done;
      },
      null,
      { timeout: 15000 },
    );

    // Stop remaining turns in the second round so we can inspect & screenshot cleanly
    const stopBtn = page.locator('button[aria-label="停止生成"]');
    if (await stopBtn.isVisible()) {
      await stopBtn.click();
      await page.waitForTimeout(200);
    }

    const interjectionAudit = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('[data-testid="assistant-message-item"]'));
      const interruptedItem = items[6];
      const postInterject1 = items[7];
      const postInterject2 = items[8];
      return {
        interruptedStatus: interruptedItem?.getAttribute('data-message-status'),
        interruptedHasStopNote: interruptedItem?.innerText.includes('已打断或停止本条回复') ?? false,
        postInterject1Avatar: postInterject1?.querySelector('img[data-avatar-kind]')?.getAttribute('data-avatar-kind'),
        postInterject1Snippet: postInterject1?.querySelector('[data-testid="assistant-message-bubble"]')?.innerText.replace(/\\s+/g, ' ').slice(0, 72) || '',
        postInterject2Avatar: postInterject2?.querySelector('img[data-avatar-kind]')?.getAttribute('data-avatar-kind'),
        postInterject2Snippet: postInterject2?.querySelector('[data-testid="assistant-message-bubble"]')?.innerText.replace(/\\s+/g, ' ').slice(0, 72) || '',
      };
    });

    if (
      interjectionAudit.interruptedStatus !== 'stopped' ||
      !interjectionAudit.interruptedHasStopNote ||
      !interjectionAudit.postInterject1Snippet.includes('50块钱预算') ||
      !interjectionAudit.postInterject2Snippet.includes('50块钱预算')
    ) {
      throw new Error('Assertion 3 failed (Mid-stream interjection did not stop old stream or address 50块钱预算): ' + JSON.stringify(interjectionAudit));
    }

    await page.screenshot({ path: '${ARTIFACT_DIR}/v03-1-default-icons-chat-desktop.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v03-1-default-icons-chat-desktop.png' });
    return {
      step: 'step1_default_icons_alternating_6_turns_and_interjection_pass',
      avatarOrder: actualAvatarOrder,
      uniqueRepliesCount: uniqueContents.size,
      round1Summaries: round1Audit.map((r) => ({ idx: r.index, speaker: r.speakerName, avatar: r.avatarKind, snippet: r.snippet })),
      interjectionAudit,
    };
  }`)
  console.log(step1Out.trim())

  // Step 2: Open Freeform Persona Modal & verify single freeform textarea + quick-fill inspiration tags
  console.log('[E2E V0.3] Step 2: Verifying Freeform Persona Modal & quick-fill inspiration tags...')
  const step2Out = runCode(`async (page) => {
    await page.getByTestId('open-group-persona-btn').click();
    await page.getByTestId('participant-persona-modal').waitFor({ state: 'visible' });

    const modalText = await page.getByTestId('participant-persona-modal').innerText();
    if (!modalText.includes('TA 的人设与相处方式（自由输入）')) {
      throw new Error('Missing freeform persona label in modal');
    }
    for (const oldField of ['性格特点', '补充人设（可选）']) {
      if (modalText.includes(oldField)) {
        throw new Error('Legacy mechanical field still present in modal: ' + oldField);
      }
    }

    const freeformInput = page.getByTestId('participant-freeform-persona-input');
    const initialPersona = await freeformInput.inputValue();
    if (initialPersona !== '') {
      throw new Error('Expected initial default freeformPersona to be empty string in V0.3.1, got: ' + initialPersona);
    }

    const currentModelText = await page.getByTestId('participant-current-model-id').innerText();
    if (!currentModelText.includes('当前调用模型:')) {
      throw new Error('Missing participant-current-model-id badge in modal: ' + currentModelText);
    }

    // Click an inspiration tag ("夸夸群群主") and verify it populates the freeform textarea
    await page.getByTestId('persona-preset-夸夸群群主').click();
    const afterPresetPersona = await freeformInput.inputValue();
    if (!afterPresetPersona.includes('头号捧场王')) {
      throw new Error('Inspiration preset did not populate freeform textarea: ' + afterPresetPersona);
    }

    await page.screenshot({ path: '${ARTIFACT_DIR}/v03-2-freeform-persona-modal.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v03-2-freeform-persona-modal.png' });
    return {
      step: 'step2_freeform_persona_modal_pass',
      initialPersonaLength: initialPersona.length,
      currentModelText,
      afterPresetPersonaPreview: afterPresetPersona.slice(0, 32),
    };
  }`)
  console.log(step2Out.trim())

  // Step 3: Upload custom 300x200 PNG -> 128x128 Canvas crop -> Rename to 毒舌老张 -> Reload -> Reset to default Blue Whale icon
  console.log('[E2E V0.3] Step 3: Verifying Custom Avatar upload (128x128), nickname rename persistence, and reset to Blue Whale default icon...')
  const step3Out = runCode(`async (page) => {
    const fileInput = page.getByTestId('participant-avatar-file-input');
    await fileInput.setInputFiles('${TEST_PNG_PATH}');
    await page.waitForTimeout(350);

    const nameInput = page.getByTestId('participant-nickname-input');
    await nameInput.fill('毒舌老张');
    await nameInput.blur();
    await page.waitForTimeout(650);

    // Verify custom avatar is rendered with data-avatar-kind="custom" and 128x128 dimensions
    const customCheck = await page.evaluate(() => {
      const customImgs = Array.from(document.querySelectorAll('img[data-avatar-kind="custom"]'));
      if (customImgs.length === 0) return null;
      const img = customImgs[0];
      return {
        customCount: customImgs.length,
        srcPrefix: img.src.slice(0, 30),
        srcLength: img.src.length,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      };
    });
    if (!customCheck || customCheck.naturalWidth !== 128 || customCheck.naturalHeight !== 128) {
      throw new Error('Custom 128x128 avatar check failed: ' + JSON.stringify(customCheck));
    }

    // Take Screenshot 3 showing custom avatar uploaded + renamed to 毒舌老张 + "恢复默认头像" button visible
    await page.screenshot({ path: '${ARTIFACT_DIR}/v03-3-custom-avatar-and-reset.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v03-3-custom-avatar-and-reset.png' });

    // Reload page and confirm both "毒舌老张" and custom avatar persisted in IndexedDB
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('open-group-persona-btn').click();
    await page.getByTestId('participant-persona-modal').waitFor({ state: 'visible' });

    const afterReload = await page.evaluate(() => {
      const nameVal = document.querySelector('[data-testid="participant-nickname-input"]')?.value;
      const customCount = document.querySelectorAll('img[data-avatar-kind="custom"]').length;
      return { nameVal, customCount };
    });
    if (afterReload.nameVal !== '毒舌老张' || afterReload.customCount < 1) {
      throw new Error('Reload persistence failed: ' + JSON.stringify(afterReload));
    }

    // Click "恢复默认头像" while nickname is still "毒舌老张" -> MUST restore Blue Whale icon (default-deepseek), never text initial!
    await page.getByTestId('participant-avatar-reset-btn').click();
    await page.waitForTimeout(650);
    await page.reload({ waitUntil: 'networkidle' });

    const afterResetAndReload = await page.evaluate(() => {
      const customCount = document.querySelectorAll('img[data-avatar-kind="custom"]').length;
      const dsDefaultCount = document.querySelectorAll('img[data-avatar-kind="default-deepseek"]').length;
      const fallbackCount = document.querySelectorAll('[data-avatar-kind="fallback"]').length;
      const bodyText = document.body.innerText;
      return {
        customCount,
        dsDefaultCount,
        fallbackCount,
        stillNamedLaoZhang: bodyText.includes('毒舌老张'),
      };
    });
    if (afterResetAndReload.customCount !== 0 || afterResetAndReload.dsDefaultCount < 1 || afterResetAndReload.fallbackCount !== 0 || !afterResetAndReload.stillNamedLaoZhang) {
      throw new Error('Reset to default service icon failed: ' + JSON.stringify(afterResetAndReload));
    }

    return {
      step: 'step3_custom_avatar_and_reset_pass',
      customCheck,
      afterReload,
      afterResetAndReload,
    };
  }`)
  console.log(step3Out.trim())

  // Step 4: Mobile viewport (390x844) WeChat UI layout & touch targets
  console.log('[E2E V0.3] Step 4: Verifying Mobile Viewport (390x844) WeChat UI layout...')
  const step4Out = runCode(`async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    // Close mobile sidebar drawer if open so the full mobile WeChat chat pane is visible
    const closeSidebarBtn = page.locator('button[aria-label*="收起侧边栏"]');
    if (await closeSidebarBtn.isVisible()) {
      await closeSidebarBtn.click();
      await page.waitForTimeout(200);
    }

    const mobileAudit = await page.evaluate(() => {
      const doc = document.documentElement;
      const visibleHeaderBtns = Array.from(document.querySelectorAll('header button[aria-label]')).filter(
        (b) => b.getBoundingClientRect().height > 0,
      );
      const minHeaderBtnHeight = Math.min(...visibleHeaderBtns.map((b) => Math.round(b.getBoundingClientRect().height)));
      return {
        clientWidth: doc.clientWidth,
        scrollWidth: doc.scrollWidth,
        noHorizontalOverflow: doc.scrollWidth <= doc.clientWidth,
        minHeaderBtnHeight,
      };
    });
    if (!mobileAudit.noHorizontalOverflow || mobileAudit.minHeaderBtnHeight < 36) {
      throw new Error('Mobile layout check failed: ' + JSON.stringify(mobileAudit));
    }

    await page.screenshot({ path: '${ARTIFACT_DIR}/v03-4-mobile-wechat-ui.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v03-4-mobile-wechat-ui.png' });
    return { step: 'step4_mobile_wechat_ui_pass', ...mobileAudit };
  }`)
  console.log(step4Out.trim())

  // Step 5: Desktop Settings & Brand Attribution Notice screenshot
  console.log('[E2E V0.3] Step 5: Verifying Settings & Brand Attribution Notice...')
  const step5Out = runCode(`async (page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(200);
    await page.locator('button[aria-label="打开设置与模型连接"]').click();
    await page.waitForTimeout(250);
    await page.locator('button:has-text("关于")').click();
    await page.getByTestId('brand-attribution-notice').waitFor({ state: 'visible' });

    const aboutText = await page.getByTestId('about-tab-content').innerText();
    if (!aboutText.includes('服务识别图标与品牌归属声明') || !aboutText.includes('蓝色鲸鱼') || !aboutText.includes('非上述品牌官方合作出品')) {
      throw new Error('Missing expected brand attribution text in AboutTab');
    }

    await page.screenshot({ path: '${ARTIFACT_DIR}/v03-5-settings-and-attribution.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v03-5-settings-and-attribution.png' });
    return { step: 'step5_settings_and_attribution_pass', verifiedAttribution: true };
  }`)
  console.log(step5Out.trim())

  runCli(['close'])
  console.log('[E2E V0.3] ALL 5 V0.3 PLAYWRIGHT E2E STEPS & SCREENSHOTS PASSED SUCCESSFULLY!')
}

main().catch((err) => {
  console.error(err)
  try {
    runCli(['close'])
  } catch {
    // ignore
  }
  process.exit(1)
})
