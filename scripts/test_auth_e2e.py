#!/usr/bin/env python3
"""
Comprehensive E2E Smoke Test for Fiscal SaaS:
- User Management & Authentication (Argon2id, Password Policy, OTP Email Verification, Admin Seeding)
- Reverse Proxy Verification (Isolation of core-api, routing through Next.js /api)
- Subdomain Routing & Landing Page checks
"""
import os
import sys
import time
import httpx
import pg8000.native

BASE_WEB = "http://localhost:3000"
DIRECT_API = "http://localhost:8080"

def get_db():
    conn = pg8000.native.Connection(
        user="aandra05",
        password=os.environ["PGPASSWORD"],
        host="localhost",
        port=5432,
        database="seniat_banco"
    )
    conn.run("SET search_path TO bancaria, public")
    return conn

def log(msg, status="INFO"):
    print(f"[{status}] {msg}")

def test_network_isolation():
    log("Verifying core-api network isolation (direct port 8080 should NOT be reachable)...")
    try:
        r = httpx.get(f"{DIRECT_API}/v1/healthz", timeout=2.0)
        log(f"WARNING: Direct port 8080 is accessible! Status: {r.status_code}", "FAIL")
        return False
    except (httpx.ConnectError, httpx.TimeoutException):
        log("SUCCESS: Port 8080 is isolated and unreachable directly from outside Docker network.", "PASS")
        return True
    except Exception as e:
        log(f"SUCCESS: Direct connection failed as expected ({type(e).__name__}).", "PASS")
        return True

def test_reverse_proxy():
    log("Verifying Next.js reverse proxy (/api/healthz -> core-api:8080/v1/healthz)...")
    for attempt in range(10):
        try:
            r = httpx.get(f"{BASE_WEB}/api/healthz", timeout=20.0)
            if r.status_code == 200:
                data = r.json()
                if data.get("status") == "ok":
                    log("SUCCESS: Reverse proxy is routing /api/healthz correctly.", "PASS")
                    return True
        except Exception as e:
            time.sleep(2)
    log("FAIL: Next.js reverse proxy did not respond with 200 OK.", "FAIL")
    return False

def test_superadmin_login():
    log("Verifying seeded Superadmin login (andradeandradeje@gmail.com)...")
    payload = {
        "email": "andradeandradeje@gmail.com",
        "password": os.environ["ADMIN_PASSWORD"]
    }
    r = httpx.post(f"{BASE_WEB}/api/auth/login", json=payload, timeout=20.0)
    if r.status_code != 200:
        log(f"FAIL: Superadmin login failed with status {r.status_code}: {r.text}", "FAIL")
        return False
    
    data = r.json()
    token = data.get("token")
    user = data.get("user", {})
    if token and user.get("role") == "admin" and user.get("is_active") is True:
        log(f"SUCCESS: Superadmin logged in successfully! Role: {user.get('role')}, Name: {user.get('full_name')}", "PASS")
        return True
    else:
        log(f"FAIL: Unexpected user data or token: {data}", "FAIL")
        return False

def test_password_policy():
    log("Verifying strict password policy rejection on registration...")
    weak_passwords = [
        ("short1!", "Password too short"),
        ("nouppercase123!", "Missing uppercase letter"),
        ("NOLOWERCASE123!", "Missing lowercase letter"),
        ("NoSpecialChar123", "Missing special character"),
        ("NoDigitsHere!!", "Missing numeric digit"),
    ]
    for pwd, reason in weak_passwords:
        payload = {
            "email": "weaktest@example.com",
            "password": pwd,
            "full_name": "Weak Test"
        }
        r = httpx.post(f"{BASE_WEB}/api/auth/register", json=payload, timeout=20.0)
        if r.status_code != 400:
            log(f"FAIL: Weak password '{pwd}' ({reason}) was not rejected! Status: {r.status_code}", "FAIL")
            return False
    log("SUCCESS: All weak password formats were correctly rejected with HTTP 400.", "PASS")
    return True

