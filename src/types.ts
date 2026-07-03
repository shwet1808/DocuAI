// =============================================================================
// types.ts
// Central type definitions for the DocuAI agent.
// All shared interfaces/types live here — single source of truth.
// =============================================================================

/**
 * Represents a single message in the conversation history.
 * The LLM API uses these roles:
 *   - 'user'      → message from the human
 *   - 'assistant' → message from the AI agent
 *   - 'system'    → internal context injected by our code (e.g. search results)
 */
export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

/**
 * The three possible states of the agent's state machine.
 *
 *  CHAT     → Default conversational state. The agent answers the user's
 *             question, may trigger a web search internally, then responds
 *             with the answer + suggested follow-up questions.
 *
 *  RESEARCH → Internal state. Activated when the LLM decides it needs
 *             fresh web data. Runs search + scrape, then returns to CHAT.
 *
 *  REPORT   → Activated when the user requests a report (e.g. "generate
 *             report", "give me the result"). Compiles the full conversation
 *             into a structured report.txt file.
 *
 *  ERROR    → Fallback state when something goes unexpectedly wrong.
 */
export type StateName = 'CHAT' | 'RESEARCH' | 'REPORT' | 'ERROR';

/**
 * The full state of one user session.
 * This object is passed through the entire state machine on every user turn.
 *
 * sessionId       → unique ID for this conversation (used to persist session in the API)
 * messages        → full conversation history (user, assistant, system messages)
 * currentState    → which node the state machine is currently in
 * finalReport     → the generated report text (populated in REPORT state)
 * errorReason     → human-readable error description (populated in ERROR state)
 * previousState   → the state to return to after RESEARCH completes
 */
export interface AgentState {
  sessionId: string;
  messages: Message[];
  currentState: StateName;
  finalReport?: string;
  errorReason?: string;
  previousState?: StateName;
}

/**
 * The shape of the HTTP response returned by POST /api/chat
 * Designed to be frontend-friendly — no internal agent state is leaked.
 *
 * sessionId      → pass this back in subsequent requests to maintain conversation
 * reply          → the agent's latest response to show to the user
 * suggestions    → array of follow-up question suggestions (max 3)
 * reportGenerated → true when the user triggered a report and it was saved
 * reportPath     → file path of the saved report (if reportGenerated = true)
 * error          → error message if something went wrong
 */
export interface ChatApiResponse {
  sessionId: string;
  reply: string;
  suggestions: string[];
  reportGenerated: boolean;
  reportPath?: string;
  error?: string;
}
