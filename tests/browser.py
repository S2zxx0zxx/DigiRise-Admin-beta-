"""Isolated visual contract tests; no real Firebase connections or auth bypass shipped."""
from pathlib import Path
from playwright.sync_api import sync_playwright
out=Path("artifacts");out.mkdir(exist_ok=True)
with sync_playwright() as p:
 browser=p.chromium.launch()
 for width in (320,390,768,1440):
  context=browser.new_context(viewport={"width":width,"height":900},java_script_enabled=False,service_workers="block",reduced_motion="reduce")
  context.route("**/*",lambda route: route.continue_() if route.request.url.startswith("http://127.0.0.1:8000/") else route.abort())
  page=context.new_page()
  for name in ("index","admin","partner"):
   page.goto(f"http://127.0.0.1:8000/{name}.html")
   for theme in ("light","dark"):
    page.evaluate("(t)=>document.documentElement.dataset.theme=t",theme)
    assert page.evaluate("getComputedStyle(document.body).fontFamily.includes('DM Sans' ) || getComputedStyle(document.body).fontFamily.includes('Geist')")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),(name,theme,width)
    if name=="index":
     assert page.locator(".pub-hero").is_visible()
     assert page.locator(".hero-h1").is_visible()
     assert page.locator(".pub-section").first.is_visible()
     page.screenshot(path=str(out/f"{name}-{theme}-{width}.png"),full_page=True,animations="disabled")
     page.evaluate("()=>{document.querySelector('#view-public').classList.remove('active');document.querySelector('#view-login').classList.add('active')}")
     assert page.locator(".login-box").is_visible()
     assert page.locator("#admin-password").count()==1
     page.screenshot(path=str(out/f"login-{theme}-{width}.png"),animations="disabled")
     page.evaluate("()=>{document.querySelector('#view-login').classList.remove('active');document.querySelector('#view-public').classList.add('active')}")
    else:
     tabs=page.locator(".nav-tabs [data-target]")
     assert tabs.count()==(6 if name=="admin" else 8)
     for tab in tabs.all():
      target=tab.get_attribute("data-target")
      # Exercise isolated HTML/CSS states only; production auth and handlers are untouched.
      page.evaluate("""id=>{document.querySelectorAll('.tab-section').forEach(s=>{s.classList.toggle('active',s.id===id);s.classList.toggle('hidden',s.id!==id)});document.querySelectorAll('.nav-tabs .tab-btn').forEach(b=>b.classList.toggle('active',b.dataset.target===id))}""",target)
      assert page.locator("#"+target).is_visible(),(name,target,theme,width)
      assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),(name,target,theme,width)
      if width in (390,1440): page.screenshot(path=str(out/f"{name}-{target}-{theme}-{width}.png"),animations="disabled")
  context.close()
 browser.close()
print("All three pages, login and 14 dashboard tab presentation states checked at 4 widths and 2 themes. Real Firebase operations not exercised.")
