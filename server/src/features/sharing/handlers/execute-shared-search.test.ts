import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import type { ExecuteSharedSearchInput } from "@app/common/features/sharing/types";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import {
  createBackendWorkflows,
  createConfiguredBackendStorage,
} from "../../core/live/workflows";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { createTestBackendServices } from "../../core/tests/test-services";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import {
  executeSharedSearch,
  executeSharedSearchOptions,
} from "./execute-shared-search";

type SearchContentApi =
  FunctionHandlerDeps["searchWorkflow"]["searchContentApi"];

/** A library with one saved page that its owner shares as a search. */
async function createSharedLibrary() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const services = createTestBackendServices({ db: backend.serviceClient });
  const contentId = crypto.randomUUID();
  const sharedResourceId = crypto.randomUUID();
  const token = crypto.randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, $3::jsonb)`,
    [
      contentId,
      owner.id,
      JSON.stringify({ title: "Attention Is All You Need" }),
    ],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2) on conflict do nothing`,
    [owner.id, contentId],
  );
  await backend.db.query(
    `insert into public.shared_resources
       (id, owner_user_id, resource_type, access_mode, public_token,
        public_token_hash, metadata)
     values ($1, $2, 'search_scope', 'public_link', $3, $4, $5::jsonb)`,
    [
      sharedResourceId,
      owner.id,
      token,
      await hashSecretToken(services.crypto, token),
      JSON.stringify({ query: "" }),
    ],
  );

  const grantsOfGuest = async () => {
    const { rows } = await backend.db.query(
      `select role from public.shared_resource_grants
        where shared_resource_id = $1 and grantee_user_id = $2`,
      [sharedResourceId, guest.id],
    );
    return rows;
  };
  const open = () => {
    const searchedUsers: (string | null | undefined)[] = [];
    const caller = createCaller({
      backend,
      userId: guest.id,
      buildDeps: (db) => {
        const storage = createConfiguredBackendStorage({
          initDb: () => {
            throw new Error("No direct database access");
          },
          db,
          ...createObjectStorageAccess({ logger: services.logger }),
          getServerTimestamp: Date.now,
        });
        const workflows = createBackendWorkflows({
          db,
          storage,
          services,
          getServerTimestamp: Date.now,
        });
        const searchContentApi: SearchContentApi = async (...search) => {
          searchedUsers.push(search[1].userId);
          return workflows.searchWorkflow.searchContentApi(...search);
        };
        return {
          storage,
          services,
          getApiUrl: () => backend.stack.apiUrl,
          ...workflows,
          searchWorkflow: { ...workflows.searchWorkflow, searchContentApi },
        };
      },
    });
    const search = (input: ExecuteSharedSearchInput) =>
      caller.call(executeSharedSearch, input, executeSharedSearchOptions);
    return { ...caller, search, searchedUsers };
  };
  return {
    backend,
    contentId,
    owner,
    guest,
    sharedResourceId,
    token,
    open,
    grantsOfGuest,
  };
}

async function createGrantedLibrary() {
  const library = await createSharedLibrary();
  await library.backend.db.query(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role)
     values ($1, $2, 'viewer')`,
    [library.sharedResourceId, library.guest.id],
  );
  return library;
}

it("stops before the search when the guest leaves during the access check", async () => {
  const library = await createGrantedLibrary();
  const { sharedResourceId, contentId, owner } = library;
  const leaving = library.open();
  const left = await leaving.leaveDuringFirstAnswer(() =>
    leaving.search({ sharedResourceId }),
  );
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(left.querySignal.aborted).toBe(true);
  left.release();

  // A complete run takes longer than the rest of the released one.
  const staying = library.open();
  expect(await staying.search({ sharedResourceId })).toMatchObject({
    results: [{ id: contentId }],
  });
  expect(staying.searchedUsers).toEqual([owner.id]);
  expect(leaving.queries).toHaveLength(1);
  expect(leaving.searchedUsers).toEqual([]);
});

it("stores the grant of a guest who leaves while the link opens", async () => {
  const library = await createSharedLibrary();
  const { token, contentId } = library;
  const leaving = library.open();
  const left = await leaving.leaveDuringFirstAnswer(() =>
    leaving.search({ token }),
  );
  left.release();
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(await library.grantsOfGuest()).toEqual([{ role: "viewer" }]);

  expect(await library.open().search({ token })).toMatchObject({
    results: [{ id: contentId }],
  });
  expect(await library.grantsOfGuest()).toHaveLength(1);
});

it("reports a grant that fails after the guest left", async () => {
  const library = await createSharedLibrary();
  const leaving = library.open();
  const left = await leaving.leaveDuringFirstAnswer(() =>
    leaving.search({ token: library.token }),
  );
  // The link is gone before its grant is stored.
  await library.backend.db.query(
    "delete from public.shared_resources where id = $1",
    [library.sharedResourceId],
  );
  left.release();
  const outcome = await left.outcome;
  expect(outcome).not.toBeInstanceOf(RequestCancelledError);
  expect(outcome).toMatchObject({
    message: expect.stringContaining("shared_resource_grants"),
  });
});

it("refuses to show notes that the owner did not share", async () => {
  const library = await createGrantedLibrary();
  const reader = library.open();
  await expect(
    reader.search({
      sharedResourceId: library.sharedResourceId,
      refinement: { includeNotes: true },
    }),
  ).rejects.toThrow("Refinement cannot enable notes for this shared scope");
  expect(reader.searchedUsers).toEqual([]);
});
