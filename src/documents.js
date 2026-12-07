const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { extractPdfPages, isPdfBuffer } = require("./pdf");
const {
  detectVehicleModel,
  classifySection,
  computeDenseVector,
  buildTermFrequency,
} = require("./taxonomy");
const { fetchNeuralEmbeddings } = require("./embeddings");

const TARGET_CHUNK_CHARS = 900;
const CHUNK_OVERLAP_CHARS = 160;

function chunkPages(pages, vehicleModel) {
  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const lines = page.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    let currentLines = [];
    let currentLen = 0;

    for (const line of lines) {
      if (line.length > TARGET_CHUNK_CHARS) {
        if (currentLines.length) {
          const content = currentLines.join("\n");
          chunks.push({
            pageNumber: page.pageNumber,
            chunkIndex: chunkIndex++,
            vehicleModel,
            sectionHint: classifySection(content),
            content,
          });
          currentLines = [];
          currentLen = 0;
        }
        // Split very long single line on sentence or space boundaries
        let remaining = line;
        while (remaining.length > TARGET_CHUNK_CHARS) {
          let splitAt = remaining.lastIndexOf(". ", TARGET_CHUNK_CHARS);
          if (splitAt < TARGET_CHUNK_CHARS * 0.4) {
            splitAt = remaining.lastIndexOf(" ", TARGET_CHUNK_CHARS);
          }
          if (splitAt < 100) splitAt = TARGET_CHUNK_CHARS;
          const slice = remaining.slice(0, splitAt + 1).trim();
          chunks.push({
            pageNumber: page.pageNumber,
            chunkIndex: chunkIndex++,
            vehicleModel,
            sectionHint: classifySection(slice),
            content: slice,
          });
          remaining = remaining.slice(Math.max(0, splitAt + 1 - CHUNK_OVERLAP_CHARS)).trim();
        }
        if (remaining) {
          currentLines = [remaining];
          currentLen = remaining.length;
        }
        continue;
      }

      if (currentLen > 0 && currentLen + line.length + 1 > TARGET_CHUNK_CHARS) {
        const content = currentLines.join("\n");
        chunks.push({
          pageNumber: page.pageNumber,
          chunkIndex: chunkIndex++,
          vehicleModel,
          sectionHint: classifySection(content),
          content,
        });

        // Keep trailing lines up to CHUNK_OVERLAP_CHARS for continuity
        const overlapLines = [];
        let overlapLen = 0;
        for (let i = currentLines.length - 1; i >= 0; i -= 1) {
          const prevLine = currentLines[i];
          if (overlapLen + prevLine.length > CHUNK_OVERLAP_CHARS) break;
          overlapLines.unshift(prevLine);
          overlapLen += prevLine.length + 1;
        }
        currentLines = [...overlapLines, line];
        currentLen = overlapLen + line.length;
      } else {
        currentLines.push(line);
        currentLen += line.length + 1;
      }
    }

    if (currentLines.length) {
      const content = currentLines.join("\n");
      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: chunkIndex++,
        vehicleModel,
        sectionHint: classifySection(content),
        content,
      });
    }
  }

  return chunks;
}

