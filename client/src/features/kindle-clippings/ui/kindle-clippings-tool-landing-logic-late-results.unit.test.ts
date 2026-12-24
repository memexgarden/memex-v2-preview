import { describe, expect, it } from "vitest";
import type { KindleClippingBookMetadata } from "@app/common/features/kindle-clippings/types";
import {
  ATOMIC_KEY,
  CLIPPINGS_TEXT,
  createLandingLogic,
  createPersistence,
  deferred,
  enrichedMetadata,
  settled,
  THINKING_KEY,
} from "./test-kindle-clippings-tool-landing-logic";

const SEPARATOR = "==========\n";
/** The clippings file with only its last book, Atomic Habits. */
const ATOMIC_TEXT = CLIPPINGS_TEXT.split(SEPARATOR)[2] + SEPARATOR;

function setup() {
  const { persistence, saved } = createPersistence();
  const { logic, enrichBooks } = createLandingLogic({ persistence });
  /** Holds the next enrichment. The result ends it with the enriched books. */
  const holdEnrichment = () => {
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);
    return () => {
      const [parsed] = enrichBooks.mock.calls.at(0)!;
      enrichment.resolve(enrichedMetadata(parsed));
    };
  };
  const bookKeys = () => logic.state.books.map((book) => book.clientBookKey);
  return { logic, persistence, saved, holdEnrichment, bookKeys };
}

function textFile(name: string, text: Promise<string>): File {
  const file = new File([], name, { type: "text/plain" });
  return Object.assign(file, { text: () => text });
}

describe("KindleClippingsToolLandingLogic late results", () => {
  it("keeps the newer import when the enrichment of an older import ends late", async () => {
    const { logic, saved, holdEnrichment, bookKeys } = setup();
    const endEnrichment = holdEnrichment();

    const olderImport = logic.processText(CLIPPINGS_TEXT);
    await logic.processText(ATOMIC_TEXT);
    endEnrichment();
    await olderImport;

    expect(bookKeys()).toEqual([ATOMIC_KEY]);
    expect(saved).toHaveLength(1);
    expect(saved[0].sourceText).toBe(ATOMIC_TEXT);
  });

  it("does not save an import again after the user starts over", async () => {
    const { logic, persistence, saved, holdEnrichment } = setup();
    const endEnrichment = holdEnrichment();

    const oldImport = logic.processText(CLIPPINGS_TEXT);
    logic.onNewClick();
    endEnrichment();
    await oldImport;
    await settled();

    expect(persistence.deleteLastImportState).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([]);
    expect(logic.state).toMatchObject({
      status: "pristine",
      parseState: "pristine",
      parsed: null,
      books: [],
    });
  });

  it("does not put the books of an older import into a newer import", async () => {
    const { logic, saved, holdEnrichment, bookKeys } = setup();
    logic.onEnrichChange(false);
    await logic.processText(ATOMIC_TEXT);
    const endEnrichment = holdEnrichment();

    logic.onEnrichChange(true);
    await logic.processText(CLIPPINGS_TEXT);
    endEnrichment();
    await settled();

    expect(bookKeys()).toEqual([THINKING_KEY, ATOMIC_KEY]);
    expect(
      saved.at(-1)?.bookMetadata.map((book) => book.clientBookKey),
    ).toEqual([THINKING_KEY, ATOMIC_KEY]);
  });

  it.each([
    { enrichment: "of the import", isImport: true },
    { enrichment: "that the user turned on", isImport: false },
  ])(
    "keeps the plain books when the user turns off the enrichment $enrichment",
    async ({ isImport }) => {
      const { logic, saved, holdEnrichment } = setup();
      let work: Promise<void> = Promise.resolve();
      if (!isImport) {
        logic.onEnrichChange(false);
        await logic.processText(CLIPPINGS_TEXT);
      }
      const endEnrichment = holdEnrichment();
      if (isImport) work = logic.processText(CLIPPINGS_TEXT);
      else logic.onEnrichChange(true);

      logic.onEnrichChange(false);
      endEnrichment();
      await work;
      await settled();

      expect(logic.state).toMatchObject({
        status: "success",
        shouldEnrich: false,
        enrichState: "pristine",
        bookMetadataEnrichmentStatus: "not-requested",
      });
      expect(logic.state.books[0]).toMatchObject({
        clientBookKey: THINKING_KEY,
      });
      expect(logic.state.books[0].publisher).toBeUndefined();
      expect(saved.at(-1)?.bookMetadataEnrichmentStatus).toBe("not-requested");
    },
  );

  it("keeps the file that the user chose last", async () => {
    const { logic, bookKeys } = setup();
    const older = deferred<string>();
    const choose = (file: File) =>
      logic.onDrop({
        preventDefault: () => undefined,
        dataTransfer: { files: [file] },
      } as never);

    choose(textFile("older.txt", older.promise));
    choose(textFile("newer.txt", Promise.resolve(ATOMIC_TEXT)));
    await settled();
    older.resolve(CLIPPINGS_TEXT);
    await settled();

    expect(logic.state.filename).toBe("newer.txt");
    expect(bookKeys()).toEqual([ATOMIC_KEY]);
  });
});
