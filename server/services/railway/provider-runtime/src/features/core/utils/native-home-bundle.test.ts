import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  replaceClaudeOAuthCredential,
  restoreNativeHomeBundle,
  serializeNativeHome,
} from "./native-home-bundle";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "memex-home-bundle-test-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const INVALID = "Subscription credential bundle is invalid";

it("does not quote a damaged credential in its error", async () => {
  await expect(
    restoreNativeHomeBundle("renewed-login", directory),
  ).rejects.toThrow(new Error(INVALID));
  const renewed = { accessToken: "a", refreshToken: "b", expiresAt: 1 };
  expect(() => replaceClaudeOAuthCredential("renewed-login", renewed)).toThrow(
    new Error(INVALID),
  );
});

it("writes no file of a bundle with an unsafe path", async () => {
  const file = (path: string) => ({ path, content: "" });
  await expect(
    restoreNativeHomeBundle(
      JSON.stringify({ version: 1, files: [file("a"), file("../b")] }),
      directory,
    ),
  ).rejects.toThrow("Subscription credential bundle contains an unsafe path");
  expect(await readdir(directory)).toEqual([]);
});

it("restores the files of a home in their folders", async () => {
  const [source, target] = [join(directory, "a"), join(directory, "b")];
  await mkdir(join(source, "folder"), { recursive: true });
  await writeFile(join(source, "folder", "one"), "1");
  await writeFile(join(source, "two"), "2");
  const serialized = await serializeNativeHome(source);
  await restoreNativeHomeBundle(serialized, target);
  expect(await serializeNativeHome(target)).toBe(serialized);
  expect(JSON.parse(serialized).files).toHaveLength(2);
});
