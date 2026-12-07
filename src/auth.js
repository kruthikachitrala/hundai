const crypto = require("node:crypto");

const SESSION_COOKIE_NAME = "atlas_session";
const DEFAULT_TTL_DAYS = Number(process.env.SESSION_TTL_DAYS || 7);

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`${salt}:${derivedKey.toString("hex")}`);
    });
  });
}

function verifyPassword(password, storedHash) {
  return new Promise((resolve, reject) => {
    if (typeof storedHash !== "string" || !storedHash.includes(":")) {
      resolve(false);
      return;
    }
    const [salt, keyHex] = storedHash.split(":");
    if (!salt || !keyHex) {
      resolve(false);
      return;
    }
    const keyBuffer = Buffer.from(keyHex, "hex");
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      if (derivedKey.length !== keyBuffer.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derivedKey, keyBuffer));
    });
  });
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function buildSessionCookie(token, maxAgeSeconds, isSecure) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function createAuthService(db) {
  const insertUserStmt = db.prepare(
    "INSERT INTO users (name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  const findUserByEmailStmt = db.prepare(
    "SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = ?",
  );
  const findUserByIdStmt = db.prepare(
    "SELECT id, name, email, role, created_at FROM users WHERE id = ?",
  );
  const insertSessionStmt = db.prepare(
    "INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
  );
  const findSessionStmt = db.prepare(`
    SELECT s.id AS session_id, s.expires_at, u.id, u.name, u.email, u.role, u.created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);
  const deleteSessionByHashStmt = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const deleteExpiredSessionsStmt = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");

  async function ensureSeedUser({ name, email, password, role = "consultant" }) {
    const normalized = normalizeEmail(email);
    const existing = findUserByEmailStmt.get(normalized);
    if (existing) return existing;
    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();
    const result = insertUserStmt.run(name, normalized, passwordHash, role, now);
    return findUserByIdStmt.get(result.lastInsertRowid);
  }

  async function register({ name, email, password }) {
    const cleanName = String(name || "").trim();
    const normalized = normalizeEmail(email);
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw Object.assign(new Error("Full name must be between 2 and 80 characters."), { status: 400 });
    }
    if (!isValidEmail(normalized)) {
      throw Object.assign(new Error("Please enter a valid email address."), { status: 400 });
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
      throw Object.assign(new Error("Password must be between 8 and 128 characters."), { status: 400 });
    }
    if (findUserByEmailStmt.get(normalized)) {
      throw Object.assign(new Error("An account with this email already exists."), { status: 409 });
    }

    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();
    const result = insertUserStmt.run(cleanName, normalized, passwordHash, "consultant", now);
    const user = findUserByIdStmt.get(result.lastInsertRowid);
    const session = createSession(user.id);
    return { user, session };
  }

  async function login({ email, password }) {
    const normalized = normalizeEmail(email);
    if (!isValidEmail(normalized) || typeof password !== "string" || !password) {
      throw Object.assign(new Error("Please enter both a valid email and password."), { status: 400 });
    }
    const userRow = findUserByEmailStmt.get(normalized);
    if (!userRow) {
      // Perform dummy scrypt check to avoid timing side-channel revealing user existence
      await hashPassword("timing-padding-password").catch(() => {});
      throw Object.assign(new Error("Invalid email or password."), { status: 401 });
    }
    const valid = await verifyPassword(password, userRow.password_hash);
    if (!valid) {
      throw Object.assign(new Error("Invalid email or password."), { status: 401 });
    }
    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role,
      created_at: userRow.created_at,
    };
    const session = createSession(user.id);
    return { user, session };
  }

  function createSession(userId) {
    const now = Date.now();
    const ttlMs = DEFAULT_TTL_DAYS * 24 * 60 * 60 * 1000;
    const expiresAt = new Date(now + ttlMs).toISOString();
    const createdAt = new Date(now).toISOString();
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(token);
    deleteExpiredSessionsStmt.run(createdAt);
    insertSessionStmt.run(userId, tokenHash, expiresAt, createdAt);
    return { token, maxAgeSeconds: Math.floor(ttlMs / 1000), expiresAt };
  }

  function authenticateRequest(request) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) return null;
    const row = findSessionStmt.get(hashToken(token));
    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      deleteSessionByHashStmt.run(hashToken(token));
      return null;
    }
    return {
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role,
        created_at: row.created_at,
      },
      token,
    };
  }

  function logout(token) {
    if (!token) return;
    deleteSessionByHashStmt.run(hashToken(token));
  }

  return {
    SESSION_COOKIE_NAME,
    buildSessionCookie,
    ensureSeedUser,
    register,
    login,
    authenticateRequest,
    logout,
  };
}

module.exports = { createAuthService };
