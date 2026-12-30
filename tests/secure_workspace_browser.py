from playwright.sync_api import sync_playwright
base="http://127.0.0.1:8000/"
with sync_playwright() as p:
 browser=p.chromium.launch()
 for width in (390,1440):
  context=browser.new_context(viewport={"width":width,"height":900},service_workers="block")
  page=context.new_page()
  def route(r):
   if not r.request.url.startswith(base):r.abort()
   elif "/api/identity" in r.request.url:r.fulfill(status=503,content_type="application/json",body='{"error":"IDENTITY_NOT_ENABLED"}')
   elif "/api/business?view=overview" in r.request.url:r.fulfill(json={"role":"partner","partnerId":"P1","dealCount":2,"dealCounts":{"new":1,"qualified":1,"proposal":0,"won":0},"finance":{"available":12300,"reserved":0,"debits":0}})
   elif "/api/business?view=catalog" in r.request.url:r.fulfill(json={"items":[{"id":"S1","name":"Fixture service","pricePaise":100000,"commissionBps":1000}],"nextCursor":None})
   else:r.continue_()
  context.route("**/*",route)
  page.goto(base+"identity.html")
  page.get_by_role("heading",name="Account access unavailable").wait_for()
  page.evaluate("""async()=>{const {mountWorkspace}=await import('./js/secure-workspace.mjs');await mountWorkspace({auth:{currentUser:{getIdToken:async()=> 'fixture-token',email:'fixture@example.invalid'}},requestIdentity:async()=>({}),role:'partner',exit:async()=>{}})}""")
  assert page.get_by_role("heading",name="Overview").is_visible()
  assert page.get_by_text("Available commission").is_visible()
  if width==390:page.get_by_role("button",name="Open navigation").click()
  page.get_by_role("button",name="Calculator").click()
  page.get_by_role("heading",name="Calculator").wait_for()
  assert page.get_by_text("Fixture service",exact=True).first.is_visible()
  assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
  page.screenshot(path=f"artifacts/secure-workspace-{width}.png",animations="disabled")
  context.close()
 browser.close()
print("Secure workspace shell fixture navigation passed; no live identity or data.")
