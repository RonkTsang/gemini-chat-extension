/**
 * Execution Coordinator
 * Responsible for coordinating Chain Prompt execution and external state management
 */

import { chainPromptExecutor } from './chainPromptExecutor'
import { useChainPromptStore } from '@/stores/chainPromptStore'
import { eventBus } from '@/utils/eventbus'
import type { ChainPrompt, RunResult } from '@/domain/chain-prompt/types'
import { ChatChangeEvent } from '@/common/event'

export interface ExecutionCoordinatorOptions {
  enableUrlMonitoring?: boolean
  onExecutionAborted?: (reason: string) => void
}

class ExecutionCoordinator {
  private unsubscribeChatChange: (() => void) | null = null
  private abortController: AbortController | null = null
  private isExecuting = false

  /**
   * Start executing Chain Prompt
   */
  async executeChainPrompt(
    prompt: ChainPrompt,
    variables: Record<string, string>,
    options: ExecutionCoordinatorOptions = {}
  ): Promise<RunResult> {
    const {
      enableUrlMonitoring = true,
      onExecutionAborted
    } = options

    const controller = useChainPromptStore.getState().running.abortController ?? new AbortController()
    this.abortController = controller
    this.isExecuting = true

    // Setup chat switch monitoring
    if (enableUrlMonitoring) {
      this.setupChatChangeMonitoring(onExecutionAborted)
    }

    try {
      // Execute Chain Prompt
      return await chainPromptExecutor.run(
        { prompt, variables },
        {
          abortSignal: controller.signal,
          onStepStart: (stepIndex, stepName, promptText) => {
            const { updateStepStatus } = useChainPromptStore.getState()
            updateStepStatus(stepIndex, 'running')
          },
          onStepComplete: (stepIndex, output) => {
            const { updateStepStatus } = useChainPromptStore.getState()
            updateStepStatus(stepIndex, 'succeeded')
          },
          onStepError: (stepIndex, error) => {
            const { updateStepStatus } = useChainPromptStore.getState()
            updateStepStatus(stepIndex, 'failed', error)
          }
        }
      )
    } finally {
      // Cleanup resources
      if (this.abortController === controller) this.cleanup()
    }
  }

  /**
   * Abort execution
   */
  abortExecution(): void {
    this.abortController?.abort()
    this.cleanup()
  }

  /**
   * Setup chat switch monitoring
   */
  private setupChatChangeMonitoring(onExecutionAborted?: (reason: string) => void): void {
    // Listen for chat switch events
    const handleChatChange = (eventData: ChatChangeEvent) => {
      if (this.isExecuting) {
        if (eventData.isFromNewChat) {
          return;
        }
        console.warn('[ExecutionCoordinator] Chat switched during execution, aborting...', eventData)
        
        // Abort execution
        this.abortExecution()
        
        // Emit chat switch abort event for UI layer processing
        eventBus.emit('execution:aborted-by-chat-switch', {
          reason: 'chat_switched',
          originalUrl: eventData.originalUrl,
          currentUrl: eventData.currentUrl,
          timestamp: eventData.timestamp
        })

        // Notify external callers
        onExecutionAborted?.(`Chat switched: ${eventData.originalUrl} -> ${eventData.currentUrl}`)
      }
    }

    // Listen to event bus
    eventBus.on('chatchange', handleChatChange)
  }

  /**
   * Cleanup resources
   */
  private cleanup(): void {
    // Stop chat switch monitoring
    if (this.unsubscribeChatChange) {
      this.unsubscribeChatChange()
      this.unsubscribeChatChange = null
    }
    
    this.abortController = null
    this.isExecuting = false
  }
}

// Global instance
export const executionCoordinator = new ExecutionCoordinator()


