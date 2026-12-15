/// Stops the camera's frame-by-frame callbacks from becoming repeated network requests.
///  * only one submission can be in flight;
///  * the same code is ignored for [cooldown] after it was handled (a user may rescan after a failure
///    by waiting, or by explicitly calling [reset]).
class ScanGate {
  ScanGate({this.cooldown = const Duration(seconds: 3), DateTime Function()? now}) : _now = now ?? DateTime.now;

  final Duration cooldown;
  final DateTime Function() _now;
  bool _busy = false;
  String? _lastCode;
  DateTime? _lastAt;

  bool get busy => _busy;

  /// Returns true when the caller may submit [code]; the caller MUST then call [finish].
  bool tryBegin(String code) {
    if (_busy) return false;
    final at = _lastAt;
    if (_lastCode == code && at != null && _now().difference(at) < cooldown) return false;
    _busy = true;
    _lastCode = code;
    _lastAt = _now();
    return true;
  }

  void finish() {
    _busy = false;
    _lastAt = _now();
  }

  /// "Scan again" button: forget the last code so it can be retried immediately.
  void reset() {
    _busy = false;
    _lastCode = null;
    _lastAt = null;
  }
}
