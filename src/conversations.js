function createConversationService(db) {
  const listConversationsStmt = db.prepare(`
    SELECT c.id, c.title, c.region, c.created_at, c.updated_at,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
    FROM conversations c
    WHERE c.user_id = ?
    ORDER BY c.updated_at DESC, c.id DESC
    LIMIT 40
  `);

  const getConversationStmt = db.prepare(`
    SELECT id, user_id, title, region, created_at, updated_at
    FROM conversations
    WHERE id = ? AND user_id = ?
  `);

  const insertConversationStmt = db.prepare(`
    INSERT INTO conversations (user_id, title, region, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const updateConversationTimestampStmt = db.prepare(`
    UPDATE conversations SET updated_at = ?, region = ? WHERE id = ?
  `);

  const deleteConversationStmt = db.prepare(`
    DELETE FROM conversations WHERE id = ? AND user_id = ?
  `);

  const listMessagesStmt = db.prepare(`
    SELECT id, conversation_id, role, content, structured_json, citations_json, created_at
    FROM messages
    WHERE conversation_id = ?
    ORDER BY id ASC
  `);

  const insertMessageStmt = db.prepare(`
    INSERT INTO messages (conversation_id, role, content, structured_json, citations_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  function listConversations(userId) {
    return listConversationsStmt.all(userId);
  }

  function createConversation(userId, title = "New consultation", region = "India") {
    const now = new Date().toISOString();
    const cleanTitle = String(title || "New consultation").trim().slice(0, 120) || "New consultation";
    const result = insertConversationStmt.run(userId, cleanTitle, region, now, now);
    return getConversationStmt.get(result.lastInsertRowid, userId);
  }

  function getConversationWithMessages(userId, conversationId) {
    const conversation = getConversationStmt.get(conversationId, userId);
    if (!conversation) return null;
    const rawMessages = listMessagesStmt.all(conversationId);
    const messages = rawMessages.map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      role: m.role,
      content: m.content,
      meta: m.structured_json ? safeJsonParse(m.structured_json, null) : null,
      citations: m.citations_json ? safeJsonParse(m.citations_json, []) : [],
      createdAt: m.created_at,
    }));
    return { conversation, messages };
  }

  function appendMessage(conversationId, { role, content, meta = null, citations = [], region = "India" }) {
    const now = new Date().toISOString();
    const result = insertMessageStmt.run(
      conversationId,
      role,
      content,
      meta ? JSON.stringify(meta) : null,
      citations && citations.length ? JSON.stringify(citations) : null,
      now,
    );
    updateConversationTimestampStmt.run(now, region, conversationId);
    return {
      id: Number(result.lastInsertRowid),
      conversationId,
      role,
      content,
      meta,
      citations,
      createdAt: now,
    };
  }

  function deleteConversation(userId, conversationId) {
    const existing = getConversationStmt.get(conversationId, userId);
    if (!existing) return false;
    deleteConversationStmt.run(conversationId, userId);
    return true;
  }

  return {
    listConversations,
    createConversation,
    getConversationWithMessages,
    appendMessage,
    deleteConversation,
  };
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

module.exports = { createConversationService };
