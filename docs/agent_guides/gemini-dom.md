# Gemini DOM Guide

Applies to code that queries, traverses, observes, or mutates Gemini-owned DOM.

- **Evidence:** Inspect the current live DOM or a captured fixture before changing selectors. Do not add selectors for an unobserved DOM shape.
- **Precise identity:** Resolve through a verified ownership chain, scoped at each step; for example, `conversation key -> unique row -> row-local action trigger -> native button`. Prefer stable technical attributes, element semantics, explicit ownership references, and route identity.
- **Candidates:** Each fallback must be a complete, observed selector contract, evaluated and validated independently in priority order. Do not use a broad union to hide which contract matched.
- **No guessing:** Do not identify nodes through arbitrary parent/sibling searches, keyword or icon scoring, localized text, transient classes, visibility, or geometry. Zero or multiple matches must fail; destructive operations must never widen the search.
- **Code boundary:** Keep Gemini selectors and pure resolvers in a feature-local `dom.ts`, `*.dom.ts`, or `selectors.ts`/`resolver.ts`. Workflow and UI code call named resolvers instead of embedding selectors.

## Modern desktop regression

- Resolve native regions from their semantic owners and unique controls. Do not use telemetry (`jslog`, `data-ve-uid`), generated class names, wrapper depth, or sibling indices as identity. Use adjacency only to position an extension element after identifying its anchor. Style the sidebar entry independently of Settings.
- Run `pnpm build`, then `pnpm e2e` for legacy and `pnpm e2e modern` for modern. Repeat the modern command with `GPK_DOM_STRESS=1` to insert wrappers, remove telemetry, rename generated classes and perturb the layout before mounting. The desktop steps also move the header and introduce an ambiguous action group at runtime.
- To exercise a saved page, set `GPK_SNAPSHOT` to the local HTML path for the modern command, with its companion `_files` folder alongside it. Repeat with stress enabled. Mutations affect only the in-memory copy. Keep raw captures out of version control. A populated draft runs the focused draft checks only.
