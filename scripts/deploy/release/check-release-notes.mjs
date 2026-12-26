#!/usr/bin/env node
/* oxlint-disable no-console -- Check results go to the terminal. */
// Validates store release notes for mobile native releases.
//
// Usage:
//   node scripts/deploy/release/check-release-notes.mjs --base <ref>
//   node scripts/deploy/release/check-release-notes.mjs --validate
//
// --validate checks that both fastlane release-notes files exist, are non-empty,
// and stay within store character limits (iOS 4000, Google Play 500).
// --base <ref> checks limits on any existing notes files, and when the native
// @expo/fingerprint changed against <ref>, requires both notes files to be
// updated since <ref>.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compareNativeFingerprintsAgainstBase } from "./mobile-fingerprint.mjs";

export const RELEASE_NOTES_TARGETS = [
  {
    platform: "ios",
    label: "iOS App Store",
    path: "client/touchpoints/mobile/fastlane/metadata/en-US/release_notes.txt",
    maxChars: 4000,
  },
  {
    platform: "android",
    label: "Google Play",
    path: "client/touchpoints/mobile/fastlane/metadata/android/en-US/changelogs/default.txt",
    maxChars: 500,
  },
];

function git(repoRoot, args) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
}

function resolveBaseCommit(repoRoot, ref) {
  const commit = git(repoRoot, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ]).trim();
  if (!commit) {
    throw new Error(`Base ref "${ref}" is not a valid commit.`);
  }
  try {
    const mb = git(repoRoot, ["merge-base", "HEAD", commit]).trim();
    return mb || commit;
  } catch {
    return commit;
  }
}

function notesFileChangedSinceBase(repoRoot, baseCommit, relPath) {
  const diffOut = git(repoRoot, [
    "diff",
    "--name-only",
    baseCommit,
    "--",
    relPath,
  ]).trim();
  if (diffOut.length > 0) return true;
  const untracked = git(repoRoot, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "--",
    relPath,
  ]).trim();
  return untracked.length > 0;
}

/**
 * Checks existence, non-emptiness, and character limits of the store release
 * notes files. When `requirePresent` is false, missing files are ignored while
 * existing files still have their character limits enforced.
 */
export function validateReleaseNotesFiles({
  repoRoot,
  requirePresent = true,
}) {
  const errors = [];
  for (const target of RELEASE_NOTES_TARGETS) {
    const fullPath = path.join(repoRoot, target.path);
    if (!existsSync(fullPath)) {
      if (requirePresent) {
        errors.push(`Missing ${target.label} release notes file: ${target.path}`);
      }
      continue;
    }
    const content = readFileSync(fullPath, "utf8");
    const trimmed = content.trim();
    if (trimmed.length === 0) {
      if (requirePresent) {
        errors.push(`${target.label} release notes file is empty: ${target.path}`);
      }
      continue;
    }
    if (trimmed.length > target.maxChars) {
      errors.push(
        `${target.label} release notes exceed ${target.maxChars} characters (${trimmed.length} chars): ${target.path}`,
      );
    }
  }
  return errors;
}

function buildUpdateGuidance(baseRef, baseCommit, changedPlatforms) {
  const shortBase = baseCommit.slice(0, 12);
  const lines = [
    "",
    `Native mobile fingerprint changed (${changedPlatforms.join(", ")}) since ${baseRef} (${shortBase}).`,
    "Write user-facing store release notes from the relevant entries in `changelogs/`",
    `and the commits since ${baseRef} (\`git log --oneline ${shortBase}..HEAD\`), into both fastlane notes files:`,
    ...RELEASE_NOTES_TARGETS.map(
      (target) => `  - ${target.path} (${target.label}, max ${target.maxChars} chars)`,
    ),
  ];
  return lines.join("\n");
}

/**
 * Runs release-notes validation in `--validate` mode, `--base <ref>` mode, or both.
 *
 * @param {{
 *   repoRoot: string,
 *   baseRef?: string,
 *   validate?: boolean,
 *   nativeFingerprintChanged?: boolean,
 *   changedPlatforms?: string[],
 *   computeFingerprints?: (
 *     repoRoot: string,
 *     platforms: string[],
 *     label: string,
 *   ) => Promise<Record<string, string>>,
 * }} options
 */
export async function checkReleaseNotes({
  repoRoot,
  baseRef,
  validate = false,
  nativeFingerprintChanged,
  changedPlatforms,
  computeFingerprints,
}) {
  const errors = [];
  let nativeChanged = false;
  let detectedPlatforms = [];
  let resolvedBaseCommit = null;

  if (validate) {
    errors.push(
      ...validateReleaseNotesFiles({ repoRoot, requirePresent: true }),
    );
  }

  if (baseRef) {
    resolvedBaseCommit = resolveBaseCommit(repoRoot, baseRef);
    if (!validate) {
      errors.push(
        ...validateReleaseNotesFiles({ repoRoot, requirePresent: false }),
      );
    }

    if (typeof nativeFingerprintChanged === "boolean") {
      nativeChanged = nativeFingerprintChanged;
      detectedPlatforms =
        changedPlatforms ?? (nativeChanged ? ["ios", "android"] : []);
    } else {
      const comparison = await compareNativeFingerprintsAgainstBase({
        repoRoot,
        baseCommit: resolvedBaseCommit,
        computeFingerprints,
      });
      nativeChanged = comparison.changed;
      detectedPlatforms = comparison.changedPlatforms;
    }

    if (nativeChanged) {
      if (!validate) {
        const presenceErrors = validateReleaseNotesFiles({
          repoRoot,
          requirePresent: true,
        });
        for (const err of presenceErrors) {
          if (!errors.includes(err)) errors.push(err);
        }
      }
      for (const target of RELEASE_NOTES_TARGETS) {
        const fullPath = path.join(repoRoot, target.path);
        if (
          existsSync(fullPath) &&
          !notesFileChangedSinceBase(repoRoot, resolvedBaseCommit, target.path)
        ) {
          errors.push(
            `${target.label} release notes were not updated since ${baseRef}: ${target.path}`,
          );
        }
      }
    }
  }

  const ok = errors.length === 0;
  let message;
  if (!ok) {
    const guidance =
      nativeChanged && resolvedBaseCommit
        ? buildUpdateGuidance(baseRef, resolvedBaseCommit, detectedPlatforms)
        : "";
    message = `Release notes check failed:\n${errors.map((e) => `  - ${e}`).join("\n")}${guidance}`;
  } else if (baseRef && !nativeChanged && !validate) {
    message = `Release notes check passed: native fingerprint unchanged since ${baseRef}.`;
  } else {
    message = "Release notes check passed.";
  }

  return {
    ok,
    errors,
    nativeChanged,
    changedPlatforms: detectedPlatforms,
    baseCommit: resolvedBaseCommit,
    message,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      validate: { type: "boolean", default: false },
    },
  });
  if (!values.base && !values.validate) {
    console.error(
      "Usage: node scripts/deploy/release/check-release-notes.mjs [--base <ref>] [--validate]",
    );
    process.exit(2);
  }
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  const result = await checkReleaseNotes({
    repoRoot,
    baseRef: values.base,
    validate: values.validate,
  });
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(result.message);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await main();
}
