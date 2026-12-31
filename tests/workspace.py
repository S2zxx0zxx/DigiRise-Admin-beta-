"""Real JS shell and service worker tests; legacy backend scripts blocked deliberately."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import re
cache_name=re.search(r"const CACHE='([^']+)';",Path('service-worker.js').read_text()).group(1)
base="http://127.0.0.1:8000/"
with sync_playwright() as p:
 browser=p.chromium.launch()
 for width in (390,1440):
  for role in ("admin","partner"):
   context=browser.new_context(viewport={"width":width,"height":900},service_workers="block")
   def route(r):
    url=r.request.url
    if not url.startswith(base) or ("/js/" in url and not url.endswith(("workspace.js","theme-init.js"))): r.abort()
    else: r.continue_()
   context.route("**/*",route)
   page=context.new_page()
   page.goto(base+role+".html")
   page.wait_for_selector("body.workspace-ready")
   # Test the native shell dispatch contract with a minimal local tab controller.
   page.evaluate("""()=>document.querySelectorAll('.nav-tabs .tab-btn').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.nav-tabs .tab-btn').forEach(t=>t.classList.toggle('active',t===b));document.querySelectorAll('.tab-section').forEach(s=>{s.classList.toggle('active',s.id===b.dataset.target);s.classList.toggle('hidden',s.id!==b.dataset.target)})}))""")
   if width==1440:
    assert page.locator("#workspace-navigation").is_visible()
    page.locator(".workspace-collapse").click()
    assert page.locator("body").evaluate("b=>b.classList.contains('workspace-collapsed')")
    assert page.locator("#workspace-navigation").evaluate("e=>Math.round(e.getBoundingClientRect().width)") == 72
    page.locator(".workspace-collapse").click()
    assert page.locator("#workspace-navigation").evaluate("e=>Math.round(e.getBoundingClientRect().width)") == 264
    page.locator(".nav-tabs .tab-btn").nth(1).click()
   else:
    page.locator(".workspace-menu").click()
    assert page.locator("#workspace-navigation").is_visible()
    page.keyboard.press("Escape")
    assert not page.locator("#workspace-navigation").is_visible()
    page.locator(".workspace-dock button").nth(1).click()
   page.wait_for_function("document.querySelector('.nav-tabs .tab-btn[aria-current=page]')?.dataset.target !== "+repr("dash-dashboard" if role=="admin" else "overview"))
   assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
   page.screenshot(path=f"artifacts/workspace-{role}-{width}.png",animations="disabled")
   context.close()
 # Worker must precache only explicitly public assets, never private HTML or financial endpoints.
 context=browser.new_context(service_workers="allow")
 page=context.new_page()
 page.route("**/*",lambda r:r.continue_() if r.request.url.startswith(base) and ("/js/" not in r.request.url or r.request.url.endswith("theme-init.js")) else r.abort())
 page.goto(base+"offline.html")
 page.evaluate("async()=>{const old=await caches.open('digirise-obsolete-test');await old.put('./offline.html',new Response('old-generation'));await navigator.serviceWorker.register('./service-worker.js');await navigator.serviceWorker.ready}")
 page.wait_for_function("async(name)=>{const keys=await caches.keys();return keys.includes(name)&&!keys.includes('digirise-obsolete-test')&&!!navigator.serviceWorker.controller}",arg=cache_name)
 urls=page.evaluate("async(name)=>{const c=await caches.open(name);return (await c.keys()).map(r=>new URL(r.url).pathname)}",cache_name)
 assert "/offline.html" in urls
 assert "/js/identity.mjs" in urls and "/css/secure-workspace.css" in urls
 assert not any(x.startswith("/api/") for x in urls)
 assert not any(x.endswith(("/admin.html","/partner.html","/index.html","/identity.html")) for x in urls)
 context.set_offline(True)
 page.goto(base+"partner.html",wait_until="domcontentloaded")
 assert page.get_by_role("heading",name="You're offline").is_visible()
 context.close()
 browser.close()
print("Workspace JS interaction and PWA offline cache boundaries passed; no live Firebase operations.")
