import { execFile, execFileSync, spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { clearInterval, setInterval } from "node:timers";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const KEEP_AFTER_SESSION_ENV = "MEMEX_DEV_KEEP_AFTER_SESSION";
const DEFAULT_CHECK_INTERVAL_MS = 20_000;
const GROUP_CHECK_INTERVAL_MS = 1_000;
const MAX_ANCESTOR_HOPS = 32;

const SHELL_NAMES = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "fish",
  "ksh",
  "csh",
  "tcsh",
  "ash",
  "env",
]);

const PACKAGE_MANAGER_BINARIES = new Set([
  "pnpm",
  "pnpm-native",
  "npm",
  "npx",
  "pnpx",
  "yarn",
  "yarnpkg",
  "corepack",
  "bun",
]);

const NODE_WRAPPER_SCRIPTS = new Set([
  "npm",
  "npm-cli.js",
  "npm-cli.cjs",
  "npm-cli.mjs",
  "npx",
  "npx-cli.js",
  "npx-cli.cjs",
  "npx-cli.mjs",
  "pnpm",
  "pnpm.js",
  "pnpm.cjs",
  "pnpm.mjs",
  "pnpm-native",
  "pnpx",
  "pnpx.js",
  "pnpx.cjs",
  "pnpx.mjs",
  "yarn",
  "yarn.js",
  "yarn.cjs",
  "yarnpkg",
  "corepack",
  "corepack.js",
  "corepack.cjs",
  "concurrently",
  "concurrently.js",
  "cross-env",
  "npm-run-all",
  "run-s",
  "run-p",
  "dotenv-cli",
]);

const NODE_VALUE_FLAGS = new Set([
  "-r",
  "--require",
  "--import",
  "-C",
  "--conditions",
  "--loader",
  "--experimental-loader",
  "--env-file",
  "--env-file-if-exists",
  "--redirect-warnings",
  "--diagnostic-dir",
  "--cpu-prof-dir",
  "--heap-prof-dir",
  "--title",
  "--max-old-space-size",
]);

const NODE_INLINE_CODE_FLAGS = new Set([
  "-e",
  "--eval",
  "-p",
  "--print",
  "-c",
  "--check",
]);

// Minimal POSIX shell reaper: blocks on stdin with ~1 MB RSS and zero polling.
// When the launcher dies (including SIGKILL), the kernel closes the pipe and
// this reaper terminates every remaining child process group.
const GUARDIAN_SCRIPT = [
  "trap '' HUP INT TERM",
  'entries=""',
  "while IFS= read -r line; do",
  '  case "$line" in',
  "    add\\ *)",
  '      item="${line#add }"',
  '      entries="$entries $item"',
  "      ;;",
  "    del\\ *)",
  '      item="${line#del }"',
  '      next=""',
  "      for x in $entries; do",
  '        [ "$x" = "$item" ] || next="$next $x"',
  "      done",
  '      entries="$next"',
  "      ;;",
  "    done)",
  "      exit 0",
  "      ;;",
  "  esac",
  "done",
  "signal_entry() {",
  '  sig="$1"',
  '  kind="${2%%:*}"',
  '  pid="${2#*:}"',
  '  [ -n "$pid" ] || return 0',
  '  if [ "$kind" = "pg" ]; then',
  '    kill "-$sig" "-$pid" 2>/dev/null || kill "-$sig" "$pid" 2>/dev/null || true',
  "  else",
  '    kill "-$sig" "$pid" 2>/dev/null || true',
  "  fi",
  "}",
  "entry_alive() {",
  '  kind="${1%%:*}"',
  '  pid="${1#*:}"',
  '  [ -n "$pid" ] || return 1',
  '  if [ "$kind" = "pg" ]; then',
  '    kill -0 "-$pid" 2>/dev/null || kill -0 "$pid" 2>/dev/null',
  "  else",
  '    kill -0 "$pid" 2>/dev/null',
  "  fi",
  "}",
  "for item in $entries; do",
  '  signal_entry TERM "$item"',
  "done",
  "alive=0",
  "for item in $entries; do",
  '  if entry_alive "$item"; then',
  "    alive=1",
  "    break",
  "  fi",
  "done",
  'if [ "$alive" -eq 1 ]; then',
  "  sleep 1",
  "  for item in $entries; do",
  '    signal_entry KILL "$item"',
  "  done",
  "fi",
  "exit 0",
].join("\n");

