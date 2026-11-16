# Dependency & Supply-Chain Security Audit Report (`SECURITY_AUDIT.md`)

- **Project**: Dual-AI Group Chat (`parallax` V0.3-RC5)
- **Baseline Upstream**: `Houchen181/parallax` (`eae0d3a307487cc31ec60f7ee93b2e25ae6c40e0`)
- **Audit Scope**: Production bundle (`dist/renderer`, `dist/web`, `dist/main/index.js`, `dist/preload/index.js`, `dist/server/cli.js`), Windows desktop installer (`release/Parallax-Setup-0.4.2.exe` / `release/win-unpacked/Parallax.exe`), and full `package-lock.json` dependency tree (`npm audit --omit=dev` and full `npm audit`).

---

## 1. Executive Summary: Before vs. After Remediation

| Audit Scope | Command | V0.3-RC4 (Before Fix) | V0.3-RC5 (After Fix) | Exit Code |
| :--- | :--- | :--- | :--- | :--- |
| **Production Runtime Dependencies** | `npm audit --omit=dev` | **0 vulnerabilities** (0 low, 0 moderate, 0 high, 0 critical) | **0 vulnerabilities** (0 low, 0 moderate, 0 high, 0 critical) | `0` |
| **Full Dependency Tree (including `devDependencies` & packaging toolchain)** | `npm audit` | **29 vulnerabilities** (7 low, 13 moderate, 9 high, 0 critical) | **0 vulnerabilities** (0 low, 0 moderate, 0 high, 0 critical) | `0` |

### Key Architectural Fact on Distribution Boundary
1. **Zero `node_modules` Shipped in Release Binaries**:
   - The renderer UI (`dist/renderer` & `dist/web`) is statically bundled by Vite, and the Electron main/preload/CLI entry points (`dist/main/index.js`, `dist/preload/index.js`, `dist/server/cli.js`) are statically bundled by `esbuild` (`scripts/build-electron.mjs`) targeting Node.js built-in modules (`node:http`, `node:fs`, `node:crypto`, etc.).
   - In `electron-builder.yml`, `files` only packages `dist/main/**/*`, `dist/preload/**/*`, `dist/renderer/**/*`, and `package.json` (`no node modules returned while searching directories`).
2. **100% Vulnerability Elimination via Direct Upgrades & Targeted `overrides`**:
   - By upgrading direct `devDependencies` (`electron` `^45.3.2`, `vite` `^8.3.8`, `zod` `^4.6.7`, `@modelcontextprotocol/sdk` `^1.32.2`) and pinning patched transitive versions in `package.json` `"overrides"`, all **29 advisory findings** across both bundled libraries and CLI build tools have been reduced to **0 vulnerabilities** (`found 0 vulnerabilities`, `AUDIT_EXIT=0`).

---

## 2. Per-Package Vulnerability Inventory, Bundle Impact & Remediation Evidence

The table below accounts for every single advisory reported in V0.3-RC4 (all 29 packages), its dependency chain, whether any code from that package enters `dist/` or `Parallax.exe`, and the exact version pin applied in V0.3-RC5:

