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

/** Where finished work lands: the shared branches, or local ones without a remote. */
function destinations(main: string): string[] {
  const hasRemote = succeeds(main, "remote", "get-url", "origin");
  if (hasRemote) {
    git(main, "fetch", "--quiet", "origin");
  }
  return ["main", "master", "develop"]
    .map((name) => `refs/${hasRemote ? "remotes/origin" : "heads"}/${name}`)
    .filter((ref) => succeeds(main, "rev-parse", "--verify", "--quiet", ref));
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

function ownEnvFile(worktree: string, main: string): string | undefined {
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
  return find("").find((file) => {
    if (succeeds(worktree, "ls-files", "--error-unmatch", "--", file)) {
      return false;
    }
    const original = path.join(main, file);
    return (
      !existsSync(original) ||
      !readFileSync(original).equals(readFileSync(path.join(worktree, file)))
    );
  });
}

function reasonToKeep(
  worktree: Worktree,
  context: {
    main: string;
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
  const envFile = ownEnvFile(folder, context.main);
  return envFile && `${envFile} is not the same in the main checkout`;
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
