import { indexFolder, indexMembership } from '@/domain/folder/local-indexes'
import type { FolderAccountData, FolderMembershipRow } from '@/domain/folder/types'
import { stableStringify } from './codec'

export const PRIORITY_CHATS_PER_FOLDER = 10

/** Input is newest first, with a stable membership ID tie break. */
export function prioritizeWindowMemberships(memberships: FolderMembershipRow[]): FolderMembershipRow[] {
  const rounds = Array.from({ length: PRIORITY_CHATS_PER_FOLDER }, () => [] as FolderMembershipRow[])
  const remaining: FolderMembershipRow[] = []
  const folderCounts = new Map<string, number>()
  for (const membership of memberships) {
    if (membership.localOnly) continue
    const count = folderCounts.get(membership.folderId) ?? 0
    const round = rounds[count]
    if (round) {
      round.push(membership)
      folderCounts.set(membership.folderId, count + 1)
    } else remaining.push(membership)
  }
  return [...rounds.flat(), ...remaining]
}

export function selectWindow(data: FolderAccountData, memberships: FolderMembershipRow[]): FolderAccountData {
  const chatIds = new Set(memberships.map((row) => row.chatId))
  return { ...data, memberships, chatReferences: data.chatReferences.filter((row) => chatIds.has(row.chatId)) }
}

/** Missing memberships leave the shared window. Only the folder tree is authoritative in full. */
export function applyWindow(local: FolderAccountData, remote: FolderAccountData): FolderAccountData {
  const folders = remote.folders.map(indexFolder)
  const folderIds = new Set(folders.map((row) => row.id))
  const remoteMemberships = new Set(remote.memberships.map((row) => row.id))
  const localMemberships = new Map(local.memberships.map((row) => [row.id, row]))
  const retained = local.memberships.filter((row) => folderIds.has(row.folderId) && !remoteMemberships.has(row.id))
  const references = new Map(local.chatReferences.map((row) => [row.chatId, row]))
  for (const row of remote.chatReferences) references.set(row.chatId, row)
  const shared = remote.memberships.map((row) => indexMembership({ ...row, syncEnrollmentId: localMemberships.get(row.id)?.syncEnrollmentId }))
  const memberships = [...shared, ...retained.map((row) => row.localOnly ? row : indexMembership({ ...row, localOnly: true }))]
  const chatIds = new Set(memberships.map((row) => row.chatId))
  return { ...remote, folders, memberships, chatReferences: [...references.values()].filter((row) => chatIds.has(row.chatId)) }
}

export function diffWindowRows<T>(local: T[], next: T[], key: (row: T) => string) {
  const previous = new Map(local.map((row) => [key(row), row]))
  const put = next.filter((row) => {
    const id = key(row)
    const before = previous.get(id)
    previous.delete(id)
    return before === undefined || stableStringify(before) !== stableStringify(row)
  })
  return { put, remove: [...previous.keys()] }
}
