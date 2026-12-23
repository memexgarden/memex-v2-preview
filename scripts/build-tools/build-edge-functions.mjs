import { existsSync } from "node:fs";
import { readFile, readdir, mkdir, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { EdgeDependencyCompiler } from "../edge-functions/dependency-compiler.mjs";
import {
  compiledEntrypoint,
  readFunctionRoutes,
  routeEntrypoint,
  routeEntrySource,
} from "../edge-functions/entrypoint.mjs";
import { npmDependency } from "../edge-functions/runtime-dependencies.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const require = createRequire(import.meta.url);
const serverRequire = createRequire(path.join(root, "server/package.json"));
const databaseClientPackage = `npm:@supabase/supabase-js@${serverRequire("@supabase/supabase-js/package.json").version}`;
const configuredServerRoot = process.env.MEMEX_SERVER_ROOT?.trim();
const serverRoot = configuredServerRoot
  ? resolveInsideRepository(configuredServerRoot)
  : path.join(root, "server");
const functionsRoot = path.join(serverRoot, "functions");
const requested = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const local = process.argv.includes("--local");
const analyzeOnly = process.argv.includes("--analyze");
const compare = process.argv.includes("--compare");

function resolveInsideRepository(value) {
  const resolved = path.resolve(root, value);
  const relative = path.relative(root, resolved);
  if (
    !relative ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error("MEMEX_SERVER_ROOT must resolve inside the repository");
  }
  return resolved;
}
// server/functions/functions.json decides what the runtimes serve. A function
// with a route in a feature's function-routes.json is generated from it; any
// other function is a custom module at server/functions/<name>/index.ts.
const { functions: configuredFunctions } = JSON.parse(
  await readFile(path.join(functionsRoot, "functions.json"), "utf8"),
);
const routes = await readFunctionRoutes(path.join(serverRoot, "src"));
for (const name of Object.keys(routes)) {
  if (!Object.hasOwn(configuredFunctions, name))
    throw new Error(
      `Add "${name}" to server/functions/functions.json before building.`,
    );
}
const customEntries = new Set();
for (const directory of await readdir(functionsRoot, { withFileTypes: true })) {
  if (!directory.isDirectory() || directory.name.startsWith("_")) continue;
  if (!existsSync(path.join(functionsRoot, directory.name, "index.ts")))
    continue;
  if (!Object.hasOwn(configuredFunctions, directory.name))
    throw new Error(
      `Add "${directory.name}" to server/functions/functions.json before building.`,
    );
  customEntries.add(directory.name);
}
const entries = [];
for (const name of Object.keys(configuredFunctions).sort()) {
  const route = routes[name];
  if (Boolean(route) === customEntries.has(name))
    throw new Error(
      `Give "${name}" either a route in a function-routes.json or server/functions/${name}/index.ts, not both.`,
    );
  if (customEntries.has(name)) {
    entries.push(path.join(functionsRoot, name, "index.ts"));
    continue;
  }
  const entry = path.join(serverRoot, routeEntrypoint(name));
  const source = routeEntrySource(route);
  if (!existsSync(entry) || (await readFile(entry, "utf8")) !== source) {
    await mkdir(path.dirname(entry), { recursive: true });
    await writeFile(entry, source);
  }
  entries.push(entry);
}
for (const name of requested) {
  if (!Object.hasOwn(configuredFunctions, name))
    throw new Error(`Unknown cloud function: ${name}`);
}
let compiler = new EdgeDependencyCompiler({ root, functionsRoot, entries });
// Pins the npm specifiers that the Node functions build resolves.
const importMap = JSON.parse(
  await readFile(path.join(functionsRoot, "import-map.json"), "utf8"),
).imports;
const summaries = [];
// esbuild uses several cores for one function, so a few at once are enough.
const compileConcurrency = 4;
const escapePattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// tsconfig.json maps these two. esbuild resolves them itself, because a
// callback for each application import takes longer than the bundling.
const packageFilter =
  /^(?:[^./~@]|~[^/]|@(?:[^a]|a[^p]|ap[^p]|app[^/]|app\/[^c]))/;
const installedVersions = new Map();
function installedVersion(packageName) {
  if (!installedVersions.has(packageName))
    installedVersions.set(
      packageName,
      readFile(
        path.join(root, "node_modules", packageName, "package.json"),
        "utf8",
      ).then((text) => JSON.parse(text).version),
    );
  return installedVersions.get(packageName);
}
async function compileEntry({ entry, profile, templates }) {
  const name = path.basename(path.dirname(entry));
  // The npm specifiers behind each package import in the output.
  const specifiers = new Map();
  const external = (specifier) => {
    const { path: importPath } = npmDependency(specifier);
    const known = specifiers.get(importPath) ?? new Set();
    specifiers.set(importPath, known.add(specifier));
    return { path: importPath, external: true };
  };
  let specialize = true;
  const options = {
    absWorkingDir: root,
    // Its paths resolve ~/ and @app/common/ to server/src and common/src.
    tsconfig: path.join(functionsRoot, "tsconfig.json"),
    entryPoints: [entry],
    outfile: path.join(serverRoot, compiledEntrypoint(name, local)),
    write: false,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    treeShaking: true,
    minifySyntax: true,
    minifyWhitespace: !local,
    charset: "utf8",
    minifyIdentifiers: !local,
    keepNames: !local,
    define: {
      "import.meta.requestFixtures": String(local),
      "import.meta.openRouterFixtures": String(
        local && profile.services.includes("openRouter"),
      ),
    },
    legalComments: "none",
    metafile: true,
    logLevel: "silent",
    plugins: [
      {
        name: "edge-dependency-profile",
        setup(plugin) {
          const templatePattern = [...templates.keys()]
            .map(escapePattern)
            .join("|");
          plugin.onLoad(
            { filter: new RegExp(`^(?:${templatePattern})$`) },
            (args) =>
              specialize
                ? {
                    contents: templates.get(args.path),
                    loader: "ts",
                    resolveDir: path.dirname(args.path),
                  }
                : undefined,
          );
          plugin.onResolve({ filter: packageFilter }, async (args) => {
            if (args.kind === "entry-point") return undefined;
            if (/^(?:npm:)?@supabase\/supabase-js(?:@2)?$/.test(args.path))
              return external(databaseClientPackage);
            if (args.path.startsWith("npm:")) return external(args.path);
            if (args.path.startsWith("node:"))
              return { path: args.path, external: true };
            if (/^(?:jsr:|https?:)/.test(args.path))
              throw new Error("Unresolved external dependency: " + args.path);
            const mapped = importMap[args.path];
            if (mapped?.startsWith("npm:")) return external(mapped);
            const packageName = args.path.startsWith("@")
              ? args.path.split("/").slice(0, 2).join("/")
              : args.path.split("/")[0];
            // Existing installed packages are pinned in emitted npm
            // specifiers. A missing package remains a build error.
            const version = await installedVersion(packageName);
            require.resolve(args.path);
            return external(
              `npm:${packageName}@${version}${args.path.slice(packageName.length)}`,
            );
          });
        },
      },
    ],
  };
  const result = await build(options);
  const output = result.outputFiles[0];
  const [outputMeta] = Object.values(result.metafile.outputs);
  // The functions server calls the default export of each module.
  if (!outputMeta.exports.includes("default"))
    throw new Error("Expected a default export handler in " + entry);
  // Only imports that are left in the output need an installed package.
  const dependencies = {};
  for (const { path: importPath } of outputMeta.imports) {
    for (const specifier of specifiers.get(importPath) ?? []) {
      const { name: packageName, pin } = npmDependency(specifier, true);
      if (dependencies[packageName] && dependencies[packageName] !== pin)
        throw new Error("Conflicting versions of " + packageName);
      dependencies[packageName] = pin;
    }
  }
  const summary = {
    name,
    ...profile,
    bytes: output.contents.byteLength,
    dependencies,
    inputs: Object.entries(outputMeta.inputs)
      .filter(([, value]) => value.bytesInOutput > 0)
      .map(([file]) => file)
      .sort(),
    externalImports: outputMeta.imports.map((item) => item.path).sort(),
  };
  if (compare) {
    specialize = false;
    const baseline = await build({
      ...options,
      define: {
        ...options.define,
        "import.meta.openRouterFixtures": String(local),
      },
    });
    summary.fullCatalogBytes = baseline.outputFiles[0].contents.byteLength;
    summary.reductionPercent = Math.round(
      (1 - summary.bytes / summary.fullCatalogBytes) * 100,
    );
  }
  await mkdir(path.dirname(output.path), { recursive: true });
  await writeFile(output.path + ".tmp", output.contents);
  await rename(output.path + ".tmp", output.path);
  await writeFile(
    path.join(
      path.dirname(output.path),
      local ? "dependencies.local.json" : "dependencies.json",
    ),
    JSON.stringify(summary, null, 2) + "\n",
  );
  summaries.push(summary);
  process.stdout.write(
    `${name}: ${Math.round(summary.bytes / 1024)} KiB; ${profile.services.length} services, ${profile.storage.length} stores, ${profile.workflows.length} workflows${compare ? `; ${summary.reductionPercent}% smaller than full catalog` : ""}\n`,
  );
}
const selectedEntries = entries.filter(
  (entry) =>
    !requested.length || requested.includes(path.basename(path.dirname(entry))),
);
if (analyzeOnly) {
  for (const entry of selectedEntries) {
    const name = path.basename(path.dirname(entry));
    process.stdout.write(
      JSON.stringify({ name, ...compiler.analyze(entry) }) + "\n",
    );
  }
} else {
  const queue = selectedEntries.map((entry) => {
    const profile = compiler.analyze(entry);
    return { entry, profile, templates: compiler.templates(profile) };
  });
  // The program takes several hundred MB. Free it before esbuild starts.
  compiler = undefined;
  await Promise.all(
    Array.from(
      { length: Math.min(compileConcurrency, queue.length) },
      async () => {
        while (queue.length) {
          try {
            await compileEntry(queue.shift());
          } catch (error) {
            // The other workers take no new function.
            queue.length = 0;
            throw error;
          }
        }
      },
    ),
  );
}
if (!analyzeOnly) {
  process.stdout.write(
    `Compiled ${summaries.length} cloud functions with selected dependency profiles.\n`,
  );
}
