//   pnpm run change clean                     say which worktrees would go, and why the others stay
//   pnpm run change clean --apply [<path>..]  remove them, or only the given ones
//
// Each worktree holds its own databases, builds and caches, which Git ignores,
// so finished worktrees fill the disk without a sign in `git status`.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

interface Worktree {
  path: string;
  locked: boolean;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
}

function succeeds(cwd: string, ...args: string[]): boolean {
  return spawnSync("git", args, { cwd }).status === 0;
}

function listWorktrees(): { main: string; linked: Worktree[] } {
  const [main, ...linked] = git(
    process.cwd(),
    "worktree",
    "list",
    "--porcelain",
    "-z",
  )
    .split("\0\0")
    .filter(Boolean)
    .map((entry) => {
      const lines = entry.split("\0");
      return {
        path: lines[0]!.slice("worktree ".length),
        locked: lines.some((line) => line.startsWith("locked")),
      };
    });
  return { main: main!.path, linked };
}

/** The commits where finished work lands. */
function destinations(main: string): string[] {
  const hasRemote = succeeds(main, "remote", "get-url", "origin");
  if (hasRemote) {
    git(main, "fetch", "--quiet", "origin");
  }
  // `origin/HEAD` is the default branch of the remote. Without a remote, HEAD
  // is the branch of the main checkout.
  const prefix = hasRemote ? "refs/remotes/origin" : "refs/heads";
  const found = [
    hasRemote ? `${prefix}/HEAD` : "HEAD",
    ...["main", "master", "develop"].map((name) => `${prefix}/${name}`),
  ].filter((ref) => succeeds(main, "rev-parse", "--verify", "--quiet", ref));
  if (found.length === 0) {
    throw new Error(
      "Cannot find the default branch of origin. Run git remote set-head origin --auto.",
    );
  }
  return found.map((ref) => git(main, "rev-parse", ref));
}

function runningPlaces(): string[] {
  const processes = execFileSync("ps", ["-axo", "pid=,ppid=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return match
        ? [{ pid: match[1]!, parent: match[2]!, command: match[3]! }]
        : [];
    });
  // The command that runs this script names the worktrees to remove.
  const own = new Set<string>();
  for (
    let pid: string | undefined = String(process.pid);
    pid && !own.has(pid);
    pid = processes.find((entry) => entry.pid === pid)?.parent
  ) {
    own.add(pid);
  }
  const commands = processes
    .filter((entry) => !own.has(entry.pid))
    .map((entry) => entry.command);
  if (existsSync("/proc/self/cwd")) {
    const folders = processes.flatMap(({ pid }) => {
      try {
        return [readlinkSync(`/proc/${pid}/cwd`)];
      } catch {
        // The process ended, or belongs to another user.
        return [];
      }
    });
    return [...commands, ...folders];
  }
  // lsof exits with 1 when it may not read one of the processes.
  const { stdout, error } = spawnSync("lsof", ["-a", "-d", "cwd", "-Fn"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error) {
    throw error;
  }
  const folders = stdout
    .split("\n")
    .filter((line) => line.startsWith("n"))
    .map((line) => line.slice(1));
  if (folders.length === 0) {
    throw new Error("Could not list the folders of the running processes.");
  }
  return [...commands, ...folders];
}

function isInUse(worktree: string, places: string[]): boolean {
  return places.some((place) => `${place}/`.includes(`${worktree}/`));
}

function readEnv(file: string): NodeJS.Dict<string> {
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

/**
 * Each worktree has its own local ports and addresses, and its own secret for
 * the sessions in the database that goes with it.
 */
function isDisposable(file: string, name: string, value: string): boolean {
  if (value === "" || /(^|_)PORT$/.test(name)) {
    return true;
  }
  if (name === "BETTER_AUTH_SECRET") {
    return path.basename(file) === ".env";
  }
  const localHosts = ["localhost", "127.0.0.1", "::1", "[::1]"];
  return value
    .split(",")
    .every(
      (address) =>
        localHosts.includes(address) ||
        (URL.canParse(address) &&
          localHosts.includes(new URL(address).hostname)),
    );
}

/** A setting that only this worktree has, such as an API key. */
function ownSetting(worktree: string, main: string): string | undefined {
  const find = (folder: string): string[] =>
    readdirSync(path.join(worktree, folder), { withFileTypes: true }).flatMap(
      (entry) => {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          return [".git", "node_modules"].includes(entry.name)
            ? []
            : find(file);
        }
        return /^\.env(\..+)?$|\.env$/.test(entry.name) ? [file] : [];
      },
    );
  for (const file of find("")) {
    if (succeeds(worktree, "ls-files", "--error-unmatch", "--", file)) {
      continue;
    }
    const original = readEnv(path.join(main, file));
    for (const [name, value] of Object.entries(
      readEnv(path.join(worktree, file)),
    )) {
      if (value !== original[name] && !isDisposable(file, name, value ?? "")) {
        return `${name} in ${file}`;
      }
    }
  }
  return undefined;
}

function reasonToKeep(
  worktree: Worktree,
  context: {
    main: string;
    linked: Worktree[];
    merged: string[];
    places: string[];
    named: boolean;
  },
): string | undefined {
  const { path: folder, locked } = worktree;
  if (locked) {
    return "locked";
  }
  if (!existsSync(folder)) {
    return "the folder is missing, run git worktree prune";
  }
  if (
    !context.merged.some((ref) =>
      succeeds(folder, "merge-base", "--is-ancestor", "HEAD", ref),
    )
  ) {
    return "not merged";
  }
  if (git(folder, "status", "--porcelain")) {
    return "uncommitted changes";
  }
  if (
    !context.named &&
    !/^commit/m.test(git(folder, "reflog", "--format=%gs"))
  ) {
    return "no commits of its own, so perhaps new work";
  }
  if (isInUse(folder, context.places)) {
    return "a process runs in it";
  }
  // Git does not see an ignored worktree inside this one, and would delete it.
  const inner = context.linked.find((other) =>
    other.path.startsWith(`${folder}/`),
  );
  if (inner) {
    return `the worktree ${inner.path} is inside it`;
  }
  const setting = ownSetting(folder, context.main);
  return setting && `${setting} is not the same in the main checkout`;
}

export function clean(args: string[]): void {
  const apply = args.includes("--apply");
  const unknown = args.find((arg) => arg.startsWith("-") && arg !== "--apply");
  if (unknown) {
    throw new Error(`Unknown option ${unknown}.`);
  }
  const { main, linked } = listWorktrees();
  const named = args
    .filter((arg) => arg !== "--apply")
    .map((folder) => {
      const real = existsSync(folder) ? realpathSync(folder) : folder;
      const found = linked.find((worktree) => worktree.path === real);
      if (!found) {
        throw new Error(`${folder} is not a linked worktree.`);
      }
      return found;
    });
  const merged = destinations(main);
  const places = runningPlaces();
  for (const worktree of named.length > 0 ? named : linked) {
    const reason = reasonToKeep(worktree, {
      main,
      linked,
      merged,
      places,
      named: named.length > 0,
    });
    if (reason) {
      console.log(`keep     ${worktree.path}: ${reason}`);
    } else if (apply) {
      // Without --force, Git refuses work that appeared since the check.
      git(main, "worktree", "remove", worktree.path);
      console.log(`removed  ${worktree.path}`);
    } else {
      console.log(`would go ${worktree.path}`);
    }
  }
}
