"""Existing Founder workspace quote controls; all requests intercepted, no provider."""
import os
from playwright.sync_api import sync_playwright
BASE = os.environ.get("DR_BROWSER_TEST_BASE", "http://127.0.0.1:8000/")
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("DR_CHROMIUM_PATH"))
    context = browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    page = context.new_page()
    role = "founder"
    approved = False
    order_created = False
    payment_link_issued = False
    payu_state = None
    payment_requests = []
    sent = []
    lid="12345678-1234-4234-8234-123456789abc"
    ref="DR-"+lid
    sha="a"*64
    lead={"id":"gateway_"+lid,"name":"Fixture lead","contact":"fixture@example.invalid","serviceName":"Website inquiry","canonicalLead":{"id":lid,"reference":ref,"status":"new","kind":"project","version":1},"assignmentVersion":0,"partnerId":None,"assignmentAllowed":True,"assignmentRemovalAllowed":False,"assignmentLocked":False,"intakeDetails":{"message":"Fixture agreed requirements","marketingConsent":False}}
    catalog={"version":"fixture-catalog","sha256":sha,"currency":"INR","plans":[{"id":"foundation","name":"Foundation","standardMonthlyPaise":2499900}],"services":[{"id":"s1-1","name":"Meta Ads Management","unit":"month","startingPricePaise":1500000}],"tenures":[1,3,6,12]}
    preview={"selection":{"kind":"plan","planId":"foundation","months":3},"lines":[{"id":"foundation","name":"Foundation","unitPricePaise":2499900,"quantity":3,"lineAmountPaise":7499700}],"discountPaise":600000,"baseAmountPaise":6899700,"taxPaise":0,"totalAmountPaise":6899700,"currency":"INR","selectionDigest":"b"*64,"leadVersion":1,"assignmentVersion":0,"quoteRevision":0,"partnerId":None,"compatibleCommissionPolicies":[]}
    def route(r):
        global approved, order_created, payment_link_issued, payu_state
        path=r.request.url
        if not path.startswith(BASE):
            r.abort()
        elif "/api/identity" in path:
            r.fulfill(status=503,json={"error":"IDENTITY_NOT_ENABLED"})
        elif "/api/business?view=overview" in path:
            r.fulfill(json={"role":role,"partnerId":"P1" if role=="partner" else None,"dealCount":0,"dealCounts":{"new":0,"qualified":0,"proposal":0,"won":0},"intakeCount":1,"intakeCounts":{"new":1,"qualified":0,"closed":0,"cancelled":0}})
        elif "/api/business?view=deals" in path:
            if role=="founder":
                r.fulfill(json={"items":[lead],"nextCursor":None})
            else:
                r.fulfill(json={"items":[{"id":lead["id"],"name":lead["name"],"contact":lead["contact"],"serviceName":"Website inquiry","canonicalLead":{"reference":ref,"status":"new","kind":"project"}}],"nextCursor":None})
        elif "/api/quote?" in path and r.request.method=="GET":
            quotes=[{"id":"QuoteFixture","revision":1,"status":"approved","amountPaise":preview["totalAmountPaise"],"attribution":"none","canRevoke":not order_created,"expiresAt":1798999999999,"commercialSnapshot":{"baseAmountPaise":preview["baseAmountPaise"],"taxPaise":0,"scopeText":"Fixture scope","termsText":"Fixture terms","contractVersion":"fixture","acceptanceReference":"fixture","taxTreatmentReference":"fixture"},"checkout":{"status":"created" if order_created else "not_started","canCreate":not order_created,"canRecover":False,**({"orderId":"order_FIXTURE","canIssueLink":True,"canRevokeLink":payment_link_issued,"paymentStatus":"not_recorded"} if order_created else {})}}] if approved else []
            if quotes and payu_state:
                quotes[0]["checkout"]={"status":"not_started" if payu_state=="preview" else payu_state,"canCreate":False,"canRecover":False,**({"payuPreview":True} if payu_state=="preview" else {})}
                quotes[0]["canRevoke"]=False
            r.fulfill(json={"catalog":catalog,"leadId":lid,"quoteRevision":1 if approved else 0,"quotes":quotes,"canApprove":not approved})
        elif "/api/quote?" in path and r.request.method=="POST":
            body=r.request.post_data_json;sent.append(body)
            if body["action"]=="preview":
                r.fulfill(json=preview)
            else:
                approved=True
                r.fulfill(json={"quote":{"id":"QuoteFixture","revision":1}})
        elif "/api/payu-" in path:
            payment_requests.append({"unexpected_payu_request":path})
            r.abort()
        elif path.split("?")[0]==BASE+"api/checkout":
            body=r.request.post_data_json;payment_requests.append(body)
            assert approved and body=={"quoteId":"QuoteFixture","revision":1}
            order_created=True
            r.fulfill(status=201,json={"status":"order_created_test","orderId":"order_FIXTURE","amountPaise":preview["totalAmountPaise"],"currency":"INR"})
        elif path.split("?")[0]==BASE+"api/guest-payment":
            body=r.request.post_data_json;payment_requests.append(body)
            assert order_created and body=={"action":"issue","orderId":"order_FIXTURE"}
            payment_link_issued=True
            r.fulfill(status=201,json={"status":"link_created_test","url":"https://payment.example.invalid/guest-payment.html#fixture","expiresInSeconds":900})
        else:
            r.continue_()
    context.route("**/*",route)
    def mount():
        page.goto(BASE+"identity.html")
        page.get_by_role("heading",name="Account access unavailable").wait_for()
        page.evaluate("""async role=>{const {mountWorkspace}=await import('./js/secure-workspace.mjs');await mountWorkspace({auth:{currentUser:{getIdToken:async()=> 'fixture-token',email:'fixture@example.invalid'}},requestIdentity:async()=>({}),role,exit:async()=>{}})}""",role)
    def nav(title):
        page.get_by_role("button",name="Open navigation").click()
        page.get_by_role("navigation",name="Workspace navigation").get_by_role("button",name=title,exact=True).click()
    mount();nav("Deal Management")
    page.get_by_role("button",name="Review quote",exact=True).click()
    page.get_by_label("Billing term in months").select_option("3")
    page.get_by_label("Verified tax amount in INR (enter 0 only if verified)").fill("0")
    page.get_by_role("button",name="Review server price").click()
    page.get_by_role("heading",name="Server-computed review").wait_for()
    page.get_by_label("Agreed scope and deliverables").fill("Fixture agreed project scope")
    page.get_by_label("Agreed terms and full upfront billing").fill("Fixture terms agreed upfront")
    page.get_by_label("Approved contract version ID").fill("Fixture-contract-v1")
    page.get_by_label("Customer acceptance record ID").fill("Fixture-acceptance")
    page.get_by_label("Verified tax treatment record ID").fill("Fixture-tax")
    page.get_by_label("Quote expiry in hours (1–168)").fill("24")
    page.get_by_label("Approved milestones (one per line)").fill("Scope\nDelivery")
    page.get_by_label("Attribution").select_option("none")
    page.get_by_label("I reviewed the exact offer, scope, amount, terms and external cost exclusion").check()
    page.get_by_label("I verified the documented customer acceptance").check()
    page.get_by_label("I verified the legal tax treatment and referenced its record").check()
    page.get_by_role("button",name="Approve reviewed quote").click()
    page.get_by_text("A live approval, inactive intake or checkout review prevents a new quote.",exact=True).wait_for()
    assert len(sent)==2
    assert sent[0]["action"]=="preview" and sent[0]["selection"]["months"]==3
    assert sent[1]["action"]=="approve" and sent[1]["expectedTotalPaise"]==6899700 and sent[1]["expectedSelectionDigest"]=="b"*64 and sent[1]["customerAcceptanceConfirmed"] is True
    assert "amountPaise" not in sent[1] and "commissionBps" not in sent[1]
    assert not payment_requests
    assert page.get_by_role("button",name="Review PayU sandbox preview").count()==0
    page.once("dialog",lambda dialog:dialog.accept())
    page.get_by_role("button",name="Create test provider order",exact=True).click()
    page.get_by_text("Test order order_FIXTURE · payment Not recorded",exact=True).wait_for()
    page.once("dialog",lambda dialog:dialog.accept())
    page.get_by_role("button",name="Create one-time test payment link",exact=True).click()
    from playwright.sync_api import expect
    expect(page.get_by_label("One-time private test payment link")).to_have_value("https://payment.example.invalid/guest-payment.html#fixture")
    assert len(payment_requests)==2
    payu_state="preview";mount();nav("Deal Management")
    page.get_by_role("button",name="Review quote",exact=True).click()
    page.get_by_role("button",name="Review PayU sandbox preview",exact=True).click()
    page.get_by_text("Synthetic identity only. No payment is submitted.",exact=False).wait_for()
    assert page.get_by_role("button",name="Create test provider order",exact=True).count()==0
    assert page.get_by_role("button",name="Create one-time test payment link",exact=True).count()==0
    assert page.locator('form[action*="payu"]').count()==0 and len(payment_requests)==2
    for status,label in [("payu_test_noncapture_review_required","PayU test noncapture status independently observed."),("payu_test_review_required","Sandbox attempt pending or outcome uncertain."),("payu_test_captured_review_required","Sandbox capture observed."),("payu_test_conflict_review_required","Conflicting test checkout records.")]:
        payu_state=status;mount();nav("Deal Management")
        page.get_by_role("button",name="Review quote",exact=True).click()
        page.get_by_text(label,exact=False).wait_for()
        assert page.get_by_role("button",name="Review PayU sandbox preview").count()==0
        assert page.get_by_role("button",name="Create test provider order",exact=True).count()==0
    role="partner";mount();nav("Pipeline")
    page.get_by_text("Fixture lead").wait_for()
    assert page.get_by_role("button",name="Review quote",exact=True).count()==0 and len(sent)==2
    context.close();browser.close()
print("Synthetic Founder quote review/approval and partner denial; no checkout/provider call.")
