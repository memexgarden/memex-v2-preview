import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatted,
  matchesPath,
  PATHS_FILE,
  readVersionFile,
} from "./template-files.ts";

interface Edit {
  file: string;
  before?: string;
  after?: string;
  insert: string;
}

interface Feature {
  requires?: string[];
  dependencies?: Record<string, string>;
  edits?: Edit[];
}

const root = fileURLToPath(new URL("..", import.meta.url));
const state = "installed-features.json";
const database = "server/src/features/core/database/";
const migrations = database + "migrations/";
const local = (file: string) => path.join(root, file);
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, maxBuffer: 32 * 1024 * 1024 });
const read = (file: string) =>
  existsSync(local(file)) ? readFileSync(local(file)) : undefined;
const list = (commit: string, dir: string) =>
  git("ls-tree", "-r", "--name-only", "-z", commit, "--", dir)
    .toString()
    .split("\0")
    .filter(Boolean);
const protectedPaths = JSON.parse(
  readFileSync(local(PATHS_FILE), "utf8"),
) as Record<string, string[]>;
function checkTarget(file: string) {
  rejectSymlink(file);
  if (
    !/^(server|client|common)\/src\/[A-Za-z0-9._/-]+$/.test(file) ||
    file.split("/").some((part) => !part || part === "." || part === "..") ||
    ["templateOwned", "personOnly", "templateOnly"].some((group) =>
      protectedPaths[group]?.some((entry) => matchesPath({ entry, file })),
    )
  ) {
    throw new Error("Cannot install into " + file);
  }
}

function rejectSymlink(file: string) {
  let current = root;
  for (const part of file.split("/")) {
    current = path.join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("Cannot install through a symbolic link at " + current);
    }
  }
}

function descriptor(commit: string, name: string): Feature {
  return JSON.parse(
    git(
      "show",
      commit + ":optional-features/" + name + "/feature.json",
    ).toString(),
  ) as Feature;
}

