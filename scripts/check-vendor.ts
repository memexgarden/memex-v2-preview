import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  generateVendor,
  vendorFiles,
  vendorItem,
  vendorList,
  vendorRegistries,
  verifyVendorLicense,
} from "./vendor-registry.ts";
import type { VendorRegistry } from "./vendor-registry.ts";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const root = path.resolve(
  values.root ?? fileURLToPath(new URL("..", import.meta.url)),
);
try {
  const names = await vendorList(root);
  for (const registry of Object.keys(vendorRegistries) as VendorRegistry[]) {
    const items = names
      .map(vendorItem)
      .filter((item) => item.registry === registry)
      .map((item) => item.item);
    const actual = await vendorFiles(root, registry);
    if (!items.length) {
      if (actual.size) {
        throw new Error(
          `Unexpected ${registry} files with an empty vendor component list. Add the installed items to scripts/vendor-components.project.json.`,
        );
      }
      continue;
    }
    const directory = `src/features/core/ui/vendor/${registry.slice(1)}`;
    verifyVendorLicense(registry, actual.get(`${directory}/LICENSE`) ?? "");
    actual.delete(`${directory}/LICENSE`);
    const { generated, pin } = await generateVendor(root, registry, items);
    const differences = [...new Set([...actual.keys(), ...generated.keys()])]
      .filter((filename) => {
        const expected = generated.get(filename);
        const content = actual.get(filename);
        return !expected || !content || !expected.equals(content);
      })
      .toSorted();
    if (differences.length) {
      throw new Error(
        `Generated ${registry} files differ:\n${differences.map((filename) => `  ${filename}`).join("\n")}\nRun pnpm exec node scripts/install-vendor.ts. Do not edit copied source. The files also differ after the live registry changes. A template sync does not refresh them in a project.`,
      );
    }
    console.log(`Checked ${generated.size} ${registry} files with CLI ${pin}.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
