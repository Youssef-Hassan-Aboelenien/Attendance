/// Client-side *format* validation only. The server independently verifies signature, expiry,
/// lecture state, enrollment and device proof; this just avoids sending obvious non-attendance QR codes.
class QrPayload {
  QrPayload._(this.token);
  final String token;

  static final RegExp _format = RegExp(r'^ATT1\.[A-Za-z0-9_-]{20,400}\.[A-Za-z0-9_-]{43}$');

  /// Returns null when [raw] is not an attendance token.
  static QrPayload? tryParse(String? raw) {
    if (raw == null) return null;
    final value = raw.trim();
    if (value.length > 600 || !_format.hasMatch(value)) return null;
    return QrPayload._(value);
  }
}
