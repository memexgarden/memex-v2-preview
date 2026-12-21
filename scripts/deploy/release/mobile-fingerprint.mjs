// Native fingerprint helpers backed by @expo/fingerprint and
// client/touchpoints/mobile/fingerprint.config.js (loaded automatically by
// @expo/fingerprint when present).

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const MOBILE_REL_DIR = "client/touchpoints/mobile";

// Files whose change could plausibly affect the native @expo/fingerprint hash.
// Used as a fast-path filter before creating a temporary git worktree for base.
export const NATIVE_FINGERPRINT_CANDIDATE_PATHSPECS = [
  "client/touchpoints/mobile/app.config.ts",
  "client/touchpoints/mobile/app.base.json",
  "client/touchpoints/mobile/fingerprint.config.js",
  "client/touchpoints/mobile/fingerprint.config.cjs",
  "client/touchpoints/mobile/.fingerprintignore",
  "client/touchpoints/mobile/.gitignore",
  "client/touchpoints/mobile/package.json",
  "client/touchpoints/mobile/plugins/**",
  "client/touchpoints/mobile/assets/**",
  "client/touchpoints/mobile/ios/**",
  "client/touchpoints/mobile/android/**",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "patches/**",
  "config/release-version.json",
];

function git(repoRoot, args, options = {}) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    ...options,
  });
}

function splitNull(text) {
  return text.split("\0").filter(Boolean);
}

function loadCreateFingerprintAsync(repoRoot) {
  const mobilePkg = path.join(repoRoot, MOBILE_REL_DIR, "package.json");
  const rootPkg = path.join(repoRoot, "package.json");
  const target = existsSync(mobilePkg) ? mobilePkg : rootPkg;
  const req = createRequire(target);
  const mod = req("@expo/fingerprint");
  return mod.createFingerprintAsync;
}

/**
 * Computes the @expo/fingerprint hash for each requested platform in a checkout.
 * Options come solely from client/touchpoints/mobile/fingerprint.config.js so
 * CI, local review and runtimeVersion agree.
 */
export async function computeNativeFingerprints(
  repoRoot,
  platforms = ["ios", "android"],
) {
  const createFingerprintAsync = loadCreateFingerprintAsync(repoRoot);
  const projectRoot = path.join(repoRoot, MOBILE_REL_DIR);
  const hashes = {};
  for (const platform of platforms) {
    const result = await createFingerprintAsync(projectRoot, {
      platforms: [platform],
    });
    hashes[platform] = result.hash;
  }
  return hashes;
}

function changedFilesSinceBase(repoRoot, baseCommit, pathspecs) {
  const diffed = splitNull(
    git(repoRoot, [
      "diff",
      "-z",
      "--name-only",
      "--no-renames",
      baseCommit,
      "--",
      ...pathspecs,
    ]),
  );
  const untracked = splitNull(
    git(repoRoot, [
      "ls-files",
      "-z",
      "--others",
      "--exclude-standard",
      "--",
      ...pathspecs,
    ]),
  );
  return [...new Set([...diffed, ...untracked])].sort();
}

function readJsonAtCommit(repoRoot, commit, relPath) {
  try {
    return JSON.parse(git(repoRoot, ["show", `${commit}:${relPath}`]));
  } catch {
    return null;
  }
}

function readJsonOnDisk(repoRoot, relPath) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, relPath), "utf8"));
  } catch {
    return null;
  }
}

// Symlinking node_modules into the temporary base worktree keeps comparison fast
// without a full pnpm install, but means autolinking in both trees reads the
// current node_modules. Catch native dependency or patch changes explicitly.
function mobileDependenciesChanged(repoRoot, baseCommit) {
  const pkgPath = `${MOBILE_REL_DIR}/package.json`;
  const basePkg = readJsonAtCommit(repoRoot, baseCommit, pkgPath);
  const headPkg = readJsonOnDisk(repoRoot, pkgPath);
  const baseDeps = JSON.stringify(basePkg?.dependencies ?? {});
  const headDeps = JSON.stringify(headPkg?.dependencies ?? {});
  if (baseDeps !== headDeps) {
    return true;
  }
  const patchChanges = changedFilesSinceBase(repoRoot, baseCommit, [
    "patches/**",
  ]);
  return patchChanges.length > 0;
}

async function computeBaseFingerprints(repoRoot, baseCommit, platforms) {
  // Resolve symlinks (e.g. macOS /var -> /private/var) so @expo/fingerprint
  // computes identical relative plugin paths to the main checkout.
  const tmpRoot = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "memex-mobile-fp-")),
  );
  const worktreeDir = path.join(tmpRoot, "wt");
  try {
    git(repoRoot, ["worktree", "add", "--detach", worktreeDir, baseCommit], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const rootNodeModules = path.join(repoRoot, "node_modules");
    if (existsSync(rootNodeModules)) {
      symlinkSync(rootNodeModules, path.join(worktreeDir, "node_modules"));
    }
    const mobileNodeModules = path.join(
      repoRoot,
      MOBILE_REL_DIR,
      "node_modules",
    );
    if (existsSync(mobileNodeModules)) {
      symlinkSync(
        mobileNodeModules,
        path.join(worktreeDir, MOBILE_REL_DIR, "node_modules"),
      );
    }
    return await computeNativeFingerprints(worktreeDir, platforms);
  } finally {
    try {
      git(repoRoot, ["worktree", "remove", "--force", worktreeDir], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      // Worktree may not have been registered if add failed.
    }
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

/**
 * Compares native fingerprints of the working tree against `baseCommit`.
 * Returns `{ changed, changedPlatforms, current, base, reason }`.
 */
export async function compareNativeFingerprintsAgainstBase({
  repoRoot,
  baseCommit,
  platforms = ["ios", "android"],
  computeFingerprints,
}) {
  const candidateChanges = changedFilesSinceBase(
    repoRoot,
    baseCommit,
    NATIVE_FINGERPRINT_CANDIDATE_PATHSPECS,
  );
  if (candidateChanges.length === 0) {
    return {
      changed: false,
      changedPlatforms: [],
      current: null,
      base: null,
      reason: "no native fingerprint inputs changed",
    };
  }

  const current = computeFingerprints
    ? await computeFingerprints(repoRoot, platforms, "current")
    : await computeNativeFingerprints(repoRoot, platforms);

  if (mobileDependenciesChanged(repoRoot, baseCommit)) {
    return {
      changed: true,
      changedPlatforms: [...platforms],
      current,
      base: null,
      reason: "mobile package dependencies or patches changed",
    };
  }

  const base = computeFingerprints
    ? await computeFingerprints(repoRoot, platforms, "base")
    : await computeBaseFingerprints(repoRoot, baseCommit, platforms);

  const changedPlatforms = platforms.filter(
    (platform) => current[platform] !== base[platform],
  );
  return {
    changed: changedPlatforms.length > 0,
    changedPlatforms,
    current,
    base,
    reason:
      changedPlatforms.length > 0
        ? `native fingerprint changed for ${changedPlatforms.join(", ")}`
        : "native fingerprint unchanged",
  };
}
