const state = {
  user: null,
  authMode: "signin",
  activeView: "chat",
  documents: [],
  conversations: [],
  activeConversationId: null,
  messages: [],
  pollTimer: null,
  busyChat: false,
};

// DOM References
const authGate = document.querySelector("#auth-gate");
const appShell = document.querySelector("#app-shell");
const tabSignin = document.querySelector("#tab-signin");
const tabRegister = document.querySelector("#tab-register");
const gateTitle = document.querySelector("#gate-title");
const gateSubtitle = document.querySelector("#gate-subtitle");
const authForm = document.querySelector("#auth-form");
const authNameField = document.querySelector("#auth-name-field");
const authNameInput = document.querySelector("#auth-name");
const authEmailInput = document.querySelector("#auth-email");
const authPasswordInput = document.querySelector("#auth-password");
const togglePasswordBtn = document.querySelector("#toggle-password");
const authErrorEl = document.querySelector("#auth-error");
const authSubmitBtn = document.querySelector("#auth-submit");
const fillDemoBtn = document.querySelector("#fill-demo-btn");

const navItems = document.querySelectorAll(".nav-item");
const viewPanels = document.querySelectorAll(".view-panel");
const breadcrumbCurrent = document.querySelector("#breadcrumb-current");
const engineLabel = document.querySelector("#engine-label");
const navDocCount = document.querySelector("#nav-doc-count");
const userAvatar = document.querySelector("#user-avatar");
const userNameEl = document.querySelector("#user-name");
const userEmailEl = document.querySelector("#user-email");
const logoutBtn = document.querySelector("#logout-btn");
const regionSelect = document.querySelector("#region-select");
const regionLabel = document.querySelector("#region-label");
const newChatBtn = document.querySelector("#new-chat-btn");
const conversationList = document.querySelector("#conversation-list");

const messagesEl = document.querySelector("#messages");
const suggestionsEl = document.querySelector("#suggestions");
const questionForm = document.querySelector("#question-form");
const questionInput = document.querySelector("#question-input");
const sendButton = document.querySelector("#send-button");
const chatToolbarSubtitle = document.querySelector("#chat-toolbar-subtitle");

const quickBrochureInput = document.querySelector("#quick-brochure-input");
const quickUploadDrop = document.querySelector("#quick-upload-drop");
const quickUploadStatus = document.querySelector("#quick-upload-status");
const quickBrochureList = document.querySelector("#quick-brochure-list");
const openLibraryBtn = document.querySelector("#open-library-btn");
const quickUploadNav = document.querySelector("#quick-upload-nav");

const libraryBrochureInput = document.querySelector("#library-brochure-input");
const libraryModelOverride = document.querySelector("#library-model-override");
const libraryDropzone = document.querySelector("#library-dropzone");
const libraryUploadStatus = document.querySelector("#library-upload-status");
const documentsTableBody = document.querySelector("#documents-table-body");
const docSearchInput = document.querySelector("#doc-search-input");
const refreshDocsBtn = document.querySelector("#refresh-docs-btn");
const statTotalDocs = document.querySelector("#stat-total-docs");
const statIndexedDocs = document.querySelector("#stat-indexed-docs");
const statModelsCount = document.querySelector("#stat-models-count");
const statTotalChunks = document.querySelector("#stat-total-chunks");

const compareForm = document.querySelector("#compare-form");
const compareModelA = document.querySelector("#compare-model-a");
const compareModelB = document.querySelector("#compare-model-b");
const compareModelBWrap = document.querySelector("#compare-model-b-wrap");
const compareRequirements = document.querySelector("#compare-requirements");
const compareResultCard = document.querySelector("#compare-result-card");
const runCompareBtn = document.querySelector("#run-compare-btn");
const modelsGrid = document.querySelector("#models-grid");

const docModal = document.querySelector("#doc-modal");
const docModalTitle = document.querySelector("#doc-modal-title");
const docModalModel = document.querySelector("#doc-modal-model");
const docModalClose = document.querySelector("#doc-modal-close");
const docPdfFrame = document.querySelector("#doc-pdf-frame");
const docPanePages = document.querySelector("#doc-pane-pages");
const docPaneChunks = document.querySelector("#doc-pane-chunks");
const docTabButtons = document.querySelectorAll(".doc-tab");

const toastEl = document.querySelector("#toast");
let toastTimer = null;

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 3200);
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);
}

function formatInlineMarkdown(text) {
  let html = escapeHtml(text);
  // Allow clean <br> tags injected by our deterministic comparison tables
  html = html.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  return html;
}

