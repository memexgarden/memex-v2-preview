import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ARXIV_PAPER = fileURLToPath(
  new URL(
    "../../../server/src/features/page-interactions/testing/pdf-fixtures/2406.00693v2/source.pdf",
    import.meta.url,
  ),
);

/** A real paper that no other test has, because its last line is new. */
export async function newPdf(): Promise<Uint8Array<ArrayBuffer>> {
  const paper = await readFile(ARXIV_PAPER);
  return new Uint8Array(
    Buffer.concat([paper, Buffer.from(`\n%${crypto.randomUUID()}\n`)]),
  );
}
