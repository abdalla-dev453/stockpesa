# Audit Report

Scope: the repository on branch `docs/release-readiness` (commit `5940469` plus local commits). The stack in use is Flutter (Dart) mobile app + NestJS (TypeScript) backend + PostgreSQL via Prisma. There is no React frontend and no Flask backend in this repository.

## Environment

- Node 22, npm 9, Flutter 3.50.1 (Dart 3.14) available at `/home/dulla/development/flutter/bin/flutter` (the flutter binary on the default PATH is broken).
- PostgreSQL reachable on `127.0.0.1:5432` with user `stockpesa`, password `stockpesa`; databases `stockpesa` and `stockpesa_test`.
- Backend dependencies installed via `npm install`; Prisma client generated.
- No linter is configured for the backend (no ESLint config or lint script). Type checking is via `nest build` (tsc) and `npx tsc -p tsconfig.json --noEmit`.
- No Python in this project, so no ruff/flake8 applies.

## Commands and results (Phase 1, before fixes)

| Command | Result |
| --- | --- |
| `cd backend && npm run build` | Pass |
| `cd backend && npx tsc -p tsconfig.json --noEmit` | Pass |
| `cd backend && npm test` (no `DATABASE_URL_TEST`) | 8 pass, 5 skip (integration tests require a DB whose name contains `test`) |
| `cd backend && DATABASE_URL_TEST=postgresql://stockpesa:stockpesa@localhost:5432/stockpesa_test npm test` | 12 pass, 1 fail (mock M-Pesa confirm could never reach `PAID`) |
| `cd mobile && flutter pub get` | Pass |
| `cd mobile && flutter analyze` | 1 error (BorderRadius type), 3 info (unnecessary dart:ui imports, deprecated axisAlignment) |
| `cd mobile && flutter test` | 11 pass, 1 fail (stale orange-accent expectations) |
| API smoke test against `node dist/src/main.js` | `/health` 200, `/docs` 200, `/docs-json` 200, unknown route 404, protected route 401, validation 400, CORS allow/deny correct, `/api/v1/...` rewrite works |
| Relative markdown link check | No dead links |

## Verified working

- Health endpoint, Swagger UI/OpenAPI, class-validator request validation (400 with field errors), auth guard (401), CORS allowlist/deny, versioned path rewrite shim.

## Findings and resolution status

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| 1 | High | Mock M-Pesa confirm generated receipt `MOCK-XXXX...` (with hyphen), rejected by the callback receipt regex `/^[A-Za-z0-9]{6,32}$/`; the integration test failed with `expected: 'PAID', actual: 'FAILED'`. | Fixed: mock receipt is now `MOCK` + 8 uppercase id chars (alphanumeric), matching the strict validation; test updated to the same format. |
| 2 | High | `lib/core/widgets/product_image.dart:61` passed `BorderRadius?` to `ClipRRect(borderRadius:)` which requires non-null `BorderRadiusGeometry`; analyzer error blocked builds. | Fixed: `borderRadius!`. |
| 3 | Medium | `test/widget_test.dart` expected `C.buttonOrange` for outlined side, text/icon foreground, but the current theme uses emerald for those. | Fixed: expectations updated to `C.emerald`; test renamed to "button themes use accent colors". |
| 4 | Medium | Unnecessary `dart:ui` imports in `lib/core/theme.dart` and `lib/screens/detail_screens.dart`; deprecated `axisAlignment: -1` in `lib/screens/sell_screen.dart`. | Fixed: imports removed (FontFeature still resolves via material_ui), `axisAlignment: -1` replaced with `alignment: Alignment(-1.0, 0.0)`. |
| 5 | Medium | Backend integration test's global fetch mock threw on non-M-Pesa URLs, breaking subsequent `call()` requests (sale creation after the mock was installed). | Fixed: the mock now falls back to the original fetch for non-M-Pesa URLs. |
| 6 | Low | Bare `/api/v1` returns 404 although the rewrite shim maps it to `/`. | Open decision (see Decisions). |
| 7 | Low | Only audit note in backend source: Redis-backed rate limiting not implemented (no Redis in `docker-compose.prod.yml`). | Open decision (see Decisions). |
| 8 | Info | No TODO/FIXME markers found in backend source/tests, mobile lib/tests; no dead relative markdown links. | None |

## Post-fix verification (Phase 1 closing checks)

- `cd backend && npm run build`: pass.
- `cd backend && npx tsc -p tsconfig.json --noEmit`: pass.
- `cd backend && DATABASE_URL_TEST=... npm test`: 13 pass, 0 fail, 0 skip.
- `cd mobile && flutter analyze`: no issues.
- `cd mobile && flutter test`: 12 pass, 0 fail.

## Test database setup used

- `stockpesa_test` database created via the host PostgreSQL; schema pushed with `npx prisma db push` from `backend/` using `DATABASE_URL=postgresql://stockpesa:stockpesa@localhost:5432/stockpesa_test`.
- Run tests with `DATABASE_URL_TEST=postgresql://stockpesa:stockpesa@localhost:5432/stockpesa_test`.

## Decisions I need to make

1. Redis-backed rate limiting for auth/payment callback endpoints (noted in `backend/src/main.ts`).
2. Whether the bare `/api/v1` path should map to a real route (currently 404).
3. Receipt number format policy for M-Pesa: strict alphanumeric (chosen for the mock flow) vs. allowing hyphens (would also require relaxing the callback validation and `ManualMpesaDto`).
