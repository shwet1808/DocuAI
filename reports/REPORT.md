# DocuAI — Project Architecture, Analysis & Repair Report

← [AGENTS.md](../AGENTS.md)

## Executive Overview

**DocuAI** is an autonomous AI research and news agent built with **TypeScript**, **Express**, **Crawlee**, **JSDOM**, **Mozilla Readability**, **Turndown**, and **OpenRouter**.

It provides:

1. **Interactive chat** — answers user questions and returns up to 3 follow-up suggestions.
2. **Autonomous web research** — decides when fresh external data is needed, searches DuckDuckGo, scrapes top results, converts pages to clean Markdown, and answers using the fresh evidence.
3. **Structured report generation** — compiles the conversation into a report saved atomically to `./reports/generated/report.txt`.
4. **Two interfaces** — an HTTP REST API (`npm run dev`) and an interactive terminal CLI (`npm run chat`).

The project originally passed its configured quality gates but failed at runtime when calling OpenRouter. This repair pass fixed the runtime failure, state-leak bugs, scraper formatting issues, and stale documentation/config templates, and reorganized the repository into clear layers: runtime agent (`src/agent`), HTTP server (`src/server`), tools (`src/tools`), tests (`tests`), reports (`reports`), docs (`docs`), and coding-agent skills (`.agents`). A follow-up optimization pass removed internal message hacks, shared reply/error helpers, made report writes asynchronous, and bounded tool retries/timeouts. All quality gates pass.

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
| 12 | No production build/start scripts; generated reports in mixed locations | Harder to deploy and keep the repo clean | Added `build`/`start` scripts, `tsconfig.build.json`, and one canonical report output path |
| 13 | Folder layout mixed runtime agent, HTTP layer, tests, reports, and generated output | Hard to navigate and manage | Split `src/agent`, `src/server`, `src/tools`; moved tests to `tests/`; moved report to `reports/REPORT.md`; runtime output in `reports/generated/` |
| 14 | Internal routing polluted LLM history, duplicated extraction logic, and blocked on sync I/O/retries | Suggestions/search commands were sent back to the LLM; report writes blocked the event loop; failed scrapes retried slowly | Suggestions live on `AgentState.suggestions`; pending search query is local to `runGraph`; shared `messages.ts`/`errors.ts` helpers; async unique temp-file report writes; JSDOM windows closed after use; bounded crawler retries/timeouts |

---

## Architecture

```
+----------------------------------------------------------------------------------+
|                                 CLIENT LAYER                                     |
|     CLI (src/cli.ts)                     HTTP Clients (curl/Postman/Web UI)      |
+-----------------------------+----------------------------------+-----------------+
                              |                                  |
                              v                                  v
+----------------------------------------------------------------------------------+
|                           SERVER AND ROUTING LAYER                               |
|   Express (src/server/app.ts)  <--->  Router + Session Store                     |
|                                        (src/server/routes/chatRoutes.ts)          |
|   - POST /api/chat             - Map<sessionId, AgentState>                      |
|   - GET/DELETE /api/chat/session/:sessionId                                      |
|   - GET /health                                                                  |
+-------------------------------------------+--------------------------------------+
                                            |
                                            v
+----------------------------------------------------------------------------------+
|                      AGENT LAYER (src/agent/)                                    |
|   graph.ts - state machine loop, up to 8 iterations per user turn                |
|   llm.ts   - OpenRouter client    prompts.ts - system prompts                    |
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
|   fileSystem.ts    - async unique temp-file write + rename atomic write          |
+----------------------------------------------------------------------------------+
```

### State machine behavior

- **CHAT**: calls the LLM with the conversation history and chat system prompt. If the LLM outputs a line `[SEARCH: query]`, the query is held in a local state-machine variable and the state moves to `RESEARCH` without adding an internal command message to history. Otherwise the answer is stored, the `[SUGGESTIONS]` block is parsed into `AgentState.suggestions` and removed from the reply, and the turn ends.
- **RESEARCH**: uses the pending query, calls `searchDuckDuckGo()` for up to 5 unique URLs, calls `scrapeUrls()` to fetch clean Markdown, injects a `[SEARCH RESULTS for "..."]` system message, and returns to `CHAT`. If search/scrape fails, a `[SEARCH FAILED]` message is injected and the agent still answers from model knowledge.
- **REPORT**: triggered when the latest user message contains a report keyword (for example `generate report`, `make a report`, `save report`, `report.txt`). The LLM compiles the conversation into a report, and `writeReportAtomically()` saves it to `./reports/generated/report.txt`.
- **ERROR**: set on LLM/API failures with a human-readable `errorReason`; the next user turn resets the state to `CHAT` and clears the error.

### Module map

