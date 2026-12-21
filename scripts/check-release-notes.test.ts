import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkReleaseNotes,
  RELEASE_NOTES_TARGETS,
  validateReleaseNotesFiles,
} from "./deploy/release/check-release-notes.mjs";

const IOS_PATH = RELEASE_NOTES_TARGETS[0]!.path;
const ANDROID_PATH = RELEASE_NOTES_TARGETS[1]!.path;

function initTempRepo(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "release-notes-check-"));
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();
  git(["init", "-b", "main"]);
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(dir, relPath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  git(["add", "."]);
  git(["commit", "-m", "initial"]);
  const baseSha = git(["rev-parse", "HEAD"]);
  return { dir, baseSha, git };
}

test("--validate passes when both notes files exist and are within store limits", async () => {
  const { dir } = initTempRepo({
    [IOS_PATH]: "A".repeat(4000) + "\n",
    [ANDROID_PATH]: "B".repeat(500) + "\n",
  });
  try {
    const result = await checkReleaseNotes({ repoRoot: dir, validate: true });
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--validate fails when files are missing, empty, or over character limits", async () => {
  const { dir } = initTempRepo({ "README.md": "hello\n" });
  try {
    const missing = validateReleaseNotesFiles({
      repoRoot: dir,
      requirePresent: true,
    });
    assert.equal(missing.length, 2);

    mkdirSync(path.dirname(path.join(dir, IOS_PATH)), { recursive: true });
    mkdirSync(path.dirname(path.join(dir, ANDROID_PATH)), { recursive: true });
    writeFileSync(path.join(dir, IOS_PATH), "   \n", "utf8");
    writeFileSync(path.join(dir, ANDROID_PATH), "x".repeat(501), "utf8");
    const invalid = await checkReleaseNotes({ repoRoot: dir, validate: true });
    assert.equal(invalid.ok, false);
    assert.match(invalid.message, /empty/i);
    assert.match(invalid.message, /exceed 500 characters/);

    writeFileSync(path.join(dir, IOS_PATH), "y".repeat(4001), "utf8");
    writeFileSync(path.join(dir, ANDROID_PATH), "Short note", "utf8");
    const iosTooLong = await checkReleaseNotes({
      repoRoot: dir,
      validate: true,
    });
    assert.equal(iosTooLong.ok, false);
    assert.match(iosTooLong.message, /exceed 4000 characters/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--base passes when native fingerprint did not change and notes are untouched", async () => {
  const { dir, baseSha } = initTempRepo({
    "client/touchpoints/mobile/src/foo.ts": "export const a = 1;\n",
  });
  try {
    const result = await checkReleaseNotes({
      repoRoot: dir,
      baseRef: baseSha,
      nativeFingerprintChanged: false,
    });
    assert.equal(result.ok, true);
    assert.equal(result.nativeChanged, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--base fails with actionable guidance when native fingerprint changed but notes were not updated", async () => {
  const { dir, baseSha } = initTempRepo({
    [IOS_PATH]: "Old iOS notes\n",
    [ANDROID_PATH]: "Old Android notes\n",
  });
  try {
    const result = await checkReleaseNotes({
      repoRoot: dir,
      baseRef: baseSha,
      nativeFingerprintChanged: true,
      changedPlatforms: ["ios", "android"],
    });
    assert.equal(result.ok, false);
    assert.equal(result.errors.length, 2);
    assert.match(result.message, /changelogs\//);
    assert.match(result.message, /git log --oneline/);
    assert.match(result.message, new RegExp(IOS_PATH.replaceAll("/", "\\/")));
    assert.match(
      result.message,
      new RegExp(ANDROID_PATH.replaceAll("/", "\\/")),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--base passes when native fingerprint changed and both notes files were updated within limits", async () => {
  const { dir, baseSha, git } = initTempRepo({
    [IOS_PATH]: "Old iOS notes\n",
    [ANDROID_PATH]: "Old Android notes\n",
  });
  try {
    writeFileSync(
      path.join(dir, IOS_PATH),
      "Updated iOS release notes.\n",
      "utf8",
    );
    writeFileSync(
      path.join(dir, ANDROID_PATH),
      "Updated Android release notes.\n",
      "utf8",
    );
    git(["add", "."]);
    git(["commit", "-m", "update release notes"]);

    const result = await checkReleaseNotes({
      repoRoot: dir,
      baseRef: baseSha,
      nativeFingerprintChanged: true,
      changedPlatforms: ["ios"],
    });
    assert.equal(result.ok, true);
    assert.equal(result.nativeChanged, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--base catches over-limit notes even when native fingerprint did not change", async () => {
  const { dir, baseSha } = initTempRepo({
    [IOS_PATH]: "Valid iOS notes\n",
    [ANDROID_PATH]: "Valid Android notes\n",
  });
  try {
    writeFileSync(path.join(dir, ANDROID_PATH), "z".repeat(501), "utf8");
    const result = await checkReleaseNotes({
      repoRoot: dir,
      baseRef: baseSha,
      nativeFingerprintChanged: false,
    });
    assert.equal(result.ok, false);
    assert.match(result.message, /exceed 500 characters/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