export function shouldKeepAfterSession(env = process.env) {
  const value = env?.[KEEP_AFTER_SESSION_ENV]?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function normalizeBinaryName(token) {
  if (!token) return "";
  const stripped = token.replace(/^['"]|['"]$/g, "").replace(/^-+/, "");
  return path
    .basename(stripped)
    .toLowerCase()
    .replace(/\.exe$/, "");
}

function tokenizeCommand(command) {
  const tokens = [];
  let current = "";
  let quote = null;
  for (let index = 0; index < command.length; index += 1) {
    const ch = command[index];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

function findNodeScriptArg(tokens) {
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "--") {
      return tokens[index + 1] ?? null;
    }
    if (NODE_INLINE_CODE_FLAGS.has(token)) {
      return null;
    }
    if (NODE_VALUE_FLAGS.has(token)) {
      index += 1;
      continue;
    }
    if (token.startsWith("-")) {
      continue;
    }
    return token;
  }
  return null;
}

export function isWrapperProcess(command) {
  if (typeof command !== "string" || !command.trim()) {
    return false;
  }
  const tokens = tokenizeCommand(command.trim());
  if (tokens.length === 0) {
    return false;
  }
  const bin = normalizeBinaryName(tokens[0]);
  if (SHELL_NAMES.has(bin) || PACKAGE_MANAGER_BINARIES.has(bin)) {
    return true;
  }
  if (bin === "node" || bin === "nodejs") {
    const scriptArg = findNodeScriptArg(tokens);
    if (!scriptArg) {
      return false;
    }
    const normalizedPath = scriptArg.replaceAll("\\", "/").toLowerCase();
    const scriptBase = path.basename(normalizedPath);
    if (NODE_WRAPPER_SCRIPTS.has(scriptBase)) {
      return true;
    }
    return /(?:^|\/)(?:corepack\/|npm\/bin\/|pnpm\/(?:bin|dist)\/|yarn\/bin\/)/.test(
      normalizedPath,
    );
  }
  return false;
}

function parsePsInfoLine(pid, line) {
  const match = line
    .trim()
    .match(
      /^(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/,
    );
  if (!match) {
    return null;
  }
  return {
    pid,
    ppid: Number(match[1]),
    startTime: match[2].trim(),
    command: match[3].trim(),
  };
}

function readProcessInfo(pid) {
  if (!Number.isInteger(pid) || pid <= 1) {
    return null;
  }
  try {
    const output = execFileSync(
      "ps",
      ["-o", "ppid=,lstart=,command=", "-p", String(pid)],
      {
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    return parsePsInfoLine(pid, output);
  } catch {
    return null;
  }
}

async function readProcessStartTime(pid) {
  if (!Number.isInteger(pid) || pid <= 1) {
    return null;
  }
  try {
    const { stdout } = await execFileAsync(
      "ps",
      ["-o", "lstart=", "-p", String(pid)],
      {
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
        timeout: 5_000,
      },
    );
    const trimmed = stdout.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export function findSessionOwner({
  startPid = process.ppid,
  inspect = readProcessInfo,
} = {}) {
  const visited = new Set();
  let currentPid = startPid;

  while (
    Number.isInteger(currentPid) &&
    currentPid > 1 &&
    !visited.has(currentPid) &&
    visited.size < MAX_ANCESTOR_HOPS
  ) {
    visited.add(currentPid);
    const info = inspect(currentPid);
    if (!info) {
      return null;
    }
    if (!isWrapperProcess(info.command)) {
      return {
        pid: info.pid,
        startTime: info.startTime,
        command: info.command,
      };
    }
    currentPid = info.ppid;
  }

  return null;
}

function isGroupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function terminateManagedChild(child, signal, detached) {
  if (detached) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to signaling the direct child PID below.
    }
  }
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  try {
    child.kill(signal);
  } catch {
    // Process may already have exited.
  }
}

/**
 * @param {{
 *   label?: string,
 *   onCleanup?: () => void,
 *   env?: NodeJS.ProcessEnv,
 *   checkIntervalMs?: number,
 *   findOwner?: () => { pid: number, startTime: string | null, command: string } | null,
 *   isPidAlive?: (pid: number) => boolean,
 *   readStartTime?: (pid: number) => Promise<string | null>,
 * }} [options]
 */
export function createDevProcessLifecycle({
  label = "dev",
  onCleanup,
  env = process.env,
  checkIntervalMs = DEFAULT_CHECK_INTERVAL_MS,
  findOwner = findSessionOwner,
  isPidAlive = defaultIsPidAlive,
  readStartTime = readProcessStartTime,
} = {}) {
  const tracked = new Map();
  let guardian = null;
  let disarmed = false;
  let ownerTriggered = false;
  let checkInFlight = false;
  let ownerTimer = null;

  const ensureGuardian = () => {
    if (guardian || disarmed || process.platform === "win32") {
      return guardian;
    }
    const spawned = spawn("/bin/sh", ["-c", GUARDIAN_SCRIPT], {
      detached: true,
      stdio: ["pipe", "ignore", "ignore"],
    });
    spawned.stdin?.on("error", () => {});
    spawned.on("error", () => {});
    spawned.once("exit", () => {
      if (guardian === spawned) {
        guardian = null;
      }
    });
    spawned.unref();
    guardian = spawned;
    return guardian;
  };

  const writeGuardian = (line) => {
    if (
      !guardian?.stdin ||
      guardian.stdin.destroyed ||
      !guardian.stdin.writable
    ) {
      return;
    }
    try {
      guardian.stdin.write(`${line}\n`);
    } catch {
      // Guardian stdin may already be closed during shutdown.
    }
  };

  const trackChild = (child, { detached = true } = {}) => {
    if (!child?.pid || disarmed) {
      return child;
    }
    const entry = `${detached ? "pg" : "pid"}:${child.pid}`;
    tracked.set(child, { detached });
    ensureGuardian();
    writeGuardian(`add ${entry}`);
    const untrack = () => {
      tracked.delete(child);
      writeGuardian(`del ${entry}`);
    };
    child.once("exit", () => {
      if (!detached || !isGroupAlive(child.pid)) {
        untrack();
        return;
      }
      // The group outlives its leader. Drop it soon after its last process
      // exits, because the system can then give its ID to another process.
      const groupTimer = setInterval(() => {
        if (isGroupAlive(child.pid)) return;
        clearInterval(groupTimer);
        untrack();
      }, GROUP_CHECK_INTERVAL_MS);
      groupTimer.unref();
    });
    return child;
  };

  const terminateAll = (signal) => {
    for (const [child, { detached }] of tracked.entries()) {
      terminateManagedChild(child, signal, detached);
    }
  };

  const disarm = () => {
    if (disarmed) {
      return;
    }
    disarmed = true;
    if (ownerTimer !== null) {
      clearInterval(ownerTimer);
      ownerTimer = null;
    }
    if (guardian?.stdin && !guardian.stdin.destroyed) {
      writeGuardian("done");
      try {
        guardian.stdin.end();
      } catch {
        // Ignore close races during exit.
      }
    }
  };

  const owner = shouldKeepAfterSession(env) ? null : findOwner();
  if (owner && typeof onCleanup === "function") {
    const triggerOwnerGone = () => {
      if (ownerTriggered || disarmed) {
        return;
      }
      ownerTriggered = true;
      if (ownerTimer !== null) {
        clearInterval(ownerTimer);
        ownerTimer = null;
      }
      process.stderr.write(
        `[${label}] session owner (PID ${owner.pid}) exited; stopping.\n`,
      );
      onCleanup();
    };

    ownerTimer = setInterval(() => {
      if (disarmed || ownerTriggered || checkInFlight) {
        return;
      }
      if (!isPidAlive(owner.pid)) {
        triggerOwnerGone();
        return;
      }
      checkInFlight = true;
      void readStartTime(owner.pid)
        .then((currentStartTime) => {
          if (disarmed || ownerTriggered) {
            return;
          }
          if (!currentStartTime || currentStartTime !== owner.startTime) {
            triggerOwnerGone();
          }
        })
        .finally(() => {
          checkInFlight = false;
        });
    }, checkIntervalMs);
    ownerTimer.unref();
  }

  return {
    owner,
    trackChild,
    terminateAll,
    disarm,
  };
}
