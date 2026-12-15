import 'package:attendance_student/core/scan_gate.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('only one submission in flight; frame repeats are ignored', () {
    var t = DateTime(2026, 1, 1);
    final g = ScanGate(now: () => t);
    expect(g.tryBegin('A'), isTrue);
    for (var i = 0; i < 50; i++) { expect(g.tryBegin('A'), isFalse); } // 50 camera frames, same code
    expect(g.tryBegin('B'), isFalse);                                   // even another code while busy
  });

  test('same code is ignored during cooldown, allowed after it', () {
    var t = DateTime(2026, 1, 1);
    final g = ScanGate(cooldown: const Duration(seconds: 3), now: () => t);
    expect(g.tryBegin('A'), isTrue);
    g.finish();
    t = t.add(const Duration(seconds: 1));
    expect(g.tryBegin('A'), isFalse);
    t = t.add(const Duration(seconds: 3));
    expect(g.tryBegin('A'), isTrue);
  });

  test('a different code is accepted right after finishing; reset allows immediate retry', () {
    final g = ScanGate();
    expect(g.tryBegin('A'), isTrue);
    g.finish();
    expect(g.tryBegin('B'), isTrue);
    g.finish();
    expect(g.tryBegin('B'), isFalse);
    g.reset();
    expect(g.tryBegin('B'), isTrue);
  });
}
