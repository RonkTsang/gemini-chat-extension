export const CHAT_SETTINGS_SCOPE_SELECTOR =
  'chat-window:not(.preview-chat-window):not(.in-gems-mode)'

// Gemini's current prompt surface is the input-area-v2 element inside the input-area container.
export const INPUT_AREA_V2_SELECTOR =
  'input-container > div.input-area-container > input-area-v2'

export const TRANSCRIPT_SCOPE =
  '#gemini-full-app-root main [data-test-id="chat-container"] [data-testid="chat-split-transcript-column"] [data-chat-container]'
export const TURN_LIST = `${TRANSCRIPT_SCOPE} [data-chat-scrollport] article > div:has(> div[id] > div > section[data-test-id="user-query"])`
export const PROMPT_ROW = `${TURN_LIST} section[data-test-id="user-query"]`
export const BUBBLE = '[data-testid="user-prompt-bubble"]'
export const COMPOSER = `${TRANSCRIPT_SCOPE} [data-chat-composer-dock] > div:has(form [data-test-id="prompt-input"])`
