/**
 * Backend entry: `save-content-entity`. The caller chooses the IDs of the new
 * items of a save, and a shared view can show an item that no other rule opens.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  acceptSaves,
  addItem,
  addTag,
  createAccount,
  grant,
  highlight,
  indexedText,
  link,
  linksOf,
  note,
  query,
  REFUSAL,
  startBackend,
  stopBackend,
  type Account,
} from "./test-save-targets";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => startBackend(), 180_000);
afterAll(stopBackend);

it("does not link to an item of another account that the save names as its own", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const ownId = await addItem(user, "pdf", { title: "Own" });
  const pdfId = await addItem(owner, "pdf", { title: "A contract" });
  const highlightId = await addItem(owner, "selector", highlight(pdfId));
  const noteId = await addItem(owner, "annotation", { text: "An idea" });
  await link(noteId, pdfId, "reference");
  const foreignIds = [pdfId, highlightId, noteId];

  // Each kind of new item that a save can bring, with an ID of the caller.
  const kinds: Record<string, (id: string) => object> = {
    channel: (id) => {
      const channel_path = `c/${randomUUID()}`;
      return {
        id,
        type: "rumbleChannel",
        title: "New",
        channel_path,
        external_id: channel_path,
      };
    },
    drawing: (id) => highlight(ownId, { id }),
    // The server computes one ID for all accounts.
    segment: () => {
      const segment = { selector_type: "text_chunk", position: 0 };
      return highlight(ownId, { ...segment, id: undefined });
    },
  };
  const naming = (id: string, unsavedReferences: object[]) =>
    note(id, { relatedContentIds: [id], unsavedReferences });
  const saves: Record<string, { data: { id: string } }> = {};
  for (const [kind, create] of Object.entries(kinds)) {
    const clientReferenceId = randomUUID();
    const byReference = [
      { clientReferenceId: pdfId, entity: create(randomUUID()) },
    ];
    const byData = [{ clientReferenceId, entity: create(pdfId) }];
    const byHighlight = [
      ...byReference,
      {
        clientReferenceId,
        entity: highlight(pdfId, { selector_type: "text_selector" }),
      },
    ];
    saves[`${kind}: ID of the reference`] = naming(pdfId, byReference);
    saves[`${kind}: spaces around it`] = naming(` ${pdfId} `, byReference);
    saves[`${kind}: ID in the data`] = naming(pdfId, byData);
    saves[`${kind}: target of a highlight`] = naming(
      clientReferenceId,
      byHighlight,
    );
  }
  saves["a highlight of another account"] = naming(highlightId, [
    {
      clientReferenceId: randomUUID(),
      entity: highlight(ownId, { id: highlightId }),
    },
  ]);
  const takenNote = note(pdfId);
  takenNote.data.id = noteId;
  saves["the note of another account"] = takenNote;

  // The save puts the ID of the new item in the place of the named ID.
  const replacesId = new Set([
    "channel: ID of the reference",
    "channel: ID in the data",
    "channel: target of a highlight",
    "segment: ID of the reference",
  ]);

  const readForeign = () =>
    query(
      `select to_jsonb(item) as item from public.content_entities item
        where id = any($1) order by id`,
      [foreignIds],
    );
  const readLinks = () =>
    query(
      `select to_jsonb(link) as link from public.content_entities_relationships link
        where target_id = any($1) or source_id = any($1)
        order by source_id, target_id`,
      [foreignIds],
    );
  const readState = async () =>
    JSON.stringify([await readForeign(), await readLinks()]);
  const before = await readState();
  await acceptSaves(async () => {
    for (const [name, save] of Object.entries(saves)) {
      const answer = await user.call("save-content-entity", save);
      if (replacesId.has(name)) {
        expect(answer.status, `${name}: ${JSON.stringify(answer.body)}`).toBe(
          200,
        );
        expect(await linksOf(save.data.id), name).not.toEqual([]);
      } else {
        expect(answer, name).toEqual(REFUSAL);
      }
      expect(await readState(), name).toBe(before);
    }
  });
});

it("saves a note on an item that a shared view with a text query shows", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const items = {
    shown: await addItem(owner, "pdf", { title: "A budget" }),
    other: await addItem(owner, "pdf", { title: "A diary" }),
  };
  indexedText.set(items.shown, "The budget of next year");
  indexedText.set(items.other, "A diary");
  // The user can tag any item, which must not put it into the view.
  const tagId = await addTag(user);
  const createView = async (account: Account, expression: object) => {
    const created = await account.act("views.create", {
      title: "Budgets",
      scope: { version: 1, expression },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const [{ id }] = await query<{ id: string }>(
      "select id from public.views where user_id = $1",
      [account.id],
    );
    return id;
  };
  const viewId = await createView(owner, { type: "query", text: "budget" });
  await createView(user, {
    type: "group",
    operator: "OR",
    children: [
      { type: "query", text: "diary" },
      { type: "tag", tagId },
    ],
  });
  await query(
    `insert into public.user_content_entity_tags (user_id, content_entity_id, tag_id)
     values ($1, $2, $3)`,
    [user.id, items.other, tagId],
  );
  const save = (contentId: string) =>
    user.call("save-content-entity", note(contentId));
  expect(await save(items.shown)).toEqual(REFUSAL);

  const [{ id: shareId }] = await query<{ id: string }>(
    `insert into public.shared_resources
       (owner_user_id, resource_type, view_id, access_mode)
     values ($1, 'view', $2, 'granted') returning id`,
    [owner.id, viewId],
  );
  await grant(shareId, user, "viewer");
  await acceptSaves(async () => {
    const saved = await save(items.shown);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  });
  expect(await save(items.other)).toEqual(REFUSAL);

  await query(
    "update public.shared_resource_grants set revoked_at = now() where shared_resource_id = $1",
    [shareId],
  );
  expect(await save(items.shown)).toEqual(REFUSAL);
});
