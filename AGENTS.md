# AGENTS.md - Agent Coding Guidelines

This document provides guidelines for agentic coding agents operating in this repository.

## Project Overview

This is a WXT-based MV3 browser extension using React and Chakra UI v3. The source code lives under `src/`, and WXT generates the final manifest at build time from `wxt.config.ts`.

---

## Build / Lint / Test Commands

### Install Dependencies
```bash
pnpm install
```
Project uses PNPM (pinned via `packageManager` in `package.json`).

### Development
```bash
pnpm dev            # Chromium-based browser
pnpm dev:firefox    # Firefox
```
Starts WXT in watch mode, loads the extension, and enables live reload.

### Build & Package
```bash
pnpm build          # Build for Chromium
pnpm build:firefox  # Build for Firefox
pnpm zip            # Zip Chromium build
pnpm zip:firefox    # Zip Firefox build
```

### Type Check & Lint
```bash
pnpm compile  # tsc --noEmit
pnpm lint     # alias to compile
```

### Tests (Vitest)
```bash
pnpm test         # Watch mode
pnpm test:run     # Single run
pnpm test:ui      # UI mode
pnpm test:coverage # With coverage
```

Run a **single test file**:
```bash
pnpm test:run src/components/setting-panel/__tests__/some.test.tsx
```

Run tests matching a pattern:
```bash
pnpm test:run --grep "some test name"
```

### i18n Consistency Check
```bash
pnpm run check:i18n
```
Verifies all locale files against English base.

---

## Code Style Guidelines

### General Principles

- **Naming**: Use descriptive names; avoid abbreviations; functions are verbs; variables are nouns
- **Formatting**: Match existing style; wrap long lines; do not reformat unrelated code
- **Comments**: Only for non-obvious rationale, invariants, or caveats; keep concise; always write comments in English

### TypeScript

- **Types**: Annotate exported/public APIs; avoid `any` and unsafe casts
- **Control Flow**: Prefer guard clauses and shallow nesting; avoid unnecessary try/catch and swallow-only handlers

### Imports

- Keep paths aligned with existing alias usage (e.g., `@/utils/...`)
- Example: `import { eventBus } from '@/utils/eventbus'`

### Extension Runtime Safety

- Background code can run for long periods; do not keep unbounded in-memory state in module globals.
- Any background `Map`, `Set`, cache, queue, timer, or per-tab/per-window state must have a cleanup path, max size, TTL, or be derivable from browser state.
- Prefer structured IDs and browser APIs over long-lived background lookup tables for routing or recovery.

### Logging

1. Use `console.log` or `console.info` directly, or reuse the existing helpers in [`src/utils/devLogger.ts`](src/utils/devLogger.ts): `logDevMessage`, `logDevEvent`, and `logDevError`. Keep routine logging simple.
2. Debug logs must not intrude into production code logic. Remove temporary logs before release or isolate diagnostics with `import.meta.env.DEV` or the existing dev logger. Keep log-only computation, state, IDs, timers, and callbacks out of production execution, and do not change business control flow for logging. Production builds strip direct `console.log` and `console.info` calls in project source; log-only work outside those calls must still be removed or guarded.

---

## Architecture Conventions

### Entry Points (`src/entrypoints/`)
- Content script: `src/entrypoints/content/index.tsx`
- Main-world script: `src/entrypoints/url-monitor-main-world.ts`
- Popup app: `src/entrypoints/popup/`
- Background: `src/entrypoints/background.ts`

### Boot Sequence
1. Content script boots, injects main-world script
2. Starts `urlMonitor` then `chatChangeDetector`
3. Mounts UI overlay via `renderOverlay`

### Gemini DOM Integration

- For code that queries, traverses, observes, or mutates Gemini-owned DOM, follow [`docs/agent_guides/gemini-dom.md`](docs/agent_guides/gemini-dom.md).

### Data Layer (Dexie/IndexedDB)
- Database: `src/data/db.ts` (name: `gemini_extension`)
- Access via repositories in `src/data/repositories`
- Use zod schemas for validation at repository boundaries
- Domain types in `src/domain`
- Keep timestamps (`createdAt`, `updatedAt`)

### Event Communication
- Use global `eventBus` from `src/utils/eventbus.ts`
- Define event names and types in `src/common/event.ts`
- Example:
  ```ts
  import { eventBus } from '@/utils/eventbus'
  eventBus.on('settings:open', (payload) => { /* ... */ })
  ```

### UI (Shadow DOM + Chakra)
- Mount UI inside Shadow DOM using `Provider` from `src/components/ui/provider-shadow-dom.tsx`
- Use Chakra components and the configured system theme from `src/components/ui/theme`
- Keep UI rendering within the Shadow DOM subtree
- When using Chakra overlay anchors such as `Popover.Trigger asChild`, the direct child must be a DOM element or a component that forwards `ref` and trigger props to the underlying Chakra/DOM element. If a custom trigger component does not use `forwardRef` and prop passthrough, Popover positioning can fall back to the viewport origin and appear in the top-left corner.
- Do not define inline `@keyframes` inside a Chakra component's `css` prop. Chakra v3's style normalization can produce invalid keyframe rules: `animation-name` and even a running animation timeline may exist while the element remains still. Define animations with `keyframes` from `@emotion/react` and interpolate the result into the animation value (for example, ``animation: `${float} 2.8s ease-in-out infinite` ``); Emotion registers the rules through the Shadow DOM cache. See `src/entrypoints/content/overlay/onboarding/animations.ts`.
- Verify animations by checking that keyframe rules are emitted and that computed transforms or opacity change over time in the live page; an animation name or advancing timeline alone is insufficient. Respect `prefers-reduced-motion` and confirm the browser loaded the latest extension build before evaluating motion.
- Before adding or changing a Chakra Dialog in the content-script UI, read [`docs/agent-guides/chakra-dialog.md`](docs/agent-guides/chakra-dialog.md).
- Common modules:
  - Settings panel: `src/components/setting-panel`
  - Toaster: `src/components/ui/toaster.tsx`

### i18n
- Use helper in `src/utils/i18n.ts`: `t(id, substitutions?)`
- Store translation keys in `src/locales/*.json`
- English (`en.json`) is the base; keep keys aligned in other locales
- Any i18n writing, review, or polishing work for `src/locales/*.json` must use the project-scoped `i18n-writer` subAgent defined in `.codex/agents/i18n-writer.toml`.

### Multi-Platform Differences
- Before changing Chrome/Firefox-specific behavior, check [`docs/platforms.md`](docs/platforms.md).
- Keep browser-specific code isolated with WXT `include`/`exclude` or `import.meta.env.FIREFOX`.

---

## Error Handling

- Prefer guard clauses over try/catch for control flow
- Avoid swallow-only catch handlers
- Validate inputs with zod schemas at repository boundaries
- Use zod for runtime validation

---

## Testing Guidelines

- Tests use Vitest with happy-dom
- Keep tests colocated with components (e.g., `src/components/setting-panel/__tests__/some.test.tsx`)
- Follow existing test patterns in the codebase

---

## Important Notes

- **Manifest**: Generated from `wxt.config.ts`. Do not edit the legacy root `manifest.json` for WXT builds.
- **Post-install**: `postinstall` runs `wxt prepare` automatically.
- **Legacy files**: See `.cursor/rules/legacy-files-note.mdc` for deprecated files to avoid modifying.

## Git Naming

- Use Conventional Commits: `<type>(<scope>): <description>`.
- Name branches `<type>/<short-description>`, for example `fix/tab-title-spark-task`.
