# DocuAI — Project Architecture, Analysis & Repair Report

← [AGENTS.md](AGENTS.md)

## Executive Overview

**DocuAI** is an autonomous AI research and news agent built with **TypeScript**, **Express**, **Crawlee**, **JSDOM**, **Mozilla Readability**, **Turndown**, and **OpenRouter**.

It provides:

1. **Interactive chat** — answers user questions and returns up to 3 follow-up suggestions.
2. **Autonomous web research** — decides when fresh external data is needed, searches DuckDuckGo, scrapes top results, converts pages to clean Markdown, and answers using the fresh evidence.
3. **Structured report generation** — compiles the conversation into a report saved atomically to `./output/report.txt` and `./report.txt`.
4. **Two interfaces** — an HTTP REST API (`npm run dev`) and an interactive terminal CLI (`npm run chat`).

The project originally passed its configured quality gates but failed at runtime when calling OpenRouter. This repair pass fixed the runtime failure, state-leak bugs, scraper formatting issues, and stale documentation/config templates. All quality gates and a live smoke test now pass.

---

## What Was Broken and What Changed

| # | Problem found | Impact | Fix |
|---|---|---|---|
| 1 | `callLLM` did not send `max_tokens` | OpenRouter reserved credit for the model's maximum output (up to 131,072 tokens) and rejected requests with HTTP 402 even when a small answer was affordable | Added `max_tokens` to the payload, default `4096`, configurable via `OPENROUTER_MAX_TOKENS`; added a 90s request timeout |
| 2 | Per-turn fields were never reset | After one report, HTTP responses kept returning `reportGenerated: true` and `reportPath` forever; old `errorReason` values persisted | `runGraph()` now clears `finalReport` and `errorReason` at the start of every turn |
| 3 | API route searched the entire history for the reply/suggestions | A failed turn could return the previous turn's answer; suggestions could be stale | `chatRoutes.ts` now records the turn start index and only extracts output produced in the current turn |
| 4 | Request body fields were not type-checked | Non-string `message` or `sessionId` could throw a 500 error | `chatRoutes.ts` validates `message` is a non-empty string and ignores non-string `sessionId` |
| 5 | Global error handler always returned 500 | Malformed JSON body errors were reported as 500 instead of 400 | Error handler preserves 4xx status codes from Express body parser |
| 6 | Scraper collapsed all whitespace with `\s+` | Markdown headings, lists, and paragraph breaks were destroyed before being sent to the LLM | Normalize only horizontal whitespace and repeated blank lines, preserving Markdown structure |
| 7 | Search-command regex and suggestion parser were fragile | Multiline/CRLF model outputs could break scan/parse behavior; more than 3 suggestions could be returned | Added `findSearchCommand()` helper, handled CRLF, capped suggestions at 3 |
| 8 | `.env.example` was missing required variables | A fresh setup could not configure OpenRouter or Crawlee | Added `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_MAX_TOKENS`, `CRAWLEE_PERSIST_STORAGE`; added `OPENROUTER_MAX_TOKENS=4096` to local `.env` |
| 9 | `README.md` contained unrendered Handlebars and a truncated license | Setup instructions were broken/misleading | Rewrote README with setup, run commands, API examples, scripts, and troubleshooting |
| 10 | Docs contained unrendered template placeholders and stale deployment claims | Docs disagreed with implementation | Cleaned `docs/OPEN_QUESTIONS.md`, `docs/DOC_FORMATS.md`, `docs/DEPLOYMENT.md`, `docs/MULTI_TENANCY.md` |
| 11 | Only a trivial sanity test existed | Regressions in the state machine were undetected | Added tests for the agent state machine, search flow, report flow, error recovery, and atomic report writer |
| 12 | No production build/start scripts; root `report.txt` untracked | Harder to deploy safely | Added `build`/`start` scripts and ignored generated `/report.txt` |

---

## Architecture

