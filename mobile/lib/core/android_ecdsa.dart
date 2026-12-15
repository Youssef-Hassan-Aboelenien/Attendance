import 'package:cryptography/cryptography.dart';
import 'package:flutter/services.dart';

class AndroidEcdsa extends Ecdsa {
  AndroidEcdsa() : super.constructor();

  static const _channel = MethodChannel('attendance_crypto');

  static Future<String> installationId() async {
    final id = await _channel.invokeMethod<String>('installationId');
    if (id == null || id.isEmpty) {
      throw StateError('Android did not return an installation ID');
    }
    return id;
  }

  @override
  final KeyPairType keyPairType = KeyPairType.p256;

  @override
  final HashAlgorithm hashAlgorithm = Sha256();

  @override
  Future<EcKeyPair> newKeyPair() async {
    final result = await _channel.invokeMapMethod<String, Uint8List>('generateKeyPair');
    if (result == null) throw StateError('Android did not return an ECDSA key pair');
    return EcKeyPairData(
      d: result['d']!,
      x: result['x']!,
      y: result['y']!,
      type: keyPairType,
    );
  }

  @override
  Future<EcKeyPair> newKeyPairFromSeed(List<int> seed) =>
      Future.error(UnsupportedError('Android ECDSA does not support seeded key generation'));

  @override
  Future<Signature> sign(List<int> message, {required KeyPair keyPair}) async {
    final extracted = await keyPair.extract();
    if (extracted is! EcKeyPairData) {
      throw ArgumentError.value(keyPair, 'keyPair', 'Expected a P-256 key pair');
    }
    final result = await _channel.invokeMethod<Uint8List>('sign', {
      'd': Uint8List.fromList(extracted.d),
      'message': Uint8List.fromList(message),
    });
    if (result == null) throw StateError('Android did not return an ECDSA signature');
    return Signature(result, publicKey: await extracted.extractPublicKey());
  }

  @override
  Future<bool> verify(List<int> message, {required Signature signature}) async {
    final publicKey = signature.publicKey;
    if (publicKey is! EcPublicKey) {
      throw ArgumentError.value(signature, 'signature', 'Expected a P-256 public key');
    }
    return await _channel.invokeMethod<bool>('verify', {
          'x': Uint8List.fromList(publicKey.x),
          'y': Uint8List.fromList(publicKey.y),
          'message': Uint8List.fromList(message),
          'signature': Uint8List.fromList(signature.bytes),
        }) ??
        false;
  }
}
