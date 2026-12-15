import 'dart:io' show Platform;
import 'api_client.dart';
import 'device_keys.dart';

/// Student identity: university ID + a key that lives on this phone. There is no password.
///  - first sign-up ("claim"): name + department + new key, proved by signing a server challenge
///  - every later start ("resume"): the stored key signs a challenge; the student retypes nothing
///  - new phone ("replace"): only after a teacher approved a replacement request
class AuthService {
  AuthService(this.api, this.keys, this.vault, {String? platform}) : _platform = platform;
  final ApiClient api;
  final DeviceKeys keys;
  final KeyVault vault;
  final String? _platform;
  static const _kUid = 'university_id';
  static const _kInstallationId = 'installation_id';
  static const _kBindingConfirmed = 'installation_binding_confirmed';

  String get platform => _platform ?? (Platform.isIOS ? 'ios' : 'android');

  Future<String?> storedUniversityId() => vault.read(_kUid);
  Future<bool> hasInstallationBinding() async => await vault.read(_kBindingConfirmed) == 'true';
  Future<Map<String, dynamic>> previewUniversityId(String universityId) =>
      api.deviceChallenge(universityId.trim());

  Future<bool> consumeApprovedAccountSwitch() async {
    final uid = await vault.read(_kUid);
    if (uid == null) return false;
    final approved = await api.consumeAccountSwitchApproval(uid, await _installationId());
    if (!approved) return false;
    await vault.delete(_kUid);
    await vault.delete(_kBindingConfirmed);
    await keys.deleteKey();
    return true;
  }

  Future<String> _installationId() async {
    final stored = await vault.read(_kInstallationId);
    if (stored != null) return stored;
    final id = await keys.installationId();
    await vault.write(_kInstallationId, id);
    return id;
  }

  /// Returns the new bearer token. Throws [ApiException]. Codes added by this class:
  ///  NAME_REQUIRED / DEPARTMENT_REQUIRED (client-side checks before a first sign-up),
  ///  DEVICE_ALREADY_REGISTERED (the ID is bound to another phone: ask the teacher to allow this one).
  Future<String> signIn({required String universityId, String? name, String? department, String? nameSource, bool silent = false}) async {
    final uid = universityId.trim();
    final stored = await vault.read(_kUid);
    if (stored != null && stored.toLowerCase() != uid.toLowerCase()) {
      throw ApiException(409, 'PHONE_ALREADY_LINKED', 'This phone is already linked to another student account.');
    }
    final installationId = await _installationId();
    final ch = await api.deviceChallenge(uid);
    final mode = ch['mode'] as String;
    final challenge = ch['challenge'] as String;

    if (mode == 'resume') {
      final stored = await vault.read(_kUid);
      if (!await keys.hasKey() || stored == null || stored.toLowerCase() != uid.toLowerCase()) {
        throw ApiException(409, 'DEVICE_ALREADY_REGISTERED', 'registered on another phone');
      }
      final res = await api.deviceComplete({'university_id': uid, 'challenge': challenge, 'signature': await keys.signResume(universityId: uid, challenge: challenge), 'installation_id': installationId});
      await vault.write(_kUid, uid);
      await vault.write(_kBindingConfirmed, 'true');
      return res['token'] as String;
    }

    // A silent re-login must never enroll a key: after a teacher approves a replacement, only an explicit sign-in may do that.
    if (silent) throw ApiException(401, 'SESSION_EXPIRED', 'sign in again');
    final cleanName = name?.trim() ?? '';
    if (mode == 'claim') {
      if (cleanName.isEmpty) throw ApiException(400, 'NAME_REQUIRED', 'name required');
      if (department == null || department.isEmpty) throw ApiException(400, 'DEPARTMENT_REQUIRED', 'department required');
    }
    final identity = await keys.createKey(); // fresh key pair; the private key never leaves secure storage
    try {
      final res = await api.deviceComplete({
        'university_id': uid,
        'challenge': challenge,
        'installation_id': installationId,
        if (mode == 'claim') 'name': cleanName,
        if (mode == 'claim') 'department': department,
        if (mode == 'claim' && nameSource != null) 'name_source': nameSource,
        'public_key': identity.publicKeyB64,
        'platform': platform,
        'signature': await keys.signEnrollment(universityId: uid, challenge: challenge),
      });
      await vault.write(_kUid, uid);
      await vault.write(_kBindingConfirmed, 'true');
      return res['token'] as String;
    } catch (_) {
      await keys.deleteKey(); // never keep a key the server did not accept
      rethrow;
    }
  }

  /// Silent re-login after SESSION_EXPIRED. Returns null if this phone has no stored identity.
  Future<String?> silentResume() async {
    final uid = await vault.read(_kUid);
    if (uid == null || !await keys.hasKey()) return null;
    return signIn(universityId: uid, silent: true);
  }
}
