import { execFileSync } from "node:child_process";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { format, resolveConfig } from "prettier";
import { checkCossPackages, registryList } from "./ui-registry.ts";
import {
  checkVendorPackages,
  vendorItem,
  vendorList,
  vendorRegistries,
} from "./vendor-registry.ts";
import type { VendorRegistry } from "./vendor-registry.ts";

const { values, positionals } = parseArgs({
  options: { root: { type: "string" } },
  allowPositionals: true,
});
const root = path.resolve(
  values.root ?? fileURLToPath(new URL("..", import.meta.url)),
);
try {
  if (!positionals.length) {
    throw new Error(
      "Use pnpm run ui:add <@coss/name|@audiocn/name|@shadcn/name> [...].",
    );
  }
  const coss: string[] = [];
  const vendor: string[] = [];
  for (const name of positionals) {
    if (/^@coss\/[a-z0-9-]+$/.test(name)) {
      coss.push(name.slice(6));
    } else {
      vendorItem(name);
      vendor.push(name);
    }
  }
  const allCoss = [...new Set([...(await registryList(root)), ...coss])];
  const allVendor = [...new Set([...(await vendorList(root)), ...vendor])];
  if (coss.length) {
    await checkCossPackages(root, allCoss);
  }
  if (vendor.length) {
    for (const registry of Object.keys(vendorRegistries) as VendorRegistry[]) {
      const names = allVendor
        .map(vendorItem)
        .filter((item) => item.registry === registry)
        .map((item) => item.item);
      if (names.length) {
        await checkVendorPackages(root, registry, names);
      }
    }
  }
  const project = await access(path.join(root, "template-version.json")).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return false;
      }
      throw error;
    },
  );
  for (const [list, additions] of [
    ["coss", coss],
    ["vendor", vendor],
  ] as const) {
    if (!additions.length) {
      continue;
    }
    const filename = path.join(
      root,
      `scripts/${list}-components${project ? ".project" : ""}.json`,
    );
    const previous = await readFile(filename, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") {
          return "[]";
        }
        throw error;
      },
    );
    // An item that the project installs again is no longer left out.
    const names = [
      ...new Set([...(JSON.parse(previous) as string[]), ...additions]),
    ].filter(
      (name) => !name.startsWith("!") || !additions.includes(name.slice(1)),
    );
    const content = await format(JSON.stringify(names), {
      ...(await resolveConfig(filename)),
      filepath: filename,
    });
    await writeFile(filename, content);
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL(`install-${list}.ts`, import.meta.url)),
        "--root",
        root,
      ],
      { stdio: "inherit" },
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
