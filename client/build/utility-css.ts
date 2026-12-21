// Writes the foundation sheet and the utility sheet of the given source files
// to an output directory, with the compiler of the build:
// `node build/utility-css.ts --outDir <dir> <file>...`.
// `scripts/check-coss-css.ts` checks the theme with this output.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { UtilitySheets } from "./chunk-utilities.ts";

const { values, positionals } = parseArgs({
  options: { outDir: { type: "string" } },
  allowPositionals: true,
});
if (!values.outDir || !positionals.length) {
  throw new Error("Usage: utility-css.ts --outDir <dir> <file>...");
}
const sheets = new UtilitySheets();
const candidates = positionals.flatMap((file) =>
  sheets.getFileCandidates(path.resolve(file)),
);
await writeFile(
  path.join(values.outDir, "foundation.css"),
  (await sheets.getFoundation()).css,
);
await writeFile(
  path.join(values.outDir, "utilities.css"),
  await sheets.buildSheet(candidates, "minified"),
);
