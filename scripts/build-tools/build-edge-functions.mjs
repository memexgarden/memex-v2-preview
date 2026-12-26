import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir, mkdir, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  deleteOldChunks,
  readOutputs,
  summarizeFunction,
} from "../edge-functions/compiled-output.mjs";
import {
  COMPILED_FOLDER,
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
const requested = process.argv.slice(2).filter((arg) => arg !== "--local");
const local = process.argv.includes("--local");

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
const entries = new Map();
for (const name of Object.keys(configuredFunctions).sort()) {
  const route = routes[name];
  if (Boolean(route) === customEntries.has(name))
    throw new Error(
      `Give "${name}" either a route in a function-routes.json or server/functions/${name}/index.ts, not both.`,
    );
  if (customEntries.has(name)) {
    entries.set(name, path.join(functionsRoot, name, "index.ts"));
    continue;
  }
  const entry = path.join(serverRoot, routeEntrypoint(name));
  const source = routeEntrySource(route);
  if (!existsSync(entry) || (await readFile(entry, "utf8")) !== source) {
    await mkdir(path.dirname(entry), { recursive: true });
    await writeFile(entry, source);
  }
  entries.set(name, entry);
}
for (const name of requested) {
  if (!Object.hasOwn(configuredFunctions, name))
    throw new Error(`Unknown cloud function: ${name}`);
}
const selected = requested.length
  ? [...new Set(requested)]
  : [...entries.keys()];
const outputRoot = path.join(serverRoot, COMPILED_FOLDER);
const outputEntry = (name) =>
  path.relative(
    outputRoot,
    path.join(serverRoot, compiledEntrypoint(name, local)),
  );
// Pins the npm specifiers that the Node functions build resolves.
const importMap = JSON.parse(
  await readFile(path.join(functionsRoot, "import-map.json"), "utf8"),
).imports;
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
// The npm specifiers behind each package import in the output.
const specifiers = new Map();
function external(specifier) {
  const { path: importPath } = npmDependency(specifier);
  const known = specifiers.get(importPath) ?? new Set();
  specifiers.set(importPath, known.add(specifier));
  return { path: importPath, external: true };
}

// One build for all functions. A server process loads many of them, so code
// that two functions use goes to a chunk that the process loads once.
const result = await build({
  absWorkingDir: root,
  // Its paths resolve ~/ and @app/common/ to server/src and common/src.
  tsconfig: path.join(functionsRoot, "tsconfig.json"),
  entryPoints: Object.fromEntries(
    selected.map((name) => [
      outputEntry(name).replace(/\.mjs$/, ""),
      entries.get(name),
    ]),
  ),
  outdir: outputRoot,
  outExtension: { ".js": ".mjs" },
  // The name depends on the content: a process never mixes two builds.
  chunkNames: "_chunks/[name]-[hash]",
  write: false,
  bundle: true,
  splitting: true,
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
    "import.meta.openRouterFixtures": String(local),
  },
  legalComments: "none",
  metafile: true,
  logLevel: "silent",
  // The output would import a file that is not in the build.
  logOverride: { "unsupported-dynamic-import": "error" },
  plugins: [
    {
      name: "npm-dependencies",
      setup(plugin) {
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
          // dependencies.json pins the installed version. A missing package
          // remains a build error.
          const version = await installedVersion(packageName);
          require.resolve(args.path);
          return external(
            `npm:${packageName}@${version}${args.path.slice(packageName.length)}`,
          );
        });
      },
    },
  ],
});

const outputs = readOutputs({ metafile: result.metafile, root, outputRoot });
const summaries = selected.map((name) => ({
  name,
  ...summarizeFunction({ entry: outputEntry(name), outputs, specifiers }),
}));

async function writeAtomic(file, contents) {
  const temporary = `${file}.${process.pid}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(temporary, contents);
  await rename(temporary, file);
}
// Chunks first: an entry never names a chunk that is not there.
const isChunk = ({ path: file }) =>
  path.basename(path.dirname(file)) === "_chunks";
for (const files of [
  result.outputFiles.filter(isChunk),
  result.outputFiles.filter((file) => !isChunk(file)),
]) {
  await Promise.all(files.map((file) => writeAtomic(file.path, file.contents)));
}
await Promise.all(
  summaries.map((summary) =>
    writeAtomic(
      path.join(
        outputRoot,
        summary.name,
        local ? "dependencies.local.json" : "dependencies.json",
      ),
      JSON.stringify(summary, null, 2) + "\n",
    ),
  ),
);
await deleteOldChunks(path.join(outputRoot, "_chunks"));

// Functions share chunks, so a chunk that fails to load breaks all of them.
// Every build loads each one here, before a deploy can use it.
execFileSync(
  process.execPath,
  [
    path.join(root, "scripts/edge-functions/check-functions-load.mjs"),
    outputRoot,
  ],
  {
    env: {},
    input: JSON.stringify({
      entries: summaries.map(({ entry }) => entry),
      files: [...new Set(summaries.flatMap(({ files }) => files))],
    }),
    stdio: ["pipe", "inherit", "inherit"],
  },
);

const bytes = result.outputFiles.reduce(
  (total, file) => total + file.contents.byteLength,
  0,
);
process.stdout.write(
  `Compiled and loaded ${summaries.length} cloud functions with ${result.outputFiles.length - summaries.length} shared chunks, ${Math.round(bytes / 1024)} KiB in total.\n`,
);
