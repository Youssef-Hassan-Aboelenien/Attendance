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
  Map<String, dynamic>? _review;
  String _nameSource = 'roster';
  String? _lockedId;
  String? _error;
  String? _detail;
  String? _info;

  static const _needsReplacement = {'DEVICE_ALREADY_REGISTERED', 'REPLACEMENT_NOT_APPROVED'};

  @override
  void initState() {
    super.initState();
    _loadStoredIdentity();
    _loadDepts();
  }

  Future<void> _loadStoredIdentity() async {
    final id = await widget.auth.storedUniversityId();
    if (mounted && id != null) {
      setState(() {
        _lockedId = id;
        _id.text = id;
      });
    }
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
      if (_review == null) {
        final preview = await widget.auth.previewUniversityId(_id.text);
        if (preview['mode'] == 'claim') {
          final rosterName = (preview['roster_name'] as String?)?.trim();
          if (_dept == null) throw ApiException(400, 'DEPARTMENT_REQUIRED', 'department required');
          if ((rosterName == null || rosterName.isEmpty) && _name.text.trim().isEmpty) {
            throw ApiException(400, 'NAME_REQUIRED', 'name required');
          }
          setState(() {
            _review = preview;
            _nameSource = rosterName == null || rosterName.isEmpty ? 'entered' : 'roster';
          });
        } else {
          final token = await widget.auth.signIn(universityId: _id.text, name: _name.text, department: _dept);
          await widget.onSignedIn(token);
        }
      } else {
        final rosterName = (_review!['roster_name'] as String?)?.trim();
        final useRosterName = rosterName != null && rosterName.isNotEmpty && _nameSource == 'roster';
        final selectedName = useRosterName ? rosterName : _name.text.trim();
        if (selectedName.isEmpty) throw ApiException(400, 'NAME_REQUIRED', 'name required');
        if (_dept == null) throw ApiException(400, 'DEPARTMENT_REQUIRED', 'department required');
        final token = await widget.auth.signIn(
          universityId: _id.text,
          name: selectedName,
          department: _dept,
          nameSource: useRosterName ? 'roster' : 'entered',
        );
        await widget.onSignedIn(token);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.code);
    } catch (e) {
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
    final reviewing = _review != null;
    final rosterName = (_review?['roster_name'] as String?)?.trim();
    var departmentName = _dept ?? '—';
    for (final department in _depts) {
      if (department['code'] == _dept) {
        departmentName = app.lang == 'ar' ? department['name_ar'] as String : department['name_en'] as String;
        break;
      }
    }
    return Scaffold(
      appBar: AppBar(title: AppBrandTitle(app.t('appName')), actions: const [LangButton()]),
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
              TextField(controller: _id, readOnly: _lockedId != null || reviewing, textDirection: TextDirection.ltr, autocorrect: false, keyboardType: TextInputType.visiblePassword, decoration: InputDecoration(labelText: app.t('universityId'), helperText: _lockedId != null ? app.t('accountLocked') : null, border: const OutlineInputBorder())),
              const SizedBox(height: 12),
              if (!reviewing) ...[
                // Free text, any script: Arabic and English names are both accepted by the server.
                TextField(controller: _name, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: app.t('fullName'), helperText: app.t('firstTimeOnly'), border: const OutlineInputBorder())),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: _dept,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: app.t('department'), border: const OutlineInputBorder()),
                  items: [for (final d in _depts) DropdownMenuItem(value: d['code'] as String, child: Text(app.lang == 'ar' ? d['name_ar'] as String : d['name_en'] as String))],
                  onChanged: (v) => setState(() => _dept = v),
                ),
                if (_deptsFailed) TextButton(onPressed: _loadDepts, child: Text(app.t('retry'))),
                const SizedBox(height: 16),
                FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(app.t('reviewRegistration'))),
              ] else ...[
                Card(
                  color: Theme.of(context).colorScheme.surfaceContainerHighest,
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Text(app.t('reviewBeforeLink'), style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 8),
                      Text('${app.t('universityId')}: ${_id.text}', textDirection: TextDirection.ltr),
                      Text('${app.t('department')}: $departmentName'),
                      if (rosterName != null && rosterName.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        Text(app.t('whichNameIsAccurate')),
                        Wrap(spacing: 8, runSpacing: 4, children: [
                          ChoiceChip(
                            selected: _nameSource == 'roster',
                            label: Text(app.t('teacherRecordedName')),
                            onSelected: (_) => setState(() => _nameSource = 'roster'),
                          ),
                          ChoiceChip(
                            selected: _nameSource == 'entered',
                            label: Text(app.t('nameEnteredByStudent')),
                            onSelected: (_) => setState(() => _nameSource = 'entered'),
                          ),
                        ]),
                        if (_nameSource == 'roster')
                          ListTile(
                            contentPadding: EdgeInsets.zero,
                            leading: const Icon(Icons.badge_outlined),
                            title: Text(rosterName),
                          ),
                        if (_nameSource == 'entered') ...[
                          const SizedBox(height: 8),
                          TextField(controller: _name, autofocus: true, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: app.t('fullName'), border: const OutlineInputBorder())),
                        ],
                      ] else ...[
                        const SizedBox(height: 8),
                        Text('${app.t('fullName')}: ${_name.text.trim()}'),
                        Text(app.t('nameCanBeCorrectedBeforeLink')),
                      ],
                    ]),
                  ),
                ),
                const SizedBox(height: 12),
                Row(children: [
                  Expanded(child: OutlinedButton(
                    onPressed: _busy ? null : () => setState(() { _review = null; _error = null; }),
                    child: Text(app.t('backAndEdit')),
                  )),
                  const SizedBox(width: 12),
                  Expanded(child: FilledButton(
                    onPressed: _busy ? null : _submit,
                    child: _busy
                        ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                        : Text(app.t('confirmAndLinkPhone')),
                  )),
                ]),
              ],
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
