# 📄 DocuAI — Complete Project Architecture & Codebase Report

## 📌 Executive Overview & Goal

**DocuAI** is a resilient, autonomous **AI Research Agent** built with **TypeScript**, **Express**, **Crawlee**, **JSDOM**, **Readability**, and **OpenRouter (Gemini)**.

It acts as an expert research assistant capable of:
1. **Interactive Conversational AI**: Responding to user queries with structured answers and 3 suggested follow-up questions.
2. **Autonomous Web Research**: Recognizing when real-time or external data is needed, executing background DuckDuckGo web searches, scraping web pages, converting HTML to clean Markdown, and incorporating fresh evidence into the answer context.
3. **Structured Report Generation**: Compiling multi-turn conversation logs into an executive summary and detailed section-by-section report saved atomically to disk (`./report.txt` & `./output/report.txt`).
4. **Dual Interfaces**: Exposed as both a **RESTful HTTP API** (`POST /api/chat`) for web applications and a **Terminal CLI** (`npm run chat`).

---

## 🏗️ Visual Architecture Diagram

The visual architecture diagram has been generated and saved in Draw.io format:
- **Draw.io File**: [projectvisualArc.drawio](file:///d:/shwet/code/DocuAI/projectvisualArc.drawio) (Open using Draw.io, VS Code Draw.io extension, or diagrams.net)
- **XML Alias File**: [projectvisualArc.xml](file:///d:/shwet/code/DocuAI/projectvisualArc.xml)

### High-Level Architectural Layers
```
┌──────────────────────────────────────────────────────────────────────────────────┐
│                                CLIENT LAYER                                      │
│    CLI Interface (src/chat.ts)          │   HTTP REST Clients (Postman/Web UI)   │
└─────────────────────────┬──────────────────────────────────┬─────────────────────┘
                          │                                  │
                          ▼                                  ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│                           SERVER & ROUTING LAYER                                 │
│  Express Server (src/app.ts)  ◄────►  Chat Router & Store (src/routes/chatRoutes.ts)│
│                                       • Map<string, AgentState> Session Store   │
└─────────────────────────────────────────┬────────────────────────────────────────┘
                                          │
                                          ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│                            AGENT STATE MACHINE (BRAIN)                           │
│  runGraph Orchestrator Loop (src/services/agentGraph.ts)                        │
│                                                                                  │
│  ┌──────────────┐     Output [SEARCH:]     ┌──────────────────┐                  │
│  │  CHAT State  ├─────────────────────────►│  RESEARCH State  │                  │
│  └──────┬───────┘◄─────────────────────────┴────────┬─────────┘                  │
│         │         Inject [SEARCH RESULTS]           │                            │
│         │ Keyword Trigger                           │ Web Search & Scrape        │
│         ▼                                           ▼                            │
│  ┌──────────────┐                          ┌──────────────────┐                  │
│  │ REPORT State │                          │   ERROR State    │                  │
│  └──────────────┘                          └──────────────────┘                  │
└─────────┬───────────────────────────────────────────┬────────────────────────────┘
          │                                           │
          ▼                                           ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│                            TOOLS & INTEGRATIONS LAYER                            │
│  • OpenRouter API (Gemini LLM)                                                   │
│  • searchEngine.ts (Crawlee CheerioCrawler + DuckDuckGo HTML)                    │
│  • deepScraper.ts (Crawlee + JSDOM + Readability + Turndown)                     │
│  • fileSystem.ts (Atomic Temp Write & Sync Rename)                               │
└──────────────────────────────────────────────────────────────────────────────────┘
```

---

## 📁 Repository & Folder Structure

```
DocuAI/
├── .agents/                      # Agent governance, skills & taste preferences
│   └── skills/                   # Project skills (project-init, etc.)
├── docs/                         # Human-readable architectural decision records & policies
│   ├── decisions/                # Architecture Decision Records (ADRs)
│   ├── CODING_RULES.md           # Coding guidelines & git policy
│   ├── CODING_AGENT_BEHAVIOR.md  # Agent quality gates & STOP rules
│   ├── CONTEXT_STRATEGY.md       # Documentation lifecycle strategy
│   ├── FILE_SIZE_RULEBOOK.md     # File size management guidelines
│   ├── ENGINEERING_PRINCIPLES.md # Engineering rules (SOLID, DRY, KISS)
│   ├── OPEN_QUESTIONS.md         # Open technical questions & roadmap items
│   └── README.md                 # Index of docs suite
├── scripts/                      # Quality assurance & validation scripts
│   ├── check-file-sizes.ts       # Validates file size thresholds
│   ├── validate-docs.ts          # Validates doc formatting standards
│   └── validate-skills.ts        # Validates skill declarations
├── src/                          # TypeScript source code
│   ├── routes/
│   │   └── chatRoutes.ts         # Express HTTP route definitions & session state store
│   ├── services/
│   │   └── agentGraph.ts         # Core 3-State agent state machine & LLM integration
│   ├── tools/
│   │   ├── deepScraper.ts        # Page content scraper (Crawlee + Readability + Turndown)
│   │   ├── fileSystem.ts         # Atomic filesystem writer for report output
│   │   └── searchEngine.ts       # DuckDuckGo HTML search link extractor
│   ├── app.ts                    # Express application entrypoint & server bootstrap
│   ├── chat.ts                   # CLI terminal interface entrypoint
│   ├── types.ts                  # Shared TypeScript interfaces & types
│   └── app.test.ts               # Integration test suite
├── output/                       # Output directory for generated reports (report.txt)
├── AGENTS.md                     # Non-negotiable coding agent rules & instructions
├── package.json                  # NPM dependencies & scripts (`dev`, `chat`, `qa:all`)
├── projectvisualArc.drawio       # Visual Architecture diagram (Draw.io format)
├── projectvisualArc.xml          # Visual Architecture diagram (XML format)
├── REPORT.md                     # Comprehensive project report (this file)
└── tsconfig.json                 # TypeScript compiler configuration
```

---

## 🧩 Detailed Code Block & Module Walkthrough

### 1️⃣ Central Types Definition — `src/types.ts`
[src/types.ts](file:///d:/shwet/code/DocuAI/src/types.ts) defines all state contracts and API models for the application.

```typescript
export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export type StateName = 'CHAT' | 'RESEARCH' | 'REPORT' | 'ERROR';

export interface AgentState {
  sessionId: string;
  messages: Message[];
  currentState: StateName;
  finalReport?: string;
  errorReason?: string;
  previousState?: StateName;
}

export interface ChatApiResponse {
  sessionId: string;
  reply: string;
  suggestions: string[];
  reportGenerated: boolean;
  reportPath?: string;
  error?: string;
}
```
* **`Message`**: Encapsulates conversation items. `system` messages are used internally to inject web search results and structured JSON suggestions.
* **`StateName`**: Defines the finite set of state machine nodes (`CHAT`, `RESEARCH`, `REPORT`, `ERROR`).
* **`AgentState`**: Represents the complete state of a user session passed through `runGraph()`.
* **`ChatApiResponse`**: The sanitized response contract returned to HTTP clients.

---

### 2️⃣ Core Brain State Machine — `src/services/agentGraph.ts`
[src/services/agentGraph.ts](file:///d:/shwet/code/DocuAI/src/services/agentGraph.ts) is the heart of DocuAI. It executes a state loop with up to **8 iterations per turn**.

#### Key Code Blocks:
* **LLM Caller (`callLLM`)**:
  Sends system prompt and full message history to OpenRouter (`google/gemini-2.5-flash` model by default with temperature `0.3`).
* **Report Trigger Detection (`isReportRequest`)**:
  Scans the user's latest message against keywords (`generate report`, `create report`, `make a report`, `report.txt`, etc.). If matched, immediately routes to `REPORT` state.
* **`CHAT` State**:
  * Evaluates if LLM outputs `[SEARCH: <query>]`.
  * If `[SEARCH:]` is returned, sets `previousState = 'CHAT'` and transitions to `RESEARCH`.
  * If an answer is returned, parses `[SUGGESTIONS]...[/SUGGESTIONS]`, strips the tag block for the clean reply, and stores suggestions in a special `[AGENT_SUGGESTIONS]: [...]` system message.
* **`RESEARCH` State**:
  * Extracts the query from the recent `[SEARCH:]` message.
  * Calls `searchDuckDuckGo(searchQuery)` to discover top URLs.
  * Calls `scrapeUrls(urls)` to pull clean Markdown content.
  * Injects search results as a `system` message: `[SEARCH RESULTS for "..."]` into state history.
  * Transitions back to `CHAT` so the LLM can generate an answer using the newly fetched evidence.
* **`REPORT` State**:
  * Passes full conversation history into `REPORT_PROMPT`.
  * Generates an Executive Summary, main sections, and sources.
  * Calls `writeReportAtomically()` to save the result to `./output/report.txt` and `./report.txt`.
* **`ERROR` State**:
  * Captures runtime errors and halts loop execution gracefully.

---

### 3️⃣ Express Web Server & API Router — `src/app.ts` & `src/routes/chatRoutes.ts`
* [src/app.ts](file:///d:/shwet/code/DocuAI/src/app.ts):
  Configures Express, JSON body parsing, `/health` endpoint, global error middleware, and uncaught exception process listeners.
* [src/routes/chatRoutes.ts](file:///d:/shwet/code/DocuAI/src/routes/chatRoutes.ts):
  * **In-Memory Store**: `Map<string, AgentState>` preserves conversation state across HTTP calls.
  * **`POST /api/chat`**: Accepts `{ message, sessionId }`, initializes state if new session, pushes user message, runs `runGraph(state)`, extracts latest assistant reply and parsed suggestions, and returns `ChatApiResponse`.
  * **`GET /api/chat/session/:sessionId`**: Retrieves public message history for session restoration.
  * **`DELETE /api/chat/session/:sessionId`**: Clears session memory.

---

### 4️⃣ Web Search Engine Tool — `src/tools/searchEngine.ts`
[src/tools/searchEngine.ts](file:///d:/shwet/code/DocuAI/src/tools/searchEngine.ts) leverages Crawlee's `CheerioCrawler` to fetch DuckDuckGo's HTML search results (`https://html.duckduckgo.com/html/?q=...`).
* Extracts `a.result__url`, `a.result__link`, and decodes redirect URLs containing `uddg=`.
* Filters out internal DuckDuckGo links and returns top 5 target web page URLs.

---

### 5️⃣ Deep Content Scraper Tool — `src/tools/deepScraper.ts`
[src/tools/deepScraper.ts](file:///d:/shwet/code/DocuAI/src/tools/deepScraper.ts) extracts clean, readable text from target URLs:
1. Runs `CheerioCrawler` across target URLs.
2. Builds a JSDOM DOM tree from raw HTML.
3. Uses Mozilla's `@mozilla/readability` to extract main article body, stripping navbars, ads, and footers.
4. Uses `TurndownService` to convert extracted HTML into clean Markdown.
5. Truncates page content to 800 characters to keep prompt contexts compact and efficient.

---

### 6️⃣ Atomic Filesystem Writer Tool — `src/tools/fileSystem.ts`
[src/tools/fileSystem.ts](file:///d:/shwet/code/DocuAI/src/tools/fileSystem.ts) ensures reports are saved safely without corruption or incomplete writes:
* Ensures destination directory exists using `mkdirSync(dir, { recursive: true })`.
* Writes content to a temporary file (`.tmp`).
* Atomically renames `.tmp` to target destination (`renameSync`), guaranteeing POSIX-compliant atomic file creation.

---

### 7️⃣ Command Line Interface — `src/chat.ts`
[src/chat.ts](file:///d:/shwet/code/DocuAI/src/chat.ts) provides a terminal interface (`npm run chat`):
* Reads lines from `process.stdin` via Node.js `readline`.
* Maintains a session ID and mutates `AgentState` on each user prompt.
* Displays formatted responses and numbered follow-up suggestions (`1`, `2`, `3`). Users can type `1`, `2`, or `3` to instantly ask a suggested question.
* Triggers report generation when "generate report" is entered and prints report preview.

---

## ⚡ Execution Flow Summary

```
User Input ("What are latest AI developments in 2026?")
      │
      ▼
POST /api/chat OR CLI prompt
      │
      ▼
runGraph() initializes loop
      │
      ▼
State: CHAT ──(LLM decides search needed)──► State: RESEARCH
                                                   │
                                                   ▼
                                        DuckDuckGo Search (5 URLs)
                                                   │
                                                   ▼
                                        Cheerio + Readability Scrape
                                                   │
                                                   ▼
State: CHAT ◄──(Injects [SEARCH RESULTS])─── Injects Context
      │
      ▼
LLM generates expert response + 3 suggestions
      │
      ▼
User Input ("generate report")
      │
      ▼
State: REPORT ──► Compiles Summary ──► Atomic File Write ──► report.txt
```

---

## ⚙️ How to Run & Verify

### Prerequisites
* Node.js v20+
* Valid `OPENROUTER_API_KEY` in `.env` file

### Commands
```bash
# 1. Install dependencies
npm ci

# 2. Run Quality Gate Suite (Lint + Typecheck + Tests + Size Checks)
npm run qa:all

# 3. Start Development REST API Server (Express on port 3000)
npm run dev

# 4. Start Interactive Terminal CLI
npm run chat
```

---
*Report updated and verified against codebase source files.*
