import { extractGeminiAccountRoutePrefix } from '@/utils/geminiAccountRoute'

const EXCLUDED_APP_PATHS = new Set(['activity', 'apikey', 'extensions', 'gems', 'help', 'settings', 'signin', 'tasks'])

export function parseConversationHref(href: string | null) {
  if (!href) return null

  let url: URL
  try {
    url = new URL(href, window.location.origin)
  } catch {
    return null
  }
  if (url.origin === 'null' || url.origin !== window.location.origin) return null

  const key = url.pathname
  const accountPrefix = extractGeminiAccountRoutePrefix(key)
  const chatId = /^\/app\/([a-zA-Z0-9_-]+)$/.exec(key.slice(accountPrefix.length))?.[1]
  if (!chatId || EXCLUDED_APP_PATHS.has(chatId.toLowerCase())) return null
  return { key, chatId, accountPrefix }
}
