import { browser } from 'wxt/browser'

import { browserSyncChunkSchema, browserSyncManifestSchema, folderDeviceIdSchema, parseBrowserSyncManifest } from '@/domain/folder/schemas'
import { BROWSER_SYNC_SCHEMA_VERSION, LEGACY_BROWSER_SYNC_SCHEMA_VERSION, type BrowserSyncManifest, type BrowserSyncUsage, type FolderAccountData, type FolderSyncPublicationRow } from '@/domain/folder/types'
import { runtimeFolderDeviceIdProvider, type FolderDeviceIdProvider } from '@/services/folder-data/device-id'
import { decodeAndVerifySyncData, encodeGzipBase64, sha256Hex, stableStringify, toFolderSyncData } from '../codec'
import { prioritizeWindowMemberships, selectWindow } from '../window'

export const FOLDER_SYNC_BUDGET_BYTES = (import.meta.env.DEV ? 5 : 70) * 1024
export const CHUNK_TARGET_BYTES = 7_000
const DEFAULT_QUOTA_BYTES = 100 * 1024
const DEFAULT_QUOTA_BYTES_PER_ITEM = 8 * 1024
const DEFAULT_MAX_ITEMS = 512

type SyncAreaWithLimits = typeof browser.storage.sync & {
  QUOTA_BYTES?: number; QUOTA_BYTES_PER_ITEM?: number; MAX_ITEMS?: number
}

export type BrowserSyncReadResult =
  | { status: 'absent'; hasChunks?: true }
  | { status: 'unsupported-schema-version'; schemaVersion: number }
  | { status: 'complete'; manifest: BrowserSyncManifest; data: FolderAccountData; snapshotBytes?: number }
  | { status: 'incomplete'; manifest: BrowserSyncManifest; missingChunkIndexes: number[] }
  | { status: 'invalid'; code: string; manifest?: BrowserSyncManifest }

export interface BrowserSyncPublishResult {
  projectedFolderBytes: number
  projectedTotalBytes: number
  projectedItemCount: number
  quotaBytes: number
  folderBudgetBytes: number
  usagePercent: number
  snapshotBytes?: number
}

export type BrowserSyncDraft = Omit<FolderSyncPublicationRow, 'payload' | 'payloadHash'>

export class BrowserSyncQuotaError extends Error {
  constructor(
    readonly code: 'item-too-large' | 'folder-budget-exceeded' | 'quota-exceeded' | 'max-items-exceeded',
    readonly usage?: BrowserSyncPublishResult,
    readonly currentUsage?: BrowserSyncUsage,
  ) { super(code) }
}

export class BrowserSyncTreeQuotaError extends BrowserSyncQuotaError {
  constructor(error: BrowserSyncQuotaError) { super(error.code, error.usage, error.currentUsage) }
}

export class BrowserSyncReplicaChangedError extends Error {
  constructor() { super('Browser Sync snapshot changed before publication') }
}

export class BrowserSyncUnsupportedVersionError extends Error {
  constructor(readonly schemaVersion: number) { super('unsupported-schema-version') }
}

function requireScope(accountScopeId: string): void {
  if (!/^[A-Za-z0-9_-]{16,128}$/u.test(accountScopeId)) throw new Error('Invalid Browser Sync account scope')
}

export function folderSyncKeyScope(key: string): string | undefined {
  const match = key.match(/^folders:([A-Za-z0-9_-]{16,128}):(manifest|chunk:(0|[1-9]\d{0,2}))$/u)
  return match && (match[3] === undefined || Number(match[3]) < DEFAULT_MAX_ITEMS) ? match[1] : undefined
}

export function browserSyncManifestKey(accountScopeId: string): string {
  requireScope(accountScopeId)
  return `folders:${accountScopeId}:manifest`
}

export function browserSyncChunkPrefix(accountScopeId: string): string {
  requireScope(accountScopeId)
  return `folders:${accountScopeId}:chunk:`
}

