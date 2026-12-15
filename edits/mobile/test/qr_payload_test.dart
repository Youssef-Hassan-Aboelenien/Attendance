import 'package:attendance_student/core/qr_payload.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  // Same shape the backend issues: ATT1.<base64url JSON>.<43-char base64url HMAC>
  final good = 'ATT1.${'A' * 80}.${'B' * 43}';

  test('accepts a well-formed attendance token', () {
    expect(QrPayload.tryParse(good)?.token, good);
    expect(QrPayload.tryParse('  $good\n')?.token, good); // trims scanner whitespace
  });

  test('rejects non-attendance and malformed content', () {
    for (final bad in ['', 'hello', 'https://example.com', 'ATT2.${'A' * 80}.${'B' * 43}', 'ATT1.short.${'B' * 43}', 'ATT1.${'A' * 80}.${'B' * 10}', 'ATT1.${'A' * 80}.${'B' * 43}.extra', 'ATT1.${'!' * 80}.${'B' * 43}']) {
      expect(QrPayload.tryParse(bad), isNull, reason: bad);
    }
    expect(QrPayload.tryParse(null), isNull);
    expect(QrPayload.tryParse('ATT1.${'A' * 600}.${'B' * 43}'), isNull); // over-long
  });
}
