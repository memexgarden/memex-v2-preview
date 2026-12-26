import { Effect } from "effect";
import type { SearchContentRawOutput } from "@app/common/features/cloud-functions/services/types";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  contentIdOf,
  createSearchWorld,
  type SearchDocument,
  TEST_USER,
} from "../utils/test-search-world";
import { SearchContentApiLogic } from "./search-content-api-logic";
import type { SearchContentApiInput } from "./types";

type Entity = { id: string; type: string } & Record<string, unknown>;
type Options = NonNullable<Parameters<typeof createSearchWorld>[0]> & {
  /** The content that the results refer to. */
  library?: Entity[];
  /** The IDs that a result or a note refers to. */
  references?: Record<string, Array<{ id: string; type?: string }>>;
  /** The stored fields that search payloads leave out. */
  bodies?: Record<string, Record<string, unknown>>;
  request?: Parameters<ReturnType<typeof createSearchWorld>["deps"]>[0];
};

const PAGE = contentIdOf("doc-1");
const page = (entity: Record<string, unknown> = {}): SearchDocument => ({
  id: "doc-1",
  entity: {
    id: PAGE,
    // The search reads the related content of a page that a post links to.
    backlink_count: 1,
    title: "Bread",
    url: "https://example.com/bread",
    description: "  How to \n bake ",
    user_id: "owner",
    ...entity,
  },
});

/** Searches for "bread" through the API. */
async function search(
  input: Partial<SearchContentApiInput> = {},
  {
    library = [],
    references = {},
    bodies = {},
    request,
    ...options
  }: Options = {},
) {
  const world = createSearchWorld({
    documents: [page()],
    ...options,
    storage: {
      search: {
        getSocialBacklinks: async () => ({
          referencedEntities: library,
          referencesByContentEntityId: Object.fromEntries(
            Object.entries(references).map(([id, contentEntityIds]) => [
              id,
              { contentEntityIds, tagIds: [] },
            ]),
          ),
        }),
      },
      contentBodies: {
        hydrateManyBodies: (entities: Array<{ id: string }>) =>
          Effect.succeed(
            entities.map((entity) => ({ ...entity, ...bodies[entity.id] })),
          ),
      },
    },
  });
  const deps = world.deps(request);
  const logic = new SearchContentApiLogic({ ...deps, logResponseTiming: true });
  const output = await logic.execute(
    { query: "bread", responseMode: "full", ...input },
    deps,
  );
  return { world, output: output as SearchContentRawOutput };
}

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the fields of a result", () => {
  test("a result has its fields, its other data and a short text", async () => {
    const { output } = await search();

    const [result] = output.results;
    expect(result).toMatchObject({
      id: PAGE,
      type: "web",
      title: "Bread",
      user_id: "owner",
      snippetText: "How to bake",
      metadata: { title: "Bread", url: "https://example.com/bread" },
      searchChunkMatches: [{ chunks: [{ text: "Text of doc-1" }] }],
    });
    // The private owner field is not part of the other data.
    expect(result).not.toHaveProperty("metadata.user_id");
    expect(result).not.toHaveProperty("annotations");
  });

  test("the caller chooses the fields, but the ID and the type stay", async () => {
    const { output } = await search({
      includeFields: [" title ", "url", "description"],
      excludeFields: ["url", "id", "snippetText"],
    });

    expect(output.results).toEqual([
      {
        id: PAGE,
        type: "web",
        title: "Bread",
        description: "  How to \n bake ",
      },
    ]);
  });

  test("a long text is cut in the short text", async () => {
    const { output } = await search(
      {},
      { documents: [page({ description: "word ".repeat(400) })] },
    );

    expect(
      (output.results[0] as { snippetText?: string }).snippetText,
    ).toHaveLength(600);
  });

  test("the full response has the stored transcripts", async () => {
    const transcript = { en: [{ text: "Fold", offset: 0, duration: 1 }] };
    const video = { type: "video", original_url: "https://example.com/1.mp4" };
    const image = { type: "image", original_url: "https://example.com/1.jpg" };
    const bodies = {
      [PAGE]: { media: [image, { ...video, transcript }], transcript },
    };

    const { output } = await search(
      {},
      { documents: [page({ media: [image, video] })], bodies },
    );
    expect(output.results[0]).toMatchObject({
      transcript,
      media: [image, { ...video, transcript }],
    });

    // Without the same media, the position of a video is not known.
    const changed = await search(
      {},
      {
        documents: [page({ media: [image, video] })],
        bodies: { [PAGE]: { media: [{ ...video, transcript }] } },
      },
    );
    expect(changed.output.results[0]).toMatchObject({ media: [image, video] });
    expect(changed.output.results[0]).not.toHaveProperty("media.0.transcript");
  });
});

