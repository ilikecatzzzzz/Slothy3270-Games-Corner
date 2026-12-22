const ALLOWED_ORIGINS = new Set(["https://slothy3270-games.pages.dev","https://slothy3270s-games-corner.pages.dev"]);
const MAX_SAVE_BYTES = 100000;

function json(data, status=200, origin="") {
  const headers = { "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store", "Vary":"Origin" };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  }
  return new Response(JSON.stringify(data), { status, headers });
}
function tokenFrom(request) {
  const match=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)slothy_chat_session=([A-Za-z0-9_-]{30,80})(?:;|$)/);
  return match ? match[1] : "";
}
async function sha256(value) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  let binary=""; for(const byte of new Uint8Array(bytes))binary+=String.fromCharCode(byte);
  return btoa(binary);
}
async function currentUser(request,db) {
  const token=tokenFrom(request); if(!token)return null;
  return await db.prepare("SELECT u.id FROM chat_sessions s JOIN chat_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
    .bind(await sha256(token),Math.floor(Date.now()/1000)).first();
}
function fail(message,status,origin){return json({ok:false,error:message},status,origin);}

export async function onRequest({request,env}) {
  const origin=request.headers.get("Origin")||"";
  if(!ALLOWED_ORIGINS.has(origin))return fail("This game-save request is not allowed.",403,"");
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{
    "Access-Control-Allow-Origin":origin,
    "Access-Control-Allow-Credentials":"true",
    "Access-Control-Allow-Headers":"Content-Type",
    "Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Max-Age":"86400",
    "Vary":"Origin"
  }});
  if(request.method!=="POST")return fail("Method not allowed.",405,origin);
  const db=env.CHAT_DB;if(!db)return fail("Cloud save storage is not connected.",503,origin);
  let body;try{body=await request.json();}catch{return fail("Invalid save request.",400,origin);}
  if(!body||typeof body!=="object")return fail("Invalid save request.",400,origin);
  const user=await currentUser(request,db);if(!user)return fail("Sign in to your Slothy3270 account to use cloud saves.",401,origin);
  const gameId=typeof body.gameId==="string"?body.gameId:"";
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(gameId))return fail("Invalid game.",400,origin);
  if(gameId!=="fun-cozy-pets"){
    const game=await db.prepare("SELECT id FROM site_games WHERE id=?").bind(gameId).first();
    if(!game)return fail("This game is no longer in the library.",404,origin);
  }
  await db.prepare("CREATE TABLE IF NOT EXISTS game_saves (user_id TEXT NOT NULL, game_id TEXT NOT NULL, save_data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id,game_id))").run();
  if(body.action==="load"){
    const row=await db.prepare("SELECT save_data,updated_at FROM game_saves WHERE user_id=? AND game_id=?").bind(user.id,gameId).first();
    if(!row)return json({ok:true,found:false,data:null},200,origin);
    let data;try{data=JSON.parse(row.save_data);}catch{return fail("Your saved game data could not be read.",500,origin);}
    return json({ok:true,found:true,data,updatedAt:row.updated_at},200,origin);
  }
  if(body.action==="save"){
    let serialized;try{serialized=JSON.stringify(body.data);}catch{return fail("That game data cannot be saved.",400,origin);}
    if(typeof serialized!=="string"||serialized==="undefined"||new TextEncoder().encode(serialized).byteLength>MAX_SAVE_BYTES)
      return fail("Save data is too large. The maximum is 100 KB per game.",413,origin);
    const now=Math.floor(Date.now()/1000);
    await db.prepare("INSERT INTO game_saves (user_id,game_id,save_data,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id,game_id) DO UPDATE SET save_data=excluded.save_data,updated_at=excluded.updated_at")
      .bind(user.id,gameId,serialized,now).run();
    const check=await db.prepare("SELECT updated_at FROM game_saves WHERE user_id=? AND game_id=?").bind(user.id,gameId).first();
    if(!check)return fail("Cloudflare did not confirm the save. Please try again.",500,origin);
    return json({ok:true,saved:true,updatedAt:check.updated_at},200,origin);
  }
  return fail("Unknown cloud-save action.",400,origin);
}