function splitMarkdownRow(line) {
  let trimmed = String(line || "").trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((c) => c.trim());
}

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown Table
    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|?\s*[-:]+/.test(lines[i + 1].trim())) {
      const headerCells = splitMarkdownRow(trimmed);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitMarkdownRow(lines[i]));
        i += 1;
      }
      const colCount = headerCells.length;
      let colgroup = "";
      if (colCount === 2) {
        colgroup = '<colgroup><col style="width:28%" /><col style="width:72%" /></colgroup>';
      } else if (colCount >= 3) {
        const labelWidth = 22;
        const valueWidth = ((100 - labelWidth) / (colCount - 1)).toFixed(2);
        colgroup = `<colgroup><col style="width:${labelWidth}%" />${headerCells.slice(1).map(() => `<col style="width:${valueWidth}%" />`).join("")}</colgroup>`;
      }
      const thead = `<thead><tr>${headerCells.map((h) => `<th>${formatInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows.map((r) => `<tr>${headerCells.map((_, idx) => `<td>${formatInlineMarkdown(r[idx] || "")}</td>`).join("")}</tr>`).join("")}</tbody>`;
      blocks.push(`<div class="md-table-wrap"><table class="md-table">${colgroup}${thead}${tbody}</table></div>`);
      continue;
    }

    // Headings
    if (trimmed.startsWith("### ")) {
      blocks.push(`<h3>${formatInlineMarkdown(trimmed.slice(4))}</h3>`);
      i += 1;
      continue;
    }
    if (trimmed.startsWith("#### ")) {
      blocks.push(`<h4>${formatInlineMarkdown(trimmed.slice(5))}</h4>`);
      i += 1;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      blocks.push(`<h3>${formatInlineMarkdown(trimmed.slice(3))}</h3>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(formatInlineMarkdown(lines[i].trim().slice(2)));
        i += 1;
      }
      blocks.push(`<blockquote>${quoteLines.join("<br>")}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && (/^[-*]\s+/.test(lines[i].trim()) || /^\s{2,}/.test(lines[i]))) {
        const current = lines[i].trim();
        if (/^[-*]\s+/.test(current)) {
          items.push(formatInlineMarkdown(current.replace(/^[-*]\s+/, "")));
        } else if (items.length) {
          items[items.length - 1] += `<br>${formatInlineMarkdown(current)}`;
        }
        i += 1;
      }
      blocks.push(`<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length
      && lines[i].trim()
      && !lines[i].trim().startsWith("#")
      && !lines[i].trim().startsWith("> ")
      && !lines[i].trim().startsWith("|")
      && !/^[-*]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(formatInlineMarkdown(lines[i].trim()));
      i += 1;
    }
    blocks.push(`<p>${paraLines.join("<br>")}</p>`);
  }

  return `<div class="md-body">${blocks.join("")}</div>`;
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
  });
  if (response.status === 401 && !url.startsWith("/api/auth/")) {
    setUnauthenticatedState();
    throw new Error("Your session expired. Please sign in again.");
  }
  const contentType = response.headers.get("content-type") || "";
  let data = null;
  if (contentType.includes("application/json")) {
    data = await response.json();
  }
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
  return data;
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isRegister = mode === "register";
  tabSignin.classList.toggle("active", !isRegister);
  tabRegister.classList.toggle("active", isRegister);
  tabSignin.setAttribute("aria-selected", String(!isRegister));
  tabRegister.setAttribute("aria-selected", String(isRegister));

  authNameField.hidden = !isRegister;
  authNameInput.required = isRegister;
  gateTitle.textContent = isRegister ? "Create consultant account" : "Welcome back";
  gateSubtitle.textContent = isRegister
    ? "Register with your email and password to manage brochures and consult Atlas."
    : "Sign in with your email and password to access the assistant.";
  authPasswordInput.autocomplete = isRegister ? "new-password" : "current-password";
  authSubmitBtn.textContent = isRegister ? "Create Account" : "Sign in to Workspace";
  authErrorEl.hidden = true;
}

function setUnauthenticatedState() {
  state.user = null;
  state.documents = [];
  state.conversations = [];
  state.activeConversationId = null;
  state.messages = [];
  stopPolling();
  authGate.hidden = false;
  appShell.hidden = true;
}

async function setAuthenticatedState(user) {
  state.user = user;
  userNameEl.textContent = user.name;
  userEmailEl.textContent = user.email;
  userAvatar.textContent = (user.name || user.email || "U")[0].toUpperCase();
  authGate.hidden = true;
  appShell.hidden = false;
  await Promise.all([loadHealth(), loadDocuments(), loadConversations()]);
  renderChatWelcomeIfEmpty();
}

