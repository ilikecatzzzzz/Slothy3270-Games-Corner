export async function onRequestPost({ request, env }) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });

  if (!env.OPENAI_API_KEY) {
    return json({ error: "AI pet suggestions need the OPENAI_API_KEY secret added in Cloudflare Pages settings." }, 503);
  }

  let body;
  try { body = await request.json(); } catch { return json({ error: "Send a valid pet idea." }, 400); }
  const idea = typeof body?.idea === "string" ? body.idea.trim() : "";
  if (!idea || idea.length > 50) return json({ error: "Enter a pet idea up to 50 characters long." }, 400);

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.OPENAI_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "gpt-4.1-mini",
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "You moderate and create species for a wholesome pixel-art pet care game for children. Only approve real animals or clearly fictional fantasy creatures that can be represented as friendly, non-dangerous companions. Never approve ideas about harming animals, violence, weapons, sexual content, hateful content, or dangerous creatures presented as real pets. If unsuitable, return JSON {approved:false,reason:'A short kind explanation'}. If suitable, return JSON with approved:true, name (short friendly display name), description (under 60 characters), sprite (one of cat,dog,bunny,sloth,fox,frog,turtle,bird,capybara,axolotl,hedgehog,raccoon; choose the closest visual base), colors (1-3 hex color strings). Do not include markdown."
          },
          { role: "user", content: "Pet idea: " + idea }
        ]
      })
    });
    const data = await response.json();
    if (!response.ok) return json({ error: "The AI pet helper could not answer right now. Please try again later." }, 502);
    const raw = data?.choices?.[0]?.message?.content;
    if (typeof raw !== "string") return json({ error: "The AI returned an unreadable result. Please try again." }, 502);
    let result;
    try { result = JSON.parse(raw); } catch { return json({ error: "The AI returned an unreadable result. Please try again." }, 502); }
    if (result.approved !== true) return json({ approved: false, reason: String(result.reason || "That idea isn't suitable for this friendly pet game.").slice(0, 180) });
    const allowedSprites = ["cat","dog","bunny","sloth","fox","frog","turtle","bird","capybara","axolotl","hedgehog","raccoon"];
    const colors = Array.isArray(result.colors) ? result.colors.filter(c => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0,3) : [];
    return json({
      approved: true,
      name: String(result.name || idea).replace(/[<>]/g, "").slice(0,24),
      description: String(result.description || "A new friendly pal!").replace(/[<>]/g, "").slice(0,60),
      sprite: allowedSprites.includes(result.sprite) ? result.sprite : "raccoon",
      colors: colors.length ? colors : ["#b98d78"]
    });
  } catch {
    return json({ error: "Could not reach the AI pet helper. Please try again later." }, 502);
  }
}
