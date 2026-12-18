export async function onRequest({ request }) {
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { "Allow": "GET" } });
  }

  const url = new URL(request.url);
  const visitorId = url.searchParams.get("visitor") || "";
  if (!/^[a-f0-9-]{36}$/i.test(visitorId)) {
    return new Response("Invalid visitor handoff.", { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  let returnTo = "https://sites.google.com/";
  const requestedReturn = url.searchParams.get("return");
  if (requestedReturn) {
    try {
      const candidate = new URL(requestedReturn);
      if (candidate.protocol === "https:" && (candidate.hostname === "sites.google.com" || candidate.hostname === "www.google.com")) {
        returnTo = candidate.href;
      }
    } catch {}
  }

  return new Response(null, {
    status: 303,
    headers: {
      "Location": returnTo,
      "Set-Cookie": `slothy_visitor=${visitorId}; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`,
      "Cache-Control": "no-store"
    }
  });
}
