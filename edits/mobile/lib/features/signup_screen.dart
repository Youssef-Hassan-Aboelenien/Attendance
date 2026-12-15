import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/auth_service.dart';
import '../core/i18n.dart';
import 'widgets.dart';

/// First screen. First time: enter university ID + name (Arabic or English) + department. Afterwards the app signs in
/// silently, so this screen is only seen again on a new phone or after a registration reset.
class SignUpScreen extends StatefulWidget {
  const SignUpScreen({super.key, required this.api, required this.auth, required this.onSignedIn, this.bannerCode});
  final ApiClient api;
  final AuthService auth;
  final Future<void> Function(String token) onSignedIn;
  final String? bannerCode;
  @override
  State<SignUpScreen> createState() => _SignUpScreenState();
}

class _SignUpScreenState extends State<SignUpScreen> {
  final _id = TextEditingController();
  final _name = TextEditingController();
  final _reason = TextEditingController();
  List<Map<String, dynamic>> _depts = const [];
  bool _deptsFailed = false;
  String? _dept;
  bool _busy = false;
  String? _error;
  String? _detail; // technical text of an unexpected on-phone error, so it is never a silent failure
  String? _info;

  static const _needsReplacement = {'DEVICE_ALREADY_REGISTERED', 'REPLACEMENT_NOT_APPROVED'};

  @override
  void initState() {
    super.initState();
    _loadDepts();
  }

  Future<void> _loadDepts() async {
    try {
      final d = await widget.api.departments();
      if (mounted) setState(() { _depts = d; _deptsFailed = false; });
    } catch (_) {
      if (mounted) setState(() => _deptsFailed = true);
    }
  }

  @override
  void dispose() {
    _id.dispose();
    _name.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_id.text.trim().isEmpty) return;
    setState(() { _busy = true; _error = null; _detail = null; _info = null; });
    try {
      final token = await widget.auth.signIn(universityId: _id.text, name: _name.text, department: _dept);
      await widget.onSignedIn(token);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.code);
    } catch (e) {
      // Anything that is not an API error (secure storage, key generation, ...) used to be swallowed: show it.
      if (mounted) setState(() { _error = 'LOCAL'; _detail = e.toString(); });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendRequest() async {
    if (_reason.text.trim().isEmpty || _id.text.trim().isEmpty) return;
    setState(() { _busy = true; _error = null; _info = null; });
    try {
      await widget.api.replacementRequest(_id.text.trim(), _reason.text.trim());
      _reason.clear();
      if (mounted) setState(() => _info = context.t('requestSent'));
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.code);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    final msgCode = _error ?? widget.bannerCode;
    return Scaffold(
      appBar: AppBar(title: Text(app.t('appName')), actions: const [LangButton()]),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(app.t('signUpIntro'), style: Theme.of(context).textTheme.bodyMedium),
              const SizedBox(height: 16),
              if (msgCode != null) ...[ErrorBanner(_detail != null && msgCode == _error ? '${app.err(msgCode)}\n$_detail' : app.err(msgCode)), const SizedBox(height: 12)],
              if (_info != null) ...[Card(color: Colors.green.shade50, child: Padding(padding: const EdgeInsets.all(12), child: Text(_info!))), const SizedBox(height: 12)],
              TextField(controller: _id, textDirection: TextDirection.ltr, autocorrect: false, keyboardType: TextInputType.visiblePassword, decoration: InputDecoration(labelText: app.t('universityId'), border: const OutlineInputBorder())),
              const SizedBox(height: 12),
              // Free text, any script: Arabic and English names are both accepted by the server.
              TextField(controller: _name, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: app.t('fullName'), helperText: app.t('firstTimeOnly'), border: const OutlineInputBorder())),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                value: _dept, // `value` (not initialValue) works on older Flutter SDKs too
                isExpanded: true,
                decoration: InputDecoration(labelText: app.t('department'), border: const OutlineInputBorder()),
                items: [for (final d in _depts) DropdownMenuItem(value: d['code'] as String, child: Text(app.lang == 'ar' ? d['name_ar'] as String : d['name_en'] as String))],
                onChanged: (v) => setState(() => _dept = v),
              ),
              if (_deptsFailed) TextButton(onPressed: _loadDepts, child: Text(app.t('retry'))),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(app.t('continue'))),
              if (_needsReplacement.contains(_error)) ...[
                const Divider(height: 32),
                Text(app.t('requestReplacement'), style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 8),
                TextField(controller: _reason, maxLength: 500, decoration: InputDecoration(labelText: app.t('reason'), border: const OutlineInputBorder())),
                FilledButton.tonal(onPressed: _busy ? null : _sendRequest, child: Text(app.t('submit'))),
              ],
            ]),
          ),
        ),
      ),
    );
  }
}
