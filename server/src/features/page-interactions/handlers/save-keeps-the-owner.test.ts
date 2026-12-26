/**
 * Backend entry: `save-content-entity` with an ID that belongs to an item of
 * another account. The server refuses the save and the stored item stays the
 * same. The notes quote a real paper. The recording names its source file.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
import { mapSharedSegmentContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { createTestBackend, type TestUser } from "../../core/tests/api";

const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const abstract: string = expected.contentEntities[0].metadata.abstract;
const [ownerText, otherText] = abstract.split(/(?<=\.) /);
const PAPER_URL = "https://arxiv.org/abs/2406.00693v2";

const REFUSAL = {
  error: "This item cannot be saved to your account.",
  message: "This item cannot be saved to your account.",
  errorCode: "SAVE_CONTENT_NOT_ALLOWED",
};

async function startTwoAccounts() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const [owner, other] = await Promise.all([
    backend.createUser(),
    backend.createUser(),
  ]);
  const save = (as: TestUser, body: object) =>
    backend.callFunction<{ entity: { id: string } }>("save-content-entity", {
      as,
      body,
    });
  const query = async (sql: string, id: string) =>
    (await backend.db.query(sql, [id])).rows;
  /** Every row that belongs to the item, without its background processing. */
  const stored = async (id: string) => ({
    entity: await query(
      `select type, user_id, external_id, metadata->>'text' as text,
              metadata->>'quote' as quote, metadata->'private' as private
         from public.content_entities where id = $1`,
      id,
    ),
    library: await query(
      `select id, user_id from public.user_content_entities
        where content_id = $1 or id = $1 order by id`,
      id,
    ),
    relationships: await query(
      `select source_id, target_id, relationship_type
         from public.content_entities_relationships
        where source_id = $1 or target_id = $1 order by source_id, target_id`,
      id,
    ),
    tags: await query(
      `select tag_id, user_id from public.user_content_entity_tags
        where content_entity_id = $1 order by tag_id`,
      id,
    ),
  });
  return { backend, owner, other, save, stored };
}

const note = (id: string, text: string, fields: object = {}) => ({
  data: {
    id,
    type: "annotation",
    text,
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
    tag_ids: [],
    ...fields,
  },
  skipEnrichmentScheduling: true,
});

/** A highlight of an area, which belongs to one account. */
const areaSelector = (id: string, fields: object = {}) => ({
  id,
  type: "selector",
  selector_type: "drawing",
  external_id: PAPER_URL,
  quote: ownerText,
  ...fields,
});

it("refuses a note with the ID of a note of another account", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  const referenceId = randomUUID();
  const first = await save(owner, note(id, ownerText, { private: true }));
  expect(first.status).toBe(200);
  const before = await stored(id);
  expect(before.entity).toEqual([
    expect.objectContaining({
      user_id: owner.id,
      text: ownerText,
      private: true,
    }),
  ]);
  expect(before.relationships).not.toEqual([]);

  const refused = await save(other, {
    ...note(id, otherText, { private: false }),
    unsavedReferences: [
      { clientReferenceId: referenceId, entity: areaSelector(referenceId) },
    ],
    relatedContentIds: [referenceId],
  });

  expect(refused.status).toBe(403);
  expect(refused.body).toEqual(REFUSAL);
  expect(await stored(id)).toEqual(before);
  // The refusal comes before the save of the reference.
  expect((await stored(referenceId)).entity).toEqual([]);
});

