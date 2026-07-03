// =============================================================================
// chat.ts
// Command-line interface (CLI) for the DocuAI agent.
//
// This is the "chat" mode — run with:  npm run chat
//
// How it works:
//   1. User types a question and presses Enter
//   2. The agent researches and responds with an expert answer
//   3. 3 follow-up suggestions are shown
//   4. User types another question (or chooses a suggestion by typing its number)
//   5. At any time, type "generate report" to save everything to report.txt
//   6. Type "exit" or "quit" to close the app
//
// This file is intentionally kept simple — all the agent logic lives in
// agentGraph.ts. This file is only responsible for I/O (input/output).
// =============================================================================

import readline from 'node:readline';

import { runGraph } from './services/agentGraph.js';
import type { AgentState } from './types.js';

// ---------------------------------------------------------------------------
// CLI Setup
// ---------------------------------------------------------------------------

// readline.Interface gives us a way to read user input line-by-line from stdin
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  // terminal: false means we don't auto-echo the prompt (cleaner output)
});

// ---------------------------------------------------------------------------
// Session State
// ---------------------------------------------------------------------------

// Generate a unique session ID for this CLI session
const sessionId = `cli-session-${Date.now()}`;

// The AgentState object holds the full conversation history and current state.
// It's initialized once and mutated each turn.
let state: AgentState = {
  sessionId,
  messages: [], // Starts empty — no prior context
  currentState: 'CHAT', // Always start in the conversational CHAT state
};

// Tracks the latest suggestions so the user can type "1", "2", or "3" to pick one
let currentSuggestions: string[] = [];

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/**
 * Clears the terminal and shows a welcome banner.
 * Only called once at startup.
 */
