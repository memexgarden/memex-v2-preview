import { beforeAll, expect, it } from "vitest";
import {
  initializeUser,
  initializeUserOptions,
} from "../../auth/handlers/initialize-user";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  createSharedSearchScope,
  createSharedSearchScopeOptions,
} from "./create-shared-search-scope";
import {
  deleteSharedResourceGrant,
  deleteSharedResourceGrantOptions,
} from "./delete-shared-resource-grant";
import {
  deleteSharedSearchLink,
  deleteSharedSearchLinkOptions,
} from "./delete-shared-search-link";
import {
  resolveSharedInvite,
  resolveSharedInviteOptions,
} from "./resolve-shared-invite";
import {
  createSharingCaller,
  statementTimeout,
  type QueryStep,
} from "./test-sharing-caller";

const GRANT_WRITE = "POST shared_resource_grants";
const NOT_FOUND = { httpStatus: 404, errorCode: "SHARED_INVITE_NOT_FOUND" };

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** A search that its owner shares through a public link. */
async function createPublicLink() {
  const owner = await backend.createUser();
  const ownerCaller = createSharingCaller({ backend, userId: owner.id });
  const link = await ownerCaller.call(
    createSharedSearchScope,
    { accessMode: "public_link", definition: { query: "sourdough" } },
    createSharedSearchScopeOptions,
  );
  if (link instanceof Response || !link.publicToken) {
    throw new Error("Expected a public link");
  }
  const { sharedResourceId, publicToken } = link;
  const readGrants = async () => {
    const { rows } = await backend.db.query(
      `select grantee_user_id as user_id, role, revoked_at is null as active
         from public.shared_resource_grants
        where shared_resource_id = $1 order by created_at`,
      [sharedResourceId],
    );
    return rows;
  };
  const open = (userId: string | null, step?: QueryStep) =>
    createSharingCaller({ backend, userId, step }).call(
      resolveSharedInvite,
      { key: publicToken },
      resolveSharedInviteOptions,
    );
  /** Opens the link as a request that stops when `signal` aborts. */
  const openUntil = (userId: string, signal: AbortSignal, step: QueryStep) =>
    createSharingCaller({ backend, userId, step, signal }).call(
      resolveSharedInvite,
      { key: publicToken },
      { ...resolveSharedInviteOptions, cancelOnDisconnect: true },
    );
  const opened = {
    kind: "public_resource",
    resourceType: "search_scope",
    sharedResourceId,
    accessMode: "public_link",
  };
  return {
    sharedResourceId,
    publicToken,
    ownerCaller,
    readGrants,
    open,
    openUntil,
    opened,
  };
}

const viewer = (userId: string) => ({
  user_id: userId,
  role: "viewer",
  active: true,
});

it("opens one public link for two accounts, two times for one, and without an account", async () => {
  const { open, opened, readGrants } = await createPublicLink();
  const first = await backend.createUser();
  const second = await backend.createUser();

  expect(await open(first.id)).toEqual(opened);
  expect(await open(second.id)).toEqual(opened);
  expect(await open(first.id)).toEqual(opened);
  expect(await open(null)).toEqual(opened);
  expect(await readGrants()).toEqual([viewer(first.id), viewer(second.id)]);
});

it("gives a new account the access of the public link that it used to sign up", async () => {
  const { publicToken, opened, readGrants } = await createPublicLink();
  const account = await backend.createUser();
  const signUp = (sharedInviteKey: string) =>
    createSharingCaller({ backend, userId: account.id }).call(
      initializeUser,
      { sharedInviteKey },
      initializeUserOptions,
    );
  await expect(signUp(crypto.randomUUID())).rejects.toThrow(
    "Invalid shared invite key",
  );
  expect(await signUp(publicToken)).toEqual({ ok: true, sharedInvite: opened });
  expect(await readGrants()).toEqual([viewer(account.id)]);
});

it("refuses an unknown and a withdrawn link", async () => {
  const { sharedResourceId, open, ownerCaller } = await createPublicLink();
  const account = await backend.createUser();
  await expect(
    createSharingCaller({ backend, userId: account.id }).call(
      resolveSharedInvite,
      { key: crypto.randomUUID() },
      resolveSharedInviteOptions,
    ),
  ).rejects.toMatchObject(NOT_FOUND);

  await open(account.id);
  await ownerCaller.call(
    deleteSharedSearchLink,
    { sharedResourceId },
    deleteSharedSearchLinkOptions,
  );
  await expect(open(account.id)).rejects.toMatchObject(NOT_FOUND);
});

it("does not give access again after the owner removed it", async () => {
  const { sharedResourceId, open, opened, ownerCaller, readGrants } =
    await createPublicLink();
  const account = await backend.createUser();
  await open(account.id);
  await ownerCaller.call(
    deleteSharedResourceGrant,
    { sharedResourceId, granteeUserId: account.id },
    deleteSharedResourceGrantOptions,
  );
  expect(await open(account.id)).toEqual(opened);
  expect(await readGrants()).toEqual([
    { ...viewer(account.id), active: false },
  ]);
});

it("reports an access that is not stored", async () => {
  const { open, readGrants } = await createPublicLink();
  const account = await backend.createUser();
  await expect(
    open(account.id, async (query, send) =>
      query === GRANT_WRITE ? statementTimeout() : send(),
    ),
  ).rejects.toMatchObject({ code: "57014" });
  expect(await readGrants()).toEqual([]);
});

it("finishes a started access after the request ends, and starts no later step", async () => {
  const { openUntil, readGrants } = await createPublicLink();
  const account = await backend.createUser();
  const leaving = new AbortController();
  const queries: string[] = [];
  await expect(
    openUntil(account.id, leaving.signal, async (query, send) => {
      queries.push(query);
      if (query === GRANT_WRITE) leaving.abort();
      return send();
    }),
  ).rejects.toThrow();
  expect(queries.at(-1)).toBe(GRANT_WRITE);
  expect(await readGrants()).toEqual([viewer(account.id)]);
});

it("gives no access when the request ends while the link is read", async () => {
  const { openUntil, readGrants } = await createPublicLink();
  const account = await backend.createUser();
  const leaving = new AbortController();
  const queries: string[] = [];
  await expect(
    openUntil(account.id, leaving.signal, async (query, send) => {
      queries.push(query);
      leaving.abort();
      return send();
    }),
  ).rejects.toThrow();
  expect(queries).toEqual(["GET shared_resources"]);
  expect(await readGrants()).toEqual([]);
});
