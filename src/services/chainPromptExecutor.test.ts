import { afterEach, beforeEach, expect, it } from 'vitest'
import { vi } from 'vitest'
import type { ChainPrompt } from '@/domain/chain-prompt/types'
import { chainPromptExecutor } from './chainPromptExecutor'

const prompt: ChainPrompt = {
  id: 'test',
  name: 'Test chain',
  createdAt: '',
  updatedAt: '',
  variables: [],
  steps: [
    { id: 'first', prompt: 'First' },
    { id: 'second', prompt: 'Second: {{Step1.output}}' },
  ],
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

function mountChat(onSend: (step: number) => void) {
  document.body.innerHTML = `
    <chat-window>
      <rich-textarea><div class="ql-editor textarea new-input-ui" contenteditable="true"></div></rich-textarea>
      <div data-test-id="send-button-container"></div>
    </chat-window>
  `
  const chat = document.querySelector('chat-window')!
  const editor = chat.querySelector('.ql-editor')!
  const controls = chat.querySelector('[data-test-id="send-button-container"]')!
  const sent: string[] = []
  const setButton = (state: 'submit' | 'stop') => {
    controls.innerHTML = `<gem-icon-button class="send-button ${state}">
      <button aria-label="${state === 'stop' ? 'Stop response' : 'Send message'}"></button>
    </gem-icon-button>`
  }
  editor.addEventListener('input', () => setButton('submit'))
  controls.addEventListener('click', () => {
    sent.push(editor.textContent ?? '')
    onSend(sent.length)
  })

  const reply = (text: string, streaming = false) => {
    const response = document.createElement('model-response')
    response.innerHTML = `<bard-avatar><span class="avatar_spinner_animation"
      style="visibility:${streaming ? 'visible' : 'hidden'}"></span></bard-avatar>
      <message-content class="markdown"></message-content>`
    response.querySelector('message-content')!.textContent = text
    if (streaming) {
      const spinner = response.querySelector<HTMLElement>('.avatar_spinner_animation')!
      vi.spyOn(spinner, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    }
    chat.append(response)
    return response
  }
  return { chat, sent, controls, setButton, reply }
}

it('uses a new reply that completes before the first wait sample and sends each step once', async () => {
  const fixture = mountChat(step => fixture.reply(step === 1 ? 'amber' : 'OK'))
  const run = chainPromptExecutor.run({ prompt, variables: {} }, { chatWindow: fixture.chat })

  await vi.advanceTimersByTimeAsync(2000)
  expect(fixture.sent).toEqual(['First', 'Second: amber'])
  expect(await run).toMatchObject({ status: 'succeeded', steps: [{ outputText: 'amber' }, { outputText: 'OK' }] })
  expect(vi.getTimerCount()).toBe(0)
})

it('completes after the original button is removed and the retained spinner is no longer rendered', async () => {
  const fixture = mountChat(step => {
    if (step === 2) {
      fixture.reply('OK')
      return
    }
    fixture.setButton('stop')
    const reply = fixture.reply('partial', true)
    setTimeout(() => fixture.controls.replaceChildren(), 150)
    setTimeout(() => {
      const spinner = reply.querySelector<HTMLElement>('.avatar_spinner_animation')!
      spinner.parentElement!.hidden = true
      vi.mocked(spinner.getClientRects).mockReturnValue({ length: 0 } as DOMRectList)
      reply.querySelector('message-content')!.textContent = 'amber'
    }, 1100)
  })
  const run = chainPromptExecutor.run({ prompt, variables: {} }, { chatWindow: fixture.chat })

  await vi.advanceTimersByTimeAsync(1250)
  expect(fixture.sent).toEqual(['First'])
  await vi.advanceTimersByTimeAsync(2000)
  expect(fixture.sent).toEqual(['First', 'Second: amber'])
  expect((await run).status).toBe('succeeded')
})

it('checks a replacement stop button before advancing to the next step', async () => {
  const fixture = mountChat(step => {
    if (step === 2) {
      fixture.reply('OK')
      return
    }
    fixture.setButton('stop')
    fixture.reply('amber')
    setTimeout(() => fixture.setButton('stop'), 150)
    setTimeout(() => fixture.controls.replaceChildren(), 1100)
  })
  const run = chainPromptExecutor.run({ prompt, variables: {} }, { chatWindow: fixture.chat })

  await vi.advanceTimersByTimeAsync(1250)
  expect(fixture.sent).toEqual(['First'])
  await vi.advanceTimersByTimeAsync(2000)
  expect(fixture.sent).toEqual(['First', 'Second: amber'])
  expect((await run).status).toBe('succeeded')
})

it('times out without using an old reply or retrying an already clicked send button', async () => {
  const fixture = mountChat(() => fixture.controls.replaceChildren())
  fixture.reply('previous conversation output')
  const run = chainPromptExecutor.run({ prompt, variables: {} }, { chatWindow: fixture.chat })

  await vi.advanceTimersByTimeAsync(301000)
  expect(fixture.sent).toEqual(['First'])
  expect(await run).toMatchObject({ status: 'failed', steps: [{ error: 'Model response timeout' }] })
  expect(vi.getTimerCount()).toBe(0)
})
