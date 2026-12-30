"""Isolated identity page acceptance: disabled server must never collect credentials."""
from playwright.sync_api import sync_playwright
base = "http://127.0.0.1:8000/"
with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width in (390, 1440):
        context = browser.new_context(viewport={"width": width, "height": 900}, service_workers="block")
        page = context.new_page()
        external = []
        def route(request):
            if not request.request.url.startswith(base):
                external.append(request.request.url)
                request.abort()
            elif "/api/identity" in request.request.url:
                request.fulfill(status=503, content_type="application/json", body='{"error":"IDENTITY_NOT_ENABLED"}')
            else:
                request.continue_()
        context.route("**/*", route)
        page.goto(base + "identity.html")
        page.get_by_role("heading", name="Account access unavailable").wait_for()
        assert not page.locator("#identity-form").is_visible()
        assert not external
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        page.screenshot(path=f"artifacts/identity-disabled-{width}.png", animations="disabled")
        context.close()
    browser.close()
print("Disabled identity page checks passed; no Firebase calls or credentials.")