async function loadHealth() {
  try {
    const health = await apiFetch("/api/health");
    engineLabel.textContent = health.llmProvider || "Grounded RAG Active";
  } catch {
    engineLabel.textContent = "Grounded RAG Active";
  }
}

function switchView(viewName) {
  state.activeView = viewName;
  const titles = {
    chat: "Ask Atlas",
    brochures: "Your brochures",
    compare: "Compare & Variants",
    models: "Explore models",
  };
  breadcrumbCurrent.textContent = titles[viewName] || "Workspace";
  navItems.forEach((btn) => btn.classList.toggle("active", btn.dataset.view === viewName));
  viewPanels.forEach((panel) => {
    panel.hidden = panel.id !== `view-${viewName}`;
  });
  if (viewName === "models") {
    loadModelsView();
  }
}

function formatDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// DOCUMENTS
function startPollingIfProcessing() {
  const hasProcessing = state.documents.some((d) => d.status === "processing");
  if (hasProcessing && !state.pollTimer) {
    state.pollTimer = window.setInterval(async () => {
      try {
        await loadDocuments({ silent: true });
      } catch {
        stopPolling();
      }
    }, 1500);
  } else if (!hasProcessing && state.pollTimer) {
    stopPolling();
  }
}

function stopPolling() {
  if (state.pollTimer) {
    window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function loadDocuments(options = {}) {
  const data = await apiFetch("/api/documents");
  state.documents = data.documents || [];
  renderDocuments();
  startPollingIfProcessing();
  if (!options.silent && state.activeView === "models") {
    loadModelsView();
  }
}

function renderDocuments() {
  const docs = state.documents;
  const indexedDocs = docs.filter((d) => d.status === "indexed");
  const models = new Set(indexedDocs.map((d) => d.vehicle_model));
  const totalChunks = indexedDocs.reduce((sum, d) => sum + (d.chunk_count || 0), 0);

  navDocCount.textContent = String(indexedDocs.length);
  statTotalDocs.textContent = String(docs.length);
  statIndexedDocs.textContent = String(indexedDocs.length);
  statModelsCount.textContent = String(models.size);
  statTotalChunks.textContent = String(totalChunks);

  chatToolbarSubtitle.textContent = indexedDocs.length
    ? `${indexedDocs.length} indexed brochure${indexedDocs.length === 1 ? "" : "s"} (${[...models].join(", ")})`
    : "Upload Hyundai PDF brochures to begin RAG retrieval";

  // Quick sidebar list
  quickBrochureList.replaceChildren();
  if (!docs.length) {
    const empty = document.createElement("li");
    empty.className = "empty-library";
    empty.textContent = "No brochures uploaded yet.";
    quickBrochureList.append(empty);
  } else {
    for (const doc of docs.slice(0, 6)) {
      const li = document.createElement("li");
      li.className = "brochure-file";
      const copy = document.createElement("div");
      copy.className = "brochure-file-copy";
      const name = document.createElement("span");
      name.className = "brochure-file-name";
      name.textContent = doc.original_name;
      const meta = document.createElement("span");
      meta.className = "brochure-file-meta";
      meta.textContent = `${doc.vehicle_model} · ${doc.page_count}p`;
      copy.append(name, meta);

      const pill = document.createElement("span");
      pill.className = `status-pill ${doc.status}`;
      pill.textContent = doc.status;
      li.append(copy, pill);
      quickBrochureList.append(li);
    }
  }

  // Full Document Management Table
  const query = (docSearchInput.value || "").trim().toLowerCase();
  const filtered = query
    ? docs.filter(
        (d) =>
          d.original_name.toLowerCase().includes(query)
          || d.vehicle_model.toLowerCase().includes(query),
      )
    : docs;

  documentsTableBody.replaceChildren();
  if (!filtered.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.className = "empty-cell";
    td.textContent = docs.length ? "No brochures match your filter." : "No Hyundai PDF brochures uploaded yet. Drag and drop PDFs above to index them.";
    tr.append(td);
    documentsTableBody.append(tr);
    return;
  }

  for (const doc of filtered) {
    const tr = document.createElement("tr");

    // Name cell
    const nameTd = document.createElement("td");
    nameTd.className = "doc-name-cell";
    nameTd.innerHTML = `<strong>${escapeHtml(doc.original_name)}</strong><small>${formatBytes(doc.file_size)}</small>`;

    // Model cell (editable)
    const modelTd = document.createElement("td");
    const editWrap = document.createElement("div");
    editWrap.className = "model-edit-inline";
    const modelInput = document.createElement("input");
    modelInput.type = "text";
    modelInput.className = "model-edit-input";
    modelInput.value = doc.vehicle_model;
    modelInput.setAttribute("aria-label", `Vehicle model for ${doc.original_name}`);
    const saveModelBtn = document.createElement("button");
    saveModelBtn.type = "button";
    saveModelBtn.className = "btn-secondary-sm";
    saveModelBtn.textContent = "Save";
    saveModelBtn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/documents/${doc.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vehicleModel: modelInput.value }),
        });
        showToast(`Updated vehicle model to ${modelInput.value}.`);
        await loadDocuments();
      } catch (err) {
        showToast(err.message);
      }
    });
    editWrap.append(modelInput, saveModelBtn);
    modelTd.append(editWrap);

    // Date cell
    const dateTd = document.createElement("td");
    dateTd.textContent = formatDate(doc.uploaded_at);

    // Pages/Chunks cell
    const statsTd = document.createElement("td");
    statsTd.textContent = doc.status === "indexed"
      ? `${doc.page_count} pages · ${doc.chunk_count} chunks`
      : "—";

    // Status cell
    const statusTd = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `status-pill ${doc.status}`;
    badge.textContent = doc.status === "processing" ? "Processing…" : doc.status;
    statusTd.append(badge);
    if (doc.status === "failed" && doc.error_message) {
      const errNote = document.createElement("div");
      errNote.style.cssText = "color:#b43c2e;font-size:10.5px;margin-top:4px;max-width:220px;";
      errNote.textContent = doc.error_message;
      statusTd.append(errNote);
    }

    // Actions cell
    const actionsTd = document.createElement("td");
    const actionsWrap = document.createElement("div");
    actionsWrap.className = "row-actions";

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "btn-secondary-sm";
    viewBtn.textContent = "View";
    viewBtn.addEventListener("click", () => openDocumentViewer(doc.id));

    const reindexBtn = document.createElement("button");
    reindexBtn.type = "button";
    reindexBtn.className = "btn-secondary-sm";
    reindexBtn.textContent = "Re-index";
    reindexBtn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/documents/${doc.id}/reindex`, { method: "POST" });
        showToast(`Re-indexing ${doc.original_name}…`);
        await loadDocuments();
      } catch (err) {
        showToast(err.message);
      }
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn-danger-sm";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/documents/${doc.id}`, { method: "DELETE" });
        showToast(`Deleted ${doc.original_name}.`);
        await loadDocuments();
      } catch (err) {
        showToast(err.message);
      }
    });

    actionsWrap.append(viewBtn, reindexBtn, deleteBtn);
    actionsTd.append(actionsWrap);

    tr.append(nameTd, modelTd, dateTd, statsTd, statusTd, actionsTd);
    documentsTableBody.append(tr);
  }
}

