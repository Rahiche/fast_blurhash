import 'package:code_assets/code_assets.dart';
import 'package:hooks/hooks.dart';
import 'package:native_toolchain_c/native_toolchain_c.dart';

void main(List<String> args) async {
  await build(args, (input, output) async {
    if (!input.config.buildCodeAssets) {
      return;
    }

    final targetOS = input.config.code.targetOS;
    final needsLibm = targetOS == OS.linux || targetOS == OS.android;

    final cbuilder = CBuilder.library(
      name: 'fast_blurhash',
      assetName: 'src/fast_blurhash_bindings.dart',
      sources: ['src/fast_blurhash.c'],
      includes: ['src'],
      std: 'c99',
      optimizationLevel: OptimizationLevel.o3,
      libraries: [if (needsLibm) 'm'],
    );

    await cbuilder.run(input: input, output: output);
  });
}
