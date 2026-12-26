import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { npmDependency } from "./runtime-dependencies.mjs";

const OLD_CHUNK_MS = 24 * 60 * 60 * 1000;

/** The outputs of the build, keyed by their path below the output folder. */
export function readOutputs({ metafile, root, outputRoot }) {
  const relative = (file) =>
    path.relative(outputRoot, path.resolve(root, file));
  const outputs = new Map();
  for (const [file, output] of Object.entries(metafile.outputs)) {
    outputs.set(relative(file), {
      exports: output.exports,
      files: output.imports
        .filter((item) => !item.external)
        .map((item) => relative(item.path)),
      packages: output.imports
        .filter((item) => item.external)
        .map((item) => item.path),
    });
  }
  return outputs;
}

/** The files and pinned npm packages that one function needs. */
export function summarizeFunction({ entry, outputs, specifiers }) {
  // The functions server calls the default export of each module.
  if (!outputs.get(entry)?.exports.includes("default"))
    throw new Error("Expected a default export handler in " + entry);
  const files = new Set([entry]);
  const dependencies = {};
  for (const file of files) {
    const output = outputs.get(file);
    // Staging renames the entry of a protected function.
    if (file !== entry && path.dirname(file) !== "_chunks")
      throw new Error(`${entry} must not import the function ${file}`);
    for (const imported of output.files) files.add(imported);
    for (const importPath of output.packages) {
      for (const specifier of specifiers.get(importPath) ?? []) {
        const { name, pin } = npmDependency(specifier, true);
        if (dependencies[name] && dependencies[name] !== pin)
          throw new Error("Conflicting versions of " + name);
        dependencies[name] = pin;
      }
    }
  }
  return { entry, files: [...files].sort(), dependencies };
}

/**
 * Deletes the chunks of earlier builds. Another build in this checkout can
 * still stage its own recent ones.
 */
export async function deleteOldChunks(folder, now = Date.now()) {
  for (const name of await readdir(folder).catch(() => [])) {
    const file = path.join(folder, name);
    const info = await stat(file).catch(() => null);
    if (info && now - info.mtimeMs > OLD_CHUNK_MS)
      await rm(file, { force: true });
  }
}
