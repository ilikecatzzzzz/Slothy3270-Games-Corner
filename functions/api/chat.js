const SESSION_COOKIE = "slothy_chat_session";
const SESSION_SECONDS = 60 * 60 * 24 * 365;
const PBKDF2_ITERATIONS = 100000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}
function cookie(value, maxAge = SESSION_SECONDS) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=None; Partitioned`;
}
function clearCookie() {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=None; Partitioned`;
}
function base64(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}
async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return base64(bits);
}
async function sha256(value) {
  return base64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function getToken(request) {
  const raw = request.headers.get("Cookie") || "";
  const match = raw.match(/(?:^|;\s*)slothy_chat_session=([A-Za-z0-9_-]{30,80})(?:;|$)/);
  return match ? match[1] : "";
}
async function currentUser(request, db) {
  const token = getToken(request);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    "SELECT u.id, u.username, u.created_at FROM chat_sessions s JOIN chat_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?"
  ).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  return row || null;
}
async function createSession(db, userId) {
  const token = randomToken();
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await db.prepare("INSERT INTO chat_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .bind(await sha256(token), userId, expiresAt).run();
  return token;
}
function validUsername(value) {
  return typeof value === "string" && Array.from(value.trim()).length >= 3 && Array.from(value.trim()).length <= 18;
}
function validPassword(value) {
  return typeof value === "string" && value.length >= 1 && value.length <= 128;
}

function looksInappropriateSuggestion(value) {
  const text = String(value || "").normalize("NFKC").toLowerCase();
  const checks = [
    /\\b(?:fuck(?:ing|ed|er|ers)?|shit(?:ty|ting)?|bitch(?:es)?|asshole|bastard|cunt|motherfucker|nigger|faggot|retard)\\b/i,
    /\\b(?:porn|hentai|xxx|nudes?|sext(?:ing)?|onlyfans|blowjob|handjob|cum|orgasm|masturbat(?:e|ion)|dildo|vibrator)\\b/i,
    /\\b(?:rape|sexual assault|molest(?:er|ation)?|child porn|underage sex)\\b/i,
    /\\b(?:kill (?:you|them|him|her|myself)|murder(?: you| them)?|shoot (?:you|them|him|her)|bomb threat|i will hurt)\\b/i,
    /\\b(?:nazi|white power|heil hitler|gas the [a-z]+|racial slur)\\b/i
  ];
  return checks.some(pattern => pattern.test(text));
}
\nfunction error(message, status = 400) {
  return json({ error: message }, status);
}

async function handleRequest({ request, env }) {
  if (!env.CHAT_DB) return error("Chat database is not connected yet.", 503);
  const db = env.CHAT_DB;
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode") || "";

  if (request.method === "GET" && mode === "me") {
    const user = await currentUser(request, db);
    const earlyAccessDeadline = Math.floor(Date.parse("2026-12-31T16:47:13-05:00") / 1000);
    if (user) await db.prepare("CREATE TABLE IF NOT EXISTS chat_user_preferences (user_id TEXT PRIMARY KEY, early_access_enabled INTEGER NOT NULL DEFAULT 1)").run();
    const preference = user ? await db.prepare("SELECT early_access_enabled FROM chat_user_preferences WHERE user_id=?").bind(user.id).first() : null;
    return json({ loggedIn: !!user, username: user?.username || "", userId: user?.id || "", earlyAccess: !!user && Number(user.created_at) < earlyAccessDeadline, earlyAccessEnabled: !!user && (preference?.early_access_enabled ?? 1) === 1 });
  }

  if (request.method === "GET" && mode === "messages") {
    const user = await currentUser(request, db);
    if (!user) return error("Log in to view chat.", 401);
    const result = await db.prepare(
      "SELECT id, username, body, created_at,CASE WHEN user_id=(SELECT value FROM games_site_settings WHERE key='owner_user_id') AND (SELECT value FROM games_site_settings WHERE key='owner_enabled')='1' THEN 1 ELSE 0 END AS owner_enabled FROM chat_messages ORDER BY id DESC LIMIT 60"
    ).all();
    return json({ messages: (result.results || []).reverse() });
  }

  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405, { Allow: "GET, POST" });
  }

  let body;
  try { body = await request.json(); } catch { return error("Invalid request."); }
  if (!body || typeof body !== "object") return error("Invalid request.");
  const action = body.action;

  if (action === "create") {
    if (!validUsername(body.username)) return error("Use 3–18 characters for your username. Symbols are allowed.");
    if (!validPassword(body.password)) return error("Your password must be 1–128 characters.");
    const username = body.username.trim();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordHash = await hashPassword(body.password, salt);
    const userId = crypto.randomUUID();
    try {
      await db.prepare("INSERT INTO chat_users (id,username,password_hash,password_salt,created_at) VALUES (?,?,?,?,?)")
        .bind(userId, username, passwordHash, base64(salt), Math.floor(Date.now() / 1000)).run();
    } catch (e) {
      return error("That username is already taken. Try another one.", 409);
    }
    const token = await createSession(db, userId);
    return json({ ok: true, username }, 200, { "Set-Cookie": cookie(token) });
  }

  if (action === "login") {
    if (typeof body.username !== "string" || typeof body.password !== "string") return error("Enter your username and password.");
    const user = await db.prepare("SELECT id,username,password_hash,password_salt FROM chat_users WHERE username=? COLLATE NOCASE")
      .bind(body.username.trim()).first();
    if (!user) return error("Username or password is incorrect.", 401);
    const actual = await hashPassword(body.password, fromBase64(user.password_salt));
    if (actual !== user.password_hash) return error("Username or password is incorrect.", 401);
    const token = await createSession(db, user.id);
    return json({ ok: true, username: user.username }, 200, { "Set-Cookie": cookie(token) });
  }

  if (action === "logout") {
    const token = getToken(request);
    if (token) await db.prepare("DELETE FROM chat_sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
  }

  const user = await currentUser(request, db);
  if (!user) return error("Log in to use chat.", 401);

  if (action === "update_early_access") {
    const earlyAccessDeadline = Math.floor(Date.parse("2026-12-31T16:47:13-05:00") / 1000);
    if (Number(user.created_at) >= earlyAccessDeadline) return error("This account is not eligible for Early Access.", 403);
    if (typeof body.enabled !== "boolean") return error("Choose whether to show the Early Access label.");
    await db.prepare("CREATE TABLE IF NOT EXISTS chat_user_preferences (user_id TEXT PRIMARY KEY, early_access_enabled INTEGER NOT NULL DEFAULT 1)").run();
    await db.prepare("INSERT INTO chat_user_preferences (user_id,early_access_enabled) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET early_access_enabled=excluded.early_access_enabled").bind(user.id, body.enabled ? 1 : 0).run();
    return json({ ok: true, earlyAccessEnabled: body.enabled });
  }

  if (action === "update_username") {
    if (!validUsername(body.username)) return error("Use 3–18 characters for your username. Symbols are allowed.");
    const username = body.username.trim();
    try {
      await db.prepare("UPDATE chat_users SET username=? WHERE id=?").bind(username, user.id).run();
    } catch (cause) {
      return error("That username is already taken. Try another one.", 409);
    }
    return json({ ok: true, username });
  }

  if (action === "submit_suggestion") {
    const categories = ["New game","Game blocked report","New feature","Bug reports","New page","Chat improvements","Website design change","Background and themes","School tools","Special request","Settings","Other"];
    const category = typeof body.category === "string" ? body.category : "";
    const report = typeof body.report === "string" ? body.report.trim() : "";
    if (!categories.includes(category)) return error("Choose a suggestion category.");
    if (!report || report.length > 2000) return error("Enter a suggestion of 1–2000 characters.");
    if (looksInappropriateSuggestion(report)) {
      return json({ error: "This suggestion may contain inappropriate content. It was not sent. Please revise it and try again.", code: "INAPPROPRIATE_SUGGESTION" }, 422);
    }
    await db.prepare("CREATE TABLE IF NOT EXISTS site_suggestions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, category TEXT NOT NULL, report TEXT NOT NULL, created_at INTEGER NOT NULL)").run();
    await db.prepare("INSERT INTO site_suggestions (id,user_id,username,category,report,created_at) VALUES (?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), user.id, user.username, category, report, Math.floor(Date.now() / 1000)).run();
    return json({ ok: true });
  }

  if (action === "send") {
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message || message.length > 300) return error("Messages must be 1–300 characters.");
    if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(message) || /(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}/.test(message)) {
      return error("For privacy, don't post email addresses or phone numbers in chat.");
    }
    const now = Math.floor(Date.now() / 1000);
    const recent = await db.prepare("SELECT COUNT(*) AS total FROM chat_messages WHERE user_id=? AND created_at>?")
      .bind(user.id, now - 10).first();
    if ((recent?.total || 0) >= 3) return error("Slow down a little before sending another message.", 429);
    await db.prepare("INSERT INTO chat_messages (user_id,username,body,created_at) VALUES (?,?,?,?)")
      .bind(user.id, user.username, message, now).run();
    return json({ ok: true });
  }

  if (action === "report") {
    const messageId = Number(body.messageId);
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 120) : "Inappropriate message";
    if (!Number.isSafeInteger(messageId) || messageId < 1) return error("Invalid message.");
    try {
      await db.prepare("INSERT INTO chat_reports (message_id,reporter_id,reason,created_at) VALUES (?,?,?,?)")
        .bind(messageId, user.id, reason, Math.floor(Date.now() / 1000)).run();
    } catch (e) {
      return error("You already reported this message, or it no longer exists.", 409);
    }
    return json({ ok: true });
  }

  return error("Unknown chat action.");
}


export async function onRequest(context) {
  try {
    return await handleRequest(context);
  } catch (cause) {
    console.error("Chat API failure:", cause);
    const detail = cause instanceof Error ? (cause.name + ": " + cause.message) : "Unknown server error";
    return json({ error: "Chat server error: " + detail.slice(0, 180) }, 500);
  }
}
