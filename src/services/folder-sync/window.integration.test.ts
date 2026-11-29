import { publication, resetStorage, scopeA, storage } from './test-storage'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/data/db'
import { FolderRepositoryImpl } from '@/data/repositories/folderRepository'
import { FolderQueryService } from '@/entrypoints/background/folders/query-service'
import { FolderSyncCoordinator } from './coordinator'
import { BrowserSyncFolderProvider, FOLDER_SYNC_BUDGET_BYTES } from './providers/browser-sync'
import { toFolderSyncData } from './codec'

const repository = () => new FolderRepositoryImpl({ getDeviceId: async () => 'local-device' })
const otherDevice = () => new BrowserSyncFolderProvider({ getDeviceId: async () => 'other-device' })
const title = () => Array.from({ length: 13 }, () => crypto.randomUUID()).join(' ')

beforeEach(resetStorage)

async function readWindow(provider: BrowserSyncFolderProvider) {
  const result = await provider.read(scopeA)
  expect(result.status).toBe('complete')
  if (result.status !== 'complete') throw new Error('Expected a complete window')
  return result
}

it('fits a fair recent window and receives another device’s title and removal without reuploading the local tail', async () => {
  const repo = repository()
  const provider = new BrowserSyncFolderProvider()
  const coordinator = new FolderSyncCoordinator(repo, provider)
  const { data: first } = await repo.createFolder(scopeA, { name: 'First' })
  const { data: second } = await repo.createFolder(scopeA, { name: 'Second' })
  const { data: empty } = await repo.createFolder(scopeA, { name: 'Empty' })
  for (const folder of [first, second]) {
    for (let index = 0; index < 32; index += 1) {
      await repo.upsertMembership(scopeA, { folderId: folder.id, chatId: `${folder.name}-${index}`, cachedTitle: title() })
    }
    await repo.upsertMembership(scopeA, { folderId: folder.id, chatId: 'shared', cachedTitle: title() })
  }

  expect((await coordinator.sync(scopeA)).outcome).toBe('accepted-by-browser-storage')
  const original = await readWindow(provider)
  expect(original.manifest).toMatchObject({ schemaVersion: 5, capacityLimited: true })
  expect(original.snapshotBytes).toBeLessThanOrEqual(FOLDER_SYNC_BUDGET_BYTES)
  expect(original.data.folders.map(({ id }) => id)).toEqual(expect.arrayContaining([first.id, second.id, empty.id]))
  const firstCount = original.data.memberships.filter((row) => row.folderId === first.id).length
  const secondCount = original.data.memberships.filter((row) => row.folderId === second.id).length
  expect(Math.min(firstCount, secondCount)).toBeGreaterThan(0)
  expect(Math.abs(firstCount - secondCount)).toBeLessThanOrEqual(1)
  expect(original.data.memberships.filter((row) => row.chatId === 'shared')).toHaveLength(2)
  expect(original.data.chatReferences.filter((row) => row.chatId === 'shared')).toHaveLength(1)
  const before = await repo.listMemberships(scopeA)
  const tail = before.filter((row) => row.localOnly)
  expect(tail.length).toBeGreaterThan(0)
  expect(before).toHaveLength(66)
  expect(await new FolderQueryService().getSyncStatus(scopeA)).toMatchObject({ capacityLimited: true, windowBytes: original.snapshotBytes })
  expect(await coordinator.sync(scopeA)).toEqual({ outcome: 'accepted-by-browser-storage' })
  expect((await readWindow(provider)).manifest.snapshotId).toBe(original.manifest.snapshotId)

  const remote = otherDevice()
  const incoming = { ...original.data,
    memberships: original.data.memberships.filter((row) => row.folderId !== first.id || row.chatId !== 'shared'),
    chatReferences: original.data.chatReferences.map((row) => row.chatId === 'shared' ? { ...row, cachedTitle: 'Renamed on B' } : row) }
  const update = await publication('device-b-update', toFolderSyncData(incoming), scopeA, original.manifest.snapshotId)
  await remote.publish({ ...update, schemaVersion: 5, capacityLimited: true }, async () => undefined)
  await repo.upsertChatReference(scopeA, tail[0].chatId, 'Local-only edit')
  expect((await repo.getSyncState(scopeA))?.dirty).toBe(false)
  expect((await coordinator.sync(scopeA)).outcome).toBe('accepted-by-browser-storage')
  expect((await repo.getAccountData(scopeA)).chatReferences).toEqual(expect.arrayContaining([
    expect.objectContaining({ chatId: 'shared', cachedTitle: 'Renamed on B' }),
    expect.objectContaining({ chatId: tail[0].chatId, cachedTitle: 'Local-only edit' }),
  ]))
  const after = await repo.listMemberships(scopeA)
  expect(after).toHaveLength(66)
  expect(after.find((row) => row.folderId === first.id && row.chatId === 'shared')?.localOnly).toBe(true)
  expect(after.find((row) => row.folderId === second.id && row.chatId === 'shared')?.localOnly).toBeUndefined()

  const query = new FolderQueryService()
  const page = await query.listFolderChats(scopeA, first.id, undefined, firstCount - 1)
  expect(page.items.every((row) => !row.localOnly)).toBe(true)
  expect(page.nextCursor).toBeDefined()
  expect((await query.listFolderChats(scopeA, first.id, page.nextCursor, 500)).items.every((row) => row.localOnly)).toBe(true)

  await repo.upsertChatReference(scopeA, 'shared', 'Local rename with room')
  await coordinator.sync(scopeA)
  const renamed = await readWindow(provider)
  expect(renamed.data.memberships.map((row) => row.id).sort()).toEqual(incoming.memberships.map((row) => row.id).sort())
  expect(renamed.manifest.capacityLimited).toBe(true)
  await repo.upsertMembership(scopeA, { folderId: first.id, chatId: 'shared' })
  await coordinator.sync(scopeA)
  const rejoined = await readWindow(provider)
  expect(rejoined.data.memberships.find((row) => row.folderId === first.id && row.chatId === 'shared')).toMatchObject({ addedAt: expect.any(String) })

  const delivered = [...storage.values]
  await resetStorage()
  for (const [key, value] of delivered) storage.values.set(key, value)
  const fresh = repository()
  await new FolderSyncCoordinator(fresh, otherDevice()).sync(scopeA)
  expect((await fresh.listMemberships(scopeA)).map((row) => row.id).sort()).toEqual(rejoined.data.memberships.map((row) => row.id).sort())
})

