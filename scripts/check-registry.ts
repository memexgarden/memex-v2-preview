import { existsSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isProjectPath, readVersionFile } from "./template-files.ts";

export interface RegistryItem {
  name: string;
  type: string;
  dependencies?: string[];
  registryDependencies?: string[];
  files: { path: string; target?: string; type?: string }[];
}

/**
 * True for a template item that the project left out: `ownPaths` of
 * `template-version.json` names each of its files, and none exists. An item
 * with only some of its files is not left out, so the check then fails.
 */
function leftOut({ root, item }: { root: string; item: RegistryItem }) {
  const ownPaths = readVersionFile({ root })?.ownPaths;
  return (
    item.files.length > 0 &&
    item.files.every(
      ({ path: file }) =>
        isProjectPath({ ownPaths, file }) && !existsSync(path.join(root, file)),
    )
  );
}

export async function readRegistries(root: string) {
  root = await realpath(root);
  const legacy = path.join(root, "client/registry.json");
  if (
    await readFile(legacy, "utf8").then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") {
          return false;
        }
        throw error;
      },
    )
  ) {
    throw new Error(
      "Old registry layout: Move project items from client/registry.json to registry.project.json at the repository root. Move their source from client/src/features/core/ui/registry/<group>/ to client/src/features/core/ui/project-registry/<group>/. Update files[].path, files[].target, and imports to the new source paths, then remove client/registry.json. Keep template items in registry.json and registry/.",
    );
  }
  const names = new Set<string>();
  const omitted = new Set<string>();
  const registries = [];
  for (const [filename, layer] of [
    ["registry.json", "registry"],
    ["registry.project.json", "project-registry"],
  ] as const) {
    const text = await readFile(path.join(root, filename), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (filename === "registry.project.json" && error.code === "ENOENT") {
          return undefined;
        }
        throw error;
      },
    );
    const registry = JSON.parse(text ?? '{"items":[]}') as {
      items: RegistryItem[];
    };
    if (!Array.isArray(registry.items)) {
      throw new Error(`${filename}: items must be an array.`);
    }
    const directory = `client/src/features/core/ui/${layer}/`;
    const sources = new Set<string>();
    const included: RegistryItem[] = [];
    for (const item of registry.items) {
      if (names.has(item.name)) {
        throw new Error(
          `Duplicate registry item name: ${item.name}. Use a different name in ${filename}.`,
        );
      }
      names.add(item.name);
      if (layer === "registry" && leftOut({ root, item })) {
        omitted.add(item.name);
        continue;
      }
      included.push(item);
      for (const file of item.files) {
        if (
          !file.path.startsWith(directory) ||
          path.posix.normalize(file.path) !== file.path ||
          file.path.includes("\\")
        ) {
          throw new Error(
            `${filename}: ${file.path} must be in ${directory}. Move project items to registry.project.json and project-registry/.`,
          );
        }
        const resolved = await realpath(path.join(root, file.path)).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") {
              throw new Error(
                `${filename}: ${item.name} needs ${file.path}, which is missing. Restore it. A project leaves out a template item only when it has none of the item's files and "ownPaths" in template-version.json names them all.`,
              );
            }
            throw error;
          },
        );
        const allowedDirectory = path.resolve(root, directory);
        if (!resolved.startsWith(allowedDirectory + path.sep)) {
          throw new Error(
            `${filename}: ${file.path} must not link outside ${directory}.`,
          );
        }
        sources.add(file.path);
      }
    }
    for (const file of await readdir(path.join(root, directory), {
      recursive: true,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    })) {
      if (
        /\.(tsx?|css)$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !sources.has(directory + file)
      ) {
        throw new Error(
          `${directory}${file}: Add this part to ${filename}. Move project items out of registry.json into registry.project.json and project-registry/.`,
        );
      }
    }
    if (text !== undefined) {
      registries.push({
        filename,
        ...registry,
        items: included,
        omitted: registry.items
          .map((item) => item.name)
          .filter((name) => omitted.has(name)),
      });
    }
  }
  const items = registries.flatMap((registry) => registry.items);
  for (const item of items) {
    const missing = item.registryDependencies?.find((name) =>
      omitted.has(name),
    );
    if (missing) {
      throw new Error(
        `${item.name}: It depends on ${missing}, which the project leaves out.`,
      );
    }
  }
  await checkItemImports(root, items);
  return registries;
}

async function checkItemImports(root: string, items: RegistryItem[]) {
  const byName = new Map(items.map((item) => [item.name, item]));
  for (const item of items) {
    const included = new Set<string>();
    const visit = (entry: RegistryItem) => {
      for (const file of entry.files) {
        included.add(file.path);
      }
      for (const name of entry.registryDependencies ?? []) {
        const dependency = byName.get(name);
        if (
          dependency &&
          !dependency.files.every((file) => included.has(file.path))
        ) {
          visit(dependency);
        }
      }
    };
    visit(item);
    for (const file of item.files) {
      const source = await readFile(path.join(root, file.path), "utf8");
      for (const match of source.matchAll(
        /(?:from\s*|import\s*)["'](\.[^"']+)["']/g,
      )) {
        const target = path.posix
          .normalize(path.posix.join(path.posix.dirname(file.path), match[1]!))
          .replace(/\.js$/, "");
        if (
          target.includes("/ui/registry/") ||
          target.includes("/ui/project-registry/")
        ) {
          if (
            ![target, target + ".ts", target + ".tsx", target + ".css"].some(
              (candidate) => included.has(candidate),
            )
          ) {
            throw new Error(
              item.name +
                ": " +
                file.path +
                " imports " +
                match[1] +
                " outside its files and registry dependencies.",
            );
          }
        }
      }
    }
  }
}

export async function buildRegistries(root: string, output: string) {
  const registries = await readRegistries(root);
  // The CLI builds each listed item, so it gets the lists without the items
  // that the project leaves out.
  const temporary = await mkdtemp(path.join(os.tmpdir(), "registry-build-"));
  try {
    for (const { filename, omitted: _omitted, ...registry } of registries) {
      const list = path.join(temporary, filename);
      await writeFile(list, JSON.stringify(registry));
      execFileSync(
        "pnpm",
        ["exec", "shadcn", "build", list, "--output", output],
        { cwd: root, stdio: "pipe" },
      );
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return registries;
}

if (
  process.argv[1] &&
  // Real paths on both sides: on macOS, /var is a link to /private/var, and
  // Node gives the module its real path.
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const { values } = parseArgs({
    options: { root: { type: "string" }, output: { type: "string" } },
  });
  const root = path.resolve(
    values.root ?? fileURLToPath(new URL("..", import.meta.url)),
  );
  try {
    const registries = await buildRegistries(
      root,
      path.resolve(root, values.output ?? ".cache/registry"),
    );
    for (const { filename, items, omitted } of registries) {
      console.log(
        `Checked ${items.length} items of ${filename}.${omitted.length ? ` The project leaves out: ${omitted.join(", ")}.` : ""}`,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
