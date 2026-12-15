import 'package:flutter/material.dart';

const Map<String, Map<String, String>> _strings = {
  'en': {
    'appName': 'Attendance', 'language': 'العربية', 'signIn': 'Sign in', 'studentId': 'Student ID', 'accessCode': 'Access code',
    'universityId': 'Full university ID', 'fullName': 'Full name (Arabic or English)', 'department': 'Department', 'continue': 'Continue',
    'signUpIntro': 'Enter your university ID, name and department once. Before linking your phone, review the details and confirm your name. Your ID must already be on your course roster.',
    'reviewRegistration': 'Review details', 'reviewBeforeLink': 'Review before linking this phone',
    'whichNameIsAccurate': 'Which name is more accurate?', 'teacherRecordedName': 'Name recorded by your teacher',
    'myName': 'The name I entered', 'nameEnteredByStudent': 'Name entered by you',
    'nameCanBeCorrectedBeforeLink': 'You can go back and correct these details before your phone is linked.',
    'backAndEdit': 'Back and edit', 'confirmAndLinkPhone': 'Confirm and link phone',
    'firstTimeOnly': 'Needed the first time only.', 'forgotPhoneHint': 'New phone? Your professor must allow it first.',
    'accountLocked': 'This phone stays linked to this student. Ask your professor before moving to another phone.',
    'home': 'Home', 'history': 'History', 'device': 'Device', 'loading': 'Loading…', 'retry': 'Retry', 'cancel': 'Cancel', 'ok': 'OK',
    'myCourses': 'My courses', 'activeLectures': 'Active lectures', 'recentAttendance': 'Recent attendance', 'noData': 'Nothing here yet.',
    'scan': 'Scan attendance QR', 'scanAgain': 'Scan again', 'scanning': 'Point the camera at the QR code on the lecturer\'s screen',
    'sending': 'Sending…', 'success': 'Attendance recorded', 'failed': 'Attendance not recorded', 'attended': 'Attended',
    'cameraDenied': 'Camera permission is required to scan the QR code. Open the phone Settings → Apps → Attendance → Permissions and allow Camera.',
    'cameraError': 'The camera could not be started.', 'notAttendanceQr': 'This is not an attendance QR code.',
    'deviceStatus': 'Device status', 'deviceRegistered': 'This phone is registered', 'deviceNone': 'No phone registered yet',
    'registerDevice': 'Register this phone', 'registering': 'Registering…', 'deviceRegisteredOk': 'Phone registered.',
    'requestReplacement': 'Request phone replacement', 'reason': 'Reason', 'submit': 'Submit', 'requestSent': 'Request sent. A teacher must approve it.',
    'requests': 'Replacement requests', 'pending': 'Pending', 'approved': 'Approved', 'rejected': 'Rejected', 'completed': 'Completed', 'cancelled': 'Cancelled',
    'approvedHint': 'Approved. Your old phone is disabled. Sign in with your university ID on the new phone.', 'pendingHint': 'Waiting for a teacher to review your request.',
    'keyMissing': 'This phone has no key yet.', 'course': 'Course', 'lecture': 'Lecture', 'time': 'Time', 'status': 'Status', 'present': 'Present', 'manual': 'Manual (teacher)', 'qr': 'QR',
    'welcome': 'Welcome', 'id': 'ID', 'open': 'Open',
    'err.LOCAL': 'Something went wrong on this phone. Details are shown below.',
    'err.NOT_ON_ROSTER': 'This university ID is not on any course roster. Ask your professor to add you.', 'err.NAME_REQUIRED': 'Please enter your name.',
    'err.DEPARTMENT_REQUIRED': 'Please choose your department.', 'err.INVALID_DEPARTMENT': 'Unknown department.', 'err.NOT_REGISTERED': 'This ID has not signed up yet. Sign up directly.',
    'err.REPLACEMENT_PENDING': 'Your phone replacement request is waiting for your professor.',
    'err.ACCOUNT_DISABLED': 'This account is disabled.', 'err.SESSION_EXPIRED': 'Your session expired. Please sign in again.',
    'err.UNAUTHENTICATED': 'Please sign in again.', 'err.RATE_LIMITED': 'Too many attempts. Please wait a moment.', 'err.WRONG_APP': 'Teachers use the website.',
    'err.NETWORK': 'Network problem. Check your connection and try again.', 'err.QR_EXPIRED': 'This QR code has expired. Scan the code currently shown on the screen.',
    'err.QR_BAD_SIGNATURE': 'This QR code is not valid.', 'err.QR_MALFORMED': 'This is not an attendance QR code.', 'err.QR_BAD_DURATION': 'This QR code is not valid.', 'err.QR_NOT_YET_VALID': 'This QR code is not valid yet.',
    'err.LECTURE_CLOSED': 'This lecture is closed.', 'err.ATTENDANCE_WINDOW_ENDED': 'The attendance window has ended.', 'err.LECTURE_NOT_FOUND': 'Lecture not found.',
    'err.NOT_ENROLLED': 'You are not enrolled in this course.', 'err.ALREADY_RECORDED': 'Your attendance was already recorded for this lecture.',
    'err.DEVICE_NOT_REGISTERED': 'This phone is not registered. Sign in again.', 'err.DEVICE_NOT_AUTHORIZED': 'This phone is not your registered device.',
    'err.DEVICE_PROOF_INVALID': 'Device verification failed.', 'err.PROOF_REPLAYED': 'This request was already used. Scan again.',
    'err.DEVICE_ALREADY_REGISTERED': 'This ID is registered on another phone. Ask your professor to allow this one (send a request below).', 'err.REPLACEMENT_NOT_APPROVED': 'No phone is active for this ID. Send a replacement request to your professor below.',
    'err.PHONE_ALREADY_LINKED': 'This phone is already linked to another student account and cannot be switched in the app.',
    'err.ACCOUNT_SWITCH_APPROVED': 'Your professor released this phone. Enter the correct student ID to continue.',
    'err.REQUEST_OPEN': 'You already have an open request.', 'err.CHALLENGE_INVALID': 'Please try again.', 'err.INVALID_PUBLIC_KEY': 'Invalid device key.',
    'err.VALIDATION_ERROR': 'Please check the entered values.', 'err.INTERNAL': 'Server error. Try again later.', 'err.UNKNOWN': 'Unexpected error.', 'err.NO_KEY': 'This phone has no key. Register it first.',
  },
  'ar': {
    'appName': 'الحضور', 'language': 'English', 'signIn': 'تسجيل الدخول', 'studentId': 'الرقم الجامعي', 'accessCode': 'رمز الدخول',
    'universityId': 'الرقم الجامعي الكامل', 'fullName': 'الاسم الكامل (بالعربية أو الإنجليزية)', 'department': 'القسم', 'continue': 'متابعة',
    'signUpIntro': 'أدخل رقمك الجامعي واسمك وقسمك مرة واحدة. قبل ربط الهاتف، راجع البيانات وأكّد اسمك. يجب أن يكون رقمك مضافاً في قائمة المقرر.',
    'reviewRegistration': 'مراجعة البيانات', 'reviewBeforeLink': 'راجع البيانات قبل ربط هذا الهاتف',
    'whichNameIsAccurate': 'أي الاسمين هو الأدق؟', 'teacherRecordedName': 'الاسم المسجل لدى المدرّس',
    'myName': 'الاسم الذي أدخلته', 'nameEnteredByStudent': 'الاسم الذي أدخلته بنفسك',
    'nameCanBeCorrectedBeforeLink': 'يمكنك الرجوع وتعديل البيانات قبل ربط الهاتف.',
    'backAndEdit': 'رجوع وتعديل', 'confirmAndLinkPhone': 'تأكيد وربط الهاتف',
    'firstTimeOnly': 'مطلوب في المرة الأولى فقط.', 'forgotPhoneHint': 'هاتف جديد؟ يجب أن يسمح لك المدرّس أولاً.',
    'accountLocked': 'يبقى هذا الهاتف مرتبطاً بهذا الطالب. اطلب موافقة المدرّس قبل الانتقال إلى هاتف آخر.',
    'home': 'الرئيسية', 'history': 'السجل', 'device': 'الجهاز', 'loading': 'جارٍ التحميل…', 'retry': 'إعادة المحاولة', 'cancel': 'إلغاء', 'ok': 'حسناً',
    'myCourses': 'مقرراتي', 'activeLectures': 'المحاضرات الجارية', 'recentAttendance': 'آخر سجلات الحضور', 'noData': 'لا توجد بيانات بعد.',
    'scan': 'مسح رمز الحضور', 'scanAgain': 'مسح مرة أخرى', 'scanning': 'وجّه الكاميرا نحو رمز QR على شاشة المحاضر',
    'sending': 'جارٍ الإرسال…', 'success': 'تم تسجيل الحضور', 'failed': 'لم يتم تسجيل الحضور', 'attended': 'تم الحضور',
    'cameraDenied': 'إذن الكاميرا مطلوب لمسح الرمز. افتح إعدادات الهاتف ← التطبيقات ← الحضور ← الأذونات وفعّل الكاميرا.',
    'cameraError': 'تعذّر تشغيل الكاميرا.', 'notAttendanceQr': 'هذا ليس رمز حضور.',
    'deviceStatus': 'حالة الجهاز', 'deviceRegistered': 'هذا الهاتف مسجّل', 'deviceNone': 'لا يوجد هاتف مسجّل بعد',
    'registerDevice': 'تسجيل هذا الهاتف', 'registering': 'جارٍ التسجيل…', 'deviceRegisteredOk': 'تم تسجيل الهاتف.',
    'requestReplacement': 'طلب استبدال الهاتف', 'reason': 'السبب', 'submit': 'إرسال', 'requestSent': 'تم إرسال الطلب. يجب أن يوافق عليه أحد المدرّسين.',
    'requests': 'طلبات الاستبدال', 'pending': 'قيد الانتظار', 'approved': 'تمت الموافقة', 'rejected': 'مرفوض', 'completed': 'مكتمل', 'cancelled': 'ملغى',
    'approvedHint': 'تمت الموافقة. تم تعطيل هاتفك القديم. سجّل الدخول برقمك الجامعي على الهاتف الجديد.', 'pendingHint': 'بانتظار مراجعة أحد المدرّسين لطلبك.',
    'keyMissing': 'لا يوجد مفتاح على هذا الهاتف بعد.', 'course': 'المقرر', 'lecture': 'المحاضرة', 'time': 'الوقت', 'status': 'الحالة', 'present': 'حاضر', 'manual': 'يدوي (المدرّس)', 'qr': 'رمز QR',
    'welcome': 'مرحباً', 'id': 'الرقم', 'open': 'مفتوحة',
    'err.LOCAL': 'حدث خطأ على هذا الهاتف. التفاصيل موضحة أدناه.',
    'err.NOT_ON_ROSTER': 'هذا الرقم الجامعي غير موجود في أي قائمة مقرر. اطلب من المدرّس إضافتك.', 'err.NAME_REQUIRED': 'يرجى إدخال اسمك.',
    'err.DEPARTMENT_REQUIRED': 'يرجى اختيار القسم.', 'err.INVALID_DEPARTMENT': 'قسم غير معروف.', 'err.NOT_REGISTERED': 'هذا الرقم لم يسجّل بعد. سجّل مباشرة.',
    'err.REPLACEMENT_PENDING': 'طلب استبدال هاتفك بانتظار موافقة المدرّس.',
    'err.ACCOUNT_DISABLED': 'هذا الحساب معطّل.', 'err.SESSION_EXPIRED': 'انتهت جلستك. يرجى تسجيل الدخول مجدداً.',
    'err.UNAUTHENTICATED': 'يرجى تسجيل الدخول مجدداً.', 'err.RATE_LIMITED': 'محاولات كثيرة. يرجى الانتظار قليلاً.', 'err.WRONG_APP': 'المدرّسون يستخدمون الموقع.',
    'err.NETWORK': 'مشكلة في الشبكة. تحقق من اتصالك وحاول مجدداً.', 'err.QR_EXPIRED': 'انتهت صلاحية هذا الرمز. امسح الرمز المعروض حالياً على الشاشة.',
    'err.QR_BAD_SIGNATURE': 'هذا الرمز غير صالح.', 'err.QR_MALFORMED': 'هذا ليس رمز حضور.', 'err.QR_BAD_DURATION': 'هذا الرمز غير صالح.', 'err.QR_NOT_YET_VALID': 'هذا الرمز غير صالح بعد.',
    'err.LECTURE_CLOSED': 'هذه المحاضرة مغلقة.', 'err.ATTENDANCE_WINDOW_ENDED': 'انتهت مدة تسجيل الحضور.', 'err.LECTURE_NOT_FOUND': 'المحاضرة غير موجودة.',
    'err.NOT_ENROLLED': 'أنت غير مسجّل في هذا المقرر.', 'err.ALREADY_RECORDED': 'تم تسجيل حضورك لهذه المحاضرة مسبقاً.',
    'err.DEVICE_NOT_REGISTERED': 'هذا الهاتف غير مسجّل. سجّل الدخول مجدداً.', 'err.DEVICE_NOT_AUTHORIZED': 'هذا الهاتف ليس جهازك المسجّل.',
    'err.DEVICE_PROOF_INVALID': 'فشل التحقق من الجهاز.', 'err.PROOF_REPLAYED': 'تم استخدام هذا الطلب مسبقاً. امسح الرمز مجدداً.',
    'err.DEVICE_ALREADY_REGISTERED': 'هذا الرقم مسجّل على هاتف آخر. اطلب من المدرّس السماح لهذا الهاتف (أرسل طلباً أدناه).', 'err.REPLACEMENT_NOT_APPROVED': 'لا يوجد هاتف فعّال لهذا الرقم. أرسل طلب استبدال إلى المدرّس أدناه.',
    'err.PHONE_ALREADY_LINKED': 'هذا الهاتف مرتبط بالفعل بحساب طالب آخر ولا يمكن تبديل الحساب من التطبيق.',
    'err.ACCOUNT_SWITCH_APPROVED': 'ألغى المدرّس ربط هذا الهاتف. أدخل الرقم الجامعي الصحيح للمتابعة.',
    'err.REQUEST_OPEN': 'لديك طلب مفتوح بالفعل.', 'err.CHALLENGE_INVALID': 'يرجى المحاولة مجدداً.', 'err.INVALID_PUBLIC_KEY': 'مفتاح الجهاز غير صالح.',
    'err.VALIDATION_ERROR': 'يرجى التحقق من القيم المدخلة.', 'err.INTERNAL': 'خطأ في الخادم. حاول لاحقاً.', 'err.UNKNOWN': 'خطأ غير متوقع.', 'err.NO_KEY': 'لا يوجد مفتاح على هذا الهاتف. سجّله أولاً.',
  },
};

