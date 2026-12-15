import 'dart:convert';
import 'package:attendance_student/core/device_keys.dart';
import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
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

void main() {
  test('creates a P-256 identity whose key id is SHA-256 of the SPKI and persists it', () async {
    final keys = DeviceKeys(_MemVault(), algorithm: TestEcdsa());
    expect(await keys.hasKey(), isFalse);
    final id = await keys.createKey();
    expect(await keys.hasKey(), isTrue);
    final spki = base64Decode(id.publicKeyB64);
    expect(spki.length, 91);                                   // 26-byte SPKI prefix + 0x04 + 32 + 32
    expect((await Sha256().hash(spki)).bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join(), id.keyId);
    expect((await keys.identity())!.keyId, id.keyId);
  });

  test('signatures verify against the registered public key and bind the message', () async {
    final keys = DeviceKeys(_MemVault(), algorithm: TestEcdsa());
    final id = await keys.createKey();
    final proof = await keys.signAttendance(userId: 'u1', token: 'ATT1.t.s');
    expect(proof.keyId, id.keyId);
    final spki = base64Decode(id.publicKeyB64);
    final pub = EcPublicKey(x: spki.sublist(27, 59), y: spki.sublist(59, 91), type: KeyPairType.p256);
    final algo = TestEcdsa();
    final msg = utf8.encode('ATT-PROOF-v1|${id.keyId}|u1|ATT1.t.s|${proof.nonce}');
    final sig = Signature(base64Decode(proof.signature), publicKey: pub);
    expect(await algo.verify(msg, signature: sig), isTrue);
    expect(await algo.verify(utf8.encode('tampered'), signature: sig), isFalse);
  });

  test('nonces are unique and URL-safe', () {
    final seen = <String>{for (var i = 0; i < 200; i++) randomNonce()};
    expect(seen.length, 200);
    for (final n in seen) { expect(RegExp(r'^[A-Za-z0-9_-]{16,64}$').hasMatch(n), isTrue); }
  });

  test('signing without a key fails safely', () async {
    expect(() => DeviceKeys(_MemVault(), algorithm: TestEcdsa()).signAttendance(userId: 'u', token: 't'), throwsStateError);
  });
}
