# Student app (Flutter) — English / العربية

## Build

The Android project is generated under `mobile/android/`. Build a release APK pointed at the production API with:

```bash
cd mobile
flutter pub get
flutter build apk --release --dart-define=API_BASE_URL=https://attendance-api.youssef8hassan77-1e7.workers.dev
```

The APK is written to `build/app/outputs/flutter-apk/app-release.apk`. The generated release build uses the Android debug signing key, suitable for local installation/testing but not Play Store publishing; configure a private release keystore before store distribution.
For `http://10.0.2.2:8787` during development only, create `android/app/src/debug/AndroidManifest.xml` with `<application android:usesCleartextTraffic="true"/>`.

The Android manifest includes camera and internet permissions. The build uses API 24 as its current minimum Android version (Flutter's configured minimum, never below API 23).

## Student account and phone binding
The student app has no sign-out button. After sign-up, it keeps that student ID on the phone and refuses to sign in as a different student. The backend also binds the Android app installation to that student. If a student changes phones, a teacher must approve the replacement request first; the new phone then signs in with the same university ID.

If a teacher imported a name for the student, first sign-up shows that name for confirmation and lets the student choose it or enter a correction before the phone is linked. When the roster has no name, the app asks for one directly.

## Testing the camera on a real phone
1. Enable *Developer options → USB debugging*, connect the phone, `flutter devices`.
2. Run the Worker on your PC (`cd backend && npx wrangler dev --ip 0.0.0.0`) and use your PC's LAN IP: `--dart-define=API_BASE_URL=http://192.168.x.x:8787` (add the debug cleartext manifest above), or deploy and use the https URL.
3. Have a teacher add your university ID to a course roster on the website, then sign up in the app (ID, name, department). Close and reopen the app: it must sign you in without asking again. For the new-phone path, send a replacement request from the sign-in screen on a second device and approve it on the website.
4. On the teacher website open a started lecture; scan the QR from the phone. Expect the green "Attendance recorded" screen and the row to appear on the website within a few seconds.
5. Wait 16 s and scan the same (now stale) screenshot/photo: expect "This QR code has expired".
6. Deny the camera permission to see the localized instructions; background the app and return to confirm the camera resumes.

## Security notes
The P-256 key pair is generated and used for signing through Android's native EC provider on Android; the key material is stored with `flutter_secure_storage` (Android Keystore–protected encrypted storage) and never sent anywhere. This is not hardware-backed key generation or attestation — Play Integrity / App Attest are not implemented (see `docs/SECURITY.md`).
