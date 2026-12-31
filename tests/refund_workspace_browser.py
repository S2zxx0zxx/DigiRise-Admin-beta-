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
    project = {"projectId":"project_fixture","orderReference":"order_FIXTURE","status":"not_onboarded"}
    guest_requests = []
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
        elif r.request.url.split("?")[0]==BASE+"api/guest":
            command=r.request.post_data_json
            guest_requests.append(command)
            if role!="founder":
                r.fulfill(status=403,json={"error":"ROLE_FORBIDDEN"})
            elif command["action"]=="review":
                r.fulfill(json=project)
            elif command["action"]=="onboard":
                assert command["orderId"]=="order_FIXTURE"
                project.update(status="confirmed",revision=0,accessRevoked=False,milestones=[{"id":"M1","label":"Reviewed scope","status":"pending"}])
                r.fulfill(json={"status":"project_confirmed","projectId":"project_fixture"})
            elif command["action"]=="milestone":
                assert command["expectedRevision"]==project["revision"]
                project["revision"]+=1
                project["status"]="in_progress"
                project["milestones"][0]["status"]=command["status"]
                r.fulfill(json=project)
            elif command["action"]=="projectStatus":
                assert command["expectedRevision"]==2 and command["status"]=="delivered"
                project.update(status="delivered",revision=3)
                r.fulfill(json=project)
            elif command["action"]=="issue":
                r.fulfill(status=201,json={"status":"link_created","path":"/guest.html#fixture","expiresInSeconds":900})
            elif command["action"]=="revoke":
                project["accessRevoked"]=True
                r.fulfill(json={"status":"revoked"})
            else:
                r.fulfill(status=400,json={"error":"INVALID_GUEST_ACTION"})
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
    old_project_form=page.get_by_label("Verified provider order reference").element_handle()
    page.get_by_role("button",name="Reconcile verified refunds").click()
    page.wait_for_function("(element)=>!element.isConnected",arg=old_project_form)
    page.get_by_text("Review required / no verified credit",exact=True).wait_for()
    assert len(requests)==1
    assert requests[0]["type"]=="reconcileRefunds" and requests[0]["partnerId"]=="P1" and requests[0]["evidenceId"]=="pay_R1"
    page.get_by_label("Verified provider order reference").fill("order_FIXTURE")
    page.get_by_role("button",name="Review customer project").click()
    page.get_by_role("button",name="Create verified customer project").click()
    page.get_by_role("button",name="Start",exact=True).click()
    page.get_by_role("button",name="Complete",exact=True).click()
    page.get_by_role("button",name="Set Delivered",exact=True).click()
    page.get_by_text("Status: Delivered",exact=True).wait_for()
    page.get_by_role("button",name="Create one-time guest link").click()
    from playwright.sync_api import expect
    expect(page.get_by_label("One-time private guest link")).to_have_value(BASE.rstrip("/")+"/guest.html#fixture")
    page.once("dialog",lambda dialog:dialog.accept())
    page.get_by_role("button",name="Revoke guest access").click()
    page.get_by_text("Guest access revoked. Progress changes require authorized review.",exact=True).wait_for()
    assert [x["action"] for x in guest_requests if x["action"]!="review"]==["onboard","milestone","milestone","projectStatus","issue","revoke"]
    assert page.get_by_role("button",name="Create one-time guest link").count()==0
    role="partner";mount()
    page.get_by_text("Paid-out recovery shortfall").wait_for()
    page.get_by_text("Payment reversal review pending.",exact=False).wait_for()
    page.get_by_role("button",name="Open navigation").click()
    page.get_by_role("navigation",name="Workspace navigation").get_by_role("button",name="Payouts",exact=True).click()
    page.get_by_text("New payout requests are unavailable pending commission reconciliation.",exact=True).wait_for()
    assert page.get_by_role("button",name="Reserve payout").count()==0
    assert len(requests)==1
    assert page.get_by_role("button",name="Review customer project").count()==0
    context.close();browser.close()
print("Refund workspace synthetic browser: founder sends one scoped reconciliation command; held partner cannot request payout; no real provider or payment.")
