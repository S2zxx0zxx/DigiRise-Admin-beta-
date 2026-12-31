"""Synthetic-only PayU handoff. Every network request is fulfilled or aborted locally."""
import json
import os
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
ORIGIN="https://isolated-staging.digiriseindia.tech"
URL=ORIGIN+"/payu-test-handoff.html"
TOKEN="a"*43+"."+"b"*43
TXN="drp_0123456789abcdef0123"
STATUS={"testMode":True,"transactionReference":TXN,"amountPaise":2499900,"currency":"INR","status":"sandbox_ready"}
CALLBACK=ORIGIN+"/api/payu-callback"
FIELDS={"key":"fixture","txnid":TXN,"amount":"24999.00","productinfo":"DigiRise sandbox quote","firstname":"Sandbox","email":"sandbox@example.invalid","phone":"9999999999","udf1":"digirise-test","udf2":"","udf3":"","udf4":"","udf5":"","surl":CALLBACK,"furl":CALLBACK,"hash":"a"*128}
PREPARE={**STATUS,"status":"sandbox_form_ready","expiresInSeconds":180,"form":{"action":"https://test.payu.in/_payment","method":"POST","fields":FIELDS}}
ASSETS={"/payu-test-handoff.html":"text/html","/js/payu-test-handoff.mjs":"application/javascript","/css/identity.css":"text/css","/css/guest-access.css":"text/css","/css/guest-payment.css":"text/css"}
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("DR_CHROMIUM_PATH"))
    for width in [390,1440]:
        context=browser.new_context(viewport={"width":width,"height":844},service_workers="block")
        page=context.new_page()
        request_actions=[]
        provider_posts=[]
        other=[]
        def route(r):
            u=urlparse(r.request.url)
            if r.request.url=="https://test.payu.in/_payment":
                provider_posts.append((r.request.method,parse_qs(r.request.post_data or "",keep_blank_values=True)))
                r.fulfill(status=200,content_type="text/plain",body="Intercepted synthetic form. No provider call.")
            elif u.scheme=="https" and u.netloc=="isolated-staging.digiriseindia.tech":
                if u.path in ASSETS:
                    r.fulfill(status=200,content_type=ASSETS[u.path],path=str(ROOT/u.path.lstrip("/")))
                elif u.path=="/api/payu-handoff":
                    req=r.request.post_data_json
                    request_actions.append(req)
                    if req.get("action")=="exchange":
                        assert req=={"action":"exchange","token":TOKEN}
                        r.fulfill(json={"status":"authorized"})
                    elif req.get("action")=="status":
                        prior_prepares=sum(x["action"]=="prepare" for x in request_actions)
                        r.fulfill(json={**STATUS,"status":"review_required" if prior_prepares else "sandbox_ready"})
                    elif req.get("action")=="prepare":
                        assert req=={"action":"prepare"}
                        r.fulfill(json=PREPARE)
                    else:r.fulfill(status=403,json={"error":"Unexpected operation"})
                else: r.abort()
            else:
                other.append(r.request.url);r.abort()
        context.route("**/*",route)
        page.goto(URL+"#"+TOKEN)
        expect(page.get_by_text("One synthetic sandbox form may be prepared.",exact=False)).to_be_visible()
        assert page.url==URL and [a["action"] for a in request_actions]==["exchange","status"]
        assert not provider_posts
        page.get_by_role("button",name="Prepare one sandbox form").click()
        expect(page.get_by_role("button",name="Open PayU test checkout")).to_be_visible()
        assert not provider_posts
        page.get_by_role("button",name="Open PayU test checkout").click()
        expect(page.get_by_text("Intercepted synthetic form. No provider call.")).to_be_visible()
        assert len(provider_posts)==1 and provider_posts[0][0]=="POST"
        assert provider_posts[0][1]=={k:[v] for k,v in FIELDS.items()}
        assert [a["action"] for a in request_actions]==["exchange","status","prepare"]
        # Revisit with no grant: already prepared status must never re-offer.
        page.goto(URL);expect(page.get_by_text("Sandbox form already offered",exact=False)).to_be_visible()
        assert page.get_by_role("button",name="Open PayU test checkout").count()==0
        assert page.get_by_role("button",name="Prepare one sandbox form").is_hidden()
        assert len(provider_posts)==1
        context.close()
    browser.close()
print("PayU handoff browser 390/1440: intercepted exact synthetic POST only after two deliberate clicks; no provider or live requests.")
