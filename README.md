# 双 AI 群聊（DeepSeek × 豆包）V0.3

本项目基于 MIT 开源项目 [`Houchen181/parallax`](https://github.com/Houchen181/parallax)（锁定基准 Commit SHA: `eae0d3a307487cc31ec60f7ee93b2e25ae6c40e0`）深度定制与安全加固，面向中国大陆普通用户打造**像微信群日常闲聊一样自然、开箱即用的双 AI 群聊桌面与 Web 产品**。支持 **DeepSeek 2026 官方开放平台** 与 **火山方舟（豆包大模型 / 豆包智能体应用）** 同群上下文互读、发一句话自动交替接话、流式中途随时插话、真实服务识别默认头像与自由输入人设定制。

- **唯一正式源码交付包**：`dual-ai-chat-v0.3-final.zip`（根目录附全量逐文件 SHA-256 完整性清单 `MANIFEST.sha256`，已撤销冗余 `.tar.gz` 归档）。

---

## 一、V0.3 核心产品特性

1. **真实服务识别默认头像 + 安全自定义头像（本地静态打包、零外链请求）**
   - **默认识别图标（`src/renderer/src/lib/defaultAvatars.ts`）**：内置本地静态打包的 **DeepSeek 蓝色鲸鱼识别图标**（`default-deepseek`）与 **豆包可爱形象识别图标**（`default-doubao`），基于不可变 `providerId` / `modelId` / `id` 绑定，零外部网络请求（无任何 `http://` / `https://` 外链引用）。
   - **自定义安全头像上传（`src/renderer/src/lib/avatar.ts`）**：支持用户为任意 AI 群友上传自定义头像，严格执行 `PNG / JPEG / WebP` MIME 白名单、二进制文件头（Magic Bytes）校验、拒绝用户上传 SVG/外链、并通过 Canvas 居中裁剪重编码为 `128×128` 安全 Data URL（`<= 64KB`）本地持久化。
   - **改昵称不丢头像、重置不退化**：修改群昵称（如改为「毒舌老张」）不会丢失自定义头像；点击「恢复默认头像」时即使已改昵称，仍精准恢复为 DeepSeek 蓝鲸鱼或豆包默认识别图标，绝不退化为首字圆圈。

2. **自由输入人设（`freeformPersona`）与灵感快填**
   - 废除机械的多下拉框设定，在「群友资料与自由人设」弹窗中提供单一核心多行自由输入框 **「TA 的人设与相处方式（自由输入）」**（支持设定 TA 的脾气性格、说话口癖、捧场/互怼/倾听相处模式等）。
   - 内置 4 个一键灵感快填标签（`「嘴硬心软损友」`、`「夸夸群群主」`、`「人间清醒搭子」`、`「脑洞段子手」`）与回话长度切换（`短句快聊` / `自然适中` / `展开细聊`）。
   - 自动将旧版本缓存的 `character` / `style` / `systemPrompt` 无缝迁移至 `freeformPersona`，并在系统提示词中注入 `【核心人设与相处方式（自由设定）】` 与 `【身份诚实守卫】`（严禁伪造底层真实 `modelId`）。

3. **微信群式极简聊天主视图与默认自动双 AI 对话**
   - **发一句话自动开聊**：无需任何额外开关或机械按钮，用户在底部输入框发送一句话或点击空状态日常话题气泡，DeepSeek 与豆包即自动围绕用户话题交替接话、互相抛梗。
   - **自然节奏与成本护栏**：单次触发最多自动生成 **`MAX_AUTO_REPLIES_PER_TRIGGER = 6` 条 AI 回复**（2 位 AI × 3 轮交替互动），随后自然停下等待用户；群聊单条请求真实下发 **`"max_tokens": 400`**，单次请求超时自动中止（默认 `60 秒`），单会话累计自动调用安全熔断上限为 **`DEFAULT_MAX_SESSION_CALLS = 120` 次**。
   - **流式中途随时插话与停止（B-03 世代锁）**：在双 AI 流式对话期间，用户可随时点击「停止生成 (Esc)」或在输入框直接打字回车**插话发送**——系统通过 `runEpochs` 世代锁立即中止旧流、将半截消息标记为「已打断或停止本条回复」、彻底隔离迟到残余分片，并立即围绕用户新插话开启新一轮双 AI 互聊。

4. **DeepSeek 2026 与火山方舟（豆包 2.1）官方双模式直连**
   - **DeepSeek 官方开放平台 (`https://api.deepseek.com/v1`)**：预置 **`deepseek-flash`**（DeepSeek-V4.1-Flash 快速主力）与 **`deepseek-v4-pro`**（DeepSeek-V4-Pro-0813 深度旗舰）。
   - **火山方舟 · 豆包基础模型 API (`https://ark.cn-beijing.volces.com/api/v3`)**：直连 `/api/v3/chat/completions`，预置 **`doubao-seed-2-1-lite-260915`**（日常主力）、**`doubao-seed-2-1-pro-260915`**（深度旗舰）、`doubao-seed-1-6-250615`，并支持手动输入推理接入点 `ep-xxxx`（自动将历史 `2-0` 模型水合升级为 `2-1`）。
   - **火山方舟 · 豆包助手应用 API (`https://ark.cn-beijing.volces.com/api/v3/bots`)**：直连 `/api/v3/bots/chat/completions`，支持输入智能体应用 `bot-xxxx`。

---

## 二、核心安全防线（B-01 / B-02 / B-03）

1. **【B-01】官方服务商与目的主机严格白名单（`src/main/backend.ts`、`src/renderer/src/lib/keys.ts`、`src/renderer/src/lib/http.ts`）**
   - 仅允许已批准的官方服务商标识（`APPROVED_V01_PROVIDERS`: `deepseek`、`doubao-seed`、`doubao-bot`、`doubao`）。
   - `deepseek` 密钥仅允许通过 `https:` 发送至 **`api.deepseek.com`**；`doubao-*` 密钥仅允许通过 `https:` 发送至 **`ark.cn-beijing.volces.com`**。
   - 严厉拦截未知 `providerId`（如 `"other"`、`"openai"`）、无 `auth` 裸代理请求、非官方域名与明文 `http://`。

2. **【B-02】`127.0.0.1` 严格绑定与分级请求体大小限制（`src/server/local-server.ts`）**
   - 本地服务严格通过 `server.listen(options.port, '127.0.0.1', ...)` 绑定回环地址，绝不监听 `0.0.0.0`。
   - 强制校验 `Host` 头、`Origin` 头与 256-bit 随机令牌 `x-parallax-token`。
   - 实施分级请求体上限：普通管理接口（如 `POST /api/keys`）默认上限 **`64 KB`**（`DEFAULT_MAX_BODY_BYTES = 65536`）；多轮群聊流式代理接口（`POST /api/proxy`）默认上限 **`1 MB (1024 KB)`**（`DEFAULT_MAX_PROXY_BODY_BYTES = 1048576`），超限立即中断读取并返回 `HTTP 413 Payload Too Large`。

3. **纯内存会话密钥模式（Memory-Only KeyStore）与全链路脱敏**
   - 用户填入或通过环境变量加载的 API Key **仅驻留在当前运行进程内存中**，绝不写入 `api-keys.json` 或浏览器 `localStorage`，进程退出即自动销毁。
   - 聊天历史持久化（IndexedDB）、日志报错与 JSON 导出内置 `redactSecrets` / `scrubSessionSecrets`，自动将任何已配置密钥或 `sk-*` 凭证替换为 `[REDACTED_API_KEY]`。

---

## 三、本地运行、全栈联调测试与打包指南

### 1. 环境要求与安装依赖
- **Node.js `>= 22.0.0`**（推荐 Node.js 22 LTS），npm `>= 10`
```bash
# 若仅运行本地 Web 服务模式、无需下载 Electron 二进制包，可附加 ELECTRON_SKIP_BINARY_DOWNLOAD=1
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
```

### 2. 类型检查、单元测试与构建
```bash
# 1. 全量 TypeScript 严格类型检查
npm run typecheck

# 2. 运行全部 13 个测试文件 / 76 项 Vitest 单元与安全回归测试
npx vitest run --no-color

# 3. 生成应用图标 (build/icon.ico & build/icon.png) 并编译全量产物 (dist/renderer, dist/web, dist/main, dist/preload, dist/server)
npm run build
```

### 3. 启动本地安全群聊服务
```bash
# 一键构建并在 http://127.0.0.1:4747 启动本地安全服务
npm run serve

# 或在 3000 端口无头启动：
npm run serve:headless
```

### 4. 应用全栈模拟上游自检 vs 真实公网 API 联调验证（`scripts/verify-real-api-local.mjs`）
为严格区分“本地模拟上游全栈自检”与“真实公网云端 API 联调”，V0.3-RC6 将两者拆分为独立命令与独立退出码，并实施**进程内纯内存 `KeyStore.set(...)` 注入 + 子进程 `env` 环境变量白名单隔离机制**：
- **主进程启动即擦除敏感环境变量（`consumeAndPurgeSecretEnv`）**：脚本启动时将 `DEEPSEEK_API_KEY` 与 `DOUBAO_ARK_API_KEY` 读入私有局部变量后，立即执行 `delete process.env.DEEPSEEK_API_KEY` 与 `delete process.env.DOUBAO_ARK_API_KEY`，防止后续任何子进程（含 `esbuild` 与 `playwright-cli`）从 `process.env` 继承密钥。
- **子进程环境变量严格白名单（`SAFE_CHILD_ENV_ALLOWLIST` + `buildSanitizedChildEnv`）**：调用 `execFileAsync('playwright-cli', args, { env: childEnv, ... })` 时显式传入经白名单过滤的 `childEnv`（仅保留 `PATH`、`HOME`、`TMPDIR`、`DISPLAY`、`PLAYWRIGHT_BROWSERS_PATH` 等基础非敏感系统变量，并强制剔除匹配 `/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|DEEPSEEK|DOUBAO|ARK)/i` 的任何变量）。

1. **命令 A：本地模拟 SSE 上游的应用全栈 6 场景自检（`npm run test:stack-harness`）**
   ```bash
   npm run test:stack-harness
   # 等价于：node scripts/verify-real-api-local.mjs --simulated
   # 输出：STATUS: PASS (SIMULATED_UPSTREAM_ONLY)，退出码 0
   ```
   完整驱动真实 React 前端 + `local-server.ts` + `engine.ts` + `prompt.ts` + `/api/proxy` 验证 6 大核心场景（1. 双模型交替与互读上下文；2. 流式中途插话打断 `B-03`；3. 点击停止生成 `stop`；4. 单次请求超时保护 `request_timeout`；5. `401 / 402 AccountOverdueError / 429` 错误分类与密钥脱敏；6. `max_tokens: 400` 与 `maxSessionCalls` 会话熔断）以及全链路零密钥泄露自检（`leakedInProcessArgs: false, leakedInProcessEnv: false, leakedInLogs: false, leakedInBrowserDom: false, leakedInArtifacts: false`）。

2. **命令 B：真实公网 DeepSeek & 火山方舟 API 全栈联调（`npm run test:real-api`）**
   ```bash
   # 方式 1：交互式终端隐藏回显输入真实 API Key（推荐，不写入 shell history 或任何文件）
   PROMPT_KEYS=1 npm run test:real-api

   # 方式 2：通过进程内存环境变量传入真实 API Key（主进程读取后立即从 process.env 擦除，子进程零继承）
   DEEPSEEK_API_KEY="sk-..." DOUBAO_ARK_API_KEY="..." npm run test:real-api
   ```
   - **无私有密钥时的诚实跳过保证（POSIX `EX_SKIP = 77`）**：若未提供真实 `DEEPSEEK_API_KEY` 或 `DOUBAO_ARK_API_KEY`，`npm run test:real-api` 会输出 `{"suite":"real_cloud_api_e2e","status":"SKIP_NOT_TESTED","exitCode":77,...}` 与 `REAL_CLOUD_API_STATUS=SKIP_NOT_TESTED`，并**强制以非零退出码 `77` 退出**，绝不冒充 `PASS (0)`。
   - **有真实密钥时**：6 大场景直连 `https://api.deepseek.com` 与 `https://ark.cn-beijing.volces.com` 全部通过后，输出 `REAL_CLOUD_API_STATUS=PASS` 并以退出码 `0` 退出。

### 5. Chromium E2E 自动化验收与 Windows 桌面打包
```bash
# 运行 Playwright 真实浏览器端到端验收脚本（需本地服务运行于 http://127.0.0.1:3000）
npm run test:e2e

# 生成图标并构建 Windows x64 NSIS 安装程序 (release/Parallax-Setup-0.4.2.exe) 与解包目录 (release/win-unpacked/Parallax.exe)
npx electron-builder --win nsis --x64
```

---

## 四、Windows 10/11 宿主机 3 分钟标准化实机验收清单

由于自动化构建容器为 Linux 环境（无法启动 Windows 10/11 原生图形桌面内核），Windows 安装程序 `Parallax-Setup-0.4.2.exe` 已导出至 `/.aistudio/artifacts/Parallax-Setup-0.4.2.exe`（及 `release/Parallax-Setup-0.4.2.exe`）。请在 **Windows 10 / 11 (x64) 实机**上按以下 4 步完成最终桌面实机验收（耗时约 3 分钟）：

1. **步骤 1（安装与启动程序）**：
   - 从 Artifacts 下载并双击运行 `Parallax-Setup-0.4.2.exe` 完成安装（或直接双击 `release\win-unpacked\Parallax.exe`）。
   - **预期**：窗口正常弹出，任务栏图标为圆角蓝紫双气泡，顶部显示「双 AI 群聊讨论」，DeepSeek 蓝色鲸鱼默认头像与豆包形象默认头像清晰显示，无白屏或报错弹窗。
2. **步骤 2（配置密钥与真实双 AI 群聊）**：
   - 点击右上角「设置（齿轮图标）」-> 在「模型连接与密钥」中填入您的 DeepSeek API Key 与火山方舟（豆包 `doubao-seed-2-1-lite-260915`）API Key，点击「保存至内存」，再点击 **「一键切换当前群聊为真实 DeepSeek + 豆包」**。
   - 在底部输入框发送一句话（例如：`周末露营带什么最实用？`），观察 DeepSeek 与豆包自动交替流式回复，且第 2 位发言的豆包主动引用并回应第 1 位 DeepSeek 的观点；在流式输出中途输入一句插话回车，验证旧流立即标记为「已打断或停止本条回复」并围绕新插话继续对话。
3. **步骤 3（修改昵称/自定义头像并正常退出）**：
   - 点击顶部「群友资料与人设」，将一位 AI 群友昵称改为「毒舌老张」、输入自由人设并上传一张本地 PNG/JPG 头像，关闭弹窗后直接关闭 `Parallax.exe` 窗口退出程序。
4. **步骤 4（重新启动检查历史记录持久化与密钥零残留）**：
   - 再次双击启动 `Parallax.exe`。
   - **预期**：刚才的群聊历史消息、修改后的群昵称「毒舌老张」、自由人设及自定义头像完整恢复显示；打开「设置 -> 模型连接与密钥」，确认 API Key 状态为「未配置 API Key」（验证纯内存密钥在进程退出后 100% 销毁、磁盘零残留），且聊天记录中绝无任何明文密钥泄露。

---

## 五、开源许可证与品牌归属声明

- **开源协议**：本项目基于 [`Houchen181/parallax`](https://github.com/Houchen181/parallax) 衍生开发，遵循 **MIT License**（详见根目录 `LICENSE` 文件）。
- **服务识别图标与品牌归属声明**：本项目中用于区分 AI 群友服务来源的默认识别图标（蓝色鲸鱼视觉图形、豆包形象图形）仅用于帮助用户在群聊界面直观识别「DeepSeek」与「字节跳动豆包 / 火山方舟」对应的模型服务角色。相关名称、商标及品牌标识归其各自权利人所有；本项目为独立开源工具，非上述品牌官方合作出品。
