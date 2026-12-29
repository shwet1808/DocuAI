import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { runGraph } from '../../src/agent/graph.js';
import type { AgentState } from '../../src/types.js';

const { writeReportAtomicallyMock, searchDuckDuckGoMock, scrapeUrlsMock } = vi.hoisted(() => ({
  writeReportAtomicallyMock: vi.fn(),
  searchDuckDuckGoMock: vi.fn(),
  scrapeUrlsMock: vi.fn(),
}));

vi.mock('../../src/tools/fileSystem.js', () => ({
  writeReportAtomically: writeReportAtomicallyMock,
}));

vi.mock('../../src/tools/searchEngine.js', () => ({
  searchDuckDuckGo: searchDuckDuckGoMock,
}));

vi.mock('../../src/tools/deepScraper.js', () => ({
  scrapeUrls: scrapeUrlsMock,
}));

function createState(messages: AgentState['messages']): AgentState {
  return {
    sessionId: 'test-session',
    messages: [...messages],
    currentState: 'CHAT',
  };
}

function mockLLMResponse(content: string): Mock {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ choices: [{ message: { content } }] }),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function getRequestBody(fetchMock: Mock): { max_tokens?: number; model?: string } {
  const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
  const body = requestInit?.body;
  if (typeof body !== 'string') {
    throw new Error('Expected a JSON string request body');
  }
  return JSON.parse(body) as { max_tokens?: number; model?: string };
}

describe('runGraph', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test-api-key';
    delete process.env.OPENROUTER_MAX_TOKENS;
    writeReportAtomicallyMock.mockReset();
    searchDuckDuckGoMock.mockReset();
    scrapeUrlsMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends a bounded max_tokens value and extracts suggestions', async () => {
    const fetchMock = mockLLMResponse(
      'Hello there!\n\n[SUGGESTIONS]\n1. First question\n2. Second question\n3. Third question\n[/SUGGESTIONS]',
    );

    const result = await runGraph(createState([{ role: 'user', content: 'Hi' }]));

    expect(result.currentState).toBe('CHAT');
    expect(getRequestBody(fetchMock).max_tokens).toBe(4096);

    const assistantMessage = result.messages.find((message) => message.role === 'assistant');
    expect(assistantMessage?.content).toBe('Hello there!');
    expect(result.suggestions).toEqual(['First question', 'Second question', 'Third question']);
    expect(result.messages.some((message) => message.role === 'system')).toBe(false);
  });

  it('uses OPENROUTER_MAX_TOKENS when configured', async () => {
    process.env.OPENROUTER_MAX_TOKENS = '1234';
    const fetchMock = mockLLMResponse('Reply');

    await runGraph(createState([{ role: 'user', content: 'Hi' }]));

    expect(getRequestBody(fetchMock).max_tokens).toBe(1234);
  });

  it('runs RESEARCH then returns to CHAT with injected search results', async () => {
    searchDuckDuckGoMock.mockResolvedValue(['https://example.com']);
    scrapeUrlsMock.mockResolvedValue([
      { url: 'https://example.com', title: 'Example', markdown: 'Example content' },
    ]);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ choices: [{ message: { content: '[SEARCH: test query]' } }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            choices: [
              {
                message: {
                  content: 'Answer\n[SUGGESTIONS]\n1. A\n2. B\n3. C\n[/SUGGESTIONS]',
                },
              },
            ],
          }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const result = await runGraph(createState([{ role: 'user', content: 'What is new?' }]));

    expect(searchDuckDuckGoMock).toHaveBeenCalledWith('test query');
    expect(scrapeUrlsMock).toHaveBeenCalledWith(['https://example.com']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.currentState).toBe('CHAT');

    const searchResultsMessage = result.messages.find((message) =>
      message.content.startsWith('[SEARCH RESULTS for "test query"]'),
    );
    expect(searchResultsMessage?.content).toContain('Example content');

    const lastAssistant = [...result.messages].reverse().find((message) => message.role === 'assistant');
    expect(lastAssistant?.content).toBe('Answer');
    expect(result.suggestions).toEqual(['A', 'B', 'C']);
    expect(
      result.messages.some(
        (message) => message.role === 'assistant' && message.content.startsWith('[SEARCH:'),
      ),
    ).toBe(false);
  });

  it('generates a report and clears finalReport on the next turn', async () => {
    mockLLMResponse('# Report\n\nSome content');

    const reportState = await runGraph(createState([{ role: 'user', content: 'generate report' }]));

    expect(reportState.currentState).toBe('REPORT');
    expect(reportState.finalReport).toBe('# Report\n\nSome content');
    expect(reportState.suggestions).toBeUndefined();
    expect(writeReportAtomicallyMock).toHaveBeenCalledTimes(1);

    reportState.messages.push({ role: 'user', content: 'Hello again' });
    mockLLMResponse('Normal reply\n[SUGGESTIONS]\n1. A\n2. B\n3. C\n[/SUGGESTIONS]');

    const nextState = await runGraph(reportState);

    expect(nextState.currentState).toBe('CHAT');
    expect(nextState.finalReport).toBeUndefined();
    expect(nextState.errorReason).toBeUndefined();
  });

  it('reports API errors as ERROR state and recovers on the next turn', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 402,
        text: () => Promise.resolve('insufficient credits'),
      }),
    );

    const failedState = await runGraph(createState([{ role: 'user', content: 'Hi' }]));

    expect(failedState.currentState).toBe('ERROR');
    expect(failedState.errorReason).toContain('402');

    failedState.messages.push({ role: 'user', content: 'Try again' });
    mockLLMResponse('Recovered');

    const recoveredState = await runGraph(failedState);

    expect(recoveredState.currentState).toBe('CHAT');
    expect(recoveredState.errorReason).toBeUndefined();
  });
});
