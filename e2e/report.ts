import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type Status = 'passed' | 'failed' | 'blocked' | 'degraded' | 'skipped'
export interface Result {
  feature: string
  step: string
  status: Status
  durationMs: number
  reason?: string
  evidence?: unknown
}
export interface Report {
  mode: string
  alias: string
  time: string
  version?: string
  browser?: string
  identity?: string
  checks: Result[]
}
export interface Outcome {
  status: 'passed' | 'blocked' | 'degraded'
  reason?: string
  evidence?: unknown
  stop?: boolean
}
export type Step = readonly [string, () => Promise<void | Outcome>]
export type Notify = (event: Pick<Report, 'alias' | 'mode' | 'time' | 'version' | 'browser'> & Result) => Promise<void>

export function statusOf(results: Result[]): Status {
  const priority: Status[] = ['failed', 'blocked', 'degraded', 'skipped']
  return priority.find(status => results.some(item => item.status === status))
    ?? (results.length ? 'passed' : 'skipped')
}

export function reporter(root: string, report: Report, diagnose: () => Promise<unknown>, notify?: Notify) {
  const { time, alias, mode, checks } = report
  const prefix = join(root, mode + '-' + alias)
  const day = new Date(time).toLocaleDateString('sv-SE')
  const daily = join(root, day + (mode === 'fixture' || mode === 'modern' || mode === 'public-sample' || mode === 'preview' ? '-fixture' : '-live'))

  async function record(result: Result): Promise<void> {
    checks.push(result)
    if (result.status !== 'failed') return
    const event = { time, alias, mode, version: report.version, browser: report.browser, ...result }
    await appendFile(daily + '.alerts.jsonl', JSON.stringify(event) + '\n', { mode: 0o600 })
    await notify?.(event)
  }

  async function suite(feature: string, steps: Step[], unavailable?: string): Promise<void> {
    let skip = unavailable
    for (const [step, run] of steps) {
      if (skip) {
        checks.push({ feature, step, status: unavailable ? 'blocked' : 'skipped', reason: skip, durationMs: 0 })
        continue
      }
      const started = Date.now()
      const result: Result = { feature, step, status: 'passed', durationMs: 0 }
      try {
        const outcome = await run()
        if (outcome) {
          result.status = outcome.status
          result.reason = outcome.reason
          result.evidence = outcome.evidence
          if (outcome.stop) skip = step
        }
      } catch (error) {
        result.status = 'failed'
        result.reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'assertion'
        result.evidence = await diagnose()
        skip = step
      }
      result.durationMs = Date.now() - started
      await record(result)
    }
  }

  async function finish(): Promise<Status> {
    const status = statusOf(checks)
    const features = [...new Set(checks.map(check => check.feature))].map(feature => {
      const rows = checks.filter(check => check.feature === feature)
      const issues = rows.filter(row => row.status !== 'passed')
      return {
        feature,
        status: statusOf(rows),
        durationMs: rows.reduce((total, row) => total + row.durationMs, 0),
        issues: issues.map(row => row.step + '=' + row.status + (row.reason ? '(' + row.reason + ')' : '')),
      }
    })
    const summary = { ...report, durationMs: Date.now() - Date.parse(time), status, features }
    const json = JSON.stringify(summary, null, 2)
    console.log(JSON.stringify({ ...summary, checks: undefined }))
    if (status !== 'passed') {
      await writeFile(prefix + '.failure.json', json, { mode: 0o600 })
    }
    await writeFile(prefix + '.json', json, { mode: 0o600 })
    const lines = features.map(item => '- ' + item.feature + ' **' + item.status + '** ' + item.issues.join(', '))
    await appendFile(daily + '.md', '\n## ' + time + ' · ' + mode + ' · ' + alias + ' · ' +
      (report.version ?? '?') + ' · ' + summary.durationMs + 'ms\n\n' + lines.join('\n') + '\n', { mode: 0o600 })
    return status
  }
  return { suite, finish }
}
