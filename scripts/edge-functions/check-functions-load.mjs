// Loads every compiled function and shared chunk in this process, as a server
// does. The build runs it with an empty environment.
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const outputRoot = process.argv[2];
const { entries, files } = JSON.parse(readFileSync(0, "utf8"));
const failures = [];
for (const file of files) {
  try {
    const module = await import(
      pathToFileURL(path.join(outputRoot, file)).href
    );
    if (entries.includes(file) && typeof module.default !== "function")
      throw new Error("Its default export is not a function.");
  } catch (error) {
    failures.push(file);
    console.error(`${file} does not load:`, error);
  }
}
if (failures.length)
  console.error(`${failures.length} compiled files do not load.`);
// A loaded module can hold the process open.
process.exit(failures.length ? 1 : 0);
