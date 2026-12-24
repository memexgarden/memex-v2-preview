import { vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type {
  KindleClippingBookMetadata,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import type { ExtUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { StoredKindleClippingsImportState } from "../storage/types";
import { KindleClippingsToolLandingLogic } from "./kindle-clippings-tool-landing-logic";
import type { KindleClippingsToolLandingLogicDependencies } from "./kindle-clippings-tool-landing-types";

/** A My Clippings.txt file in the format that a Kindle writes. */
export const CLIPPINGS_TEXT = `Thinking, Fast and Slow (Daniel Kahneman)
- Your Highlight on page 62 | Location 940-941 | Added on Monday, 3 November 2025 10:15:00

A reliable way to make people believe in falsehoods is frequent repetition, because familiarity is not easily distinguished from truth.
==========
Thinking, Fast and Slow (Daniel Kahneman)
- Your Note on page 402 | Location 6452 | Added on Tuesday, 2 December 2025 21:04:12

Focusing illusion
==========
Atomic Habits (James Clear)
- Your Highlight on page 27 | Location 310-311 | Added on Saturday, 10 January 2026 08:30:45

You do not rise to the level of your goals. You fall to the level of your systems.
==========
`;

export const THINKING_KEY = "thinking fast and slow::daniel kahneman";
export const ATOMIC_KEY = "atomic habits::james clear";
export const NOW = new Date(2026, 0, 20, 9, 30, 0);
export const NOW_MS = NOW.getTime();
export const END_OF_NOW_DAY = new Date(2026, 0, 20, 23, 59, 59, 999).getTime();
export const UI_CAPABILITIES = {} as ExtUICapabilities;

export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Metadata that the enrichment function returns for Thinking, Fast and Slow. */
export function enrichedMetadata(
  parsed: Pick<KindleClippingsParseResult, "books">,
): KindleClippingBookMetadata[] {
  return parsed.books.map((book) =>
    book.clientBookKey === THINKING_KEY
      ? {
          ...book,
          publisher: "Farrar, Straus and Giroux",
          published_date: "2011-10-25",
          isbn_13: ["9780374533557"],
          cover_url:
            "https://books.google.com/books/content?id=ZuKTvERuPG8C&printsec=frontcover&img=1",
        }
      : { ...book },
  );
}

type Persistence = NonNullable<
  KindleClippingsToolLandingLogicDependencies["persistence"]
>;

export function createPersistence(
  options: {
    lastSuccessfulParseAt?: number | null;
    lastImportState?: StoredKindleClippingsImportState | null;
    lastManualImportStartedAt?: number | null;
  } = {},
) {
  const saved: Array<Omit<StoredKindleClippingsImportState, "id">> = [];
  const persistence = {
    getLastSuccessfulParseTime: vi.fn(
      async () => options.lastSuccessfulParseAt ?? null,
    ),
    storeLastSuccessfulParseTime: vi.fn(async (_timestamp: number) => {}),
    getLastImportState: vi.fn(async () => options.lastImportState ?? null),
    saveLastImportState: vi.fn(
      async (state: Omit<StoredKindleClippingsImportState, "id">) => {
        saved.push(structuredClone(state));
      },
    ),
    deleteLastImportState: vi.fn(async () => {}),
    getLastManualImportStartedAt: vi.fn(
      async () => options.lastManualImportStartedAt ?? null,
    ),
  } satisfies Persistence;
  return { persistence, saved };
}

export function createLandingLogic(
  options: {
    inputs?: Partial<KindleClippingsToolLandingLogicDependencies>;
    persistence?: Persistence | null;
    withErrorHandling?: boolean;
  } = {},
) {
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const capturedErrors: Array<{ error: unknown; context?: string }> = [];
  errorEvents.listen((event) => {
    if (event.type === "captureError") {
      capturedErrors.push({
        error: event.error,
        context: event.options.context,
      });
    }
  });
  const warn = vi.fn();
  const downloadText = vi.fn();
  const redirectTo = vi.fn();
  const enrichBooks = vi.fn(async (parsed: KindleClippingsParseResult) =>
    enrichedMetadata(parsed),
  );
  const inputs: KindleClippingsToolLandingLogicDependencies = {
    uiCapabilities: UI_CAPABILITIES,
    persistence: options.persistence ?? null,
    now: () => NOW,
    enrichBooks,
    downloadText,
    redirectTo,
    ...options.inputs,
  };
  const logic = new KindleClippingsToolLandingLogic({
    bgModules:
      options.withErrorHandling === false
        ? undefined
        : ({
            errorHandling: { events: errorEvents, remoteInterface: {} },
          } as never),
    services: {
      logger: {
        warn,
        error: vi.fn(),
        info: vi.fn(),
        debug: vi.fn(),
      } as never,
    },
    initialInputs: inputs,
  });
  return {
    logic,
    inputs,
    warn,
    downloadText,
    redirectTo,
    enrichBooks,
    capturedErrors,
  };
}

/** A text file as the file input and the drop target receive it. */
export function textFile(name: string, text: string, type = "text/plain") {
  return new File([text], name, { type });
}

export function fileList(file: File | null): FileList | null {
  return file ? ([file] as unknown as FileList) : null;
}
