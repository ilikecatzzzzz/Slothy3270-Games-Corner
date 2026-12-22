const MAIN_ORIGIN="https://slothy3270s-games-corner.pages.dev";
const PETS_ORIGIN="https://slothy3270-games.pages.dev";
function json(data,status=200,headers={}){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...headers}});}
function tokenFrom(request){const m=(request.headers.get("Cookie")||"").match(/(?:^|;\\s*)slothy_games_admin=([A-Za-z0-9_-]{30,80})(?:;|$)/);return m?m[1]:"";}
async function digest(value){const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return btoa(String.fromCharCode(...new Uint8Array(bytes)));}
async function isAdmin(request,db){const token=tokenFrom(request);if(!token)return false;const row=await db.prepare("SELECT token_hash FROM games_admin_sessions WHERE token_hash=? AND expires_at>?").bind(await digest(token),Math.floor(Date.now()/1000)).first();return !!row;}
export async function onRequest({request,env}){
 const origin=request.headers.get("Origin")||"";
 const cors=origin===PETS_ORIGIN?{"Access-Control-Allow-Origin":PETS_ORIGIN,"Vary":"Origin"}:{};
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{...cors,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"86400"}});
 const db=env.CHAT_DB;if(!db)return json({error:"Shared settings storage is unavailable."},503,cors);
 if(request.method==="GET"){if(origin&&origin!==PETS_ORIGIN&&origin!==MAIN_ORIGIN)return json({error:"Origin not allowed."},403);const row=await db.prepare("SELECT value FROM games_site_settings WHERE key='dev_shortcut_enabled'").first();return json({enabled:row?.value==="1"},200,cors);}
 if(request.method==="POST"){if(origin!==MAIN_ORIGIN)return json({error:"This setting can only be changed from the main site."},403);if(!await isAdmin(request,db))return json({error:"Unlock the Dev Menu first."},401);let body;try{body=await request.json();}catch{return json({error:"Invalid request."},400);}if(typeof body?.enabled!=="boolean")return json({error:"Choose on or off."},400);await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('dev_shortcut_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(body.enabled?"1":"0").run();return json({ok:true,enabled:body.enabled});}
 return json({error:"Method not allowed."},405,{...cors,Allow:"GET, POST, OPTIONS"});
}
