#!/usr/bin/env bash
# One-time: generates the android/ (and ios/) platform folders that `flutter create` owns, then prints the
# manual edits required. UNVERIFIED in the build sandbox (no Flutter SDK there) - read the output.
set -euo pipefail
cd "$(dirname "$0")/.."
flutter create --platforms=android,ios --project-name attendance_student --org edu.attendance .
flutter pub get
cat <<'MSG'

Manual steps (see mobile/README.md for the exact snippets):
 1. android/app/src/main/AndroidManifest.xml  -> add  <uses-permission android:name="android.permission.CAMERA"/>
                                                      <uses-permission android:name="android.permission.INTERNET"/>
 2. android/app/build.gradle(.kts)            -> minSdk = 23 (flutter_secure_storage / mobile_scanner)
 3. For an http:// dev server on the emulator add android:usesCleartextTraffic="true" to <application> in a DEBUG-only manifest
    (android/app/src/debug/AndroidManifest.xml). Production must use https://.
MSG
