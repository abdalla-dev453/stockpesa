
import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';

class C {
  static const emerald = Color(0xFF176B4D),
      forest = Color(0xFF104B37),
      amber = Color(0xFFE5A52E),
      buttonOrange = Color(0xFF8B5B12),
      coral = Color(0xFFB24D3D),
      bg = Color(0xFFF5F6F1),
      ink = Color(0xFF1D2923),
      muted = Color(0xFF59675F),
      border = Color(0xFFD9E0D9),
      ok = Color(0xFF26704A),
      warn = Color(0xFF8B5B12),
      danger = Color(0xFFB42318);
}

class StockPesaSpace {
  static const x1 = 4.0;
  static const x2 = 8.0;
  static const x3 = 12.0;
  static const x4 = 16.0;
  static const x6 = 24.0;
  static const x8 = 32.0;
}

class StockPesaShape {
  static const small = 8.0;
  static const medium = 12.0;
  static const large = 16.0;
}

class StockPesaMotion {
  static const quick = Duration(milliseconds: 160);
  static const standard = Duration(milliseconds: 220);
  static const curve = Curves.easeOutCubic;
}

Duration motionDuration(BuildContext context, Duration duration) =>
    MediaQuery.of(context).disableAnimations ? Duration.zero : duration;

class _StockPesaSharedAxisTransition extends PageTransitionsBuilder {
  const _StockPesaSharedAxisTransition();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (MediaQuery.of(context).disableAnimations) return child;
    final curved = CurvedAnimation(
      parent: animation,
      curve: StockPesaMotion.curve,
      reverseCurve: Curves.easeInCubic,
    );
    final offset = Tween<Offset>(
      begin: const Offset(.04, 0),
      end: Offset.zero,
    ).animate(curved);
    return FadeTransition(
      opacity: curved,
      child: SlideTransition(position: offset, child: child),
    );
  }
}

String kes(num v) => 'KES ${NumberFormat('#,##0.00').format(v)}';

/// Theme-aware text colours: C.ink is near-black and invisible on dark
/// surfaces, C.muted is too dim for dark backgrounds. Use these helpers in
/// place of the raw constants so labels stay visible in both modes.
Color inkOn(BuildContext context) =>
    Theme.of(context).brightness == Brightness.dark
    ? const Color(0xFFE7EFEA)
    : C.ink;
Color mutedOn(BuildContext context) =>
    Theme.of(context).brightness == Brightness.dark
    ? const Color(0xFF9FB0A8)
    : C.muted;
String businessDate(DateTime value) =>
    DateFormat('d MMM yyyy, HH:mm').format(value.toLocal());
String formatBusinessDate(Object? value) {
  final parsed = DateTime.tryParse(value?.toString() ?? '');
  return parsed == null ? 'Date unavailable' : businessDate(parsed);
}

num numberValue(Object? value) =>
    value is num ? value : num.tryParse(value?.toString() ?? '') ?? 0;

String formatStatusLabel(Object? raw) {
  final key = (raw ?? '').toString().trim().toLowerCase();
  return switch (key) {
    'completed' => 'Completed',
    'partially_paid' => 'Partially paid',
    'unpaid' => 'Unpaid',
    'payment_pending' => 'Pending M-Pesa',
    'partially_returned' => 'Partially returned',
    'refunded' => 'Refunded',
    'void' => 'Void',
    'open' => 'Open',
    'cancelled' => 'Cancelled',
    'paid' => 'Paid',
    'pending' => 'Pending',
    'failed' => 'Failed',
    '' => '',
    _ => key.replaceAll('_', ' '),
  };
}

String formatMovementType(Object? raw) {
  final key = (raw ?? '').toString().trim().toLowerCase();
  return switch (key) {
    'purchase_in' => 'Stock received',
    'sale_out' => 'Sale',
    'adjustment' => 'Adjustment',
    'return_in' => 'Return in',
    'return_out' => 'Return out',
    '' => 'Stock movement',
    _ => key.replaceAll('_', ' '),
  };
}

TextTheme _stockPesaTextTheme(TextTheme base) {
  TextStyle? scaled(
    TextStyle? style,
    double size,
    double height, {
    bool display = false,
  }) => style?.copyWith(
    fontSize: size,
    height: height,
    fontFamily: display ? 'StockPesaDisplay' : style.fontFamily,
    fontFeatures: const [FontFeature.tabularFigures()],
  );

  return TextTheme(
    displayLarge: scaled(base.displayLarge, 36, 1.12, display: true),
    displayMedium: scaled(base.displayMedium, 32, 1.15, display: true),
    displaySmall: scaled(base.displaySmall, 28, 1.18, display: true),
    headlineLarge: scaled(base.headlineLarge, 26, 1.2, display: true),
    headlineMedium: scaled(base.headlineMedium, 22, 1.25, display: true),
    headlineSmall: scaled(base.headlineSmall, 20, 1.3, display: true),
    titleLarge: scaled(base.titleLarge, 18, 1.35),
    titleMedium: scaled(base.titleMedium, 16, 1.4),
    titleSmall: scaled(base.titleSmall, 14, 1.4),
    bodyLarge: scaled(base.bodyLarge, 16, 1.5),
    bodyMedium: scaled(base.bodyMedium, 14, 1.5),
    bodySmall: scaled(base.bodySmall, 14, 1.45),
    labelLarge: scaled(base.labelLarge, 14, 1.4),
    labelMedium: scaled(base.labelMedium, 14, 1.4),
    labelSmall: scaled(base.labelSmall, 14, 1.4),
  );
}