async function run() {
  const [action, ...names] = process.argv.slice(2);
  const version = readVersionFile({ root });
  const target = version?.commit ?? git("rev-parse", "HEAD").toString().trim();
  rejectSymlink(state);
  const original = read(state)?.toString() ?? "{}";
  const installed = JSON.parse(original) as Record<string, string>;
  if (
    !installed ||
    typeof installed !== "object" ||
    Array.isArray(installed) ||
    Object.entries(installed).some(
      ([name, commit]) =>
        !/^[a-z][a-z-]+$/.test(name) ||
        typeof commit !== "string" ||
        !/^[0-9a-f]{40}$/.test(commit),
    )
  ) {
    throw new Error("Invalid installed-features.json");
  }
  const available = list(target, "optional-features/").flatMap((file) =>
    /^optional-features\/[a-z][a-z-]+\/feature\.json$/.test(file)
      ? [file.split("/")[1]!]
      : [],
  );
  if (action === "list") {
    for (const name of available) {
      const current = Object.hasOwn(installed, name)
        ? installed[name]
        : undefined;
      const status = !current
        ? "available"
        : git(
              "diff",
              "--name-only",
              current,
              target,
              "--",
              "optional-features/" + name + "/",
            ).length
          ? "update available"
          : "installed";
      console.log(name, status, current?.slice(0, 12) ?? "");
    }
    return;
  }
  if (!version) {
    throw new Error("Install features in a project made with start-project.");
  }
  if (
    !["add", "update"].includes(action ?? "") ||
    (action === "add" && !names.length)
  ) {
    throw new Error(
      "Use feature:list, feature:add <name> or feature:update [name].",
    );
  }

  const pending = new Map<string, Buffer | undefined>();
  const current = (file: string) =>
    pending.has(file) ? pending.get(file) : read(file);
  const changed = new Set<string>();
  rejectSymlink("server/package.json");
  const server = JSON.parse(
    readFileSync(local("server/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  let install = false;
  const visiting = new Set<string>();
  async function prepare(name: string) {
    if (!available.includes(name)) {
      throw new Error("Unknown feature: " + name);
    }
    if (visiting.has(name)) {
      throw new Error("Circular feature requirement: " + name);
    }
    const previous = Object.hasOwn(installed, name)
      ? installed[name]
      : undefined;
    const dir = "optional-features/" + name + "/";
    if (
      previous &&
      (action === "add" ||
        !git("diff", "--name-only", previous, target, "--", dir).length)
    ) {
      return;
    }
    visiting.add(name);
    const feature = descriptor(target, name);
    for (const required of feature.requires ?? []) {
      await prepare(required);
    }
    visiting.delete(name);
    const prior = previous ? descriptor(previous, name) : undefined;
    const source = dir + "source/";
    const oldFiles = new Set(previous ? list(previous, source) : []);
    const newFiles = new Set(list(target, source));
    for (const entry of new Set([...oldFiles, ...newFiles])) {
      const file = entry.slice(source.length);
      checkTarget(file);
      const old = oldFiles.has(entry)
        ? git("show", previous + ":" + entry)
        : undefined;
      const next = newFiles.has(entry)
        ? git("show", target + ":" + entry)
        : undefined;
      if (next && old?.equals(next)) {
        continue;
      }
      const existing = current(file);
      if (
        old ? !existing?.equals(old) || file.startsWith(migrations) : existing
      ) {
        throw new Error(
          "Review local changes or migration history before updating " + file,
        );
      }
      pending.set(file, next);
    }
    for (const edit of feature.edits ?? []) {
      if (
        prior?.edits?.some(
          (old) => JSON.stringify(old) === JSON.stringify(edit),
        )
      ) {
        continue;
      }
      checkTarget(edit.file);
      const body = current(edit.file)?.toString();
      const anchor = edit.before ?? edit.after;
      if (
        !body ||
        !anchor ||
        body.split(anchor).length !== 2 ||
        edit.file.startsWith(migrations)
      ) {
        throw new Error(
          "Cannot locate a unique insertion point in " + edit.file,
        );
      }
      pending.set(
        edit.file,
        Buffer.from(
          body.replace(anchor, () =>
            edit.before ? edit.insert + anchor : anchor + edit.insert,
          ),
        ),
      );
      changed.add(edit.file);
    }
    for (const old of prior?.edits ?? []) {
      if (
        !feature.edits?.some(
          (edit) => JSON.stringify(old) === JSON.stringify(edit),
        )
      ) {
        throw new Error(
          "Review the changed integration in " +
            old.file +
            " before updating " +
            name,
        );
      }
    }
    for (const [pkg, value] of Object.entries(feature.dependencies ?? {})) {
      const existing = server.dependencies[pkg];
      if (existing === value) {
        continue;
      }
      if (existing !== prior?.dependencies?.[pkg]) {
        throw new Error("Review the local version of " + pkg);
      }
      server.dependencies[pkg] = value;
      install = true;
    }
    installed[name] = target;
  }

  for (const name of names.length ? names : Object.keys(installed)) {
    if (action === "update" && !Object.hasOwn(installed, name)) {
      throw new Error("Feature is not installed: " + name);
    }
    await prepare(name);
  }
  if (
    !pending.size &&
    !install &&
    JSON.stringify(installed) === JSON.stringify(JSON.parse(original))
  ) {
    console.log("No changes.");
    return;
  }
  for (const file of changed) {
    pending.set(
      file,
      Buffer.from(
        await formatted({
          file: local(file),
          text: pending.get(file)!.toString(),
        }),
      ),
    );
  }
  if (install) {
    pending.set(
      "server/package.json",
      Buffer.from(JSON.stringify(server, null, 2) + "\n"),
    );
  }
  pending.set(state, Buffer.from(JSON.stringify(installed, null, 2) + "\n"));
  const sync = [...pending.keys()].some((file) => file.startsWith(migrations));
  if (sync) {
    rejectSymlink(database + "migrations.ts");
  }
  if (install) {
    rejectSymlink("pnpm-lock.yaml");
  }
  const backups = new Map(
    [...pending.keys()].map((file) => [file, read(file)]),
  );
  if (sync) {
    backups.set(database + "migrations.ts", read(database + "migrations.ts"));
  }
  if (install) {
    backups.set("pnpm-lock.yaml", read("pnpm-lock.yaml"));
  }
  function write(file: string, body: Buffer | undefined) {
    if (!body) {
      rmSync(local(file), { force: true });
      return;
    }
    mkdirSync(path.dirname(local(file)), { recursive: true });
    writeFileSync(local(file), body);
  }
  try {
    pending.forEach((body, file) => write(file, body));
    if (sync) {
      execFileSync(
        process.execPath,
        ["scripts/create-migration.ts", "--sync"],
        { cwd: root, stdio: "inherit" },
      );
    }
    if (install) {
      execFileSync("pnpm", ["install", "--no-frozen-lockfile"], {
        cwd: root,
        stdio: "inherit",
      });
    }
  } catch (error) {
    backups.forEach((body, file) => write(file, body));
    throw error;
  }
  console.log(
    "Review the project changes with git status and git diff. No database was changed.",
  );
}

await run();
