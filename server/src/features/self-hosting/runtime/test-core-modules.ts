import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build, type BuildOptions } from "esbuild";

export const REPO_ROOT = path.resolve(__dirname, "../../../../..");
const SERVER_ROOT = path.join(REPO_ROOT, "server");
const SERVICES = path.join(SERVER_ROOT, "services/railway");

/** The entry of each module of core. Auth and storage need no build. */
export async function buildCoreModules(functionNames: string[]) {
  // Below server/, so that the bundles find the installed packages.
  await mkdir(path.join(SERVER_ROOT, "build"), { recursive: true });
  const folder = await mkdtemp(path.join(SERVER_ROOT, "build/core-stop-"));
  const options: BuildOptions = {
    absWorkingDir: REPO_ROOT,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    packages: "external",
    alias: { "@app/common": path.join(REPO_ROOT, "common/src") },
    logLevel: "error",
  };
  const entries = {
    auth: path.join(SERVICES, "auth/server.mjs"),
    storage: path.join(SERVICES, "storage-gateway/server.mjs"),
    functions: path.join(folder, "functions.mjs"),
    server: path.join(folder, "server.mjs"),
  };
  const { readFunctionRoutes, routeEntrypoint, routeEntrySource } =
    await import(
      pathToFileURL(
        path.join(REPO_ROOT, "scripts/edge-functions/entrypoint.mjs"),
      ).href
    );
  const routes = await readFunctionRoutes(path.join(SERVER_ROOT, "src"));
  await Promise.all([
    build({
      ...options,
      entryPoints: [path.join(SERVICES, "functions/server.mjs")],
      outfile: entries.functions,
      tsconfig: path.join(SERVER_ROOT, "tsconfig.json"),
    }),
    build({
      ...options,
      entryPoints: [path.join(SERVER_ROOT, "src/runtime/self-hosted/index.ts")],
      outfile: entries.server,
      tsconfig: path.join(SERVER_ROOT, "tsconfig.json"),
    }),
    ...functionNames.map(async (name) => {
      // The same generated entry as the one of the functions build.
      const entry = path.join(SERVER_ROOT, routeEntrypoint(name));
      await mkdir(path.dirname(entry), { recursive: true });
      await writeFile(entry, routeEntrySource(routes[name]));
      await build({
        ...options,
        entryPoints: [entry],
        outfile: path.join(folder, `functions/${name}/index.mjs`),
        tsconfig: path.join(SERVER_ROOT, "functions/tsconfig.json"),
        define: { "import.meta.requestFixtures": "false" },
      });
    }),
    writeFile(
      path.join(folder, "manifest.json"),
      JSON.stringify({
        tier: "self-hosted",
        functions: functionNames.map((slug) => ({ slug })),
      }),
    ),
  ]);
  return {
    entries,
    remove: () => rm(folder, { recursive: true, force: true }),
  };
}

export type CoreModules = Awaited<ReturnType<typeof buildCoreModules>>;