export function browserSyncChunkKey(accountScopeId: string, index: number): string {
  requireScope(accountScopeId)
  if (!Number.isInteger(index) || index < 0 || index >= DEFAULT_MAX_ITEMS) throw new Error('Invalid Browser Sync chunk index')
  return `${browserSyncChunkPrefix(accountScopeId)}${index}`
}

/** Discover future formats without interpreting their version-specific fields. */
function unsupportedVersion(value: unknown, accountScopeId: string): number | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const envelope = value as Record<string, unknown>
  return envelope.accountScopeId === accountScopeId && typeof envelope.schemaVersion === 'number'
    && Number.isSafeInteger(envelope.schemaVersion) && envelope.schemaVersion > 0
    && envelope.schemaVersion !== BROWSER_SYNC_SCHEMA_VERSION && envelope.schemaVersion !== LEGACY_BROWSER_SYNC_SCHEMA_VERSION
    ? envelope.schemaVersion : undefined
}

function assertSupportedVersion(value: unknown, accountScopeId: string): void {
  const version = unsupportedVersion(value, accountScopeId)
  if (version !== undefined) throw new BrowserSyncUnsupportedVersionError(version)
}

export function storageItemBytes(key: string, value: unknown): number {
  const encoder = new TextEncoder()
  return encoder.encode(key).byteLength + encoder.encode(JSON.stringify(value)).byteLength
}

function syncLimits() {
  const sync = browser.storage.sync as SyncAreaWithLimits
  return { quotaBytes: sync.QUOTA_BYTES ?? DEFAULT_QUOTA_BYTES,
    quotaBytesPerItem: sync.QUOTA_BYTES_PER_ITEM ?? DEFAULT_QUOTA_BYTES_PER_ITEM,
    maxItems: sync.MAX_ITEMS ?? DEFAULT_MAX_ITEMS }
}

export function calculateBrowserSyncUsage(values: Record<string, unknown>): BrowserSyncUsage {
  let folderBytes = 0
  let totalBytes = 0
  for (const [key, value] of Object.entries(values)) {
    const bytes = storageItemBytes(key, value)
    totalBytes += bytes
    if (folderSyncKeyScope(key)) folderBytes += bytes
  }
  return { folderBytes, folderBudgetBytes: FOLDER_SYNC_BUDGET_BYTES, totalBytes,
    quotaBytes: syncLimits().quotaBytes, usagePercent: folderBytes / FOLDER_SYNC_BUDGET_BYTES * 100 }
}

export async function measureBrowserSyncUsage(): Promise<BrowserSyncUsage> {
  return calculateBrowserSyncUsage(await browser.storage.sync.get(null) as Record<string, unknown>)
}

function chunksFor(payload: string, accountScopeId: string, snapshotId: string, did: string): string[] {
  const chunks: string[] = []
  const limit = Math.min(CHUNK_TARGET_BYTES, syncLimits().quotaBytesPerItem)
  let cursor = 0
  // Gzip Base64 is ASCII, so string slices preserve its encoding.
  while (cursor < payload.length) {
    if (chunks.length === DEFAULT_MAX_ITEMS) throw new BrowserSyncQuotaError('max-items-exceeded')
    const overhead = storageItemBytes(browserSyncChunkKey(accountScopeId, chunks.length), { did, snapshotId, payload: '' })
    const length = limit - overhead
    if (length <= 0) throw new BrowserSyncQuotaError('item-too-large')
    chunks.push(payload.slice(cursor, cursor + length))
    cursor += length
  }
  return chunks
}

function buildSnapshot(publication: FolderSyncPublicationRow, did: string, currentUsage: BrowserSyncUsage) {
  const { accountScopeId, payload, id, baseSnapshotId, settings } = publication
  if (payload.length > FOLDER_SYNC_BUDGET_BYTES) throw new BrowserSyncQuotaError('folder-budget-exceeded', undefined, currentUsage)
  const chunks = chunksFor(payload, accountScopeId, id, did)
  const manifest = parseBrowserSyncManifest({ did, schemaVersion: publication.schemaVersion ?? LEGACY_BROWSER_SYNC_SCHEMA_VERSION,
    accountScopeId, snapshotId: id, ...(baseSnapshotId ? { baseSnapshotId } : {}),
    ...(publication.schemaVersion ? { capacityLimited: publication.capacityLimited } : {}),
    chunkCount: chunks.length, payloadBytes: payload.length, payloadHash: publication.payloadHash, settings })
  const entries: Record<string, unknown> = { [browserSyncManifestKey(accountScopeId)]: manifest }
  chunks.forEach((payload, index) => { entries[browserSyncChunkKey(accountScopeId, index)] = { did, snapshotId: id, payload } })
  return { manifest, entries }
}