| File | Responsibility |
|---|---|
| `src/types.ts` | Shared `Message`, `StateName`, `AgentState` (including `suggestions`), and `ChatApiResponse` types |
| `src/config.ts` | Shared constants, default model, and canonical report output path |
| `src/errors.ts` | Shared `toErrorMessage()` helper for unknown errors |
| `src/agent/graph.ts` | State machine loop, report trigger detection, parsing, local pending search query |
| `src/agent/messages.ts` | Shared `getLatestAssistantReply()` helper for CLI and HTTP routes |
| `src/agent/llm.ts` | OpenRouter API calls, `max_tokens` handling, request timeout, typed response parsing |
| `src/agent/prompts.ts` | System prompts and `[SEARCH: ...]` command syntax |
| `src/server/app.ts` | Express bootstrap, JSON parsing, `/health`, router mount, global error handler, process safeguards |
| `src/server/routes/chatRoutes.ts` | `/api/chat` endpoint, in-memory session store, shared reply extraction, session GET/DELETE |
| `src/tools/searchEngine.ts` | DuckDuckGo HTML result extraction using `CheerioCrawler` with Set deduplication and bounded retries |
| `src/tools/deepScraper.ts` | Page scraping and Markdown extraction using `CheerioCrawler`, `JSDOM`, `Readability`, `Turndown` |
| `src/tools/fileSystem.ts` | Async atomic report writing (unique `.tmp` file + rename, creates parent directories) |
| `src/cli.ts` | Async terminal CLI with numbered suggestion shortcuts and report preview |
| `tests/sanity.test.ts` | Basic sanity test |
| `tests/agent/graph.test.ts` | State machine unit tests with mocked LLM/search/file writer |
| `tests/agent/messages.test.ts` | Latest-reply range extraction tests |
| `tests/tools/fileSystem.test.ts` | Async atomic writer tests using temp directories |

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
  "reportPath": "./reports/generated/report.txt",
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
- `npm run test` — 4 test files, 10 tests pass.
- `npm run build` — TypeScript compiles to `dist/` successfully.
- Live server smoke test — built `dist/server/app.js`: `GET /health` returned HTTP 200; whitespace-only `POST /api/chat` returned HTTP 400; live chat returned HTTP 200 with a model reply and 3 suggestions.
- Live report flow — `POST /api/chat` with `generate report` returned `reportGenerated: true` and `reportPath: "./reports/generated/report.txt"`, wrote 6850 bytes, and `GET /api/chat/session/:sessionId` returned 2 public messages with `reportGenerated: true`; the temporary report file was removed after verification.
- CLI smoke test — piped `exit` and empty EOF input both shut down cleanly.
- Search tool smoke test — `searchDuckDuckGo("latest AI news 2026")` returned 5 unique URLs.
- Scraper tool smoke test — `scrapeUrls(["https://example.com"])` returned `Example Domain` and Markdown content.

---

## Project Structure

```
DocuAI/
+-- .agents/                  # Coding-agent workspace (not runtime app code)
|   +-- skills/               # Reusable skills (e.g. project-init)
|   +-- taste/                # Advisory learned preferences
+-- .github/workflows/ci.yml  # CI note (quality gates run via lefthook)
+-- docs/                     # Policies, ADRs, deployment and architecture docs
+-- reports/                  # Reports
|   +-- REPORT.md             # This report
|   +-- generated/            # Runtime report output (git-ignored)
+-- scripts/                  # validate-docs, validate-skills, check-file-sizes
+-- src/                      # Application source
|   +-- agent/                # Runtime agent (graph, llm, prompts)
|   +-- server/               # Express app and routes
|   +-- tools/                # Search, scraper, report writer
|   +-- cli.ts                # Terminal entrypoint
|   +-- config.ts             # Shared constants / paths
|   +-- types.ts              # Shared types
+-- tests/                    # Unit tests mirroring src/
|   +-- agent/
|   +-- tools/
+-- AGENTS.md                 # Coding agent rules and routing
+-- README.md                 # Setup, run, API, and troubleshooting guide
+-- lefthook.yml              # Pre-push quality gate hooks
+-- package.json              # Scripts and dependencies
+-- tsconfig.json             # Strict TypeScript configuration (src + tests)
+-- tsconfig.build.json       # Production build configuration (src only)
```

Note: the REPORT state writes `./reports/generated/report.txt` relative to the working directory where the app is started. Contents of `reports/generated/` are git-ignored except `.gitkeep`.

---

## Known Limitations

- Sessions are stored in memory only; restarting the server clears all conversations and there is no session expiry.
- The service is single-tenant and has no authentication layer.
- DuckDuckGo HTML scraping and arbitrary site scraping can be blocked or rate-limited by third parties; the agent falls back to model knowledge when research fails.
- Scraped page content is truncated to 800 characters per source to keep prompts compact.
- OpenRouter availability and cost depend on the configured API key, model, and `OPENROUTER_MAX_TOKENS`.
- No Docker or database configuration exists in this repository.
