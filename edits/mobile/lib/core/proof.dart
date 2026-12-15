/// Canonical strings the phone signs. They MUST stay byte-identical to backend/src/lib/deviceProof.ts.
String attendanceProofMessage({required String keyId, required String userId, required String token, required String nonce}) =>
    ['ATT-PROOF-v1', keyId, userId, token, nonce].join('|');

/// First sign-up / new-phone enrollment. The university ID is lower-cased exactly like the backend does.
String enrollmentProofMessage({required String universityId, required String publicKey, required String challenge}) =>
    ['ATT-ENROLL-v1', universityId.toLowerCase(), publicKey, challenge].join('|');

/// Silent sign-in from the already-registered phone.
String resumeProofMessage({required String universityId, required String challenge}) =>
    ['ATT-RESUME-v1', universityId.toLowerCase(), challenge].join('|');
