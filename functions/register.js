export async function onRequest({ request }) {
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { "Allow": "GET" } });
  }

  const url = new URL(request.url);
  const visitorId = url.searchParams.get("visitor") || "";
  if (!/^[a-f0-9-]{36}$/i.test(visitorId)) {
    return new Response("Invalid visitor handoff.", { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  return new Response(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Panic Button Connected</title></head>
<body style="font-family:Arial,sans-serif;background:#050505;color:#fff;padding:32px">
<p>Panic Button connected. This window can close automatically.</p>
<script>window.close();</script>
</body></html>`, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": `slothy_visitor_top=${visitorId}; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`,
      "Cache-Control": "no-store"
    }
  });
}