```
+----------------------------------------------------------------------------------+
|                                 CLIENT LAYER                                     |
|     CLI (src/chat.ts)                    HTTP Clients (curl/Postman/Web UI)      |
+-----------------------------+----------------------------------+-----------------+
                              |                                  |
                              v                                  v
+----------------------------------------------------------------------------------+
|                           SERVER AND ROUTING LAYER                               |
|   Express (src/app.ts)  <--->  Router + Session Store (src/routes/chatRoutes.ts) |
|   - POST /api/chat             - Map<sessionId, AgentState>                      |
|   - GET/DELETE /api/chat/session/:sessionId                                      |
|   - GET /health                                                                  |
+-------------------------------------------+--------------------------------------+
                                            |
                                            v
+----------------------------------------------------------------------------------+
|                         AGENT STATE MACHINE (src/services/agentGraph.ts)         |
|   runGraph() loop, up to 8 iterations per user turn                              |
|                                                                                  |
|   CHAT ------[SEARCH: query]------> RESEARCH -----search + scrape-----> CHAT     |
|    |                                                                             |
|    +---- user asks for report ----> REPORT ----> atomic file write ----> done    |
|                                                                                  |
|   Any error ----------------------> ERROR ------> returned error message         |
+-------------------------------------------+--------------------------------------+
                                            |
                                            v
+----------------------------------------------------------------------------------+
|                              TOOLS AND INTEGRATIONS LAYER                        |
|   OpenRouter API (google/gemini-2.5-flash default, env override)                 |
|   searchEngine.ts  - Crawlee CheerioCrawler + DuckDuckGo HTML results            |
|   deepScraper.ts   - Crawlee + JSDOM + Readability + Turndown                    |
|   fileSystem.ts    - temp-file write + renameSync atomic write                   |
+----------------------------------------------------------------------------------+
```

### State machine behavior

- **CHAT**: calls the LLM with the conversation history and chat system prompt. If the LLM outputs a line `[SEARCH: query]`, the query is stored and the state moves to `RESEARCH`. Otherwise the answer is stored, the `[SUGGESTIONS]` block is parsed and removed from the reply, and the turn ends.
- **RESEARCH**: finds the most recent `[SEARCH: query]` in history, calls `searchDuckDuckGo()` for up to 5 URLs, calls `scrapeUrls()` to fetch clean Markdown, injects a `[SEARCH RESULTS for "..."]` system message, and returns to `CHAT`. If search/scrape fails, a `[SEARCH FAILED]` message is injected and the agent still answers from model knowledge.
- **REPORT**: triggered when the latest user message contains a report keyword (for example `generate report`, `make a report`, `save report`, `report.txt`). The LLM compiles the conversation into a report, and `writeReportAtomically()` saves it to both `./output/report.txt` and `./report.txt`.
- **ERROR**: set on LLM/API failures with a human-readable `errorReason`; the next user turn resets the state to `CHAT` and clears the error.

### Module map

| File | Responsibility |
|---|---|
| `src/types.ts` | Shared `Message`, `StateName`, `AgentState`, and `ChatApiResponse` types |
| `src/app.ts` | Express bootstrap, JSON parsing, `/health`, router mount, global error handler, process safeguards |
| `src/routes/chatRoutes.ts` | `/api/chat` endpoint, in-memory session store, message/suggestion extraction, session GET/DELETE |
| `src/services/agentGraph.ts` | State machine loop, OpenRouter call, prompts, report trigger detection, suggestion parsing |
| `src/tools/searchEngine.ts` | DuckDuckGo HTML result extraction using `CheerioCrawler` |
| `src/tools/deepScraper.ts` | Page scraping and Markdown extraction using `CheerioCrawler`, `JSDOM`, `Readability`, `Turndown` |
| `src/tools/fileSystem.ts` | Atomic report writing (`.tmp` file + rename, creates parent directories) |
| `src/chat.ts` | Terminal CLI with numbered suggestion shortcuts and report preview |
| `src/app.test.ts` | Basic sanity test |
| `src/services/agentGraph.test.ts` | State machine unit tests with mocked LLM/search/file writer |
| `src/tools/fileSystem.test.ts` | Atomic writer tests using temp directories |

---

## HTTP API Reference

### `POST /api/chat`

Request body:

```json
{
  "message": "What are the latest AI developments?",
  "sessionId": "optional-existing-session-id"
}
```

Response:

```json
{
  "sessionId": "session-...",
  "reply": "Agent answer text",
  "suggestions": ["Follow-up 1", "Follow-up 2", "Follow-up 3"],
  "reportGenerated": false,
  "reportPath": "./output/report.txt",
  "error": "present only on agent errors"
}
```

- Omit `sessionId` to start a new session; pass the returned `sessionId` on later turns.
- Send a message containing `generate report` to trigger report generation.
- `reportGenerated` is `true` only on the turn that generated the report.

### `GET /api/chat/session/:sessionId`

Returns the public user/assistant message history for a session, plus `reportGenerated`.