async function handlePdfUpload(fileList, explicitModel = "") {
  const files = Array.from(fileList || []).filter((f) => f.name.toLowerCase().endsWith(".pdf"));
  if (!files.length) {
    showToast("Please select PDF brochure files (.pdf).");
    return;
  }

  const formData = new FormData();
  if (explicitModel.trim()) {
    formData.append("vehicleModel", explicitModel.trim());
  }
  for (const file of files) {
    formData.append("files", file);
  }

  quickUploadStatus.classList.remove("error");
  quickUploadStatus.textContent = `Uploading ${files.length} PDF${files.length === 1 ? "" : "s"}…`;
  libraryUploadStatus.textContent = `Uploading ${files.length} file(s)…`;

  try {
    const result = await apiFetch("/api/documents/upload", {
      method: "POST",
      body: formData,
    });
    const count = result.documents?.length || 0;
    quickUploadStatus.textContent = `Uploaded ${count} PDF${count === 1 ? "" : "s"}. Indexing automatically…`;
    libraryUploadStatus.textContent = `Indexed queue active (${count} uploaded)`;
    if (result.errors?.length) {
      showToast(`Some files failed: ${result.errors.map((e) => e.filename).join(", ")}`);
    } else {
      showToast(`Uploaded ${count} brochure${count === 1 ? "" : "s"}.`);
    }
    await loadDocuments();
  } catch (err) {
    quickUploadStatus.classList.add("error");
    quickUploadStatus.textContent = err.message;
    libraryUploadStatus.textContent = "Upload failed";
    showToast(err.message);
  }
}

