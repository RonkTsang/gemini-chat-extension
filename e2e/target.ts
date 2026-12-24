export function parseTarget(value: string) {
  const match = /^([a-z][a-z0-9_-]{0,31})(?::(0|[1-9]\d?))?$/.exec(value)
  if (!match) return null
  const [, profile, slot = '0'] = match
  const alias = slot === '0' ? profile : profile + '.' + slot
  const path = slot === '0' ? '/app' : '/u/' + slot + '/app'
  return { alias, profile, path }
}

export type Target = NonNullable<ReturnType<typeof parseTarget>>
