/**
 * Chain Prompt Executor Service
 * Drives execution step-by-step (Insert → Send → Wait → Output → Continue)
 */

import type { ChainPrompt, RunResult, RunResultStep } from '@/domain/chain-prompt/types'
import { templateEngine, type TemplateContext } from './templateEngine'
import { useChainPromptStore } from '@/stores/chainPromptStore'
import { getModelStatus, insertTextToEditor, sendMessage, stopModelResponse } from '@/utils/editorUtils'
import { getLastModelMessage, isModelRespondingByAvatar, type ModelMessage } from '@/utils/messageUtils'

const RESPONSE_POLL_INTERVAL_MS = 100
const RESPONSE_SETTLE_MS = 300
const RESPONSE_TIMEOUT_MS = 5 * 60 * 1000

export interface ExecutionOptions {
  chatWindow?: Element
  abortSignal?: AbortSignal
  onStepStart?: (stepIndex: number, stepName: string, prompt: string) => void
  onStepComplete?: (stepIndex: number, output: string) => void
  onStepError?: (stepIndex: number, error: string) => void
}

class ChainPromptExecutor {
  // Configuration for retrying message sending
  private retryCount = 10;
  private retryDelay = 300;
  
  // Configuration for waiting for last model message to finish
  private waitForLastMsgFinishOptions = { ms: 500, maxCount: 20 };

  /**
   * Execute Chain Prompt
   */
  async run(
    params: { prompt: ChainPrompt; variables: Record<string, string> },
    options: ExecutionOptions = {}
  ): Promise<RunResult> {
    const { prompt, variables } = params
    const { chatWindow, abortSignal, onStepStart, onStepComplete, onStepError } = options
    
    const effectiveSignal = abortSignal ?? new AbortController().signal

    const result: RunResult = {
      status: 'running',
      steps: [],
      startedAt: new Date().toISOString()
    }
    
    const context: TemplateContext = {
      variables,
      stepOutputs: new Map()
    }
    
    // Execute each step in order
    for (let i = 0; i < prompt.steps.length; i++) {
      // Check if aborted
      if (effectiveSignal.aborted) {
        result.status = 'aborted'
        result.finishedAt = new Date().toISOString()
        return result
      }

      const step = prompt.steps[i]
      const stepName = step.name || `Step ${i + 1}`
      const stepResult: RunResultStep = {
        stepIndex: i,
        stepId: step.id,
        inputPrompt: ''
      }

      try {
        // Render template
        const { prompt: renderedPrompt } = templateEngine.renderWithValidation(step.prompt, context, i)
        stepResult.inputPrompt = renderedPrompt
        // Sync rendered prompt to UI (to replace {{variable}} display)
        try {
          useChainPromptStore.getState().updateStepPrompt?.(i, renderedPrompt)
        } catch {}

        onStepStart?.(i, stepName, renderedPrompt)

        // Execute step: Insert → Send → Wait
        const output = await this.executeStep(renderedPrompt, chatWindow, effectiveSignal)

        stepResult.outputText = output
        context.stepOutputs.set(i, output)

        onStepComplete?.(i, output)
      } catch (error) {
        // Check if it is an abort error
        if (error instanceof Error && (error.name === 'AbortError' || effectiveSignal.aborted)) {
          const abortMessage = 'Execution aborted by user'
          stepResult.error = abortMessage
          result.status = 'aborted'
          onStepError?.(i, abortMessage)
          result.steps.push(stepResult)
          result.finishedAt = new Date().toISOString()
          return result
        }

        const errorMessage = error instanceof Error ? error.message : 'Unknown error'
        stepResult.error = errorMessage
        result.status = 'failed'

        onStepError?.(i, errorMessage)

        result.steps.push(stepResult)
        result.finishedAt = new Date().toISOString()
        return result
      }

      result.steps.push(stepResult)
    }

    result.status = 'succeeded'
    result.finishedAt = new Date().toISOString()
    return result
  }

  /**
   * Execute a single step
   */
  private async executeStep(
    prompt: string, 
    chatWindow: Element | undefined, 
    signal: AbortSignal
  ): Promise<string> {
    // 1. Insert prompt into editor
    const inserted = insertTextToEditor(prompt, chatWindow)
    if (!inserted) {
      throw new Error('Failed to insert prompt into editor')
    }
    const lastModelMessage = getLastModelMessage(chatWindow)
    if (lastModelMessage) {
      await this.waitForLastModelMsgFinish(lastModelMessage, this.waitForLastMsgFinishOptions)
    }

    let retriesLeft = this.retryCount
    while (true) {
      await this.sleep(this.retryDelay)
      signal.throwIfAborted()
      const previousResponseIndex = getLastModelMessage(chatWindow)?.index ?? -1
      const sent = sendMessage(chatWindow)
      if (sent.success) {
        // A successful click may already have produced a reply or replaced the composer.
        // Await a new turn instead of inferring submission from the old button.
        return this.waitForModelCompletion(previousResponseIndex, chatWindow, signal)
      }
      if (sent.reason === 'failed_to_send_message' || retriesLeft === 0) {
        throw new Error(`Failed to send message, reason: ${sent.reason}`)
      }
      retriesLeft--
    }
  }

