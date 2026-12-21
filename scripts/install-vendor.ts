import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { registryText } from "./ui-registry.ts";
import {
  generateVendor,
  vendorItem,
  vendorList,
  vendorRegistries,
  verifyVendorLicense,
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
  const names = [...new Set([...(await vendorList(root)), ...positionals])];
  for (const name of names) {
    vendorItem(name);
  }
  const pending = new Map<string, string | Buffer>();
  for (const registry of Object.keys(vendorRegistries) as VendorRegistry[]) {
    const items = names
      .map(vendorItem)
      .filter((item) => item.registry === registry)
      .map((item) => item.item);
    if (!items.length) {
      continue;
    }
    const { generated } = await generateVendor(root, registry, items);
    const license = await registryText(vendorRegistries[registry].licenseUrl);
    verifyVendorLicense(registry, license);
    for (const [filename, content] of generated) {
      pending.set(filename, content);
    }
    pending.set(
      `src/features/core/ui/vendor/${registry.slice(1)}/LICENSE`,
      license,
    );
  }
  for (const [filename, content] of pending) {
    const target = path.join(root, "client", filename);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
    console.log(filename);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
