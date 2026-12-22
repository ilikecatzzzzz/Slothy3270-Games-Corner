const SITE_VERSION = "1.0.72";
const SESSION_COOKIE = "slothy_games_admin";
const SESSION_SECONDS = 60 * 60 * 8;
const PBKDF2_ITERATIONS = 100000;

function json(data, status=200, headers={}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store", ...headers } });
}
function b64(bytes) { let s=""; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); }
function fromB64(value) { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); }
async function digest(value) { return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))); }
async function hashPassword(password, salt) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  return b64(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations:PBKDF2_ITERATIONS},key,256));
}
function tokenFrom(request) {
  const m=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)slothy_games_admin=([A-Za-z0-9_-]{30,80})(?:;|$)/);
  return m ? m[1] : "";
}
function cookie(token,maxAge=SESSION_SECONDS) {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=None; Partitioned`;
}
function clearCookie() { return cookie("",0); }
function same(a,b) {
  if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;
  let diff=0; for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0;
}
function validPassword(p) { return typeof p==="string" && p.length>=8 && p.length<=128; }
async function adminSession(request,db) {
  const token=tokenFrom(request); if(!token)return false;
  const row=await db.prepare("SELECT token_hash FROM games_admin_sessions WHERE token_hash=? AND expires_at>?").bind(await digest(token),Math.floor(Date.now()/1000)).first();
  return !!row;
}
async function verifyPassword(db,password,env) {
  const row=await db.prepare("SELECT password_salt,password_hash FROM games_admin_auth WHERE id=1").first();
  if(!row) {
    if(typeof env.GAMES_ADMIN_PASSWORD!=="string" || !env.GAMES_ADMIN_PASSWORD) return false;
    if(!same(password,env.GAMES_ADMIN_PASSWORD)) return false;
    const salt=crypto.getRandomValues(new Uint8Array(16));
    await db.prepare("INSERT OR IGNORE INTO games_admin_auth (id,password_salt,password_hash,updated_at) VALUES (1,?,?,?)")
      .bind(b64(salt),await hashPassword(password,salt),Math.floor(Date.now()/1000)).run();
    return true;
  }
  const actual=await hashPassword(password,fromB64(row.password_salt));
  return same(actual,row.password_hash);
}
function normalizeGameUrl(value) {
  if(typeof value!=="string" || value.length>1500)return null;
  let raw=value.trim(); if(!raw)return null;
  if(!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw))raw="https://"+raw;
  try {
    const u=new URL(raw);
    if(!["http:","https:"].includes(u.protocol) || !u.hostname || u.username || u.password)return null;
    return u.href;
  } catch { return null; }
}
async function getSetting(db,key,fallback) {
  const row=await db.prepare("SELECT value FROM games_site_settings WHERE key=?").bind(key).first();
  return row?.value ?? fallback;
}
export async function onRequest({request,env}) {
  const db=env.CHAT_DB;
  if(!db)return json({error:"Games storage is not connected."},503);
  const url=new URL(request.url);
  if(request.method==="GET") {
    const [games,keybind,thumbRaw,viewRaw,homeGifRaw,homeGifPositionRaw]=await Promise.all([
      db.prepare("SELECT id,title,url,created_at FROM site_games ORDER BY sort_order,created_at,id").all(),
      getSetting(db,"admin_keybind","CTRL+F"),
      getSetting(db,"game_thumbnails","{}"),
      getSetting(db,"game_thumbnail_views","{}"),
      getSetting(db,"home_background_gif",""),
      getSetting(db,"home_background_gif_position",'{"x":50,"y":50,"scale":1}'),
    ]);
    let thumbs={},views={},homeGifPosition={x:50,y:50,scale:1};
    try{thumbs=JSON.parse(thumbRaw||"{}");}catch{}
    try{views=JSON.parse(viewRaw||"{}");}catch{}
    try{homeGifPosition=JSON.parse(homeGifPositionRaw||'{"x":50,"y":50,"scale":1}')||homeGifPosition;}catch{}
    const homeGifDefault=typeof homeGifRaw==="string"&&homeGifRaw?{url:homeGifRaw,position:homeGifPosition}:null;
    const gameRows=(games.results||[]).map(g=>({...g,thumbnailUrl:typeof thumbs[g.id]==="string"?thumbs[g.id]:"",thumbnailView:views[g.id]||{x:50,y:50,scale:1}}));
    if(url.searchParams.get("mode")==="suggestion-count") {
      await db.prepare("CREATE TABLE IF NOT EXISTS site_suggestion_reads (suggestion_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL)").run();
      const unread=await db.prepare("SELECT COUNT(*) AS total FROM site_suggestions s LEFT JOIN site_suggestion_reads r ON r.suggestion_id=s.id WHERE r.suggestion_id IS NULL").first();
      return json({unreadCount:Number(unread?.total)||0});
    }
    if(url.searchParams.get("mode")==="suggestions") {
      if(!await adminSession(request,db))return json({error:"Admin access required."},401);
      await db.prepare("CREATE TABLE IF NOT EXISTS site_suggestion_reads (suggestion_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL)").run();
      const [suggestions,unread]=await Promise.all([
        db.prepare("SELECT s.id,s.username,s.category,s.report,s.created_at,CASE WHEN r.suggestion_id IS NULL THEN 1 ELSE 0 END AS unread FROM site_suggestions s LEFT JOIN site_suggestion_reads r ON r.suggestion_id=s.id ORDER BY s.created_at DESC LIMIT 100").all(),
        db.prepare("SELECT COUNT(*) AS total FROM site_suggestions s LEFT JOIN site_suggestion_reads r ON r.suggestion_id=s.id WHERE r.suggestion_id IS NULL").first()
      ]);
      return json({suggestions:suggestions.results||[],unreadCount:Number(unread?.total)||0});
    }
    if(url.searchParams.get("mode")==="admin") {
      if(!await adminSession(request,db))return json({error:"Admin access required."},401);
      const currentHomeGif=homeGifDefault;
      return json({ok:true,keybind,ownerEnabled:(await getSetting(db,"owner_enabled","0"))==="1",ownerConfigured:!!(await getSetting(db,"owner_user_id","")),homeGifDefault:currentHomeGif});
    }
    return json({games:gameRows,keybind,siteVersion:SITE_VERSION,homeGifDefault},200,{"Access-Control-Allow-Origin":"https://slothy3270-games.pages.dev","Vary":"Origin"});
  }
  if(request.method!=="POST")return json({error:"Method not allowed."},405,{Allow:"GET, POST"});
  let body; try{body=await request.json();}catch{return json({error:"Invalid request."},400);}
  if(!body||typeof body!=="object")return json({error:"Invalid request."},400);
  const action=body.action;
  if(action==="unlock") {
    const password=body.password;
    if(!validPassword(password))return json({error:"Enter your admin password."},400);
    if(!await verifyPassword(db,password,env))return json({error:"That password is incorrect. If this is the first setup, the site owner must configure the admin password secret in Cloudflare."},401);
    const bytes=crypto.getRandomValues(new Uint8Array(32));
    const token=b64(bytes).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
    const expires=Math.floor(Date.now()/1000)+SESSION_SECONDS;
    await db.prepare("INSERT INTO games_admin_sessions (token_hash,expires_at) VALUES (?,?)").bind(await digest(token),expires).run();
    return json({ok:true},200,{"Set-Cookie":cookie(token)});
  }
  const token=tokenFrom(request);
  if(!token || !await adminSession(request,db))return json({error:"Unlock the admin panel first."},401);
  if(action==="mark_suggestion_read") {
    const id=typeof body.id==="string"?body.id:"";
    if(!id)return json({error:"Suggestion ID is required."},400);
    await db.prepare("CREATE TABLE IF NOT EXISTS site_suggestion_reads (suggestion_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL)").run();
    const exists=await db.prepare("SELECT id FROM site_suggestions WHERE id=?").bind(id).first();
    if(!exists)return json({error:"Suggestion not found."},404);
    await db.prepare("INSERT OR IGNORE INTO site_suggestion_reads (suggestion_id,read_at) VALUES (?,?)").bind(id,Math.floor(Date.now()/1000)).run();
    return json({ok:true});
  }
  if(action==="logout") {
    await db.prepare("DELETE FROM games_admin_sessions WHERE token_hash=?").bind(await digest(token)).run();
    return json({ok:true},200,{"Set-Cookie":clearCookie()});
  }
  if(action==="set_owner_account") {
    const ownerUserId=typeof body.ownerUserId==="string"?body.ownerUserId.trim():"";
    if(!ownerUserId || !await db.prepare("SELECT id FROM chat_users WHERE id=?").bind(ownerUserId).first()) return json({error:"Sign in to a valid Slothy account first."},400);
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('owner_user_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(ownerUserId).run();
    const enabled=(await getSetting(db,"owner_enabled","0"))==="1";
    return json({ok:true,ownerEnabled:enabled});
  }
  if(action==="set_owner_enabled") {
    if(typeof body.enabled!=="boolean") return json({error:"Choose whether the OWNER badge is on or off."},400);
    if(!(await getSetting(db,"owner_user_id",""))) return json({error:"Set the owner account first."},400);
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('owner_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(body.enabled?"1":"0").run();
    return json({ok:true,ownerEnabled:body.enabled});
  }
  if(action==="set_home_gif_default") {
    if(typeof body.url!=="string"||body.url.length>2000)return json({error:"Choose a valid GIF first."},400);
    let gifUrl;
    try{gifUrl=new URL(body.url);}catch{return json({error:"The GIF URL is invalid."},400);}
    if(gifUrl.protocol!=="https:"||!gifUrl.hostname.toLowerCase().endsWith(".giphy.com")||gifUrl.username||gifUrl.password)return json({error:"Only HTTPS GIFs hosted by GIPHY can be set as the site default."},400);
    const p=body.position&&typeof body.position==="object"?body.position:{};
    const number=(v,f)=>Number.isFinite(Number(v))?Number(v):f;
    const position={x:Math.max(0,Math.min(100,number(p.x,50))),y:Math.max(0,Math.min(100,number(p.y,50))),scale:Math.max(1,Math.min(3,number(p.scale,1)))};
    await db.batch([
      db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('home_background_gif',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(gifUrl.href),
      db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('home_background_gif_position',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(position))
    ]);
    return json({ok:true,homeGifDefault:{url:gifUrl.href,position}});
  }
  if(action==="clear_home_gif_default") {
    await db.batch([
      db.prepare("DELETE FROM games_site_settings WHERE key='home_background_gif'"),
      db.prepare("DELETE FROM games_site_settings WHERE key='home_background_gif_position'")
    ]);
    return json({ok:true});
  }
  if(action==="save_games") {
    if(!Array.isArray(body.games)||body.games.length<1||body.games.length>50)return json({error:"Add between 1 and 50 games before saving."},400);
    const now=Math.floor(Date.now()/1000), addedIds=[], statements=[];
    let thumbs={};
    try{thumbs=JSON.parse(await getSetting(db,"game_thumbnails","{}"));if(!thumbs||typeof thumbs!=="object"||Array.isArray(thumbs))thumbs={};}catch{thumbs={};}
    for(let i=0;i<body.games.length;i++) {
      const item=body.games[i]||{},href=normalizeGameUrl(item.url),thumb=normalizeGameUrl(item.thumbnailUrl);
      if(!href)return json({error:"One of the game links is not a valid website address."},400);
      if(!thumb)return json({error:"Every new game needs a valid thumbnail before it can be saved."},400);
      let title=typeof item.title==="string"?item.title.trim().slice(0,60):"";
      if(!title){try{title=new URL(href).hostname.replace(/^www\\./,"");}catch{title="New Game";}}
      const id=crypto.randomUUID();addedIds.push(id);thumbs[id]=thumb;
      statements.push(db.prepare("INSERT INTO site_games (id,title,url,created_at,sort_order) VALUES (?,?,?,?,?)").bind(id,title||"New Game",href,now,i));
    }
    statements.push(db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('game_thumbnails',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(thumbs)));
    await db.batch(statements);
    const placeholders=addedIds.map(()=>"?").join(",");
    const saved=await db.prepare("SELECT COUNT(*) AS total FROM site_games WHERE id IN ("+placeholders+")").bind(...addedIds).first();
    if(Number(saved?.total)!==addedIds.length)return json({error:"The database did not confirm every game save. Please try publishing again."},500);
    return json({ok:true,added:addedIds.length,saved: Number(saved.total),siteVersion:SITE_VERSION});
  }
  if(action==="update_game") {
    const id=typeof body.id==="string"?body.id:"", href=normalizeGameUrl(body.url), title=typeof body.title==="string"?body.title.trim().slice(0,60):"";
    if(!id||!href||!title)return json({error:"Enter a valid game name and URL."},400);
    const exists=await db.prepare("SELECT id FROM site_games WHERE id=?").bind(id).first();
    if(!exists)return json({error:"Game not found."},404);
    await db.prepare("UPDATE site_games SET title=?,url=? WHERE id=?").bind(title,href,id).run();
    let thumbs={};try{thumbs=JSON.parse(await getSetting(db,"game_thumbnails","{}"));}catch{}
    const thumb=normalizeGameUrl(body.thumbnailUrl);if(thumb)thumbs[id]=thumb;else delete thumbs[id];
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('game_thumbnails',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(thumbs)).run();
    let views={};try{views=JSON.parse(await getSetting(db,"game_thumbnail_views","{}"));}catch{}
    const v=body.thumbnailView||{},num=(value,fallback)=>Number.isFinite(Number(value))?Number(value):fallback;
    views[id]={x:Math.max(0,Math.min(100,num(v.x,50))),y:Math.max(0,Math.min(100,num(v.y,50))),scale:Math.max(1,Math.min(3,num(v.scale,1)))};
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('game_thumbnail_views',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(views)).run();
    return json({ok:true});
  }
  if(action==="delete_game") {
    const id=typeof body.id==="string"?body.id:"";if(!id)return json({error:"Game ID is required."},400);
    await db.prepare("DELETE FROM site_games WHERE id=?").bind(id).run();
    let thumbs={};try{thumbs=JSON.parse(await getSetting(db,"game_thumbnails","{}"));}catch{}
    delete thumbs[id];
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('game_thumbnails',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(thumbs)).run();
    let views={};try{views=JSON.parse(await getSetting(db,"game_thumbnail_views","{}"));}catch{}delete views[id];
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('game_thumbnail_views',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(views)).run();
    return json({ok:true});
  }
  if(action==="save_keybind") {
    const current=body.currentPassword;
    if(!await verifyPassword(db,current,env))return json({error:"Current password is incorrect."},401);
    const keybind=typeof body.keybind==="string"?body.keybind.trim().toUpperCase():"";
    if(!/^(CTRL|ALT|SHIFT)(\+(CTRL|ALT|SHIFT))*\+[A-Z0-9]$/.test(keybind))return json({error:"Choose a shortcut such as CTRL+F or ALT+G."},400);
    await db.prepare("INSERT INTO games_site_settings (key,value) VALUES ('admin_keybind',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(keybind).run();
    return json({ok:true,keybind});
  }
  if(action==="change_password") {
    const current=body.currentPassword,newPassword=body.newPassword;
    if(!await verifyPassword(db,current,env))return json({error:"Current password is incorrect."},401);
    if(!validPassword(newPassword))return json({error:"The new password must be 8–128 characters."},400);
    const salt=crypto.getRandomValues(new Uint8Array(16));
    await db.prepare("UPDATE games_admin_auth SET password_salt=?,password_hash=?,updated_at=? WHERE id=1")
      .bind(b64(salt),await hashPassword(newPassword,salt),Math.floor(Date.now()/1000)).run();
    return json({ok:true});
  }
  return json({error:"Unknown admin action."},400);
}