function showWelcomeBanner(): void {
  console.log('\n');
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║          DocuAI — Expert Research Agent (CLI)           ║');
  console.log('╠══════════════════════════════════════════════════════════╣');
  console.log('║  Ask anything. I research and explain like an expert.   ║');
  console.log('║  Type "generate report" to save our conversation.        ║');
  console.log('║  Type "exit" to quit.                                   ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
  console.log('\n');
}

/**
 * Extracts the latest assistant reply from the conversation history.
 * Skips internal [SEARCH:...] messages which are only used internally.
 *
 * @param messages - Full conversation history
 * @param fromIndex - Start searching from this index (to find new messages only)
 * @returns The latest clean assistant message, or empty string
 */
function getLatestReply(messages: AgentState['messages'], fromIndex: number): string {
  for (let i = messages.length - 1; i >= fromIndex; i--) {
    const msg = messages[i];
    if (msg && msg.role === 'assistant' && !msg.content.startsWith('[SEARCH:')) {
      return msg.content;
    }
  }
  return '';
}

/**
 * Extracts suggestions from the special [AGENT_SUGGESTIONS] system message.
 * The agentGraph stores suggestions as a JSON array in a system message.
 *
 * @param messages - Full conversation history
 * @param fromIndex - Start searching from this index
 * @returns Array of suggestion strings
 */
function getLatestSuggestions(messages: AgentState['messages'], fromIndex: number): string[] {
  for (let i = messages.length - 1; i >= fromIndex; i--) {
    const msg = messages[i];
    if (msg && msg.role === 'system' && msg.content.startsWith('[AGENT_SUGGESTIONS]:')) {
      try {
        const jsonPart = msg.content.replace('[AGENT_SUGGESTIONS]:', '').trim();
        return JSON.parse(jsonPart) as string[];
      } catch {
        return [];
      }
    }
  }
  return [];
}

/**
 * Displays the agent's reply to the terminal with nice formatting.
 * Wraps long lines and adds visual separators.
 *
 * @param reply - The agent's answer text
 */
function displayReply(reply: string): void {
  console.log('\n' + '─'.repeat(60));
  console.log('\n🤖 Agent:\n');
  console.log(reply);
  console.log('\n' + '─'.repeat(60));
}

/**
 * Displays follow-up suggestions in a numbered list.
 * The user can type "1", "2", or "3" to pick one instead of retyping.
 *
 * @param suggestions - Array of suggestion strings
 */
function displaySuggestions(suggestions: string[]): void {
  if (suggestions.length === 0) return;

  console.log('\n💡 You might also want to know:');
  suggestions.forEach((s, i) => {
    console.log(`   ${i + 1}. ${s}`);
  });
  console.log('   (Type 1, 2, or 3 to ask a suggestion, or type your own question)\n');
}

// ---------------------------------------------------------------------------
// Main Input Loop
// ---------------------------------------------------------------------------

/**
 * Prompts the user for input and processes their message.
 * This function is recursive — it calls itself at the end to wait for the
 * next input, creating an infinite prompt loop until the user types "exit".
 */
function promptUser(): void {
  rl.question('You: ', async (rawInput: string) => {
    // ── Ignore empty input ────────────────────────────────────────────────
    const trimmed = rawInput.trim();
    if (!trimmed) {
      promptUser(); // Just ask again
      return;
    }

    // ── Handle exit commands ──────────────────────────────────────────────
    if (['exit', 'quit', 'bye', 'q'].includes(trimmed.toLowerCase())) {
      console.log('\n👋 Goodbye! Your conversation has ended.\n');
      rl.close();
      process.exit(0);
    }

    // ── Handle numbered suggestion shortcuts ──────────────────────────────
    // If user types "1", "2", or "3" and suggestions exist, use that suggestion
    let userMessage = trimmed;
    if (['1', '2', '3'].includes(trimmed) && currentSuggestions.length > 0) {
      const index = parseInt(trimmed, 10) - 1; // Convert "1" → index 0
      const chosen = currentSuggestions[index];
      if (chosen) {
        userMessage = chosen;
        console.log(`\n(Asking: "${userMessage}")`);
      }
    }

    // ── Append user message to conversation ───────────────────────────────
    state.messages.push({ role: 'user', content: userMessage });

    // Track how many messages existed BEFORE this turn (to find new ones after)
    const messageCountBefore = state.messages.length;

    // ── Run the agent ─────────────────────────────────────────────────────
    console.log('\n⏳ Thinking...\n');
    try {
      state = await runGraph(state);
    } catch (err: any) {
      console.error('\n❌ An unexpected error occurred:', err.message);
      promptUser();
      return;
    }

    // ── Handle ERROR state ────────────────────────────────────────────────
    if (state.currentState === 'ERROR') {
      console.log(`\n❌ Agent Error: ${state.errorReason || 'An unknown error occurred.'}`);
      console.log('Please try rephrasing your question.\n');
      // Reset to CHAT so the user can try again
      state.currentState = 'CHAT';
      promptUser();
      return;
    }

    // ── Display the agent's reply ─────────────────────────────────────────
    const reply = getLatestReply(state.messages, messageCountBefore - 1);
    if (reply) {
      displayReply(reply);
    }

    // ── Handle report generation ──────────────────────────────────────────
    if (state.finalReport) {
      console.log('\n📄 Report saved successfully!');
      console.log('   → ./report.txt');
      console.log('   → ./output/report.txt');
      console.log('\n--- Report Preview (first 500 chars) ---');
      console.log(state.finalReport.slice(0, 500) + (state.finalReport.length > 500 ? '\n...(see full file)' : ''));
      console.log('----------------------------------------\n');
      // Clear the finalReport so we don't print it again on the next turn
      state.finalReport = undefined;
    }

    // ── Display follow-up suggestions ─────────────────────────────────────
    currentSuggestions = getLatestSuggestions(state.messages, messageCountBefore - 1);
    displaySuggestions(currentSuggestions);

    // ── Wait for next user input ──────────────────────────────────────────
    promptUser();
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
showWelcomeBanner();
promptUser();
