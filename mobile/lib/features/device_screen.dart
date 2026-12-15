import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/i18n.dart';
import 'widgets.dart';

class DeviceScreen extends StatefulWidget {
  const DeviceScreen({super.key, required this.api, required this.onChanged});
  final ApiClient api;
  final VoidCallback onChanged;
  @override
  State<DeviceScreen> createState() => _DeviceScreenState();
}

class _DeviceScreenState extends State<DeviceScreen> {
  final _reason = TextEditingController();
  bool _busy = false;
  String? _errorCode;
  String? _info;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _requestChange() async {
    if (_reason.text.trim().isEmpty) return;
    setState(() { _busy = true; _errorCode = null; _info = null; });
    try {
      await widget.api.requestDeviceChange(_reason.text.trim());
      _reason.clear();
      if (mounted) setState(() => _info = context.t('requestSent'));
      widget.onChanged();
    } on ApiException catch (e) {
      if (mounted) setState(() => _errorCode = e.code);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    return ListView(padding: const EdgeInsets.all(16), children: [
      if (_errorCode != null) ErrorBanner(app.err(_errorCode!)),
      if (_info != null) Card(color: Colors.green.shade50, child: Padding(padding: const EdgeInsets.all(12), child: Text(_info!))),
      AsyncSection<Map<String, dynamic>>(
        load: widget.api.deviceStatus,
        builder: (context, d) {
          final device = d['device'] as Map<String, dynamic>?;
          final requests = (d['requests'] as List<dynamic>).cast<Map<String, dynamic>>();
          final hasApproved = requests.any((r) => r['status'] == 'approved');
          final hasPending = requests.any((r) => r['status'] == 'pending');
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(app.t('deviceStatus'), style: Theme.of(context).textTheme.titleMedium),
            Card(child: ListTile(
              leading: Icon(device != null ? Icons.verified_user : Icons.phonelink_erase, color: device != null ? Colors.green : Colors.orange),
              title: Text(device != null ? app.t('deviceRegistered') : app.t('deviceNone')),
              subtitle: device != null ? Text('${(device['platform'] as String).toUpperCase()} · ${app.dt(device['registered_at'] as int)}') : null,
            )),
            if (hasApproved) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(app.t('approvedHint'))),
            if (hasPending) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(app.t('pendingHint'))),
            const SizedBox(height: 24),
            if (!hasPending && !hasApproved) ...[
              Text(app.t('requestReplacement'), style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 8),
              TextField(controller: _reason, maxLength: 500, decoration: InputDecoration(labelText: app.t('reason'), border: const OutlineInputBorder())),
              FilledButton.tonal(onPressed: _busy ? null : _requestChange, child: Text(app.t('submit'))),
              const SizedBox(height: 24),
            ],
            Text(app.t('requests'), style: Theme.of(context).textTheme.titleMedium),
            if (requests.isEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(app.t('noData'))),
            for (final r in requests)
              Card(child: ListTile(title: Text(r['reason'] as String), subtitle: Text(app.dt(r['created_at'] as int)), trailing: Text(app.t(r['status'] as String)))),
          ]);
        },
      ),
    ]);
  }
}