async function openDocumentViewer(documentId, initialTab = "pdf") {
  try {
    const data = await apiFetch(`/api/documents/${documentId}`);
    const doc = data.document;
    docModalTitle.textContent = doc.original_name;
    docModalModel.textContent = `${doc.vehicle_model} · ${doc.page_count} PAGES · ${doc.chunk_count} CHUNKS`;
    docPdfFrame.src = `/api/documents/${doc.id}/file`;

    docPanePages.replaceChildren();
    if (!data.pages?.length) {
      docPanePages.innerHTML = "<p>No extracted page text available yet.</p>";
    } else {
      for (const page of data.pages) {
        const card = document.createElement("article");
        card.className = "inspector-card";
        card.innerHTML = `<header><span>Page ${page.page_number}</span><span>${page.text.length} chars</span></header><pre>${escapeHtml(page.text)}</pre>`;
        docPanePages.append(card);
      }
    }

    docPaneChunks.replaceChildren();
    if (!data.chunks?.length) {
      docPaneChunks.innerHTML = "<p>No indexed chunks available yet.</p>";
    } else {
      for (const chunk of data.chunks) {
        const card = document.createElement("article");
        card.className = "inspector-card";
        card.innerHTML = `<header><span>Chunk #${chunk.chunk_index + 1} · ${escapeHtml(chunk.section_hint)}</span><span>Page ${chunk.page_number} · ${chunk.token_count} tokens</span></header><pre>${escapeHtml(chunk.content)}</pre>`;
        docPaneChunks.append(card);
      }
    }

    setDocModalTab(initialTab);
    docModal.showModal();
  } catch (err) {
    showToast(err.message);
  }
}

function setDocModalTab(tabName) {
  docTabButtons.forEach((btn) => btn.classList.toggle("active", btn.dataset.docTab === tabName));
  document.querySelector("#doc-pane-pdf").hidden = tabName !== "pdf";
  docPanePages.hidden = tabName !== "pages";
  docPaneChunks.hidden = tabName !== "chunks";
}

// CONVERSATIONS & CHAT
async function loadConversations() {
  const data = await apiFetch("/api/conversations");
  state.conversations = data.conversations || [];
  renderConversationList();
}

function renderConversationList() {
  conversationList.replaceChildren();
  if (!state.conversations.length) {
    const empty = document.createElement("div");
    empty.className = "recent-empty";
    empty.textContent = "No saved consultations yet.";
    conversationList.append(empty);
    return;
  }

  for (const conv of state.conversations) {
    const row = document.createElement("div");
    row.className = `recent-row${conv.id === state.activeConversationId ? " active" : ""}`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "recent-item";
    btn.textContent = conv.title;
    btn.title = conv.title;
    btn.addEventListener("click", () => selectConversation(conv.id));

    const del = document.createElement("button");
    del.type = "button";
    del.className = "recent-del";
    del.title = "Delete consultation";
    del.setAttribute("aria-label", `Delete ${conv.title}`);
    del.textContent = "×";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await apiFetch(`/api/conversations/${conv.id}`, { method: "DELETE" });
        if (state.activeConversationId === conv.id) {
          startNewConversation();
        }
        await loadConversations();
      } catch (err) {
        showToast(err.message);
      }
    });

    row.append(btn, del);
    conversationList.append(row);
  }
}

async function selectConversation(conversationId) {
  try {
    const data = await apiFetch(`/api/conversations/${conversationId}`);
    state.activeConversationId = data.conversation.id;
    state.messages = data.messages || [];
    switchView("chat");
    renderConversationList();
    renderAllMessages();
  } catch (err) {
    showToast(err.message);
  }
}

function startNewConversation() {
  state.activeConversationId = null;
  state.messages = [];
  renderConversationList();
  renderChatWelcomeIfEmpty();
  suggestionsEl.hidden = false;
  switchView("chat");
  questionInput.focus();
}

