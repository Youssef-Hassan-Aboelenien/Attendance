import 'dart:convert';
import 'package:attendance_student/core/api_client.dart';
import 'package:attendance_student/core/auth_service.dart';
import 'package:attendance_student/core/device_keys.dart';
import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _MemVault implements KeyVault {
  final Map<String, String> m = {};
  @override
  Future<String?> read(String key) async => m[key];
  @override
  Future<void> write(String key, String value) async => m[key] = value;
  @override
  Future<void> delete(String key) async => m.remove(key);
}

http.Response _json(Object body, int status) => http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json; charset=utf-8'});

/// Fake server: answers challenge with [mode], records every /complete body.
({AuthService auth, _MemVault vault, List<Map<String, dynamic>> completes}) _setup(String mode, {int completeStatus = 201}) {
  final completes = <Map<String, dynamic>>[];
  final vault = _MemVault();
  final api = ApiClient(baseUrl: 'http://x', client: MockClient((req) async {
    if (req.url.path.endsWith('/device/challenge')) return _json({'data': {'challenge': 'challenge-1234567890', 'mode': mode, 'expires_at': 1}}, 200);
    if (req.url.path.endsWith('/device/complete')) {
      completes.add(jsonDecode(utf8.decode(req.bodyBytes)) as Map<String, dynamic>);
      return completeStatus == 201 ? _json({'data': {'token': 'tok', 'mode': mode}}, 201) : _json({'error': {'code': 'DEVICE_PROOF_INVALID', 'message': 'x'}}, 403);
    }
    return _json({'error': {'code': 'UNKNOWN', 'message': 'x'}}, 500);
  }));
  return (auth: AuthService(api, DeviceKeys(vault), vault, platform: 'android'), vault: vault, completes: completes);
}

Future<bool> _verify(Map<String, dynamic> body, String message) async {
  final spki = base64Decode(body['public_key'] as String);
  final pub = EcPublicKey(x: spki.sublist(27, 59), y: spki.sublist(59, 91), type: KeyPairType.p256);
  return Ecdsa.p256(Sha256()).verify(utf8.encode(message), signature: Signature(base64Decode(body['signature'] as String), publicKey: pub));
}

void main() {
  test('first sign-up sends Arabic name + department and a valid enrollment proof, then remembers the ID', () async {
    final s = _setup('claim');
    final token = await s.auth.signIn(universityId: 'AB-1001', name: '  يوسف حسن ', department: 'math_cs');
    expect(token, 'tok');
    final b = s.completes.single;
    expect(b['name'], 'يوسف حسن');
    expect(b['department'], 'math_cs');
    expect(b['platform'], 'android');
    expect(await _verify(b, 'ATT-ENROLL-v1|ab-1001|${b['public_key']}|challenge-1234567890'), isTrue);
    expect(await s.auth.storedUniversityId(), 'AB-1001');
  });

  test('first sign-up without name or department is refused locally (no key left behind)', () async {
    final s = _setup('claim');
    await expectLater(s.auth.signIn(universityId: '1001', name: '', department: 'cs'), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'NAME_REQUIRED')));
    await expectLater(s.auth.signIn(universityId: '1001', name: 'Ali', department: null), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'DEPARTMENT_REQUIRED')));
    expect(s.completes, isEmpty);
    expect(await s.vault.read('dev_key_d'), isNull);
  });

  test('a key the server rejected is deleted', () async {
    final s = _setup('claim', completeStatus: 403);
    await expectLater(s.auth.signIn(universityId: '1001', name: 'Ali', department: 'cs'), throwsA(isA<ApiException>()));
    expect(await s.vault.read('dev_key_d'), isNull);
    expect(await s.auth.storedUniversityId(), isNull);
  });

  test('later start: silent resume signs only the resume proof and sends no name/key', () async {
    final s = _setup('claim');
    await s.auth.signIn(universityId: '1001', name: 'Ali', department: 'cs');
    final s2 = _setup('resume');
    s2.vault.m.addAll(s.vault.m); // same phone storage
    expect(await s2.auth.silentResume(), 'tok');
    final b = s2.completes.single;
    expect(b.containsKey('public_key'), isFalse);
    expect(b.containsKey('name'), isFalse);
    expect(b['signature'], isNotEmpty);
  });

  test('a different phone (no key) gets DEVICE_ALREADY_REGISTERED so it can ask the teacher', () async {
    final s = _setup('resume');
    await expectLater(s.auth.signIn(universityId: '1001'), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'DEVICE_ALREADY_REGISTERED')));
    expect(s.completes, isEmpty);
  });

  test('silent resume never enrolls a new key when the server wants a replacement', () async {
    final s = _setup('claim');
    await s.auth.signIn(universityId: '1001', name: 'Ali', department: 'cs');
    final s2 = _setup('replace');
    s2.vault.m.addAll(s.vault.m);
    await expectLater(s2.auth.silentResume(), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'SESSION_EXPIRED')));
    expect(s2.completes, isEmpty);
  });

  test('silentResume returns null on a phone that never signed up', () async {
    expect(await _setup('resume').auth.silentResume(), isNull);
  });

  test('approved replacement on a new phone enrolls a new key without sending name or department', () async {
    final s = _setup('replace');
    await s.auth.signIn(universityId: '1001');
    final b = s.completes.single;
    expect(b.containsKey('name'), isFalse);
    expect(await _verify(b, 'ATT-ENROLL-v1|1001|${b['public_key']}|challenge-1234567890'), isTrue);
  });
}
