import { randomUUID } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import {
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

const newName = () => randomUUID().replaceAll("-", "").slice(0, 15);

async function store(content: {
  id: string;
  type: string;
  externalId: string;
  inLibraryOf: TestUser;
}) {
  const { id, type, externalId, inLibraryOf } = content;
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, metadata)
     values ($1, $2, $3, '{}')`,
    [id, type, externalId],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2)`,
    [inLibraryOf.id, id],
  );
  return id;
}

async function storeProfile(type: string, name: string, owner: TestUser) {
  const id = await mapSharedContentIdDeterministic({ type, externalId: name });
  return store({ id, type, externalId: name, inLibraryOf: owner });
}

/** Shares the content by a link that the guest opens. */
async function share(contentId: string, owner: TestUser, guest: TestUser) {
  const link = await backend.callFunction<{
    sharedResourceId: string;
    publicToken: string;
  }>("ensure-shared-library-entry-link", {
    as: owner,
    body: { contentId, accessMode: "public_link" },
  });
  expect(link.status).toBe(200);
  const opened = await backend.callFunction("get-shared-resource", {
    as: guest,
    body: { token: link.body.publicToken },
  });
  expect(opened.status).toBe(200);
  return link.body.sharedResourceId;
}

async function listSources(
  as: TestUser,
  body: { contentId: string; externalId?: string },
) {
  const listed = await backend.callFunction<{
    sources: { sharedResourceId: string }[];
  }>("list-shared-note-sources-for-content", { as, body });
  expect(listed.status).toBe(200);
  return listed.body.sources.map(({ sharedResourceId }) => sharedResourceId);
}

const createUsers = () =>
  Promise.all([backend.createUser(), backend.createUser()]);

it("lists a share only for the profile of its platform", async () => {
  const [owner, guest] = await createUsers();
  const name = newName();
  const instagram = await storeProfile("instagramProfile", name, owner);
  const x = await storeProfile("twitterProfile", name, owner);
  const instagramShare = await share(instagram, owner, guest);

  for (const user of [owner, guest]) {
    for (const externalId of [undefined, name]) {
      expect(await listSources(user, { contentId: x, externalId })).toEqual([]);
      expect(
        await listSources(user, { contentId: instagram, externalId }),
      ).toEqual([instagramShare]);
    }
  }

  const xShare = await share(x, owner, guest);
  for (const user of [owner, guest]) {
    expect(await listSources(user, { contentId: x })).toEqual([xShare]);
    expect(await listSources(user, { contentId: instagram })).toEqual([
      instagramShare,
    ]);
  }
});

it("lists no share for a profile that nobody saved", async () => {
  const [owner, guest] = await createUsers();
  const name = newName();
  await share(
    await storeProfile("instagramProfile", name, owner),
    owner,
    guest,
  );
  const contentId = await mapSharedContentIdDeterministic({
    type: "twitterProfile",
    externalId: name,
  });
  expect(await listSources(guest, { contentId, externalId: name })).toEqual([]);
});

it("lists the share of a page for the guest's own copy, saved or not", async () => {
  const [owner, guest] = await createUsers();
  const externalId = `https://arxiv.org/abs/2406.00693v2#${randomUUID()}`;
  const idFor = (user: TestUser) =>
    mapUserOwnedContentIdDeterministic({
      userId: user.id,
      type: "web",
      externalId,
    });
  const page = { type: "web", externalId };
  const sharedResourceId = await share(
    await store({ ...page, id: await idFor(owner), inLibraryOf: owner }),
    owner,
    guest,
  );
  const contentId = await idFor(guest);
  expect(await listSources(guest, { contentId, externalId })).toEqual([
    sharedResourceId,
  ]);

  await store({ ...page, id: contentId, inLibraryOf: guest });
  expect(await listSources(guest, { contentId })).toEqual([sharedResourceId]);
});
