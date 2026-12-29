// =============================================================================
// graph.ts
// Core state machine of the DocuAI agent: CHAT, RESEARCH, REPORT, ERROR.
// =============================================================================

import { REPORT_OUTPUT_PATH } from '../config.js';
import { toErrorMessage } from '../errors.js';
import { scrapeUrls } from '../tools/deepScraper.js';
import { writeReportAtomically } from '../tools/fileSystem.js';
import { searchDuckDuckGo } from '../tools/searchEngine.js';
import type { AgentState, Message } from '../types.js';

import { callLLM } from './llm.js';
import { CHAT_PROMPT, REPORT_PROMPT } from './prompts.js';

// =============================================================================
// Constants
// =============================================================================

/** Keywords that trigger the REPORT state (case-insensitive). */
const REPORT_TRIGGER_KEYWORDS = [
  'generate report',
  'create report',
  'give me the report',
  'give the report',
  'give me the result',
  'make a report',
  'write report',
  'save report',
  'final report',
  'export report',
  'report please',
  'report.txt',
];

/** Maximum number of internal state machine loops per user turn. */
const MAX_LOOPS = 8;

// =============================================================================
// Helpers
// =============================================================================

function isReportRequest(messages: readonly Message[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== 'user') continue;

    const normalizedText = message.content.toLowerCase();
    return REPORT_TRIGGER_KEYWORDS.some((keyword) => normalizedText.includes(keyword));
  }
  return false;
}

function findSearchCommand(text: string): string | null {
  const match = text.match(/^\[search:\s*([^\n\r\]]+)]$/im);
  if (!match?.[1]) return null;

  const query = match[1].trim();
  return query.length > 0 ? query : null;
}

function parseSuggestions(text: string): string[] {
  const match = text.match(/\[suggestions]([\S\s]*?)\[\/suggestions]/i);
  if (!match?.[1]) return [];

  return match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, 3);
}

function stripSuggestionsBlock(text: string): string {
  return text.replace(/\[suggestions][\S\s]*?\[\/suggestions]/i, '').trim();
}

// =============================================================================
// State machine
// =============================================================================

/**
 * Runs the agent state machine until the current user turn completes.
 * Returns the same state object with updated messages and turn output fields.
 */
export async function runGraph(state: AgentState): Promise<AgentState> {
  let loops = 0;
  let pendingSearchQuery: string | null = null;

  // Per-turn output fields must not leak across turns.
  state.finalReport = undefined;
  state.errorReason = undefined;
  state.suggestions = undefined;

  if (isReportRequest(state.messages)) {
    state.currentState = 'REPORT';
    console.log(`[Session: ${state.sessionId}] Report request detected -> switching to REPORT state`);
  } else if (state.currentState !== 'RESEARCH') {
    state.currentState = 'CHAT';
  }

  while (loops < MAX_LOOPS) {
    loops++;
    console.log(`[Session: ${state.sessionId}] State: ${state.currentState} (Loop ${loops}/${MAX_LOOPS})`);

    if (state.currentState === 'CHAT') {
      try {
        const responseText = await callLLM(state.messages, CHAT_PROMPT);
        const searchQuery = findSearchCommand(responseText);

        if (searchQuery) {
          console.log(`[Session: ${state.sessionId}] LLM requested search: "${searchQuery}"`);
          pendingSearchQuery = searchQuery;
          state.currentState = 'RESEARCH';
          continue;
        }

        state.suggestions = parseSuggestions(responseText);
        state.messages.push({
          role: 'assistant',
          content: stripSuggestionsBlock(responseText),
        });
        return state;
      } catch (error: unknown) {
        console.error(`[Session: ${state.sessionId}] Error in CHAT state:`, error);
        state.currentState = 'ERROR';
        state.errorReason = toErrorMessage(error);
        return state;
      }
    }

    if (state.currentState === 'RESEARCH') {
      try {
        if (!pendingSearchQuery) {
          throw new Error('RESEARCH state entered without a pending search query.');
        }

        console.log(`[Session: ${state.sessionId}] Searching for: "${pendingSearchQuery}"`);
        const urls = await searchDuckDuckGo(pendingSearchQuery);
        console.log(`[Session: ${state.sessionId}] Found ${urls.length} URLs:`, urls);

        let researchContext = 'No search results were found for this query.';
        if (urls.length > 0) {
          console.log(`[Session: ${state.sessionId}] Scraping ${urls.length} pages...`);
          const scrapedPages = await scrapeUrls(urls);
          researchContext = scrapedPages
            .map((page) => `SOURCE: ${page.url}\nTITLE: ${page.title}\n\n${page.markdown}`)
            .join('\n\n---\n\n');
        }

        state.messages.push({
          role: 'system',
          content: `[SEARCH RESULTS for "${pendingSearchQuery}"]\n\n${researchContext}\n\n[END OF SEARCH RESULTS]\n\nUse the above sources to answer the user's question accurately.`,
        });
      } catch (error: unknown) {
        console.error(`[Session: ${state.sessionId}] Error in RESEARCH state:`, error);
        state.messages.push({
          role: 'system',
          content: `[SEARCH FAILED]: ${toErrorMessage(error)}. Answer based on your existing knowledge.`,
        });
      } finally {
        pendingSearchQuery = null;
        state.currentState = 'CHAT';
      }
      continue;
    }

    if (state.currentState === 'REPORT') {
      try {
        console.log(`[Session: ${state.sessionId}] Generating final report...`);
        const reportText = await callLLM(state.messages, REPORT_PROMPT);

        await writeReportAtomically(reportText, REPORT_OUTPUT_PATH);
        console.log(`[Session: ${state.sessionId}] Report saved to ${REPORT_OUTPUT_PATH}`);

        state.finalReport = reportText;
        state.messages.push({
          role: 'assistant',
          content: `Your report has been generated and saved to **${REPORT_OUTPUT_PATH}**. It covers all the topics we discussed in this session. Let me know if you would like to continue exploring any topic or refine the report.`,
        });
        return state;
      } catch (error: unknown) {
        console.error(`[Session: ${state.sessionId}] Error in REPORT state:`, error);
        state.currentState = 'ERROR';
        state.errorReason = `Failed to generate report: ${toErrorMessage(error)}`;
        return state;
      }
    }

    return state;
  }

  console.warn(
    `[Session: ${state.sessionId}] Reached max loop limit (${MAX_LOOPS}) without completing. Last state: ${state.currentState}`,
  );
  state.currentState = 'ERROR';
  state.errorReason = 'Agent exceeded maximum processing loops. Please try again.';
  return state;
}
