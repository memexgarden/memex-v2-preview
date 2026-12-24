// Puts the real files of the upload tests in `.cache/e2e-round/files/`.
// testing/e2e/files/README.md has their sources.
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const target = path.join(repoRoot, ".cache/e2e-round/files");

const PAPER = {
  file: "attention-is-all-you-need-1706.03762v7.pdf",
  url: "https://arxiv.org/pdf/1706.03762v7",
  sha256: "bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697",
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function prepareUploadFiles() {
  cpSync(path.join(repoRoot, "testing/e2e/files"), target, { recursive: true });
  // For the test that Memex reads the type from the bytes, not from the name.
  cpSync(
    path.join(target, "earth-apollo17-500px.jpg"),
    path.join(target, "earth-apollo17-500px-jpeg-bytes-named.pdf"),
  );
  const paper = path.join(target, PAPER.file);
  if (existsSync(paper) && sha256(readFileSync(paper)) === PAPER.sha256) return;
  const response = await fetch(PAPER.url, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`${PAPER.url} answered ${response.status}.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== PAPER.sha256) {
    throw new Error(`${PAPER.url} is not the file that the tests expect.`);
  }
  writeFileSync(paper, bytes);
}

if (import.meta.main) await prepareUploadFiles();
