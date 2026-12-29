// =============================================================================
// messages.ts
// Helpers for reading messages from the agent conversation history.
// =============================================================================

import type { Message } from '../types.js';

/** Returns the latest assistant reply at or after the given index, or an empty string. */
export function getLatestAssistantReply(messages: readonly Message[], fromIndex = 0): string {
  for (let i = messages.length - 1; i >= fromIndex; i--) {
    const message = messages[i];
    if (message?.role === 'assistant') {
      return message.content;
    }
  }
  return '';
}