ThemeData stockPesaTheme({bool dark = false}) {
  final surface = dark ? const Color(0xFF1C2922) : const Color(0xFFFFFFFF);
  final background = dark ? const Color(0xFF121A15) : C.bg;
  final border = dark ? const Color(0xFF35443A) : C.border;
  final foreground = dark ? const Color(0xFFF0F4EF) : C.ink;
  final muted = dark ? const Color(0xFFBAC6BD) : C.muted;
  final scheme = ColorScheme.fromSeed(
    seedColor: C.emerald,
    brightness: dark ? Brightness.dark : Brightness.light,
    primary: dark ? const Color(0xFF65C49A) : C.emerald,
    onPrimary: dark ? const Color(0xFF092A1B) : Colors.white,
    secondary: C.amber,
    onSecondary: C.ink,
    tertiary: C.coral,
    error: dark ? const Color(0xFFFF8A80) : C.danger,
    surface: surface,
  );
  return ThemeData(
  useMaterial3: true,
  brightness: dark ? Brightness.dark : Brightness.light,
  colorScheme: scheme,
  scaffoldBackgroundColor: background,
  pageTransitionsTheme: const PageTransitionsTheme(
    builders: {
      TargetPlatform.android: _StockPesaSharedAxisTransition(),
      TargetPlatform.iOS: _StockPesaSharedAxisTransition(),
      TargetPlatform.linux: _StockPesaSharedAxisTransition(),
      TargetPlatform.macOS: _StockPesaSharedAxisTransition(),
      TargetPlatform.windows: _StockPesaSharedAxisTransition(),
      TargetPlatform.fuchsia: _StockPesaSharedAxisTransition(),
    },
  ),
  progressIndicatorTheme: ProgressIndicatorThemeData(color: scheme.primary),
  fontFamily: 'Geist',
  textTheme: _stockPesaTextTheme(
    ThemeData(brightness: dark ? Brightness.dark : Brightness.light)
        .textTheme
        .apply(
          fontFamily: 'Geist',
          bodyColor: foreground,
          displayColor: foreground,
        ),
  ),
  inputDecorationTheme: InputDecorationTheme(
    labelStyle: TextStyle(color: muted),
    hintStyle: TextStyle(color: muted),
    floatingLabelStyle: TextStyle(color: scheme.primary),
    filled: true,
    fillColor: surface,
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(StockPesaShape.medium),
      borderSide: BorderSide(color: border),
    ),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(StockPesaShape.medium),
      borderSide: BorderSide(color: border),
    ),
    focusedBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(StockPesaShape.medium),
      borderSide: BorderSide(color: scheme.primary, width: 1.6),
    ),
  ),
  dropdownMenuTheme: DropdownMenuThemeData(
    textStyle: TextStyle(color: foreground),
  ),
  dialogTheme: DialogThemeData(
    backgroundColor: surface,
    titleTextStyle: TextStyle(
      color: foreground,
      fontSize: 18,
      fontWeight: FontWeight.w800,
    ),
    contentTextStyle: TextStyle(
      color: foreground,
      fontSize: 14,
    ),
  ),
  bottomSheetTheme: const BottomSheetThemeData(backgroundColor: null),
  cardTheme: CardThemeData(
    color: surface,
    elevation: 0,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(StockPesaShape.large),
      side: BorderSide(color: border),
    ),
  ),
  filledButtonTheme: FilledButtonThemeData(
    style: FilledButton.styleFrom(
      backgroundColor: C.amber,
      foregroundColor: C.ink,
      minimumSize: const Size.fromHeight(52),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(StockPesaShape.medium),
      ),
    ),
  ),
  elevatedButtonTheme: ElevatedButtonThemeData(
    style: ElevatedButton.styleFrom(
      backgroundColor: C.amber,
      foregroundColor: C.ink,
    ),
  ),
  outlinedButtonTheme: OutlinedButtonThemeData(
    style: OutlinedButton.styleFrom(
      foregroundColor: scheme.primary,
      side: BorderSide(color: scheme.primary),
    ),
  ),
  textButtonTheme: TextButtonThemeData(
    style: TextButton.styleFrom(foregroundColor: scheme.primary),
  ),
  iconButtonTheme: IconButtonThemeData(
    style: IconButton.styleFrom(foregroundColor: scheme.primary),
  ),
  floatingActionButtonTheme: const FloatingActionButtonThemeData(
    backgroundColor: C.amber,
    foregroundColor: C.ink,
  ),
  snackBarTheme: SnackBarThemeData(
    backgroundColor: dark ? const Color(0xFF1B2A23) : C.ink,
    contentTextStyle: const TextStyle(color: Colors.white),
    behavior: SnackBarBehavior.floating,
    showCloseIcon: true,
    closeIconColor: Colors.white70,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    elevation: 8,
  ),
  appBarTheme: AppBarTheme(
    elevation: 0,
    scrolledUnderElevation: 0,
    centerTitle: false,
    backgroundColor: background,
    foregroundColor: foreground,
    surfaceTintColor: Colors.transparent,
    shape: Border(
      bottom: BorderSide(color: border),
    ),
  ),
  navigationBarTheme: NavigationBarThemeData(
    height: 72,
    elevation: 0,
    backgroundColor: surface,
    indicatorColor: dark ? const Color(0xFF294638) : const Color(0xFFDCECE2),
    surfaceTintColor: Colors.transparent,
  ),
  );
}