function accountBaseline(values: Record<string, unknown>, accountScopeId: string) {
  const entries = Object.entries(values).filter(([key]) => folderSyncKeyScope(key) !== accountScopeId)
  return { itemCount: entries.length, usage: calculateBrowserSyncUsage(Object.fromEntries(entries)) }
}

function preflight(entries: Record<string, unknown>, baseline: ReturnType<typeof accountBaseline>, currentUsage: BrowserSyncUsage): BrowserSyncPublishResult {
  const limits = syncLimits()
  const itemSizes = Object.entries(entries).map(([key, value]) => storageItemBytes(key, value))
  const snapshotBytes = itemSizes.reduce((sum, bytes) => sum + bytes, 0)
  const projectedFolderBytes = baseline.usage.folderBytes + snapshotBytes
  const result = { projectedFolderBytes, snapshotBytes, projectedTotalBytes: baseline.usage.totalBytes + snapshotBytes,
    projectedItemCount: baseline.itemCount + itemSizes.length, quotaBytes: limits.quotaBytes,
    folderBudgetBytes: FOLDER_SYNC_BUDGET_BYTES, usagePercent: projectedFolderBytes / FOLDER_SYNC_BUDGET_BYTES * 100 }
  if (itemSizes.some((bytes) => bytes > limits.quotaBytesPerItem)) throw new BrowserSyncQuotaError('item-too-large', result, currentUsage)
  if (result.projectedFolderBytes > FOLDER_SYNC_BUDGET_BYTES) throw new BrowserSyncQuotaError('folder-budget-exceeded', result, currentUsage)
  if (result.projectedTotalBytes > limits.quotaBytes) throw new BrowserSyncQuotaError('quota-exceeded', result, currentUsage)
  if (result.projectedItemCount > limits.maxItems) throw new BrowserSyncQuotaError('max-items-exceeded', result, currentUsage)
  return result
}

function parseChunk(value: unknown, snapshotId: string, did?: string): string | undefined {
  const parsed = browserSyncChunkSchema.safeParse(value)
  if (!parsed.success || parsed.data.snapshotId !== snapshotId) return undefined
  if (parsed.data.did !== undefined && did !== undefined && parsed.data.did !== did) return undefined
  return parsed.data.payload
}

/** Validate notification envelopes only; never decode, hash, or copy their payloads. */
export function browserSyncChangeAuthor(key: string, change: unknown): string | undefined {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return undefined
  const value = (change as Record<string, unknown>).newValue
  const parsed = key.endsWith(':manifest') ? browserSyncManifestSchema.safeParse(value) : browserSyncChunkSchema.safeParse(value)
  if (!parsed.success) return undefined
  if ('accountScopeId' in parsed.data && parsed.data.accountScopeId !== folderSyncKeyScope(key)) return undefined
  return parsed.data.did
}

/** Fixed account keys hold one snapshot. Multi-key writes may be temporarily unreadable. */
export class BrowserSyncFolderProvider {
  constructor(private readonly deviceIdProvider: FolderDeviceIdProvider = runtimeFolderDeviceIdProvider) {}

