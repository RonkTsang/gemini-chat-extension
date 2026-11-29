# Platform Differences

This project builds separate Chrome and Firefox extension variants with WXT. Keep browser-specific behavior isolated by entrypoint, `include`, or `import.meta.env.FIREFOX` guards.

## Build Targets

- Chrome: `pnpm dev`, `pnpm build`, output under `.output/chrome-mv3*`.
- Firefox: `pnpm dev:firefox`, `pnpm build:firefox`, output under `.output/firefox-mv2*`.

## Request Interception

- Folder chat activity observes existing-chat `StreamGenerate` sends through both the shared Fetch interceptor and the XHR observer on Chrome and Firefox. It reads the outgoing conversation ID and promotes the chat without waiting for or cloning its response. Fetch `Request` bodies are read from a clone, leaving the original body available to Gemini.

- Folder New Chat uses the same MAIN-world `StreamGenerate` XHR observer on Chrome and Firefox, started by the shared `library.content.ts` bootstrap. It claims an explicitly armed page-local intent, reads incremental response metadata, and sends only request identity, conversation ID, and title to the content script. The reusable wire parsers live in `src/utils/streamGenerate.ts`; Folder ownership and persistence stay in the content/background data flow.

- Chrome and Firefox use `src/entrypoints/library.content.ts` with `world: 'MAIN'` and `runAt: 'document_start'` to capture new Library GraphQL Fetch responses through the same monitor. Firefox's minimum version is 140, which supports MAIN-world content scripts.
- Shared Fetch subscription, response cloning, optional observation of native body reads, error isolation and patch cleanup live in `src/utils/fetchInterceptor.ts`; feature monitors provide request matching and response processing. Native body reads are observed on matching response instances, without changing Fetch or body-reader promises. Library uses page reads as a second capture source when cancellation interrupts the clone, with each request dispatched once. Bytes retained from an interrupted stream are accepted only if they form a complete JSON response and pass the same media schema.
- Initial new Library navigation can split one Relay JSON array across multiple preload scripts. The preload monitor assembles chunks by event ID until completion (or the final document scan), with at most 32 pending streams and a combined 2 MiB string-length limit; it clears all pending data on shutdown.
- Legacy Library Fetch POSTs to the `jGArJ` batchexecute RPC are captured by the shared MAIN-world Library monitor on both browsers. URL matching parses query parameters, accepts numeric `/u/{index}` prefixes on both the endpoint and `source-path`, and requires the exact Gemini origin and endpoint. A separate startup replay buffer retains at most 500 legacy records for 60 seconds and emits the existing Stuff media event. Legacy XHR interception remains platform-specific: Chrome uses `src/entrypoints/xhr.content.tsx`; Firefox uses `src/entrypoints/background/firefox.ts` with `webRequest` and `filterResponseData`.
- Both browsers deliver new Library data through the same CustomEvent carrying a plain `{ items, timestamp }` object, validated with Zod in `src/entrypoints/content/stuff-page/index.ts`, then emit `library-media:data-received`. A bounded MAIN-world cache retains early records for startup replay; the content script requests replay with a payload-free Event. No DOM elements are transferred between worlds. Legacy responses continue to emit `stuff-media:data-received`.
- The content module selects the adapter from `library-sections-overview-page` or `library-island-page`. The new adapter scans images within its root and matches `src` prefixes against API thumbnail URLs, with an empty or `=` suffix boundary and a unique candidate requirement. The matched image's native preview button supplies its parent as the insertion target; logging attributes and button counts are not identity checks. Each intercepted media response updates the index; the extension does not request pagination itself.
- Library keeps two in-memory caches: the MAIN-world startup replay buffer holds up to 500 records for 60 seconds; the content resource index holds up to 3000 records without time-based expiry. New responses update matching index records, and module shutdown clears the index.
- Both Library versions accept Gemini's numeric `/u/{index}` account prefix. Generated conversation links retain the current page's account prefix.

## Manifest And Permissions

