import 'package:cached_network_image/cached_network_image.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../theme.dart';

class ProductImage extends StatelessWidget {
  const ProductImage({
    super.key,
    required this.imageUrl,
    this.width,
    this.height,
    this.fit = BoxFit.cover,
    this.borderRadius,
  });

  final String? imageUrl;
  final double? width;
  final double? height;
  final BoxFit fit;
  final BorderRadius? borderRadius;

  static String? resolve(Object? value) {
    final url = value?.toString();
    if (url == null || url.isEmpty) return null;
    return url.startsWith('http') ? url : '$apiBase$url';
  }

  String? get url => resolve(imageUrl);

  @override
  Widget build(BuildContext context) {
    final dpr = MediaQuery.devicePixelRatioOf(context);
    final imageUrl = url;
    return LayoutBuilder(
      builder: (context, constraints) {
        final logicalWidth = width ??
            (constraints.maxWidth.isFinite ? constraints.maxWidth : 400);
        final logicalHeight = height ??
            (constraints.maxHeight.isFinite ? constraints.maxHeight : 400);
        final cacheWidth = (logicalWidth * dpr).round().clamp(1, 1600).toInt();
        final cacheHeight = (logicalHeight * dpr)
            .round()
            .clamp(1, 1600)
            .toInt();
        final child = imageUrl == null
            ? const _Placeholder()
            : CachedNetworkImage(
                imageUrl: imageUrl,
                fit: fit,
                width: width,
                height: height,
                cacheKey: imageUrl,
                memCacheWidth: cacheWidth,
                memCacheHeight: cacheHeight,
                placeholder: (_, _) => const _Placeholder(),
                errorWidget: (_, _, _) => const _Error(),
              );
        final radius = borderRadius;
        return radius == null
            ? child
            : ClipRRect(borderRadius: borderRadius!, child: child);
      },
    );
  }
}

class _Placeholder extends StatelessWidget {
  const _Placeholder();
  @override
  Widget build(BuildContext context) => Container(
    color: C.border,
    alignment: Alignment.center,
    child: Icon(
      Icons.inventory_2_outlined,
      size: 34,
      color: C.muted.withValues(alpha: 0.55),
    ),
  );
}

class _Error extends StatelessWidget {
  const _Error();
  @override
  Widget build(BuildContext context) => Container(
    color: C.border,
    alignment: Alignment.center,
    child: const Icon(Icons.broken_image_outlined, color: C.muted, size: 34),
  );
}
