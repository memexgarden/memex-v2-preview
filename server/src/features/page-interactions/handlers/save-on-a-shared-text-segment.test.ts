/**
 * Backend entries: `execute-action` and `save-content-entity`. Accounts share
 * the text segments of one address, and each can have a private copy of the
 * page. A note on such a segment links only to pages that its user can open.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  mapSharedSegmentContentIdDeterministic,
  type DeterministicSharedSegmentSelector,
} from "../utils/save-content-entity-shared";
import { toSharedSegmentIdInput } from "../utils/to-shared-segment-id-input";
import {
  acceptSaves,
  addItem,
  createAccount,
  grant,
  highlight,
  link,
  linksOf,
  note,
  query,
  readAll,
  REFUSAL,
  sharePage,
  startBackend,
  stopBackend,
  type Account,
} from "./test-save-targets";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => startBackend(), 180_000);
afterAll(stopBackend);

const PRIVATE_PAGE = { title: "A copy", public_web_scope: "user-scoped-web" };

/** A stored segment that has no owner and belongs to each of the pages. */
async function addSegment(pageIds: string[]) {
  const segment = {
    type: "selector" as const,
    selector_type: "text_chunk" as const,
    external_id: `example.com/${randomUUID()}`,
    position: 0,
    quote: "Same words",
  };
  const id = await mapSharedSegmentContentIdDeterministic(
    toSharedSegmentIdInput(segment as DeterministicSharedSegmentSelector),
  );
  await query(
    `insert into public.content_entities (id, type, external_id, metadata)
     values ($1, 'selector', $2, $3)`,
    [id, segment.external_id, JSON.stringify(segment)],
  );
  for (const pageId of pageIds) await link(id, pageId, "chunks");
  return { id, segment };
}

const addToLibrary = (account: Account, contentId: string) =>
  query(
    `insert into public.user_content_entities (user_id, content_id, content_type)
     values ($1, $2, 'selector')`,
    [account.id, contentId],
  );

const createNote = async (account: Account, contentId: string) => {
  const created = await account.act("notes.create", {
    contentId,
    textRange: { quote: "Same words" },
    text: "A thought",
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return (created.body.output as { entity: { id: string } }).entity.id;
};

it("links a note on a shared segment to the own copy of the page only", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const ownId = await addItem(user, "web", PRIVATE_PAGE);
  const foreignId = await addItem(owner, "web", PRIVATE_PAGE);
  const { id: segmentId } = await addSegment([foreignId, ownId]);
  const brought = await addSegment([foreignId]);
  const clientReferenceId = randomUUID();
  const contained = note(segmentId).data;
  const saves = {
    "a note": note(segmentId),
    "a related item": note(ownId, { relatedContentIds: [segmentId] }),
    "a segment that the save brings": note(clientReferenceId, {
      unsavedReferences: [
        { clientReferenceId, entity: { ...brought.segment, target_id: ownId } },
      ],
    }),
    "a note in a note": note(ownId, {
      unsavedReferences: [{ clientReferenceId, entity: contained }],
    }),
  };
  const highlightSave = {
    data: highlight(segmentId, { selector_type: "text_selector" }),
  };

  const noteIds: string[] = [];
  await acceptSaves(async () => {
    noteIds.push(await createNote(user, segmentId));
    for (const [name, save] of Object.entries(saves)) {
      const saved = await user.call("save-content-entity", save);
      expect(saved.status, `${name}: ${JSON.stringify(saved.body)}`).toBe(200);
      noteIds.push(save.data.id);
    }
    noteIds.push(contained.id);
    const batch = note(segmentId);
    const saved = await user.call("save-content-entity", { items: [batch] });
    expect(saved.body).toMatchObject({ results: [{ ok: true }] });
    noteIds.push(batch.data.id);
    const drawn = await user.call("save-content-entity", highlightSave);
    expect(drawn.status, JSON.stringify(drawn.body)).toBe(200);
  });

  for (const id of noteIds) {
    const links = await linksOf(id);
    expect(links).toContain(ownId);
    expect(links).not.toContain(foreignId);
  }
  expect(await linksOf(highlightSave.data.id)).not.toContain(foreignId);

  // The other account does not get the note, and this one not the other page.
  const list = (account: Account, contentId: string) =>
    account.act("notes.list_for_content", { contentId });
  const own = await list(user, ownId);
  expect(JSON.stringify(own.body)).toContain(noteIds[0]);
  expect(JSON.stringify(own.body)).not.toContain(foreignId);
  for (const account of [user, owner]) {
    expect(await list(account, foreignId)).toMatchObject({
      status: 200,
      body: { output: { annotations: [] } },
    });
  }
});

it("refuses a note on a segment of a page that the user cannot open, and stores nothing", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const ownId = await addItem(user, "web", PRIVATE_PAGE);
  const foreignId = await addItem(owner, "web", PRIVATE_PAGE);
  const { id: segmentId } = await addSegment([foreignId]);
  await addToLibrary(user, segmentId);
  const before = await readAll();

  const created = await user.act("notes.create", {
    contentId: segmentId,
    textRange: { quote: "Same words" },
    text: "A thought",
  });
  expect(created).toEqual(REFUSAL);
  for (const save of [
    note(segmentId),
    note(ownId, {
      unsavedReferences: [
        { clientReferenceId: randomUUID(), entity: note(segmentId).data },
      ],
    }),
  ]) {
    expect(await user.call("save-content-entity", save)).toEqual(REFUSAL);
  }
  expect(await readAll()).toEqual(before);
});

it("saves a note on a segment of an own, a public and a shared page", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const sharedId = await addItem(owner, "pdf", { title: "Shared" });
  await grant(await sharePage(owner, sharedId), user, "writer");
  const pages = {
    own: await addItem(user, "pdf", { title: "Own" }),
    public: await addItem(null, "web", { title: "Public" }),
    shared: sharedId,
  };
  await acceptSaves(async () => {
    for (const [name, pageId] of Object.entries(pages)) {
      const { id } = await addSegment([pageId]);
      await addToLibrary(user, id);
      expect(await linksOf(await createNote(user, id)), name).toContain(pageId);
    }
  });
});
