import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { beforeAll, expect, it } from "vitest";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  getSharedResource,
  getSharedResourceOptions,
} from "./get-shared-resource";
import {
  getSharedSearchScope,
  getSharedSearchScopeOptions,
} from "./get-shared-search-scope";
import {
  createSharingCaller,
  meetAfter,
  statementTimeout,
  type QueryStep,
} from "./test-sharing-caller";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** A search that its owner shares with a guest. */
async function createSharedSearch(accessMode: "public_link" | "granted") {
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const sharedResourceId = crypto.randomUUID();
  const token = crypto.randomUUID();
  await backend.db.query(
    `insert into public.shared_resources
       (id, owner_user_id, resource_type, access_mode, public_token,
        public_token_hash, metadata)
     values ($1, $2, 'search_scope', $3, $4, $5, '{}')`,
    [
      sharedResourceId,
      owner.id,
      accessMode,
      token,
      await hashSecretToken(new CryptoService(globalThis.crypto), token),
    ],
  );
  const openAs = (userId: string, step?: QueryStep) =>
    createSharingCaller({ backend, userId, step });
  const readVisits = async () => {
    const { rows } = await backend.db.query(
      `select user_id, view_count from public.shared_resource_visits
        where shared_resource_id = $1`,
      [sharedResourceId],
    );
    return rows;
  };
  return { guest, sharedResourceId, token, openAs, readVisits };
}

const VISITS = "shared_resource_visits";

it("counts each of the parallel visits of one guest", async () => {
  const { guest, sharedResourceId, token, openAs, readVisits } =
    await createSharedSearch("public_link");
  const openThreeTimes = () => {
    const guestCaller = openAs(guest.id, meetAfter(`GET ${VISITS}`, 3));
    return Promise.all([
      guestCaller.call(getSharedResource, { token }, getSharedResourceOptions),
      guestCaller.call(getSharedResource, { token }, getSharedResourceOptions),
      guestCaller.call(
        getSharedSearchScope,
        { token },
        getSharedSearchScopeOptions,
      ),
    ]);
  };

  const opened = { resourceType: "search_scope", sharedResourceId };
  expect(await openThreeTimes()).toMatchObject([opened, opened, opened]);
  expect(await readVisits()).toEqual([{ user_id: guest.id, view_count: 3 }]);

  expect(await openThreeTimes()).toMatchObject([opened, opened, opened]);
  expect(await readVisits()).toEqual([{ user_id: guest.id, view_count: 6 }]);
});

it("records the visit of a guest who leaves while the search link opens", async () => {
  const { guest, token, openAs, readVisits } =
    await createSharedSearch("public_link");
  const caller = openAs(guest.id);
  const left = await caller.leaveDuringFirstAnswer(() =>
    caller.call(getSharedSearchScope, { token }, getSharedSearchScopeOptions),
  );
  left.release();
  expect(await left.outcome).toBe("answered");
  expect(await readVisits()).toEqual([{ user_id: guest.id, view_count: 1 }]);
});

it("does not open a search when the access cannot be read", async () => {
  const { guest, sharedResourceId, openAs, readVisits } =
    await createSharedSearch("granted");
  const open = (step?: QueryStep) =>
    openAs(guest.id, step).call(
      getSharedSearchScope,
      { sharedResourceId },
      getSharedSearchScopeOptions,
    );
  await expect(
    open(async (query, send) =>
      query === "GET shared_resource_grants" ? statementTimeout() : send(),
    ),
  ).rejects.toMatchObject({ code: "57014" });
  await expect(open()).rejects.toThrow("Shared search access not granted");
  expect(await readVisits()).toEqual([]);
});
