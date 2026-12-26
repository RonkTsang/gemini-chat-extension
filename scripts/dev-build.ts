import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const manual = process.env.GPK_MANUAL === '1'
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

export function emitBuildInfo(dir: string): void {
  const readId = (path: string) => {
    const id = readFileSync(join(dir, path), 'utf8').match(/gpk-build-(\d{13}-[a-f0-9]{8})/)?.[1]
    if (!id) throw new Error('Missing dev stamp in ' + path)
    return id
  }
  const info = {
    content: readId('content-scripts/content.js'),
    background: readId('background.js'),
    branch: git('branch', '--show-current') || 'detached',
    commit: git('rev-parse', '--short', 'HEAD'),
    dirty: Boolean(git('status', '--porcelain')),
    mode: manual ? 'manual' : 'auto',
    builtAt: new Date().toISOString(),
  }
  const path = join(dir, 'gpk-dev.json')
  writeFileSync(path + '.tmp', JSON.stringify(info))
  renameSync(path + '.tmp', path)
  console.info('[GPK DEV]', info)
}

export function stampChunk(code: string) {
  if (!code.includes('gpk-build-TIMESTAMPHERE-RANDOMID')) return null
  // Same-length substitution preserves source map columns.
  const id = Date.now() + '-' + randomUUID().slice(0, 8)
  return { code: code.replaceAll('gpk-build-TIMESTAMPHERE-RANDOMID', 'gpk-build-' + id), map: null }
}
