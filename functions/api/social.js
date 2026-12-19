const SESSION_SECONDS = 60 * 60 * 24 * 30;
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
function b64(bytes){let s="";for(const x of new Uint8Array(bytes))s+=String.fromCharCode(x);return btoa(s);}
async function sha(value){return b64(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));}
function tokenFrom(request){const m=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)slothy_chat_session=([A-Za-z0-9_-]{30,80})(?:;|$)/);return m?m[1]:"";}
async function auth(request,db){const token=tokenFrom(request);if(!token)return null;return await db.prepare("SELECT u.id,u.username,u.created_at FROM chat_sessions s JOIN chat_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?").bind(await sha(token),Math.floor(Date.now()/1000)).first();}
function fail(message,status=400){return json({error:message},status);}
function safeMessage(value){return typeof value==="string"&&value.trim().length>0&&value.trim().length<=500&&!/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value)&&!/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}/.test(value);}
async function areFriends(db,a,b){const row=await db.prepare("SELECT id FROM chat_friend_requests WHERE status='accepted' AND ((from_user_id=? AND to_user_id=?) OR (from_user_id=? AND to_user_id=?))").bind(a,b,b,a).first();return !!row;}
async function isMember(db,conversationId,userId){return !!(await db.prepare("SELECT 1 AS yes FROM chat_conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId,userId).first());}
export async function onRequest({request,env}){
 const db=env.CHAT_DB;if(!db)return fail("Chat database is not connected.",503);
 await db.prepare("CREATE TABLE IF NOT EXISTS chat_user_preferences (user_id TEXT PRIMARY KEY, early_access_enabled INTEGER NOT NULL DEFAULT 1)").run();
 const user=await auth(request,db);if(!user)return fail("Log in to use friends and chats.",401);
 const url=new URL(request.url),mode=url.searchParams.get("mode")||"";
 if(request.method==="GET"&&mode==="dashboard"){
  const [friends,incoming,outgoing,chats,friendActivity]=await Promise.all([
   db.prepare("SELECT u.id,u.username FROM chat_friend_requests r JOIN chat_users u ON u.id=CASE WHEN r.from_user_id=? THEN r.to_user_id ELSE r.from_user_id END WHERE r.status='accepted' AND (r.from_user_id=? OR r.to_user_id=?) ORDER BY u.username").bind(user.id,user.id,user.id).all(),
   db.prepare("SELECT r.id,u.username,r.created_at FROM chat_friend_requests r JOIN chat_users u ON u.id=r.from_user_id WHERE r.to_user_id=? AND r.status='pending' ORDER BY r.created_at DESC").bind(user.id).all(),
   db.prepare("SELECT r.id,u.username,r.created_at FROM chat_friend_requests r JOIN chat_users u ON u.id=r.to_user_id WHERE r.from_user_id=? AND r.status='pending' ORDER BY r.created_at DESC").bind(user.id).all(),
   db.prepare("SELECT c.id,c.name,c.created_at,(SELECT COUNT(*) FROM chat_conversation_members cm WHERE cm.conversation_id=c.id) AS member_count,(SELECT m.body FROM chat_conversation_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_message,(SELECT m.created_at FROM chat_conversation_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_at FROM chat_conversations c JOIN chat_conversation_members mine ON mine.conversation_id=c.id WHERE mine.user_id=? ORDER BY COALESCE(last_at,c.created_at) DESC").bind(user.id).all(),
   db.prepare("SELECT u.id,u.username,COUNT(m.id) AS message_count,MAX(m.created_at) AS last_at FROM chat_friend_requests r JOIN chat_users u ON u.id=CASE WHEN r.from_user_id=? THEN r.to_user_id ELSE r.from_user_id END JOIN chat_conversation_members mine ON mine.user_id=? JOIN chat_conversation_members other ON other.user_id=u.id AND other.conversation_id=mine.conversation_id JOIN chat_conversation_messages m ON m.conversation_id=mine.conversation_id AND m.sender_id=u.id WHERE r.status='accepted' AND (r.from_user_id=? OR r.to_user_id=?) GROUP BY u.id,u.username ORDER BY message_count DESC,last_at DESC").bind(user.id,user.id,user.id,user.id).all()
  ]);
  return json({friends:friends.results||[],friendActivity:friendActivity.results||[],incoming:incoming.results||[],outgoing:outgoing.results||[],chats:chats.results||[]});
 }
 if(request.method==="GET"&&mode==="conversation"){
  const id=url.searchParams.get("id")||"";if(!id)return fail("Choose a chat.");
  if(!await isMember(db,id,user.id))return fail("You are not a member of this chat.",403);
  const [conversation,members,messages]=await Promise.all([
   db.prepare("SELECT id,name,created_by,created_at FROM chat_conversations WHERE id=?").bind(id).first(),
   db.prepare("SELECT u.id,u.username FROM chat_conversation_members m JOIN chat_users u ON u.id=m.user_id WHERE m.conversation_id=? ORDER BY u.username").bind(id).all(),
   db.prepare("SELECT m.id,m.sender_id,m.username,m.body,m.created_at,u.created_at AS sender_created_at,COALESCE(p.early_access_enabled,1) AS early_access_enabled,CASE WHEN m.sender_id=(SELECT value FROM games_site_settings WHERE key='owner_user_id') AND (SELECT value FROM games_site_settings WHERE key='owner_enabled')='1' THEN 1 ELSE 0 END AS owner_enabled FROM chat_conversation_messages m JOIN chat_users u ON u.id=m.sender_id LEFT JOIN chat_user_preferences p ON p.user_id=u.id WHERE m.conversation_id=? ORDER BY m.id DESC LIMIT 100").bind(id).all()
  ]);
  return json({conversation,members:members.results||[],messages:(messages.results||[]).reverse()});
 }
 if(request.method!=="POST")return fail("Method not allowed.",405);
 let body;try{body=await request.json();}catch{return fail("Invalid request.");}
 if(!body||typeof body!=="object")return fail("Invalid request.");
 const action=body.action,now=Math.floor(Date.now()/1000);
 if(action==="friend_request"){
  const username=typeof body.username==="string"?body.username.trim():"";
  if(!/^[A-Za-z0-9_]{3,18}$/.test(username))return fail("Enter a valid username (3–18 letters, numbers, or underscores).");
  const target=await db.prepare("SELECT id,username FROM chat_users WHERE username=? COLLATE NOCASE").bind(username).first();
  if(!target)return fail("No account has that username.",404);
  if(target.id===user.id)return fail("You cannot add yourself.");
  if(await areFriends(db,user.id,target.id))return fail("You are already friends.");
  const reverse=await db.prepare("SELECT id,status FROM chat_friend_requests WHERE from_user_id=? AND to_user_id=?").bind(target.id,user.id).first();
  if(reverse&&reverse.status==="pending")return fail("This person already sent you a request. Accept it in Friend Requests.");
  try{await db.prepare("INSERT INTO chat_friend_requests (id,from_user_id,to_user_id,status,created_at) VALUES (?,?,?,'pending',?)").bind(crypto.randomUUID(),user.id,target.id,now).run();}
  catch(e){return fail("A request to this username is already pending.",409);}
  return json({ok:true,message:"Friend request sent to "+target.username+"."});
 }
 if(action==="accept_request"||action==="reject_request"){
  const id=String(body.requestId||"");
  const status=action==="accept_request"?"accepted":"rejected";
  const result=await db.prepare("UPDATE chat_friend_requests SET status=?,responded_at=? WHERE id=? AND to_user_id=? AND status='pending'").bind(status,now,id,user.id).run();
  if(!result.meta?.changes)return fail("That friend request is no longer available.",404);
  return json({ok:true});
 }
 if(action==="create_chat"){
  const title=typeof body.name==="string"?body.name.trim():"";
  const names=Array.isArray(body.usernames)?body.usernames:[];
  if(title.length>40)return fail("Chat names can be up to 40 characters.");
  if(names.length<1||names.length>19)return fail("Choose between 1 and 19 friends.");
  const memberIds=[user.id],seen=new Set([user.id]);
  for(const name of names){
   if(typeof name!=="string")return fail("Invalid friend list.");
   const friend=await db.prepare("SELECT id,username FROM chat_users WHERE username=? COLLATE NOCASE").bind(name.trim()).first();
   if(!friend)return fail("Could not find "+name+".");
   if(seen.has(friend.id))continue;
   if(!await areFriends(db,user.id,friend.id))return fail(friend.username+" is not an accepted friend yet.");
   seen.add(friend.id);memberIds.push(friend.id);
  }
  if(memberIds.length<2)return fail("Add at least one friend.");
  const id=crypto.randomUUID(),chatName=title||names.slice(0,3).join(", ")+(names.length>3?" + others":"");
  await db.prepare("INSERT INTO chat_conversations (id,name,created_by,created_at) VALUES (?,?,?,?)").bind(id,chatName,user.id,now).run();
  for(const memberId of memberIds)await db.prepare("INSERT INTO chat_conversation_members (conversation_id,user_id,joined_at) VALUES (?,?,?)").bind(id,memberId,now).run();
  return json({ok:true,id});
 }
 if(action==="add_member"){
  const id=String(body.conversationId||""),username=typeof body.username==="string"?body.username.trim():"";
  if(!await isMember(db,id,user.id))return fail("You are not in this chat.",403);
  const chat=await db.prepare("SELECT created_by FROM chat_conversations WHERE id=?").bind(id).first();
  if(chat?.created_by!==user.id)return fail("Only the chat creator can add people.",403);
  const target=await db.prepare("SELECT id,username FROM chat_users WHERE username=? COLLATE NOCASE").bind(username).first();
  if(!target)return fail("No account has that username.",404);
  if(!await areFriends(db,user.id,target.id))return fail("You can only add accepted friends.");
  if(await isMember(db,id,target.id))return fail("That person is already in this chat.");
  const count=await db.prepare("SELECT COUNT(*) AS n FROM chat_conversation_members WHERE conversation_id=?").bind(id).first();
  if(count.n>=20)return fail("This chat has reached its 20-member limit.");
  await db.prepare("INSERT INTO chat_conversation_members (conversation_id,user_id,joined_at) VALUES (?,?,?)").bind(id,target.id,now).run();
  return json({ok:true});
 }
 if(action==="send_message"){
  const id=String(body.conversationId||""),message=typeof body.message==="string"?body.message.trim():"";
  if(!await isMember(db,id,user.id))return fail("You are not in this chat.",403);
  if(!safeMessage(message))return fail("Messages must be 1–500 characters. Don't post phone numbers or email addresses.");
  const recent=await db.prepare("SELECT COUNT(*) AS n FROM chat_conversation_messages WHERE sender_id=? AND created_at>?").bind(user.id,now-10).first();
  if((recent?.n||0)>=5)return fail("Slow down before sending another message.",429);
  await db.prepare("INSERT INTO chat_conversation_messages (conversation_id,sender_id,username,body,created_at) VALUES (?,?,?,?,?)").bind(id,user.id,user.username,message,now).run();
  return json({ok:true});
 }
 if(action==="report_message"){
  const id=Number(body.messageId),reason=typeof body.reason==="string"?body.reason.slice(0,120):"Reported by chat user";
  const message=await db.prepare("SELECT conversation_id FROM chat_conversation_messages WHERE id=?").bind(id).first();
  if(!message||!await isMember(db,message.conversation_id,user.id))return fail("Message not found.",404);
  try{await db.prepare("INSERT INTO chat_conversation_reports (message_id,reporter_id,reason,created_at) VALUES (?,?,?,?)").bind(id,user.id,reason,now).run();}
  catch(e){return fail("You already reported this message.",409);}
  return json({ok:true});
 }
 return fail("Unknown action.");
}