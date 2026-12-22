import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import { unpackArchive } from "../server/launcher/installer.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "launcher-unpack-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const content = randomBytes(100_000);
const tarPath = path.join(dir, "program.tar");
writeFileSync(path.join(dir, "program"), content);
execFileSync("tar", ["-cf", tarPath, "-C", dir, "program"]);
const entry = { name: "program", format: "tar.gz", stripComponents: 0 };

test("unpacks an archive with padding that tar does not read", async () => {
  // Enough padding to fill the pipe, so tar closes it before the last write.
  appendFileSync(tarPath, Buffer.alloc(1_000_000));
  const archivePath = path.join(dir, "padded.tar.gz");
  writeFileSync(archivePath, gzipSync(readFileSync(tarPath)));
  const target = path.join(dir, "padded");

  await unpackArchive(archivePath, entry, target);

  assert.deepEqual(readFileSync(path.join(target, "program")), content);
});

test("rejects an archive that tar cannot read", async () => {
  const archivePath = path.join(dir, "broken.tar.gz");
  writeFileSync(archivePath, gzipSync(randomBytes(1_000_000)));
  const target = path.join(dir, "broken");

  await assert.rejects(
    unpackArchive(archivePath, entry, target),
    /tar .*exited/,
  );
  assert.equal(existsSync(path.join(target, "program")), false);
});