it('keeps the accepted snapshot when the whole tree no longer fits', async () => {
  const repo = repository()
  const provider = new BrowserSyncFolderProvider()
  const coordinator = new FolderSyncCoordinator(repo, provider)
  await repo.createFolder(scopeA, { name: 'Original' })
  await coordinator.sync(scopeA)
  const before = [...storage.values]
  for (let index = 0; index < 160; index += 1) {
    await repo.createFolder(scopeA, { name: `${index} ${crypto.randomUUID()}` })
  }
  expect((await coordinator.sync(scopeA)).outcome).toBe('failed')
  expect(await repo.getSyncState(scopeA)).toMatchObject({ dirty: true, browserSyncWarning: 'folder-tree-too-large' })
  expect([...storage.values]).toEqual(before)
  expect(await repo.listFolders(scopeA)).toHaveLength(161)
})

it('keeps a fresh re-add eligible when an older in-flight snapshot evicts the same membership', async () => {
  const repo = repository()
  const provider = new BrowserSyncFolderProvider()
  const coordinator = new FolderSyncCoordinator(repo, provider)
  const { data: folder } = await repo.createFolder(scopeA, { name: 'Shared' })
  for (let index = 0; index < 30; index += 1) {
    await repo.upsertMembership(scopeA, { folderId: folder.id, chatId: `chat-${index}`, cachedTitle: title() })
  }
  let readdedChatId: string | undefined
  storage.onSet = async () => {
    storage.onSet = undefined
    const pending = await repo.getBrowserSyncPublication(scopeA)
    const eviction = pending?.evictions?.[0]
    if (!eviction) throw new Error('Expected an in-flight eviction')
    const row = (await repo.listMemberships(scopeA)).find((row) => row.id === eviction.id)!
    readdedChatId = row.chatId
    await repo.removeMembership(scopeA, folder.id, row.chatId)
    await repo.upsertMembership(scopeA, { folderId: folder.id, chatId: row.chatId, cachedTitle: title() })
  }
  expect(await coordinator.sync(scopeA)).toMatchObject({ outcome: 'accepted-by-browser-storage', retryAt: expect.any(String) })
  expect(readdedChatId).toBeDefined()
  expect((await repo.listMemberships(scopeA)).find((row) => row.chatId === readdedChatId)?.localOnly).toBeUndefined()
  expect((await repo.getSyncState(scopeA))?.dirty).toBe(true)
  expect((await coordinator.sync(scopeA)).outcome).toBe('accepted-by-browser-storage')
  expect((await readWindow(provider)).data.memberships.some((row) => row.chatId === readdedChatId)).toBe(true)
})

