import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'config.dart';

class ApiException implements Exception {
  ApiException(this.status, this.code, this.message);
  final int status;
  final String code;
  final String message;
  bool get isAuthProblem => status == 401 || code == 'SESSION_EXPIRED' || code == 'UNAUTHENTICATED';
  @override
  String toString() => 'ApiException($status, $code)';
}

class ApiClient {
  ApiClient({http.Client? client, String? baseUrl, this.onSessionInvalid})
      : _http = client ?? http.Client(),
        _base = baseUrl ?? kApiBaseUrl;

  final http.Client _http;
  final String _base;
  String? token;
  /// Called when the server says the session is expired/revoked, so the UI can return to login.
  final void Function()? onSessionInvalid;

  Future<dynamic> _send(String method, String path, {Object? body}) async {
    final uri = Uri.parse('$_base/api$path');
    final headers = <String, String>{'Content-Type': 'application/json', 'Accept': 'application/json'};
    if (token != null) headers['Authorization'] = 'Bearer $token';
    http.Response res;
    try {
      final req = http.Request(method, uri)..headers.addAll(headers);
      if (body != null) req.body = jsonEncode(body);
      res = await http.Response.fromStream(await _http.send(req).timeout(const Duration(seconds: 15)));
    } on TimeoutException {
      throw ApiException(0, 'NETWORK', 'timeout');
    } catch (_) {
      throw ApiException(0, 'NETWORK', 'network');
    }
    Map<String, dynamic>? json;
    try {
      json = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>; // UTF-8 => Arabic names intact
    } catch (_) {
      json = null;
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return json?['data'];
    final err = (json?['error'] as Map<String, dynamic>?) ?? const <String, dynamic>{};
    final e = ApiException(res.statusCode, (err['code'] as String?) ?? 'UNKNOWN', (err['message'] as String?) ?? 'error');
    // Only an authenticated request can mean "my session died"; the public sign-in endpoints never trigger it.
    if (e.isAuthProblem && token != null) onSessionInvalid?.call();
    throw e;
  }

  Future<dynamic> get(String p) => _send('GET', p);
  Future<dynamic> post(String p, [Object? body]) => _send('POST', p, body: body ?? <String, dynamic>{});

  // ---- typed helpers -------------------------------------------------------------------------
  /// Public: departments with English and Arabic names (for the sign-up dropdown).
  Future<List<Map<String, dynamic>>> departments() async => ((await get('/departments')) as List<dynamic>).cast<Map<String, dynamic>>();

  /// Step 1 of sign-up / sign-in. Returns {challenge, mode: claim|resume|replace, name}.
  Future<Map<String, dynamic>> deviceChallenge(String universityId) async =>
      (await post('/auth/device/challenge', {'university_id': universityId})) as Map<String, dynamic>;

  /// Step 2. Returns {token, expires_at, user, mode}.
  Future<Map<String, dynamic>> deviceComplete(Map<String, dynamic> body) async =>
      (await post('/auth/device/complete', body)) as Map<String, dynamic>;

  /// Public: a student whose phone is lost asks the teacher to allow a new phone.
  Future<void> replacementRequest(String universityId, String reason) => post('/auth/device/replacement-request', {'university_id': universityId, 'reason': reason});

  /// Public: consume a one-time teacher approval to release this installation from a mistaken account.
  Future<bool> consumeAccountSwitchApproval(String universityId, String installationId) async =>
      ((await post('/auth/device/account-switch/consume', {
        'university_id': universityId,
        'installation_id': installationId,
      })) as Map<String, dynamic>)['approved'] as bool;

  Future<Map<String, dynamic>> profile() async => (await get('/student/profile')) as Map<String, dynamic>;
  Future<List<dynamic>> courses() async => (await get('/student/courses')) as List<dynamic>;
  Future<List<dynamic>> lectures() async => (await get('/student/lectures')) as List<dynamic>;
  Future<List<dynamic>> attendanceHistory() async => (await get('/student/attendance')) as List<dynamic>;
  Future<Map<String, dynamic>> deviceStatus() async => (await get('/student/device')) as Map<String, dynamic>;
  Future<void> requestDeviceChange(String reason) => post('/student/device/change-requests', {'reason': reason});
  Future<Map<String, dynamic>> submitAttendance({required String token, required String nonce, required String signature, required String keyId}) async =>
      (await post('/student/attendance', {'token': token, 'nonce': nonce, 'signature': signature, 'key_id': keyId})) as Map<String, dynamic>;
}
