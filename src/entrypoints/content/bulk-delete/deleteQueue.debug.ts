import type { DeleteTarget } from './deleteQueue'

let originalRows: WeakMap<DeleteTarget, HTMLElement> | undefined
let forceFailure = false

export type DeleteTrace = (message: string, details?: Record<string, unknown>) => void

export function logBulkDelete(message: string, details?: Record<string, unknown>): void {
  console.debug(`[BulkDelete] ${message}`, details)
}

export function createDeleteTrace(step: number, target: DeleteTarget): DeleteTrace {
  return (message, details) => logBulkDelete(message, { step, target: target.key, ...details })
}

export function rememberOriginalRow(target: DeleteTarget, row: HTMLElement): void {
  originalRows ??= new WeakMap()
  originalRows.set(target, row)
}

export function getOriginalRow(target: DeleteTarget): HTMLElement | null {
  return originalRows?.get(target) ?? null
}

export function setDevForceBulkDeleteFailure(enabled: boolean): void {
  forceFailure = enabled
}

export function shouldForceBulkDeleteFailure(): boolean {
  return forceFailure
}
