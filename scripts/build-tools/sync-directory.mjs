import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";

// Shared chunks go first, so that no function names a chunk that is not there.
// manifest.json goes last: nodemon restarts the server when it changes.
function copyOrder({ name }) {
  if (name === "_chunks") return 0;
  return name === "manifest.json" ? 2 : 1;
}

async function copyTree(sourceDir, targetDir) {
  await mkdir(targetDir, { recursive: true });
  const entries = await readdir(sourceDir, { withFileTypes: true });
  entries.sort((a, b) => copyOrder(a) - copyOrder(b));
  for (const entry of entries) {
    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);
    if (entry.isDirectory()) await copyTree(source, target);
    else await copyFile(source, target);
  }
}

async function removeExtraFiles(sourceDir, targetDir) {
  const kept = new Map(
    (await readdir(sourceDir, { withFileTypes: true })).map((entry) => [
      entry.name,
      entry,
    ]),
  );
  for (const name of await readdir(targetDir)) {
    const target = path.join(targetDir, name);
    const source = kept.get(name);
    if (!source) await rm(target, { recursive: true, force: true });
    else if (source.isDirectory())
      await removeExtraFiles(path.join(sourceDir, name), target);
  }
}

/**
 * Makes a folder that a running server uses equal to `sourceDir`. The old
 * files stay until all new ones are in place, because an old function can
 * still load its chunks.
 */
export async function syncDirectoryInPlace(sourceDir, targetDir) {
  await copyTree(sourceDir, targetDir);
  await removeExtraFiles(sourceDir, targetDir);
}
