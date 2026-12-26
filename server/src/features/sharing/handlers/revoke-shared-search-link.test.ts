/**
 * Backend integration: the owner of a public search link revokes it, against
 * the namespace's database and functions runtime.
 */
import type { CreateSharedSearchScopeOutput } from "@app/common/features/sharing/types";
import { beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "~/features/core/tests/api";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

it("deletes the public link of its owner only", async () => {
  const owner = await backend.createUser();
  const stranger = await backend.createUser();
  const created = await backend.callFunction<CreateSharedSearchScopeOutput>(
    "create-shared-search-scope",
    {
      as: owner,
      body: {
        accessMode: "public_link",
        definition: { query: "tardigrade" },
      },
    },
  );
  expect(created.status).toBe(200);
  const { sharedResourceId } = created.body;
  const linkRows = async () => {
    const { rows } = await backend.db.query(
      "select id, owner_user_id from shared_resources where id = $1",
      [sharedResourceId],
    );
    return rows;
  };
  const link = [{ id: sharedResourceId, owner_user_id: owner.id }];
  expect(await linkRows()).toEqual(link);

  const refused = await backend.callFunction("delete-shared-search-link", {
    as: stranger,
    body: { sharedResourceId },
  });

  expect(refused.status).not.toBe(200);
  expect(await linkRows()).toEqual(link);

  const revoked = await backend.callFunction("delete-shared-search-link", {
    as: owner,
    body: { sharedResourceId },
  });

  expect(revoked).toMatchObject({ status: 200, body: { success: true } });
  expect(await linkRows()).toEqual([]);
});
