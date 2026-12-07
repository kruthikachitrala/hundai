# Hyundai Atlas — AI-Powered Hyundai Automotive Assistant (RAG)

Hyundai Atlas is a full-stack, brochure-grounded Automotive AI Consultant built with **Node.js 24**, **SQLite (`node:sqlite`)**, **PDF.js (`pdfjs-dist`)**, and a **Hybrid RAG (BM25 + Dense Vector Similarity)** retrieval pipeline.

It enables authenticated consultants and reviewers to upload Hyundai PDF brochures (e.g., Alcazar, Creta, i20, Aura), automatically extract and index specifications and variant matrices, inspect processed chunks, and ask conversational questions with structured comparison tables and verifiable page citations.

---

## Core Features

1. **Authentication & Access Control**
   - Email-and-password registration and login (`POST /api/auth/register`, `POST /api/auth/login`).
   - Passwords hashed with `crypto.scrypt` + per-user random salt and timing-safe verification.
   - `HttpOnly; SameSite=Lax` session cookies backed by a persistent `sessions` table in SQLite.
   - All document management, model exploration, conversation, and RAG chat endpoints strictly require authentication (`401 Unauthorized` otherwise).
   - Seeded reviewer demo account:
     - **Email:** `reviewer@cyepro.com`
     - **Password:** `Hyundai@2026`

2. **Document Management & Automatic PDF Indexing**
   - Upload single or multiple Hyundai PDF brochures (`POST /api/documents/upload`) with drag-and-drop.
   - Coordinate-aware PDF text extraction via `pdfjs-dist` preserves table rows and variant matrices (`|`-delimited columns).
   - Automatically detects the Hyundai vehicle model (editable inline anytime) and displays **Document Name**, **Vehicle Model**, **Upload Date**, **Pages / Chunks**, and **Processing Status** (`Processing` → `Indexed` / `Failed`).
   - Built-in Document Viewer modal with **PDF Preview**, **Extracted Pages**, and **Indexed RAG Chunks** inspector, plus **Re-index** and **Delete** controls.

3. **Hybrid RAG Pipeline & Automotive Consultant Agent**
   - **Chunking & Indexing:** Structure-aware overlapping chunks tagged with `vehicle_model` and `section_hint` (`Engine & Performance`, `Safety & ADAS`, `Comfort & Convenience`, `Infotainment & Technology`, `Dimensions & Capacity`, `Variants & Features`).
   - **Hybrid Retrieval:** Combines BM25 lexical scoring (with automotive synonym expansion), 192-dim dense vector cosine similarity, optional OpenAI neural embeddings (`text-embedding-3-small`), and SQLite FTS5 indexing.
   - **Balanced Multi-Model Retrieval:** Queries like *Alcazar vs Creta* or *i20 vs Aura* retrieve top passages separately per target model across Engine, Safety, Comfort, Technology, and Dimensions.
   - **Dual Synthesis Mode:**
     - **Groq LLM + RAG Mode (Recommended):** Set `GROQ_API_KEY` (and optional `GROQ_MODEL`, default `llama-3.3-70b-versatile`) in `.env` for ultra-fast Groq LLM synthesis strictly grounded in retrieved chunks. Also supports `OPENAI_API_KEY` or `GEMINI_API_KEY`.
     - **Built-in Grounded RAG Synthesizer** (fallback when no LLM keys are set): Deterministically extracts verified specifications, renders Markdown comparison tables, evaluates customer requirements, and cites exact document names and page numbers.
   - **Strict No-Hallucination Guardrail:** Explicitly informs the user when uploaded brochures do not cover a requested model or attribute and never invents specifications.

---

## Tech Stack

- **Runtime:** Node.js `>=22.0.0` (verified on `v24.18.0`)
- **Database:** SQLite via built-in `node:sqlite` (`WAL` mode + `FTS5`)
- **PDF Extraction:** `pdfjs-dist`
- **Backend:** Native `node:http` REST API + multipart upload parser + `crypto.scrypt` auth
- **Frontend:** Responsive HTML5 / CSS3 / Vanilla JS SPA with Markdown table renderer & PDF inspector
- **Tests:** Built-in `node:test` integration test suite (`tests/app.test.js`)

---

## Project Structure