it("saves an own note again", async () => {
  const { owner, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  expect((await save(owner, note(id, ownerText))).status).toBe(200);
  expect((await save(owner, note(id, otherText))).status).toBe(200);
  const { entity, library } = await stored(id);
  expect(entity).toEqual([
    expect.objectContaining({ user_id: owner.id, text: otherText }),
  ]);
  expect(library).toEqual([{ id, user_id: owner.id }]);
});

it("keeps the text of a new note when its links cannot be saved, and the next save completes it", async () => {
  const { owner, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  const missingTagId = randomUUID();
  const failed = await save(
    owner,
    note(id, ownerText, { private: true, tag_ids: [missingTagId] }),
  );
  expect(failed.status).toBe(500);
  expect(await stored(id)).toMatchObject({
    entity: [{ user_id: owner.id, text: ownerText, private: true }],
    library: [],
  });

  expect(
    (await save(owner, note(id, ownerText, { private: true }))).status,
  ).toBe(200);
  expect(await stored(id)).toMatchObject({
    entity: [{ user_id: owner.id, text: ownerText, private: true }],
    library: [{ id, user_id: owner.id }],
  });
});

it("gives a new note to one of two accounts that save it at the same time", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const ids = Array.from({ length: 8 }, () => randomUUID());
  await Promise.all(
    ids.map(async (id) => {
      const [ownerSave, otherSave] = await Promise.all([
        save(owner, note(id, ownerText)),
        save(other, note(id, otherText)),
      ]);
      expect([ownerSave.status, otherSave.status].sort()).toEqual([200, 403]);
      const isOwnerFirst = ownerSave.status === 200;
      const winner = isOwnerFirst ? owner : other;
      const { entity, library } = await stored(id);
      expect(entity).toEqual([
        expect.objectContaining({
          user_id: winner.id,
          text: isOwnerFirst ? ownerText : otherText,
        }),
      ]);
      expect(library).toEqual([{ id, user_id: winner.id }]);
    }),
  );
});

it("gives a new highlight to one of two accounts that save it at the same time", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const ids = Array.from({ length: 8 }, () => randomUUID());
  await Promise.all(
    ids.map(async (id) => {
      const [ownerSave, otherSave] = await Promise.all([
        save(owner, { data: areaSelector(id) }),
        save(other, { data: areaSelector(id, { quote: otherText }) }),
      ]);
      expect([ownerSave.status, otherSave.status].sort()).toEqual([200, 403]);
      const isOwnerFirst = ownerSave.status === 200;
      expect((await stored(id)).entity).toEqual([
        expect.objectContaining({
          user_id: (isOwnerFirst ? owner : other).id,
          quote: isOwnerFirst ? ownerText : otherText,
        }),
      ]);
    }),
  );
});

it("keeps the picture of an account when another account saves one with its ID", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  const picture = (name: string) => ({
    data: { id, type: "image", external_id: `${PAPER_URL}/${id}/${name}` },
    skipEnrichmentScheduling: true,
  });
  expect((await save(owner, picture("figure-1.png"))).status).toBe(200);
  const before = await stored(id);

  const refused = await save(other, picture("figure-2.png"));

  expect(refused.status).toBe(403);
  expect(refused.body).toEqual(REFUSAL);
  expect(await stored(id)).toEqual(before);
});

it("saves an own picture again when a page has the same address", async () => {
  const { backend, owner, other, save, stored } = await startTwoAccounts();
  const address = `${PAPER_URL}/${randomUUID()}/figure-1.png`;
  const picture = (id: string, fields: object = {}) => ({
    data: { id, type: "image", external_id: address, ...fields },
    skipEnrichmentScheduling: true,
  });
  const ownId = randomUUID();
  const sharedCopyId = randomUUID();
  expect((await save(other, picture(ownId))).status).toBe(200);
  expect((await save(owner, picture(sharedCopyId))).status).toBe(200);
  await backend.db.query(
    `insert into public.content_entities (type, user_id, external_id, metadata)
     values ('web', $1, $2, '{}')`,
    [other.id, address],
  );
  const before = await stored(sharedCopyId);

  const saved = await save(other, picture(sharedCopyId));

  expect(saved.status).toBe(200);
  expect(saved.body.entity.id).toBe(ownId);
  expect(await stored(sharedCopyId)).toEqual(before);
});

it("refuses the picture of another account with its ID and address", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  const picture = {
    data: { id, type: "image", external_id: `${PAPER_URL}/${id}/figure-1.png` },
    skipEnrichmentScheduling: true,
  };
  expect((await save(owner, picture)).status).toBe(200);
  const before = await stored(id);

  const refused = await save(other, picture);

  expect(refused.status).toBe(403);
  expect(refused.body).toEqual(REFUSAL);
  expect(await stored(id)).toEqual(before);
});

