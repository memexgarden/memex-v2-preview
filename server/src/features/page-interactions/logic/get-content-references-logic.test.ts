import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { GetContentReferencesLogic } from "./get-content-references-logic";

type Row = {
  id: string;
  type: string;
  user_id: string | null;
  external_id: string | null;
};
type Note = {
  id: string;
  user_id: string;
  private?: boolean;
  tag_ids?: string[];
};

const OWNER = "owner";
const WRITER = "writer";
const READER = "reader";
const PAGE = "page";
const NOTE = "note";
const OUTSIDE = "Requested content is outside the shared scope";
const row = (id: string, type: string, user_id: string | null): Row => ({
  id,
  type,
  user_id,
  external_id: null,
});
const annotation = (note: Note) => ({ type: "annotation", ...note });

function createBackend(world: {
  rows?: Row[];
  /** The content that each content item refers to. */
  targets?: Record<string, string[]>;
  privateIds?: string[];
  /** The notes of each "user:content" pair. */
  notes?: Record<string, object>;
  referenced?: object;
  relationships?: Record<string, object>;
  accessMode?: string;
  readerRole?: string;
}) {
  const resource = {
    id: "share",
    resource_type: "library_entry",
    resource_id: PAGE,
    owner_user_id: OWNER,
    access_mode: world.accessMode ?? "private",
    created_at: "2026-01-01",
  };
  const grants = [{ grantee_user_id: WRITER, role: "writer" }];
  const readerGrant = world.readerRole
    ? {
        grantee_user_id: READER,
        role: world.readerRole,
        created_at: "2026-02-02",
      }
    : null;
  const asked: string[] = [];
  const reads = new GetContentReferencesLogic({
    storage: {
      pageInteractions: {
        listContentEntityLookupRows: (ids: string[]) =>
          Effect.succeed(
            (world.rows ?? []).filter(({ id }) => ids.includes(id)),
          ),
        getReferencesForUserLibraryEntry: async (user: string, id: string) => {
          asked.push(`${user}:${id}`);
          return (
            world.notes?.[`${user}:${id}`] ?? {
              contentEntities: [],
              tagEntities: [],
            }
          );
        },
        getReferencedContentForUserLibraryEntry: async () => world.referenced,
        getAnnotationRelationshipsForContentIds: async () =>
          world.relationships ?? {},
      },
      sharing: {
        getSharedResourceById: (id: string) =>
          Effect.succeed(id === resource.id ? resource : null),
        getActiveGrant: () => Effect.succeed(readerGrant),
        listActiveWriterGrantsForResource: () => Effect.succeed(grants),
        listActiveGrantsForResource: () =>
          Effect.succeed(readerGrant ? [...grants, readerGrant] : grants),
        getContentEntityReferenceContentIds: (input: {
          contentEntityId: string;
        }) => Effect.succeed(world.targets?.[input.contentEntityId] ?? []),
        listPrivateAnnotationIds: (ids: string[]) =>
          Effect.succeed(ids.filter((id) => world.privateIds?.includes(id))),
        getPublicAnnotationById: (id: string) =>
          Effect.succeed(
            id === NOTE ? { id: NOTE, owner_user_id: OWNER } : null,
          ),
      },
      user: {
        getPublicUserProfilesByIds: (ids: string[]) =>
          Effect.succeed(
            ids.map((userId) => ({ userId, name: `Name of ${userId}` })),
          ),
      },
    },
    services: { crypto: {} },
    sharingAccessWorkflow: {
      resolvePublicSharedAccessContextEffect: () =>
        Effect.succeed({
          resourceType: "library_entry",
          sharedResourceId: resource.id,
          ownerUserId: OWNER,
          rootContentEntityId: PAGE,
        }),
    },
  } as never);
  type Request = Parameters<typeof reads.getReferences>[0];
  const logic = {
    getReferences: (request: Request) =>
      Effect.runPromise(reads.getReferences(request)),
    getReferencedContent: (request: Request) =>
      Effect.runPromise(reads.getReferencedContent(request)),
  };
  return { logic, asked };
}

const ids = (references: ContentReferences) =>
  references.contentEntities.map(({ id }) => id);