function renderChatWelcomeIfEmpty() {
  if (state.messages.length) {
    renderAllMessages();
    return;
  }
  messagesEl.innerHTML = `
    <article class="message assistant-message">
      <div class="message-avatar">✳</div>
      <div class="message-body">
        <div class="message-meta">ATLAS CONSULTANT <span>READY</span></div>
        <div class="message-bubble">
          <div class="md-body">
            <p>Hello! I am <strong>Hyundai Atlas</strong>, your RAG-powered Hyundai Automotive Consultant.</p>
            <p>Upload Hyundai PDF brochures in <strong>Your brochures</strong> (or the quick panel on the right), and ask me to explain specifications, compare models like <strong>Alcazar vs Creta</strong>, distinguish <strong>Alcazar variants</strong>, or recommend between <strong>i20 and Aura</strong>.</p>
            <p>Every answer includes structured tables and page citations — and if your uploaded brochures do not cover a detail, I will tell you clearly instead of guessing.</p>
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderAllMessages() {
  messagesEl.replaceChildren();
  if (!state.messages.length) {
    renderChatWelcomeIfEmpty();
    return;
  }
  for (const msg of state.messages) {
    appendMessageNode(msg);
  }
  suggestionsEl.hidden = state.messages.length > 0;
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function appendMessageNode(msg) {
  const article = document.createElement("article");
  const isUser = msg.role === "user";
  article.className = `message ${isUser ? "user-message" : "assistant-message"}`;

  if (isUser) {
    article.innerHTML = `
      <div class="message-body">
        <div class="message-meta">YOU <span>${escapeHtml(formatDate(msg.createdAt))}</span></div>
        <div class="message-bubble"></div>
      </div>
    `;
    article.querySelector(".message-bubble").textContent = msg.content;
  } else {
    const citations = Array.isArray(msg.citations) ? msg.citations : [];
    const engineText = msg.meta?.engine || "Hybrid RAG";
    article.innerHTML = `
      <div class="message-avatar">✳</div>
      <div class="message-body">
        <div class="message-meta">ATLAS CONSULTANT <span>${escapeHtml(engineText)}</span></div>
        <div class="message-bubble">${renderMarkdown(msg.content)}</div>
        <div class="message-actions">
          <button type="button" class="copy-answer">Copy answer</button>
          ${citations.length ? `<button type="button" class="toggle-citations-btn">View retrieved sources (${citations.length})</button>` : ""}
        </div>
        <div class="citations-drawer" hidden></div>
        <div class="message-foot"><span class="source-check">✓</span> Grounded in uploaded brochures · Market: ${escapeHtml(msg.meta?.region || regionSelect.value)}</div>
      </div>
    `;

    const copyBtn = article.querySelector(".copy-answer");
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.textContent = "Copied";
        window.setTimeout(() => { copyBtn.textContent = "Copy answer"; }, 1800);
      } catch {
        showToast("Could not copy answer.");
      }
    });

    const toggleCitBtn = article.querySelector(".toggle-citations-btn");
    const drawer = article.querySelector(".citations-drawer");
    if (toggleCitBtn && drawer) {
      for (const cit of citations) {
        const item = document.createElement("div");
        item.className = "citation-item";
        item.innerHTML = `
          <div class="citation-head">
            <strong>${escapeHtml(cit.documentName)}</strong>
            <span class="citation-meta">${escapeHtml(cit.vehicleModel)} · Page ${cit.pageNumber} · ${escapeHtml(cit.sectionHint)}</span>
          </div>
          <p class="citation-excerpt">${escapeHtml(cit.excerpt)}</p>
        `;
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "citation-view-btn";
        openBtn.textContent = "Open brochure PDF →";
        openBtn.addEventListener("click", () => openDocumentViewer(cit.documentId, "pdf"));
        item.append(openBtn);
        drawer.append(item);
      }

      toggleCitBtn.addEventListener("click", () => {
        const nextHidden = !drawer.hidden;
        drawer.hidden = nextHidden;
        toggleCitBtn.textContent = nextHidden
          ? `View retrieved sources (${citations.length})`
          : `Hide retrieved sources (${citations.length})`;
      });
    }
  }

  messagesEl.append(article);
}

async function sendChatQuestion(rawQuestion) {
  const question = String(rawQuestion || "").trim();
  if (!question || state.busyChat) return;

  state.busyChat = true;
  sendButton.disabled = true;
  questionInput.value = "";
  questionInput.style.height = "auto";
  suggestionsEl.hidden = true;

  if (!state.messages.length) {
    messagesEl.replaceChildren();
  }

  const tempUserMsg = { role: "user", content: question, createdAt: new Date().toISOString() };
  appendMessageNode(tempUserMsg);

  const loading = document.createElement("article");
  loading.className = "message assistant-message";
  loading.innerHTML = `
    <div class="message-avatar">✳</div>
    <div class="message-body">
      <div class="message-meta">ATLAS CONSULTANT <span>RETRIEVING BROCHURES…</span></div>
      <div class="thinking-dots"><i></i><i></i><i></i></div>
    </div>
  `;
  messagesEl.append(loading);
  messagesEl.scrollTop = messagesEl.scrollHeight;

  try {
    const data = await apiFetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: state.activeConversationId,
        question,
        region: regionSelect.value,
      }),
    });

    loading.remove();
    state.activeConversationId = data.conversation.id;
    state.messages.push(data.userMessage, data.assistantMessage);
    appendMessageNode(data.assistantMessage);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    await loadConversations();
  } catch (err) {
    loading.remove();
    appendMessageNode({
      role: "assistant",
      content: `**Error:** ${err.message}`,
      citations: [],
      meta: { engine: "Error", region: regionSelect.value },
    });
    showToast(err.message);
  } finally {
    state.busyChat = false;
    sendButton.disabled = false;
    questionInput.focus();
  }
}

// COMPARE STUDIO
async function runStructuredComparison(event) {
  event.preventDefault();
  const mode = document.querySelector('input[name="compareMode"]:checked')?.value || "models";
  const modelA = compareModelA.value.trim();
  const modelB = compareModelB.value.trim();
  const reqs = compareRequirements.value.trim();

  if (!modelA) {
    showToast("Enter a primary Hyundai model.");
    return;
  }

  let prompt = "";
  if (mode === "models") {
    if (!modelB) {
      showToast("Enter a second Hyundai model to compare.");
      return;
    }
    prompt = `Compare the Hyundai ${modelA} and Hyundai ${modelB} across engine specifications, safety, comfort, technology, and performance.`;
    if (reqs) {
      prompt += ` Customer requirements: ${reqs}. Recommend the better fit based on these requirements.`;
    }
  } else if (mode === "variants") {
    prompt = `Compare all variants and trims of the Hyundai ${modelA} across engine, safety, comfort, and technology features.`;
    if (reqs) prompt += ` Focus on: ${reqs}.`;
  } else {
    prompt = `Provide a structured feature list and full technical specification summary for the Hyundai ${modelA} across engine, safety, comfort, technology, and performance.`;
  }

  runCompareBtn.disabled = true;
  runCompareBtn.textContent = "Analyzing brochures…";
  compareResultCard.innerHTML = `<div class="compare-placeholder"><strong>Retrieving & synthesizing brochure evidence…</strong><p>Searching indexed PDF chunks for ${escapeHtml(modelA)}${mode === "models" ? ` and ${escapeHtml(modelB)}` : ""}.</p></div>`;

  try {
    const data = await apiFetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: prompt,
        region: regionSelect.value,
      }),
    });
    const msg = data.assistantMessage;
    const citations = msg.citations || [];
    const citHtml = citations.length
      ? `<div class="citations-drawer" style="margin-top:16px;">${citations.map((c) => `
          <div class="citation-item">
            <div class="citation-head">
              <strong>${escapeHtml(c.documentName)}</strong>
              <span class="citation-meta">${escapeHtml(c.vehicleModel)} · Page ${c.pageNumber} · ${escapeHtml(c.sectionHint)}</span>
            </div>
            <p class="citation-excerpt">${escapeHtml(c.excerpt)}</p>
          </div>`).join("")}</div>`
      : "";
    compareResultCard.innerHTML = `${renderMarkdown(msg.content)}${citHtml}`;
    await loadConversations();
  } catch (err) {
    compareResultCard.innerHTML = `<div class="compare-placeholder"><strong>Comparison failed</strong><p>${escapeHtml(err.message)}</p></div>`;
  } finally {
    runCompareBtn.disabled = false;
    runCompareBtn.textContent = "Run Grounded RAG Analysis →";
  }
}

// EXPLORE MODELS VIEW
async function loadModelsView() {
  try {
    const data = await apiFetch("/api/models");
    const models = data.models || [];
    modelsGrid.replaceChildren();
    if (!models.length) {
      modelsGrid.innerHTML = `<div class="empty-models-card">No Hyundai PDF brochures indexed yet. Go to <strong>Your brochures</strong> to upload brochures for Alcazar, Creta, i20, Aura, or other models.</div>`;
      return;
    }

    for (const model of models) {
      const card = document.createElement("article");
      card.className = "model-card";
      card.innerHTML = `
        <div class="model-card-head">
          <h3>${escapeHtml(model.vehicleModel)}</h3>
          <span class="status-pill ${model.indexedCount ? "indexed" : "processing"}">${model.indexedCount ? "Indexed" : "Pending"}</span>
        </div>
        <div class="model-stats">
          <span><strong>${model.documents.length}</strong> brochure${model.documents.length === 1 ? "" : "s"}</span>
          <span><strong>${model.totalPages}</strong> pages</span>
          <span><strong>${model.totalChunks}</strong> chunks</span>
        </div>
        <div class="model-docs-list">
          ${model.documents.map((d) => `• ${escapeHtml(d.originalName)}`).join("<br>")}
        </div>
        <div class="model-card-actions"></div>
      `;
      const actions = card.querySelector(".model-card-actions");

      const featBtn = document.createElement("button");
      featBtn.type = "button";
      featBtn.className = "btn-secondary-sm";
      featBtn.textContent = "Feature list";
      featBtn.addEventListener("click", () => {
        switchView("chat");
        sendChatQuestion(`List the complete features and specifications of the Hyundai ${model.vehicleModel}.`);
      });

      const varBtn = document.createElement("button");
      varBtn.type = "button";
      varBtn.className = "btn-secondary-sm";
      varBtn.textContent = "Compare variants";
      varBtn.addEventListener("click", () => {
        switchView("chat");
        sendChatQuestion(`Compare the variants of the Hyundai ${model.vehicleModel}.`);
      });

      actions.append(featBtn, varBtn);
      modelsGrid.append(card);
    }
  } catch (err) {
    showToast(err.message);
  }
}

// EVENT LISTENERS
tabSignin.addEventListener("click", () => setAuthMode("signin"));
tabRegister.addEventListener("click", () => setAuthMode("register"));

togglePasswordBtn.addEventListener("click", () => {
  const isPassword = authPasswordInput.type === "password";
  authPasswordInput.type = isPassword ? "text" : "password";
  togglePasswordBtn.textContent = isPassword ? "Hide" : "Show";
});

fillDemoBtn.addEventListener("click", () => {
  setAuthMode("signin");
  authEmailInput.value = "reviewer@cyepro.com";
  authPasswordInput.value = "Hyundai@2026";
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authErrorEl.hidden = true;
  authSubmitBtn.disabled = true;
  const endpoint = state.authMode === "register" ? "/api/auth/register" : "/api/auth/login";
  const payload = {
    email: authEmailInput.value.trim(),
    password: authPasswordInput.value,
  };
  if (state.authMode === "register") {
    payload.name = authNameInput.value.trim();
  }
  try {
    const data = await apiFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    authPasswordInput.value = "";
    await setAuthenticatedState(data.user);
    showToast(`Welcome, ${data.user.name}.`);
  } catch (err) {
    authErrorEl.textContent = err.message;
    authErrorEl.hidden = false;
  } finally {
    authSubmitBtn.disabled = false;
  }
});

logoutBtn.addEventListener("click", async () => {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch {
    // ignore network errors during logout
  }
  setUnauthenticatedState();
  showToast("Signed out.");
});

navItems.forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});

newChatBtn.addEventListener("click", startNewConversation);
openLibraryBtn.addEventListener("click", () => switchView("brochures"));
quickUploadNav.addEventListener("click", () => switchView("brochures"));

regionSelect.addEventListener("change", () => {
  regionLabel.textContent = regionSelect.value;
  showToast(`Market context set to ${regionSelect.value}.`);
});

questionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendChatQuestion(questionInput.value);
});

questionInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendChatQuestion(questionInput.value);
  }
});

questionInput.addEventListener("input", () => {
  questionInput.style.height = "auto";
  questionInput.style.height = `${Math.min(questionInput.scrollHeight, 130)}px`;
});

document.querySelectorAll("[data-question]").forEach((btn) => {
  btn.addEventListener("click", () => sendChatQuestion(btn.dataset.question));
});

// Quick & Library Drag-and-Drop Uploads
quickBrochureInput.addEventListener("change", () => {
  handlePdfUpload(quickBrochureInput.files);
  quickBrochureInput.value = "";
});

libraryBrochureInput.addEventListener("change", () => {
  handlePdfUpload(libraryBrochureInput.files, libraryModelOverride.value);
  libraryBrochureInput.value = "";
});

function wireDropzone(element, getModelOverride) {
  element.addEventListener("dragover", (e) => {
    e.preventDefault();
    element.classList.add("drag-over");
  });
  element.addEventListener("dragleave", () => element.classList.remove("drag-over"));
  element.addEventListener("drop", (e) => {
    e.preventDefault();
    element.classList.remove("drag-over");
    handlePdfUpload(e.dataTransfer.files, getModelOverride ? getModelOverride() : "");
  });
}

wireDropzone(quickUploadDrop);
wireDropzone(libraryDropzone, () => libraryModelOverride.value);
libraryDropzone.addEventListener("click", () => libraryBrochureInput.click());

docSearchInput.addEventListener("input", renderDocuments);
refreshDocsBtn.addEventListener("click", () => loadDocuments());

document.querySelectorAll('input[name="compareMode"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    compareModelBWrap.hidden = radio.value !== "models";
  });
});
compareForm.addEventListener("submit", runStructuredComparison);

docTabButtons.forEach((btn) => {
  btn.addEventListener("click", () => setDocModalTab(btn.dataset.docTab));
});
docModalClose.addEventListener("click", () => {
  docPdfFrame.src = "about:blank";
  docModal.close();
});

// BOOTSTRAP SESSION CHECK
(async function init() {
  setAuthMode("signin");
  try {
    const data = await apiFetch("/api/auth/me");
    await setAuthenticatedState(data.user);
  } catch {
    setUnauthenticatedState();
  }
})();
