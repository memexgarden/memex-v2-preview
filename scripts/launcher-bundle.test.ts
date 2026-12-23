import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

test("the release launcher installs a program before node_modules exists", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "memex-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = path.join(root, "bundle");
  const home = path.join(root, "home");
  const key = path.join(root, "public.pem");
  writeFileSync(
    key,
    generateKeyPairSync("ed25519").publicKey.export({
      type: "spki",
      format: "pem",
    }),
  );
  const { version } = JSON.parse(
    readFileSync("config/release-version.json", "utf8"),
  );
  execFileSync(
    process.execPath,
    ["scripts/build-tools/build-self-hosting-bundle.mjs"],
    {
      env: {
        ...process.env,
        MEMEX_SELF_HOSTED_BUNDLE_OUT: bundle,
        MEMEX_MIN_EXTENSION_VERSION: version,
        MEMEX_MAX_EXTENSION_VERSION: version,
        MEMEX_RECOMMENDED_EXTENSION_VERSION: version,
        MEMEX_SCHEMA_VERSION: "0",
        MEMEX_RELEASE_MANIFEST_URL:
          "https://releases.memex.garden/self-hosted/stable.json",
        MEMEX_RELEASE_KEY_ID: "memex-bench",
        MEMEX_RELEASE_PUBLIC_KEY_FILE: key,
      },
    },
  );

  const launcher = path.join(bundle, "server/launcher");
  const cli = (...args: string[]) =>
    execFileSync(
      process.execPath,
      [
        path.join(launcher, "cli.mjs"),
        ...args,
        "--mode",
        "self-hosted",
        "--home",
        home,
      ],
      { cwd: root, encoding: "utf8", env: { HOME: root } },
    );
  const { platform, ...manifest } = JSON.parse(cli("manifest"));
  assert.deepEqual(
    manifest,
    JSON.parse(readFileSync("server/launcher/manifest.json", "utf8")),
  );
  assert.equal(JSON.parse(cli("env")).homeDir, home);
  assert.equal(existsSync(path.join(bundle, "node_modules")), false);

  // Install the release's own command offline through the real download and receipt path.
  const command = readFileSync(path.join(bundle, "bin/memex"));
  const sha256 = createHash("sha256").update(command).digest("hex");
  manifest.programs.memex = {
    version,
    format: "raw",
    binaries: { memex: "memex" },
    platforms: {
      [platform]: {
        url: `data:application/octet-stream;base64,${command.toString("base64")}`,
        sha256,
      },
    },
  };
  writeFileSync(path.join(launcher, "manifest.json"), JSON.stringify(manifest));
  cli("install", "memex");
  const installed = path.join(
    home,
    "programs/memex",
    version,
    platform,
    "memex",
  );
  assert.deepEqual(readFileSync(installed), command);
  assert.match(cli("install", "memex"), /already installed/);

  const { makeSocketDir } = await import(
    pathToFileURL(path.join(launcher, "state-dirs.mjs")).href
  );
  const socket = path.join(home, "socket");
  await makeSocketDir(socket);
  assert.equal(lstatSync(socket).mode & 0o777, 0o700);
  await makeSocketDir(socket);
  const link = path.join(home, "link");
  symlinkSync(socket, link);
  await assert.rejects(makeSocketDir(link), /only this user owns/);
  chmodSync(socket, 0o755);
  await assert.rejects(makeSocketDir(socket), /only this user owns/);
  await assert.rejects(makeSocketDir(installed), { code: "EEXIST" });
});
