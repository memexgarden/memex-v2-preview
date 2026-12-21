import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { writeStyleGuide } from "./coss-style-guide.ts";
import {
  generateRegistry,
  licenseUrl,
  registryList,
  registryText,
  verifyLicense,
} from "./ui-registry.ts";

const { values, positionals } = parseArgs({
  options: { root: { type: "string" } },
  allowPositionals: true,
});
const root = path.resolve(
  values.root ?? fileURLToPath(new URL("..", import.meta.url)),
);
const names = [
  ...new Set([
    ...(await registryList(root)),
    ...positionals.map((name) => name.replace(/^@coss\//, "")),
  ]),
];
const { generated } = await generateRegistry(root, names);
const license = await registryText(licenseUrl);
verifyLicense(license);
for (const [filename, content] of generated) {
  const target = path.join(root, "client", filename);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
  console.log(filename);
}
await writeFile(
  path.join(root, "client/src/features/core/ui/coss/LICENSE"),
  license,
);
await writeStyleGuide(root);
