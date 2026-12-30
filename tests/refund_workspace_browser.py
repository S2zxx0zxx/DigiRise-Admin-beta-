"""Synthetic UI checks; all provider and finance traffic is intercepted locally."""
import os
from playwright.sync_api import sync_playwright

BASE = os.environ.get("DR_BROWSER_TEST_BASE", "http://127.0.0.1:8000/")
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("DR_CHROMIUM_PATH"))
    context = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
    page = context.new_page()
    requests = []
    role = "founder"
    def route(r):
        if not r.request.url.startswith(BASE):
            r.abort()
        elif "/api/identity" in r.request.url:
            r.fulfill(status=503, json={"error":"IDENTITY_NOT_ENABLED"})
        elif "/api/business?view=overview" in r.request.url:
            r.fulfill(json={"role":role,"partnerId":"P1" if role=="partner" else None,"dealCount":0,"dealCounts":{"new":0,"qualified":0,"proposal":0,"won":0},"finance":{"credits":10000,"available":0,"reserved":0,"debits":9000,"reversed":5000,"recoveryShortfall":4000,"reservationShortfall":0,"reviewRequired":True} if role=="partner" else None})
        elif "/api/business?view=payments" in r.request.url:
            r.fulfill(json={"items":[{"id":"pay_R1","paymentId":"pay_R1","partnerId":"P1","amountPaise":100000,"refundReportedPaise":50000,"refundReconciledPaise":0,"status":"disputed","refundPolicyConfigured":True,"chargebackReviewRequired":False},{"id":"pay_R2","paymentId":"pay_R2","partnerId":"P1","amountPaise":100000,"status":"disputed","refundPolicyConfigured":True,"chargebackReviewRequired":True}],"nextCursor":None})
        elif "/api/business?view=payouts" in r.request.url:
            r.fulfill(json={"items":[],"nextCursor":None})
        elif "/api/business?view=destination" in r.request.url:
            r.fulfill(json={"verified":True,"maskedLabel":"****1"})
        elif "/api/finance?" in r.request.url:
            if r.request.method=="POST":
                requests.append(r.request.post_data_json)
            r.fulfill(json={"credits":10000,"available":0,"reserved":0,"debits":9000,"reversed":5000,"recoveryShortfall":4000,"reservationShortfall":0,"reviewRequired":True})
        else:
            r.continue_()
    context.route("**/*",route)
    def mount():
        page.goto(BASE+"identity.html")
        page.get_by_role("heading",name="Account access unavailable").wait_for()
        page.evaluate("""async role=>{const {mountWorkspace}=await import('./js/secure-workspace.mjs');await mountWorkspace({auth:{currentUser:{getIdToken:async()=> 'fixture-token',email:'fixture@example.invalid'}},requestIdentity:async()=>({}),role,exit:async()=>{}})}""",role)
    mount()
    page.get_by_role("button",name="Open navigation").click()
    page.get_by_role("button",name="Payment Verification").click()
    page.get_by_role("button",name="Reconcile verified refunds").click()
    page.wait_for_function("document.body.innerText.includes('Review required / no verified credit')")
    assert len(requests)==1
    assert requests[0]["type"]=="reconcileRefunds" and requests[0]["partnerId"]=="P1" and requests[0]["evidenceId"]=="pay_R1"
    role="partner";mount()
    page.get_by_text("Paid-out recovery shortfall").wait_for()
    page.get_by_text("Payment reversal review pending.",exact=False).wait_for()
    page.get_by_role("button",name="Open navigation").click()
    page.get_by_role("navigation",name="Workspace navigation").get_by_role("button",name="Payouts",exact=True).click()
    page.get_by_text("New payout requests are unavailable pending commission reconciliation.",exact=True).wait_for()
    assert page.get_by_role("button",name="Reserve payout").count()==0
    assert len(requests)==1
    context.close();browser.close()
print("Refund workspace synthetic browser: founder sends one scoped reconciliation command; held partner cannot request payout; no real provider or payment.")
