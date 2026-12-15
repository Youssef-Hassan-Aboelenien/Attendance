# Student app (Flutter) — English / العربية

**Build status: NOT compiled or tested in the authoring sandbox** (no Flutter/Dart SDK and pub.dev were unreachable).
Everything here was written against well-known APIs but must be verified on a machine with Flutter:

```bash
cd mobile
./tool/setup_android.sh          # generates android/ + ios/ and fetches packages (needs Flutter >= 3.22)
flutter format lib test && flutter analyze
flutter test                     # pure-Dart tests: QR parsing, scan gate, proof strings, i18n, API client, device keys, AuthService
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8787      # emulator -> wrangler dev on your PC
flutter build apk --release --dart-define=API_BASE_URL=https://YOUR-WORKER.workers.dev
```

Package versions in `pubspec.yaml` were not verifiable; if `pub get` complains, relax the constraint and commit `pubspec.lock`.
`mobile_scanner` is pinned to `^6.0.0`: if you move to another major version, re-check `MobileScannerController`, `MobileScannerState.error` and `onDetect`.

## Android manifest (after `flutter create`)
`android/app/src/main/AndroidManifest.xml`, inside `<manifest>`:
```xml
<uses-permission android:name="android.permission.CAMERA"/>
<uses-permission android:name="android.permission.INTERNET"/>
<uses-feature android:name="android.hardware.camera" android:required="false"/>
```
`android/app/build.gradle(.kts)`: `minSdk = 23`.
For `http://10.0.2.2:8787` during development only, create `android/app/src/debug/AndroidManifest.xml` with `<application android:usesCleartextTraffic="true"/>`.

## Testing the camera on a real phone
1. Enable *Developer options → USB debugging*, connect the phone, `flutter devices`.
2. Run the Worker on your PC (`cd backend && npx wrangler dev --ip 0.0.0.0`) and use your PC's LAN IP: `--dart-define=API_BASE_URL=http://192.168.x.x:8787` (add the debug cleartext manifest above), or deploy and use the https URL.
3. Have a teacher add your university ID to a course roster on the website, then sign up in the app (ID, name, department). Close and reopen the app: it must sign you in without asking again. For the new-phone path, send a replacement request from the sign-in screen on a second device and approve it on the website.
4. On the teacher website open a started lecture; scan the QR from the phone. Expect the green "Attendance recorded" screen and the row to appear on the website within a few seconds.
5. Wait 16 s and scan the same (now stale) screenshot/photo: expect "This QR code has expired".
6. Deny the camera permission to see the localized instructions; background the app and return to confirm the camera resumes.

## Security notes
The private key is created on the phone, stored with `flutter_secure_storage` (Android Keystore–protected encrypted storage) and never sent anywhere. It is **not** hardware-resident or attested — Play Integrity / App Attest are not implemented (see `docs/SECURITY.md`).
