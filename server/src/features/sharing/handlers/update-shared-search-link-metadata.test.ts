/**
 * Backend integration: the owner of a public search link changes its texts,
 * against the namespace's database and functions runtime.
 */
import type { CreateSharedSearchScopeOutput } from "@app/common/features/sharing/types";
import { beforeAll, expect, it } from "vitest";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "~/features/core/tests/api";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

async function createLink(owner: TestUser) {
  const created = await backend.callFunction<CreateSharedSearchScopeOutput>(
    "create-shared-search-scope",
    {
      as: owner,
      body: {
        accessMode: "public_link",
        definition: { query: "tardigrade" },
        title: "Tardigrades",
        description: "Papers about water bears",
      },
    },
  );
  expect(created.status).toBe(200);
  const { sharedResourceId } = created.body;
  return {
    update: (as: TestUser, texts: { title?: string; description?: string }) =>
      backend.callFunction("update-shared-search-link-metadata", {
        as,
        body: { sharedResourceId, ...texts },
      }),
    texts: async () => {
      const { rows } = await backend.db.query(
        "select title, description from shared_resources where id = $1",
        [sharedResourceId],
      );
      return rows;
    },
  };
}

it("stores the title and then the description that the share window sends", async () => {
  const owner = await backend.createUser();
  const { update, texts } = await createLink(owner);

  await update(owner, {
    title: "Water bears",
    description: "Papers about water bears",
  });
  const saved = await update(owner, {
    title: "Water bears",
    description: "Papers from 1773 to today",
  });

  expect(saved).toMatchObject({ status: 200, body: { success: true } });
  expect(await texts()).toEqual([
    { title: "Water bears", description: "Papers from 1773 to today" },
  ]);
});

it("removes a text that the request does not contain", async () => {
  const owner = await backend.createUser();
  const { update, texts } = await createLink(owner);

  await update(owner, { title: "Water bears" });

  expect(await texts()).toEqual([{ title: "Water bears", description: null }]);
});

it("keeps the texts when another account tries to change them", async () => {
  const owner = await backend.createUser();
  const stranger = await backend.createUser();
  const { update, texts } = await createLink(owner);

  const refused = await update(stranger, { title: "Not yours" });

  expect(refused.status).not.toBe(200);
  expect(await texts()).toEqual([
    { title: "Tardigrades", description: "Papers about water bears" },
  ]);
});
