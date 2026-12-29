// =============================================================================
// agentGraph.ts
// The core brain of the DocuAI agent.
//
// This module implements a 3-state machine:
//
//   CHAT     → The default conversational state. The LLM reads the conversation
//              history, optionally triggers a web search, then responds with an
//              expert answer and suggests 3 follow-up questions.
//
//   RESEARCH → An internal helper state. When the LLM decides it needs fresh
//              web data, it outputs a [SEARCH: <query>] command. This state
//              runs the search + scrape pipeline and returns to CHAT.
//
//   REPORT   → Activated when the user says "generate report" (or similar).
//              The LLM compiles all conversation info into a detailed report
//              which is then saved to report.txt.
//
// Usage:
//   const updatedState = await runGraph(state);
// =============================================================================

import dotenv from 'dotenv';

import { scrapeUrls } from '../tools/deepScraper.js';
import { writeReportAtomically } from '../tools/fileSystem.js';
import { searchDuckDuckGo } from '../tools/searchEngine.js';
import type { AgentState, Message } from '../types.js';

dotenv.config({ quiet: true });

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Keywords that trigger the REPORT state.
 * If the user's message contains any of these, we generate the report.
 * All matches are case-insensitive.
 */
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

/**
 * Maximum number of internal state machine loops per user turn.
 * Prevents infinite loops (e.g. RESEARCH keeps failing and CHAT keeps retrying).
 */
const MAX_LOOPS = 8;

// OpenRouter reserves credit for max_tokens; override via OPENROUTER_MAX_TOKENS.
const DEFAULT_MAX_TOKENS = 4096;

/** Abort an LLM request if OpenRouter does not respond within this window. */
const LLM_TIMEOUT_MS = 90_000;

// =============================================================================
// SYSTEM PROMPTS
// =============================================================================

/**
 * The base identity of the agent injected into every LLM call.
 * Establishes role, time context, and command syntax.
 */
const BASE_IDENTITY = `You are DocuAI — an expert research agent with deep knowledge across all domains.
Today's date is ${new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })}.
Always prioritize the most up-to-date information (2026). When referencing facts, be specific and cite sources when you have them.

IMPORTANT COMMAND SYNTAX (use these exactly when needed):
- To search the web for information, output on its own line: [SEARCH: <your search query here>]
- Do NOT output [SEARCH:] in regular conversation — only use it when you genuinely need fresh external data.
`;

/**
 * System prompt for the CHAT state.
 *
 * The LLM must:
 * 1. Decide if it needs a web search. If yes, output [SEARCH: query] and NOTHING ELSE.
 * 2. If search results are already in context, give a full expert answer.
 * 3. Always end with exactly 3 follow-up suggestions inside a [SUGGESTIONS] block.
 */
const CHAT_PROMPT = `${BASE_IDENTITY}

YOUR TASK IN THIS TURN:
You are having a conversation with the user. They have asked a question or are continuing a discussion.

STEP 1 — Decide if you need web data:
  - If the conversation history already has relevant, recent search results for the question → skip to STEP 2.
  - If you need fresh, up-to-date data to answer well → output ONLY this line (nothing else):
    [SEARCH: <your search query>]
    Wait for the search results to be added to your context before answering.

STEP 2 — Give a thorough expert answer:
  - Answer the user's question in detail.
  - Organize the response with clear headings, bullet points, or tables where useful.
  - Be specific with dates, numbers, and facts.
  - If you used search results, weave them naturally into your answer.

STEP 3 — Always end your response with this EXACT block (3 suggested follow-ups):
[SUGGESTIONS]
1. <suggested follow-up question 1>
2. <suggested follow-up question 2>
3. <suggested follow-up question 3>
[/SUGGESTIONS]

The suggestions should be genuinely useful next questions the user would want to explore.
`;

/**
 * System prompt for the REPORT state.
 *
 * The LLM must compile all conversation data into a clean, structured report.
 * The output goes directly into report.txt — no markdown fences, no chat filler.
 */
