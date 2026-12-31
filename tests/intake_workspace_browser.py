"""Synthetic existing-workspace navigation, assignment and stale-access regression."""
import os
from playwright.sync_api import sync_playwright

BASE = os.environ.get("DR_BROWSER_TEST_BASE", "http://127.0.0.1:8000/")
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("DR_CHROMIUM_PATH"))
    context = browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    page = context.new_page()
    role = "founder"
    assigned = False
    requests = []
    deal_id = "gateway_12345678-1234-4234-8234-123456789abc"
    lead = {"id":deal_id,"name":"Synthetic lead","contact":"synthetic@example.invalid","serviceName":"Website inquiry","canonicalLead":{"reference":"DR-fixture","status":"new","kind":"project","version":1},"assignmentVersion":0,"partnerId":None,"assignmentAllowed":True,"assignmentRemovalAllowed":False,"assignmentLocked":False,"intakeDetails":{"message":"Private synthetic requirement","marketingConsent":False}}
    def route(r):
        global assigned
        if not r.request.url.startswith(BASE):
            r.abort()
        elif "/api/identity" in r.request.url:
            r.fulfill(status=503,json={"error":"IDENTITY_NOT_ENABLED"})
        elif "/api/business?view=overview" in r.request.url:
            r.fulfill(json={"role":role,"partnerId":"P1" if role=="partner" else None,"dealCount":0,"dealCounts":{"new":0,"qualified":0,"proposal":0,"won":0},"intakeCount":1 if role=="founder" or assigned else 0,"intakeCounts":{"new":1 if role=="founder" or assigned else 0,"qualified":0,"closed":0,"cancelled":0}})
        elif "/api/business?view=deals" in r.request.url:
            if role=="founder":
                r.fulfill(json={"items":[{**lead,"partnerId":"P1" if assigned else None,"assignmentVersion":1 if assigned else 0}],"nextCursor":None})
            elif assigned:
                r.fulfill(json={"items":[{"id":deal_id,"name":lead["name"],"contact":lead["contact"],"serviceName":lead["serviceName"],"canonicalLead":{"reference":"DR-fixture","status":"new","kind":"project"}}],"nextCursor":None})
            else:
                r.fulfill(json={"items":[],"nextCursor":None})
        elif "/api/business?view=clients" in r.request.url:
            r.fulfill(json={"items":[],"nextCursor":None})
        elif "/api/business?" in r.request.url and r.request.method=="POST":
            requests.append(r.request.post_data_json)
            assigned=True
            r.fulfill(json={"accepted":True})
        else:
            r.continue_()
    context.route("**/*",route)
    def mount():
        page.goto(BASE+"identity.html")
        page.get_by_role("heading",name="Account access unavailable").wait_for()
        page.evaluate("""async role=>{const {mountWorkspace}=await import('./js/secure-workspace.mjs');await mountWorkspace({auth:{currentUser:{getIdToken:async()=> 'fixture-token',email:'synthetic@example.invalid'}},requestIdentity:async()=>({}),role,exit:async()=>{}})}""",role)
    def navigate(title):
        page.get_by_role("button",name="Open navigation").click()
        page.get_by_role("navigation",name="Workspace navigation").get_by_role("button",name=title,exact=True).click()
    mount();navigate("Deal Management")
    page.get_by_text("Website lead · New").wait_for()
    page.get_by_text("No approved quote").wait_for()
    page.get_by_label("Partner ID (blank removes access)").fill("P1")
    page.get_by_label("Authorized assignment reason").fill("Authorized synthetic inquiry handling")
    page.get_by_label("I confirm that access is authorized for this inquiry and partner").check()
    page.get_by_role("button",name="Save authorized assignment").click()
    page.get_by_text("Assigned partner: P1").wait_for()
    assert len(requests)==1 and requests[0]["type"]=="assignCanonicalLead" and requests[0]["dealId"]==deal_id and requests[0]["partnerId"]=="P1"
    role="partner";mount();navigate("Pipeline")
    page.get_by_text("Synthetic lead").wait_for()
    assert page.get_by_role("button",name="Save authorized assignment").count()==0
    assert page.get_by_text("Private synthetic requirement").count()==0
    assigned=False
    navigate("Clients");page.get_by_role("heading",name="Clients",level=1,exact=True).wait_for()
    navigate("Pipeline");page.get_by_text("No records found.").wait_for()
    assert page.get_by_text("Synthetic lead").count()==0
    context.close();browser.close()
print("Synthetic existing workspace intake assignment, partner data minimization, and fresh server reauthorization passed.")
