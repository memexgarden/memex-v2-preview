import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  generateRegistry,
  registryList,
  verifyLicense,
} from "./ui-registry.ts";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const root = path.resolve(
  values.root ?? fileURLToPath(new URL("..", import.meta.url)),
);
const withoutUseClient = (content: Buffer) =>
  Buffer.from(
    content.toString("utf8").replace(/^"use client";?\r?\n(?:\r?\n)?/, ""),
  );

async function files(
  directory: string,
  prefix: string,
): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>();
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    },
  )) {
    const filename = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) {
      for (const [name, content] of await files(
        path.join(directory, entry.name),
        filename,
      )) {
        result.set(name, content);
      }
    } else if (entry.isFile()) {
      result.set(filename, await readFile(path.join(directory, entry.name)));
    } else {
      throw new Error(`Not a generated file: ${filename}`);
    }
  }
  return result;
}

async function check() {
  const names = await registryList(root);
  const directory = `src/features/core/ui/coss`;
  const actual = await files(path.join(root, "client", directory), directory);
  if (!names.length) {
    if (actual.size) {
      throw new Error(`Unexpected coss files with an empty component list.`);
    }
    return;
  }
  const { generated, pin } = await generateRegistry(root, names);
  const css = `src/features/core/ui/coss.css`;
  if (generated.has(css)) {
    actual.set(
      css,
      await readFile(path.join(root, "client", css)).catch(() =>
        Buffer.alloc(0),
      ),
    );
  }

  const license = actual.get(`${directory}/LICENSE`);
  verifyLicense(license ?? "");
  actual.delete(`${directory}/LICENSE`);

  const differences = [...new Set([...generated.keys(), ...actual.keys()])]
    .filter((filename) => {
      const expected = generated.get(filename);
      const content = actual.get(filename);
      return (
        !expected ||
        !content ||
        !withoutUseClient(expected).equals(withoutUseClient(content))
      );
    })
    .toSorted();
  if (differences.length) {
    throw new Error(
      `Generated coss files differ:\n${differences.map((filename) => `  ${filename}`).join("\n")}\nRun pnpm exec node scripts/install-coss.ts. Put a project fork in core/ui/project-registry/, not coss/.`,
    );
  }
  console.log(`Checked ${generated.size} coss files with CLI ${pin}.`);
}

try {
  await check();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
