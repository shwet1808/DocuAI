// =============================================================================
// chatRoutes.ts
// Express routes for chat requests and in-memory session management.
// =============================================================================

import { randomUUID } from 'node:crypto';

import { Router } from 'express';
import type { Request, Response } from 'express';

import { runGraph } from '../../agent/graph.js';
import { getLatestAssistantReply } from '../../agent/messages.js';
import { REPORT_OUTPUT_PATH } from '../../config.js';
import type { AgentState, ChatApiResponse } from '../../types.js';

const router = Router();

const sessions = new Map<string, AgentState>();

function getSessionId(req: Request): string {
  const { sessionId } = req.params;
  return typeof sessionId === 'string' ? sessionId : '';
}

/** POST /api/chat - processes one user turn and returns the agent reply. */
router.post('/chat', async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as { message?: unknown; sessionId?: unknown };
  const trimmedMessage = typeof body.message === 'string' ? body.message.trim() : '';
  const providedSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';

  if (trimmedMessage === '') {
    res.status(400).json({ error: 'The "message" field is required and cannot be empty.' });
    return;
  }

  const sessionId = providedSessionId || `session-${randomUUID()}`;
  let state = sessions.get(sessionId);
  if (!state) {
    console.log(`[chatRoutes] New session started: ${sessionId}`);
    state = {
      sessionId,
      messages: [],
      currentState: 'CHAT',
    };
  }

  const turnStartIndex = state.messages.length;
  state.messages.push({ role: 'user', content: trimmedMessage });

  const updatedState = await runGraph(state);
  sessions.set(sessionId, updatedState);

  const apiResponse: ChatApiResponse = {
    sessionId,
    reply:
      getLatestAssistantReply(updatedState.messages, turnStartIndex) ||
      'I was unable to generate a response. Please try again.',
    suggestions: updatedState.suggestions ?? [],
    reportGenerated: Boolean(updatedState.finalReport),
    reportPath: updatedState.finalReport ? REPORT_OUTPUT_PATH : undefined,
    error: updatedState.currentState === 'ERROR' ? updatedState.errorReason : undefined,
  };

  res.json(apiResponse);
});

/** GET /api/chat/session/:sessionId - returns the public conversation history. */
router.get('/chat/session/:sessionId', (req: Request, res: Response): void => {
  const sessionId = getSessionId(req);
  const state = sessions.get(sessionId);

  if (!state) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }

  const publicMessages = state.messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({ role: message.role, content: message.content }));

  res.json({
    sessionId,
    messages: publicMessages,
    reportGenerated: Boolean(state.finalReport),
  });
});

/** DELETE /api/chat/session/:sessionId - removes a session from memory. */
router.delete('/chat/session/:sessionId', (req: Request, res: Response): void => {
  const existed = sessions.delete(getSessionId(req));
  res.json({ success: existed, message: existed ? 'Session cleared.' : 'Session not found.' });
});

export default router;
