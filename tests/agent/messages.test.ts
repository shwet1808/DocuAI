import { describe, expect, it } from 'vitest';

import { getLatestAssistantReply } from '../../src/agent/messages.js';

describe('getLatestAssistantReply', () => {
  it('returns the newest assistant reply at or after the turn start', () => {
    const messages = [
      { role: 'user' as const, content: 'old question' },
      { role: 'assistant' as const, content: 'old answer' },
      { role: 'user' as const, content: 'new question' },
      { role: 'system' as const, content: 'search results' },
      { role: 'assistant' as const, content: 'new answer' },
    ];

    expect(getLatestAssistantReply(messages, 2)).toBe('new answer');
    expect(getLatestAssistantReply(messages)).toBe('new answer');
  });

  it('returns an empty string when no assistant reply exists in range', () => {
    const messages = [
      { role: 'assistant' as const, content: 'old answer' },
      { role: 'system' as const, content: 'search results' },
    ];

    expect(getLatestAssistantReply(messages, 1)).toBe('');
  });
});