const REPORT_PROMPT = `${BASE_IDENTITY}

YOUR TASK IN THIS TURN:
The user has requested a final report. Read the ENTIRE conversation history and compile everything
into a comprehensive, well-organized research report.

REPORT REQUIREMENTS:
- Start with a clear TITLE and DATE
- Include an EXECUTIVE SUMMARY (3-5 sentences overview)
- Organize content under clear numbered SECTIONS with headings
- Use tables, bullet points, and structured layouts for readability
- Include all key facts, dates, statistics, and insights discussed
- Add a SOURCES section at the end if any URLs were referenced
- Use plain text formatting only (no markdown code blocks, no triple-backtick fences)
- Write the complete report — do NOT truncate or summarize excessively

The output you generate will be saved DIRECTLY to report.txt. Write only the report content.
`;

// =============================================================================
// LLM CALLER
// =============================================================================

function getMaxTokens(): number {
  const raw = (process.env.OPENROUTER_MAX_TOKENS ?? '').trim();
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_TOKENS;
}

/** Calls OpenRouter with the conversation history and returns the trimmed response text. */
async function callLLM(messages: Message[], systemPrompt: string): Promise<string> {
  const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const model = (process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash').trim();

  if (!apiKey || apiKey === 'your_key') {
    throw new Error('Please configure a valid OPENROUTER_API_KEY in your .env file.');
  }

  const payload = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages, // Append the full conversation history after the system prompt
    ],
    temperature: 0.3, // Slightly higher than 0.1 to allow natural, varied responses
    max_tokens: getMaxTokens(),
  };

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/shwet1808/DocuAI',
      'X-Title': 'DocuAI',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter API error: ${response.status} - ${errorText}`);
  }

  const data: any = await response.json();
  const content = data?.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('LLM returned an empty response.');
  }

  return content.trim();
}

// =============================================================================
// UTILITY: Report trigger detection
// =============================================================================

/**
 * Checks if the user's latest message is requesting a report.
 * Looks at the last user message in the conversation history.
 *
 * @param messages - The full conversation history
 * @returns true if the user wants a report generated
 */
function isReportRequest(messages: Message[]): boolean {
  // Find the last user message
  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');
  if (!lastUserMessage) return false;

  const normalizedText = lastUserMessage.content.toLowerCase();

  // Check if any trigger keyword appears in the message
  return REPORT_TRIGGER_KEYWORDS.some((keyword) => normalizedText.includes(keyword));
}

// =============================================================================
// UTILITY: Extract [SEARCH: query] command
// =============================================================================

/**
 * Finds a [SEARCH: query] command on its own line in the LLM response.
 *
 * @param text - The LLM response text
 * @returns    - The trimmed search query, or null if no command is present
 */
function findSearchCommand(text: string): string | null {
  const match = text.match(/^\[search:\s*([^\n\r\]]+)]$/im);
  if (!match?.[1]) return null;

  const query = match[1].trim();
  return query.length > 0 ? query : null;
}

// =============================================================================
// UTILITY: Parse suggestions from LLM response
// =============================================================================

/**
 * Extracts the 3 follow-up suggestions from the LLM's response.
 * The LLM is instructed to wrap suggestions in [SUGGESTIONS]...[/SUGGESTIONS] tags.
 *
 * @param text - The full LLM response text
 * @returns    - Array of suggestion strings (empty array if not found)
 */
function parseSuggestions(text: string): string[] {
  // Match everything between [SUGGESTIONS] and [/SUGGESTIONS]
  const match = text.match(/\[suggestions]([\S\s]*?)\[\/suggestions]/i);
  if (!match || !match[1]) return [];

  // Split by newline, filter lines that start with a number (1. 2. 3.)
  return match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d+\.\s*/, '').trim()) // Remove "1. " prefix
    .filter((line) => line.length > 0) // Remove empty lines
    .slice(0, 3);
}

// =============================================================================
// UTILITY: Strip suggestions block from response text
// =============================================================================

/**
 * Removes the [SUGGESTIONS]...[/SUGGESTIONS] block from the LLM's reply
 * so the main answer text is clean when displayed to the user.
 *
 * @param text - The full LLM response text
 * @returns    - The answer text without the suggestions block
 */
function stripSuggestionsBlock(text: string): string {
  return text.replace(/\[suggestions][\S\s]*?\[\/suggestions]/i, '').trim();
}

// =============================================================================
// MAIN STATE MACHINE
// =============================================================================

/**
 * The core agent execution loop.
 * Takes the current state, runs the appropriate node(s), and returns the updated state.
 *
 * The loop runs multiple times per user turn to handle intermediate states
 * like RESEARCH (which immediately returns to CHAT after fetching data).
 *
 * @param state - The current agent state (including conversation history)
 * @returns     - Updated state after processing
 */
export async function runGraph(state: AgentState): Promise<AgentState> {
  let loops = 0;

  // Per-turn output fields must not leak across turns.
  state.finalReport = undefined;
  state.errorReason = undefined;

  // ── Pre-check: Did the user ask for a report? ──────────────────────────────
  // We check this BEFORE entering the state loop so the REPORT state is
  // always triggered correctly regardless of the current state.
  if (isReportRequest(state.messages)) {
    state.currentState = 'REPORT';
    console.log(`[Session: ${state.sessionId}] Report request detected → switching to REPORT state`);
  } else if (state.currentState !== 'RESEARCH') {
    // For all normal conversational turns, always start in CHAT
    state.currentState = 'CHAT';
  }

  // ── Main state machine loop ────────────────────────────────────────────────
  while (loops < MAX_LOOPS) {
    loops++;
    console.log(`[Session: ${state.sessionId}] State: ${state.currentState} (Loop ${loops}/${MAX_LOOPS})`);

    // ──────────────────────────────────────────────────────────────────────────
    // CHAT STATE
    // The agent reads the conversation and either triggers a search OR answers.
    // ──────────────────────────────────────────────────────────────────────────
    if (state.currentState === 'CHAT') {
      try {
        const responseText = await callLLM(state.messages, CHAT_PROMPT);

        // Check if the LLM wants to search the web before answering
        const searchQuery = findSearchCommand(responseText);

        if (searchQuery) {
          // LLM wants web data — store the query and switch to RESEARCH
          console.log(`[Session: ${state.sessionId}] LLM requested search: "${searchQuery}"`);

          // Add a system message recording the search trigger (visible in history)
          state.messages.push({
            role: 'assistant',
            content: `[SEARCH: ${searchQuery}]`,
          });

          state.previousState = 'CHAT'; // Remember to return to CHAT after research
          state.currentState = 'RESEARCH';
          continue; // Loop again to execute the RESEARCH state
        } else {
          // LLM gave a full answer — parse out the suggestions block
          const suggestions = parseSuggestions(responseText);
          const cleanReply = stripSuggestionsBlock(responseText);

          // Store the clean answer in conversation history (without suggestions block)
          state.messages.push({
            role: 'assistant',
            content: cleanReply,
          });

          // Store suggestions separately so the frontend/CLI can display them nicely
          // We use a system message with a special prefix for easy parsing
          if (suggestions.length > 0) {
            state.messages.push({
              role: 'system',
              content: `[AGENT_SUGGESTIONS]: ${JSON.stringify(suggestions)}`,
            });
          }

          // Return state to the caller — the user's turn is done
          return state;
        }
      } catch (err: any) {
        console.error(`[Session: ${state.sessionId}] Error in CHAT state:`, err);
        state.currentState = 'ERROR';
        state.errorReason = err.message;
        return state;
      }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // RESEARCH STATE
    // Executes a web search + page scrape and injects results into context.
    // Always returns to the previousState (usually CHAT) after completing.
    // ──────────────────────────────────────────────────────────────────────────
    else if (state.currentState === 'RESEARCH') {
      try {
        // Find the most recent [SEARCH: query] command in the message history
        let searchQuery = '';
        for (let i = state.messages.length - 1; i >= 0; i--) {
          const msg = state.messages[i];
          if (msg && msg.role === 'assistant') {
            const match = findSearchCommand(msg.content);
            if (match) {
              searchQuery = match;
              break;
            }
          }
        }

        if (!searchQuery) {
          throw new Error('RESEARCH state entered but no [SEARCH: query] found in history.');
        }

        // ── Step 1: Search DuckDuckGo for URLs ────────────────────────────
        console.log(`[Session: ${state.sessionId}] Searching for: "${searchQuery}"`);
        const urls = await searchDuckDuckGo(searchQuery);
        console.log(`[Session: ${state.sessionId}] Found ${urls.length} URLs:`, urls);

        // ── Step 2: Scrape page content from the URLs ──────────────────────
        let researchContext = '';
        if (urls.length > 0) {
          console.log(`[Session: ${state.sessionId}] Scraping ${urls.length} pages...`);
          const scrapedPages = await scrapeUrls(urls);

          // Format scraped content as a readable block for the LLM
          researchContext = scrapedPages
            .map((page) => `SOURCE: ${page.url}\nTITLE: ${page.title}\n\n${page.markdown}`)
            .join('\n\n---\n\n');
        } else {
          researchContext = 'No search results were found for this query.';
        }

        // ── Step 3: Inject results into the conversation as a system message ─
        // This makes the data visible to the LLM in the next CHAT loop
        state.messages.push({
          role: 'system',
          content: `[SEARCH RESULTS for "${searchQuery}"]\n\n${researchContext}\n\n[END OF SEARCH RESULTS]\n\nUse the above sources to answer the user's question accurately.`,
        });

        // Return to the state that triggered the research (almost always CHAT)
        state.currentState = state.previousState ?? 'CHAT';
        state.previousState = undefined;
        // Do NOT return — loop again so CHAT can now answer with the fresh data
      } catch (err: any) {
        console.error(`[Session: ${state.sessionId}] Error in RESEARCH state:`, err);
        // Even if research fails, go back to CHAT so the LLM can still try to answer
        state.messages.push({
          role: 'system',
          content: `[SEARCH FAILED]: ${err.message}. Answer based on your existing knowledge.`,
        });
        state.currentState = state.previousState ?? 'CHAT';
        state.previousState = undefined;
      }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // REPORT STATE
    // Compiles the entire conversation into a structured report and saves it.
    // ──────────────────────────────────────────────────────────────────────────
    else if (state.currentState === 'REPORT') {
      try {
        console.log(`[Session: ${state.sessionId}] Generating final report...`);

        // Ask the LLM to compile all conversation info into a report
        const reportText = await callLLM(state.messages, REPORT_PROMPT);

        // Save the report atomically (write to .tmp first, then rename)
        writeReportAtomically(reportText, './output/report.txt');
        writeReportAtomically(reportText, './report.txt');

        console.log(`[Session: ${state.sessionId}] Report saved to ./output/report.txt and ./report.txt`);

        // Store the report in state so the API response and CLI can access it
        state.finalReport = reportText;

        // Add a friendly assistant message to the conversation
        state.messages.push({
          role: 'assistant',
          content:
            'Your report has been generated and saved to **report.txt**. It covers all the topics we discussed in this session. Let me know if you would like to continue exploring any topic or refine the report.',
        });

        return state; // Report is done — return to the caller
      } catch (err: any) {
        console.error(`[Session: ${state.sessionId}] Error in REPORT state:`, err);
        state.currentState = 'ERROR';
        state.errorReason = `Failed to generate report: ${err.message}`;
        return state;
      }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // ERROR STATE
    // Terminal state — returns immediately so the error can be shown to the user.
    // ──────────────────────────────────────────────────────────────────────────
    else if (state.currentState === 'ERROR') {
      // Nothing to do — just return and let the caller handle it
      return state;
    }
  }

  // If we hit the loop limit, something went wrong with state transitions
  console.warn(
    `[Session: ${state.sessionId}] Reached max loop limit (${MAX_LOOPS}) without completing. Last state: ${state.currentState}`,
  );
  state.currentState = 'ERROR';
  state.errorReason = 'Agent exceeded maximum processing loops. Please try again.';
  return state;
}