- Base manifest includes `storage` and `unlimitedStorage` for durable Folder data.
- Firefox adds `webRequest`, `webRequestBlocking`, `*://gemini.google.com/*`, and `browser_specific_settings.gecko` in `wxt.config.ts`.
- Chrome builds must not include Gecko settings or Firefox-only response interception logic. Response-complete notifications may use optional `webRequest`.
- Chrome and Firefox declare `unlimitedStorage` as required. Chrome exempts the extension's IndexedDB from its ordinary quota; Firefox uses the permission to create persistent IndexedDB without a runtime prompt. Actual writes can still fail, and the 10-point / 20 MiB recovery limits remain product limits. `navigator.storage.estimate()` is diagnostic only and is read in the extension background, never on the Gemini content-script origin.

## Background Runtime

- Chrome has an MV3 background service worker for shared notification message handling.
- Firefox has a persistent MV2 background entrypoint at `src/entrypoints/background/index.ts`.
- Firefox-only response interception with `filterResponseData` stays behind
  `import.meta.env.FIREFOX`. The shared response-complete notification monitor
  uses `webRequest.onBeforeRequest` and `webRequest.onCompleted` on both
  browsers, without reading response bodies.

## Notifications

- Chrome declares `notifications`, `webRequest`, and `offscreen` as optional
  permissions. It also declares `*://gemini.google.com/*` as optional host
  access because the `webRequest` API requires host access to observe Gemini
  requests.
- Chrome Popup requests optional notification permissions directly. The
  in-page SettingPanel opens the extension action popup, with a popup window
  fallback, because a content-script click forwarded to background does not
  preserve the user gesture required by `permissions.request()`.
- Firefox keeps `notifications`, WebRequest, and Gemini host permissions
  required. Firefox cannot preserve the user gesture when the in-page
  SettingPanel sends a permission request to background, so making
  `notifications` optional would cause the toggle to fail without showing a
  permission prompt. Its SettingPanel continues to render notification controls
  directly; the extension-page popup workflow is Chrome-only.
- The response complete notification feature does not request `tabs`; notification click handling only uses stored `sender.tab.id` and `sender.tab.windowId`.
- `StreamGenerate` completion is detected by shared background WebRequest monitoring. Notification title and message are requested from the Gemini content script; background must not read tab `url`, `title`, or `favIconUrl`.
- Deep Research uses shared background WebRequest URL monitoring:
  `kwDCne` marks an active conversation and suppresses its initialization
  `StreamGenerate`; a matching successful `hNvQHb` completion creates the final
  notification. Ephemeral task state is stored in `storage.session`.
- Image response notifications are platform-specific: Chrome macOS uses a `basic` notification with the generated image thumbnail in `iconUrl`; Chrome on other platforms uses the `image` template with `imageUrl`; Firefox always uses `basic`.
- Chromium system notifications use `silent: true` and can optionally play the
  bundled completion sound through a Chrome-only Offscreen Document after
  notification creation succeeds. Firefox omits the `silent` option because it
  can prevent `notifications.create()` from completing on macOS; Firefox does
  not expose the custom audio setting.

## Opening Tabs

- Chrome opens Stuff page targets from content script with `window.open`.
- Firefox sends `stuff-page:open-in-new-tab` to background and opens via `browser.tabs.create` to avoid popup blocking.

## Theme Background

- Firefox has special handling for Blob URL principal differences in setting-panel previews. See `resolveThemeBackgroundPreviewUrlForPanel` in `src/entrypoints/content/gemini-theme/background/service.ts`.
- Firefox marks `data-gpk-firefox="true"` and uses a `backdrop-filter` background blur path to avoid Firefox blur artifacts with `scale > 1`.
- Chrome keeps the original shared preview/background path and filter-based background blur.

## Extension Reload Notice

- Firefox uses an instance-id mismatch check: background exposes `firefox:get-instance-id`, content compares it with `data-gpk-firefox-instance-id`, then shows the lightweight reload toast when stale.
- Existing context invalidation monitoring remains a general fallback, but Firefox should not rely on WXT invalidation callbacks as the primary update signal.

## Quick Rules

- Prefer `browser.*` from `wxt/browser`; do not add new `chrome.*` calls.
- Keep Firefox-only code behind `include: ['firefox']` or `import.meta.env.FIREFOX`.
- Keep Chrome-only content script hooks behind `include: ['chrome']`.
- When changing cross-browser behavior, verify `pnpm run compile`, `pnpm build`, and `pnpm build:firefox`.