```text
├── server.js              # HTTP server, REST API routes, static serving, auth middleware
├── index.html             # Auth gate + multi-view SPA (Chat, Brochures, Compare, Models)
├── styles.css             # Responsive UI styling
├── app.js                 # Frontend state, API client, Markdown/table renderer, PDF modal
├── Dockerfile             # Production container definition
├── .env.example           # Environment configuration template
├── src/
│   ├── env.js             # Lightweight .env file loader
│   ├── db.js              # SQLite schema & FTS5 setup
│   ├── auth.js            # scrypt password hashing & session management
│   ├── multipart.js       # Multipart/form-data PDF upload parser
│   ├── pdf.js             # Coordinate-aware PDF text extraction (pdfjs-dist)
│   ├── taxonomy.js        # Hyundai model detection, section rules, tokenizer & vectors
│   ├── embeddings.js      # Optional OpenAI neural embeddings client
│   ├── documents.js       # Document storage, async indexing pipeline & CRUD
│   ├── rag.js             # Query analyzer & multi-model Hybrid RAG retriever
│   ├── agent.js           # Automotive Consultant Agent (LLM + deterministic synthesizer)
│   └── conversations.js   # Persistent chat threads & message history
└── tests/
    └── app.test.js        # End-to-end integration tests
```

---

## Local Setup

### Prerequisites
- **Node.js 22+** (Node 24 recommended)

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
Copy `.env.example` to `.env` and add your Groq API key (`GROQ_API_KEY`) for LLM-powered synthesis:
```bash
cp .env.example .env
```
If no LLM key is set, Hyundai Atlas automatically falls back to its built-in Hybrid RAG + Grounded Spec Synthesizer. To use Groq, set `GROQ_API_KEY` (and optionally `GROQ_MODEL=llama-3.3-70b-versatile`) in `.env`. OpenAI (`OPENAI_API_KEY`) and Gemini (`GEMINI_API_KEY`) are also supported.

### 3. Start the application
```bash
npm start
```
Open `http://localhost:3000` in your browser.

Sign in with the pre-seeded reviewer credentials (`reviewer@cyepro.com` / `Hyundai@2026`) or click **Create account** to register a new user.

### 4. Run automated tests
```bash
npm test
```

---

## API Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check, SQLite/FTS5 status, active AI engine |
| `POST` | `/api/auth/register` | Public | Register user & set session cookie |
| `POST` | `/api/auth/login` | Public | Login & set session cookie |
| `POST` | `/api/auth/logout` | Public | Clear session & cookie |
| `GET` | `/api/auth/me` | Required | Current authenticated user |
| `GET` | `/api/documents` | Required | List uploaded brochures & indexing status |
| `POST` | `/api/documents/upload` | Required | Upload 1+ PDF brochures and auto-index |
| `GET` | `/api/documents/:id` | Required | View document metadata, pages, and chunks |
| `GET` | `/api/documents/:id/file` | Required | Stream original PDF for inline preview |
| `PATCH` | `/api/documents/:id` | Required | Update detected vehicle model label |
| `POST` | `/api/documents/:id/reindex` | Required | Re-extract and re-index a brochure |
| `DELETE` | `/api/documents/:id` | Required | Delete brochure and its indexed chunks |
| `GET` | `/api/models` | Required | Summary of indexed Hyundai models |
| `GET` | `/api/conversations` | Required | List saved user consultations |
| `GET` | `/api/conversations/:id` | Required | Load messages and citations for a thread |
| `DELETE` | `/api/conversations/:id` | Required | Delete a consultation thread |
| `POST` | `/api/chat` | Required | Run RAG retrieval & Automotive Consultant response |

---

## Deployment

The repository includes production configs for **Render** (`render.yaml`), **Railway** (`railway.json`), **Docker** (`Dockerfile` + `.dockerignore`), **GitHub Actions CI** (`.github/workflows/ci.yml`), and `.node-version` (`24`).

### Option A: Deploy to Render (Recommended)
1. Push this repository to GitHub (see below).
2. In Render, choose **New + → Blueprint** and connect your GitHub repository — Render reads `render.yaml` automatically.
3. Set `GROQ_API_KEY` (optional, recommended) in Render's Environment settings (`SESSION_SECRET` is auto-generated).
4. *(Optional for paid plans)* Mount a persistent disk at `/app/data` so uploaded brochures and `hyundai_atlas.db` persist across restarts.

### Option B: Deploy to Railway
1. Push this repository to GitHub.
2. In Railway, click **New Project → Deploy from GitHub Repo** — Railway automatically builds using `Dockerfile` and `railway.json`.
3. Add environment variables `GROQ_API_KEY` and `SESSION_SECRET` (and optionally attach a Volume at `/app/data`).

### Option C: Docker
```bash
docker build -t hyundai-atlas-rag .
docker run -d -p 3000:3000 \
  -e SESSION_SECRET="your-long-random-secret" \
  -e GROQ_API_KEY="your-groq-key" \
  -v hyundai_data:/app/data \
  hyundai-atlas-rag
```
