function getVisitorId(request) {
  const headerId = request.headers.get("X-Visitor-ID") || "";
  if (/^[a-f0-9-]{36}$/i.test(headerId)) return headerId;

  const cookie = request.headers.get("Cookie") || "";
  // Prefer the first-party cookie set by /register in the top-level Cloudflare tab.
  // The embedded Google Sites frame may also send a partitioned cookie with a
  // different value, so it must not override the top-level visitor identity.
  const topMatch = cookie.match(/(?:^|;\s*)slothy_visitor_top=([a-f0-9-]{36})(?:;|$)/i);
  if (topMatch) return topMatch[1];

  const match = cookie.match(/(?:^|;\s*)slothy_visitor=([a-f0-9-]{36})(?:;|$)/i);
  return match ? match[1] : null;
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { "Allow": "GET", "Cache-Control": "no-store" }
    });
  }

  if (!env.SETTINGS) {
    return new Response("Panic redirect storage is not configured.", {
      status: 503,
      headers: { "Cache-Control": "no-store" }
    });
  }

  const visitorId = getVisitorId(request);
  if (!visitorId) {
    return new Response("Your saved Panic Button settings could not be identified. Open Games Corner settings and save your link again.", {
      status: 400,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" }
    });
  }

  const saved = await env.SETTINGS.get(`visitor:${visitorId}`, "json");
  if (!saved?.redirectUrl) {
    return new Response("No Panic Button redirect link has been saved for this browser yet. Open Games Corner settings and save your link again.", {
      status: 404,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" }
    });
  }

  let destination;
  try {
    destination = new URL(saved.redirectUrl);
  } catch {
    return new Response("Your saved Panic Button destination is invalid.", {
      status: 400,
      headers: { "Cache-Control": "no-store" }
    });
  }

  if (!["https:", "http:"].includes(destination.protocol)) {
    return new Response("Only HTTP or HTTPS Panic Button destinations are allowed.", {
      status: 400,
      headers: { "Cache-Control": "no-store" }
    });
  }

  return new Response(null, {
    status: 302,
    headers: { "Location": destination.href, "Cache-Control": "no-store" }
  });
}