| # | Package Name | Severity (RC4) | Dependency Chain | Enters `dist/` or `Parallax.exe`? | V0.3-RC5 Remediation & Verification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `electron` | High | Direct `devDependency` (`electron`) | **Yes** (Electron desktop runtime shell in `Parallax.exe`) | Upgraded `"electron": "^45.3.2"` in `devDependencies` (`0` advisories). |
| 2 | `vite` | High | Direct `devDependency` (`vite` dev server & bundler) | **No** (Build/dev CLI only; dev server bound to `127.0.0.1`) | Upgraded `"vite": "^8.3.8"` in `devDependencies` (`0` advisories). |
| 3 | `zod` | High | Direct `devDependency` & `@anthropic-ai/mcpb -> zod` | **No** (Used only in MCP plugin build, not in `dist/main` or `dist/renderer`) | Upgraded `"zod": "^4.6.7"` + `"overrides": { "zod": "^4.6.7" }` (`0` advisories). |
| 4 | `@anthropic-ai/mcpb` | High | Direct `devDependency` (transitively via `zod < 4.6.6` & `node-forge`) | **No** (CLI packaging tool for `.mcpb` only) | Remediated by overriding transitive `"zod": "^4.6.7"` and `"node-forge": "^1.4.3"` (`0` advisories). |
| 5 | `node-forge` | High | `@anthropic-ai/mcpb -> node-forge` | **No** (CLI packaging tool only) | Pinned `"node-forge": "^1.4.3"` in `"overrides"` (`0` advisories). |
| 6 | `@modelcontextprotocol/sdk` | High | Direct `devDependency` | **No** (MCP stdio server only, not in desktop/web app) | Upgraded `"@modelcontextprotocol/sdk": "^1.32.2"` (`0` advisories). |
| 7 | `body-parser` | High | `@modelcontextprotocol/sdk -> express -> body-parser` | **No** (`local-server.ts` uses native Node `req` stream with 64KB/1MB cap, not `body-parser`) | Pinned `"body-parser": "^2.4.0"` in `"overrides"` (`0` advisories). |
| 8 | `tmp` | High | `@anthropic-ai/mcpb -> @inquirer/prompts -> external-editor -> tmp` | **No** (Interactive CLI prompt helper only) | Pinned `"tmp": "^0.2.7"` in `"overrides"` (`0` advisories). |
| 9 | `undici` | High | `electron-builder -> node-gyp -> undici` | **No** (Build-time native rebuild helper only) | Pinned `"undici": "^8.12.4"` in `"overrides"` (`0` advisories). |
| 10 | `hono` | Moderate | `@modelcontextprotocol/sdk -> hono` | **No** (Not used by `local-server.ts` or renderer) | Pinned `"hono": "^4.13.18"` in `"overrides"` (`0` advisories). |
| 11 | `@hono/node-server` | Moderate | `@modelcontextprotocol/sdk -> @hono/node-server` | **No** (Not used by `local-server.ts` or renderer) | Pinned `"@hono/node-server": "^2.1.8"` in `"overrides"` (`0` advisories). |
| 12 | `fast-uri` | Moderate | `@modelcontextprotocol/sdk -> ajv -> fast-uri` | **No** (Not bundled into `dist/renderer` or `dist/main`) | Pinned `"fast-uri": "^4.2.3"` in `"overrides"` (`0` advisories). |
| 13 | `ip-address` | Moderate | `electron-builder -> socks -> ip-address` | **No** (Build-time proxy helper in `electron-builder` CLI only) | Pinned `"ip-address": "^10.7.6"` in `"overrides"` (`0` advisories). |
| 14 | `qs` | Moderate | `@modelcontextprotocol/sdk -> express -> qs` | **No** (Not bundled into `dist/renderer` or `dist/main`) | Pinned `"qs": "^6.17.1"` in `"overrides"` (`0` advisories). |
| 15 | `postcss-selector-parser` | Moderate | `@tailwindcss/typography -> postcss-selector-parser` | **No** (Compile-time CSS selector parser only) | Pinned `"postcss-selector-parser": "^7.2.1"` in `"overrides"` (`0` advisories). |
| 16 | `@tailwindcss/typography` | Moderate | Direct `devDependency` (transitively via `postcss-selector-parser < 6.1.5`) | **No** (Compile-time Tailwind CSS plugin only) | Remediated via `"postcss-selector-parser": "^7.2.1"` override (`0` advisories). |
| 17 | `minimatch` | Moderate | `electron-builder -> app-builder-lib -> @electron/universal -> minimatch` | **No** (Build-time file globber in `electron-builder` only) | Pinned `"minimatch": "^11.0.8"` in `"overrides"` (`0` advisories). |
| 18 | `@electron/universal` | Moderate | `electron-builder -> app-builder-lib -> @electron/universal` (via `minimatch`) | **No** (macOS universal binary combiner CLI only) | Remediated via `"minimatch": "^11.0.8"` override (`0` advisories). |
| 19 | `app-builder-lib` | Moderate | `electron-builder -> app-builder-lib` (via `minimatch`) | **No** (Build-time packager library only) | Remediated via `"minimatch": "^11.0.8"` override (`0` advisories). |
| 20 | `dmg-builder` | Moderate | `electron-builder -> dmg-builder` (via `app-builder-lib`) | **No** (macOS DMG packager library only) | Remediated via `"minimatch": "^11.0.8"` override (`0` advisories). |
| 21 | `electron-builder` | Moderate | Direct `devDependency` (via `app-builder-lib` / `minimatch`) | **No** (Developer packaging CLI only) | Remediated via `"minimatch": "^11.0.8"` override (`0` advisories). |
| 22 | `electron-builder-squirrel-windows` | Moderate | `electron-builder -> electron-builder-squirrel-windows` (via `app-builder-lib`) | **No** (Squirrel packager helper only; project uses NSIS target) | Remediated via `"minimatch": "^11.0.8"` override (`0` advisories). |
| 23 | `katex` | Low | `rehype-katex -> katex` & `remark-math -> micromark-extension-math -> katex` | **Yes** (Bundled in `dist/renderer` for math rendering with `trust: false` default) | Pinned `"katex": "^0.18.10"` in `"overrides"` so nested copies unify on `0.18.10` (`0` advisories). |
| 24 | `micromark-extension-math` | Low | `remark-math -> micromark-extension-math` (via nested `katex`) | **Yes** (Bundled in `dist/renderer` for Markdown math syntax) | Remediated via `"katex": "^0.18.10"` override (`0` advisories). |
| 25 | `rehype-katex` | Low | Direct `devDependency` (via nested `katex`) | **Yes** (Bundled in `dist/renderer` for Markdown math rendering) | Remediated via `"katex": "^0.18.10"` override (`0` advisories). |
| 26 | `remark-math` | Low | Direct `devDependency` (via `micromark-extension-math`) | **Yes** (Bundled in `dist/renderer` for Markdown math parsing) | Remediated via `"katex": "^0.18.10"` override (`0` advisories). |
| 27 | `external-editor` | Low | `@anthropic-ai/mcpb -> @inquirer/prompts -> external-editor` (via `tmp`) | **No** (CLI prompt helper only) | Remediated via `"tmp": "^0.2.7"` override (`0` advisories). |
| 28 | `@inquirer/editor` | Low | `@anthropic-ai/mcpb -> @inquirer/prompts -> @inquirer/editor` (via `external-editor`) | **No** (CLI prompt helper only) | Remediated via `"tmp": "^0.2.7"` override (`0` advisories). |
| 29 | `@inquirer/prompts` | Low | `@anthropic-ai/mcpb -> @inquirer/prompts` (via `@inquirer/editor`) | **No** (CLI prompt helper only) | Remediated via `"tmp": "^0.2.7"` override (`0` advisories). |

---

## 3. Verification Commands & Regression Results

```bash
# 1. Production runtime audit
npm audit --omit=dev
# -> found 0 vulnerabilities (exit code 0)

# 2. Full repository audit (including devDependencies & build toolchain)
npm audit
# -> found 0 vulnerabilities (exit code 0)

# 3. Full regression verification after dependency convergence
npm run typecheck          # -> TYPECHECK_EXIT=0
npx vitest run --no-color  # -> 13 test files, 75 passed (75), VITEST_EXIT=0
npm run build              # -> BUILD_EXIT=0
npm run test:e2e           # -> E2E_EXIT=0
npm run test:stack-harness # -> STACK_HARNESS_EXIT=0 (STATUS: PASS (SIMULATED_UPSTREAM_ONLY))
npm run test:real-api      # -> REAL_API_EXIT=77 (REAL_CLOUD_API_STATUS=SKIP_NOT_TESTED when no private keys)
npx electron-builder --win nsis --x64 # -> NSIS_EXIT=0 (release/Parallax-Setup-0.4.2.exe)
```
