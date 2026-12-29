// =============================================================================
// cli.ts
// Interactive command-line interface for DocuAI. Run with `npm run chat`.
// =============================================================================

import { createInterface } from 'node:readline/promises';

import { runGraph } from './agent/graph.js';
import { getLatestAssistantReply } from './agent/messages.js';
import { REPORT_OUTPUT_PATH } from './config.js';
import { toErrorMessage } from './errors.js';
import type { AgentState } from './types.js';

const EXIT_COMMANDS = new Set(['exit', 'quit', 'bye', 'q']);
const SUGGESTION_SHORTCUTS = new Set(['1', '2', '3']);

function showWelcomeBanner(): void {
  console.log('\n+----------------------------------------------------------+');
  console.log('|          DocuAI - Expert Research Agent (CLI)           |');
  console.log('+----------------------------------------------------------+');
  console.log('|  Ask anything. I research and explain like an expert.   |');
  console.log('|  Type "generate report" to save our conversation.       |');
  console.log('|  Type "exit" to quit.                                   |');
  console.log('+----------------------------------------------------------+\n');
}

function displayReply(reply: string): void {
  console.log('\n' + '-'.repeat(60));
  console.log('\nAgent:\n');
  console.log(reply);
  console.log('\n' + '-'.repeat(60));
}

function displaySuggestions(suggestions: readonly string[]): void {
  if (suggestions.length === 0) return;

  console.log('\nYou might also want to know:');
  suggestions.forEach((suggestion, index) => {
    console.log(`   ${index + 1}. ${suggestion}`);
  });
  console.log('   (Type 1, 2, or 3 to ask a suggestion, or type your own question)\n');
}

async function main(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let state: AgentState = {
    sessionId: `cli-session-${Date.now()}`,
    messages: [],
    currentState: 'CHAT',
  };
  let currentSuggestions: string[] = [];

  showWelcomeBanner();

  try {
    while (true) {
      let rawInput: string;
      try {
        rawInput = await rl.question('You: ');
      } catch {
        break;
      }

      const trimmed = rawInput.trim();
      if (!trimmed) continue;

      if (EXIT_COMMANDS.has(trimmed.toLowerCase())) {
        console.log('\nGoodbye! Your conversation has ended.\n');
        break;
      }

      let userMessage = trimmed;
      if (SUGGESTION_SHORTCUTS.has(trimmed)) {
        const chosen = currentSuggestions[Number.parseInt(trimmed, 10) - 1];
        if (chosen) {
          userMessage = chosen;
          console.log(`\n(Asking: "${userMessage}")`);
        }
      }

      const turnStartIndex = state.messages.length;
      state.messages.push({ role: 'user', content: userMessage });

      console.log('\nThinking...\n');
      try {
        state = await runGraph(state);
      } catch (error: unknown) {
        console.error(`\nAn unexpected error occurred: ${toErrorMessage(error)}\n`);
        currentSuggestions = [];
        continue;
      }

      if (state.currentState === 'ERROR') {
        console.log(`\nAgent Error: ${state.errorReason ?? 'An unknown error occurred.'}`);
        console.log('Please try rephrasing your question.\n');
        currentSuggestions = [];
        continue;
      }

      const reply = getLatestAssistantReply(state.messages, turnStartIndex);
      if (reply) displayReply(reply);

      if (state.finalReport) {
        console.log('\nReport saved successfully!');
        console.log(`   -> ${REPORT_OUTPUT_PATH}`);
        console.log('\n--- Report Preview (first 500 chars) ---');
        console.log(
          state.finalReport.slice(0, 500) + (state.finalReport.length > 500 ? '\n...(see full file)' : ''),
        );
        console.log('----------------------------------------\n');
      }

      currentSuggestions = state.suggestions ?? [];
      displaySuggestions(currentSuggestions);
    }
  } finally {
    rl.close();
  }
}

main().catch((error: unknown) => {
  console.error(`Fatal CLI error: ${toErrorMessage(error)}`);
  process.exitCode = 1;
});
