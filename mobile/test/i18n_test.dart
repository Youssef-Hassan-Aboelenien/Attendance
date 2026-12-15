import 'package:attendance_student/core/i18n.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('every English string has an Arabic translation', () {
    expect(missingArabicKeys(), isEmpty);
  });

  test('toggle switches language, direction and digits', () {
    final s = AppState();
    expect(s.lang, 'en');
    expect(s.direction, TextDirection.ltr);
    expect(s.t('signIn'), 'Sign in');
    s.toggle();
    expect(s.lang, 'ar');
    expect(s.direction, TextDirection.rtl);
    expect(s.t('signIn'), 'تسجيل الدخول');
    expect(s.n(2026), '٢٠٢٦');
  });

  test('backend error codes are localized in both languages with a safe fallback', () {
    expect(translateError('en', 'QR_EXPIRED'), contains('expired'));
    expect(translateError('ar', 'QR_EXPIRED'), contains('انتهت'));
    expect(translateError('ar', 'SOMETHING_NEW'), translateError('ar', 'UNKNOWN'));
  });

  test('sign-up and roster errors are localized in Arabic', () {
    for (final c in ['LOCAL', 'NOT_ON_ROSTER', 'NAME_REQUIRED', 'DEPARTMENT_REQUIRED', 'DEVICE_ALREADY_REGISTERED', 'PHONE_ALREADY_LINKED', 'REPLACEMENT_PENDING']) {
      expect(translateError('ar', c), isNot(translateError('ar', 'UNKNOWN')), reason: c);
    }
    expect(translate('ar', 'department'), 'القسم');
  });
}
