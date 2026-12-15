/// Backend base URL, injected at build time (no secrets here; it is just an address):
///   flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8787      (Android emulator -> host machine)
///   flutter build apk --dart-define=API_BASE_URL=https://YOUR-WORKER.workers.dev
const String kApiBaseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://10.0.2.2:8787');
