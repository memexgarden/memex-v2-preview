import { beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  createSharedSearchScope,
  createSharedSearchScopeOptions,
} from "./create-shared-search-scope";
import {
  createSharingCaller,
  type QueryStep,
  statementTimeout,
} from "./test-sharing-caller";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** The shared searches of an owner, with the accounts that have access. */
async function readShares(ownerId: string) {
  const { rows } = await backend.db.query<{ granted: string[] }>(
    `select array(select grantee_user_id::text
                    from public.shared_resource_grants
                   where shared_resource_id = resource.id) as granted
       from public.shared_resources resource where owner_user_id = $1`,
    [ownerId],
  );
  return rows;
}

function share(options: {
  ownerId: string;
  granteeUserIds: string[];
  step?: QueryStep;
  signal?: AbortSignal;
  reported?: unknown[];
}) {
  const { ownerId, granteeUserIds, step, signal, reported } = options;
  return createSharingCaller({
    backend,
    userId: ownerId,
    step,
    signal,
    reported,
  }).call(
    createSharedSearchScope,
    {
      accessMode: "granted",
      granteeUserIds,
      definition: { query: "sourdough" },
    },
    signal
      ? { ...createSharedSearchScopeOptions, cancelOnDisconnect: true }
      : createSharedSearchScopeOptions,
  );
}

it("removes the shared search when the access of an account cannot be stored", async () => {
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  await expect(
    share({
      ownerId: owner.id,
      granteeUserIds: [guest.id, crypto.randomUUID()],
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await readShares(owner.id)).toEqual([]);

  await share({ ownerId: owner.id, granteeUserIds: [guest.id, guest.id] });
  expect(await readShares(owner.id)).toEqual([{ granted: [guest.id] }]);
});

it("answers with the first error and reports a cleanup that fails", async () => {
  const owner = await backend.createUser();
  const reported: unknown[] = [];
  await expect(
    share({
      ownerId: owner.id,
      granteeUserIds: [crypto.randomUUID()],
      reported,
      step: async (query, send) =>
        query === "DELETE shared_resources" ? statementTimeout() : send(),
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await readShares(owner.id)).toEqual([{ granted: [] }]);
  expect(reported).toMatchObject([{ code: "57014" }]);
}, 30_000);

it("tries a failed cleanup again", async () => {
  const owner = await backend.createUser();
  let cleanups = 0;
  await expect(
    share({
      ownerId: owner.id,
      granteeUserIds: [crypto.randomUUID()],
      step: async (query, send) =>
        query === "DELETE shared_resources" && ++cleanups === 1
          ? statementTimeout()
          : send(),
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await readShares(owner.id)).toEqual([]);
}, 30_000);

it("finishes a started share after the request ends", async () => {
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const leaving = new AbortController();
  await share({
    ownerId: owner.id,
    granteeUserIds: [guest.id],
    signal: leaving.signal,
    step: (query, send) => {
      if (query === "POST shared_resources") leaving.abort();
      return send();
    },
  }).catch(() => undefined);
  expect(await readShares(owner.id)).toEqual([{ granted: [guest.id] }]);
});
