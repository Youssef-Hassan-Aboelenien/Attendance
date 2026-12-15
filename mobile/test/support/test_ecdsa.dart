import 'package:cryptography/cryptography.dart';

class TestEcdsa extends Ecdsa {
  TestEcdsa() : super.constructor();

  @override
  final KeyPairType keyPairType = KeyPairType.p256;

  @override
  final HashAlgorithm hashAlgorithm = Sha256();

  @override
  Future<EcKeyPair> newKeyPair() async => _keyPair();

  @override
  Future<EcKeyPair> newKeyPairFromSeed(List<int> seed) async => _keyPair();

  @override
  Future<Signature> sign(List<int> message, {required KeyPair keyPair}) async {
    final digest = await hashAlgorithm.hash(message);
    final publicKey = await keyPair.extractPublicKey();
    return Signature([...digest.bytes, ...digest.bytes], publicKey: publicKey);
  }

  @override
  Future<bool> verify(List<int> message, {required Signature signature}) async {
    final digest = await hashAlgorithm.hash(message);
    final expected = [...digest.bytes, ...digest.bytes];
    if (signature.bytes.length != expected.length) return false;
    for (var i = 0; i < expected.length; i++) {
      if (signature.bytes[i] != expected[i]) return false;
    }
    return true;
  }

  EcKeyPair _keyPair() => EcKeyPairData(
        d: List<int>.filled(32, 1),
        x: List<int>.filled(32, 2),
        y: List<int>.filled(32, 3),
        type: KeyPairType.p256,
      );
}