### `DELETE /api/chat/session/:sessionId`

Deletes the session from memory.

### `GET /health`

Returns `{ "status": "healthy", "timestamp": "..." }`.

---

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Express server port |
| `NODE_ENV` | `development` | Node environment |
| `OPENROUTER_API_KEY` | none (required) | OpenRouter API key; placeholder `your_key` is rejected |
| `OPENROUTER_MODEL` | `google/gemini-2.5-flash` | OpenRouter model ID |
| `OPENROUTER_MAX_TOKENS` | `4096` | Output token cap; OpenRouter reserves credit based on this value |
| `CRAWLEE_PERSIST_STORAGE` | `false` | Crawlee storage mode; crawlers also override this in code |
| `LOG_LEVEL` | `info` | Logging level placeholder |

The local `.env` in this workspace uses `deepseek/deepseek-v3.2` as the model and has `OPENROUTER_MAX_TOKENS=4096`.

---

## How to Run

### Prerequisites

- Node.js 22+ (`.nvmrc` specifies 22)
- OpenRouter API key with credits

### Install and configure

```bash
npm install
cp .env.example .env
# Edit .env and set OPENROUTER_API_KEY, OPENROUTER_MODEL, OPENROUTER_MAX_TOKENS
```

### Terminal CLI

```bash
npm run chat
```

Example session:

```text
You: What are the latest AI developments?
  1. ...
  2. ...
  3. ...
You: generate report
```

Type `1`, `2`, or `3` to pick a suggestion, `generate report` to save a report, and `exit` to quit.

### REST API (development)

```bash
npm run dev
```

Then test:

```bash
curl http://localhost:3000/health

curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"message\":\"What are the latest AI developments?\"}"

curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"sessionId\":\"YOUR_SESSION_ID\",\"message\":\"generate report\"}"
```

### Production build

```bash
npm run build
npm start
```

### Verification commands

```bash
npm run lint
npm run typecheck
npm run validate-docs
npm run check-sizes
npm run test
npm run qa:all
```

---

## Verification Performed

- `npm run lint` — passes with 0 errors and 0 warnings.
- `npm run typecheck` — passes.
- `npm run validate-docs` — all docs pass validation.
- `npm run check-sizes` — 0 errors, 0 warnings.
- `npm run test` — 3 test files, 8 tests pass.
- `npm run build` — TypeScript compiles to `dist/` successfully.
- Live server smoke test — `GET /health` returned HTTP 200.
- Live OpenRouter smoke test — `POST /api/chat` returned HTTP 200 with a model reply and 3 suggestions; before the fix the same call failed with HTTP 402 because no `max_tokens` was sent.
- Live report flow — `generate report` returned `reportGenerated: true`, wrote both report files, and the following turn correctly returned `reportGenerated: false`.
- Search tool smoke test — `searchDuckDuckGo("latest AI news 2026")` returned 5 URLs.
- Scraper tool smoke test — `scrapeUrls(["https://example.com"])` returned title and Markdown content.

---

## Project Structure

```
DocuAI/
+-- .agents/                  # Agent skills and advisory taste preferences
+-- .github/workflows/ci.yml  # CI note (quality gates run via lefthook)
+-- docs/                     # Policies, ADRs, deployment and architecture docs
+-- output/report.txt         # Tracked report output target
+-- scripts/                  # validate-docs, validate-skills, check-file-sizes
+-- src/                      # Application source (see module map above)
+-- AGENTS.md                 # Coding agent rules and routing
+-- REPORT.md                 # This report
+-- README.md                 # Setup, run, API, and troubleshooting guide
+-- lefthook.yml              # Pre-push quality gate hooks
+-- package.json              # Scripts and dependencies
+-- tsconfig.json             # Strict TypeScript configuration
```

Note: `report.txt` in the project root is generated by the REPORT state and is git-ignored. `output/report.txt` is an existing tracked sample output and is overwritten when a new report is generated.

---

## Known Limitations

- Sessions are stored in memory only; restarting the server clears all conversations and there is no session expiry.
- The service is single-tenant and has no authentication layer.
- DuckDuckGo HTML scraping and arbitrary site scraping can be blocked or rate-limited by third parties; the agent falls back to model knowledge when research fails.
- Scraped page content is truncated to 800 characters per source to keep prompts compact.
- OpenRouter availability and cost depend on the configured API key, model, and `OPENROUTER_MAX_TOKENS`.
- No Docker or database configuration exists in this repository.
