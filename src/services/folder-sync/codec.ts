import { parseFolderSyncData } from '@/domain/folder/schemas'
import type { BrowserSyncManifest, FolderAccountData, FolderSyncData } from '@/domain/folder/types'
import {
  decodeGzipBase64,
  fromFolderOrganizationData as fromFolderSyncData,
  sha256Hex,
  toFolderOrganizationData,
} from '@/services/folder-data/codec'

export {
  decodeGzipBase64,
  encodeGzipBase64,
  fromFolderOrganizationData as fromFolderSyncData,
  sha256Hex,
  stableStringify,
} from '@/services/folder-data/codec'

export function toFolderSyncData(data: FolderAccountData): FolderSyncData {
  const organization = toFolderOrganizationData(data)
  return { ...organization, memberships: organization.memberships.map(({ localOnly, ...row }) => row) }
}

/** Validate the compressed bytes before decoding and assigning account ownership. */
export async function decodeAndVerifySyncData(manifest: BrowserSyncManifest, payload: string): Promise<FolderAccountData> {
  if (new TextEncoder().encode(payload).byteLength !== manifest.payloadBytes) {
    throw new Error('Folder sync payload bytes do not match')
  }
  if (await sha256Hex(payload) !== manifest.payloadHash) {
    throw new Error('Folder sync content hash does not match the payload')
  }
  const data = parseFolderSyncData(await decodeGzipBase64(payload))
  return fromFolderSyncData(manifest.accountScopeId, data)
}
