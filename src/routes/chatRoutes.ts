// =============================================================================
// chatRoutes.ts
// Express router for the /api/chat endpoint.
//
// This is the HTTP interface that your frontend will call.
// Each request represents one user turn in the conversation.
//
// Endpoint:  POST /api/chat
// Request:   { message: string, sessionId?: string }
// Response:  ChatApiResponse (see types.ts)
//
// Sessions:
//   Conversation history is kept in memory (a Map) per sessionId.
//   The frontend must send back the same sessionId on each message to
//   maintain context. If no sessionId is provided, a new session starts.
// =============================================================================

import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';

import { runGraph } from '../services/agentGraph.js';
import type { AgentState, ChatApiResponse } from '../types.js';

const router = Router();

// ---------------------------------------------------------------------------
// In-memory session store
// Maps sessionId → AgentState for all active conversations.
// In production, replace this with Redis or a database for persistence.
// ---------------------------------------------------------------------------
const sessions = new Map<string, AgentState>();

// =============================================================================
// POST /api/chat
// =============================================================================

/**
 * Main chat endpoint. Accepts one user message and returns the agent's reply.
 *
 * Request body:
 *   message   {string}  required — the user's question or message
 *   sessionId {string}  optional — omit to start a new conversation
 *
 * Response (ChatApiResponse):
 *   sessionId       — pass this back in the next request
 *   reply           — the agent's answer to display to the user
 *   suggestions     — array of up to 3 follow-up question suggestions
 *   reportGenerated — true if a report.txt was just saved
 *   reportPath      — path to the saved report file
 *   error           — error message if something went wrong
 */
router.post('/chat', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // ── 1. Validate request ──────────────────────────────────────────────────
    const body = (req.body ?? {}) as { message?: unknown; sessionId?: unknown };
    const message = body.message;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';

    if (typeof message !== 'string' || message.trim() === '') {
      res.status(400).json({ error: 'The "message" field is required and cannot be empty.' });
      return;
    }

    // ── 2. Find or create the session ────────────────────────────────────────
    // Use the client-provided sessionId or generate a new unique one
    const activeSessionId = sessionId || `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    let state = sessions.get(activeSessionId);

    if (!state) {
      // First message in a new session — initialize blank state
      console.log(`[chatRoutes] New session started: ${activeSessionId}`);
      state = {
        sessionId: activeSessionId,
        messages: [],
        currentState: 'CHAT', // Always start in CHAT state
      };
    }

    // ── 3. Append the user's message to conversation history ─────────────────
    // Remember where this turn starts so we only return this turn's output.
    const turnStartIndex = state.messages.length;
    state.messages.push({ role: 'user', content: message.trim() });

    // ── 4. Run the agent state machine ───────────────────────────────────────
    const updatedState = await runGraph(state);

    // ── 5. Save updated state back to session store ──────────────────────────
    sessions.set(activeSessionId, updatedState);

    // ── 6. Extract the latest assistant reply from this turn ─────────────────
    // Walk backwards through messages to find the last assistant reply.
    // We skip internal [SEARCH:...] triggers and system messages.
    let latestReply = '';
    for (let i = updatedState.messages.length - 1; i >= turnStartIndex; i--) {
      const msg = updatedState.messages[i];
      if (
        msg &&
        msg.role === 'assistant' &&
        !msg.content.startsWith('[SEARCH:') // Skip internal search triggers
      ) {
        latestReply = msg.content;
        break;
      }
    }

    // ── 7. Extract follow-up suggestions from this turn ──────────────────────
    // The agent stores suggestions in a special system message as JSON.
    let suggestions: string[] = [];
    for (let i = updatedState.messages.length - 1; i >= turnStartIndex; i--) {
      const msg = updatedState.messages[i];
      if (msg && msg.role === 'system' && msg.content.startsWith('[AGENT_SUGGESTIONS]:')) {
        try {
          // Parse the JSON array of suggestion strings
          const jsonPart = msg.content.replace('[AGENT_SUGGESTIONS]:', '').trim();
          suggestions = JSON.parse(jsonPart) as string[];
        } catch {
          suggestions = [];
        }
        break;
      }
    }

    // ── 8. Build and send the clean API response ──────────────────────────────
    const apiResponse: ChatApiResponse = {
      sessionId: activeSessionId,
      reply: latestReply || 'I was unable to generate a response. Please try again.',
      suggestions,
      reportGenerated: !!updatedState.finalReport,
      reportPath: updatedState.finalReport ? './output/report.txt' : undefined,
      error: updatedState.currentState === 'ERROR' ? updatedState.errorReason : undefined,
    };

    res.json(apiResponse);
  } catch (error) {
    // Pass unexpected errors to Express's global error handler (defined in app.ts)
    next(error);
  }
});

// =============================================================================
// GET /api/chat/session/:sessionId
// Returns the full conversation history for a session (useful for frontend restore)
// =============================================================================
router.get('/chat/session/:sessionId', (req: Request, res: Response): void => {
  const { sessionId } = req.params;
  const state = sessions.get(String(sessionId ?? ''));

  if (!state) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }

  // Return only user and assistant messages (not internal system messages)
  const publicMessages = state.messages
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.content.startsWith('[')))
    .map((m) => ({ role: m.role, content: m.content }));

  res.json({
    sessionId,
    messages: publicMessages,
    reportGenerated: !!state.finalReport,
  });
});

// =============================================================================
// DELETE /api/chat/session/:sessionId
// Clears a session from memory (start fresh)
// =============================================================================
router.delete('/chat/session/:sessionId', (req: Request, res: Response): void => {
  const { sessionId } = req.params;
  const existed = sessions.delete(String(sessionId ?? ''));

  res.json({ success: existed, message: existed ? 'Session cleared.' : 'Session not found.' });
});

export default router;
