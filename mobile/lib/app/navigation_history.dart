import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

final appNavigationHistory = AppNavigationHistory();

class AppNavigationHistory extends ChangeNotifier {
  final List<String> _locations = [];
  int _index = -1;
  int? _requestedIndex;

  bool get canGoBack => _index > 0;
  bool get canGoForward => _index >= 0 && _index < _locations.length - 1;

  void observe(String location) {
    if (_index >= 0 && _locations[_index] == location) return;

    if (_requestedIndex != null &&
        _requestedIndex! >= 0 &&
        _requestedIndex! < _locations.length &&
        _locations[_requestedIndex!] == location) {
      _index = _requestedIndex!;
      _requestedIndex = null;
    } else {
      _requestedIndex = null;
      final existing = _locations.lastIndexOf(location);
      if (existing >= 0) {
        _index = existing;
      } else {
        if (_index + 1 < _locations.length) {
          _locations.removeRange(_index + 1, _locations.length);
        }
        _locations.add(location);
        _index = _locations.length - 1;
      }
    }
    notifyListeners();
  }

  void back(BuildContext context) => _go(context, _index - 1);
  void forward(BuildContext context) => _go(context, _index + 1);

  void _go(BuildContext context, int next) {
    if (next < 0 || next >= _locations.length || next == _index) return;
    _requestedIndex = next;
    context.go(_locations[next]);
  }
}

class AppNavigationControls extends StatelessWidget {
  const AppNavigationControls({super.key});

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: appNavigationHistory,
    builder: (context, _) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          tooltip: 'Back',
          onPressed: appNavigationHistory.canGoBack
              ? () => appNavigationHistory.back(context)
              : null,
          icon: const Icon(Icons.arrow_back_rounded),
          visualDensity: VisualDensity.compact,
        ),
        IconButton(
          tooltip: 'Forward',
          onPressed: appNavigationHistory.canGoForward
              ? () => appNavigationHistory.forward(context)
              : null,
          icon: const Icon(Icons.arrow_forward_rounded),
          visualDensity: VisualDensity.compact,
        ),
      ],
    ),
  );
}
