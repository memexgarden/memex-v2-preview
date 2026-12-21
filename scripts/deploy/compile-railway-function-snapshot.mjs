import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import { build } from "esbuild";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const runtimeDeps = path.join(
  repo,
  "client/touchpoints/self-hosting/runtime-dependencies",
);
const defaultVersions = JSON.parse(
  await readFile(path.join(runtimeDeps, "package.json"), "utf8"),
).dependencies;
const compileConcurrency = 8;
const { packageManager } = JSON.parse(
  await readFile(path.join(repo, "package.json"), "utf8"),
);

// The compiled function sources import packages as npm:<name>, sometimes with
// an exact version or a major. Resolve unversioned imports against the repo's existing runtime pins.
function resolveNpm(specifier, dependencies) {
  const match =
    /^(?<name>(?:@[^/@]+\/)?[^/@]+)(?:@(?<version>[^/]+))?(?<subpath>\/.*)?$/.exec(
      specifier,
    );
  if (!match) throw new Error("Unsupported npm specifier: " + specifier);
  const { name, version, subpath = "" } = match.groups;
  const pin =
    version && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)
      ? version
      : defaultVersions[name];
  if (!pin || (version && version !== pin && version !== pin.split(".")[0])) {
    throw new Error(
      "Missing a compatible locked runtime dependency for " + specifier,
    );
  }
  if (dependencies[name] && dependencies[name] !== pin) {
    throw new Error("Conflicting snapshots of " + name);
  }
  dependencies[name] = pin;
  return { path: name + subpath, external: true };
}

async function compileFunction({ snapshotDir, stageDir, row, dependencies }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug))
    throw new Error("Invalid function slug");
  const filename = path.basename(row.entrypoint_path ?? "");
  if (filename !== "index.js") {
    throw new Error(
      "Expected a compiled production entrypoint for " + row.slug,
    );
  }
  const root = path.join(snapshotDir, "functions");
  const entry = path.join(root, row.slug, filename);
  const outfile = path.join(stageDir, "functions", row.slug, "index.mjs");
  const source = await readFile(entry, "utf8");
  const { metafile } = await build({
    absWorkingDir: root,
    stdin: {
      contents: source,
      sourcefile: entry,
      resolveDir: path.dirname(entry),
      loader: "js",
    },
    outfile,
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    charset: "utf8",
    minifyWhitespace: true,
    metafile: true,
    logLevel: "silent",
    plugins: [
      {
        name: "deployed-function-imports",
        setup(plugin) {
          plugin.onResolve({ filter: /^npm:/ }, (args) =>
            resolveNpm(args.path.slice(4), dependencies),
          );
          plugin.onResolve({ filter: /^(?:https?:|jsr:)/ }, (args) => {
            throw new Error("Unresolved external dependency: " + args.path);
          });
        },
      },
    ],
  });
  // The functions server calls the default export of each module.
  if (!Object.values(metafile.outputs)[0].exports.includes("default"))
    throw new Error("Expected a default export handler in " + entry);
}

export async function compileRailwayFunctionSnapshot({
  snapshotDir,
  stageDir,
  functions,
  writeLockfile = true,
}) {
  const dependencies = {};
  if (functions.some((row) => row.verify_jwt)) {
    resolveNpm("@supabase/supabase-js", dependencies);
  }
  // esbuild compiles in its own process, so several functions compile at
  // once.
  const queue = [...functions];
  await Promise.all(
    Array.from(
      { length: Math.min(compileConcurrency, queue.length) },
      async () => {
        while (queue.length) {
          const row = queue.shift();
          try {
            await compileFunction({
              snapshotDir,
              stageDir,
              row,
              dependencies,
            });
          } catch (error) {
            // The other workers take no new function.
            queue.length = 0;
            throw new Error(
              "Failed to build " + row.slug + ": " + error.message,
              { cause: error },
            );
          }
        }
      },
    ),
  );
  await mkdir(stageDir, { recursive: true });
  if (!writeLockfile) {
    return { dependencies };
  }
  const manifest = {
    name: "memex-railway-functions",
    private: true,
    type: "module",
    engines: { node: ">=24 <25" },
    packageManager,
    dependencies: Object.fromEntries(Object.entries(dependencies).sort()),
  };
  await writeFile(
    path.join(stageDir, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  await cp(
    path.join(runtimeDeps, "pnpm-lock.yaml"),
    path.join(stageDir, "pnpm-lock.yaml"),
  );
  execFileSync(
    "pnpm",
    [
      "install",
      "--lockfile-only",
      "--no-frozen-lockfile",
      "--ignore-scripts",
      "--ignore-workspace",
      "--prefer-offline",
    ],
    {
      cwd: stageDir,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  return { dependencies };
}
