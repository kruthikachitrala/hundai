const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { loadEnv } = require("./src/env");
const { createDatabase } = require("./src/db");
const { createAuthService } = require("./src/auth");
const { createDocumentService } = require("./src/documents");
const { createRagService } = require("./src/rag");
const { createAgentService } = require("./src/agent");
const { createConversationService } = require("./src/conversations");
const { parseMultipartForm } = require("./src/multipart");

loadEnv(__dirname);

const ROOT = __dirname;
const MAX_JSON_BODY = 256 * 1024;
const ALLOWED_REGIONS = new Set(["India", "United States", "United Kingdom", "Global / Other"]);
const STATIC_CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    ...extraHeaders,
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request, maxBytes = MAX_JSON_BODY) {
  return new Promise((resolve, reject) => {
    let body = "";
    let oversized = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (oversized) return;
      body += chunk;
      if (Buffer.byteLength(body) > maxBytes) {
        oversized = true;
        body = "";
      }
    });
    request.on("end", () => {
      if (oversized) {
        reject(Object.assign(new Error("Request body is too large."), { status: 413 }));
        return;
      }
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON."), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function createRateLimiter({ windowMs = 60_000, max = 45 } = {}) {
  const buckets = new Map();
  return function checkLimit(key) {
    const now = Date.now();
    const entry = buckets.get(key);
    if (!entry || now - entry.startedAt >= windowMs) {
      buckets.set(key, { startedAt: now, count: 1 });
      return false;
    }
    entry.count += 1;
    return entry.count > max;
  };
}

function serveStatic(request, response, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }

  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  const allowedStaticFiles = new Set(["index.html", "styles.css", "app.js"]);
  if (!allowedStaticFiles.has(relativePath)) {
    response.writeHead(404).end("Not found");
    return;
  }

  const filePath = path.resolve(ROOT, relativePath);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      response.writeHead(404).end("Not found");
      return;
    }
    response.writeHead(200, {
      "Content-Type": STATIC_CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    fs.createReadStream(filePath).pipe(response);
  });
}

function getActiveLlmLabel() {
  if (process.env.GROQ_API_KEY) {
    return `Groq (${process.env.GROQ_MODEL || "llama-3.3-70b-versatile"}) + Hybrid RAG`;
  }
  if (process.env.OPENAI_API_KEY) {
    return `OpenAI (${process.env.OPENAI_MODEL || "gpt-4o-mini"}) + Hybrid RAG`;
  }
  if (process.env.GEMINI_API_KEY) {
    return `Gemini (${process.env.GEMINI_MODEL || "gemini-2.0-flash"}) + Hybrid RAG`;
  }
  return "Built-in Hybrid RAG (BM25 + Dense Vector) & Grounded Spec Synthesizer";
}

