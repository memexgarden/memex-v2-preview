import process from "node:process";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { branchPoint, runShipGates } from "./pre-review-check.mjs";
import { findBase } from "./publication-base.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const rawArgs = process.argv.slice(2);
const shipGates =
  rawArgs.includes("--ship-gates") ||
  process.env.VALIDATE_TOUCHED_SHIP_GATES === "1";
const staged = rawArgs.includes("--staged-size");
const shouldTypecheck =
  rawArgs.includes("--typecheck") ||
  process.env.VALIDATE_TOUCHED_TYPECHECK === "1";
const shouldSkipTypecheck =
  rawArgs.includes("--no-typecheck") ||
  process.env.VALIDATE_TOUCHED_TYPECHECK === "0";
const files = rawArgs.filter((arg) => !arg.startsWith("--"));
const lintableFiles = files.filter((file) =>
  /\.(?:ts|tsx|js|jsx|mjs)$/.test(file),
);

function sizeBase() {
  if (process.env.MEMEX_PUBLISH_BASE) {
    return branchPoint(process.env.MEMEX_PUBLISH_BASE);
  }
  if (shipGates && !staged) return branchPoint("origin/main");
  return findBase(process.cwd(), process.env).commit;
}

function inMergeOrReplay() {
  for (const name of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"]) {
    const res = spawnSync("git", ["rev-parse", "--git-path", name], {
      encoding: "utf8",
    });
    if (res.status === 0 && existsSync(res.stdout.trim())) {
      return true;
    }
  }
  return false;
}

// The branch check only reads HEAD. Give it a private HEAD and object store
// so a fix in the index or working tree can pass before it is committed.
function checkSize(base) {
  const git = (args, options = {}) =>
    execFileSync("git", args, { encoding: "utf8", ...options }).trim();
  const directory = mkdtempSync(join(tmpdir(), "memex-size-"));
  try {
    const env = {
      ...process.env,
      MEMEX_PUBLISH_BASE: base,
      GIT_DIR: directory,
      GIT_WORK_TREE: process.cwd(),
      GIT_INDEX_FILE: join(directory, "index"),
      GIT_OBJECT_DIRECTORY: join(directory, "objects"),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: git([
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        "objects",
      ]),
    };
    mkdirSync(env.GIT_OBJECT_DIRECTORY);
    mkdirSync(join(directory, "refs"));
    const head = join(directory, "HEAD");
    writeFileSync(head, base + "\n");
    let tree;
    if (staged) {
      tree = git(["write-tree"]);
    } else {
      git(["read-tree", base], { env });
      const paths = lintableFiles.map((file) =>
        relative(process.cwd(), resolve(file)),
      );
      git(["update-index", "--add", "--remove", "-z", "--stdin"], {
        env,
        input: paths.join("\0") + "\0",
      });
      tree = git(["write-tree"], { env });
    }
    const snapshot = git(
      [
        "-c",
        "user.name=Size check",
        "-c",
        "user.email=check@localhost",
        "commit-tree",
        tree,
        "-p",
        base,
        "-m",
        "Check file sizes",
      ],
      { env },
    );
    writeFileSync(head, snapshot + "\n");
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "check-touched-file-size.mjs")],
      {
        env,
        stdio: "inherit",
      },
    );
    if (result.error) throw result.error;
    return result.status ?? 1;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function run(command, args) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      env: process.env,
      stdio: "inherit",
    });
    child.on("close", (code) => resolveRun(code ?? 1));
  });
}

if (!staged && files.length === 0) {
  process.stderr.write(
    "Usage: pnpm run validate:touched [--ship-gates] [--typecheck] <changed-file> [...]\n",
  );
  process.exit(1);
}

if (staged && inMergeOrReplay()) {
  process.exit(0);
}

let exitCode = 0;

if (staged || lintableFiles.length || shipGates) {
  try {
    const base = sizeBase();
    if (staged || lintableFiles.length) exitCode = checkSize(base);
    if (
      !staged &&
      shipGates &&
      !runShipGates(base, { checkSize: !lintableFiles.length })
    ) {
      exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    exitCode = 1;
  }
}
if (staged) process.exit(exitCode);

if (exitCode === 0 && lintableFiles.length > 0) {
  exitCode = await run("pnpm", ["run", "lint:files", ...lintableFiles]);
}

// React Compiler skips a component it cannot handle without any error, and
// the component then loses its memoization. Lint does not catch every case.
const compilerFiles = files.filter((file) => /\.tsx?$/.test(file));
if (exitCode === 0 && compilerFiles.length > 0) {
  exitCode = await run("node", [
    "scripts/checks/check-react-compiler-coverage.mjs",
    ...compilerFiles,
  ]);
}

if (exitCode === 0 && shouldTypecheck && !shouldSkipTypecheck) {
  const touchesCommon = files.some((file) => file.startsWith("common/"));
  const touchesApp = files.some(
    (file) =>
      (file.startsWith("client/") &&
        !file.startsWith("client/touchpoints/mobile/")) ||
      file.startsWith("common/"),
  );
  const touchesBackend = files.some(
    (file) => file.startsWith("server/") || file.startsWith("common/"),
  );
  const touchesMobile = files.some(
    (file) =>
      file.startsWith("client/touchpoints/mobile/") ||
      file.startsWith("common/"),
  );

  if (touchesCommon) {
    exitCode = await run("pnpm", ["run", "check:common"]);
  }
  if (exitCode === 0 && touchesApp) {
    exitCode = await run("pnpm", ["run", "check:ext"]);
  }
  if (exitCode === 0 && touchesBackend) {
    exitCode = await run("pnpm", ["run", "check:backend"]);
  }
  if (exitCode === 0 && touchesMobile) {
    exitCode = await run("pnpm", ["run", "check:mobile"]);
  }
}

if (exitCode === 0 && !shouldTypecheck) {
  process.stdout.write(
    "validate:touched passed. Add --typecheck when API/type-surface changes need affected source checks.\n",
  );
}

process.exit(exitCode);
