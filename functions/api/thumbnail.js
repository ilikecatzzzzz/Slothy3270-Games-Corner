function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
function safeUrl(value){
  try{
    const u=new URL(value);
    if(!["http:","https:"].includes(u.protocol)||u.username||u.password)return null;
    const host=u.hostname.toLowerCase();
    if(host==="localhost"||host.endsWith(".localhost")||host==="::1"||/^127\./.test(host)||/^10\./.test(host)||/^192\.168\./.test(host)||/^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)||host==="0.0.0.0")return null;
    return u;
  }catch{return null;}
}
function findMeta(html,key){
  const tags=html.match(/<meta\b[^>]*>/gi)||[];
  for(const tag of tags){
    const property=(tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i)||[])[1];
    const content=(tag.match(/content\s*=\s*["']([^"']+)["']/i)||[])[1];
    if(property&&content&&property.toLowerCase()===key)return content.replace(/&amp;/g,"&").replace(/&#39;/g,"'").replace(/&quot;/g,'"');
  }
  return "";
}
function decodeImageUrl(value){
  try{return decodeURIComponent(value.replace(/\\u0026/gi,"&").replace(/&amp;/g,"&").replace(/\\\\\//g,"/"));}catch{return value;}
}
async function usableImage(value){
  const imageUrl=safeUrl(decodeImageUrl(value));
  if(!imageUrl)return "";
  try{
    let check=await fetch(imageUrl.href,{method:"GET",headers:{"User-Agent":"Mozilla/5.0","Range":"bytes=0-0"},redirect:"follow",signal:AbortSignal.timeout(6000)});
    const finalImage=safeUrl(check.url);
    const contentType=(check.headers.get("content-type")||"").toLowerCase();
    if(check.ok&&finalImage&&contentType.startsWith("image/"))return finalImage.href;
  }catch{}
  return "";
}
async function bingCandidates(query){
  try{
    const response=await fetch("https://www.bing.com/images/search?q="+encodeURIComponent(query)+"&form=HDRSC3",{headers:{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36","Accept":"text/html"},redirect:"follow",signal:AbortSignal.timeout(9000)});
    if(!response.ok)return [];
    const html=(await response.text()).slice(0,2500000);
    const found=[];
    for(const m of html.matchAll(/"(?:murl|imgurl)"\s*:\s*"([^"]+)"/gi))found.push(m[1]);
    for(const m of html.matchAll(/https?:\\?\/\\?\/[^"'\s<>]+?\.(?:jpg|jpeg|png|webp)(?:\\?&[^"'\s<>]*)?/gi))found.push(m[0]);
    return [...new Set(found)].slice(0,20);
  }catch{return [];}
}
async function duckCandidates(query){
  try{
    const page=await fetch("https://duckduckgo.com/?q="+encodeURIComponent(query)+"&iax=images&ia=images",{headers:{"User-Agent":"Mozilla/5.0","Accept":"text/html"},redirect:"follow",signal:AbortSignal.timeout(9000)});
    if(!page.ok)return [];
    const html=(await page.text()).slice(0,1200000);
    const token=(html.match(/vqd=["']([^"']+)["']/i)||html.match(/"vqd"\s*:\s*"([^"]+)"/i)||[])[1];
    if(!token)return [];
    const api=await fetch("https://duckduckgo.com/i.js?l=us-en&o=json&q="+encodeURIComponent(query)+"&vqd="+encodeURIComponent(token),{headers:{"User-Agent":"Mozilla/5.0","Accept":"application/json","Referer":"https://duckduckgo.com/"},signal:AbortSignal.timeout(9000)});
    if(!api.ok)return [];
    const data=await api.json();
    return (data.results||[]).map(item=>item.image).filter(Boolean).slice(0,20);
  }catch{return [];}
}
export async function onRequest({request}){
  if(request.method!=="GET")return json({error:"Method not allowed."},405);
  const params=new URL(request.url).searchParams;
  const target=safeUrl(params.get("url")||"");
  if(!target)return json({error:"Enter a valid public game website URL."},400);
  const gameTitle=(params.get("title")||"").trim().slice(0,100);
  try{
    const response=await fetch(target.href,{headers:{"User-Agent":"Mozilla/5.0 (compatible; SlothyGamesThumbnailFinder/1.0)","Accept":"text/html,application/xhtml+xml"},redirect:"follow",signal:AbortSignal.timeout(8000)});
    if(response.ok&&((response.headers.get("content-type")||"").includes("text/html"))){
      const finalUrl=safeUrl(response.url);
      if(finalUrl){
        const html=(await response.text()).slice(0,1000000);
        let image=findMeta(html,"og:image:secure_url")||findMeta(html,"og:image")||findMeta(html,"twitter:image")||findMeta(html,"twitter:image:src");
        if(!image){
          const link=(html.match(/<link\b[^>]*rel=["'][^"']*image_src[^"']*["'][^>]*>/i)||[])[0]||"";
          image=(link.match(/href\s*=\s*["']([^"']+)["']/i)||[])[1]||"";
        }
        if(image){const resolved=safeUrl(new URL(image,finalUrl).href);if(resolved){const verified=await usableImage(resolved.href);if(verified)return json({thumbnailUrl:verified,source:"website"});}}
      }
    }
    if(!gameTitle)return json({thumbnailUrl:"",source:"none"});
    // Search several real-image sources and query variations. Never invent or generate artwork.
    const queries=[gameTitle+" game official artwork",gameTitle+" game icon thumbnail",gameTitle+" gameplay cover image",gameTitle+" video game logo"];
    const candidateUrls=[];
    for(const query of queries){
      const [bing,duck]=await Promise.all([bingCandidates(query),duckCandidates(query)]);
      candidateUrls.push(...bing,...duck);
      for(const candidate of [...new Set(candidateUrls)]){
        const verified=await usableImage(candidate);
        if(verified)return json({thumbnailUrl:verified,source:"image-search"});
      }
    }
    return json({thumbnailUrl:"",source:"none",searched:true});
  }catch{return json({thumbnailUrl:"",source:"none"});}
}
