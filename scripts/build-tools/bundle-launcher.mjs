import { Effect } from "effect";
import { build } from "esbuild";
import { copyFile, readdir } from "node:fs/promises";
import path from "node:path";

const launcherDir = path.resolve(import.meta.dirname, "../../server/launcher");

export const bundleLauncher = Effect.fnUntraced(function* (launcherOutput) {
  const files = yield* Effect.promise(() => readdir(launcherDir));
  // Each entry must keep its own import.meta.url and import.meta.main. Only
  // package dependencies can move into shared chunks.

  const entryPoints = files
    .filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"))
    .map((name) => path.join(launcherDir, name));
  yield* Effect.promise(() =>
    build({
      entryPoints,
      outdir: launcherOutput,
      outExtension: { ".js": ".mjs" },
      platform: "node",
      format: "esm",
      target: "node24",
      bundle: true,
      splitting: true,
      plugins: [
        {
          name: "keep-launcher-paths",
          setup(context) {
            context.onResolve({ filter: /^\.\// }, ({ resolveDir, path }) => {
              if (resolveDir === launcherDir) return { path, external: true };
            });
          },
        },
      ],
    }),
  );
  for (const name of files) {
    if (
      name.endsWith(".sh") ||
      name === "manifest.json" ||
      name === "performance-profiles.json"
    ) {
      yield* Effect.promise(() =>
        copyFile(path.join(launcherDir, name), path.join(launcherOutput, name)),
      );
    }
  }
});