  /**
   * Wait for the last model message to finish responding
   * It used before sending message to ensure the last model message has finished responding
   */
  private async waitForLastModelMsgFinish(lastModelMessage: ModelMessage, interval: { ms: number, maxCount: number }) {
    return new Promise<boolean>((res) => {
      const isResponding = isModelRespondingByAvatar(lastModelMessage)
      if (!isResponding) {
        // if not responding, it means the model has finished responding
        return res(true)
      } else {
        // if responding, poll to check if the model has finished responding
        let count = 0;
        const startAt = Date.now();
        console.log('waitForLastModelMsgFinish: model is responding, start polling')
        const intervalId = setInterval(() => {
          const isResponding = isModelRespondingByAvatar(lastModelMessage)
          if (!isResponding) {
            console.log('waitForLastModelMsgFinish: model has finished responding, had waited for', (count + 1) * interval.ms / 1000)
            clearInterval(intervalId)
            res(true)
          }

          // check if the polling has reached the max count
          count++;
          if (count >= interval.maxCount) {
            clearInterval(intervalId)
            console.log('waitForLastModelMsgFinish: polling has reached the max count, had waited for', (Date.now() - startAt) / 1000)
            res(false)
          }
        }, interval.ms)
      }
    })
  }

  /**
   * Wait for a new, settled response using the current composer and response on every sample.
   */
  private waitForModelCompletion(
    previousResponseIndex: number,
    chatWindow: Element | undefined,
    signal: AbortSignal
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const trace = document.documentElement.hasAttribute('data-gpk-e2e-chain-trace')
      let candidate: { element: Element; content: string; since: number } | undefined
      let tracedState: string | undefined
      const recordState = (state: string) => {
        if (!trace || state === tracedState) return
        tracedState = state
        document.dispatchEvent(new CustomEvent('gpk:e2e:reply-wait-state', { detail: state }))
      }

      const cleanup = () => {
        observer.disconnect()
        window.clearInterval(poll)
        window.clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
      }
      const abort = () => {
        cleanup()
        stopModelResponse(chatWindow)
        reject(new Error('Execution aborted'))
      }
      const readCompletion = () => {
        const response = getLastModelMessage(chatWindow)
        let blocked: string | undefined
        if (!response || response.index <= previousResponseIndex) blocked = 'no-new-reply'
        else if (!response.content) blocked = 'reply-empty'
        else if (getModelStatus(chatWindow).isResponding) blocked = 'composer-responding'
        else if (isModelRespondingByAvatar(response)) blocked = 'reply-spinner-visible'
        if (blocked || !response) {
          recordState(blocked ?? 'no-new-reply')
          candidate = undefined
          return
        }
        recordState('reply-settling')
        const now = performance.now()
        if (candidate?.element !== response.element || candidate.content !== response.content) {
          candidate = { element: response.element, content: response.content, since: now }
          return
        }
        // A missing button can be a remount during streaming. Require the new reply
        // to stay unchanged while neither the composer nor the reply indicates activity.
        if (now - candidate.since < RESPONSE_SETTLE_MS) return
        cleanup()
        if (trace) document.dispatchEvent(new Event('gpk:e2e:reply-wait-completed'))
        resolve(response.content)
      }

      const sample = () => {
        try {
          readCompletion()
        } catch (error) {
          cleanup()
          if (trace) document.dispatchEvent(new Event('gpk:e2e:reply-wait-error'))
          reject(error)
        }
      }
      // Observe the chat container, so changes still wake the waiter when Gemini
      // removes or replaces the current composer. The interval checks text settling.
      const observer = new MutationObserver(sample)
      const root = chatWindow ?? document.querySelector('chat-window')?.parentElement ?? document.body
      observer.observe(root, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'aria-label', 'style', 'hidden'],
      })
      const poll = window.setInterval(sample, RESPONSE_POLL_INTERVAL_MS)
      const timeout = window.setTimeout(() => {
        cleanup()
        reject(new Error('Model response timeout'))
      }, RESPONSE_TIMEOUT_MS)
      if (signal.aborted) {
        abort()
        return
      }
      signal.addEventListener('abort', abort, { once: true })
      if (trace) document.dispatchEvent(new Event('gpk:e2e:reply-wait-started'))
      sample()
    })
  }

  /**
   * Utility function: sleep
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }
}

export const chainPromptExecutor = new ChainPromptExecutor()
