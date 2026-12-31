const CACHE='digirise-v8-workspace-payu-handoff-recovery-v2';
const scope=new URL(self.registration.scope);
const paths=['css/shared.css','css/foundation.css','css/index.css','css/partner.css','css/admin.css','css/enhancements.css','css/digirise-nextgen.css','css/nexto-premium.css','css/workspace.css','css/identity.css','css/secure-workspace.css','js/theme-init.js','js/workspace.js','js/identity.mjs','js/secure-workspace.mjs','js/identity-pwa.mjs','favicon.svg','icons/maskable.svg','icons/app-192.png','icons/app-512.png','manifest.json','manifest-v3.json','offline.html'];
const allowed=new Set(paths.map(p=>new URL(p,scope).href));
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll([...allowed].map(url=>new Request(url,{cache:'reload',credentials:'omit'}))))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const name of await caches.keys())if(name.startsWith('digirise-')&&name!==CACHE)await caches.delete(name);await self.clients.claim()})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==scope.origin||!url.href.startsWith(scope.href)||req.headers.has('Authorization'))return;
 // Private routes and every business API are always network-only; no client data in Cache Storage.
 if(req.mode==='navigate'){event.respondWith(fetch(req,{cache:'no-store'}).catch(async()=>await caches.match(new URL('offline.html',scope).href)||Response.error()));return}
 if(!allowed.has(url.href))return;
 // Version-pinned app assets are immutable within this worker generation. New version
 // downloads into a separate cache during install and activates only on explicit update.
 event.respondWith((async()=>{const cache=await caches.open(CACHE);const hit=await cache.match(req);if(hit)return hit;const res=await fetch(req,{cache:'reload',credentials:'omit'});if(res.ok&&res.type==='basic')await cache.put(req,res.clone());return res})());
});