function createApp(options = {}) {
  const dbPath = options.dbPath || process.env.DB_PATH || path.join(ROOT, "data", "hyundai_atlas.db");
  const uploadDir = options.uploadDir || process.env.UPLOAD_DIR || path.join(ROOT, "uploads");
  const awaitIndexingOnUpload = Boolean(options.awaitIndexingOnUpload);

  const { db, hasFts5 } = createDatabase(dbPath);
  const authService = createAuthService(db);
  const documentService = createDocumentService({ db, hasFts5, uploadDir });
  const ragService = createRagService(db);
  const agentService = createAgentService({ ragService });
  const conversationService = createConversationService(db);

  const authRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const chatRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });

  // Seed default reviewer account so reviewers can test immediately or register their own
  const seedReady = authService.ensureSeedUser({
    name: "Cyepro Reviewer",
    email: process.env.DEMO_USER_EMAIL || "reviewer@cyepro.com",
    password: process.env.DEMO_USER_PASSWORD || "Hyundai@2026",
  });

  function isSecureRequest(request) {
    const forwardedProto = String(request.headers["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    return request.socket?.encrypted === true || forwardedProto === "https";
  }

  function getClientIp(request) {
    const forwarded = String(request.headers["x-forwarded-for"] || "")
      .split(",")[0]
      .trim();
    return forwarded || request.socket?.remoteAddress || "unknown";
  }

  function requireAuth(request, response) {
    const auth = authService.authenticateRequest(request);
    if (!auth) {
      sendJson(response, 401, { error: "Authentication required. Please sign in to access Hyundai Atlas." });
      return null;
    }
    return auth;
  }

  async function handleRequest(request, response) {
    try {
      await seedReady;

      let parsedUrl;
      try {
        parsedUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);
      } catch {
        response.writeHead(400).end("Bad request");
        return;
      }

      const { pathname } = parsedUrl;
      const clientIp = getClientIp(request);

      // Health endpoint
      if (pathname === "/api/health" && request.method === "GET") {
        sendJson(response, 200, {
          ok: true,
          database: "sqlite",
          fts5: hasFts5,
          llmProvider: getActiveLlmLabel(),
        });
        return;
      }

      // Auth endpoints
      if (pathname === "/api/auth/register" && request.method === "POST") {
        if (authRateLimiter(`auth:${clientIp}`)) {
          sendJson(response, 429, { error: "Too many authentication attempts. Please wait a minute." });
          return;
        }
        const body = await readJsonBody(request);
        const { user, session } = await authService.register(body);
        const cookie = authService.buildSessionCookie(
          session.token,
          session.maxAgeSeconds,
          isSecureRequest(request),
        );
        sendJson(response, 201, { user }, { "Set-Cookie": cookie });
        return;
      }

      if (pathname === "/api/auth/login" && request.method === "POST") {
        if (authRateLimiter(`auth:${clientIp}`)) {
          sendJson(response, 429, { error: "Too many authentication attempts. Please wait a minute." });
          return;
        }
        const body = await readJsonBody(request);
        const { user, session } = await authService.login(body);
        const cookie = authService.buildSessionCookie(
          session.token,
          session.maxAgeSeconds,
          isSecureRequest(request),
        );
        sendJson(response, 200, { user }, { "Set-Cookie": cookie });
        return;
      }

      if (pathname === "/api/auth/logout" && request.method === "POST") {
        const auth = authService.authenticateRequest(request);
        if (auth?.token) {
          authService.logout(auth.token);
        }
        const clearCookie = authService.buildSessionCookie("", 0, isSecureRequest(request));
        sendJson(response, 200, { ok: true }, { "Set-Cookie": clearCookie });
        return;
      }

      if (pathname === "/api/auth/me" && request.method === "GET") {
        const auth = authService.authenticateRequest(request);
        if (!auth) {
          sendJson(response, 401, { error: "Not authenticated." });
          return;
        }
        sendJson(response, 200, { user: auth.user });
        return;
      }

      // All remaining /api/* routes strictly require authentication
      if (pathname.startsWith("/api/")) {
        const auth = requireAuth(request, response);
        if (!auth) return;

        // Document Management
        if (pathname === "/api/documents" && request.method === "GET") {
          const documents = documentService.listDocuments(auth.user.id);
          sendJson(response, 200, { documents });
          return;
        }

        if (pathname === "/api/documents/upload" && request.method === "POST") {
          const { fields, files } = await parseMultipartForm(request);
          if (!files.length) {
            sendJson(response, 400, { error: "Please attach at least one Hyundai PDF brochure." });
            return;
          }
          const explicitModel = fields.vehicleModel || "";
          const uploaded = [];
          const errors = [];
          for (const file of files) {
            try {
              const doc = await documentService.uploadDocument(auth.user.id, file, explicitModel, {
                awaitIndexing: awaitIndexingOnUpload,
              });
              uploaded.push(doc);
            } catch (err) {
              errors.push({ filename: file.filename, error: err.message });
            }
          }
          if (!uploaded.length && errors.length) {
            sendJson(response, 400, { error: errors[0].error, errors });
            return;
          }
          sendJson(response, 201, { documents: uploaded, errors });
          return;
        }

        const docFileMatch = pathname.match(/^\/api\/documents\/(\d+)\/file$/);
        if (docFileMatch && request.method === "GET") {
          const docId = Number(docFileMatch[1]);
          const found = documentService.getDocumentFilePath(auth.user.id, docId);
          if (!found) {
            sendJson(response, 404, { error: "Document file not found." });
            return;
          }
          const safeFilename = found.document.original_name.replace(/["\r\n]/g, "_");
          response.writeHead(200, {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="${safeFilename}"`,
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "SAMEORIGIN",
          });
          fs.createReadStream(found.filePath).pipe(response);
          return;
        }

        const docReindexMatch = pathname.match(/^\/api\/documents\/(\d+)\/reindex$/);
        if (docReindexMatch && request.method === "POST") {
          const docId = Number(docReindexMatch[1]);
          const doc = await documentService.reindexDocument(auth.user.id, docId, {
            awaitIndexing: awaitIndexingOnUpload,
          });
          if (!doc) {
            sendJson(response, 404, { error: "Document not found." });
            return;
          }
          sendJson(response, 200, { document: doc });
          return;
        }

        const docMatch = pathname.match(/^\/api\/documents\/(\d+)$/);
        if (docMatch) {
          const docId = Number(docMatch[1]);
          if (request.method === "GET") {
            const details = documentService.getDocumentDetails(auth.user.id, docId);
            if (!details) {
              sendJson(response, 404, { error: "Document not found." });
              return;
            }
            sendJson(response, 200, details);
            return;
          }
          if (request.method === "PATCH") {
            const body = await readJsonBody(request);
            const updated = documentService.updateVehicleModel(auth.user.id, docId, body.vehicleModel);
            if (!updated) {
              sendJson(response, 404, { error: "Document not found." });
              return;
            }
            sendJson(response, 200, { document: updated });
            return;
          }
          if (request.method === "DELETE") {
            const deleted = documentService.deleteDocument(auth.user.id, docId);
            if (!deleted) {
              sendJson(response, 404, { error: "Document not found." });
              return;
            }
            sendJson(response, 200, { ok: true });
            return;
          }
        }

        // Models overview
        if (pathname === "/api/models" && request.method === "GET") {
          const docs = documentService.listDocuments(auth.user.id);
          const modelMap = new Map();
          for (const doc of docs) {
            if (!modelMap.has(doc.vehicle_model)) {
              modelMap.set(doc.vehicle_model, {
                vehicleModel: doc.vehicle_model,
                documents: [],
                indexedCount: 0,
                totalPages: 0,
                totalChunks: 0,
              });
            }
            const entry = modelMap.get(doc.vehicle_model);
            entry.documents.push({
              id: doc.id,
              originalName: doc.original_name,
              status: doc.status,
              pageCount: doc.page_count,
              chunkCount: doc.chunk_count,
              uploadedAt: doc.uploaded_at,
            });
            if (doc.status === "indexed") {
              entry.indexedCount += 1;
              entry.totalPages += doc.page_count;
              entry.totalChunks += doc.chunk_count;
            }
          }
          sendJson(response, 200, { models: [...modelMap.values()] });
          return;
        }

        // Conversations
        if (pathname === "/api/conversations" && request.method === "GET") {
          const conversations = conversationService.listConversations(auth.user.id);
          sendJson(response, 200, { conversations });
          return;
        }

        if (pathname === "/api/conversations" && request.method === "POST") {
          const body = await readJsonBody(request);
          const region = ALLOWED_REGIONS.has(body.region) ? body.region : "India";
          const conversation = conversationService.createConversation(auth.user.id, body.title, region);
          sendJson(response, 201, { conversation });
          return;
        }

        const convMatch = pathname.match(/^\/api\/conversations\/(\d+)$/);
        if (convMatch) {
          const convId = Number(convMatch[1]);
          if (request.method === "GET") {
            const data = conversationService.getConversationWithMessages(auth.user.id, convId);
            if (!data) {
              sendJson(response, 404, { error: "Conversation not found." });
              return;
            }
            sendJson(response, 200, data);
            return;
          }
          if (request.method === "DELETE") {
            const deleted = conversationService.deleteConversation(auth.user.id, convId);
            if (!deleted) {
              sendJson(response, 404, { error: "Conversation not found." });
              return;
            }
            sendJson(response, 200, { ok: true });
            return;
          }
        }

        // RAG Chat Endpoint
        if (pathname === "/api/chat" && request.method === "POST") {
          if (chatRateLimiter(`chat:${auth.user.id}`)) {
            sendJson(response, 429, { error: "Rate limit exceeded. Please wait a moment before sending another question." });
            return;
          }
          const body = await readJsonBody(request);
          const question = typeof body.question === "string" ? body.question.trim() : "";
          if (!question || question.length > 2500) {
            sendJson(response, 400, { error: "Question must contain 1 to 2500 characters." });
            return;
          }
          const region = ALLOWED_REGIONS.has(body.region) ? body.region : "India";

          let conversation;
          let history = [];
          if (body.conversationId) {
            const existing = conversationService.getConversationWithMessages(
              auth.user.id,
              Number(body.conversationId),
            );
            if (!existing) {
              sendJson(response, 404, { error: "Conversation not found." });
              return;
            }
            conversation = existing.conversation;
            history = existing.messages.map((m) => ({ role: m.role, content: m.content }));
          } else {
            const autoTitle = question.length > 56 ? `${question.slice(0, 56).trim()}…` : question;
            conversation = conversationService.createConversation(auth.user.id, autoTitle, region);
          }

          const userMessage = conversationService.appendMessage(conversation.id, {
            role: "user",
            content: question,
            region,
          });

          const agentResult = await agentService.generateConsultativeAnswer({
            userId: auth.user.id,
            question,
            history,
            region,
          });

          const meta = {
            engine: agentResult.engine,
            intent: agentResult.intent,
            indexedModels: agentResult.indexedModels,
            missingModels: agentResult.missingModels,
            region,
          };

          const assistantMessage = conversationService.appendMessage(conversation.id, {
            role: "assistant",
            content: agentResult.answer,
            meta,
            citations: agentResult.citations,
            region,
          });

          sendJson(response, 200, {
            conversation,
            userMessage,
            assistantMessage,
          });
          return;
        }

        sendJson(response, 404, { error: "API endpoint not found." });
        return;
      }

      // Static frontend files
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405).end("Method not allowed");
        return;
      }
      serveStatic(request, response, pathname);
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      const status = error.status || 500;
      if (status >= 500) {
        console.error("Server error:", error);
      }
      sendJson(response, status, {
        error: error.message || "Internal server error.",
      });
    }
  }

  const server = http.createServer(handleRequest);

  return { server, handleRequest, db, close: () => db.close() };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "0.0.0.0";
  const { server, close } = createApp();

  server.listen(port, host, () => {
    console.log(`Hyundai Atlas RAG Assistant running at http://${host}:${port}`);
    console.log(`AI Engine: ${getActiveLlmLabel()}`);
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      try {
        close();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

module.exports = { createApp };