it('uses the delivered window on concurrent edits and preserves the previous edit in a restore point', async () => {
  const repo = repository()
  const provider = new BrowserSyncFolderProvider()
  const coordinator = new FolderSyncCoordinator(repo, provider)
  const { data: { folder } } = await repo.createFolderAndAddChat(scopeA, { name: 'Shared' }, 'shared-chat', 'Base title')
  await coordinator.sync(scopeA)
  const base = await readWindow(provider)
  await repo.upsertChatReference(scopeA, 'shared-chat', 'Changed on A')
  await repo.upsertMembership(scopeA, { folderId: folder.id, chatId: 'pending-a', cachedTitle: 'Added on A' })
  const update = await publication('remote-winner', toFolderSyncData({ ...base.data,
    chatReferences: base.data.chatReferences.map((row) => ({ ...row, cachedTitle: 'Changed on B' })),
  }), scopeA, base.manifest.snapshotId)
  await otherDevice().publish({ ...update, schemaVersion: 5, capacityLimited: false }, async () => undefined)
  expect((await coordinator.sync(scopeA)).outcome).toBe('accepted-by-browser-storage')
  expect((await repo.getAccountData(scopeA)).chatReferences.find((row) => row.chatId === 'shared-chat')?.cachedTitle).toBe('Changed on B')
  expect((await repo.listMemberships(scopeA)).find((row) => row.chatId === 'pending-a')?.localOnly).toBe(true)
  expect(await repo.getBrowserSyncConflict(scopeA)).toBeUndefined()
  const point = (await repo.listSnapshots(scopeA)).find((row) => row.reason === 'before-sync' && row.chatCount === 2)
  expect(point).toBeDefined()
  expect((await readWindow(provider)).manifest.snapshotId).toBe('remote-winner')
})

it('protects local-only chats before applying a whole-folder deletion', async () => {
  const repo = repository()
  const provider = new BrowserSyncFolderProvider()
  const coordinator = new FolderSyncCoordinator(repo, provider)
  await repo.createFolderAndAddChat(scopeA, { name: 'Shared' }, 'chat', 'A chat')
  await coordinator.sync(scopeA)
  const base = await readWindow(provider)
  const publish = async (id: string, data: typeof base.data, parent: string) => otherDevice().publish({
    ...await publication(id, toFolderSyncData(data), scopeA, parent), schemaVersion: 5, capacityLimited: false,
  }, async () => undefined)
  await publish('remove-membership', { ...base.data, memberships: [], chatReferences: [] }, base.manifest.snapshotId)
  await coordinator.sync(scopeA)
  expect((await repo.listMemberships(scopeA))[0]?.localOnly).toBe(true)
  await publish('remove-folder', { ...base.data, folders: [], memberships: [], chatReferences: [] }, 'remove-membership')

  const failingRestorePoint = vi.spyOn(db.folder_snapshots, 'put').mockRejectedValue(new Error('Disk unavailable'))
  expect((await coordinator.sync(scopeA)).outcome).toBe('failed')
  expect((await repo.listMemberships(scopeA))[0]?.localOnly).toBe(true)
  failingRestorePoint.mockRestore()
  expect((await coordinator.sync(scopeA)).outcome).toBe('accepted-by-browser-storage')
  expect(await repo.listMemberships(scopeA)).toEqual([])
  expect((await repo.listSnapshots(scopeA)).some((point) => point.reason === 'before-sync' && point.chatCount === 1)).toBe(true)
})