function createDocumentService({ db, hasFts5, uploadDir }) {
  const resolvedUploadDir = path.resolve(uploadDir);
  fs.mkdirSync(resolvedUploadDir, { recursive: true });

  const insertDocStmt = db.prepare(`
    INSERT INTO documents (
      user_id, original_name, stored_name, file_size, mime_type,
      vehicle_model, page_count, chunk_count, status, error_message, uploaded_at, indexed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'processing', NULL, ?, NULL)
  `);
  const getDocByIdStmt = db.prepare(`
    SELECT id, user_id, original_name, stored_name, file_size, mime_type,
           vehicle_model, page_count, chunk_count, status, error_message, uploaded_at, indexed_at
    FROM documents
    WHERE id = ? AND user_id = ?
  `);
  const listDocsStmt = db.prepare(`
    SELECT id, user_id, original_name, file_size, mime_type,
           vehicle_model, page_count, chunk_count, status, error_message, uploaded_at, indexed_at
    FROM documents
    WHERE user_id = ?
    ORDER BY uploaded_at DESC, id DESC
  `);
  const updateDocModelStmt = db.prepare(`
    UPDATE documents SET vehicle_model = ? WHERE id = ? AND user_id = ?
  `);
  const updateChunkModelStmt = db.prepare(`
    UPDATE document_chunks SET vehicle_model = ? WHERE document_id = ?
  `);
  const markIndexedStmt = db.prepare(`
    UPDATE documents
    SET vehicle_model = ?, page_count = ?, chunk_count = ?, status = 'indexed', error_message = NULL, indexed_at = ?
    WHERE id = ?
  `);
  const markProcessingStmt = db.prepare(`
    UPDATE documents SET status = 'processing', error_message = NULL WHERE id = ?
  `);
  const markFailedStmt = db.prepare(`
    UPDATE documents SET status = 'failed', error_message = ? WHERE id = ?
  `);
  const deletePagesStmt = db.prepare("DELETE FROM document_pages WHERE document_id = ?");
  const deleteChunksStmt = db.prepare("DELETE FROM document_chunks WHERE document_id = ?");
  const insertPageStmt = db.prepare(
    "INSERT INTO document_pages (document_id, page_number, text) VALUES (?, ?, ?)",
  );
  const insertChunkStmt = db.prepare(`
    INSERT INTO document_chunks (
      document_id, page_number, chunk_index, vehicle_model, section_hint,
      content, token_count, tf_json, vector_json, embedding_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const getPagesStmt = db.prepare(
    "SELECT page_number, text FROM document_pages WHERE document_id = ? ORDER BY page_number ASC",
  );
  const getChunksByDocStmt = db.prepare(`
    SELECT id, page_number, chunk_index, vehicle_model, section_hint, content, token_count
    FROM document_chunks
    WHERE document_id = ?
    ORDER BY chunk_index ASC
  `);
  const deleteDocStmt = db.prepare("DELETE FROM documents WHERE id = ? AND user_id = ?");
  const deleteFtsByDocStmt = hasFts5
    ? db.prepare("DELETE FROM document_chunks_fts WHERE document_id = ?")
    : null;
  const insertFtsStmt = hasFts5
    ? db.prepare(
        "INSERT INTO document_chunks_fts (chunk_id, document_id, vehicle_model, section_hint, content) VALUES (?, ?, ?, ?, ?)",
      )
    : null;
  const updateFtsModelStmt = hasFts5
    ? db.prepare("UPDATE document_chunks_fts SET vehicle_model = ? WHERE document_id = ?")
    : null;

  async function processDocumentBuffer(documentId, buffer, options = {}) {
    try {
      markProcessingStmt.run(documentId);
      const docRow = db.prepare("SELECT id, original_name, vehicle_model FROM documents WHERE id = ?").get(documentId);
      if (!docRow) return;

      const { pages } = await extractPdfPages(buffer);
      const sampleText = pages.slice(0, 3).map((p) => p.text).join("\n");
      const resolvedModel = options.explicitModel
        ? options.explicitModel
        : (docRow.vehicle_model && docRow.vehicle_model !== "Auto-detecting..."
            ? docRow.vehicle_model
            : detectVehicleModel(docRow.original_name, sampleText));

      const chunks = chunkPages(pages, resolvedModel);
      if (!chunks.length) {
        throw new Error("PDF text could not be segmented into searchable chunks.");
      }

      // Optional neural embeddings in batches of 32 if API key is configured
      let neuralEmbeddings = null;
      if (process.env.OPENAI_API_KEY) {
        neuralEmbeddings = [];
        for (let i = 0; i < chunks.length; i += 32) {
          const batch = chunks.slice(i, i + 32).map((c) => c.content);
          const batchVectors = await fetchNeuralEmbeddings(batch);
          if (!batchVectors || batchVectors.length !== batch.length) {
            neuralEmbeddings = null;
            break;
          }
          neuralEmbeddings.push(...batchVectors);
        }
      }

      db.exec("BEGIN");
      try {
        deletePagesStmt.run(documentId);
        deleteChunksStmt.run(documentId);
        if (deleteFtsByDocStmt) {
          deleteFtsByDocStmt.run(documentId);
        }

        for (const page of pages) {
          insertPageStmt.run(documentId, page.pageNumber, page.text);
        }

        for (let i = 0; i < chunks.length; i += 1) {
          const chunk = chunks[i];
          const { tokenCount, tf } = buildTermFrequency(chunk.content);
          const denseVec = computeDenseVector(`${resolvedModel} ${chunk.sectionHint} ${chunk.content}`);
          const neuralVec = neuralEmbeddings ? JSON.stringify(neuralEmbeddings[i]) : null;
          const inserted = insertChunkStmt.run(
            documentId,
            chunk.pageNumber,
            chunk.chunkIndex,
            resolvedModel,
            chunk.sectionHint,
            chunk.content,
            tokenCount,
            JSON.stringify(tf),
            JSON.stringify(denseVec),
            neuralVec,
          );
          if (insertFtsStmt) {
            insertFtsStmt.run(
              inserted.lastInsertRowid,
              documentId,
              resolvedModel,
              chunk.sectionHint,
              chunk.content,
            );
          }
        }

        markIndexedStmt.run(
          resolvedModel,
          pages.length,
          chunks.length,
          new Date().toISOString(),
          documentId,
        );
        db.exec("COMMIT");
      } catch (txError) {
        db.exec("ROLLBACK");
        throw txError;
      }
    } catch (error) {
      markFailedStmt.run(error.message || "Failed to process PDF brochure.", documentId);
    }
  }

  async function uploadDocument(userId, file, explicitVehicleModel = "", options = {}) {
    const cleanName = path.basename(String(file.filename || "brochure.pdf")).slice(0, 180);
    if (!cleanName.toLowerCase().endsWith(".pdf") && !isPdfBuffer(file.buffer)) {
      throw Object.assign(new Error(`"${cleanName}" is not a PDF file. Only PDF brochures are supported.`), {
        status: 400,
      });
    }
    if (!isPdfBuffer(file.buffer)) {
      throw Object.assign(new Error(`"${cleanName}" does not have a valid PDF file header.`), {
        status: 400,
      });
    }

    const storedName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.pdf`;
    const filePath = path.join(resolvedUploadDir, storedName);
    fs.writeFileSync(filePath, file.buffer);

    const initialModel = String(explicitVehicleModel || "").trim()
      || detectVehicleModel(cleanName, "");
    const uploadedAt = new Date().toISOString();

    const insertResult = insertDocStmt.run(
      userId,
      cleanName,
      storedName,
      file.buffer.length,
      "application/pdf",
      initialModel || "Auto-detecting...",
      uploadedAt,
    );
    const documentId = Number(insertResult.lastInsertRowid);

    const indexPromise = processDocumentBuffer(documentId, file.buffer, {
      explicitModel: String(explicitVehicleModel || "").trim(),
    });

    if (options.awaitIndexing) {
      await indexPromise;
    } else {
      // Trigger automatic asynchronous indexing immediately in the background
      indexPromise.catch((err) => {
        console.error(`Background indexing error for document ${documentId}:`, err);
      });
    }

    return getDocByIdStmt.get(documentId, userId);
  }

  function listDocuments(userId) {
    return listDocsStmt.all(userId);
  }

  function getDocumentDetails(userId, documentId) {
    const doc = getDocByIdStmt.get(documentId, userId);
    if (!doc) return null;
    const pages = getPagesStmt.all(documentId);
    const chunks = getChunksByDocStmt.all(documentId);
    return { document: doc, pages, chunks };
  }

  function getDocumentFilePath(userId, documentId) {
    const doc = getDocByIdStmt.get(documentId, userId);
    if (!doc) return null;
    const filePath = path.join(resolvedUploadDir, doc.stored_name);
    if (!fs.existsSync(filePath)) return null;
    return { document: doc, filePath };
  }

  function updateVehicleModel(userId, documentId, vehicleModel) {
    const cleanModel = String(vehicleModel || "").trim().slice(0, 80);
    if (!cleanModel) {
      throw Object.assign(new Error("Vehicle model name cannot be empty."), { status: 400 });
    }
    const existing = getDocByIdStmt.get(documentId, userId);
    if (!existing) return null;
    db.exec("BEGIN");
    try {
      updateDocModelStmt.run(cleanModel, documentId, userId);
      updateChunkModelStmt.run(cleanModel, documentId);
      if (updateFtsModelStmt) {
        updateFtsModelStmt.run(cleanModel, documentId);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return getDocByIdStmt.get(documentId, userId);
  }

  async function reindexDocument(userId, documentId, options = {}) {
    const doc = getDocByIdStmt.get(documentId, userId);
    if (!doc) return null;
    const filePath = path.join(resolvedUploadDir, doc.stored_name);
    if (!fs.existsSync(filePath)) {
      throw Object.assign(new Error("Original PDF file could not be found on disk."), { status: 404 });
    }
    const buffer = fs.readFileSync(filePath);
    const job = processDocumentBuffer(documentId, buffer, {
      explicitModel: doc.vehicle_model && doc.vehicle_model !== "Hyundai (General)" ? doc.vehicle_model : "",
    });
    if (options.awaitIndexing) {
      await job;
    }
    return getDocByIdStmt.get(documentId, userId);
  }

  function deleteDocument(userId, documentId) {
    const doc = getDocByIdStmt.get(documentId, userId);
    if (!doc) return false;
    if (deleteFtsByDocStmt) {
      deleteFtsByDocStmt.run(documentId);
    }
    deleteDocStmt.run(documentId, userId);
    const filePath = path.join(resolvedUploadDir, doc.stored_name);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (err) {
        console.warn("Could not unlink uploaded PDF:", err.message);
      }
    }
    return true;
  }

  return {
    uploadDocument,
    listDocuments,
    getDocumentDetails,
    getDocumentFilePath,
    updateVehicleModel,
    reindexDocument,
    deleteDocument,
  };
}

module.exports = {
  createDocumentService,
  chunkPages,
};
