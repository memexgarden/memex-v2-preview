import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { compiledEntrypoint } from "../edge-functions/entrypoint.mjs";

/**
 * Copies functions that build-edge-functions.mjs compiled to
 * `<stageDir>/functions/<slug>/index.mjs`. Returns the npm packages that they
 * import, with the exact versions.
 */
export async function stageCompiledFunctions({
  serverRoot,
  stageDir,
  functions,
}) {
  const dependencies = {};
  for (const { slug } of functions) {
    const compiled = path.join(serverRoot, compiledEntrypoint(slug));
    const summary = JSON.parse(
      await readFile(
        path.join(path.dirname(compiled), "dependencies.json"),
        "utf8",
      ),
    );
    for (const [name, version] of Object.entries(summary.dependencies)) {
      if (dependencies[name] && dependencies[name] !== version)
        throw new Error("Conflicting versions of " + name);
      dependencies[name] = version;
    }
    const target = path.join(stageDir, "functions", slug, "index.mjs");
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(compiled, target);
  }
  return { dependencies };
}
