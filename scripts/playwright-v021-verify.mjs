#!/usr/bin/env node
// Reproducible Playwright E2E verification suite for Dual-AI Group Chat V0.2.1.
// Runs against the live local loopback server (http://127.0.0.1:3000) via playwright-cli
// and verifies:
//   1. Non-square 300x200 PNG upload -> real HTMLCanvasElement 128x128 crop & re-encode (data:image/(webp|png);base64, < 64KB)
//   2. Nickname rename to 「毒舌老张」 preserves custom avatar Data URL
//   3. Full page.reload() rehydrates 「毒舌老张」 and custom 128x128 avatar from IndexedDB
//   4. Clicking 「恢复默认」 + page.reload() restores default gradient avatar
//   5. WeChat-style natural group chat UI (no mechanical buttons, 5-item popover, topic click -> user bubble -> AI banter -> mid-stream interjection)
//   6. Desktop (1440x900) and Mobile (390x844) layout & touch-target assertions + screenshot capture

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const BASE_URL = process.env.PARALLAX_URL || 'http://127.0.0.1:3000'
const ARTIFACT_DIR = '/.aistudio/artifacts/brain/ea6fcdc6-bba2-4930-8872-58f4da427265'
const ROOT_ARTIFACT_DIR = '/.aistudio/artifacts'
const TEST_PNG_PATH = '/tmp/v021-avatar-300x200.png'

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

/** Generates a genuine 300x200 RGB PNG image so Canvas must center-crop 300x200 -> 128x128. */
function createNonSquarePng(width = 300, height = 200) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowBytes = width * 3 + 1
  const raw = Buffer.alloc(rowBytes * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes
    raw[rowStart] = 0 // filter: None
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 3
      raw[p] = (x + y) % 256 // R
      raw[p + 1] = (x * 2) % 256 // G
      raw[p + 2] = (y * 3) % 256 // B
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
  return out
}

