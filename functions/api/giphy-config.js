export async function onRequest({ env, request }) {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Allow: "GET" }
    });
  }

  const apiKey = typeof env.GIPHY_API_KEY === "string" ? env.GIPHY_API_KEY.trim() : "";
  return new Response(JSON.stringify(apiKey
    ? { apiKey }
    : { error: "GIPHY is not configured yet. The site owner needs to add the GIPHY_API_KEY variable in Cloudflare." }), {
    status: apiKey ? 200 : 503,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
