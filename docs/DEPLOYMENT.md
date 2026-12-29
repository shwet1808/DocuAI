# Deployment

← [AGENTS.md](../AGENTS.md) ← [docs/README.md](./README.md)

**Phase:** deployment+
**Owner:** cross-cutting

---

## Current Status

DocuAI is currently a single-app Node.js service without Docker, database, or migration files. The deployment path is a standard Node.js build and start.

---

## Environment

Copy `.env.example` to `.env` and fill in all required values before starting.

```bash
cp .env.example .env
# Edit .env with production values
```

Required values:

| Variable | Purpose |
|---|---|
| `OPENROUTER_API_KEY` | OpenRouter API key |
| `OPENROUTER_MODEL` | OpenRouter model ID |
| `OPENROUTER_MAX_TOKENS` | Output token cap (controls reserved credit) |
| `PORT` | HTTP port for the Express server (default 3000) |

---

## Production Build

```bash
npm ci
npm run build
npm start
```

`npm run build` compiles TypeScript to `dist/`; `npm start` runs `dist/server/app.js`.

---

## Health Check

```bash
curl http://localhost:3000/health
```

---

## Pre-Deploy Checklist

- [ ] `.env` exists with a valid `OPENROUTER_API_KEY`
- [ ] `npm run qa:all` passes
- [ ] `npm run build` succeeds
- [ ] Health check endpoint returns 200
- [ ] Logs show no startup errors
