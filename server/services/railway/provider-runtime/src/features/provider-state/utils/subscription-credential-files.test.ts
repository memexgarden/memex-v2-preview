import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { SubscriptionCredentialFiles } from "./subscription-credential-files";

let root: string;
let files: SubscriptionCredentialFiles;
let home: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-credential-files-test-"));
  files = new SubscriptionCredentialFiles(
    root,
    new RuntimeEncryption("credential-files-test"),
  );
  home = files.directory(randomUUID(), randomUUID(), randomUUID());
  await files.prepare(home);
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("leaves no partial file behind when a save fails", async () => {
  // A directory at the place of the file refuses the last step of the save.
  await mkdir(join(dirname(home), "credential-recovery.json"));
  await expect(files.persist(home, "renewed")).rejects.toMatchObject({
    syscall: "rename",
  });
  expect(await readdir(dirname(home))).toEqual([
    "credential-recovery.json",
    "home",
  ]);
});

it("replaces the saved credential, readable only by the service", async () => {
  await files.persist(home, "first");
  await files.persist(home, "second");
  expect(await files.read(home)).toBe("second");
  expect(await readdir(dirname(home))).toEqual([
    "credential-recovery.json",
    "home",
  ]);
  const mode = async (path: string) => (await stat(path)).mode & 0o777;
  expect(await mode(home)).toBe(0o700);
  expect(await mode(join(dirname(home), "credential-recovery.json"))).toBe(
    0o600,
  );
});
