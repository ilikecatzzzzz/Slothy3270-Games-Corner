function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders }
  });
}

function getVisitorId(request) {
  const headerId = request.headers.get("X-Visitor-ID") || "";
  if (/^[a-f0-9-]{36}$/i.test(headerId)) return headerId;
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)slothy_visitor=([a-f0-9-]{36})(?:;|$)/i);
  return match ? match[1] : null;
}

function cookieHeader(id) {
  return `slothy_visitor=${id}; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=None; Partitioned`;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.SETTINGS) return json({ error: "Settings storage is not configured." }, 503);

  let visitorId = getVisitorId(request);
  const newVisitor = !visitorId;
  if (!visitorId) visitorId = crypto.randomUUID();
  const headers = newVisitor ? { "Set-Cookie": cookieHeader(visitorId) } : {};

  if (request.method === "GET") {
    const saved = await env.SETTINGS.get(`visitor:${visitorId}`, "json");
    return json({ visitorId, redirectUrl: saved?.redirectUrl || "", buttonLabel: saved?.buttonLabel || "Panic Button", panicEnabled: saved?.panicEnabled !== false, hidePanicOnFullscreen: saved?.hidePanicOnFullscreen === true, panicKeybindEnabled: saved?.panicKeybindEnabled === true, panicKeybind: saved?.panicKeybind || "", theme: saved?.theme === "light" ? "light" : "dark" }, 200, headers);
  }

  if (request.method === "PUT") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400, headers); }
    if (body.redirectUrl !== undefined && (typeof body.redirectUrl !== "string" || body.redirectUrl.length > 500)) {
      return json({ error: "Invalid destination." }, 400, headers);
    }
    const buttonLabel = typeof body.buttonLabel === "string" ? body.buttonLabel.trim() : "Panic Button";
    const panicEnabled = body.panicEnabled !== false;
    const hidePanicOnFullscreen = body.hidePanicOnFullscreen === true;
    const panicKeybindEnabled = body.panicKeybindEnabled === true;
    const panicKeybind = typeof body.panicKeybind === "string" && body.panicKeybind.length <= 80 ? body.panicKeybind : "";
    if (!buttonLabel || buttonLabel.length > 30) return json({ error: "Button name must be 1–30 characters." }, 400, headers);
    let redirectInput = typeof body.redirectUrl === "string" ? body.redirectUrl.trim() : "";
    let destination = null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(redirectInput)) redirectInput = "https://" + redirectInput;
    if (redirectInput) {
      try { destination = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(redirectInput) ? redirectInput : "https://" + redirectInput); } catch { return json({ error: "Enter a valid website address, like example.com." }, 400, headers); }
      if (!["https:", "http:"].includes(destination.protocol)) return json({ error: "Enter a valid HTTP or HTTPS website link." }, 400, headers);
    }
    const theme = body.theme === "light" ? "light" : "dark";
    const previous = await env.SETTINGS.get(`visitor:${visitorId}`, "json") || {};
    const saved = { ...previous, redirectUrl: destination?.href ?? previous.redirectUrl ?? "", buttonLabel, panicEnabled, hidePanicOnFullscreen, panicKeybindEnabled, panicKeybind, theme };
    await env.SETTINGS.put(`visitor:${visitorId}`, JSON.stringify(saved));
    return json({ ok: true, visitorId, redirectUrl: saved.redirectUrl, buttonLabel, panicEnabled, hidePanicOnFullscreen, panicKeybindEnabled, panicKeybind, theme }, 200, headers);
  }

  return json({ error: "Method not allowed." }, 405, { ...headers, Allow: "GET, PUT" });
}
