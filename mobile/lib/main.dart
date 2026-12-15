import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'core/api_client.dart';
import 'core/device_keys.dart';
import 'core/i18n.dart';
import 'features/home_screen.dart';
import 'core/auth_service.dart';
import 'features/signup_screen.dart';

const _storage = FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const AttendanceApp());
}

class AttendanceApp extends StatefulWidget {
  const AttendanceApp({super.key});
  @override
  State<AttendanceApp> createState() => _AttendanceAppState();
}

class _AttendanceAppState extends State<AttendanceApp> {
  final AppState _state = AppState();
  late final ApiClient _api = ApiClient(onSessionInvalid: _onSessionInvalid);
  final SecureKeyVault _vault = SecureKeyVault();
  late final DeviceKeys _keys = DeviceKeys(_vault);
  late final AuthService _auth = AuthService(_api, _keys, _vault);
  bool _resuming = false;
  int _epoch = 0; // bumped after a silent re-login so screens reload with the new session
  bool _booting = true;
  bool _loggedIn = false;
  String? _banner; // localized "session expired" notice shown on the login screen
  String? _resumeFailure;

  @override
  void initState() {
    super.initState();
    _boot();
  }

  Future<void> _boot() async {
    final lang = await _storage.read(key: 'lang');
    if (lang == 'ar' || lang == 'en') _state.setLang(lang!);
    _state.addListener(() => _storage.write(key: 'lang', value: _state.lang));
    final token = await _storage.read(key: 'session_token');
    if (token == null) await _tryResume();
    if (token != null) {
      _api.token = token;
      _resuming = true; // boot handles an invalid session itself; keep the callback from racing it
      try {
        await _api.profile(); // validates the stored session (expired/revoked -> login)
        if (!await _auth.hasInstallationBinding()) {
          final resumedToken = await _auth.silentResume();
          if (resumedToken == null) {
            throw ApiException(401, 'SESSION_EXPIRED', 'device identity is unavailable');
          }
          _api.token = resumedToken;
          await _storage.write(key: 'session_token', value: resumedToken);
        }
        _loggedIn = true;
      } on ApiException catch (e) {
        if (e.code == 'NETWORK') {
          _loggedIn = true; // offline start keeps the stored session; the first real request re-validates it
        } else {
          await _clearSession();
          final resumed = await _tryResume(); // registered phone: sign in again without asking for anything
          if (!resumed) _banner = _resumeFailure ?? 'SESSION_EXPIRED';
        }
      } finally {
        _resuming = false;
      }
    }
    if (mounted) setState(() => _booting = false);
  }

  Future<void> _clearSession() async {
    _api.token = null;
    await _storage.delete(key: 'session_token');
    _loggedIn = false;
  }

  /// Silent sign-in with the key stored on this phone. Never enrolls a new key. Returns true on success.
  Future<bool> _tryResume() async {
    try {
      if (await _auth.consumeApprovedAccountSwitch()) {
        _resumeFailure = 'ACCOUNT_SWITCH_APPROVED';
        return false;
      }
      final token = await _auth.silentResume();
      if (token == null) return false;
      _api.token = token;
      await _storage.write(key: 'session_token', value: token);
      _loggedIn = true;
      _resumeFailure = null;
      return true;
    } on ApiException catch (e) {
      _resumeFailure = e.code;
      return false;
    }
  }

  void _onSessionInvalid() {
    if (_resuming) return;
    _resuming = true;
    () async {
      await _clearSession();
      final ok = await _tryResume();
      _resuming = false;
      if (!mounted) return;
      setState(() { if (ok) { _epoch++; } else { _banner = _resumeFailure ?? 'SESSION_EXPIRED'; } });
    }();
  }

  Future<void> _onSignedIn(String token) async {
    _api.token = token;
    await _storage.write(key: 'session_token', value: token);
    setState(() { _loggedIn = true; _banner = null; });
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _state,
      builder: (context, _) => MaterialApp(
        title: 'Attendance',
        debugShowCheckedModeBanner: false,
        locale: _state.locale,
        supportedLocales: const [Locale('en'), Locale('ar')],
        localizationsDelegates: const [GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
        theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
        builder: (context, child) => AppScope(state: _state, child: Directionality(textDirection: _state.direction, child: child!)),
        home: _booting
            ? const Scaffold(body: Center(child: CircularProgressIndicator()))
            : _loggedIn
                ? HomeScreen(key: ValueKey('home$_epoch'), api: _api, keys: _keys)
                : SignUpScreen(api: _api, auth: _auth, onSignedIn: _onSignedIn, bannerCode: _banner),
      ),
    );
  }
}
