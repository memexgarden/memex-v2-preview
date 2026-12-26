import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { GetContentEntitiesLogic } from "./get-content-entities-logic";

const OUTSIDE = "Requested content is outside the shared scope";
const entity = (id: string, fields: object = {}) => ({
  id,
  type: "web",
  title: id,
  html: `<p>${id}</p>`,
  ...fields,
});

function setUp(
  world: {
    library?: string[];
    accessMode?: string;
    resourceType?: string;
    granted?: boolean;
    inScope?: boolean;
    publicNote?: object | null;
    referenced?: object[];
    tokenResourceType?: string;
  } = {},
) {
  const reads: [string, string[], unknown][] = [];
  const read =
    (name: string, known?: string[]) =>
    async (ids: string[], options: object) => {
      reads.push([name, ids, options]);
      return ids
        .filter((id) => !known || known.includes(id))
        .map((id) => entity(id));
    };
  const bodies: unknown[] = [];
  const logic = new GetContentEntitiesLogic({
    storage: {
      pageInteractions: {
        getContentEntitiesByIds: read("library", world.library),
        getDirectContentEntitiesByIds: read("direct"),
        getReferencedContentForUserLibraryEntry: async () => ({
          contentEntities: world.referenced ?? [],
        }),
      },
      contentBodies: {
        hydrateManyBodies: (targets: object[], options: unknown) =>
          Effect.sync(() => {
            bodies.push(options);
            return targets;
          }),
      },
      sharing: {
        getPublicAnnotationById: () => Effect.succeed(world.publicNote ?? null),
        getSharedResourceById: () =>
          Effect.succeed({
            id: "share",
            resource_type: world.resourceType ?? "library_entry",
            resource_id: "page",
            owner_user_id: "owner",
            access_mode: world.accessMode ?? "private",
          }),
        getActiveGrant: (params: { granteeUserId: string }) =>
          Effect.succeed(
            world.granted && params.granteeUserId === "reader" ? {} : null,
          ),
        getShareableContentEntityById: () =>
          Effect.succeed({
            id: "page",
            content_type: "web",
          }),
      },
    },
    sharingAccessWorkflow: {
      isContentIdWithinSharedLibraryEntryReadScope: () =>
        Effect.succeed(world.inScope ?? false),
      resolvePublicSharedAccessContextEffect: () =>
        Effect.succeed({
          resourceType: world.tokenResourceType ?? "library_entry",
          sharedResourceId: "share",
          rootContentEntityId: "page",
          contentType: "web",
          ownerUserId: "owner",
        }),
    },
    services: {},
  } as never);
  return {
    reads,
    bodies,
    get: (input: object, userId: string | null = "reader") =>
      Effect.runPromise(logic.execute({ input: input as never, userId })),
  };
}
const ids = (entities: { id: string }[]) => entities.map(({ id }) => id);

describe("the content of the user", () => {
  test("comes from the library, without a user there is none", async () => {
    const world = setUp({ library: ["a"] });

    expect(ids(await world.get({ contentIds: ["a", "b"] }))).toEqual(["a"]);
    expect(world.reads).toEqual([
      ["library", ["a", "b"], { user_id: "reader", includeHtml: undefined }],
    ]);
    await expect(world.get({ contentIds: ["a"] }, null)).resolves.toEqual([]);
  });

  test("includes content outside the library for a transcript read, in the asked order", async () => {
    const world = setUp({ library: ["b"] });

    const result = await world.get({
      contentIds: ["a", "b"],
      includeTranscript: true,
    });

    expect(ids(result)).toEqual(["a", "b"]);
    expect(world.reads[1]!.slice(0, 2)).toEqual(["direct", ["a"]]);
    expect(world.bodies).toEqual([{ html: false, transcripts: true }]);
  });
});