  async read(accountScopeId: string): Promise<BrowserSyncReadResult> {
    const key = browserSyncManifestKey(accountScopeId)
    const first = (await browser.storage.sync.get(key))[key]
    if (first === undefined) {
      const values = await browser.storage.sync.get(null)
      const prefix = browserSyncChunkPrefix(accountScopeId)
      const hasChunks = Object.keys(values).some((entry) => entry.startsWith(prefix) && folderSyncKeyScope(entry) === accountScopeId)
      return hasChunks ? { status: 'absent', hasChunks: true } : { status: 'absent' }
    }
    const version = unsupportedVersion(first, accountScopeId)
    if (version !== undefined) return { status: 'unsupported-schema-version', schemaVersion: version }
    let manifest: BrowserSyncManifest
    try { manifest = parseBrowserSyncManifest(first) }
    catch { return { status: 'invalid', code: 'invalid-manifest' } }
    if (manifest.accountScopeId !== accountScopeId) return { status: 'invalid', code: 'manifest-scope-mismatch' }
    const keys = Array.from({ length: manifest.chunkCount }, (_, index) => browserSyncChunkKey(accountScopeId, index))
    const values = await browser.storage.sync.get(keys)
    const chunks = keys.map((chunkKey) => parseChunk(values[chunkKey], manifest.snapshotId, manifest.did))
    const missingChunkIndexes = chunks.flatMap((value, index) => value === undefined ? [index] : [])
    if (missingChunkIndexes.length) return { status: 'incomplete', manifest, missingChunkIndexes }
    try {
      const data = await decodeAndVerifySyncData(manifest, chunks.join(''))
      // An async hash/decode cannot pin the storage replica. Validate its pointer again.
      const latest = (await browser.storage.sync.get(key))[key]
      const latestVersion = unsupportedVersion(latest, accountScopeId)
      if (latestVersion !== undefined) return { status: 'unsupported-schema-version', schemaVersion: latestVersion }
      if (stableStringify(latest) !== stableStringify(first)) return { status: 'invalid', code: 'replica-changed', manifest }
      const snapshotBytes = storageItemBytes(key, first) + keys.reduce((sum, key) => sum + storageItemBytes(key, values[key]), 0)
      return { status: 'complete', manifest, data, snapshotBytes }
    } catch { return { status: 'invalid', code: 'invalid-payload', manifest } }
  }

  async prepare(draft: BrowserSyncDraft, data: FolderAccountData): Promise<FolderSyncPublicationRow> {
    const values = await browser.storage.sync.get(null) as Record<string, unknown>
    const key = browserSyncManifestKey(draft.accountScopeId)
    assertSupportedVersion(values[key], draft.accountScopeId)
    const baseline = accountBaseline(values, draft.accountScopeId)
    const usage = calculateBrowserSyncUsage(values)
    const did = folderDeviceIdSchema.parse(await this.deviceIdProvider.getDeviceId())
    const ordered = prioritizeWindowMemberships(data.memberships)
    const probe = async (count: number): Promise<FolderSyncPublicationRow> => {
      const payload = await encodeGzipBase64(toFolderSyncData(selectWindow(data, ordered.slice(0, count))))
      const publication = { ...draft, schemaVersion: BROWSER_SYNC_SCHEMA_VERSION,
        capacityLimited: count < ordered.length || !!draft.capacityLimited, payload, payloadHash: await sha256Hex(payload) }
      preflight(buildSnapshot(publication, did, usage).entries, baseline, usage)
      return publication
    }
    const treeOnly = async () => {
      try { return await probe(0) }
      catch (error) {
        if (error instanceof BrowserSyncQuotaError) throw new BrowserSyncTreeQuotaError(error)
        throw error
      }
    }
    if (!ordered.length) return treeOnly()
    try { return await probe(ordered.length) }
    catch (error) { if (!(error instanceof BrowserSyncQuotaError)) throw error }

    // Probe real gzip sizes. Keep the best passing result even when compression is not monotonic.
    let best = await treeOnly()
    let lower = 0
    let upper = ordered.length
    for (let attempt = 0; attempt < 16 && upper - lower > 1; attempt += 1) {
      const count = Math.floor((lower + upper) / 2)
      try { best = await probe(count); lower = count }
      catch (error) {
        if (!(error instanceof BrowserSyncQuotaError)) throw error
        upper = count
      }
    }
    return { ...best, evictions: ordered.slice(lower).map(({ id, syncEnrollmentId }) => ({ id, enrollmentId: syncEnrollmentId })) }
  }

