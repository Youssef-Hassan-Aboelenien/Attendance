import 'dart:convert';
import 'package:attendance_student/core/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

http.Response _json(Object body, int status) =>
    http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json; charset=utf-8'});

void main() {
  test('sends the bearer token and decodes Arabic names as UTF-8', () async {
    String? auth;
    final api = ApiClient(baseUrl: 'http://x', client: MockClient((req) async {
      auth = req.headers['Authorization'];
      return _json({'data': {'id': '1', 'name': 'يوسف حسن'}}, 200);
    }));
    api.token = 'abc';
    final p = await api.profile();
    expect(auth, 'Bearer abc');
    expect(p['name'], 'يوسف حسن');
  });

  test('maps backend errors to ApiException with the stable code', () async {
    final api = ApiClient(baseUrl: 'http://x', client: MockClient((_) async => _json({'error': {'code': 'QR_EXPIRED', 'message': 'expired'}}, 410)));
    expect(() => api.submitAttendance(token: 't', nonce: 'n', signature: 's', keyId: 'k'), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'QR_EXPIRED').having((e) => e.status, 'status', 410)));
  });

  test('network failure becomes code NETWORK', () async {
    final api = ApiClient(baseUrl: 'http://x', client: MockClient((_) async => throw Exception('offline')));
    expect(() => api.profile(), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'NETWORK')));
  });

  test('expired session triggers onSessionInvalid, but public sign-in errors do not', () async {
    var invalid = 0;
    final api = ApiClient(baseUrl: 'http://x', onSessionInvalid: () => invalid++, client: MockClient((req) async {
      if (req.url.path.contains('/auth/device/')) return _json({'error': {'code': 'NOT_ON_ROSTER', 'message': 'x'}}, 404);
      return _json({'error': {'code': 'SESSION_EXPIRED', 'message': 'x'}}, 401);
    }));
    await expectLater(api.deviceChallenge('20240001'), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'NOT_ON_ROSTER')));
    expect(invalid, 0);
    api.token = 'old';
    await expectLater(api.profile(), throwsA(isA<ApiException>()));
    expect(invalid, 1);
  });

  test('public sign-in endpoints send no bearer token and UTF-8 Arabic names', () async {
    String? auth; String? body;
    final api = ApiClient(baseUrl: 'http://x', client: MockClient((req) async { auth = req.headers['Authorization']; body = utf8.decode(req.bodyBytes); return _json({'data': {'token': 't'}}, 201); }));
    await api.deviceComplete({'university_id': '1', 'name': 'يوسف حسن'});
    expect(auth, isNull);
    expect(body, contains('يوسف حسن'));
  });
}
