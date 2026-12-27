import { resolveLexicalEditor, resolveTranscript } from './lagecy/dom'

export const MODE_BUTTON = 'button[data-test-id="bard-mode-menu-button"]'

type Composer = {
  grid: HTMLElement
  slots: HTMLElement[]
  modelGroup: HTMLElement
  model: HTMLElement
}

function branch(owner: HTMLElement, target: HTMLElement): HTMLElement | undefined {
  return Array.from(owner.children).find((node): node is HTMLElement =>
    node instanceof HTMLElement && node.contains(target))
}

// The nearest common owner of the editor and the model switcher is the composer grid.
// Internal wrappers and the order of its three functional regions vary with draft height.
export function resolveComposer(editor: HTMLElement): Composer | undefined {
  const form = editor.closest('form')
  if (!form) return
  const models = form.querySelectorAll<HTMLElement>(MODE_BUTTON)
  if (models.length !== 1) return
  const model = models[0]
  const grid = editor.closest<HTMLElement>(`div:has(${MODE_BUTTON})`)
  if (!grid || !form.contains(grid) || getComputedStyle(grid).display !== 'grid') return
  const modelGroup = branch(grid, model)
  if (!modelGroup || modelGroup.contains(editor)) return
  const slots = Array.from(grid.querySelectorAll<HTMLElement>(':scope > :not(.gpk-follow-draft-cards)'))
  return { grid, slots, modelGroup, model }
}

export function resolvePromptAnchor(): HTMLElement | undefined {
  const transcript = resolveTranscript()
  const editor = transcript && resolveLexicalEditor(transcript)
  const composer = editor && resolveComposer(editor)
  if (composer) return branch(composer.modelGroup, composer.model)
}
