import { watch, watchFile } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'

const target = '.output/chrome-mv3-manual'
const stage = target + '-stage'
let busy = false
let queued = false
let timer
async function build() {
  if (busy) {
    queued = true
    return
  }
  busy = true
  const child = spawn('pnpm', ['exec', 'wxt', 'build', '-m', 'development'], {
    env: { ...process.env, GPK_MANUAL: '1' }, stdio: 'inherit',
  })
  const code = await new Promise(resolve => child.once('exit', resolve))
  if (code === 0) {
    // Publish only complete builds. Keep the last good directory on compiler errors.
    await rm(target + '-previous', { recursive: true, force: true })
    await rename(target, target + '-previous').catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    await rename(stage, target)
    console.info('[GPK DEV] Ready to reload', target)
  } else {
    console.error('[GPK DEV] Build failed, keeping previous output')
    process.exitCode = 1
  }
  busy = false
  if (queued) {
    queued = false
    await build()
  }
}
if (!process.argv.includes('--once')) {
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(build, 350)
  }
  for (const path of ['src', 'public', 'scripts']) {
    watch(path, { recursive: true }, schedule)
  }
  // macOS may report config reads during WXT builds as change events.
  for (const path of ['wxt.config.ts', 'package.json', 'tsconfig.json']) {
    watchFile(path, { interval: 500 }, (current, previous) => {
      if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) schedule()
    })
  }
}
await build()
