const CACHE='digirise-v5-workspace';
const scope=new URL(self.registration.scope);
const paths=['css/shared.css','css/foundation.css','css/index.css','css/partner.css','css/admin.css','css/enhancements.css','css/digirise-nextgen.css','css/nexto-premium.css','css/workspace.css','js/theme-init.js','js/workspace.js','favicon.svg','icons/maskable.svg','manifest.json','offline.html'];
const allowed=new Set(paths.map(p=>new URL(p,scope).href));
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll([...allowed]))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const name of await caches.keys())if(name.startsWith('digirise-')&&name!==CACHE)await caches.delete(name);await self.clients.claim()})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==scope.origin||!url.href.startsWith(scope.href)||req.headers.has('Authorization'))return;
 if(req.mode==='navigate'){event.respondWith(fetch(req,{cache:'no-store'}).catch(()=>caches.match(new URL('offline.html',scope).href)));return}
 if(!allowed.has(url.href))return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE);try{const res=await fetch(req);if(res.ok&&res.type==='basic')await cache.put(req,res.clone());return res}catch{return (await cache.match(req))||Response.error()}})());
});
