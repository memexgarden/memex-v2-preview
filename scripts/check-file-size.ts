// The pre-commit hook stops a commit that makes a file over 5,000 tokens
// larger (see check-staged-file-size.ts). `git commit --no-verify`, a commit
// on the GitHub site, or a clone without the hooks goes around it, so CI runs
// this check also. Each file that is over the limit now is in
// `baselines/file-size.json` with its size, and may not grow. A file that is
// not in the baseline may not go over the limit. So the check stops growth,
// and does not force a split of each large file at once.
//
// The check reads the same files as the hook: each file of the working tree
// that Git tracks or does not ignore, except binary files and the files that
// `.gitattributes` marks as `linguist-generated`.
//
// `--update` makes the baseline smaller: it removes each file that is now
// under the limit, and writes the smaller size of a file that shrank. It
// never accepts growth. `--update --accept-growth` also adds new files over
// the limit and writes larger sizes. Only a person decides that.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BINARY_TEST_BYTES, MAX_BYTES } from "./file-size-limit.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const BASELINE = path.join(root, "scripts/baselines/file-size.json");

const update = process.argv.includes("--update");
const acceptGrowth = process.argv.includes("--accept-growth");
if (acceptGrowth && !update) {
  console.error("--accept-growth works only with --update.");
  process.exit(2);
}

const git = (args: string[], input?: string) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    input,
    maxBuffer: 1 << 28,
  });

const listed = git([
  "ls-files",
  "-z",
  "--cached",
  "--others",
  "--exclude-standard",
])
  .split("\0")
  .filter(Boolean);
const sizes = new Map<string, number>();
for (const file of new Set(listed)) {
  const full = path.join(root, file);
  // A deleted file that is still in the index, a symbolic link, or a
  // submodule is not a file to read.
  if (!existsSync(full)) {
    continue;
  }
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (stat?.isFile() && !stat.isSymbolicLink()) {
    sizes.set(file, stat.size);
  }
}

const large = [...sizes].filter(([, size]) => size > MAX_BYTES);
const attributes = large.length
  ? git(
      ["check-attr", "-z", "--stdin", "linguist-generated"],
      large.map(([file]) => `${file}\0`).join(""),
    ).split("\0")
  : [];
const generated = new Set<string>();
for (let index = 0; index + 2 < attributes.length; index += 3) {
  const value = attributes[index + 2];
  if (value === "set" || value === "true") {
    generated.add(attributes[index] ?? "");
  }
}
const over = new Map(
  large.filter(
    ([file]) =>
      !generated.has(file) &&
      !readFileSync(path.join(root, file))
        .subarray(0, BINARY_TEST_BYTES)
        .includes(0),
  ),
);

const baseline: Record<string, number> = existsSync(BASELINE)
  ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Record<string, number>)
  : {};
const recorded = (file: string) => baseline[file] ?? 0;
const added = [...over].filter(([file]) => !(file in baseline));
const grown = [...over].filter(
  ([file, size]) => file in baseline && size > recorded(file),
);
const shrunk = [...over].filter(
  ([file, size]) => file in baseline && size < recorded(file),
);
const under = Object.keys(baseline).filter((file) => !over.has(file));
const bytes = (count: number) => `${count.toLocaleString("en")} bytes`;

console.log(
  `File size: ${sizes.size} files, ${over.size} over ${bytes(MAX_BYTES)}, ${added.length} new, ${grown.length} grown, ${shrunk.length} shrunk, ${under.length} now under the limit`,
);

if (update) {
  const next: Record<string, number> = {};
  for (const [file, size] of [...over].toSorted(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (file in baseline) {
      next[file] = acceptGrowth ? size : Math.min(size, recorded(file));
    } else if (acceptGrowth) {
      next[file] = size;
    }
  }
  writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(
    `Wrote ${path.relative(root, BASELINE)} (${Object.keys(next).length} files)`,
  );
  if (!acceptGrowth && (added.length > 0 || grown.length > 0)) {
    console.error(
      `Not written: ${added.length} new and ${grown.length} larger files. Split them, or ask a person to accept the growth.`,
    );
    process.exit(1);
  }
  process.exit(0);
}

if (shrunk.length > 0 || under.length > 0) {
  console.log(
    [
      "\nThese files shrank. Make the baseline smaller with `pnpm run check:file-size --update`:",
      ...shrunk.map(
        ([file, size]) =>
          `${file}: ${bytes(size)} (baseline ${bytes(recorded(file))})`,
      ),
      ...under.map((file) => `${file}: under the limit`),
    ].join("\n  "),
  );
}

if (added.length > 0 || grown.length > 0) {
  console.error(
    [
      "\nThese files are too large:",
      ...added.map(
        ([file, size]) =>
          `${file}: ${bytes(size)}, a new file over the limit of ${bytes(MAX_BYTES)}`,
      ),
      ...grown.map(
        ([file, size]) =>
          `${file}: ${bytes(size)}, ${bytes(size - recorded(file))} more than the baseline`,
      ),
    ].join("\n  "),
  );
  console.error(
    [
      "",
      "Split each file into files that are smaller than the limit. The message of",
      "the pre-commit hook, in scripts/check-staged-file-size.ts, says how. Do not",
      "use `--update --accept-growth` to make the check pass: only a person",
      "decides that a file may grow.",
    ].join("\n"),
  );
  process.exit(1);
}
