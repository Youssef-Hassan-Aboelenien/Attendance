import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../core/api_client.dart';
import '../core/device_keys.dart';
import '../core/i18n.dart';
import '../core/qr_payload.dart';
import '../core/scan_gate.dart';
import 'widgets.dart';

enum _Phase { scanning, sending, success, failure }

/// Real camera scanner (mobile_scanner). The backend decides validity; this screen only
/// parses the format, builds the device proof, submits once, and shows the server's answer.
class ScannerScreen extends StatefulWidget {
  const ScannerScreen({super.key, required this.api, required this.keys, required this.userId});
  final ApiClient api;
  final DeviceKeys keys;
  final String userId;
  @override
  State<ScannerScreen> createState() => _ScannerScreenState();
}

class _ScannerScreenState extends State<ScannerScreen> {
  final ScanGate _gate = ScanGate();
  _Phase _phase = _Phase.scanning;
  String? _errorCode;
  int _scannerGeneration = 0;

  Future<void> _onDetect(BarcodeCapture capture) async {
    if (!mounted || _phase != _Phase.scanning) return;
    final raw = capture.barcodes.isEmpty ? null : capture.barcodes.first.rawValue;
    if (raw == null) return;
    final payload = QrPayload.tryParse(raw);
    if (payload == null) {
      if (_gate.tryBegin(raw)) { // show the "not an attendance QR" message once per cooldown
        _gate.finish();
        _fail('QR_MALFORMED');
      }
      return;
    }
    if (!_gate.tryBegin(payload.token)) return; // already sending, or same code just handled
    setState(() => _phase = _Phase.sending);
    try {
      final proof = await widget.keys.signAttendance(userId: widget.userId, token: payload.token);
      await widget.api.submitAttendance(token: payload.token, nonce: proof.nonce, signature: proof.signature, keyId: proof.keyId);
      if (mounted) setState(() => _phase = _Phase.success);
    } on ApiException catch (e) {
      _fail(e.code);
    } on StateError {
      _fail('NO_KEY');
    } finally {
      _gate.finish();
    }
  }

  void _fail(String code) {
    if (!mounted) return;
    setState(() { _phase = _Phase.failure; _errorCode = code; });
  }

  void _scanAgain() {
    _gate.reset();
    setState(() {
      _phase = _Phase.scanning;
      _errorCode = null;
      _scannerGeneration++;
    });
  }

  void _retryCamera() {
    setState(() => _scannerGeneration++);
  }

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    return Scaffold(
      appBar: AppBar(title: AppBrandTitle(app.t('scan'))),
      body: switch (_phase) {
        _Phase.success => _result(Icons.check_circle, Colors.green, app.t('success'), null, done: true),
        _Phase.failure => _result(Icons.cancel, Colors.red, app.t('failed'), app.err(_errorCode ?? 'UNKNOWN')),
        _ => _camera(app),
      },
    );
  }

  Widget _camera(AppState app) => MobileScanner(
        key: ValueKey(_scannerGeneration),
        onDetect: _onDetect,
        errorBuilder: (context, error) {
          final denied =
              error.errorCode == MobileScannerErrorCode.permissionDenied;
          final details = error.errorDetails?.message ??
              error.errorDetails?.code ??
              error.errorCode.message;

          return Container(
            color: Theme.of(context).colorScheme.surface,
            alignment: Alignment.center,
            padding: const EdgeInsets.all(24),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.no_photography, size: 56),
              const SizedBox(height: 12),
              Text(
                denied ? app.t('cameraDenied') : app.t('cameraError'),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
              SelectableText(
                '${error.errorCode.name}: $details',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: _retryCamera,
                child: Text(app.t('retry')),
              ),
            ]),
          );
        },
        overlayBuilder: (context, constraints) => Stack(
          fit: StackFit.expand,
          children: [
            Center(
              child: Container(
                width: 260,
                height: 260,
                decoration: BoxDecoration(
                  border: Border.all(color: Colors.white, width: 3),
                  borderRadius: BorderRadius.circular(16),
                ),
              ),
            ),
            Positioned(
              left: 16,
              right: 16,
              bottom: 32,
              child: Card(
                color: Colors.black54,
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: _phase == _Phase.sending
                      ? Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            ),
                            const SizedBox(width: 12),
                            Text(
                              app.t('sending'),
                              style: const TextStyle(color: Colors.white),
                            ),
                          ],
                        )
                      : Text(
                          app.t('scanning'),
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Colors.white),
                        ),
                ),
              ),
            ),
          ],
        ),
      );

  Widget _result(IconData icon, Color color, String title, String? detail, {bool done = false}) => Center(
        child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 96, color: color),
          const SizedBox(height: 16),
          Text(title, style: Theme.of(context).textTheme.headlineSmall, textAlign: TextAlign.center),
          if (detail != null) ...[const SizedBox(height: 8), Text(detail, textAlign: TextAlign.center)],
          const SizedBox(height: 24),
          if (!done) FilledButton.icon(onPressed: _scanAgain, icon: const Icon(Icons.qr_code_scanner), label: Text(context.t('scanAgain'))),
          if (done) FilledButton(onPressed: () => Navigator.of(context).pop(), child: Text(context.t('ok'))),
        ])),
      );
}