it("saves a highlight that one account sends two times at the same time", async () => {
  const { owner, save, stored } = await startTwoAccounts();
  const ids = Array.from({ length: 8 }, () => randomUUID());
  await Promise.all(
    ids.map(async (id) => {
      const saves = await Promise.all([
        save(owner, { data: areaSelector(id) }),
        save(owner, { data: areaSelector(id) }),
      ]);
      expect(saves.map(({ status }) => status)).toEqual([200, 200]);
      const { entity, library } = await stored(id);
      expect(entity).toEqual([
        expect.objectContaining({ user_id: owner.id, quote: ownerText }),
      ]);
      expect(library).toHaveLength(1);
    }),
  );
});

it("lets two accounts save the same shared text highlight at the same time", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  const highlight = areaSelector(id, { selector_type: "text_selector" });
  const saves = await Promise.all([
    save(owner, { data: highlight }),
    save(other, { data: highlight }),
  ]);
  expect(saves.map(({ status }) => status)).toEqual([200, 200]);
  const { entity, library } = await stored(id);
  expect(entity).toEqual([
    expect.objectContaining({ user_id: null, quote: ownerText }),
  ]);
  expect(library).toHaveLength(2);
});

it("refuses a note of another account as the source of a relationship", async () => {
  const { backend, owner, other, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  expect((await save(owner, note(id, ownerText))).status).toBe(200);
  // A public note can be in the library of another account.
  const added = await backend.callFunction("save-user-library-entry", {
    as: other,
    body: { contentEntityId: id },
  });
  expect(added.status).toBe(200);
  const before = await stored(id);

  const sources = [
    { sourceContentId: id },
    {
      unsavedReferences: [
        { clientReferenceId: id, relationship_type: "reference" },
      ],
    },
  ];
  for (const source of sources) {
    const highlightId = randomUUID();
    const refused = await save(other, {
      data: areaSelector(highlightId),
      ...source,
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual(REFUSAL);
    expect((await stored(highlightId)).entity).toEqual([]);
  }
  expect(await stored(id)).toEqual(before);
});

it("refuses a note with the ID of a library entry for a note of another account", async () => {
  const { backend, owner, other, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  expect((await save(owner, note(id, ownerText))).status).toBe(200);
  const added = await backend.callFunction<{ libraryId: string }>(
    "save-user-library-entry",
    { as: other, body: { contentEntityId: id } },
  );
  expect(added.status).toBe(200);
  const before = await stored(id);
  const { libraryId } = added.body;
  expect(libraryId).not.toBe(id);

  for (const account of [other, owner]) {
    const refused = await save(account, note(libraryId, otherText));
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual(REFUSAL);
  }
  expect(await stored(id)).toEqual(before);
});

it("keeps a note without an owner savable for each account", async () => {
  const { backend, owner, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, metadata)
     values ($1, 'annotation', '{}')`,
    [id],
  );
  expect((await save(owner, note(id, ownerText))).status).toBe(200);
  expect(await stored(id)).toMatchObject({
    entity: [{ user_id: null, text: ownerText }],
    library: [{ id, user_id: owner.id }],
  });
});

it("refuses a note with the ID of a page without an owner", async () => {
  const { backend, owner, save, stored } = await startTwoAccounts();
  const id = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, metadata)
     values ($1, 'web', $2, '{}')`,
    [id, `${PAPER_URL}#${id}`],
  );
  const before = await stored(id);
  const refused = await save(owner, note(id, ownerText));
  expect(refused.status).toBe(403);
  expect(refused.body).toEqual(REFUSAL);
  expect(await stored(id)).toEqual(before);
});

it("stores no new picture when the save also names a highlight of another account", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const highlightId = randomUUID();
  expect((await save(owner, { data: areaSelector(highlightId) })).status).toBe(
    200,
  );
  const before = await stored(highlightId);

  for (const content of [
    note(randomUUID(), otherText),
    { data: areaSelector(randomUUID()) },
  ]) {
    const pictureId = randomUUID();
    const refused = await save(other, {
      ...content,
      unsavedReferences: [
        {
          clientReferenceId: pictureId,
          entity: {
            id: pictureId,
            type: "image",
            external_id: `${PAPER_URL}/${pictureId}.png`,
          },
        },
        {
          clientReferenceId: highlightId,
          entity: areaSelector(highlightId, { quote: otherText }),
        },
      ],
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual(REFUSAL);
    expect((await stored(pictureId)).entity).toEqual([]);
    expect((await stored(content.data.id)).entity).toEqual([]);
  }
  expect(await stored(highlightId)).toEqual(before);
});

it("lets two accounts save the same segment of a page and link from it", async () => {
  const { owner, other, save, stored } = await startTwoAccounts();
  const externalId = `${PAPER_URL}#${randomUUID()}`;
  const id = await mapSharedSegmentContentIdDeterministic({
    externalId,
    fieldKey: "pageChunk",
    index: 3,
    text: ownerText,
  });
  const segment = {
    id,
    type: "selector",
    selector_type: "text_chunk",
    external_id: externalId,
    position: 3,
    quote: ownerText,
  };
  expect((await save(owner, { data: segment })).status).toBe(200);
  expect((await save(other, { data: segment })).status).toBe(200);
  const highlightId = randomUUID();
  const linked = await save(other, {
    data: areaSelector(highlightId),
    unsavedReferences: [
      {
        clientReferenceId: id,
        entity: segment,
        relationship_type: "reference",
      },
    ],
  });
  expect(linked.status).toBe(200);
  const { entity, library, relationships } = await stored(id);
  expect(entity).toEqual([
    expect.objectContaining({ user_id: owner.id, quote: ownerText }),
  ]);
  expect(library.map(({ user_id }) => user_id).sort()).toEqual(
    [owner.id, other.id].sort(),
  );
  expect(relationships).toContainEqual({
    source_id: id,
    target_id: highlightId,
    relationship_type: "reference",
  });
});

it("lets a contributor add a note and a highlight to a page that another account shares", async () => {
  const { backend, owner, other, save, stored } = await startTwoAccounts();
  const pageId = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, external_id, metadata)
     values ($1, 'web', $2, $3, '{}')`,
    [pageId, owner.id, `${PAPER_URL}#${pageId}`],
  );
  for (const as of [owner, other]) {
    const added = await backend.callFunction("save-user-library-entry", {
      as,
      body: { contentEntityId: pageId },
    });
    expect(added.status).toBe(200);
  }
  const link = await backend.callFunction<{ sharedResourceId: string }>(
    "ensure-shared-library-entry-link",
    {
      as: owner,
      body: { contentId: pageId, accessMode: "public_link_contribute" },
    },
  );
  expect(link.status).toBe(200);
  const page = await stored(pageId);

  const noteId = randomUUID();
  const highlightId = randomUUID();
  const savedNote = await save(other, {
    ...note(noteId, otherText),
    sourceContentId: pageId,
    relatedContentIds: [pageId],
    sharedResourceId: link.body.sharedResourceId,
  });
  const savedHighlight = await save(other, {
    data: areaSelector(highlightId, { target_id: pageId }),
    sourceContentId: pageId,
  });
  expect(savedNote.status).toBe(200);
  expect(savedHighlight.status).toBe(200);

  for (const id of [noteId, highlightId]) {
    expect((await stored(id)).entity).toEqual([
      expect.objectContaining({ user_id: other.id }),
    ]);
  }
  const after = await stored(pageId);
  expect(after.entity).toEqual(page.entity);
  expect(after.library).toEqual(page.library);
  expect(after.relationships).toEqual(
    expect.arrayContaining([
      {
        source_id: noteId,
        target_id: pageId,
        relationship_type: "reference",
      },
      {
        source_id: highlightId,
        target_id: pageId,
        relationship_type: "selector",
      },
    ]),
  );
});
