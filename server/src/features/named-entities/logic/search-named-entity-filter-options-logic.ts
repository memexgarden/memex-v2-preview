import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  normalizeNamedEntityText,
  type NamedEntityFilterOption,
  type NamedEntityFilterOptionsPage,
  type NamedEntityKind,
} from "@app/common/features/named-entities/types";
import type { SearchNamedEntityFilterOptionsParams } from "../types";
import type {
  NamedEntitiesStorageInterface,
  QdrantNamedEntitiesStorageInterface,
} from "../storage/types";

const VALID_KINDS = new Set<NamedEntityKind>([
  "person",
  "organization",
  "location",
  "product",
  "event",
  "work",
  "other",
]);

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

interface SearchNamedEntityFilterOptionsLogicProps {
  namedEntities: Pick<
    NamedEntitiesStorageInterface,
    "getUserNamedEntityIds" | "getFilterOptions"
  >;
  qdrantNamedEntities?: Pick<
    QdrantNamedEntitiesStorageInterface,
    "matchFilterQuery"
  >;
}

export class SearchNamedEntityFilterOptionsLogic extends Logic<
  SearchNamedEntityFilterOptionsLogicProps,
  Record<string, never>
> {
  constructor(deps: SearchNamedEntityFilterOptionsLogicProps) {
    super({ deps, initialState: {} });
  }

  execute(
    params: SearchNamedEntityFilterOptionsParams,
  ): Effect.Effect<NamedEntityFilterOptionsPage, unknown> {
    const { namedEntities, qdrantNamedEntities } = this.deps;
    return Effect.gen(function* () {
      const normalizedQuery =
        typeof params.query === "string"
          ? normalizeNamedEntityText(params.query)
          : "";
      if (normalizedQuery.length > 0 && normalizedQuery.length < 2) {
        return { options: [], hasMore: false };
      }

      const requestedLimit =
        typeof params.limit === "number" && Number.isFinite(params.limit)
          ? Math.trunc(params.limit)
          : DEFAULT_LIMIT;
      const limit = Math.min(MAX_LIMIT, Math.max(1, requestedLimit));

      let matchedEntityIds: string[] | null = null;
      if (normalizedQuery.length > 0) {
        if (!qdrantNamedEntities) {
          return yield* Effect.fail(
            new Error(
              "Qdrant named-entity search is required when QDRANT_URL is configured",
            ),
          );
        }
        const userEntityIds = yield* Effect.tryPromise({
          try: (signal) =>
            namedEntities.getUserNamedEntityIds(params.userId, { signal }),
          catch: (error) => error,
        });
        if (userEntityIds.length === 0) {
          return { options: [], hasMore: false };
        }
        const matched = yield* Effect.tryPromise({
          try: (signal) =>
            qdrantNamedEntities.matchFilterQuery(
              { query: normalizedQuery, permittedEntityIds: userEntityIds },
              { signal },
            ),
          catch: (error) => error,
        });
        if (matched.length === 0) {
          return { options: [], hasMore: false };
        }
        matchedEntityIds = matched;
      }

      const rows = yield* Effect.tryPromise({
        try: (signal) =>
          namedEntities.getFilterOptions(
            {
              userId: params.userId,
              limit: limit + 1,
              namedEntityIds: matchedEntityIds,
              cursor: params.cursor ?? null,
            },
            { signal },
          ),
        catch: (error) => error,
      });

      const options: NamedEntityFilterOption[] = rows
        .slice(0, limit)
        .map((row) => ({
          id: row.id,
          canonicalName: row.name,
          normalizedName: row.normalized_name,
          kind: VALID_KINDS.has(row.kind as NamedEntityKind)
            ? (row.kind as NamedEntityKind)
            : "other",
          description: row.description ?? undefined,
          associationCount: Number(row.association_count),
        }));

      const lastOption = options.at(-1);
      return {
        options,
        hasMore: rows.length > limit,
        nextCursor: lastOption
          ? {
              associationCount: lastOption.associationCount,
              namedEntityId: lastOption.id,
            }
          : undefined,
      };
    });
  }
}