describe("the related content of a result", () => {
  const note: Entity = {
    id: "note",
    type: "annotation",
    text: "Stored text",
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Compare" }] },
        { type: "memex-reference", attrs: { contentId: "post" } },
      ],
    },
  };
  const post: Entity = {
    id: "post",
    type: "twitter",
    text: "Rye is easy",
    url: "https://x.com/ada/status/1",
  };
  const plainNote: Entity = { id: "plain", type: "annotation", text: "Plain" };
  const library = [note, post, plainNote];
  const related: Options = {
    library,
    references: {
      [PAGE]: [
        { id: "note" },
        { id: "post" },
        { id: "plain", type: "reply" },
        { id: "missing" },
      ],
      note: [{ id: "post" }, { id: "plain", type: "reply" }],
    },
  };

  test("the posts that link to it are references", async () => {
    const { output } = await search({}, related);

    expect(output.results[0].references).toMatchObject([
      { id: "post", type: "twitter", metadata: { text: "Rye is easy" } },
    ]);
    expect(output.results[0]).not.toHaveProperty("annotations");
  });

  test("its notes are included when the caller asks for them", async () => {
    const { output } = await search(
      { includeNotes: { social: true } },
      related,
    );

    expect(output.results[0].annotations).toMatchObject([
      {
        id: "note",
        text: "Compare",
        resolvedReferences: [{ id: "post", metadata: { text: "Rye is easy" } }],
        references: [{ id: "post" }, { id: "plain" }],
      },
    ]);
    const none = await search({ includeNotes: { personal: false } }, related);
    expect(none.output.results[0]).not.toHaveProperty("annotations");
  });

  test("a note without content keeps its stored text", async () => {
    const { output } = await search(
      { includeNotes: true },
      { library, references: { [PAGE]: [{ id: "plain" }] } },
    );

    expect(output.results[0].annotations).toMatchObject([
      { id: "plain", text: "Plain", resolvedReferences: [] },
    ]);
  });

  test("a note as a result has its references, one level deep", async () => {
    const { output } = await search(
      {},
      {
        documents: [
          {
            ...page({ content: { type: "doc", content: [] } }),
            type: "annotation",
          },
        ],
        library,
        references: {
          [PAGE]: [{ id: "note" }],
          note: [{ id: "plain" }],
          plain: [{ id: "post" }],
        },
      },
    );

    const [reference] = output.results[0].references ?? [];
    expect(reference).toMatchObject({
      id: "note",
      references: [{ id: "plain" }],
    });
    expect(reference).not.toHaveProperty("references.0.references");
  });
});

describe("the form of a response", () => {
  test("is short for a model by default", async () => {
    const { output } = await search({ responseMode: undefined });

    expect(output).toMatchObject({
      results: [{ contentEntityId: PAGE, url: "https://example.com/bread" }],
      meta: { returnedCount: 1 },
    });
    expect(output).not.toHaveProperty("referencedEntities");
  });

  test("is full when the caller asks for raw results", async () => {
    const { output } = await search({ responseMode: undefined, raw: true });

    expect(output).toHaveProperty("referencedEntities");
  });

  test("a failed search gives an error and a log entry", async () => {
    const { world, output } = await search(
      {},
      {
        workflow: {
          retrieve: async () => {
            throw new Error("Qdrant is away");
          },
        },
      },
    );

    expect(output).toMatchObject({
      results: [],
      error: expect.stringContaining("Qdrant is away"),
      meta: { returnedCount: 0 },
    });
    expect(world.inputs("logger.warn").at(-1)).toMatchObject([
      "search.response",
      { error: true, results: 0 },
    ]);
  });
});

describe("who a search runs for", () => {
  test("a request without a user is refused", async () => {
    const { world, output } = await search({}, { request: { userId: null } });

    expect(output.error).toBe("User not authenticated");
    expect(world.retrievals()).toEqual([]);
  });

  test("a view that the user cannot read stops the search", async () => {
    const checked: unknown[] = [];
    await expect(
      search(
        { viewIds: ["view-1"] },
        {
          runtime: {
            assertViewsAccessible: (
              deps: { userId: string },
              viewIds: string[],
            ) => {
              checked.push(deps.userId, viewIds);
              return Effect.fail(new Error("No access"));
            },
          },
        },
      ),
    ).rejects.toThrow("No access");
    expect(checked).toEqual([TEST_USER, ["view-1"]]);
  });

  const shared = (resourceType: string) => ({
    sharingAccessWorkflow: {
      resolvePublicSharedAccessContext: async () => ({
        resourceType,
        ownerUserId: TEST_USER,
        searchDefinition: { contentTypes: ["web"] },
      }),
      buildSharedSearchInput: ({
        definition,
        refinement,
      }: {
        definition: object;
        refinement: object;
      }) => ({ query: "bread", ...refinement, ...definition }),
    } as unknown as NonNullable<Options["request"]>["sharingAccessWorkflow"],
    userId: null,
  });

  test("a shared search reads the library of its owner with its own filters", async () => {
    const { world, output } = await search(
      { publicToken: " token ", contentTypes: ["pdf"], query: "secrets" },
      { request: shared("search_scope") },
    );

    expect(output.results).toHaveLength(1);
    expect(world.retrievals().at(-1)?.payload).toMatchObject({
      p_user_id: TEST_USER,
      p_content_types: ["web"],
      p_query_text: "bread",
    });
  });

  test("a public token for other content is refused", async () => {
    const { world, output } = await search(
      { publicToken: "token" },
      { request: shared("content") },
    );

    expect(output.error).toBe("Public token is not valid for shared search");
    expect(world.retrievals()).toEqual([]);
  });
});