def test_consumer_registration_and_verification():
    test_email = f"consumer_{int(time.time())}@example.com"
    test_password = "SecureConsumerPass123!"
    log(f"Testing Consumer Registration flow for: {test_email}...")
    
    # 1. Register
    reg_payload = {
        "email": test_email,
        "password": test_password,
        "full_name": "Carlos Gomez"
    }
    r = httpx.post(f"{BASE_WEB}/api/auth/register", json=reg_payload, timeout=20.0)
    if r.status_code != 201:
        log(f"FAIL: Registration failed with status {r.status_code}: {r.text}", "FAIL")
        return False
    log("SUCCESS: Consumer registered (inactive status).", "PASS")
    
    # 2. Try login before verification -> should fail with 403 unverified
    login_payload = {
        "email": test_email,
        "password": test_password
    }
    r_unver = httpx.post(f"{BASE_WEB}/api/auth/login", json=login_payload, timeout=20.0)
    if r_unver.status_code != 403:
        log(f"FAIL: Inactive user was allowed to login or didn't get 403! Status: {r_unver.status_code}", "FAIL")
        return False
    log("SUCCESS: Inactive user login blocked with HTTP 403 (unverified_email).", "PASS")
    
    # 3. Retrieve OTP code from database
    log("Fetching OTP verification code from PostgreSQL...")
    conn = get_db()
    rows = conn.run("""
        SELECT ev.code 
        FROM bancaria.email_verifications ev
        JOIN bancaria.users u ON u.id = ev.user_id
        WHERE u.email = :email AND ev.consumed_at IS NULL
        ORDER BY ev.created_at DESC LIMIT 1;
    """, email=test_email)
    if not rows:
        log(f"FAIL: Could not find verification code in database for {test_email}!", "FAIL")
        conn.close()
        return False
    otp_code = rows[0][0]
    log(f"Retrieved OTP code from DB: {otp_code}")
    conn.close()
    
    # 4. Verify email
    ver_payload = {
        "email": test_email,
        "code": otp_code
    }
    r_ver = httpx.post(f"{BASE_WEB}/api/auth/verify-email", json=ver_payload, timeout=20.0)
    if r_ver.status_code != 200:
        log(f"FAIL: Email verification failed with status {r_ver.status_code}: {r_ver.text}", "FAIL")
        return False
    ver_data = r_ver.json()
    token = ver_data.get("token")
    if not token or ver_data.get("user", {}).get("is_active") is not True:
        log(f"FAIL: Invalid response data from verification: {ver_data}", "FAIL")
        return False
    log("SUCCESS: Email verified successfully with OTP code! User activated.", "PASS")
    
    # 5. Login now should succeed
    r_logged = httpx.post(f"{BASE_WEB}/api/auth/login", json=login_payload, timeout=20.0)
    if r_logged.status_code != 200:
        log(f"FAIL: Login after verification failed with status {r_logged.status_code}: {r_logged.text}", "FAIL")
        return False
    log("SUCCESS: Active consumer logged in successfully with valid JWT.", "PASS")
    return True

def test_routing_and_landing():
    log("Verifying Subdomain & Landing page routing...")
    # 1. Fetch /landing directly
    r_land = httpx.get(f"{BASE_WEB}/landing", timeout=20.0)
    if r_land.status_code != 200 or "SENIAT" not in r_land.text:
        log(f"FAIL: Landing page failed to render. Status: {r_land.status_code}", "FAIL")
        return False
    log("SUCCESS: /landing renders public landing page.", "PASS")
    
    # 2. Host header calculadordeimpuestosseniat.com at root /
    headers = {"Host": "calculadordeimpuestosseniat.com"}
    r_apex = httpx.get(f"{BASE_WEB}/", headers=headers, timeout=20.0)
    if r_apex.status_code != 200 or "SENIAT" not in r_apex.text:
        log(f"FAIL: Apex domain routing to landing failed. Status: {r_apex.status_code}", "FAIL")
        return False
    log("SUCCESS: Apex domain (calculadordeimpuestosseniat.com) rewrites to Landing Page.", "PASS")
    
    # 3. Host header sistema.calculadordeimpuestosseniat.com
    headers_sub = {"Host": "sistema.calculadordeimpuestosseniat.com"}
    r_sub = httpx.get(f"{BASE_WEB}/", headers=headers_sub, timeout=20.0)
    if r_sub.status_code != 200:
        log(f"FAIL: Subdomain routing failed. Status: {r_sub.status_code}", "FAIL")
        return False
    log("SUCCESS: Subdomain (sistema.calculadordeimpuestosseniat.com) serves main app dashboard.", "PASS")
    return True

def main():
    log("Starting E2E Verification Suite for Fiscal SaaS Authentication & Reverse Proxy...")
    results = [
        ("Network Isolation", test_network_isolation()),
        ("Next.js Reverse Proxy", test_reverse_proxy()),
        ("Superadmin Seeding & Login", test_superadmin_login()),
        ("Password Policy Enforcement", test_password_policy()),
        ("Consumer Register & OTP Flow", test_consumer_registration_and_verification()),
        ("Subdomain & Landing Page", test_routing_and_landing()),
    ]
    
    print("\n" + "="*60)
    print("           E2E VERIFICATION SUITE RESULTS")
    print("="*60)
    all_passed = True
    for name, passed in results:
        status_str = "PASS [OK]" if passed else "FAIL [X]"
        print(f" {name:<35} : {status_str}")
        if not passed:
            all_passed = False
    print("="*60)
    
    if all_passed:
        print("\n ALL E2E VERIFICATION TESTS PASSED SUCCESSFULLY! ")
        sys.exit(0)
    else:
        print("\n SOME TESTS FAILED. PLEASE REVIEW LOGS. ")
        sys.exit(1)

if __name__ == "__main__":
    main()

