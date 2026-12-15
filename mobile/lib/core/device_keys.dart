import 'dart:convert';
import 'dart:io' show Platform;
import 'dart:math';
import 'package:cryptography/cryptography.dart';
import 'package:cryptography_flutter/cryptography_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'android_ecdsa.dart';
import 'proof.dart';

/// Where the private key lives. Production = Android Keystore-backed encrypted storage via
/// flutter_secure_storage. Tests inject an in-memory fake. The private key is never sent anywhere.
abstract class KeyVault {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureKeyVault implements KeyVault {
  SecureKeyVault([FlutterSecureStorage? s]) : _s = s ?? const FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));
  final FlutterSecureStorage _s;
  @override
  Future<String?> read(String key) => _s.read(key: key);
  @override
  Future<void> write(String key, String value) => _s.write(key: key, value: value);
  @override
  Future<void> delete(String key) => _s.delete(key: key);
}

class DeviceIdentity {
  DeviceIdentity(this.publicKeyB64, this.keyId);
  final String publicKeyB64; // base64 SPKI DER (ECDSA P-256)
  final String keyId; // hex SHA-256 of the SPKI bytes (the server recomputes and must agree)
}

/// ECDSA P-256 key pair + signing. Primitives come from the `cryptography` package; nothing is hand-rolled.
/// Honest limitation: the key is stored in encrypted app storage (Keystore-protected key), NOT generated inside
/// hardware (StrongBox/TEE) and NOT attested. See docs/SECURITY.md "Attestation".
class DeviceKeys {
  DeviceKeys(this._vault, {Ecdsa? algorithm})
      : _algo = algorithm ??
            (kIsWeb
                ? Ecdsa.p256(Sha256())
                : Platform.isAndroid
                    ? AndroidEcdsa()
                    : FlutterEcdsa.p256(Sha256()));
  final KeyVault _vault;
  final Ecdsa _algo;

  static const _kD = 'dev_key_d', _kX = 'dev_key_x', _kY = 'dev_key_y';
  // ASN.1 prefix of a P-256 SubjectPublicKeyInfo followed by the uncompressed point 0x04||X||Y.
  static const _spkiPrefix = <int>[0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04];

  Future<bool> hasKey() async => (await _vault.read(_kD)) != null;

  Future<String> installationId() async {
    if (Platform.isAndroid) {
      final id = await AndroidEcdsa.installationId();
      return base64Url.encode((await Sha256().hash(utf8.encode(id))).bytes).replaceAll('=', '');
    }
    return randomNonce();
  }

  Future<DeviceIdentity> createKey() async {
    final pair = await _algo.newKeyPair();
    final data = await pair.extract();
    await _vault.write(_kD, base64Encode(data.d));
    await _vault.write(_kX, base64Encode(data.x));
    await _vault.write(_kY, base64Encode(data.y));
    return _identity(Uint8List.fromList(data.x), Uint8List.fromList(data.y));
  }

  Future<DeviceIdentity?> identity() async {
    final x = await _vault.read(_kX), y = await _vault.read(_kY);
    if (x == null || y == null) return null;
    return _identity(base64Decode(x), base64Decode(y));
  }

  Future<void> deleteKey() async {
    await _vault.delete(_kD);
    await _vault.delete(_kX);
    await _vault.delete(_kY);
  }

  Future<String> sign(String message) async {
    final d = await _vault.read(_kD), x = await _vault.read(_kX), y = await _vault.read(_kY);
    if (d == null || x == null || y == null) throw StateError('no-device-key');
    final pair = EcKeyPairData(d: base64Decode(d), x: base64Decode(x), y: base64Decode(y), type: KeyPairType.p256);
    final sig = await _algo.sign(utf8.encode(message), keyPair: pair);
    return base64Encode(sig.bytes); // server accepts raw r||s (64 B) or DER
  }

  Future<String> signEnrollment({required String universityId, required String challenge}) async {
    final id = await identity();
    if (id == null) throw StateError('no-device-key');
    return sign(enrollmentProofMessage(universityId: universityId, publicKey: id.publicKeyB64, challenge: challenge));
  }

  Future<String> signResume({required String universityId, required String challenge}) =>
      sign(resumeProofMessage(universityId: universityId, challenge: challenge));

  Future<({String signature, String nonce, String keyId})> signAttendance({required String userId, required String token}) async {
    final id = await identity();
    if (id == null) throw StateError('no-device-key');
    final nonce = randomNonce();
    final sig = await sign(attendanceProofMessage(keyId: id.keyId, userId: userId, token: token, nonce: nonce));
    return (signature: sig, nonce: nonce, keyId: id.keyId);
  }

  Future<DeviceIdentity> _identity(List<int> x, List<int> y) async {
    final spki = Uint8List.fromList([..._spkiPrefix, ...x, ...y]);
    final hash = await Sha256().hash(spki);
    final hex = hash.bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    return DeviceIdentity(base64Encode(spki), hex);
  }
}

/// 24 random bytes from the OS CSPRNG, base64url (matches the server's [A-Za-z0-9_-]{16,64}).
String randomNonce([Random? rng]) {
  final r = rng ?? Random.secure();
  final bytes = List<int>.generate(24, (_) => r.nextInt(256));
  return base64Url.encode(bytes).replaceAll('=', '');
}
