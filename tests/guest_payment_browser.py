"""Actual guest-payment UI + HTTPS handler; official SDK URL intercepted with
synthetic test-only widget. No external provider network or real payment."""
import base64, hashlib, hmac, os, socket, ssl, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parent.parent
os.chdir(root)
raw=lambda n:base64.urlsafe_b64encode(bytes([n])*32).decode().rstrip("=")
sdk_url="https://checkout.razorpay.com/v1/checkout.js"
# This fixture script is intercepted only in the test harness. Never published.
fake_sdk="""window.Razorpay = class { constructor(options){this.options=options;window.fixtureCheckout=this;this.events={}} on(name,fn){this.events[name]=fn} open(){this.opened=true} };"""
with tempfile.TemporaryDirectory() as d:
    key,cert=str(Path(d)/"key.pem"),str(Path(d)/"cert.pem")
    subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=127.0.0.1","-keyout",key,"-out",cert],check=True,capture_output=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    origin=f"https://127.0.0.1:{port}"
    server=subprocess.Popen(["node","tests/guest-payment-fixture.mjs",key,cert,str(port)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        for _ in range(100):
            try:urllib.request.urlopen(origin+"/guest-payment.html",context=ssl._create_unverified_context(),timeout=.3).close();break
            except Exception:
                if server.poll() is not None:raise RuntimeError("Fixture server failed")
                time.sleep(.05)
        else:raise RuntimeError("Fixture server not ready")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ.get("DR_BROWSER_EXECUTABLE"),args=["--no-sandbox"])
            for n,width in [(1,390),(2,1440)]:
                ctx=browser.new_context(ignore_https_errors=True,viewport={"width":width,"height":840})
                sdk_calls=[];external=[];errors=[]
                def route(r):
                    if r.request.url==sdk_url:
                        sdk_calls.append(r.request.url);r.fulfill(status=200,content_type="text/javascript",body=fake_sdk)
                    elif r.request.url.startswith(origin+"/"):r.continue_()
                    else:external.append(r.request.url);r.abort()
                ctx.route("**/*",route)
                page=ctx.new_page();page.on("pageerror",lambda e:errors.append(str(e)))
                page.goto(origin+"/guest-payment.html#"+raw(n))
                expect(page.locator("#payment-status")).to_contain_text("Approved test order is ready")
                assert page.url==origin+"/guest-payment.html" and not sdk_calls
                expect(page.locator("#payment-reference")).to_have_text("order_TEST"+str(n))
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                assert page.evaluate("localStorage.length===0 && sessionStorage.length===0 && document.cookie===''")
                payment_cookie=next(c for c in ctx.cookies() if c["name"]=="__Host-digirise_payment")
                assert payment_cookie["secure"] and payment_cookie["httpOnly"] and payment_cookie["sameSite"]=="Strict"
                page.get_by_role("button",name="Open Razorpay test checkout").click()
                for _ in range(150):
                    if page.evaluate("() => window.fixtureCheckout?.opened===true"): break
                    time.sleep(.1)
                else: raise AssertionError("Expected synthetic hosted widget to open")
                assert len(sdk_calls)==1 and page.evaluate("fixtureCheckout.options.key==='rzp_test_fixture' && !('prefill' in fixtureCheckout.options) && !('callback_url' in fixtureCheckout.options)")
                assert page.evaluate("fixtureCheckout.options.order_id")==f"order_TEST{n}"
                assert page.evaluate("fixtureCheckout.options.amount")==n*10000
                sig=hmac.new(b"fixture_checkout_signing_only",f"order_TEST{n}|pay_TEST{n}".encode(),hashlib.sha256).hexdigest()
                if n==2:
                    page.evaluate("fixtureCheckout.events['payment.failed']({})")
                    expect(page.locator("#payment-status")).to_contain_text("attempt failed")
                    page.evaluate("fixtureCheckout.options.modal.ondismiss()")
                    expect(page.locator("#payment-status")).to_contain_text("No payment is confirmed yet")
                else:
                    page.evaluate("(x)=>fixtureCheckout.options.handler(x)",{"razorpay_order_id":f"order_TEST{n}","razorpay_payment_id":f"pay_TEST{n}","razorpay_signature":sig})
                    expect(page.locator("#payment-status")).to_contain_text("Awaiting independent provider confirmation")
                assert not page.locator("#open-checkout").is_visible()
                assert ctx.request.post(origin+f"/__fixture/capture?n={n}").status==204
                page.get_by_role("button",name="Check payment status").click()
                expect(page.locator("#payment-status")).to_contain_text("Test payment confirmed by independently verified provider evidence")
                page.get_by_role("button",name="Sign out").click()
                expect(page.locator("#payment-status")).to_have_text("Signed out of test checkout.")
                assert ctx.request.get(origin+"/api/guest-payment?action=status").status==401
                replay=browser.new_context(ignore_https_errors=True)
                rp=replay.new_page();rp.goto(origin+"/guest-payment.html#"+raw(n))
                expect(rp.locator("#payment-status")).to_contain_text("invalid, expired or revoked")
                replay.close();ctx.close()
                assert not external and not errors,(external,errors)
                print(f"{width}px test checkout UI fixture: scoped amount, lazy official SDK stub, callback/failure not success, verified capture, sign-out, replay denial PASS")
            browser.close()
    finally:
        server.terminate();server.wait(timeout=5)
