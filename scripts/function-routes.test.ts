import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { readFunctionRoutes } from "./edge-functions/entrypoint.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function missingRouteExports(
  functionRoutes: Record<string, Record<string, string>>,
) {
  const routes = Object.values(functionRoutes);
  // esbuild checks only imports a value uses, not type-like re-exports.
  const contents = routes
    .map(
      ({ source, handler, options }, index) =>
        `import { ${handler} as h${index}, ${options} as o${index} } from "~/${source}";`,
    )
    .concat(`export default [${routes.map((_, i) => `h${i}, o${i}`)}];`)
    .join("\n");
  return build({
    stdin: { contents, loader: "ts", resolveDir: repoRoot },
    bundle: true,
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "route-sources-only",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) =>
            args.importer === "<stdin>"
              ? { path: path.join(repoRoot, "server/src", args.path.slice(2)) }
              : { path: args.path, external: true },
          );
        },
      },
    ],
  }).then(
    () => [],
    (error) => error.errors.map(({ text }: { text: string }) => text),
  );
}

// A lazy route reads its exports from a dynamic import, which esbuild does
// not check, so a wrong name in a function-routes.json would fail only on a
// request.
test("each routed source exports its handler and options", async () => {
  const routes = await readFunctionRoutes(path.join(repoRoot, "server/src"));
  assert.ok(Object.keys(routes).length > 0);
  assert.deepEqual(await missingRouteExports(routes), []);
});

test("a wrong export name in a route fails the check", async () => {
  const errors = await missingRouteExports({
    "index-content": {
      source: "features/search/handlers/index-content.ts",
      handler: "indexContentTypo",
      options: "indexContentOptions",
    },
  });
  assert.match(errors.join("\n"), /No matching export .* "indexContentTypo"/);
});