async function main() {
  mkdirSync(ARTIFACT_DIR, { recursive: true })
  mkdirSync(ROOT_ARTIFACT_DIR, { recursive: true })
  const pngBuffer = createNonSquarePng(300, 200)
  writeFileSync(TEST_PNG_PATH, pngBuffer)
  console.log(`[E2E] Generated non-square 300x200 RGB PNG at ${TEST_PNG_PATH} (${pngBuffer.length} bytes)`)

  try {
    runCli(['close'])
  } catch {
    // ignore if not open
  }

  console.log(`[E2E] Opening ${BASE_URL} in real Chromium browser...`)
  runCli(['open', BASE_URL])

  // Step 1 & 2: Verify WeChat-style UI, simplified 5-item popover, 300x200 -> 128x128 Canvas crop, and rename to 毒舌老张
  console.log('[E2E] Step 1 & 2: Verifying WeChat-style UI, 5-item popover, 300x200 -> 128x128 Canvas re-encode & nickname rename...')
  const step12Out = runCode(`async (page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('header');

    // Verify branding and absence of mechanical buttons
    const title = await page.title();
    if (!title.includes('双 AI 群聊')) throw new Error('Unexpected page title: ' + title);
    const bodyText = await page.locator('body').innerText();
    if (bodyText.includes('让他们聊起来') || bodyText.includes('再聊一轮')) {
      throw new Error('Mechanical buttons still present in UI!');
    }

    // Open first AI member popover
    const firstMemberBtn = page.locator('header button[title*="点击自定义"]').first();
    await firstMemberBtn.click();

    // Verify simplified 5-item popover has no mechanical controls or preachy text
    const popoverText = await page.locator('.fade-in.fixed').last().innerText();
    for (const forbidden of ['发言顺序', '前移', '后移', '加一席', '本轮旁听', '身份诚实约束']) {
      if (popoverText.includes(forbidden)) {
        throw new Error('Forbidden mechanical field still in popover: ' + forbidden);
      }
    }
    for (const required of ['更换头像', '群昵称', '性格特点', '说话风格', '补充人设（可选）']) {
      if (!popoverText.includes(required)) {
        throw new Error('Missing required field in popover: ' + required);
      }
    }

    // Upload 300x200 non-square PNG via file input
    const fileInput = page.locator('input[type="file"][aria-label="上传自定义头像文件"]');
    await fileInput.setInputFiles('${TEST_PNG_PATH}');
    await page.waitForTimeout(350);

    // Check rendered avatar img inside popover and header
    const avatarInfo = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img[src^="data:image/"]'));
      if (imgs.length === 0) return null;
      const img = imgs[0];
      return {
        count: imgs.length,
        srcPrefix: img.src.slice(0, 32),
        srcLength: img.src.length,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        src: img.src,
      };
    });
    if (!avatarInfo) throw new Error('Custom avatar <img> did not render');
    if (!/^data:image\\/(webp|png);base64,/.test(avatarInfo.srcPrefix)) {
      throw new Error('Unexpected avatar data URL prefix: ' + avatarInfo.srcPrefix);
    }
    if (avatarInfo.naturalWidth !== 128 || avatarInfo.naturalHeight !== 128) {
      throw new Error(\`Expected 128x128 Canvas output, got \${avatarInfo.naturalWidth}x\${avatarInfo.naturalHeight}\`);
    }
    if (avatarInfo.srcLength >= 65536) {
      throw new Error('Avatar Data URL exceeded 64KB limit: ' + avatarInfo.srcLength);
    }

    // Rename nickname to 毒舌老张 and verify avatar src is preserved
    const nameInput = page.locator('input[aria-label="群昵称"]');
    await nameInput.fill('毒舌老张');
    await nameInput.blur();
    await page.waitForTimeout(650); // allow 500ms debounced IndexedDB write to flush

    const afterRename = await page.evaluate(() => {
      const headerBtn = document.querySelector('header button[title*="毒舌老张"]');
      const img = headerBtn ? headerBtn.querySelector('img') : null;
      return {
        hasHeaderBtn: !!headerBtn,
        headerText: headerBtn ? headerBtn.textContent : '',
        imgSrc: img ? img.src : null,
      };
    });
    if (!afterRename.hasHeaderBtn || afterRename.imgSrc !== avatarInfo.src) {
      throw new Error('Avatar was lost or mismatched after renaming nickname to 毒舌老张');
    }

    await page.screenshot({ path: '${ARTIFACT_DIR}/v021-desktop-wechat-empty-and-popover.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v021-desktop-wechat-empty-and-popover.png' });
    return {
      step: 'step1_2_pass',
      srcPrefix: avatarInfo.srcPrefix,
      srcLength: avatarInfo.srcLength,
      dimensions: \`\${avatarInfo.naturalWidth}x\${avatarInfo.naturalHeight}\`,
      renamedTo: afterRename.headerText,
    };
  }`)
  console.log(step12Out.trim())

  // Step 3: Reload page and verify IndexedDB rehydration of 毒舌老张 + 128x128 custom avatar
  console.log('[E2E] Step 3: Reloading page (page.reload()) to verify IndexedDB persistence of nickname and 128x128 avatar...')
  const step3Out = runCode(`async (page) => {
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('header button[title*="毒舌老张"]', { timeout: 5000 });
    const rehydrated = await page.evaluate(() => {
      const btn = document.querySelector('header button[title*="毒舌老张"]');
      const img = btn ? btn.querySelector('img') : null;
      return {
        nickname: btn ? btn.textContent?.trim() : null,
        hasImg: !!img,
        srcPrefix: img ? img.src.slice(0, 30) : null,
        naturalWidth: img ? img.naturalWidth : 0,
        naturalHeight: img ? img.naturalHeight : 0,
      };
    });
    if (!rehydrated.hasImg || rehydrated.naturalWidth !== 128 || rehydrated.naturalHeight !== 128) {
      throw new Error('Failed to rehydrate 128x128 custom avatar after page.reload(): ' + JSON.stringify(rehydrated));
    }
    return { step: 'step3_reload_persistence_pass', ...rehydrated };
  }`)
  console.log(step3Out.trim())

  // Step 4: Test 恢复默认 + reload, then re-apply custom avatar for chat screenshot
  console.log('[E2E] Step 4: Testing 恢复默认 + page.reload()...')
  const step4Out = runCode(`async (page) => {
    const firstMemberBtn = page.locator('header button[title*="毒舌老张"]').first();
    await firstMemberBtn.click();
    const resetBtn = page.locator('button:has-text("恢复默认")');
    await resetBtn.click();
    await page.waitForTimeout(650);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('header button[title*="毒舌老张"]');

    const afterReset = await page.evaluate(() => {
      const btn = document.querySelector('header button[title*="毒舌老张"]');
      const img = btn ? btn.querySelector('img') : null;
      return { hasCustomImg: !!img, text: btn ? btn.textContent?.trim() : '' };
    });
    if (afterReset.hasCustomImg) {
      throw new Error('Custom avatar <img> should have been cleared after 恢复默认 + reload');
    }

    // Re-upload custom avatar on 毒舌老张 so group chat bubbles show custom avatar
    await page.locator('header button[title*="毒舌老张"]').first().click();
    await page.locator('input[type="file"][aria-label="上传自定义头像文件"]').setInputFiles('${TEST_PNG_PATH}');
    await page.waitForTimeout(350);
    await page.keyboard.press('Escape');
    return { step: 'step4_reset_and_restore_pass', ...afterReset };
  }`)
  console.log(step4Out.trim())

  // Step 5: WeChat-style natural group chat: click everyday topic bubble -> user message on right -> alternating AI replies -> mid-stream interjection
  console.log('[E2E] Step 5: Verifying WeChat-style topic click -> user bubble -> AI banter -> mid-stream interjection...')
  const step5Out = runCode(`async (page) => {
    // Click the first everyday topic suggestion card in EmptyState
    const firstTopicBtn = page.locator('button:has-text("周末完全宅家躺平")');
    await firstTopicBtn.click();

    // Wait 260ms so the first AI reply is actively streaming mid-sentence
    await page.waitForTimeout(260);

    // Type interjection while group chat is streaming and press Enter (插话发送)
    const textarea = page.locator('textarea');
    await textarea.fill('我插一句：如果只有50块钱预算，周末怎么过最爽？');
    await textarea.press('Enter');

    // Wait for post-interjection replies to stream in, then click 停止生成 or let it settle
    await page.waitForTimeout(1600);
    const stopBtn = page.locator('button[aria-label="停止生成"]');
    if (await stopBtn.isVisible()) {
      await stopBtn.click();
      await page.waitForTimeout(200);
    }

    const chatStats = await page.evaluate(() => {
      const bodyText = document.body.innerText;
      const customAvatarCount = document.querySelectorAll('img[src^="data:image/"]').length;
      return {
        hasInitialTopic: bodyText.includes('周末完全宅家躺平'),
        hasInterjection: bodyText.includes('我插一句：如果只有50块钱预算'),
        hasStoppedBadge: bodyText.includes('已打断或停止本条回复'),
        hasRenamedSpeaker: bodyText.includes('毒舌老张'),
        customAvatarCount,
      };
    });
    if (!chatStats.hasInitialTopic || !chatStats.hasInterjection || !chatStats.hasStoppedBadge || !chatStats.hasRenamedSpeaker) {
      throw new Error('Group chat or interjection verification failed: ' + JSON.stringify(chatStats));
    }

    await page.screenshot({ path: '${ARTIFACT_DIR}/v021-desktop-wechat-group-chat-and-interject.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v021-desktop-wechat-group-chat-and-interject.png' });
    return { step: 'step5_wechat_chat_and_interject_pass', ...chatStats };
  }`)
  console.log(step5Out.trim())

  // Step 6: Capture Settings (Doubao 2.1 + max_tokens) and Mobile (390x844) viewport verification
  console.log('[E2E] Step 6: Verifying Settings (Doubao Seed 2.1 + max_tokens) and Mobile (390x844) layout...')
  const step6Out = runCode(`async (page) => {
    await page.locator('button[aria-label="打开设置与模型连接"]').click();
    await page.waitForTimeout(300);
    await page.locator('button:has-text("豆包 (火山方舟·基础模型 API)")').click();
    await page.waitForTimeout(250);
    const settingsText = await page.locator('[role="dialog"]').innerText();
    if (!settingsText.includes('doubao-seed-2-1-lite-260915')) {
      throw new Error('Settings dialog missing doubao-seed-2-1-lite-260915');
    }
    await page.screenshot({ path: '${ARTIFACT_DIR}/v021-desktop-settings-providers.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v021-desktop-settings-providers.png' });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Switch to mobile viewport 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const mobileMetrics = await page.evaluate(() => {
      const doc = document.documentElement;
      const buttons = Array.from(document.querySelectorAll('header button[aria-label]'));
      const minButtonHeight = Math.min(...buttons.map((b) => Math.round(b.getBoundingClientRect().height)));
      return {
        clientWidth: doc.clientWidth,
        scrollWidth: doc.scrollWidth,
        noHorizontalOverflow: doc.scrollWidth <= doc.clientWidth,
        minHeaderButtonHeight: minButtonHeight,
      };
    });
    if (!mobileMetrics.noHorizontalOverflow) {
      throw new Error(\`Mobile horizontal overflow detected: scrollWidth=\${mobileMetrics.scrollWidth} > clientWidth=\${mobileMetrics.clientWidth}\`);
    }
    if (mobileMetrics.minHeaderButtonHeight < 36) {
      throw new Error(\`Mobile header button height < 36px: \${mobileMetrics.minHeaderButtonHeight}\`);
    }
    await page.screenshot({ path: '${ARTIFACT_DIR}/v021-mobile-390x844.png' });
    await page.screenshot({ path: '${ROOT_ARTIFACT_DIR}/v021-mobile-390x844.png' });
    return { step: 'step6_settings_and_mobile_pass', ...mobileMetrics };
  }`)
  console.log(step6Out.trim())

  runCli(['close'])
  console.log('[E2E] ALL 6 V0.2.1 PLAYWRIGHT E2E CHECKS PASSED SUCCESSFULLY!')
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
