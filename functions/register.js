export async function onRequest({ request }) {
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { "Allow": "GET" } });
  }

  const url = new URL(request.url);
  const visitorId = url.searchParams.get("visitor") || "";
  if (!/^[a-f0-9-]{36}$/i.test(visitorId)) {
    return new Response("Invalid visitor handoff.", { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  // Only return to Google Sites, preventing this endpoint from becoming
  // an open redirect.
  let returnUrl = "https://sites.google.com/";
  try {
    const candidate = new URL(url.searchParams.get("return") || returnUrl);
    if (candidate.protocol === "https:" && candidate.hostname === "sites.google.com") {
      returnUrl = candidate.href;
    }
  } catch {}

  return new Response(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Panic Button Connected</title></head>
<body style="font-family:Arial,sans-serif;background:#050505;color:#fff;padding:32px">
<p>Panic Button connected. Returning to Games Corner...</p>
<script>
  // This route is opened directly by the Settings button click. Once its
  // first-party cookie is set, close the temporary tab instead of navigating
  // the Google Sites embed's top frame.
  window.close();
  setTimeout(() => {
    if (!window.closed) window.location.replace(${JSON.stringify(returnUrl)});
  }, 250);
</script>
</body></html>`, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": `slothy_visitor_top=${visitorId}; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`,
      "Cache-Control": "no-store"
    }
  });
}
