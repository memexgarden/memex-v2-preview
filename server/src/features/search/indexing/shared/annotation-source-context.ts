import { Effect } from "effect";
import { attempt } from "../../../core/utils/attempt";
import { fetchWithInFilter } from "./in-filter";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { getFirstRowString } from "./canonical-chunk-seeds";

export type SourceChunkContext = {
  title: string;
  contentType: string;
};

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getSourceContextTitle(row: {
  type: string;
  metadata: unknown;
  external_id?: string | null;
}): string {
  const metadata = toRecord(row.metadata);
  const title = getFirstRowString(metadata, [
    "title",
    "source_title",
    "name",
    "author_name",
  ]);

  return title || row.external_id?.trim() || "";
}

export function resolveAnnotationSourceContext(params: {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
}): Effect.Effect<SourceChunkContext | null, unknown> {
  return Effect.gen(function* () {
    const relationships = yield* attempt(() =>
      params.deps.storage.search.getRelationshipsInvolvingContentEntity(
        params.contentEntityId,
      ),
    );

    const sourceIds = (relationships ?? [])
      .map((relationship) =>
        relationship.source_id === params.contentEntityId
          ? relationship.target_id
          : relationship.source_id,
      )
      .filter((id): id is string => Boolean(id));

    if (sourceIds.length === 0) {
      return null;
    }

    const sourceRows = yield* attempt(() =>
      fetchWithInFilter({
        ids: sourceIds,
        fetchByIds: async (ids) => {
          return (await params.deps.storage.search.getContentEntitiesForSourceContext(
            ids,
          )) as Array<{
            id: string;
            type: string;
            metadata: unknown;
            external_id?: string;
          }>;
        },
      }),
    );

    // A selector is a passage of the note itself or of its page, not a source.
    const sourceRow = sourceIds
      .map((id) => sourceRows.find((row) => row.id === id))
      .find((row) => row && row.type !== "selector");
    if (!sourceRow) {
      return null;
    }

    const title = getSourceContextTitle(sourceRow);
    return title
      ? {
          title,
          contentType: sourceRow.type,
        }
      : null;
  });
}
