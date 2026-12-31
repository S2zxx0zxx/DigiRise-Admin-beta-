"""Synthetic HTTPS fixture, actual production guest UI and HTTP handler; no external calls."""
import base64
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
import ssl
from playwright.sync_api import sync_playwright, expect
from pathlib import Path

root = Path(__file__).resolve().parent.parent
os.chdir(root)
raw = lambda n: base64.urlsafe_b64encode(bytes([n]) * 32).decode().rstrip('=')
with tempfile.TemporaryDirectory() as tmp:
    key, cert = str(Path(tmp)/"key.pem"), str(Path(tmp)/"cert.pem")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-keyout", key, "-out", cert], check=True, capture_output=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"https://127.0.0.1:{port}"
    server = subprocess.Popen(["node", "tests/guest-browser-fixture.mjs", key, cert, str(port)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(origin+"/guest.html", context=ssl._create_unverified_context(), timeout=.3).close()
                break
            except Exception:
                if server.poll() is not None:
                    raise RuntimeError("Fixture server failed")
                time.sleep(.05)
        else:
            raise RuntimeError("Fixture server not ready")
        with sync_playwright() as p:
            executable=os.environ.get("DR_BROWSER_EXECUTABLE")
            browser=p.chromium.launch(executable_path=executable, args=["--no-sandbox"])
            external=[];errors=[]
            for n,width in [(1,390),(2,1440)]:
                ctx=browser.new_context(ignore_https_errors=True, viewport={"width":width,"height":840}, accept_downloads=True)
                ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(origin+"/") else (external.append(r.request.url),r.abort()))
                page=ctx.new_page()
                page.on("pageerror",lambda error:errors.append(str(error)))
                page.goto(origin+"/guest.html#"+raw(n))
                expect(page.locator("#guest-status")).to_have_text("Secure project access confirmed.")
                assert page.url==origin+"/guest.html"
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                expect(page.locator("#order-reference")).to_have_text("order_TEST"+str(n))
                expect(page.locator("#milestones")).to_contain_text("Approved scope "+str(n))
                expect(page.locator("#documents")).to_contain_text("Approved invoice "+str(n))
                assert page.evaluate("localStorage.length === 0 && sessionStorage.length === 0")
                assert page.evaluate("document.cookie")=="" # HttpOnly
                cookie=next(c for c in ctx.cookies() if c["name"]=="__Host-digirise_guest")
                assert cookie["secure"] and cookie["httpOnly"] and cookie["sameSite"]=="Strict"
                assert ctx.request.get(origin+"/api/guest?action=document&documentId=doc"+str(3-n)).status==404
                assert ctx.request.get(origin+"/api/guest?action=status&projectId=wrong").status==400
                with page.expect_download() as downloaded:
                    page.get_by_role("link",name="Approved invoice "+str(n)).click()
                downloaded.value.save_as(str(Path(tmp)/f"invoice-{n}.pdf"))
                assert (Path(tmp)/f"invoice-{n}.pdf").read_bytes().startswith(b"%PDF-")
                page.reload()
                expect(page.locator("#guest-status")).to_have_text("Secure project access confirmed.")
                page.get_by_role("button",name="Sign out").click()
                expect(page.locator("#guest-status")).to_contain_text("Signed out.")
                assert ctx.request.get(origin+"/api/guest?action=status").status==401
                replay=browser.new_context(ignore_https_errors=True)
                other=replay.new_page()
                other.goto(origin+"/guest.html#"+raw(n))
                expect(other.locator("#guest-status")).to_contain_text("invalid, expired or revoked")
                replay.close();ctx.close()
                print(f"{width}px: scoped guest view, safe download, reload, logout, link replay denial PASS")
            browser.close()
            assert not external, "Unexpected external requests"
            assert not errors, errors
            print("Guest browser fixture: 2/2 cohorts; zero external requests; zero page errors")
    finally:
        server.terminate()
        server.wait(timeout=5)
