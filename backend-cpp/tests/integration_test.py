#!/usr/bin/env python3
"""Integration tests for the C++ mess-manager backend (stdlib only).

Usage:
    python3 integration_test.py <base_url> [--unconfigured-base <base_url>]

<base_url> should point at a server started with an empty store
(TEST=true, fresh DATA_PATH) and FIREBASE_PROJECT_ID set to any value
(so a garbage Firebase token must yield 401, not 503).
--unconfigured-base points at a second instance started WITHOUT
FIREBASE_PROJECT_ID (Firebase endpoint must yield 503 there).

Exits 0 when every check passes, 1 otherwise.
"""

import json
import sys
import urllib.error
import urllib.request
import uuid
from datetime import date

PASSED = []
FAILED = []


def check(name, condition, detail=""):
    if condition:
        PASSED.append(name)
        print(f"PASS {name}")
    else:
        FAILED.append(name)
        print(f"FAIL {name} {detail}")


def req(base, method, path, body=None, token=None, headers=None):
    url = base.rstrip("/") + path
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method)
    r.add_header("Content-Type", "application/json")
    if token:
        r.add_header("Authorization", f"Bearer {token}")
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else None), resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, e.headers


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    base = sys.argv[1]
    unconfigured = None
    if "--unconfigured-base" in sys.argv:
        unconfigured = sys.argv[sys.argv.index("--unconfigured-base") + 1]

    suffix = uuid.uuid4().hex[:8]
    email = f"admin-{suffix}@example.com"
    month = date.today().strftime("%Y-%m")
    today = f"{month}-10"

    # Health
    status, health, _ = req(base, "GET", "/api/health")
    check("health 200 ok", status == 200 and health.get("status") == "ok", f"{status} {health}")
    check("health shape", all(k in health for k in
          ("service", "framework", "version", "database", "uptime_seconds")), str(health))
    status, _, _ = req(base, "HEAD", "/api/health")
    check("health HEAD 200 (uptime monitors)", status == 200, str(status))

    # Register admin (register-admin alias)
    status, admin, _ = req(base, "POST", "/api/auth/register-admin", {
        "email": email, "password": "password123", "name": "Tanvir",
        "messName": "Shapla Mess", "currency": "BDT (৳)"})
    check("register-admin 200", status == 200, f"{status} {admin}")
    token = admin.get("token", "")
    invite = admin.get("inviteCode", "")
    admin_member = admin.get("memberId")
    check("register returns token+invite", bool(token) and len(invite) == 6
          and invite.isdigit(), str(admin))
    check("register role admin", admin.get("role") == "admin", str(admin))

    # Duplicate register rejected
    status, dup, _ = req(base, "POST", "/api/auth/register", {
        "email": email, "password": "password123", "name": "Tanvir", "messName": "Other Mess"})
    check("duplicate register 400", status == 400
          and "already exists" in dup.get("error", ""), f"{status} {dup}")

    # Login wrong / right
    status, wrong, _ = req(base, "POST", "/api/auth/login",
                           {"email": email, "password": "wrong-password"})
    check("login wrong password 401", status == 401
          and wrong.get("error") == "Invalid email or password", f"{status} {wrong}")
    status, login, _ = req(base, "POST", "/api/auth/login",
                           {"email": email, "password": "password123"})
    check("login right password 200", status == 200 and bool(login.get("token")),
          f"{status} {login}")
    token = login.get("token", token)

    # Me
    status, me, _ = req(base, "GET", "/api/auth/me", token=token)
    check("me returns admin identity", status == 200 and me.get("email") == email
          and me.get("role") == "admin" and me.get("member_id") == admin_member,
          f"{status} {me}")
    status, _, _ = req(base, "GET", "/api/auth/me")
    check("me without token 401", status == 401, str(status))

    # Workspace fetch + settings update
    status, ws, _ = req(base, "GET", f"/api/workspace?month={month}", token=token)
    check("workspace fetch", status == 200 and ws["mess"]["name"] == "Shapla Mess"
          and ws["isAdmin"] is True and len(ws["members"]) == 1, f"{status}")
    status, _, _ = req(base, "PUT", "/api/settings",
                       {"name": "Shapla Mess Updated", "address": "Dhaka"}, token=token)
    check("settings update 200", status == 200, str(status))
    status, ws, _ = req(base, "GET", f"/api/workspace?month={month}", token=token)
    check("workspace reflects settings", ws["mess"]["name"] == "Shapla Mess Updated"
          and ws["mess"]["address"] == "Dhaka", str(ws["mess"]))

    # Member add (admin) + list
    status, added, _ = req(base, "POST", "/api/members",
                           {"name": "Sakib", "phone": "01700000001", "room": "202"}, token=token)
    check("member add 200", status == 200 and bool(added.get("id")), f"{status} {added}")
    sakib = added.get("id")
    status, members, _ = req(base, "GET", "/api/members", token=token)
    check("members list has 2", status == 200 and len(members) == 2, str(members))

    # Meals: admin 3, Sakib 2 -> total 5
    status, meals_resp, _ = req(base, "POST", "/api/meals/daily", [
        {"member_id": admin_member, "date": today, "breakfast": 1, "lunch": 1, "dinner": 1},
        {"member_id": sakib, "date": today, "breakfast": 0, "lunch": 1, "dinner": 1},
    ], token=token)
    check("meals daily upsert count 2", status == 200 and meals_resp.get("count") == 2,
          f"{status} {meals_resp}")
    status, meals, _ = req(base, "GET", f"/api/meals?month={month}", token=token)
    check("meals list 2 rows", status == 200 and len(meals) == 2, str(meals))

    # Expenses: single meal expense 1000, bulk household 200 + meal 0-invalid guard,
    # then bulk of two household rows would change math, so bulk = household 120 + 80.
    status, exp, _ = req(base, "POST", "/api/expenses", {
        "date": today, "type": "meal", "category": "Rice", "amount": 1000,
        "description": "Bazar"}, token=token)
    check("expense add 200", status == 200 and bool(exp.get("id")), f"{status} {exp}")
    status, bulk, _ = req(base, "POST", "/api/expenses/bulk", {"items": [
        {"date": today, "type": "household", "category": "Wi-Fi", "amount": 120},
        {"date": today, "type": "household", "category": "Gas", "amount": 80},
    ]}, token=token)
    check("expenses bulk count 2", status == 200 and bulk.get("count") == 2
          and len(bulk.get("ids", [])) == 2, f"{status} {bulk}")
    status, expenses, _ = req(base, "GET", f"/api/expenses?month={month}", token=token)
    check("expenses list 3 rows", status == 200 and len(expenses) == 3, str(expenses))

    # Payments: single Sakib 1000, bulk admin 500 + Sakib 0-invalid avoided -> admin 500 only bulk of 1? use 2 rows: admin 300+200
    status, pay, _ = req(base, "POST", "/api/payments", {
        "date": today, "member_id": sakib, "amount": 1000}, token=token)
    check("payment add 200", status == 200 and bool(pay.get("id")), f"{status} {pay}")
    status, pay_bulk, _ = req(base, "POST", "/api/payments/bulk", {"items": [
        {"date": today, "member_id": admin_member, "amount": 300},
        {"date": today, "member_id": admin_member, "amount": 200},
    ]}, token=token)
    check("payments bulk count 2", status == 200 and pay_bulk.get("count") == 2,
          f"{status} {pay_bulk}")
    status, payments, _ = req(base, "GET", f"/api/payments?month={month}", token=token)
    check("payments list 3 rows", status == 200 and len(payments) == 3, str(payments))

    # Accounting, hand-computed:
    # food=1000, household=200, total_meals=5, deposits=1500, active=2
    # meal rate=200; shared per active=100
    # Sakib: 2 meals -> mealCost 400, due 500, deposits 1000, balance +500
    # Admin: 3 meals -> mealCost 600, due 700, deposits 500, balance -200
    status, summary, _ = req(base, "GET", f"/api/accounting/summary?month={month}", token=token)
    check("accounting summary values", status == 200 and summary == {
        "food": 1000, "household": 200, "total_meals": 5,
        "deposits": 1500, "active_members": 2}, f"{status} {summary}")
    status, ledger, _ = req(base, "GET", f"/api/accounting/ledger?month={month}", token=token)
    by_id = {row["id"]: row for row in ledger} if isinstance(ledger, list) else {}
    s = by_id.get(sakib, {})
    a = by_id.get(admin_member, {})
    check("ledger Sakib row", s.get("meals") == 2 and s.get("deposits") == 1000
          and s.get("shared") == 100 and s.get("mealCost") == 400
          and s.get("due") == 500 and s.get("balance") == 500, str(s))
    check("ledger admin row", a.get("meals") == 3 and a.get("deposits") == 500
          and a.get("shared") == 100 and a.get("mealCost") == 600
          and a.get("due") == 700 and a.get("balance") == -200, str(a))
    status, stmt, _ = req(base, "GET",
                          f"/api/accounting/statement/{sakib}?month={month}", token=token)
    check("statement Sakib", status == 200 and stmt.get("balance") == 500
          and stmt.get("meal_rate") == 200 and stmt.get("month") == month, f"{status} {stmt}")

    # Notifications: admin sends, list contains it; delete works
    status, notif, _ = req(base, "POST", "/api/notifications", {
        "title": "Notice", "message": "Bazar tomorrow", "type": "notice"}, token=token)
    check("notification send 200", status == 200 and bool(notif.get("id")), f"{status} {notif}")
    status, notifs, _ = req(base, "GET", "/api/notifications", token=token)
    check("notifications list contains sent", status == 200
          and any(n["id"] == notif.get("id") for n in notifs), str(notifs))

    # Invite code: fetch + regenerate; old code preview 404 (if changed), new works
    status, invite_resp, _ = req(base, "GET", "/api/settings/invite-code", token=token)
    check("invite-code fetch", status == 200 and invite_resp.get("code") == invite,
          f"{status} {invite_resp}")
    status, regen, _ = req(base, "POST", "/api/settings/regenerate-code", {}, token=token)
    new_code = regen.get("code", "")
    check("invite regenerate", status == 200 and len(new_code) == 6 and new_code.isdigit(),
          f"{status} {regen}")
    if new_code != invite:
        status, _, _ = req(base, "GET", f"/api/workspace/preview/{invite}")
        check("old invite code rejected 404", status == 404, str(status))
    status, preview, _ = req(base, "GET", f"/api/workspace/preview/{new_code}")
    check("new invite preview 200 no phones", status == 200
          and preview.get("name") == "Shapla Mess Updated"
          and all("phone" not in m for m in preview.get("members", [])), f"{status} {preview}")

    # Workspace by code
    status, ws_code, _ = req(base, "POST", "/api/workspace/by-code",
                             {"code": new_code, "month": month})
    check("workspace by-code", status == 200
          and ws_code["summary"]["food"] == 1000, f"{status}")

    # Guest session (no member): read-only enforcement
    status, guest, _ = req(base, "POST", "/api/auth/guest-session", {"code": new_code})
    check("guest session created", status == 200 and guest.get("role") == "guest"
          and bool(guest.get("token")), f"{status} {guest}")
    guest_token = guest.get("token", "")
    status, gws, _ = req(base, "GET", f"/api/workspace?month={month}", token=guest_token)
    check("guest can read workspace", status == 200 and gws.get("isAdmin") is False, str(status))
    status, _, _ = req(base, "POST", "/api/members", {"name": "Nope"}, token=guest_token)
    check("guest cannot add member 403", status == 403, str(status))
    status, _, _ = req(base, "POST", "/api/expenses",
                       {"date": today, "type": "meal", "category": "Rice", "amount": 10},
                       token=guest_token)
    check("guest cannot add expense 403", status == 403, str(status))
    status, _, _ = req(base, "PUT", "/api/settings", {"name": "Hacked"}, token=guest_token)
    check("guest cannot change settings 403", status == 403, str(status))
    status, _, _ = req(base, "POST", "/api/notifications",
                       {"title": "Hi", "message": "hello"}, token=guest_token)
    check("guest cannot send notification 403", status == 403, str(status))

    # Member session via invite (joins as new member, admin approves)
    status, join, _ = req(base, "POST", "/api/auth/guest-session", {
        "code": new_code, "name": "Rahim", "phone": "01700000002", "room": "203"})
    check("member join via invite", status == 200 and join.get("role") == "member"
          and bool(join.get("member_id")), f"{status} {join}")
    member_token = join.get("token", "")
    rahim = join.get("member_id")
    # Member-role rejected from admin-only actions
    status, _, _ = req(base, "POST", "/api/members", {"name": "Nope"}, token=member_token)
    check("member cannot add member 403", status == 403, str(status))
    status, _, _ = req(base, "PUT", f"/api/members/{rahim}/status",
                       {"status": "active"}, token=member_token)
    check("member cannot verify self 403", status == 403, str(status))
    status, _, _ = req(base, "POST", "/api/meals/daily", [
        {"member_id": rahim, "date": today, "breakfast": 1, "lunch": 1, "dinner": 1}],
        token=member_token)
    check("member cannot set meals 403", status == 403, str(status))
    status, _, _ = req(base, "POST", "/api/settings/regenerate-code", {}, token=member_token)
    check("member cannot regenerate code 403", status == 403, str(status))
    # Member can message admin; admin approves member
    status, msg, _ = req(base, "POST", "/api/notifications", {
        "title": "Meal note", "message": "No dinner tonight", "type": "info"},
        token=member_token)
    check("member can message admin", status == 200, f"{status} {msg}")
    status, _, _ = req(base, "PUT", f"/api/members/{rahim}/status",
                       {"status": "active"}, token=token)
    check("admin approves member", status == 200, str(status))

    # Firebase: garbage token -> 401 (project configured), status endpoint shape
    status, fb_status, _ = req(base, "GET", "/api/auth/google/status")
    check("google status shape", status == 200 and isinstance(fb_status.get("configured"), bool),
          f"{status} {fb_status}")
    status, fb, _ = req(base, "POST", "/api/auth/google/firebase",
                        {"idToken": "garbage.token.value"})
    check("firebase garbage token 401", status == 401 and bool(fb.get("error")),
          f"{status} {fb}")
    # Legacy Google OAuth endpoints -> 410
    status, legacy, _ = req(base, "POST", "/api/auth/google/exchange", {"code": "x"})
    check("legacy google exchange 410", status == 410, f"{status} {legacy}")

    # CORS preflight from allowed origin (server run with this origin allowed,
    # or localhost which is always allowed like the TS backend)
    status, _, headers = req(base, "OPTIONS", "/api/workspace", headers={
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "GET"})
    check("CORS preflight 204 + allow-origin", status == 204
          and headers.get("Access-Control-Allow-Origin") == "http://localhost:5173",
          f"{status} {headers.get('Access-Control-Allow-Origin')}")

    # Unknown route + logout revokes token
    status, not_found, _ = req(base, "GET", "/api/nope", token=token)
    check("unknown route 404 message", status == 404
          and not_found.get("error") == "Route not found: GET /api/nope",
          f"{status} {not_found}")
    status, out, _ = req(base, "POST", "/api/auth/logout", {}, token=token)
    check("logout 200", status == 200 and out.get("success") is True, f"{status} {out}")
    status, _, _ = req(base, "GET", "/api/auth/me", token=token)
    check("token revoked after logout 401", status == 401, str(status))

    # Firebase unconfigured instance -> 503
    if unconfigured:
        status, fb2, _ = req(unconfigured, "POST", "/api/auth/google/firebase",
                             {"idToken": "garbage.token.value"})
        check("firebase unconfigured 503", status == 503 and bool(fb2.get("error")),
              f"{status} {fb2}")
        status, st2, _ = req(unconfigured, "GET", "/api/auth/google/status")
        check("google status unconfigured false",
              status == 200 and st2.get("configured") is False, f"{status} {st2}")
    else:
        print("SKIP firebase unconfigured checks (no --unconfigured-base given)")

    print(f"\n{len(PASSED)} passed, {len(FAILED)} failed")
    if FAILED:
        print("Failures:", ", ".join(FAILED))
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
