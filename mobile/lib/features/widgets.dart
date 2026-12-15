import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/i18n.dart';

class AppBrandTitle extends StatelessWidget {
  const AppBrandTitle(this.title, {super.key});
  final String title;

  @override
  Widget build(BuildContext context) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Image.asset('assets/logo.png', width: 52, height: 52, fit: BoxFit.contain),
          const SizedBox(width: 12),
          Flexible(child: Text(title, overflow: TextOverflow.ellipsis)),
        ],
      );
}

class LangButton extends StatelessWidget {
  const LangButton({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: context.app.toggle, child: Text(context.t('language')));
}

class ErrorBanner extends StatelessWidget {
  const ErrorBanner(this.message, {super.key, this.onRetry});
  final String message;
  final VoidCallback? onRetry;
  @override
  Widget build(BuildContext context) => Card(
        color: Theme.of(context).colorScheme.errorContainer,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            Expanded(child: Text(message)),
            if (onRetry != null) TextButton(onPressed: onRetry, child: Text(context.t('retry'))),
          ]),
        ),
      );
}

/// Loads data once and shows loading / error (with retry) / content. Used by all list screens.
class AsyncSection<T> extends StatefulWidget {
  const AsyncSection({super.key, required this.load, required this.builder});
  final Future<T> Function() load;
  final Widget Function(BuildContext, T) builder;
  @override
  State<AsyncSection<T>> createState() => _AsyncSectionState<T>();
}

class _AsyncSectionState<T> extends State<AsyncSection<T>> {
  late Future<T> _f = widget.load();
  void _reload() => setState(() => _f = widget.load());
  @override
  Widget build(BuildContext context) => FutureBuilder<T>(
        future: _f,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
          if (snap.hasError) {
            final e = snap.error;
            final code = e is ApiException ? e.code : 'UNKNOWN';
            return ErrorBanner(context.app.err(code), onRetry: _reload);
          }
          return widget.builder(context, snap.data as T);
        },
      );
}
