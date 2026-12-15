import 'dart:async';
import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../core/api_client.dart';
import '../core/device_keys.dart';
import '../core/i18n.dart';
import '../core/qr_payload.dart';
import '../core/scan_gate.dart';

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

class _ScannerScreenState extends State<ScannerScreen> with WidgetsBindingObserver {
  late final MobileScannerController _controller = MobileScannerController(
    formats: const [BarcodeFormat.qrCode],
    detectionSpeed: DetectionSpeed.noDuplicates, // plus ScanGate below (belt and braces)
    facing: CameraFacing.back,
  );
  final ScanGate _gate = ScanGate();
  _Phase _phase = _Phase.scanning;
  String? _errorCode;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  // Release the camera when the app is backgrounded; resume when it returns.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!_controller.value.hasCameraPermission) return;
    switch (state) {
      case AppLifecycleState.resumed:
        if (_phase == _Phase.scanning) unawaited(_controller.start());
      case AppLifecycleState.inactive:
      case AppLifecycleState.paused:
      case AppLifecycleState.hidden:
      case AppLifecycleState.detached:
        unawaited(_controller.stop());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_controller.dispose()); // releases the camera
    super.dispose();
  }

  Future<void> _onDetect(BarcodeCapture capture) async {
    if (_phase != _Phase.scanning) return;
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
    unawaited(_controller.stop());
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
    unawaited(_controller.stop());
  }

  Future<void> _scanAgain() async {
    _gate.reset();
    setState(() { _phase = _Phase.scanning; _errorCode = null; });
    await _controller.start();
  }

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    return Scaffold(
      appBar: AppBar(title: Text(app.t('scan'))),
      body: switch (_phase) {
        _Phase.success => _result(Icons.check_circle, Colors.green, app.t('success'), null, done: true),
        _Phase.failure => _result(Icons.cancel, Colors.red, app.t('failed'), app.err(_errorCode ?? 'UNKNOWN')),
        _ => _camera(app),
      },
    );
  }

  Widget _camera(AppState app) => Stack(fit: StackFit.expand, children: [
        MobileScanner(controller: _controller, onDetect: _onDetect),
        // Permission / camera errors are read from the controller state (no version-specific builder API).
        ValueListenableBuilder<MobileScannerState>(
          valueListenable: _controller,
          builder: (context, state, _) {
            final error = state.error;
            if (error == null) return const SizedBox.shrink();
            final denied = error.errorCode == MobileScannerErrorCode.permissionDenied;
            return Container(
              color: Theme.of(context).colorScheme.surface,
              alignment: Alignment.center,
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                const Icon(Icons.no_photography, size: 56),
                const SizedBox(height: 12),
                Text(denied ? app.t('cameraDenied') : app.t('cameraError'), textAlign: TextAlign.center),
                const SizedBox(height: 12),
                FilledButton(onPressed: () => unawaited(_controller.start()), child: Text(app.t('retry'))),
              ]),
            );
          },
        ),
        // Scanning frame
        Center(child: Container(width: 260, height: 260, decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 3), borderRadius: BorderRadius.circular(16)))),
        Positioned(left: 16, right: 16, bottom: 32, child: Card(color: Colors.black54, child: Padding(padding: const EdgeInsets.all(12), child: _phase == _Phase.sending
            ? Row(mainAxisAlignment: MainAxisAlignment.center, children: [const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)), const SizedBox(width: 12), Text(app.t('sending'), style: const TextStyle(color: Colors.white))])
            : Text(app.t('scanning'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white))))),
      ]);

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
