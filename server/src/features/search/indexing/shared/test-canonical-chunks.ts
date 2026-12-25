import type { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { buildCanonicalChunkSpecsForIndexing } from "./canonical-chunks";

export const CONTENT_ID = "11111111-1111-4111-8111-111111111111";
export const ASSET_ID = "22222222-2222-4222-8222-222222222222";
export const SOURCE_ID = "33333333-3333-4333-8333-333333333333";

type SearchReads = Partial<{
  getPdfDocumentPages: (
    id: string,
  ) => Effect.Effect<Array<{ page_number: number; text: string | null }>>;
  getRelationshipsInvolvingContentEntity: (
    id: string,
  ) => Effect.Effect<Array<{ source_id: string; target_id: string }>>;
  getContentEntitiesForSourceContext: (
    ids: string[],
  ) => Effect.Effect<
    Array<{ id: string; type: string; metadata: unknown; external_id?: string }>
  >;
}>;

export function buildChunks(
  contentType: string,
  row: Record<string, unknown>,
  search: SearchReads = {},
) {
  return runBoundaryEffect(
    buildCanonicalChunkSpecsForIndexing({
      deps: { storage: { search } } as unknown as FunctionHandlerDeps,
      contentEntityId: CONTENT_ID,
      contentType,
      row,
      userId: "user",
    }),
  );
}

/** One line for each chunk: its role, its place in the content and its text. */
export async function describeChunks(...args: Parameters<typeof buildChunks>) {
  return (await buildChunks(...args)).map((chunk) =>
    [
      `${chunk.chunkRole}/${chunk.selectorType}`,
      [chunk.fieldKey, chunk.itemKey].filter(Boolean).join("@"),
      chunk.text,
      ...(chunk.metadata ? [JSON.stringify(chunk.metadata)] : []),
      ...(chunk.startTime == null
        ? []
        : [`${chunk.startTime}s to ${chunk.endTime}s`]),
    ].join(" | "),
  );
}

export const segment = (text: string, offset: number, speakerId?: string) => ({
  text,
  offset,
  start: offset,
  duration: 30,
  ...(speakerId == null ? {} : { speakerId }),
});

const imageMedia = {
  type: "image",
  original_url: "https://example.com/bread.jpg",
  asset_id: ASSET_ID,
  description: "A loaf on a table",
};

export const videoMedia = {
  type: "video",
  original_url: "https://example.com/bread.mp4",
  thumbnail: { description: "Hands in dough" },
  summary: { en: "How to shape a loaf" },
  transcript: {
    en: [
      segment("Flour the bench.", 0, "0"),
      segment("Now fold it.", 30, "1"),
      segment("Then wait.", 60, "1"),
    ],
  },
};

export const post = {
  text: "My first sourdough",
  author_name: "Ada Baker",
  author_handle: "adabakes",
  media: [imageMedia, videoMedia],
};
