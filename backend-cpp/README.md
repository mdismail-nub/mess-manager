# Shared Table Ledger — C++ Backend

C++17 replacement for the TypeScript API (`src/server/api-router.ts`), with
the same `/api` paths, methods, JSON shapes, status codes and error
messages. Built on cpp-httplib + nlohmann/json (CMake FetchContent, pinned),
OpenSSL, and libpq.

## Storage

- `DATABASE_URL` set → PostgreSQL via libpq (parameterized queries only;
  schema created with `CREATE TABLE IF NOT EXISTS`, identical to `db.ts`).
  If Postgres is unreachable at startup it falls back to the JSON store,
  like the TypeScript backend.
- `DATABASE_URL` unset → JSON file at `DATA_PATH` (default
  `.data/mess_store_api.json`), same shape as the TS local store, including
  the demo seed unless `TEST=true`.

Local builds without libpq headers still compile (JSON mode only); the
Docker image installs `libpq-dev`, so the deployed binary has Postgres.

## Auth

- Passwords: `scrypt$salt$hex`, Node `scryptSync` parameters
  (N=16384, r=8, p=1, keylen 64, salt = UTF-8 bytes of the hex string) —
  hashes created by the TS backend verify here and vice versa.
- Sessions: HS256 JWT (`sub`, `role`, `mess_id`, `member_id`, `iat`, `exp`,
  30 days) plus a `mess_auth_sessions` row keyed by the token's SHA-256;
  logout revokes it. Guest/member invite sessions behave as in TS.
- Google sign-in: `POST /api/auth/google/firebase {idToken}` verifies a
  Firebase ID token (RS256 against Google's securetoken x509 certs, cached
  per `Cache-Control`; `aud`/`iss`/`exp`/`iat`, verified email). Only an
  **existing** user with that email and role `admin` is signed in —
  accounts are never auto-created. Unknown/member → 403, invalid token →
  401, `FIREBASE_PROJECT_ID` unset → 503.
- Legacy OAuth endpoints: `GET /api/auth/google/status` returns
  `{configured}` (now reflecting `FIREBASE_PROJECT_ID`); `GET
  /api/auth/google`, `GET /api/auth/google/callback` and `POST
  /api/auth/google/exchange` return 410 pointing at the Firebase endpoint.

## Real-time events

`GET /api/events` is a Server-Sent Events stream (chunked content
provider): `event: connected` on connect, `event: mess-updated` with
`{type, ts}` on changes, `: keepalive` every 25s. Auth via Bearer /
`X-Guest-Token` header or `?token=` query parameter, as in TS.

## Build & run

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
PORT=8080 DATA_PATH=/tmp/mess_store.json ./build/mess-backend
```

Docker (what Render builds, see `../render.yaml`):

```sh
docker build -t mess-backend .
docker run -p 8080:8080 -e DATABASE_URL=... -e JWT_SECRET=... mess-backend
```

## Environment

See `.env.example`: `PORT`, `DATABASE_URL`, `JWT_SECRET`,
`CORS_ALLOWED_ORIGINS`, `FIREBASE_PROJECT_ID`, `DATA_PATH`, `TEST`.

## Tests

```sh
TEST=true FIREBASE_PROJECT_ID=test-project PORT=18080 \
  DATA_PATH=/tmp/store1.json ./build/mess-backend &
TEST=true PORT=18081 DATA_PATH=/tmp/store2.json ./build/mess-backend &
python3 tests/integration_test.py http://127.0.0.1:18080 \
  --unconfigured-base http://127.0.0.1:18081
```
