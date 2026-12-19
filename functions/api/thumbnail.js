function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
function safeUrl(value){
  try{
    const u=new URL(value);
    if(!["http:","https:"].includes(u.protocol)||u.username||u.password)return null;
    const host=u.hostname.toLowerCase();
    if(host==="localhost"||host.endsWith(".localhost")||host==="::1"||/^127\\./.test(host)||/^10\\./.test(host)||/^192\\.168\\./.test(host)||/^172\\.(1[6-9]|2[0-9]|3[01])\\./.test(host)||host==="0.0.0.0")return null;
    return u;
  }catch{return null;}
}
function findMeta(html,key){
  const tags=html.match(/<meta\\b[^>]*>/gi)||[];
  for(const tag of tags){
    const property=(tag.match(/(?:property|name)\\s*=\\s*["']([^"']+)["']/i)||[])[1];
    const content=(tag.match(/content\\s*=\\s*["']([^"']+)["']/i)||[])[1];
    if(property&&content&&property.toLowerCase()===key)return content.replace(/&amp;/g,"&").replace(/&#39;/g,"'").replace(/&quot;/g,'"');
  }
  return "";
}
export async function onRequest({request}){
  if(request.method!=="GET")return json({error:"Method not allowed."},405);
  const target=safeUrl(new URL(request.url).searchParams.get("url")||"");
  if(!target)return json({error:"Enter a valid public game website URL."},400);
  try{
    const response=await fetch(target.href,{headers:{"User-Agent":"Mozilla/5.0 (compatible; SlothyGamesThumbnailFinder/1.0)","Accept":"text/html,application/xhtml+xml"},redirect:"follow",signal:AbortSignal.timeout(8000)});
    if(!response.ok)return json({thumbnailUrl:""});
    const finalUrl=safeUrl(response.url);
    if(!finalUrl)return json({thumbnailUrl:""});
    const type=response.headers.get("content-type")||"";
    if(!type.includes("text/html"))return json({thumbnailUrl:""});
    const html=(await response.text()).slice(0,1000000);
    let image=findMeta(html,"og:image:secure_url")||findMeta(html,"og:image")||findMeta(html,"twitter:image")||findMeta(html,"twitter:image:src");
    if(!image){
      const link=(html.match(/<link\\b[^>]*rel=["'][^"']*image_src[^"']*["'][^>]*>/i)||[])[0]||"";
      image=(link.match(/href\\s*=\\s*["']([^"']+)["']/i)||[])[1]||"";
    }
    if(!image)return json({thumbnailUrl:""});
    const resolved=safeUrl(new URL(image,finalUrl).href);
    if(!resolved)return json({thumbnailUrl:""});
    return json({thumbnailUrl:resolved.href});
  }catch{return json({thumbnailUrl:""});}
}
