import { browser } from 'wxt/browser'
import { stamp, status, type Report } from './build'

export function mountDevIndicator(): void {
  const manifest = browser.runtime.getManifest()
  const extensionId = browser.runtime.id
  const host = document.createElement('div')
  host.id = 'gpk-dev-indicator'
  host.dataset.buildId = stamp.slice('gpk-build-'.length)
  host.style.cssText = 'position:fixed;right:8px;bottom:4px;z-index:2147483646'
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>
    :host {color-scheme:dark}
    details {font:12px/1.5 monospace;color:white;background:#171b23ed;padding:3px 9px;border-radius:8px}
    summary,button {cursor:pointer} summary {list-style:none}
    summary::before {content:"● ";color:var(--indicator)}
    button {font:inherit;border:0;background:#384457;color:white;border-radius:4px;padding:4px 8px}
    pre {font:inherit;max-width:80vw;white-space:pre-wrap;overflow-wrap:anywhere}
  </style><details><summary></summary><pre></pre><button>Reload extension + tab</button> <button>Copy info</button></details>`
  const summary = root.querySelector('summary')!
  const details = root.querySelector('pre')!
  const [reload, copy] = root.querySelectorAll('button')
  document.body.append(host)
  const id = stamp.slice('gpk-build-'.length)
  const time = new Date(Number(id.split('-')[0])).toLocaleTimeString('en-GB')
  let previous = ''
  let checking = false
  const check = async () => {
    if (checking || !host.isConnected) return
    checking = true
    let report: Report | undefined
    try {
      report = await browser.runtime.sendMessage({ type: 'gpk:dev:status' })
    } catch (error) {
      if (previous !== 'Disconnected') console.warn('[GPK DEV] Connection lost', error)
    } finally {
      checking = false
    }
    const state = status(stamp, report)
    const latest = report?.latest
    host.dataset.buildStatus = state
    host.style.setProperty('--indicator', {
      Current: '#60e6a9', 'Update ready': '#ffbd52', Disconnected: '#ff6969', Unknown: '#aaa',
    }[state])
    summary.textContent = `DEV ${time} · ${id.slice(-8)} · ${state}`
    details.textContent = [
      'Status      ' + state,
      'Extension   ' + extensionId + ' v' + manifest.version,
      'Content     ' + id,
      'Background  ' + (report?.background?.replace(/^gpk-build-/, '') ?? '?'),
      'Latest      ' + (latest?.builtAt ?? '?'),
      'Expected CS ' + (latest?.content ?? '?'),
      'Expected BG ' + (latest?.background ?? '?'),
      'Source      ' + (latest ? latest.mode + ' ' + latest.branch + ' ' + latest.commit + (latest.dirty ? ' dirty' : '') : '?'),
      'Shortcut    ' + (report?.shortcut || 'unassigned'),
    ].join('\n')
    if (previous !== state) console.info('[GPK DEV]', state, details.textContent)
    previous = state
  }
  copy.onclick = async event => {
    if (event.isTrusted) await navigator.clipboard.writeText(details.textContent ?? '')
  }
  reload.onclick = async event => {
    if (!event.isTrusted || !confirm('Reload the extension and this tab? Unsaved chats, drafts and quotes may be lost. WXT auto mode may refresh other matching tabs.')) return
    if (previous === 'Disconnected' || !browser.runtime.id) return location.reload()
    if (await browser.runtime.sendMessage({ type: 'gpk:dev:reload' })) {
      const timer = window.setInterval(() => {
        if (!browser.runtime.id) {
          clearInterval(timer)
          window.setTimeout(() => location.reload(), 450)
        }
      }, 150)
      window.setTimeout(() => clearInterval(timer), 5000)
    }
  }
  void check()
  window.setInterval(() => { if (!document.hidden && previous !== 'Disconnected') void check() }, 3500)
}
