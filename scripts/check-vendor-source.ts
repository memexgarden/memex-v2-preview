import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const root = path.resolve(
  values.root ?? fileURLToPath(new URL("..", import.meta.url)),
);
const vendor = path.join(root, "client/src/features/core/ui/vendor");

if (existsSync(vendor)) {
  for (const entry of readdirSync(vendor, { withFileTypes: true })) {
    if (entry.name === ".gitkeep" && entry.isFile()) {
      continue;
    }
    if (!entry.isDirectory()) {
      console.error(
        `${path.relative(root, path.join(vendor, entry.name))}: Put copied source in vendor/<registry>/ with its LICENSE file.`,
      );
      process.exitCode = 1;
      continue;
    }
    const license = path.join(vendor, entry.name, "LICENSE");
    if (
      !existsSync(license) ||
      !lstatSync(license).isFile() ||
      !readFileSync(license, "utf8").trim()
    ) {
      console.error(
        `${path.relative(root, license)}: Keep a nonempty upstream LICENSE file in each vendor registry folder.`,
      );
      process.exitCode = 1;
    }
  }
}
