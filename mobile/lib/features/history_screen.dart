import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/i18n.dart';
import 'widgets.dart';

class HistoryScreen extends StatelessWidget {
  const HistoryScreen({super.key, required this.api});
  final ApiClient api;

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    return ListView(padding: const EdgeInsets.all(16), children: [
      AsyncSection<List<dynamic>>(
        load: api.attendanceHistory,
        builder: (context, rows) {
          if (rows.isEmpty) return Padding(padding: const EdgeInsets.all(16), child: Text(app.t('noData')));
          return Column(children: [
            for (final r in rows.cast<Map<String, dynamic>>())
              Card(child: ListTile(
                leading: const Icon(Icons.check_circle, color: Colors.green),
                title: Text('${r['course_code']} — ${r['lecture_title']}'),
                subtitle: Text('${r['course_name']}\n${app.t('time')}: ${app.dt(r['marked_at'] as int)}  ·  ${app.t(r['method'] == 'manual' ? 'manual' : 'qr')}'),
                isThreeLine: true,
                trailing: Text(app.t('present')),
              )),
          ]);
        },
      ),
    ]);
  }
}
