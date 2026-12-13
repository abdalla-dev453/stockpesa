# Changes

## Fixes

- Mock M-Pesa confirmation now produces a receipt number that passes the callback receipt validation (alphanumeric only), so a confirmed mock M-Pesa payment is recorded as `PAID` instead of `FAILED`. The integration test was updated to the same receipt format.
- The integration test's global fetch mock no longer throws for non-M-Pesa requests; it falls back to the real fetch, so ordinary API calls made while the mock is installed still work.
- `ProductImage` passed a nullable `BorderRadius` to `ClipRRect(borderRadius:)`, which requires a non-null `BorderRadiusGeometry`; this was a compile error that broke `flutter analyze` and builds.
- `test/widget_test.dart` button color expectations were updated to match the current theme (amber for filled/elevated/FAB backgrounds, emerald for outlined side and text/icon foregrounds).
- Removed unnecessary `dart:ui` imports in `lib/core/theme.dart` and `lib/screens/detail_screens.dart`.
- Replaced the deprecated `SizeTransition.axisAlignment: -1` usage in `lib/screens/sell_screen.dart` with `alignment: Alignment(-1.0, 0.0)`.

## New work

- `AUDIT.md`: audit of structure, commands, results, findings by severity, and post-fix verification.
- Earlier local work (already committed on `docs/release-readiness`): backend rate-limit bucket cleanup interval, Nairobi-timezone M-Pesa STK timestamp generation, `host.docker.internal` mapping in `docker-compose.prod.yml`, offline sales sync token refresh via secure storage, `.dockerignore`, and `backend/test/concurrency.test.js`.

## Removals

- None.

## Decisions I need to make

1. Redis-backed rate limiting for auth and payment callback endpoints (noted in `backend/src/main.ts`).
2. Whether the bare `/api/v1` path should map to a real route (currently 404).
3. Receipt number format policy for M-Pesa: strict alphanumeric (chosen for the mock flow) versus allowing hyphens (would also require relaxing the callback validation and `ManualMpesaDto`).
