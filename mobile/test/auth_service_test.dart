import 'dart:convert';
import 'package:attendance_student/core/api_client.dart';
import 'package:attendance_student/core/auth_service.dart';
import 'package:attendance_student/core/device_keys.dart';
import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'support/test_ecdsa.dart';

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
({AuthService auth, _MemVault vault, List<Map<String, dynamic>> completes}) _setup(String mode, {int completeStatus = 201, bool switchApproved = false, String? rosterName}) {
  final completes = <Map<String, dynamic>>[];
  final vault = _MemVault();
  var switchAvailable = switchApproved;
  final api = ApiClient(baseUrl: 'http://x', client: MockClient((req) async {
    if (req.url.path.endsWith('/device/challenge')) return _json({'data': {'challenge': 'challenge-1234567890', 'mode': mode, 'expires_at': 1, 'roster_name': rosterName}}, 200);
    if (req.url.path.endsWith('/device/complete')) {
      completes.add(jsonDecode(utf8.decode(req.bodyBytes)) as Map<String, dynamic>);
      return completeStatus == 201 ? _json({'data': {'token': 'tok', 'mode': mode}}, 201) : _json({'error': {'code': 'DEVICE_PROOF_INVALID', 'message': 'x'}}, 403);
    }
    if (req.url.path.endsWith('/device/account-switch/consume')) {
      final approved = switchAvailable;
      switchAvailable = false;
      return _json({'data': {'approved': approved}}, 200);
    }
    return _json({'error': {'code': 'UNKNOWN', 'message': 'x'}}, 500);
  }));
  return (auth: AuthService(api, DeviceKeys(vault, algorithm: TestEcdsa()), vault, platform: 'android'), vault: vault, completes: completes);
}

Future<bool> _verify(Map<String, dynamic> body, String message) async {
  final spki = base64Decode(body['public_key'] as String);
  final pub = EcPublicKey(x: spki.sublist(27, 59), y: spki.sublist(59, 91), type: KeyPairType.p256);
  return TestEcdsa().verify(utf8.encode(message), signature: Signature(base64Decode(body['signature'] as String), publicKey: pub));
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
    expect(b['installation_id'], matches(RegExp(r'^[A-Za-z0-9_-]{32,64}$')));
    expect(await _verify(b, 'ATT-ENROLL-v1|ab-1001|${b['public_key']}|challenge-1234567890'), isTrue);
    expect(await s.auth.storedUniversityId(), 'AB-1001');
    expect(await s.auth.hasInstallationBinding(), isTrue);
  });

  test('name preview lets the student choose the teacher roster name before any device key is created', () async {
    final s = _setup('claim', rosterName: 'Teacher Recorded Name');
    final preview = await s.auth.previewUniversityId('AB-1001');
    expect(preview['roster_name'], 'Teacher Recorded Name');
    expect(s.completes, isEmpty);
    expect(await s.vault.read('dev_key_d'), isNull);

    await s.auth.signIn(
      universityId: 'AB-1001',
      name: 'Teacher Recorded Name',
      department: 'cs',
      nameSource: 'roster',
    );
    expect(s.completes.single['name'], 'Teacher Recorded Name');
    expect(s.completes.single['name_source'], 'roster');
  });

  test('a phone already registered to one ID cannot sign up as another student', () async {
    final s = _setup('claim');
    await s.auth.signIn(universityId: '1001', name: 'Ali', department: 'cs');
    await expectLater(
      s.auth.signIn(universityId: '1002', name: 'Mona', department: 'cs'),
      throwsA(isA<ApiException>().having((e) => e.code, 'code', 'PHONE_ALREADY_LINKED')),
    );
    expect(s.completes, hasLength(1));
    expect(await s.auth.storedUniversityId(), '1001');
  });

  test('teacher-approved phone release clears the old ID and key but keeps the installation identity', () async {
    final s = _setup('claim', switchApproved: true);
    await s.auth.signIn(universityId: '1001', name: 'Wrong student', department: 'cs');
    final oldPhone = s.completes.single;

    expect(await s.auth.consumeApprovedAccountSwitch(), isTrue);
    expect(await s.auth.storedUniversityId(), isNull);
    expect(await s.auth.hasInstallationBinding(), isFalse);
    expect(await s.vault.read('dev_key_d'), isNull);

    await s.auth.signIn(universityId: '1002', name: 'Correct student', department: 'cs');
    final correctedPhone = s.completes.last;
    expect(correctedPhone['installation_id'], oldPhone['installation_id']);
    expect(correctedPhone['public_key'], isNotEmpty);
    expect(await s.auth.storedUniversityId(), '1002');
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
    expect(await s2.auth.hasInstallationBinding(), isTrue);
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
    expect(b['installation_id'], isNotEmpty);
    expect(await _verify(b, 'ATT-ENROLL-v1|1001|${b['public_key']}|challenge-1234567890'), isTrue);
  });
}
