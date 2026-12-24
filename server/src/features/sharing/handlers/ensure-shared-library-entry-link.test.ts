import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import type { EnsureSharedLibraryEntryLinkOutput } from "@app/common/features/sharing/types";
import { beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  ensureSharedLibraryEntryLink,
  ensureSharedLibraryEntryLinkOptions,
} from "./ensure-shared-library-entry-link";
import {
  createSharingCaller,
  meetAfter,
  type QueryStep,
} from "./test-sharing-caller";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** A page in the library of its owner, and what a caller can do with it. */
async function createSavedPage() {
  const owner = await backend.createUser();
  const pageId = crypto.randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, external_id, metadata)
     values ($1, 'web', $2, $3, '{}')`,
    [pageId, owner.id, crypto.randomUUID()],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2)`,
    [owner.id, pageId],
  );
  const share = (
    userId: string,
    options: { step?: QueryStep; signal?: AbortSignal } = {},
  ) =>
    createSharingCaller({ backend, userId, ...options }).call(
      ensureSharedLibraryEntryLink,
      { contentId: pageId, accessMode: "public_link" },
      ensureSharedLibraryEntryLinkOptions,
    ) as Promise<EnsureSharedLibraryEntryLinkOutput>;
  const readLinks = async () => {
    const { rows } = await backend.db.query(
      `select id, owner_user_id, access_mode, public_token_hash
         from public.shared_resources where resource_id = $1`,
      [pageId],
    );
    return rows;
  };
  return { owner, pageId, share, readLinks };
}

it("creates one link for a page and returns it again", async () => {
  const { owner, pageId, share, readLinks } = await createSavedPage();

  const link = await share(owner.id);

  expect(link).toMatchObject({ contentId: pageId, accessMode: "public_link" });
  expect(await share(owner.id)).toEqual(link);
  expect(await readLinks()).toEqual([
    {
      id: link.sharedResourceId,
      owner_user_id: owner.id,
      access_mode: "public_link",
      public_token_hash: await hashSecretToken(
        new CryptoService(globalThis.crypto),
        link.publicToken,
      ),
    },
  ]);
});

it("gives two requests at the same time the same link", async () => {
  const { owner, share, readLinks } = await createSavedPage();
  const step = meetAfter("GET shared_resources", 2);

  const [first, second] = await Promise.all([
    share(owner.id, { step }),
    share(owner.id, { step }),
  ]);

  expect(second).toEqual(first);
  expect(await readLinks()).toMatchObject([{ id: first.sharedResourceId }]);
});

it("creates no link for an account that does not have the page", async () => {
  const { share, readLinks } = await createSavedPage();
  const stranger = await backend.createUser();

  await expect(share(stranger.id)).rejects.toMatchObject({ httpStatus: 404 });
  expect(await readLinks()).toEqual([]);
});

it("stores no link when its token is taken, and a second try creates one", async () => {
  const { owner, share, readLinks } = await createSavedPage();
  const takeToken: QueryStep = async (query, send, request) => {
    if (query === "POST shared_resources") {
      const { public_token, public_token_hash } = await request.json();
      await backend.db.query(
        `insert into public.shared_resources
           (owner_user_id, resource_type, access_mode, public_token,
            public_token_hash, metadata)
         values ($1, 'search_scope', 'public_link', $2, $3, '{}')`,
        [owner.id, public_token, public_token_hash],
      );
    }
    return send();
  };

  await expect(share(owner.id, { step: takeToken })).rejects.toMatchObject({
    code: "23505",
  });
  expect(await readLinks()).toEqual([]);

  const link = await share(owner.id);
  expect(await readLinks()).toMatchObject([{ id: link.sharedResourceId }]);
});

it("creates the link also when its owner leaves", async () => {
  const { owner, share, readLinks } = await createSavedPage();
  const leaving = new AbortController();

  const link = await share(owner.id, {
    signal: leaving.signal,
    step: (query, send) => {
      if (query === "GET shared_resources") leaving.abort();
      return send();
    },
  });

  expect(leaving.signal.aborted).toBe(true);
  expect(await readLinks()).toMatchObject([{ id: link.sharedResourceId }]);
});

/** What the content and search operations learn from a public link. */
const openLink = (userId: string | null, publicToken: string | undefined) =>
  createSharingCaller({ backend, userId }).call(
    (input: { publicToken?: string }, deps: FunctionHandlerDeps) =>
      deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
        ...input,
        deps,
      }),
    { publicToken },
    { anonymousAccessAllowed: true },
  );

it("opens a link for a guest and stores one grant", async () => {
  const { owner, pageId, share } = await createSavedPage();
  const guest = await backend.createUser();
  const { publicToken, sharedResourceId } = await share(owner.id);
  const access = {
    mode: "public_shared",
    sharedResourceId,
    ownerUserId: owner.id,
    resourceType: "library_entry",
    rootContentEntityId: pageId,
    contentType: "web",
  };

  expect(await openLink(guest.id, ` ${publicToken} `)).toEqual(access);
  expect(await openLink(guest.id, publicToken)).toEqual(access);
  expect(await openLink(null, publicToken)).toEqual(access);

  const { rows } = await backend.db.query(
    `select grantee_user_id, role from public.shared_resource_grants
      where shared_resource_id = $1 and grantee_user_id = $2`,
    [sharedResourceId, guest.id],
  );
  expect(rows).toEqual([{ grantee_user_id: guest.id, role: "viewer" }]);
});

it("refuses an empty, an unknown and a withdrawn link", async () => {
  const { owner, share } = await createSavedPage();
  const { publicToken, sharedResourceId } = await share(owner.id);

  await expect(openLink(null, " ")).rejects.toThrow(
    "A valid public link token is required",
  );
  await expect(openLink(null, crypto.randomUUID())).rejects.toThrow(
    "Invalid shared resource token",
  );
  await backend.db.query(
    "update public.shared_resources set access_mode = 'granted' where id = $1",
    [sharedResourceId],
  );
  await expect(openLink(null, publicToken)).rejects.toThrow(
    "A valid public link token is required",
  );
});
