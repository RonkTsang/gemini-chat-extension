import { AccessBlocked, type Traffic } from './browser.ts'
import { appendFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type Status = 'passed' | 'failed' | 'blocked' | 'degraded' | 'skipped'
export interface Result {
  feature: string
  step: string
  status: Status
  durationMs: number
  screenshot?: string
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
  traffic?: Traffic
  blockedReason?: string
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

export type Capture = (filename: string) => Promise<void>

export function reporter(
  root: string, report: Report, diagnose: () => Promise<unknown>, notify?: Notify, capture?: Capture,
) {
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
        if (error instanceof AccessBlocked) {
          result.status = 'blocked'
          result.reason = error.message
        } else {
          result.status = 'failed'
          result.reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'assertion'
          result.evidence = await diagnose()
        }
        skip = step
      }
      if (capture && result.status !== 'blocked') {
        const filename = step + (result.status === 'passed' ? '' : '-' + result.status) + '.png'
        try {
          await capture(filename)
          result.screenshot = filename
        } catch {
          if (result.status === 'passed') {
            result.status = 'failed'
            result.reason = 'screenshot'
            skip = step
          }
        }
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

const labels = { passed: '通过', failed: '失败', blocked: '阻塞', skipped: '跳过', degraded: '降级' }
const titles: Record<string, string> = {
  account: '账号验证', environment: '运行环境', settings: '设置面板', 'bulk-delete': '批量删除 · 多选',
  outline: '对话大纲', 'outline.reload': '对话大纲 · 刷新', navigation: '提示词导航',
  layout: '聊天布局', theme: '主题', 'quick-follow': '快捷追问', 'chain-delete': '真实删除',
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export async function writeRunReport(dir: string, time: string, reports: Report[], durationMs: number): Promise<void> {
  const aliases = [...new Set(reports.map(r => r.alias))]
  const checks = reports.flatMap(r => r.checks)
  const traffic = { launches: 0, opens: 0, reloads: 0 }
  const events = new Set<string>()
  for (const report of reports) {
    if (!report.traffic) continue
    traffic.launches += report.traffic.launches
    traffic.opens += report.traffic.opens
    traffic.reloads += report.traffic.reloads
    for (const event of report.traffic.events) events.add(report.alias + ' · ' + event)
    if (report.blockedReason) events.add(report.alias + ' · ' + report.blockedReason)
  }
  const status = statusOf(checks)
  const counts = Object.entries(labels).map(([key, label]) => ({
    key, label, count: checks.filter(c => c.status === key).length,
  }))
  const badge = (s: Status) => `<b class="${s}">${labels[s]}</b>`
  const groups = new Map<string, { alias: string, mode: string, label: string, check: Result, files: string[] }[]>()
  for (const { mode, alias, checks } of reports) {
    const files = mode === 'quick-follow' ? await readdir(join(dir, alias, mode)) : []
    for (const check of checks) {
      const key = mode + ' / ' + check.feature
      const rows = groups.get(key) ?? []
      const images = check.screenshot ? [check.screenshot] : files.filter(file =>
        file.startsWith(check.step + '-') && /^[\w.-]+\.png$/.test(file))
      // Outline intentionally visits the last item twice.
      const visit = rows.filter(row => row.alias === alias && row.check.step === check.step).length + 1
      const label = visit === 1 ? check.step : check.step + ' · #' + visit
      rows.push({ alias, mode, label, check, files: images })
      groups.set(key, rows)
    }
  }

  const matrix: string[] = []
  const sections: string[] = []
  for (const [key, rows] of groups) {
    const id = 'group-' + sections.length
    const title = escapeHtml(titles[rows[0].check.feature] ?? rows[0].check.feature)
    const cells = aliases.map(alias => {
      const items = rows.filter(row => row.alias === alias).map(row => row.check)
      return `<td>${items.length ? badge(statusOf(items)) : '—'}</td>`
    })
    matrix.push(`<tr><td><a href="#${id}">${title}</a> <small>${escapeHtml(key)}</small></td>${cells.join('')}</tr>`)
    const steps = [...new Set(rows.map(row => row.label))].map(step => {
      const columns = aliases.map(alias => {
        const row = rows.find(r => r.alias === alias && r.label === step)
        if (!row) return '<article>—</article>'
        const { check, mode, files } = row
        const path = alias + '/' + mode + '/'
        const images = files.map(file => {
          const src = escapeHtml(path + file)
          return `<a href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" alt="${escapeHtml(file)}"></a>`
        })
        const evidence = check.evidence == null ? '' : `<details ${check.status === 'passed' ? '' : 'open'}>
          <summary>实测证据</summary><pre>${escapeHtml(JSON.stringify(check.evidence, null, 2))}</pre></details>`
        return `<article><a href="${path}report.json">${alias.replace('.', ':')}</a> · ${badge(check.status)}
          <small>${check.durationMs} ms</small> ${escapeHtml(check.reason ?? '')}${images.join('')}${evidence}</article>`
      })
      return `<h3>${escapeHtml(step)}</h3><div class="grid">${columns.join('')}</div>`
    })
    sections.push(`<section id="${id}"><a style="float:right" href="#top">回到总览 ↑</a>
      <h2>${title} <small>${escapeHtml(key)}</small></h2>${steps.join('')}</section>`)
  }
  const passed = checks.filter(check => check.status === 'passed').length
  const rate = checks.length ? (100 * passed / checks.length).toFixed(1) : '0'
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Gemini Power Kit · 真机回归</title><style>
body{background:#f5f7fa;color:#172436;margin:32px auto;padding:0 4%;max-width:1200px;font:16px/1.6 system-ui}
a{color:#2459ab;text-decoration:none}a:hover{text-decoration:underline}small{color:#57647a;font-weight:400}
table,article{background:white;border-radius:12px;width:100%;border-spacing:0}td,th{padding:9px 16px;text-align:left;border-bottom:1px solid #edf0f5}
section{margin:48px 0}h3{margin-bottom:6px;font-size:16px}b{color:#526175}.passed{color:#08754c}.failed{color:#ba2233}.blocked,.degraded{color:#9b5300}
.grid{display:grid;grid-template-columns:repeat(${aliases.length},minmax(300px,1fr));overflow:auto;gap:12px}
article{padding:14px;box-sizing:border-box;min-width:0}img{display:block;width:100%;max-width:880px;margin:12px auto;cursor:zoom-in}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}summary{cursor:pointer;color:#425670}
</style><body id="top"><small>GEMINI POWER KIT · ${time} · ${(durationMs / 1000).toFixed(1)} s · <a href="report.json">JSON</a></small>
<h1>真机回归　${badge(status)}</h1>
<small>扩展 ${escapeHtml(reports[0]?.version ?? '未知')} · Chromium ${escapeHtml(reports[0]?.browser ?? '未知')}</small>
<p>${reports.some(r => r.mode === 'chain-delete') ? '包含会话写入和真实删除' : '默认范围 · 不发送或删除会话'} · ${aliases.length} 个账号 · ${checks.length} 个检查点 · 通过率 ${rate}%</p>
<p>${counts.map(c => `<b class="${c.key}">${c.label} ${c.count}</b>`).join('　')}</p>
<p>浏览器启动 ${traffic.launches} 次 · 页面加载 ${traffic.opens + traffic.reloads} 次（打开 ${traffic.opens} 次，刷新 ${traffic.reloads} 次）</p>
<p>访问限制与验证事件　${escapeHtml([...events].join('，') || '无')}</p>
<table><tr><th>专项</th>${aliases.map(a => '<th>' + a.replace('.', ':') + '</th>').join('')}</tr>${matrix.join('')}</table>
<p><small>点击专项查看步骤，点击截图打开原图。账号链接打开该轮专项 JSON。通过率按全部检查点计算，含账号检查和跳过项。</small></p>
${sections.join('')}</body></html>`
  await writeFile(join(dir, 'report.json'), JSON.stringify({ time, durationMs, status, counts, traffic, reports }, null, 2), { mode: 0o600 })
  await writeFile(join(dir, 'index.html'), html, { mode: 0o600 })
}