  async publish(publication: FolderSyncPublicationRow, onWriting: () => Promise<void>): Promise<BrowserSyncPublishResult> {
    const accountScopeId = publication.accountScopeId
    const key = browserSyncManifestKey(accountScopeId)
    const values = await browser.storage.sync.get(null) as Record<string, unknown>
    assertSupportedVersion(values[key], accountScopeId)
    const currentUsage = calculateBrowserSyncUsage(values)
    const did = folderDeviceIdSchema.parse(await this.deviceIdProvider.getDeviceId())
    const { manifest, entries: next } = buildSnapshot(publication, did, currentUsage)
    await decodeAndVerifySyncData(manifest, publication.payload)
    const prior = values[key]
    let current: BrowserSyncManifest | undefined
    if (prior !== undefined) {
      try { current = parseBrowserSyncManifest(prior) }
      catch { throw new BrowserSyncReplicaChangedError() }
      if (current.accountScopeId !== accountScopeId) throw new BrowserSyncReplicaChangedError()
    }
    const allowedId = current?.snapshotId === publication.baseSnapshotId || current?.snapshotId === publication.id
    const interruptedOwnWrite = publication.state === 'writing' && (!current || allowedId)
    if (!allowedId && !interruptedOwnWrite) throw new BrowserSyncReplicaChangedError()
    if (!current && publication.baseSnapshotId && !interruptedOwnWrite) throw new BrowserSyncReplicaChangedError()
    // Fresh absent storage is valid only if no old account chunk keys remain.
    const prefix = browserSyncChunkPrefix(accountScopeId)
    const accountChunks = Object.keys(values).filter((entry) => entry.startsWith(prefix) && folderSyncKeyScope(entry) === accountScopeId)
    if (!current && !interruptedOwnWrite && accountChunks.length) throw new BrowserSyncReplicaChangedError()
    const activeKeys = new Set(Array.from({ length: current?.chunkCount ?? manifest.chunkCount }, (_, index) => browserSyncChunkKey(accountScopeId, index)))
    for (const chunkKey of accountChunks.filter((key) => activeKeys.has(key))) {
      const value = values[chunkKey]
      const chunkSnapshotId = typeof value === 'object' && value ? (value as Record<string, unknown>).snapshotId : undefined
      if (chunkSnapshotId !== undefined && chunkSnapshotId !== publication.id && chunkSnapshotId !== publication.baseSnapshotId) {
        throw new BrowserSyncReplicaChangedError()
      }
    }
    if (current && publication.state !== 'writing') {
      const active = Array.from({ length: current.chunkCount }, (_, index) => parseChunk(values[browserSyncChunkKey(accountScopeId, index)], current.snapshotId, current.did))
      if (active.some((chunk) => chunk === undefined)) throw new BrowserSyncReplicaChangedError()
      try { await decodeAndVerifySyncData(current, active.join('')) }
      catch { throw new BrowserSyncReplicaChangedError() }
    }
    // All validation and preflight precede both the durable writing marker and destructive cleanup.
    const latestValues = await browser.storage.sync.get(null) as Record<string, unknown>
    assertSupportedVersion(latestValues[key], accountScopeId)
    if (stableStringify(latestValues[key]) !== stableStringify(prior)
      || [...activeKeys].some((chunkKey) => stableStringify(latestValues[chunkKey]) !== stableStringify(values[chunkKey]))) {
      throw new BrowserSyncReplicaChangedError()
    }
    const staleKeys = Object.keys(latestValues).filter((entry) => entry.startsWith(prefix)
      && folderSyncKeyScope(entry) === accountScopeId && !Object.hasOwn(next, entry))
    const result = preflight(next, accountBaseline(latestValues, accountScopeId), calculateBrowserSyncUsage(latestValues))
    await onWriting()
    const beforeWrite = (await browser.storage.sync.get(key))[key]
    assertSupportedVersion(beforeWrite, accountScopeId)
    if (stableStringify(beforeWrite) !== stableStringify(prior)) throw new BrowserSyncReplicaChangedError()
    if (staleKeys.length) await browser.storage.sync.remove(staleKeys)
    await browser.storage.sync.set(next)
    return result
  }
}
