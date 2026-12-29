# docu-ai

Resilient, autonomous AI news and research agent built with TypeScript, Express, and Crawlee.

DocuAI answers questions conversationally, autonomously searches and scrapes the web when fresh information is needed, and can compile a conversation into a structured report saved to disk. It ships with both a terminal CLI and an HTTP API.

---

## Features

- Conversational AI with 3 suggested follow-up questions per turn
- Autonomous web research: DuckDuckGo search + Crawlee/Readability scraping
- Clean Markdown extraction with JSDOM, `@mozilla/readability`, and Turndown
- Structured report generation saved atomically to `./reports/generated/report.txt`
- Express REST API with in-memory per-session conversation state
- Interactive terminal CLI (`npm run chat`)

---

## Prerequisites

- Node.js 22+ (`.nvmrc` pins Node 22)
- An OpenRouter API key with available credits: https://openrouter.ai/keys

---

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create your environment file if you do not already have one:

```bash
cp .env.example .env
```

3. Edit `.env` and set at least:

```env
OPENROUTER_API_KEY=your_key
OPENROUTER_MODEL=google/gemini-2.5-flash
OPENROUTER_MAX_TOKENS=4096
PORT=3000
```

`OPENROUTER_MAX_TOKENS` caps output tokens. OpenRouter reserves credit based on this value, so lowering it helps when your balance is small.

---

## Run

### Terminal CLI

```bash
npm run chat
```

Ask questions, pick a suggestion by typing `1`, `2`, or `3`, and type `generate report` to save the conversation as a report. Type `exit` to quit.

### REST API (development)

```bash
npm run dev
```

The server starts on `http://localhost:3000` (or `PORT` from `.env`).

Check health:

```bash
curl http://localhost:3000/health
```

Send a chat message:

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"message\":\"What are the latest AI developments?\"}"
```

Continue a conversation by passing the returned `sessionId`:

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"sessionId\":\"YOUR_SESSION_ID\",\"message\":\"generate report\"}"
```

Inspect or clear a session:

```bash
curl http://localhost:3000/api/chat/session/YOUR_SESSION_ID
curl -X DELETE http://localhost:3000/api/chat/session/YOUR_SESSION_ID
```

### Production build

```bash
npm run build
npm start
```

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Express API with hot reload |
| `npm run chat` | Start the interactive terminal CLI |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled server from `dist/` |
| `npm run lint` | Run ESLint with auto-fix |
| `npm run typecheck` | Type-check with `tsc --noEmit` |
| `npm test` | Run Vitest test suite |
| `npm run validate-docs` | Validate documentation structure |
| `npm run check-sizes` | Enforce file-size limits |
| `npm run validate-skills` | Validate `.agents/skills` metadata |
| `npm run qa:all` | Full quality gate suite |

---

## Project Structure

```
src/                    # application source code
  agent/                # runtime agent
    graph.ts            # state machine (CHAT, RESEARCH, REPORT, ERROR)
    llm.ts              # OpenRouter client
    messages.ts         # shared reply extraction helper
    prompts.ts          # system prompts
  server/               # HTTP interface
    app.ts              # Express server entrypoint
    routes/             # chat routes and in-memory session store
  tools/                # search, scraper, and atomic report writer
  cli.ts                # terminal CLI entrypoint
  config.ts             # shared constants and canonical paths
  errors.ts             # shared error normalization helper
  types.ts              # shared types
tests/                  # automated tests mirroring src/
  agent/                # state machine tests
  tools/                # file writer tests
reports/                # reports
  REPORT.md             # full architecture, analysis, and repair report
  generated/            # runtime report output (git-ignored)
docs/                   # project documentation and policies
scripts/                # validation and quality tooling
.agents/                # coding-agent workspace
  skills/               # reusable agent skills
  taste/                # advisory learned preferences
```

---

## Documentation

- [reports/REPORT.md](reports/REPORT.md) — full project report, architecture, and recent fixes
- [docs/README.md](docs/README.md) — documentation index

---

## Troubleshooting

- **`OPENROUTER_API_KEY` missing or invalid**: set a valid key in `.env`. Placeholder `your_key` is rejected.
- **OpenRouter HTTP 402 / insufficient credits**: add credits or lower `OPENROUTER_MAX_TOKENS` in `.env`.
- **Search/scrape returns nothing**: DuckDuckGo or individual sites may rate-limit or block crawlers. The agent falls back to answering from model knowledge.
- **Agent reports `ERROR`**: the error message is returned in the API `error` field or shown in the CLI; send a new message to retry.

## License

Proprietary
