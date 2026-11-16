// `npm run serve`: runs the Parallax web app on this computer, with a local back
// end so every approved V0.1 provider works in the browser.
//
//   --port <n>      port to listen on (default 4747; binds strictly to 127.0.0.1)
//   --no-open       don't open the browser
//   --static <dir>  built web app to serve (default: dist/web)
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KeyStore } from '../main/backend'
import { startLocalServer } from './local-server'
import { openInBrowser, plainSeal as plain } from './system'

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function main() {
  const port = Number(argValue('--port') ?? process.env.PORT ?? 4747)
  const staticDir = resolve(argValue('--static') ?? join(__dirname, '..', 'web'))
  if (!existsSync(join(staticDir, 'index.html'))) {
    console.error(`No built web app in ${staticDir}. Run "npm run build:web" first (npm run serve does this for you).`)
    process.exit(1)
  }
  // Pure memory-only KeyStore in strict V0.1 mode: never creates or touches any disk directory or file.
  const keys = new KeyStore(':memory:', plain.seal, plain.unseal)
  await keys.load()
  await keys.loadFromEnv(process.env)

  let server
  try {
    server = await startLocalServer({ staticDir, port, keys, openUrl: openInBrowser })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Is Parallax already running? Otherwise pick another port with --port.`)
      process.exit(1)
    }
    throw err
  }
  console.log(`\nParallax 双 AI 群聊本地服务已启动: ${server.url}`)
  console.log('安全内存模式: API Key 仅保存在当前进程运行内存中，进程退出即自动销毁，磁盘零残留。')
  console.log('Press Ctrl+C to stop.\n')
  if (!process.argv.includes('--no-open')) await openInBrowser(server.url)

  const stop = () => {
    void server.close().then(() => process.exit(0))
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
