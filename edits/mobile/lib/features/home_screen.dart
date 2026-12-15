import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/device_keys.dart';
import '../core/i18n.dart';
import 'device_screen.dart';
import 'history_screen.dart';
import 'scanner_screen.dart';
import 'widgets.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.api, required this.keys, required this.onLogout});
  final ApiClient api;
  final DeviceKeys keys;
  final Future<void> Function() onLogout;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  int _refresh = 0; // bump to reload the tabs after scanning/registering

  @override
  Widget build(BuildContext context) {
    final pages = <Widget>[
      _Dashboard(key: ValueKey('d$_refresh'), api: widget.api, keys: widget.keys, onChanged: () => setState(() => _refresh++)),
      HistoryScreen(key: ValueKey('h$_refresh'), api: widget.api),
      DeviceScreen(key: ValueKey('v$_refresh'), api: widget.api, onChanged: () => setState(() => _refresh++)),
    ];
    return Scaffold(
      appBar: AppBar(title: Text(context.t('appName')), actions: [
        const LangButton(),
        IconButton(tooltip: context.t('signOut'), icon: const Icon(Icons.logout), onPressed: () => widget.onLogout()),
      ]),
      body: pages[_tab],
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          NavigationDestination(icon: const Icon(Icons.home_outlined), label: context.t('home')),
          NavigationDestination(icon: const Icon(Icons.history), label: context.t('history')),
          NavigationDestination(icon: const Icon(Icons.phone_android), label: context.t('device')),
        ],
      ),
    );
  }
}

class _Dashboard extends StatelessWidget {
  const _Dashboard({super.key, required this.api, required this.keys, required this.onChanged});
  final ApiClient api;
  final DeviceKeys keys;
  final VoidCallback onChanged;

  Future<Map<String, dynamic>> _load() async {
    final r = await Future.wait([api.profile(), api.courses(), api.lectures(), api.attendanceHistory(), api.deviceStatus()]);
    return {'profile': r[0], 'courses': r[1], 'lectures': r[2], 'history': r[3], 'device': r[4]};
  }

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    return RefreshIndicator(
      onRefresh: () async => onChanged(),
      child: ListView(padding: const EdgeInsets.all(16), children: [
        AsyncSection<Map<String, dynamic>>(
          load: _load,
          builder: (context, d) {
            final profile = d['profile'] as Map<String, dynamic>;
            final courses = d['courses'] as List<dynamic>;
            final lectures = d['lectures'] as List<dynamic>;
            final history = (d['history'] as List<dynamic>).take(5).toList();
            final device = (d['device'] as Map<String, dynamic>)['device'];
            return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Card(child: ListTile(
                leading: const CircleAvatar(child: Icon(Icons.person)),
                title: Text('${app.t('welcome')}، ${profile['name']}'), // names/info are shown exactly as stored (Arabic supported)
                subtitle: Text('${app.t('id')}: ${profile['institutional_id']}'),
              )),
              Card(child: ListTile(
                leading: Icon(device != null ? Icons.verified_user : Icons.warning_amber, color: device != null ? Colors.green : Colors.orange),
                title: Text(device != null ? app.t('deviceRegistered') : app.t('deviceNone')),
              )),
              const SizedBox(height: 8),
              FilledButton.icon(
                icon: const Icon(Icons.qr_code_scanner),
                label: Padding(padding: const EdgeInsets.all(10), child: Text(app.t('scan'))),
                onPressed: () async {
                  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ScannerScreen(api: api, keys: keys, userId: profile['id'] as String)));
                  onChanged();
                },
              ),
              const SizedBox(height: 16),
              Text(app.t('activeLectures'), style: Theme.of(context).textTheme.titleMedium),
              if (lectures.isEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(app.t('noData'))),
              for (final l in lectures.cast<Map<String, dynamic>>())
                Card(child: ListTile(
                  title: Text('${l['course_code']} — ${l['title']}'),
                  subtitle: Text(l['course_name'] as String),
                  trailing: (l['attended'] == 1 || l['attended'] == true) ? const Icon(Icons.check_circle, color: Colors.green) : Text(l['status'] == 'open' ? app.t('open') : app.dt(l['scheduled_start'] as int)),
                )),
              const SizedBox(height: 16),
              Text(app.t('myCourses'), style: Theme.of(context).textTheme.titleMedium),
              if (courses.isEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(app.t('noData'))),
              for (final c in courses.cast<Map<String, dynamic>>()) Card(child: ListTile(title: Text('${c['code']} — ${c['name']}'))),
              const SizedBox(height: 16),
              Text(app.t('recentAttendance'), style: Theme.of(context).textTheme.titleMedium),
              if (history.isEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(app.t('noData'))),
              for (final h in history.cast<Map<String, dynamic>>())
                Card(child: ListTile(leading: const Icon(Icons.check_circle_outline, color: Colors.green), title: Text('${h['course_code']} — ${h['lecture_title']}'), subtitle: Text(app.dt(h['marked_at'] as int)))),
            ]);
          },
        ),
      ]),
    );
  }
}
