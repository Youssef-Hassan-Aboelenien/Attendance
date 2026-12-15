import 'package:attendance_student/core/proof.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('attendance proof message matches the backend canonical format', () {
    expect(attendanceProofMessage(keyId: 'k', userId: 'u', token: 'ATT1.x.y', nonce: 'n'), 'ATT-PROOF-v1|k|u|ATT1.x.y|n');
  });
  test('enrollment proof message matches the backend (ID lower-cased)', () {
    expect(enrollmentProofMessage(universityId: 'AB-12', publicKey: 'pk', challenge: 'c'), 'ATT-ENROLL-v1|ab-12|pk|c');
  });
  test('resume proof message matches the backend (ID lower-cased)', () {
    expect(resumeProofMessage(universityId: 'AB-12', challenge: 'c'), 'ATT-RESUME-v1|ab-12|c');
  });
}
