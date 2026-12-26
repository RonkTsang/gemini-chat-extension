export const stamp = 'gpk-build-TIMESTAMPHERE-RANDOMID'
export type BuildInfo = {
  content: string
  background: string
  mode: 'manual' | 'auto'
  builtAt: string
  branch: string
  commit: string
  dirty: boolean
}
export type Report = { background: string, latest?: BuildInfo, shortcut?: string }
export function status(content: string, report?: Report) {
  if (!report) return 'Disconnected'
  if (!report.latest?.content || !report.latest.background) return 'Unknown'
  return content === 'gpk-build-' + report.latest.content && report.background === 'gpk-build-' + report.latest.background
    ? 'Current' : 'Update ready'
}