describe("the content of a shared page", () => {
  const input = { sharedResourceId: "share", contentIds: ["page"] };

  test.each([
    ["the owner", {}, "owner"],
    ["a user with a grant", { granted: true }, "reader"],
    ["a visitor of a public link", { accessMode: "public_link" }, null],
  ])("is open to %s", async (_who, options, userId) => {
    const world = setUp(options);

    expect(ids(await world.get(input, userId))).toEqual(["page"]);
    expect(world.reads[0]![2]).toMatchObject({ user_id: "owner" });
  });

  test("is closed to another user, and for another resource type", async () => {
    await expect(setUp().get(input)).rejects.toThrow(
      "Shared library entry not found",
    );
    await expect(
      setUp({ resourceType: "view" }).get(input, "owner"),
    ).rejects.toThrow("Shared library entry not found");
  });

  test("covers only content inside the shared scope, one item at a time", async () => {
    const note = { ...input, contentIds: ["note"] };

    await expect(setUp().get(note, "owner")).rejects.toThrow(OUTSIDE);
    expect(ids(await setUp({ inScope: true }).get(note, "owner"))).toEqual([
      "note",
    ]);
    await expect(
      setUp({ inScope: true }).get(
        { ...input, contentIds: ["page", "note"] },
        "owner",
      ),
    ).rejects.toThrow(OUTSIDE);
  });

  test("returns the HTML only when the caller asks for it", async () => {
    const [plain] = await setUp().get(input, "owner");
    const [withHtml] = await setUp().get(
      { ...input, includeHtml: true },
      "owner",
    );

    expect(plain).not.toHaveProperty("html");
    expect(withHtml).toHaveProperty("html", "<p>page</p>");
  });
});

describe("the content of a public token", () => {
  const input = { publicToken: "token", contentIds: ["page"] };

  test("is the shared page and the content inside its scope", async () => {
    const note = { ...input, contentIds: ["note"] };

    expect(ids(await setUp().get(input, null))).toEqual(["page"]);
    await expect(setUp().get(note, null)).rejects.toThrow(OUTSIDE);
    expect(ids(await setUp({ inScope: true }).get(note, null))).toEqual([
      "note",
    ]);
  });

  test("is not available through another token or shared page", async () => {
    await expect(
      setUp({ tokenResourceType: "view" }).get(input, null),
    ).rejects.toThrow("Public token is not valid for content entity access");
    await expect(
      setUp().get({ ...input, sharedResourceId: "other" }, null),
    ).rejects.toThrow(OUTSIDE);
    await expect(
      setUp().get({ ...input, contentIds: ["page", "note"] }, null),
    ).rejects.toThrow(OUTSIDE);
  });
});

describe("the content of a public note", () => {
  const input = { publicNoteId: "note", contentIds: ["page"] };
  const publicNote = { id: "note", owner_user_id: "owner" };
  const CLOSED = "Requested content is outside the public note scope";

  test("is the note and the content that it refers to", async () => {
    const world = setUp({ publicNote, referenced: [entity("page")] });

    const [page] = await world.get(input, null);
    expect(page).toMatchObject({ id: "page" });
    expect(page).not.toHaveProperty("html");
    expect(
      ids(await world.get({ ...input, contentIds: ["note"] }, null)),
    ).toEqual(["note"]);
    expect(world.reads[0]![2]).toMatchObject({ user_id: "owner" });
  });

  test("excludes private notes, other content and more than one item", async () => {
    await expect(setUp().get(input, null)).resolves.toEqual([]);
    await expect(setUp({ publicNote }).get(input, null)).rejects.toThrow(
      CLOSED,
    );
    await expect(
      setUp({
        publicNote,
        referenced: [entity("page", { type: "annotation", private: true })],
      }).get(input, null),
    ).rejects.toThrow(CLOSED);
    await expect(
      setUp({ publicNote, referenced: [entity("page")] }).get(
        { ...input, contentIds: ["note", "page"] },
        null,
      ),
    ).rejects.toThrow(CLOSED);
  });
});
