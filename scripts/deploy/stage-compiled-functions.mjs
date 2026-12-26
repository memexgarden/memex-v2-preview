import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  COMPILED_FOLDER,
  compiledEntrypoint,
} from "../edge-functions/entrypoint.mjs";

/**
 * Copies functions that build-edge-functions.mjs compiled to
 * `<stageDir>/functions/<slug>/index.mjs`, and the chunks that they share to
 * `<stageDir>/functions/_chunks`. Returns the npm packages that they import,
 * with the exact versions.
 */
export async function stageCompiledFunctions({
  serverRoot,
  stageDir,
  functions,
}) {
  const compiledRoot = path.join(serverRoot, COMPILED_FOLDER);
  const dependencies = {};
  const files = new Set();
  for (const { slug } of functions) {
    const summary = JSON.parse(
      await readFile(
        path.join(
          path.dirname(path.join(serverRoot, compiledEntrypoint(slug))),
          "dependencies.json",
        ),
        "utf8",
      ),
    );
    for (const [name, version] of Object.entries(summary.dependencies)) {
      if (dependencies[name] && dependencies[name] !== version)
        throw new Error("Conflicting versions of " + name);
      dependencies[name] = version;
    }
    for (const file of summary.files) files.add(file);
  }
  await Promise.all(
    [...files].map(async (file) => {
      const target = path.join(stageDir, "functions", file);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(compiledRoot, file), target);
    }),
  );
  return { dependencies };
}
