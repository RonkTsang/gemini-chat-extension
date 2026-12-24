import { createHmac, randomBytes } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyIdentity(
  directory: string, alias: string, email: string, enroll: boolean,
): Promise<'new' | 'verified' | 'mismatch' | 'duplicate' | 'missing'> {
  const files = await readdir(directory)
  const key = join(directory, '.identity-key')
  if (!files.includes('.identity-key')) {
    if (!enroll || files.some(file => file.endsWith('.ready'))) return 'missing'
    await writeFile(key, randomBytes(32), { mode: 0o600, flag: 'wx' })
  }
  const digest = createHmac('sha256', await readFile(key)).update(email).digest('hex')
  const binding = alias + '.ready'
  for (const file of files.filter(name => name.endsWith('.ready'))) {
    const pinned = await readFile(join(directory, file), 'utf8')
    if (file === binding && pinned !== digest) return 'mismatch'
    if (file !== binding && pinned === digest) return 'duplicate'
  }
  if (files.includes(binding)) return 'verified'
  if (!enroll) return 'missing'
  await writeFile(join(directory, binding), digest, { mode: 0o600, flag: 'wx' })
  return 'new'
}
