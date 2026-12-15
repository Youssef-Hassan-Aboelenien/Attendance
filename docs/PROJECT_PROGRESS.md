# Project progress report

This report summarizes the deployment and mobile-app issues encountered so far, what was changed to address them, and what still needs real-device verification.

## Current status

- **Teacher website and backend:** deployed together on one Cloudflare Worker: [attendance-api](https://attendance-api.youssef8hassan77-1e7.workers.dev). The site and API share one origin.
- **Database:** production D1 database is up to date through migration `0005_roster_names_and_lecture_scores.sql`; existing data was preserved.
- **Student app:** release APK built against the production API at `mobile/build/app/outputs/flutter-apk/app-release.apk` (SHA-256: `E5364B1669C5D8C8AB647543B061DB9369DFEA30995266F7885A70DD8F24C910`).
- **Latest deployment:** Worker version `c57b546d-43b8-405b-ac0a-169907d924e3`; the teacher website and backend are deployed together.
- **Automated checks:** backend typecheck and all 71 tests pass; website build and all 20 tests pass; `flutter analyze` and all 32 Flutter tests pass.
- **Camera:** startup code and the scanner dependency have been updated, but camera operation has **not** been confirmed on the user's phone. No Android device was connected for testing during development.
- **Account switching:** removed the student's sign-out control, locked the saved university ID in the app, and added a backend binding that prevents one Android app installation from enrolling multiple student accounts.
- **Teacher projector view:** added a fullscreen QR presentation view that keeps the rotating code and expiry countdown current.
- **Store release:** the APK is debug-signed for local installation/testing; it is not signed for Play Store distribution.

## Issues encountered and resolutions

| Area | Issue | What changed | Status |
|---|---|---|---|
| Cloudflare deployment | The first deploy could not package the teacher site because `web/dist` had not been built. | Built the website assets before deploying the Worker. | Resolved |
| Cloudflare setup | The account did not yet have the production Worker or D1 database, and the Wrangler configuration had a placeholder database ID. | Created the `attendance-db` D1 database, set its ID in the Wrangler configuration, applied the schema migration, configured required production secrets, and deployed the Worker. | Deployed and basic endpoints/site were verified |
| Choosing the Flutter project | `flutter_app/` was an empty generated starter rather than the student app implementation. | Used `mobile/`, which contains the actual student app, and generated/configured its Android project. | Resolved |
| Student sign-in | Signing in failed with an unsupported-operation error. The Dart ECDSA implementation used by the app did not provide an Android implementation; the attempted Flutter adapter did not support Android ECDSA either. | Added an Android native P-256 key-generation/signing/verification channel and routed Android device-key operations through it. Added tests using test-only crypto doubles. | Automated tests pass; the user confirmed sign-in began working |
| Camera permission/startup | The app reported that the camera could not open after permission was granted; Retry appeared ineffective. The first screen-level changes addressed camera lifecycle/start races and made the error panel replace the scanner overlay, but the user's camera still did not open. | Reworked the screen to use the `mobile_scanner` widget's standard lifecycle and error handling pattern. | Did not by itself resolve the user's reported camera failure |
| CameraX initialization | The camera error exposed a native startup failure as `genericError` with a null-reference message (`getClass()` on a null object). The exact Android stack trace/device details were not available, so the precise phone-side cause is not confirmed. Investigation found an upstream `mobile_scanner` fix that catches a CameraX provider-initialization failure instead of leaving it unhandled. | Upgraded `mobile_scanner` from 6.0.11 to 7.5.0 (the app constraint is `^7.4.1`, which includes the upstream fix). The scanner now displays the plugin error details and Retry recreates the scanner widget. | Updated APK built; requires testing on the user's phone |
| Student account switching | The app exposed sign-out and let the sign-up screen accept a different student ID on the same phone. The existing per-student device limit did not identify the same app installation trying a different account. | Removed the sign-out control, locked the locally stored student ID, used a stable Android installation identifier, and added a D1 installation-to-student binding enforced by the device-auth API. The binding is hashed in D1. | Implemented, tested, and deployed |
| Projector QR display | The teacher's live lecture page only showed a QR code inside the regular page layout. | Added a fullscreen presentation view with a large QR code, current validity countdown, and an exit control in English and Arabic. | Implemented and deployed |
| Excel roster and gradebook | Teachers needed per-course Excel roster imports, attendance/score imports, and whole-course or single-student exports. Imported names also needed to be checked by the student before phone linking. | Added roster and gradebook `.xlsx` templates, validation, import/export, separate roster-name storage, a pre-link name review in the app, and backend validation/auditing. The XLSX parser is loaded on demand. | Implemented, tested, and deployed |
| Excel workbook layout | The first gradebook files included a separate instructions sheet and long lecture titles; the teacher requested a compact layout with total scores and boolean attendance. | Removed instruction sheets, renamed lecture columns `L1`, `L2`, …, exported attendance as `TRUE`/`FALSE`, and added the earned/maximum final score total. | Implemented, tested, and deployed |
| Flexible roster import | Roster imports failed on short IDs and required predictable ID/name headers. | Detect numeric IDs next to nearby names without requiring headers, allow short numeric IDs end-to-end, and present all detected rows for teacher correction/addition/removal before import. | Implemented, tested, and deployed |
| Teacher website appearance | Teachers requested a more colorful, animated interface and larger university logos, then asked for more motion. | Refreshed colors, cards and controls; added route transitions, staggered card/table entrances, drifting background accents, a gently floating logo, animated navigation indicators, and button shimmer/press feedback with reduced-motion support; enlarged the website and app logos. | Implemented and deployed |

## Verification performed

- Cloudflare deployment: opened the deployed site and checked the health and department API endpoints; verified the database tables after migration.
- Production migration `0005` applied; a follow-up migration listing reports no pending migrations.
- Production homepage and health endpoint return 200; the deployed page loads the gradebook-enabled JavaScript bundle and motion styles; the departments endpoint still returns all four departments. Latest animation refresh assets and reduced-motion CSS were verified on the live Worker.
- Backend: typecheck and all 70 tests pass. Website: production build and all 16 tests pass. Mobile: `flutter analyze` and all 32 tests pass.
- APK: release build includes the Flutter app libraries and Android manifest, is configured to call the deployed Worker API, and has the SHA-256 recorded above.
- Not verified: camera preview/QR scanning on a physical Android device, Play Store signing, Play Integrity/App Attest, and production Worker CPU usage under real traffic.

## Next step

Install the latest APK and try the scanner on the target phone. If it still fails, capture the complete diagnostic line shown by the app and, if possible, the Android device model/version and a `logcat` stack trace. A plugin-level recoverable error now distinguishes a CameraX/device camera initialization problem from permission handling or QR-token parsing.