/// Keys present in English but missing in Arabic (used by a unit test; must be empty).
List<String> missingArabicKeys() => _strings['en']!.keys.where((k) => !_strings['ar']!.containsKey(k)).toList();

String translate(String lang, String key) => _strings[lang]?[key] ?? _strings['en']![key] ?? key;
String translateError(String lang, String code) => _strings[lang]?['err.$code'] ?? _strings[lang]?['err.UNKNOWN'] ?? 'Error';

/// Eastern Arabic-Indic digits for Arabic UI, so dates and counts read naturally.
String localizeDigits(String lang, String s) {
  if (lang != 'ar') return s;
  const w = '0123456789';
  const e = '٠١٢٣٤٥٦٧٨٩';
  final b = StringBuffer();
  for (final ch in s.split('')) {
    final i = w.indexOf(ch);
    b.write(i >= 0 ? e[i] : ch);
  }
  return b.toString();
}

String formatDateTime(String lang, int epochMs) {
  final d = DateTime.fromMillisecondsSinceEpoch(epochMs, isUtc: true).toLocal();
  String p(int n) => n.toString().padLeft(2, '0');
  return localizeDigits(lang, '${d.year}-${p(d.month)}-${p(d.day)} ${p(d.hour)}:${p(d.minute)}');
}

class AppState extends ChangeNotifier {
  String _lang = 'en';
  String get lang => _lang;
  Locale get locale => Locale(_lang);
  TextDirection get direction => _lang == 'ar' ? TextDirection.rtl : TextDirection.ltr;
  void setLang(String l) {
    if (l == _lang) return;
    _lang = l;
    notifyListeners();
  }
  void toggle() => setLang(_lang == 'en' ? 'ar' : 'en');
  String t(String key) => translate(_lang, key);
  String err(String code) => translateError(_lang, code);
  String dt(int ms) => formatDateTime(_lang, ms);
  String n(Object v) => localizeDigits(_lang, '$v');
}

class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);
  static AppState of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;
}

extension AppContext on BuildContext {
  AppState get app => AppScope.of(this);
  String t(String key) => app.t(key);
}