describe("the notes of a content item", () => {
  test("come from the library of the user without a share", async () => {
    const { logic, asked } = createBackend({
      notes: {
        [`${READER}:${PAGE}`]: {
          contentEntities: [
            annotation({ id: NOTE, user_id: READER, private: true }),
          ],
          tagEntities: [],
        },
      },
    });

    const references = await logic.getReferences({
      input: { contentId: PAGE },
      userId: READER,
    });

    expect(ids(references)).toEqual([NOTE]);
    expect(references).not.toHaveProperty("userProfiles");
    expect(asked).toEqual([`${READER}:${PAGE}`]);
    await expect(
      logic.getReferences({ input: { contentId: PAGE }, userId: null }),
    ).rejects.toThrow("User ID is required");
  });

  test("of a share join all writers and hide the private notes of others", async () => {
    const tag = (id: string) => ({ id, type: "tag" });
    const { logic, asked } = createBackend({
      rows: [row(PAGE, "youtube", null)],
      readerRole: "viewer",
      notes: {
        [`${OWNER}:${PAGE}`]: {
          contentEntities: [
            annotation({
              id: "secret",
              user_id: OWNER,
              private: true,
              tag_ids: ["secret-tag"],
            }),
            annotation({ id: "open", user_id: OWNER, tag_ids: ["open-tag"] }),
            { id: "secret-quote", type: "selector" },
            { id: "both-quote", type: "selector" },
          ],
          tagEntities: [tag("secret-tag"), tag("open-tag")],
          rootReferenceIds: ["secret", "open"],
          relationshipCountsByContentEntityId: { secret: 1, open: 2 },
          referencesByContentEntityId: {
            secret: {
              contentEntityIds: ["secret-quote", "both-quote"],
              tagIds: ["secret-tag"],
            },
            open: { contentEntityIds: ["both-quote"], tagIds: ["open-tag"] },
          },
        },
        [`${WRITER}:${PAGE}`]: {
          contentEntities: [annotation({ id: "reply", user_id: WRITER })],
          tagEntities: [],
          rootReferenceIds: ["reply"],
        },
      },
    });

    const references = await logic.getReferences({
      input: { contentId: PAGE, sharedResourceId: "share" },
      userId: READER,
    });

    expect(asked).toEqual([`${OWNER}:${PAGE}`, `${WRITER}:${PAGE}`]);
    expect(ids(references)).toEqual(["open", "both-quote", "reply"]);
    expect(references.tagEntities.map(({ id }) => id)).toEqual(["open-tag"]);
    expect(references.rootReferenceIds).toEqual(["open", "reply"]);
    expect(references.relationshipCountsByContentEntityId).toEqual({ open: 2 });
    expect(references.referencesByContentEntityId).toEqual({
      open: { contentEntityIds: ["both-quote"], tagIds: ["open-tag"] },
    });
    expect(references.userProfiles?.map(({ userId }) => userId)).toEqual([
      OWNER,
      WRITER,
    ]);
    expect(references.sharedNoteSources).toMatchObject([
      {
        sharedResourceId: "share",
        currentUserRole: "viewer",
        currentUserGrantCreatedAt: "2026-02-02",
        participants: [
          { userId: OWNER, role: "owner", name: "Name of owner" },
          { userId: READER, role: "viewer" },
          { userId: WRITER, role: "writer" },
        ],
      },
    ]);
  });

  test("of a shared web page also come from the own page copy of each writer", async () => {
    const { logic, asked } = createBackend({
      rows: [
        { id: PAGE, type: "web", user_id: OWNER, external_id: "example.com" },
      ],
    });

    await logic.getReferences({
      input: { contentId: PAGE, publicToken: "token" },
      userId: READER,
    });

    expect(asked).toHaveLength(4);
    expect(asked[0]).toBe(`${OWNER}:${PAGE}`);
    expect(asked.map((entry) => entry.split(":")[0])).toEqual([
      OWNER,
      OWNER,
      WRITER,
      READER,
    ]);
  });

  test("need a grant or a public share", async () => {
    const input = { contentId: PAGE, sharedResourceId: "share" };
    const rows = [row(PAGE, "youtube", null)];

    await expect(
      createBackend({ rows }).logic.getReferences({ input, userId: READER }),
    ).rejects.toThrow("Shared note source not found");
    await expect(
      createBackend({ rows, accessMode: "public_link" }).logic.getReferences({
        input,
        userId: null,
      }),
    ).resolves.toMatchObject({ contentEntities: [] });
    await expect(
      createBackend({ rows }).logic.getReferences({
        input: { ...input, sharedResourceId: "other", publicToken: "token" },
        userId: READER,
      }),
    ).rejects.toThrow(OUTSIDE);
  });

  test("return the relationships of one note", async () => {
    const { logic } = createBackend({
      relationships: {
        [NOTE]: {
          contentEntities: [annotation({ id: "reply", user_id: WRITER })],
          tagEntities: [],
        },
      },
    });
    const read = (contentId: string) =>
      logic.getReferences({
        input: { contentId, mode: "annotation-relationships" },
        userId: READER,
      });

    expect(ids(await read(NOTE))).toEqual(["reply"]);
    expect((await read("alone")).referencesByContentEntityId).toEqual({
      alone: { contentEntityIds: [], tagIds: [] },
    });
  });
});

describe("the content that a shared item refers to", () => {
  const read = (
    contentId: string,
    world: Parameters<typeof createBackend>[0],
    userId = READER,
  ) =>
    createBackend({
      referenced: { contentEntities: [], tagEntities: [] },
      ...world,
    }).logic.getReferencedContent({
      input: { contentId, publicToken: "token" },
      userId,
    });

  test("allows a note that a writer attached to the page, also through a reply", async () => {
    const rows = [
      row(PAGE, "youtube", null),
      row(NOTE, "annotation", WRITER),
      row("reply", "annotation", WRITER),
    ];
    const targets = { [NOTE]: [PAGE], reply: [NOTE] };

    await expect(read("reply", { rows, targets })).resolves.toBeDefined();
    await expect(
      read("reply", { rows, targets: { reply: [NOTE] } }),
    ).rejects.toThrow(OUTSIDE);
  });

  test("rejects a private note of another user and a note of a stranger", async () => {
    const targets = { [NOTE]: [PAGE] };
    const withNoteOf = (userId: string) => [
      row(PAGE, "youtube", null),
      row(NOTE, "annotation", userId),
    ];

    await expect(
      read(NOTE, { rows: withNoteOf(WRITER), targets, privateIds: [NOTE] }),
    ).rejects.toThrow(OUTSIDE);
    await expect(
      read(NOTE, { rows: withNoteOf(READER), targets, privateIds: [NOTE] }),
    ).resolves.toBeDefined();
    await expect(
      read(NOTE, { rows: withNoteOf("stranger"), targets }),
    ).rejects.toThrow(OUTSIDE);
  });

  test("keeps only the content inside the share when it reads a note", async () => {
    const rows = [
      row(PAGE, "chatThread", OWNER),
      row(NOTE, "annotation", OWNER),
      row("shared-video", "youtube", null),
      row("other-video", "youtube", null),
    ];
    const references = await read(NOTE, {
      rows,
      targets: { [PAGE]: ["shared-video"], [NOTE]: [PAGE] },
      referenced: {
        contentEntities: [
          { id: "shared-video", type: "youtube", tag_ids: ["kept"] },
          { id: "other-video", type: "youtube", tag_ids: ["dropped"] },
        ],
        tagEntities: [{ id: "kept" }, { id: "dropped" }],
      },
    });

    expect(ids(references)).toEqual(["shared-video"]);
    expect(references.tagEntities).toEqual([{ id: "kept" }]);
  });

  test("allows the public content of a public note", async () => {
    const { logic } = createBackend({
      rows: [
        row(NOTE, "annotation", OWNER),
        row("video", "youtube", null),
        row("secret", "annotation", OWNER),
      ],
      targets: { secret: [NOTE] },
      privateIds: ["secret"],
      referenced: {
        contentEntities: [
          { id: "video", type: "youtube" },
          annotation({ id: "secret", user_id: OWNER, private: true }),
        ],
        tagEntities: [],
      },
    });
    const input = { publicNoteId: NOTE };

    const references = await logic.getReferencedContent({
      input: { ...input, contentId: "video" },
      userId: null,
    });

    expect(ids(references)).toEqual(["video"]);
    await expect(
      logic.getReferencedContent({
        input: { ...input, contentId: "secret" },
        userId: null,
      }),
    ).rejects.toThrow(OUTSIDE);
    await expect(
      logic.getReferencedContent({
        input: { publicNoteId: "gone", contentId: "video" },
        userId: null,
      }),
    ).rejects.toThrow("Public note not found");
  });
});
